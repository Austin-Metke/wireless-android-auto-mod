// wait_boot and services_settled (1.3.0) with a stubbed clock, in the car's
// busybox ash. Usage: node test-fast-start.mjs ROOTFS
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const here = path.dirname(new URL(import.meta.url).pathname), rootfs = path.resolve(process.argv[2]);
const src = fs.readFileSync(path.join(here, 'stick.sh'), 'utf8');
const fn = n => src.match(new RegExp(`^${n}\\(\\) \\{\\n[\\s\\S]*?^\\}\\n`, 'm'))[0];
const num = n => src.match(new RegExp(`^${n}=\\$\\{WAA_${n}:-(\\d+)\\}`, 'm'))[1];
assert.deepEqual([num('FAST_MIN'), num('FAST_RESTART'), num('FAST_FLOOR')], ['45', '80', '55']);
// up: services appear at this second; pid: the shell expression for jciAAPA's PID.
const run = (start, up, pid = 'echo 7', ap = 10, sm = 999, file = '/nonexistent') => execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c', `
T=${start}; FAST=1 FAST_MIN=45 FAST_RESTART=80 FAST_FLOOR=55 UPTIME_MIN=120 AAPA=a
up_now() { echo $T; }; sleep() { T=$((T + $1)); }; kv() { echo "$1=$2"; }; cap999() { echo $1; }; fail() { echo "fail=$1"; exit; }
on_bus() { [ $T -ge ${up} ]; }; first_pid() { echo 9; }; proc_pid() { if [ $1 = a ]; then ${pid}; else echo 8; fi; }
sm_running() { [ $T -ge ${sm} ]; }; SM_EVENTS=${file}
wait_slow() { [ $T -ge 120 ] || T=120; }
${fn('services_up')}${fn('services_settled')}${fn('wait_boot').replace(/ {4}deadline=[\s\S]*/, '    wait_slow\n}\n')}
wait_boot; echo "begin=$T"; AAPA_PID=$(proc_pid a) SVC_PID=8 BDS_PID=9; T=$((T + ${ap})); services_settled; echo "pid=$AAPA_PID"`], { encoding: 'utf8' });
for (const [name, out, re] of [
  ['normal cold start', run(20, 40), /^begin=45\nstart_signal=no-file\nfast_start=yes\nrestart_at_s=80\npid=7\n$/],
  ['services come late', run(20, 95), /^begin=95\nstart_signal=no-file\nfast_start=yes\nrestart_at_s=105\n/],
  ['services never seen: the old limit', run(20, 999), /^begin=120\n/],
  ['a service was replaced: wait for 120 s, use the new one', run(20, 40, '[ $T -lt 70 ] && echo 7 || echo 17'), /^begin=45\nstart_signal=no-file\nfast_start=unsettled\nrestart_at_s=120\npid=17\n$/],
  ['dongle plugged in later: no wait', run(500, 40), /^begin=500\nstart_signal=no-file\nfast_start=yes\nrestart_at_s=510\n/],
  ['signal at 42 s: not before 55 s', run(20, 40, 'echo 7', 10, 42), /^begin=42\nstart_signal=sm-running\nfast_start=yes\nrestart_at_s=55\n/],
  ['signal at 63 s: go then', run(20, 40, 'echo 7', 2, 63), /^begin=45\nstart_signal=sm-running\nfast_start=yes\nrestart_at_s=63\n/],
  ['signal at 42 s but a service was replaced: 120 s', run(20, 40, '[ $T -lt 50 ] && echo 7 || echo 17', 10, 42), /^begin=42\nstart_signal=sm-running\nfast_start=unsettled\nrestart_at_s=120\npid=17\n$/],
  ['signal too late: 80 s as before', run(20, 40, 'echo 7', 10, 90, '/etc/passwd'), /^begin=45\nstart_signal=none\nfast_start=yes\nrestart_at_s=80\n/],
  ['1.4.1: services at 47 s: the dongle starts then, the restart still waits', run(20, 47, 'echo 7', 8, 57), /^begin=47\nstart_signal=sm-running\nfast_start=yes\nrestart_at_s=57\n/],
]) { assert.match(out, re, `${name}:\n${out}`); console.log(`ok - ${name}`); }

// 1.4.1: jciAAPA gets a short first check, and a second one after BDS.
const still = (fast, pid, bus) => execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c',
  `FAST=${fast} AAPA=a NEW_PID=7\nproc_pid() { echo ${pid}; }; on_bus() { return ${bus}; }\n${fn('aapa_still_up')}\naapa_still_up; echo $?`], { encoding: 'utf8' }).trim();
assert.deepEqual([still(1, 7, 0), still(1, 8, 0), still(1, '', 0), still(1, 7, 1), still(0, 8, 1)], ['0', '1', '1', '1', '0']);
const wait = (secs, dies) => execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c',
  `STABLE_SECS=15 READY_SECS=90 AAPA=a S=0\nsleep() { S=$((S + $1)); echo slept=$1 >&2; }; proc_pid() { [ $S -ge ${dies} ] && echo 9 || echo 7; }; on_bus() { return 0; }\n${fn('wait_aapa')}\nwait_aapa 5 ${secs} 2>&1; echo rc=$?`], { encoding: 'utf8' });
assert.equal(wait('', 99), 'slept=15\n7\nrc=0\n'); assert.equal(wait(3, 99), 'slept=3\n7\nrc=0\n'); assert.equal(wait(3, 2), 'slept=3\nrc=1\n');
assert.match(src, /mark bds-ready\naapa_still_up \|\| \{[\s\S]{0,120}fail aapa-not-ready[^\n]*\n\}\nvideo_unlock_start/);
assert.match(src, /\[ "\$FAST" = 1 \] && stable1=\$FAST_STABLE \|\| stable1=\$STABLE_SECS/);
console.log('ok - jciAAPA: short check first, checked again after BDS');
