#!/bin/sh
# Wireless Android Auto Mod: starts in the background and never blocks boot.
setsid /bin/sh -c 'F=/tmp/mnt/data_persist/waa/payload/boot.sh; n=0
while [ ! -r "$F" ] && [ "$n" -lt 60 ]; do sleep 1; n=$((n + 1)); done
[ ! -r "$F" ] || exec /bin/sh "$F"' </dev/null >/dev/null 2>&1 &
exit 0
