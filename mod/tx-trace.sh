#!/bin/sh
# Bounded stock wl12xx TX debugging. Usage: sh tx-trace.sh tx-trace.awk [1..60] [64|6208]
# Stdout contains only pointer-free numeric events and fixed status tokens.
# The driver's debug_level must be 0; save/restore it on every trapped exit.
# Non-destructive dmesg snapshots are filtered before any disk write. WAA_ROOT
# prefixes /sys and /proc for the desktop harness; no radio settings change.
PARSER=$1
SECS=${2:-20}
# 64 = DEBUG_TX alone; 6208 adds 2048 (MAC80211) and 4096 (CMD) for the
# station join steps (1.0.57). 512 (CRYPT) would dump key bytes: never.
MASK=${3:-64}
ROOT=${WAA_ROOT:-}
DEBUG="$ROOT/sys/module/wl12xx/parameters/debug_level"
STATE_DIR=
ACTIVE=0
OLD=
END_TIME=0

skip() { printf 'trace st=unavailable reason=%s\n' "$1"; exit 1; }
uptime_read() {
    local up rest
    read -r up rest < "$ROOT/proc/uptime" 2>/dev/null || return 1
    awk -v n="$up" 'BEGIN { if (n ~ /^[0-9]+([.][0-9]+)?$/) print n; else exit 1 }'
}
cleanup() {
    local rc=$? restored=no now
    # Ignore, not default: a TERM landing while this handler runs (the trace
    # ended on its own just as its owner stopped it) must not skip the restore.
    trap - 0
    trap '' 1 2 15
    if [ "$ACTIVE" = 1 ]; then
        # Restore before parsing/exporting the final summary, including on TERM.
        if printf '%s\n' "$OLD" > "$DEBUG" 2>/dev/null; then
            read -r now < "$DEBUG" 2>/dev/null
            [ "$now" = "$OLD" ] && restored=yes
        fi
        printf 'trace restore=%s\n' "$restored"
        now=$(uptime_read) || now=$END_TIME
        awk -v mode=finish -v state="$STATE_DIR/events" -v end="$now" -f "$PARSER" /dev/null
        if [ "$restored" != yes ]; then rc=1; fi
    fi
    if [ -n "$STATE_DIR" ]; then
        rm -f "$STATE_DIR/events"
        rmdir "$STATE_DIR" 2>/dev/null
    fi
    exit "$rc"
}
trap cleanup 0
# Signals only raise a flag that the loop honours. An `exit` run from a
# signal trap while the exit handler has already begun (the trace ending
# just as its owner stops it) would abandon the restore half-way.
STOP=0
trap 'STOP=129' 1
trap 'STOP=130' 2
trap 'STOP=143' 15

[ -r "$PARSER" ] || skip parser
SECS=$(awk -v n="$SECS" 'BEGIN { if (n ~ /^[0-9]+$/ && n + 0 >= 1 && n + 0 <= 60) printf "%d", n; else exit 1 }') || skip duration
case "$MASK" in 64|6208) ;; *) skip mask ;; esac
[ -r "$DEBUG" ] && [ -w "$DEBUG" ] || skip debug-param
read -r OLD < "$DEBUG" 2>/dev/null || skip debug-read
case "$OLD" in ''|*[!0-9]*) skip debug-value ;; esac
# Do not replace another observer's active debugging or inherit broader bits.
[ "$OLD" = 0 ] || skip debug-active
START_TIME=$(uptime_read) || skip uptime
END_TIME=$START_TIME
probe=$(dmesg 2>/dev/null | awk -v mode=probe -f "$PARSER")
[ "$probe" = ok ] || skip kernel-timestamps
umask 077
STATE_DIR=$(mktemp -d "${TMPDIR:-/tmp}/waa-tx.XXXXXX") || skip workspace
chmod 700 "$STATE_DIR" || skip workspace
: > "$STATE_DIR/events"
# Mask 64 is DEBUG_TX in this exact 324A module: wl1271_tx_complete tests
# debug_level & 64 at .text+0xcb18 and +0xcd08. Its __param permission is 0600.
# 2048: wl12xx_op_sta_state tests it at .text+0x143c; 4096: the peer
# add/remove/set-state commands at +0xa35c, +0xa4f8, +0xa28c.
ACTIVE=1
printf '%s\n' "$MASK" > "$DEBUG" 2>/dev/null || skip debug-write
read -r check < "$DEBUG" 2>/dev/null
[ "$check" = "$MASK" ] || skip debug-readback
printf 'trace st=running seconds=%s debug=%s\n' "$SECS" "$MASK"
# RUN211 logged over six minutes before the 60-poll loop finished. Count parsing and disk
# time against the budget. Keep the iteration limit for a stuck clock.
deadline=$((${START_TIME%%.*} + SECS))
i=0
while [ "$i" -lt "$SECS" ]; do
    [ "$STOP" = 0 ] || exit "$STOP"
    sleep 1
    [ "$STOP" = 0 ] || exit "$STOP"
    END_TIME=$(uptime_read) || exit 1
    # A one-second request still gets its first snapshot.
    [ "$i" = 0 ] || [ "${END_TIME%%.*}" -lt "$deadline" ] || break
    dmesg 2>/dev/null | awk -v mode=collect -v state="$STATE_DIR/events" \
        -v start="$START_TIME" -f "$PARSER" || exit 1
    END_TIME=$(uptime_read) || exit 1
    [ "${END_TIME%%.*}" -lt "$deadline" ] || break
    i=$((i + 1))
done
[ "$STOP" = 0 ] || exit "$STOP"
printf 'trace st=complete\n'
