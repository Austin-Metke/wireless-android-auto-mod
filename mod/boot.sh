#!/bin/sh
# The installed mod's supervisor, started at every boot by the hook in
# /jci/scripts/stage_gap2.sh. It waits for the dongle, runs one session with
# install-patches.sh, and waits again once the dongle has been unplugged.
# Every check that fails means: do nothing, the car stays stock.
R=${WAA_ROOT:-}
D=$R/tmp/mnt/data_persist/waa
P=$D/payload
RUN=$R/tmp/waa-usb
LOCK=$R/tmp/waa-step5c.lock
CRASH=$R/tmp/mnt/data_persist/waa-crash
DIALOG=$R/jci/tools/jci-dialog
TICK=${WAA_TICK:-5}
GOOD_SECS=${WAA_GOOD_SECS:-60}
CONN_SECS=${WAA_CONN_SECS:-10}
if [ -z "$R" ]; then
    # Normally inherited from the service manager; the pop-ups need it.
    [ -n "$XDG_RUNTIME_DIR" ] || . /etc/profile >/dev/null 2>&1
    PATH="/sbin:/bin:/usr/sbin:/usr/bin${PATH:+:$PATH}"
    export PATH
fi
LC_ALL=C
export LC_ALL
[ -d "$P" ] || exit 0
# One supervisor per boot (/tmp is empty after a restart).
mkdir "$R/tmp/waa-boot.lock" 2>/dev/null || exit 0
uptime_s() { local u rest; read -r u rest < "$R/proc/uptime"; echo "${u%%.*}"; }
# Logs never fill the car's storage: none are written with less than 50 MB
# free (or when that cannot be read), and this mod's old ones are then removed.
free_kb() { local v=${WAA_FREE_KB:-}; [ -n "$v" ] || v=$(df -kP "$1" 2>/dev/null | awk 'NR > 1 { v = $4 } END { print v }'); case "$v" in ''|*[!0-9]*) v=0 ;; esac; echo "$v"; }
room() { [ "$(free_kb "$R/tmp/mnt/data_persist")" -ge 51200 ]; }
ROOM=1
room || { ROOM=0; rm -rf "$D/runs" "$D/logs" "$D/boot.log"; }
LOGS=off
[ "$(tr 'A-Z' 'a-z' < "$P/settings.txt" 2>/dev/null | sed 's/#.*//' | tr -d ' \t\r"' | grep '^logs=' | tail -n 1)" != logs=on ] || LOGS=on
say() { [ "$ROOM" = 1 ] || return 0; printf '%s %s\n' "$(uptime_s)" "$1" >> "$D/boot.log"; }
stop() { say "stop: $1"; early_undo; sync; exit 0; }
# An early start that no session takes over: Mazda's own files again, and nobody
# left listening. The two services keep what they have loaded for this drive.
early_undo() {
    local f
    [ -e "$R/tmp/waa-early/done" ] || return 0
    rm -f "$R/tmp/waa-early/done"
    ! grep -q '^aapa=in-place$' "$R/tmp/waa-early/state" || umount -l "$R/usr/lib/libaap_interface.so" 2>/dev/null
    ! grep -q '^bds=in-place$' "$R/tmp/waa-early/state" || umount -l "$R/jci/bds/BdsConfiguration.xml" 2>/dev/null
    oc_back
    for f in $(sed -n 's/^\(mon\|red\)=\([0-9][0-9]*\)$/\2/p' "$R/tmp/waa-early/state"); do kill "$f" 2>/dev/null; done
    # Taken back in good order: nothing for the next start to count.
    rm -f "$D/early-used"
    say "early start taken back"
}
# Open Connect's wireless, which early.sh or a session has put aside: back from the
# next start of jciAAPA on, at the latest with the next start of the car.
oc_back() { [ ! -e "$R/tmp/waa-oc-wireless.on" ] || mv "$R/tmp/waa-oc-wireless.on" "$R/tmp/open-connect/feature/aa-wireless.on" 2>/dev/null; }
num() { local v=; read -r v < "$1" 2>/dev/null; case "$v" in ''|*[!0-9]*) v=0 ;; esac; echo "$v"; }
# One pop-up, once the screen is up, gone again after 20 s.
notice() {
    local pid
    [ -x "$DIALOG" ] || return 0
    while [ "$(uptime_s)" -lt "${WAA_UPTIME_MIN:-120}" ]; do sleep 2; done
    "$DIALOG" --info --title="WIRELESS ANDROID AUTO MOD" --text="$1" --no-cancel >/dev/null 2>&1 &
    pid=$!
    sleep "${WAA_NOTICE_SECS:-20}"
    kill "$pid" 2>/dev/null
}
if [ "$(wc -c < "$D/boot.log" 2>/dev/null || echo 0)" -gt 65536 ]; then
    tail -n 200 "$D/boot.log" > "$D/boot.log.new" && mv "$D/boot.log.new" "$D/boot.log"
fi
# The car's own unexpected-shutdown flag, for the log only.
say "boot, clock $(cat "$R"/sys/class/rtc/rtc*/since_epoch 2>/dev/null | head -n 1), flag $(head -c 1 "$R/tmp/mnt/data/unexpectedshutdownflag" 2>/dev/null)"
# A session log that is still here ended with the power going off or a crash.
# Keep the newest five; SAVE LOGS copies them to the stick.
if [ "$ROOM" = 0 ]; then rm -rf "$CRASH"
elif [ -s "$CRASH/last.txt" ]; then
    mkdir -p "$D/logs"
    for i in 4 3 2 1; do [ ! -f "$D/logs/session-$i.txt" ] || mv "$D/logs/session-$i.txt" "$D/logs/session-$((i + 1)).txt"; done
    mv "$CRASH/last.txt" "$D/logs/session-1.txt"
fi
[ ! -e "$D/disabled" ] || stop disabled

# --- Did the last start crash the car? ---
# install-patches.sh writes "attempt" just before the driver loads; it is
# refreshed below and removed once the start has worked. The car's wall clock
# starts at 0 on every boot, so the hardware clock is used: a car that is back
# within 3 minutes of the last refresh crashed. Anything else, or no usable
# clock, counts as a drive that ended early. Two crashes in a row, or six early
# ends in a row, turn the mod off.
rtc_s() { local f v=; for f in "$R"/sys/class/rtc/rtc*/since_epoch; do [ ! -r "$f" ] || { read -r v < "$f"; break; }; done; case "$v" in ''|*[!0-9]*) v=0 ;; esac; echo "$v"; }
if [ -f "$D/attempt" ]; then
    last=$(num "$D/attempt") now=$(rtc_s) gap=unknown
    [ "$last" = 0 ] || [ "$now" = 0 ] || gap=$((now - $(uptime_s) - last))
    if [ "$gap" != unknown ] && [ "$gap" -ge -10 ] && [ "$gap" -le 180 ]; then
        echo $(($(num "$D/crashes") + 1)) > "$D/crashes"
    else
        echo $(($(num "$D/early") + 1)) > "$D/early"
    fi
    rm -f "$D/attempt"
    : > "$D/slow-start"
    echo $(($(num "$D/slow-count") + 1)) > "$D/slow-count"
    say "unfinished start: gap $gap, crashes $(num "$D/crashes"), early ends $(num "$D/early")"
    if [ "$(num "$D/crashes")" -ge 2 ] || [ "$(num "$D/early")" -ge 6 ]; then
        : > "$D/disabled"
        sync
        notice "Wireless Android Auto turned itself off\nafter several failed starts.\nTo turn it on again, choose INSTALL from the USB stick."
        stop "turned off"
    fi
    sync
fi
# 1.6.0: an early start (early.sh) that did not end well. "early-used" is written
# before it touches anything and removed once it has worked, so a file from an
# earlier boot means that boot ended before that. Back within 3 minutes counts
# as a crash. Two crashes, or six starts that just ended early, and the early
# way stays off until the next INSTALL; the mod itself goes on as before.
E=$R/tmp/waa-early
early_off() { : > "$D/no-early"; rm -f "$D/try" "$D/early-used"; say "early start off: $1"; sync; }
if [ -f "$D/early-used" ] && [ ! -d "$E" ]; then
    last=$(num "$D/early-used") now=$(rtc_s) gap=unknown
    [ "$last" = 0 ] || [ "$now" = 0 ] || gap=$((now - $(uptime_s) - last))
    if [ "$gap" != unknown ] && [ "$gap" -ge -10 ] && [ "$gap" -le 180 ]; then
        echo $(($(num "$D/early-crashes") + 1)) > "$D/early-crashes"
    else
        echo $(($(num "$D/early-ends") + 1)) > "$D/early-ends"
    fi
    rm -f "$D/early-used"
    say "unfinished early start: gap $gap, crashes $(num "$D/early-crashes"), ends $(num "$D/early-ends")"
    if [ "$(num "$D/early-crashes")" -ge 2 ] || [ "$(num "$D/early-ends")" -ge 6 ]; then early_off unfinished; fi
    sync
fi
[ ! -s "$E/state" ] || say "early: $(tr '\n' ' ' < "$E/state" | sed 's/ $//')"
# After a good start: the next one may be early. An early one that brought no
# connection although the phone had called ("early-bad", install-patches.sh)
# counts; two of them turn the early way off.
early_arm() {
    if [ "$EARLY" = 1 ]; then
        rm -f "$D/early-used"
        [ -e "$D/early-bad" ] || rm -f "$D/early-crashes" "$D/early-ends"
    fi
    early_try
}
# install-patches.sh leaves "early-bad" when the phone took no answer until BDS
# was restarted. Two such early starts in a row, without one that connected by
# itself in between, end the early way.
early_bads() {
    if [ -e "$D/early-bad" ]; then
        current || return 0
        rm -f "$D/early-bad"
        BAD=1
        echo $(($(num "$D/early-bads") + 1)) > "$D/early-bads"
        [ "$(num "$D/early-bads")" -lt 2 ] || early_off "no connection"
    elif [ "$BAD" = 0 ] && [ -e "$D/early-bads" ] && grep -q ' viewing-start$' "$RUN/WAA-STEP5C-RUN1/marks.txt" 2>/dev/null; then
        rm -f "$D/early-bads"
    fi
}
# The kit is saved once the phone has connected, which can be long after the
# start was called good: asked again on every round.
early_try() {
    [ "$EARLY" = 0 ] || early_bads
    [ ! -e "$D/try" ] && [ ! -e "$D/no-early" ] && [ -f "$D/kit/KIT.SHA256" ] && current || return 0
    : > "$D/try"
    sync
}
# 1.6.0: a failed start makes the next one slow. A good slow one clears that
# again (before, it stayed for good); after the third failure it stays.
slow_mark() { : > "$D/slow-start"; echo $(($(num "$D/slow-count") + 1)) > "$D/slow-count"; }
slow_clear() { [ ! -e "$D/slow-start" ] || [ "$(num "$D/slow-count")" -ge 3 ] || rm -f "$D/slow-start"; }
started_ok() { rm -f "$D/attempt" "$D/crashes" "$D/early"; sync; }

V=$(sed -n 's/^JCI_SW_VER="*\([^"]*\).*/\1/p' "$R/jci/version.ini" | tr -d '\r')$(sed -n 's/^JCI_SW_VER_PATCH="*\([^"]*\).*/\1/p' "$R/jci/version.ini" | tr -d '\r')
case "$V" in *_74.00.324A) ;; *) stop firmware ;; esac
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
IDS=" $(tr '\r\n' '  ' < "$P/usb-ids.txt") "
# Uninstalled, or replaced by a new install: the running copy is out of date.
ME=$(stat -c %i "$P/boot.sh")
current() { [ "$(stat -c %i "$P/boot.sh" 2>/dev/null)" = "$ME" ] && [ ! -e "$D/disabled" ]; }
payload_ok() {
    # One openssl for all files: one for each took seconds during the car's start.
    ( cd "$P" && [ -s PAYLOAD.SHA256 ] || exit 1
      set --
      want=
      while read -r h f; do want="$want $h"; set -- "$@" "$f"; done < PAYLOAD.SHA256
      [ "$#" -gt 0 ] && [ "$(echo $(openssl dgst -sha256 "$@" 2>/dev/null | sed 's/^.*)= *//'))" = "$(echo $want)" ] )
}
# "logs = on": the newest three run folders of sessions that ended with the car
# still on. At most 128 KB a file and 2 MB a folder.
save_run() {
    local d f
    [ "$LOGS" = on ] && current && room || return 0
    mkdir -p "$D/runs" || return 0
    rm -rf "$D/runs/3"
    [ ! -d "$D/runs/2" ] || mv "$D/runs/2" "$D/runs/3"
    [ ! -d "$D/runs/1" ] || mv "$D/runs/1" "$D/runs/2"
    mkdir "$D/runs/1" || return 0
    for d in "$RUN"/WAA-STEP5C-RUN*; do
        [ -d "$d" ] || continue
        for f in "$d"/*; do
            [ -f "$f" ] || continue
            [ "$(du -sk "$D/runs/1" | cut -f1)" -lt 1920 ] || break
            tail -c 131072 "$f" > "$D/runs/1/${f##*/}"
        done
    done
    sync
}
# 1.5.2: when is this storage there? Its device node is made just before it is
# mounted; emmc_mount.ready is the car's own mark (about 24 s). Log only; an
# early start comes before that mark and has logged its own time.
a=$(stat -c %Z "$R/dev/mmcblk0p2" 2>/dev/null) b=$(stat -c %Y "$R/var/run/emmc_mount.ready" 2>/dev/null)
case "$a:$b" in *[!0-9:]*|:*|*:) [ -s "$E/state" ] || say "storage: unknown" ;; *) say "storage: $((a - b)) s after emmc_mount" ;; esac
cycles=0 loose=0
while :; do
    n=0
    # Out again since early.sh: a session all the same. It sees that the dongle is
    # gone and gives the car its own files and Open Connect its wireless back.
    until dongle || [ -e "$E/done" ]; do
        [ "$n" = 1 ] || say "waiting for the dongle"
        n=1
        sleep "$TICK"
        current || { [ ! -d "$D" ] || say "stop: replaced"; exit 0; }
    done
    current || { early_undo; exit 0; }
    cycles=$((cycles + 1))
    [ "$cycles" -le 20 ] || stop "too many restarts"
    payload_ok || stop payload
    # A session started from the stick has priority, and so do its results.
    [ ! -d "$LOCK" ] && [ ! -e "$RUN/RUN-BASE" ] || stop busy
    rm -rf "$RUN"
    ( umask 077; mkdir "$RUN" ) && cp -p "$P"/* "$RUN/" && : > "$RUN/RESIDENT" || { rm -rf "$RUN"; stop copy; }
    slow=0
    [ ! -e "$D/slow-start" ] || slow=1
    # The files put in place by early.sh are there for the first session only.
    EARLY=0 BAD=0
    [ ! -e "$E/done" ] || { mv "$E/done" "$E/adopted" && EARLY=1; }
    say "start $cycles, slow $slow, early $EARLY"
    ( cd "$RUN" && WAA_EARLY=$EARLY WAA_RESIDENT=1 WAA_SLOW_START=$slow WAA_USBWIFI_STAGED=1 exec sh "$RUN/install-patches.sh" </dev/null >/dev/null 2>&1 ) &
    pid=$!
    good=0 ready=0 conn=0
    while kill -0 "$pid" 2>/dev/null; do
        sleep "$TICK"
        [ "$good" = 0 ] || { early_try; continue; }
        # 1.6.2: a phone that has been connected for ten seconds is proof enough.
        # Before, a restart by the driver soon after that looked like a crash.
        if [ "$conn" = 0 ] && grep -q ' session-connected$' "$RUN"/WAA-STEP5C-RUN1/marks.txt 2>/dev/null; then conn=$(uptime_s); fi
        if [ "$ready" = 0 ] && grep -q ' bds-ready$' "$RUN"/WAA-STEP5C-RUN1/marks.txt 2>/dev/null; then ready=$(uptime_s); fi
        if { [ "$conn" != 0 ] && [ $(($(uptime_s) - conn)) -ge "$CONN_SECS" ]; } ||
            { [ "$ready" != 0 ] && [ $(($(uptime_s) - ready)) -ge "$GOOD_SECS" ]; }; then
            good=1
            current && slow_clear && started_ok && early_arm
            say "running"
            continue
        fi
        # The time only: this decides crash or early end at the next boot.
        [ ! -f "$D/attempt" ] || { rtc_s > "$D/attempt.new" && mv "$D/attempt.new" "$D/attempt" && sync; }
    done
    wait "$pid" 2>/dev/null
    current && started_ok
    # Over before it was called good, but the car's own state is back: no fault.
    [ "$EARLY" = 0 ] || ! grep -q '^recovery=restored$' "$RUN/WAA-STEP5C-RUN1/report.txt" 2>/dev/null || ! current || rm -f "$D/early-used"
    REP="$RUN/WAA-STEP5C-RUN1/report.txt"
    result=$(sed -n 's/^result=//p' "$REP" 2>/dev/null | tail -n 1)
    recovery=$(sed -n 's/^recovery=//p' "$REP" 2>/dev/null | tail -n 1)
    ack=$(sed -n 's/^done_ack=//p' "$REP" 2>/dev/null | tail -n 1)
    save_run
    rm -rf "$RUN"
    current || { oc_back; exit 0; }
    say "ended: ${result:-none} ${ack:-none} ${recovery:-none}"
    # A fault: wait the full two minutes from the next start on.
    case "$ack:$recovery" in dongle-out:restored|dongle-out:not-needed) ;; *) ! current || slow_mark ;; esac
    case "$recovery" in restored|not-needed) ;; *) oc_back; stop "stock state not confirmed" ;; esac
    # Unplugged (or a loose contact): start again when it is back. Any other
    # end is a fault; one try per drive is enough. A dongle that leaves by itself
    # while it is being set up gets three.
    if [ "$ack" != dongle-out ]; then ! dongle || stop "failed"
    elif [ "$good" = 0 ] && dongle; then
        loose=$((loose + 1))
        [ "$loose" -lt 3 ] || stop "the dongle does not stay"
    fi
done
