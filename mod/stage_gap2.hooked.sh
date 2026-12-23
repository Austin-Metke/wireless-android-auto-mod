#!/bin/sh
# Wireless Android Auto Mod: starts in the background and never blocks boot.
setsid /bin/sh -c 'P=/tmp/mnt/data_persist/waa/payload; n=0
while [ ! -r "$P/boot.sh" ] && [ "$n" -lt 60 ]; do sleep 1; n=$((n + 1)); done
[ ! -r "$P/rescue.sh" ] || /bin/sh "$P/rescue.sh" &
[ ! -r "$P/boot.sh" ] || exec /bin/sh "$P/boot.sh"' </dev/null >/dev/null 2>&1 &
exit 0
