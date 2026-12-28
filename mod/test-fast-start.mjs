// wait_boot and services_settled (1.3.0) with a stubbed clock, in the car's
// busybox ash. Usage: node test-fast-start.mjs ROOTFS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
${fn('services_up')}${fn('services_same')}${fn('services_settled')}${fn('wait_boot').replace(/ {4}deadline=[\s\S]*/, '    wait_slow\n}\n')}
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
const waitMore = src.match(/^wait_more\(\).*\n/m)[0];
const wait = (secs, dies) => execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c',
  `STABLE_SECS=15 READY_SECS=90 AAPA=a S=0\nsleep() { S=$((S + $1)); echo slept=$1 >&2; }; proc_pid() { [ $S -ge ${dies} ] && echo 9 || echo 7; }; up_now() { echo $S; }; on_bus() { return 0; }\n${waitMore}${fn('wait_aapa')}\nwait_aapa 5 ${secs} 2>&1; echo rc=$?`], { encoding: 'utf8' });
assert.equal(wait('', 99), 'slept=15\n7\nrc=0\n'); assert.equal(wait(3, 99), 'slept=3\n7\nrc=0\n'); assert.equal(wait(3, 2), 'slept=3\nrc=1\n');
assert.match(src, /\nfi\nmark bds-ready\naapa_still_up \|\| \{[\s\S]{0,120}fail aapa-not-ready[^\n]*\n\}\nvideo_unlock_start/);
assert.match(src, /\[ "\$FAST" = 1 \] && stable1=\$FAST_STABLE \|\| stable1=\$STABLE_SECS/);
console.log('ok - jciAAPA: short check first, checked again after BDS');

// 1.4.2: the phone is answered once jciBCA is back after our BDS restart.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-bca-'));
const bca = (events, now, calls = 0) => {
  if (events !== null) fs.writeFileSync(path.join(tmp, 'sm'), events); else fs.rmSync(path.join(tmp, 'sm'), { force: true });
  fs.writeFileSync(path.join(tmp, 'pty.events'), '/dev/pts/1\n'.repeat(calls));
  return execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c', `
T=${now} SM_EVENTS=${tmp}/sm WORK=${tmp} BCA_SECS=30 BCA_SETTLE=2 FIRST_EVENT=1
up_now() { echo $T; }; kv() { echo "$1=$2"; }; mark() { echo "$T $1"; }
sleep() { T=$((T + $1)); [ $T != 128 ] || echo '9237,jciBCA,SM_SVC_CMD_STARTED,128.4' >> $SM_EVENTS; }
${fn('sm_event')}${src.match(/^bca_back\(\).*\n/m)[0]}${fn('bca_wait')}
bca_wait 108; echo "event=$FIRST_EVENT t=$T"`], { encoding: 'utf8' });
};
const boot = '2808,jciBCA,SM_SVC_CMD_STARTED,35.661\nNot available,ServiceManager,SM_SERVER_CMD_RUNNING,57.252\nNot available,bds,SM_SVC_CMD_STOPPED,108.378\n';
assert.equal(bca(null, 120), 'bca_wait=no-file\nevent=1 t=120\n');
assert.equal(bca('SM_SERVER_CMD_RUNNING\n', 120), 'bca_wait=no-file\nevent=1 t=120\n');
assert.equal(bca(boot, 120), '128 bca-back\nbca_wait=ok\nevent=1 t=130\n', 'the start at 35 s does not count');
assert.equal(bca(boot, 120, 3), '128 bca-back\nbca_wait=ok\nevent=3 t=130\n', 'only the last call is answered');
assert.equal(bca(boot, 129), 'bca_wait=timeout\n138 bca-timeout\nevent=1 t=138\n');
assert.equal(bca(`${boot}9237,jciBCA,SM_SVC_CMD_STARTED,129.673\n`, 131), '131 bca-back\nbca_wait=ok\nevent=1 t=133\n', 'already back');
// 1.5.0: gone at the limit and not back yet: 15 s more, not an answer in between.
const gone = '9237,jciBCA,SM_SVC_CMD_STOPPED,137.1\n';
assert.equal(bca(boot + gone, 129), 'bca_wait=timeout\n153 bca-timeout\nevent=1 t=153\n');
assert.equal(bca('9237,jciBCA,SM_SVC_CMD_STOPPED,20.1\n' + boot, 129), 'bca_wait=timeout\n138 bca-timeout\nevent=1 t=138\n', 'an old stop does not count');
fs.rmSync(tmp, { recursive: true });
assert.match(src, /BDS_AT=\$\(up_now\)\n    mark bds-restart-sent/);
assert.match(src, /video_unlock_start\nsession_watch_start\n# Early start[^\n]*\n\[ "\$EARLY_BDS" = 0 \] \|\| BCA_SETTLE=0\nbca_wait "\$BDS_AT"\n/);
assert.match(src, /\nevent=\$FIRST_EVENT\n/);
console.log('ok - jciBCA: waited for, with a limit; a missing event file changes nothing');

// 1.5.0: BDS first. The clock and the car's services are stubs; the second
// restart must wait for the service manager's own event, with a limit.
const first = ({ started, back = 6, dies = 9999, file = true }) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-bds-'));
  if (file) fs.writeFileSync(path.join(d, 'sm'), '1467,bds,SM_SVC_CMD_STARTED,31.298\nx,ServiceManager,SM_SERVER_CMD_RUNNING,57.252\n');
  try { return execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c', `
echo 60 > ${d}/t; SM_EVENTS=${d}/sm SM_WAIT=20 STABLE_SECS=15 READY_SECS=90 TEST_SHA256=good BEFORE_BDS=5 WAA_ROOT=
up_now() { cat ${d}/t; }; date() { up_now; }; kv() { echo "$1=$2"; }; mark() { echo "$(up_now) $1"; }; fail() { echo "$(up_now) fail=$1"; exit; }
add() { T=$(($(up_now) + $1)); echo $T > ${d}/t; }
sleep() { add $1; [ ! -f $SM_EVENTS ] || [ $T -lt ${started} ] || grep -q ',${started}.4' $SM_EVENTS || echo '7,bds,SM_SVC_CMD_STARTED,${started}.4' >> $SM_EVENTS; }
first_pid() { local T=$(up_now); if [ $T -ge ${dies} ]; then echo 8; elif [ $T -ge $((60 + ${back})) ]; then echo 7; else echo 5; fi; }
sha256_of() { [ $(up_now) -ge $((60 + ${back})) ] && echo good || echo old; }; on_bus() { [ $(up_now) -ge $((60 + ${back})) ]; }
BDS_RESTARTED=0; bds_begin() { BDS_AT=$(up_now); echo "$BDS_AT restart"; }
${fn('sm_event')}${fn('bds_same')}${waitMore}${fn('wait_bds_new')}${fn('bca_kick_done')}${fn('bds_first')}${fn('bds_first_done')}
bds_first; add 2; bds_first_done; echo "$(up_now) done"`], { encoding: 'utf8' }); } finally { fs.rmSync(d, { recursive: true }); }
};
assert.equal(first({ started: 68 }), '60 restart\n68 bds-back\n81 done\n', 'waits for the event, then watches BDS for 15 s in all');
assert.equal(first({ started: 500 }), '60 restart\nbds_started=timeout\n80 bds-back\n82 done\n', 'no event: 20 s at most');
assert.equal(first({ started: 500, file: false }), '60 restart\n66 bds-back\n81 done\n', 'no event file: BDS itself');
assert.equal(first({ started: 66, dies: 68 }), '60 restart\n66 bds-back\n81 fail=bds-not-ready\n', 'a BDS that is replaced again is a fault');
assert.equal(first({ started: 66, back: 200 }), '60 restart\n150 fail=bds-not-ready\n');
const at = t => { const i = src.indexOf(t); assert.ok(i > 0, t); return i; };
assert.ok(at('    [ "$BDS_RESTARTED" = 1 ] || services_settled\n    kv restart_order bds-first\n    bds_first\n') < at('\nshim_up wireless\n'));
assert.match(src, /\nif \[ "\$FAST" = 1 \]; then\n    bds_first_done\nelse\n    bds_begin\n    wait_bds_ready /, 'the slow start keeps the old order');
console.log('ok - 1.5.0: BDS first, jciAAPA once the service manager reports it started');

// 1.5.0: one openssl for many files must still catch every single bad one.
const hd = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-hash-')), names = ['a', 'b.ko', 'c.sh'];
const hash = f => createHash('sha256').update(fs.readFileSync(path.join(hd, f))).digest('hex');
for (const n of names) fs.writeFileSync(path.join(hd, n), `file ${n}\n`);
fs.writeFileSync(path.join(hd, 'PAYLOAD.SHA256'), names.map(n => `${hash(n)}  ${n}\n`).join(''));
const bootSrc = fs.readFileSync(path.join(here, 'boot.sh'), 'utf8'), pay = bootSrc.match(/^payload_ok\(\) \{\n[\s\S]*?^\}\n/m)[0];
const ossl = `openssl() { ${'/usr/bin/qemu-arm-static'} -L ${rootfs} ${rootfs}/usr/bin/openssl "$@"; }`;
const ok = () => execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c', `P=${hd}\n${ossl}\n${pay}\npayload_ok; echo $?`], { encoding: 'utf8' }).trim();
const list = (...f) => execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c', `${ossl}\n${src.match(/^sha256_list\(\).*\n/m)[0]}\nsha256_list ${f.map(x => path.join(hd, x)).join(' ')}`], { encoding: 'utf8' }).trim().split('\n');
assert.equal(ok(), '0'); assert.deepEqual(list(...names), names.map(hash));
for (const n of names) {
  const p = path.join(hd, n), was = fs.readFileSync(p);
  fs.appendFileSync(p, 'x'); assert.equal(ok(), '1', `${n} changed`);
  fs.rmSync(p); assert.equal(ok(), '1', `${n} missing`); fs.writeFileSync(p, was); assert.equal(ok(), '0');
}
fs.writeFileSync(path.join(hd, 'PAYLOAD.SHA256'), ''); assert.equal(ok(), '1', 'an empty list is not a pass');
fs.rmSync(hd, { recursive: true });
console.log('ok - 1.5.0: files checked in one pass, every changed or missing one is still caught');

// 1.5.0: installed, records are in RAM: no flush. From the stick: one for each.
const fl = r => execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c', `RESIDENT=${r} OUT=$(mktemp -d); sync() { echo sync; }\n${['flush', 'kv', 'mark'].map(n => src.match(new RegExp(`^${n}\\(\\) .*\\n`, 'm'))[0]).join('')}kv a b; mark c; cat $OUT/report.txt; rm -r $OUT`], { encoding: 'utf8' });
assert.equal(fl(1), 'a=b\n'); assert.equal(fl(0), 'sync\nsync\na=b\n');
console.log('ok - 1.5.0: no storage flush for records kept in memory');

// 1.5.1: BDS during the Wi-Fi start, only on the signal, after the floor, once.
const early = (o = {}) => { const { fast = 1, t = 60, sm = 1, pid = 7, times = 2 } = o; return execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c', `
FAST=${fast} FAST_FLOOR=55 BDS_RESTARTED=0 AAPA=a AAPA_PID=7 SVC_PID=8 BDS_PID=9
up_now() { echo ${t}; }; sm_running() { [ ${sm} = 1 ]; }; kv() { :; }; cap999() { echo $1; }; bds_begin() { BDS_RESTARTED=1; echo go; }
first_pid() { echo 9; }; proc_pid() { [ $1 = a ] && echo ${pid} || echo 8; }
${fn('services_same')}${fn('bds_early')}
for i in ${'x '.repeat(times)}; do bds_early; done; echo end`], { encoding: 'utf8' }); };
assert.equal(early(), 'go\nend\n'); for (const o of [{ fast: 0 }, { t: 54 }, { sm: 0 }, { pid: 17 }]) assert.equal(early(o), 'end\n', JSON.stringify(o));
assert.equal(src.split('\n    bds_early\n').length, 3, 'during the dongle pause and while the network comes up');
assert.ok(at('\nbds_begin() {\n') < at('# --- Access point (tested'), 'defined before it is used');
console.log('ok - 1.5.1: BDS restarts while the network is still coming up');

// 1.5.2: the BDS line is ready before the dongle is touched; its restart uses the
// three seconds the driver needs, which hostapd still gets in full.
assert.ok(at('CONFIG="$WORK/BdsConfiguration.xml"\n') < at('\n[ "$USBWIFI" = 1 ] && usbwifi_up\n') && at('\nbds_begin() {\n') < at('( umask 077; bds_plain "$TARGET"'));
assert.match(src, /\n    sleep "\$settle" &\n    i=\$!\n    bds_early\n    # 1\.6\.6:[^\n]*\n    \[ "\$EARLY_AAPA\$EARLY_BDS" != 11 \] \|\| aap_timeouts_apply\n    wait "\$i"\n\}\n/);
{ // 1.6.6: BDS is watched from the start the kernel knows; nonsense counts as now.
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-since-'));
  try {
    fs.mkdirSync(path.join(d, 'proc/7'), { recursive: true }); fs.writeFileSync(path.join(d, 'proc/uptime'), '43.60 9.0\n');
    const since = stat => { if (stat === null) fs.rmSync(path.join(d, 'proc/7/stat'), { force: true }); else fs.writeFileSync(path.join(d, 'proc/7/stat'), stat);
      const r = execFileSync('sh', ['-c', `WAA_ROOT=${d}\n${src.match(/^up_now\(\) \{.*\}$/m)[0]}\n${fn('proc_since')}\nproc_since 7`], { encoding: 'utf8' }); return r.trim(); };
    const line = t => `7 (b d) s) S 1 7 7 0 -1 4202752 1 0 0 0 1 2 0 0 20 0 9 0 ${t} 1 2 3\n`;
    for (const [t, want] of [[3262, '32'], [4300, '43'], [9900, '43'], [0, '43'], ['x', '43']]) assert.equal(since(line(t)), want, `start ${t}`);
    assert.equal(since(null), '43', 'no such process'); assert.equal(since(''), '43', 'empty');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  console.log('ok - 1.6.6: BDS is watched since Mazda started it; an impossible start time counts as now');
}
assert.match(fn('bds_first'), /mark bds-back\n    bca_kick_done\n\}/, 'jciAAPA waits for the end of the jciBCA restart');
assert.match(fn('recover_stock'), /^recover_stock\(\) \{\n    local previous pid rc=0\n[^\n]*\n    bca_kick_done\n    bca_kick_check\n/, 'no restore while it is under way');
const kd = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-kick-')); process.on('exit', () => fs.rmSync(kd, { recursive: true, force: true }));
const kick = (o = {}) => { const { bds = 68, own = 0, ownBack = 0, back = 2, check = '' } = o; fs.writeFileSync(path.join(kd, 'ev'), `1,bds,SM_SVC_CMD_STARTED,31.2\n2,jciBCA,SM_SVC_CMD_STARTED,33.5\n${check}`); fs.writeFileSync(path.join(kd, 'now'), '60'); fs.rmSync(path.join(kd, 'no-bca-kick'), { force: true }); fs.rmSync(path.join(kd, 'bca-kick'), { force: true });
return execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c', `
WORK=${kd} RESIDENT_DIR=${kd} SM_EVENTS=${kd}/ev SM_WAIT=20 BCA_KICK_SECS=15 WAA_ROOT=/none BDS_AT=60
kv() { echo "$1=$2"; }; cap999() { echo $1; }; now() { cat ${kd}/now; }
sleep() { local n; n=$(($(now) + $1)); echo $n > ${kd}/now; [ $n != ${bds} ] || echo "3,bds,SM_SVC_CMD_STARTED,$n.1" >> ${kd}/ev; [ $n != ${own} ] || echo "4,jciBCA,SM_SVC_CMD_STOPPED,$n.0" >> ${kd}/ev; [ $n != ${ownBack} ] || echo "4,jciBCA,SM_SVC_CMD_STARTED,$n.5" >> ${kd}/ev; }
timeout() { echo "$(now) smctl"; echo "5,jciBCA,SM_SVC_CMD_STOPPED,$(now).2" >> ${kd}/ev; [ ${back} = 0 ] || echo "6,jciBCA,SM_SVC_CMD_STARTED,$(now).9" >> ${kd}/ev; }
${fn('sm_event')}bca_back() { sm_event jciBCA STARTED "$1"; }
${fn('bca_kick')}${fn('bca_kick_check')}
${check ? 'echo sent > $WORK/bca-kick' : 'bca_kick 60; echo "$(now) $(cat $WORK/bca-kick)"'}; bca_kick_check; [ ! -e $RESIDENT_DIR/no-bca-kick ] || echo never-again`], { encoding: 'utf8' }); };
assert.equal(kick(), '68 smctl\n68 ok\nbca_left_again=0\n', 'sent as soon as BDS is reported, once');
assert.equal(kick({ own: 67, ownBack: 71 }), '71 own\n', 'Mazda was faster: nothing sent, but its restart is waited for');
assert.equal(kick({ own: 67 }), '83 late\nbca_left_again=0\n');
assert.equal(kick({ bds: 500 }), '80 no-bds\nbca_left_again=0\n', 'BDS never reported: nothing sent');
assert.equal(kick({ back: 0 }), '68 smctl\n83 late\nbca_left_again=0\n', 'a limit');
const st = t => `9,jciBCA,SM_SVC_CMD_STOPPED,${t}\n`, up = t => st(t).replace('STOPPED', 'STARTED');
assert.equal(kick({ check: st(68.2) + up(69) + st(84.5) }), 'bca_left_again=1\nnever-again\n', 'it left once more: not used again in this car');
assert.equal(kick({ check: st(68.2) + st(68.3) + up(69) }), 'bca_left_again=0\n', 'two stops for one exit');
assert.equal(kick({ check: st(20) + st(68.2) + up(69) + st(700) }), 'bca_left_again=0\n', 'a stop at boot or at the end does not count');
assert.match(fn('bds_begin'), /\[ "\$FAST" = 1 \] && \[ ! -e "\$RESIDENT_DIR\/no-bca-kick" \]/);
console.log('ok - 1.5.2: BDS restarts during the dongle pause; jciBCA right after it, once, never two service commands at a time');
