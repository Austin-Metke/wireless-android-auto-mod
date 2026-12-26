#!/bin/sh
# Wireless Android Auto Mod: starts in the background and never blocks boot.
setsid /bin/sh -c 'P=/tmp/mnt/data_persist/waa/payload; n=0
while [ ! -r "$P/early.sh" ] && [ "$n" -lt 100 ]; do usleep 200000 || sleep 1; n=$((n + 1)); done
[ ! -r "$P/early.sh" ] || exec /bin/sh "$P/early.sh"' </dev/null >/dev/null 2>&1 &
exit 0
