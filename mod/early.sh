#!/bin/sh
# 1.6.0: puts the mod's Android Auto library and Bluetooth settings in place
# before Mazda starts those two services, so that neither needs a restart.
# Started in the background by the hook in /jci/scripts/stage_2.sh, about 12 s
# after power-on. Nothing waits for it, and it never assumes an order: a file
# is put in place first and only THEN we look whether its service already runs.
# If it does, the file is taken away again and install-patches.sh restarts that
# service later, as before 1.6.0.
# One start per "try" flag, which is erased first: whatever happens after that,
# the next start is Mazda's own again until boot.sh has seen a good one.
R=${WAA_ROOT:-}
D=$R/tmp/mnt/data_persist/waa
P=$D/payload
K=$D/kit
E=$R/tmp/waa-early
A=$R/tmp/waa-aawl
LIB=$R/usr/lib/libaap_interface.so
BDS=$R/jci/bds/BdsConfiguration.xml
EVENTS=$R/tmp/smevents.txt
BUS=$R/tmp/dbus_service_socket
LC_ALL=C
export LC_ALL
if [ -z "$R" ]; then
    [ -n "$XDG_RUNTIME_DIR" ] || . /etc/profile >/dev/null 2>&1
    PATH="/sbin:/bin:/usr/sbin:/usr/bin${PATH:+:$PATH}"
    export PATH
fi
[ -f "$D/try" ] && [ -f "$K/KIT.SHA256" ] || exit 0
for f in disabled attempt slow-start no-early early-used; do [ ! -e "$D/$f" ] || exit 0; done
# Open Connect's wireless Android Auto is on: see oc_take in install-patches.sh.
# Its Bluetooth settings have our service too, so BDS is left to it.
OC=$R/tmp/open-connect/feature/aa-wireless.on
[ -e "$OC" ] || OC=
[ ! -e "$A" ] && [ ! -e "$R/tmp/waa-boot.lock" ] && mkdir "$E" 2>/dev/null || exit 0
# Tenths of a second since power-on, without starting a program.
up() { local u rest; read -r u rest < "$R/proc/uptime"; rest=${u#*.}; echo "${u%%.*}${rest%?}"; }
note() { echo "$1=$2" >> "$E/state"; }
# A start that is not used leaves nothing behind but the reason.
skip() { rm -rf "$A"; note skipped "$1"; exit 0; }
note storage_ds "$(up)"

# --- The kit: copied to RAM, checked there ---
( umask 022; mkdir "$A" ) && cp -p "$K"/* "$A/" || skip copy
[ "$( cd "$A" && set -- && while read -r h f; do set -- "$@" "$f"; done < KIT.SHA256 &&
    openssl dgst -sha256 "$@" 2>/dev/null | sed 's/^.*)= *//' )" = "$(sed 's/ .*//' "$A/KIT.SHA256")" ] || skip kit
# Still the same car files the kit was made from.
cmp -s "$A/libaap_interface.real.so" "$LIB" && { [ -n "$OC" ] || cmp -s "$A/bds.stock.xml" "$BDS"; } || skip car-files
mv "$A/BdsConfiguration.xml" "$E/" && rm -f "$A/bds.stock.xml" "$A/KIT.SHA256" || skip copy
: > "$A/status" && chmod 0666 "$A/status" && : > "$A/early" || skip copy

# --- Is a service there already? Its command line carries its name from the
# first moment, before it loads anything; the event file is Mazda's own. ---
started() { grep -q ",$1,SM_SVC_CMD_START" "$EVENTS" 2>/dev/null; }
aapa_runs() {
    started jciAAPA && return 0
    cat "$R"/proc/[0-9]*/cmdline "$R"/proc/[0-9]*/comm 2>/dev/null | tr '\0' '\n' | grep -q 'jciAAP[A]$'
}
bds_runs() {
    started bds && return 0
    pidof bds >/dev/null
}

# --- The dongle. Without it this start is Mazda's own, as if not installed. ---
IDS=" $(tr '\r\n' '  ' < "$P/usb-ids.txt") "
dongle() {
    local d v p
    for d in "$R"/sys/bus/usb/devices/*; do
        [ -r "$d/idVendor" ] && [ -r "$d/idProduct" ] || continue
        read -r v < "$d/idVendor"
        read -r p < "$d/idProduct"
        case "$IDS" in *" $v:$p "*) return 0 ;; esac
    done
    return 1
}

# --- From here on this start counts ---
rtc=0
for f in "$R"/sys/class/rtc/rtc*/since_epoch; do [ ! -r "$f" ] || { read -r rtc < "$f"; break; }; done
echo "$rtc" > "$D/early-used" && rm -f "$D/try" && sync && [ -s "$D/early-used" ] && [ ! -e "$D/try" ] || skip flag

# $1 name, $2 our file, $3 the car's file: "in-place" or "restart".
place() {
    if ! mount -o bind "$2" "$3"; then note "$1" restart
    elif "${1}_runs"; then
        umount "$3" 2>/dev/null || umount -l "$3"
        note "$1" restart
    else note "$1" in-place
    fi
    note "${1}_ds" "$(up)"
}
# BDS reports each call of the phone once, so somebody has to listen before BDS
# starts. Without a listener BDS is left alone.
mon= red=
n=0
while [ ! -S "$BUS" ] && [ "$n" -lt 10 ]; do usleep 200000 || sleep 1; n=$((n + 1)); done
if [ -S "$BUS" ] && mkfifo "$E/fifo"; then
    : > "$E/pty.events"
    awk -f "$P/pty-watch.awk" < "$E/fifo" > "$E/pty.events" 2>/dev/null &
    red=$!
    dbus-monitor --address "unix:path=/tmp/dbus_service_socket" \
        "type='signal',sender='com.jci.bds',path='/com/jci/bds',interface='com.jci.bds',member='SignalConnected_cb'" \
        > "$E/fifo" 2>/dev/null &
    mon=$!
    usleep "${WAA_EARLY_MON_US:-500000}" || sleep 1
    if kill -0 "$mon" 2>/dev/null && kill -0 "$red" 2>/dev/null; then
        note mon "$mon"
        note red "$red"
        if [ -z "$OC" ]; then place bds "$E/BdsConfiguration.xml" "$BDS"
        elif bds_runs; then note bds restart
        else note bds open-connect
        fi
    else
        kill "$mon" "$red" 2>/dev/null
        note bds restart
    fi
else note bds restart
fi
# 1.6.2: the car shows its USB devices only at about 30 s, when BDS already runs.
# So BDS is prepared before that. Without a dongle this is taken back: a BDS that
# has read our settings meanwhile keeps them for this drive, which only means that
# a phone may ask for Android Auto and gets no answer. No service is restarted.
no_dongle() {
    [ -z "$mon$red" ] || kill $mon $red 2>/dev/null
    ! grep -q '^bds=in-place$' "$E/state" || umount "$BDS" 2>/dev/null || umount -l "$BDS"
    rm -f "$D/early-used"
    sync
    skip no-dongle
}
until dongle; do
    ! started jciAAPA || no_dongle
    [ "$(up)" -lt "${WAA_EARLY_LIMIT_DS:-600}" ] || no_dongle
    usleep 200000 || sleep 1
done
note dongle_ds "$(up)"
note stock_ino "$(stat -c %i "$LIB")"
# The dongle is here, so the wireless is ours. If jciAAPA was faster, it may have
# seen the flag: then it is put back, and the session does it with a restart.
if [ -n "$OC" ] && ! aapa_runs && mv "$OC" "$R/tmp/waa-oc-wireless.on"; then
    if aapa_runs; then
        mv "$R/tmp/waa-oc-wireless.on" "$OC"
        note oc late
    else note oc taken
    fi
fi
place aapa "$A/libaap_interface.so" "$LIB"
: > "$E/done"
# The session can do its checks while Mazda is still starting, at a low
# priority; install-patches.sh goes back to normal once the network can start.
# Without a working "nice" it simply starts at the normal priority.
slow=
for n in nice "busybox nice"; do
    $n -n "${WAA_EARLY_NICE:-10}" /bin/sh -c : 2>/dev/null && { slow="$n -n ${WAA_EARLY_NICE:-10}"; break; }
done
exec $slow /bin/sh "$P/boot.sh"
