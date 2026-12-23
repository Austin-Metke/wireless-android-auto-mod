#!/bin/sh
# Rescue access for the installed mod: SSH over a USB Ethernet adapter, on
# 192.168.77.1 port 36001, public key only. The boot hook starts it separately
# from boot.sh, so it works when the rest of the mod does not. Installed with
# "ethernet_ssh = on" and WAA-SSH.pub on the stick; otherwise it exits at once.
# To remove the mod from here: sh /tmp/mnt/data_persist/waa/payload/resident.sh uninstall
R=${WAA_ROOT:-}
P=$R/tmp/mnt/data_persist/waa/payload
KEY=$P/rescue.pub
W=$R/tmp/waa-eth
IP=192.168.77.1
PORT=36001
SSHD=$R/usr/sbin/sshd
MODS=$R/lib/modules/3.0.35/kernel/drivers/net/usb
[ -s "$KEY" ] || exit 0
if [ -z "$R" ]; then
    PATH="/sbin:/bin:/usr/sbin:/usr/bin${PATH:+:$PATH}"
    export PATH
fi
mkdir "$R/tmp/waa-rescue.lock" 2>/dev/null || exit 0
# Kept in RAM: uninstalling over this connection must not end it.
K=$R/tmp/waa-rescue.lock/key
( umask 077; cat "$KEY" > "$K" )
IF= PID= MINE=0 LOADED=0
pick() {
    local d v want
    for want in asix cdc_ether cdc_ncm; do
        for d in "$R"/sys/class/net/*; do
            v=$(readlink "$d/device/driver" 2>/dev/null) || continue
            [ "${v##*/}" = "$want" ] || continue
            IF=${d##*/}
            [ "${#IF}" -gt 11 ] || return 0
        done
    done
    IF=
    return 1
}
# The car loads usbnet and asix itself. The rest once, not during its startup,
# and cdc_ncm only when the others found nothing: Mazda's MirrorLink rule runs
# its own network setup on such adapters.
load() {
    local up rest m
    [ "$LOADED" -lt 4 ] || return 0
    read -r up rest < "$R/proc/uptime"
    [ "${up%%.*}" -ge 60 ] || return 0
    LOADED=$((LOADED + 1))
    case "$LOADED" in 1) set -- usbnet asix cdc_ether ;; 4) set -- cdc_ncm ;; *) return 0 ;; esac
    for m in "$@"; do
        grep -q "^$m " "$R/proc/modules" 2>/dev/null || insmod "$MODS/$m.ko" >/dev/null 2>&1
    done
}
alive() { [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; }
rule() { iptables "$@" -i "$IF" -d "$IP" -p tcp --dport "$PORT" -j ACCEPT >/dev/null 2>&1; }
# Repeated on every pass: the car's own startup may still reset the interface
# or the firewall after this script has set them up.
up() {
    ifconfig "$IF" up >/dev/null 2>&1
    ifconfig "$IF:waa" "$IP" netmask 255.255.255.0 >/dev/null 2>&1 || return 1
    iptables -nL INPUT 2>/dev/null | grep -q "dpt:$PORT" || rule -I INPUT 1
    ! alive || return 0
    if [ "$MINE" = 0 ]; then
        # A session started from the stick has its own SSH there.
        ( umask 077; mkdir "$W" ) 2>/dev/null || return 1
        MINE=1
    fi
    cp "$K" "$W/authorized_keys" && chmod 0600 "$W/authorized_keys" || return 1
    [ -s "$W/hostkey" ] || ssh-keygen -t ecdsa -f "$W/hostkey" -N '' -C waa >/dev/null 2>&1 || return 1
    ( umask 077; cat > "$W/sshd_config" ) <<EOF
Port $PORT
ListenAddress $IP
HostKey $W/hostkey
PermitRootLogin without-password
PasswordAuthentication no
ChallengeResponseAuthentication no
PubkeyAuthentication yes
AuthorizedKeysFile $W/authorized_keys
PidFile $W/sshd.pid
UsePrivilegeSeparation no
StrictModes no
ClientAliveInterval 15
ClientAliveCountMax 4
EOF
    "$SSHD" -D -e -f "$W/sshd_config" >/dev/null 2>"$W/sshd.err" &
    PID=$!
}
down() {
    [ "$MINE" = 1 ] || return 0
    [ -z "$PID" ] || { kill "$PID" 2>/dev/null; wait "$PID" 2>/dev/null; PID=; }
    IF=$LAST
    rule -D INPUT
    IF=
    rm -rf "$W"
    MINE=0
}
LAST=
while :; do
    if pick; then
        [ -z "$LAST" ] || [ "$LAST" = "$IF" ] || { n=$IF; down; IF=$n; }
        # Checked before anything is touched: that SSH is not ours.
        if [ "$MINE" = 1 ] || [ ! -e "$W" ]; then LAST=$IF; up; fi
    else
        down
        LAST=
        load
    fi
    sleep "${WAA_TICK:-5}"
done
