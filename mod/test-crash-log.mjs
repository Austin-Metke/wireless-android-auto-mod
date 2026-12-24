// crash_log (1.1.4) in the car's busybox ash. Usage: node test-crash-log.mjs ROOTFS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const here = path.dirname(new URL(import.meta.url).pathname), rootfs = path.resolve(process.argv[2]);
const src = fs.readFileSync(path.join(here, 'stick.sh'), 'utf8');
const block = src.slice(src.indexOf('CRASH_DIR="'), src.indexOf('quiet_hold() {\n'));
const proc = src.match(/^proc_pid\(\) \{\n[\s\S]*?^\}\n/m)[0];
function run(body, { set = 'on', storage = true } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-crash-'));
  for (const p of ['proc/77', 'work', 'usb', 'aawl', ...(storage ? ['tmp/mnt/data_persist'] : [])]) fs.mkdirSync(path.join(d, p), { recursive: true });
  const w = (p, t) => fs.writeFileSync(path.join(d, p), t);
  w('proc/uptime', '812.50 1.0\n'); w('proc/loadavg', '1.25 1 1 1/99 5\n'); w('proc/meminfo', 'MemFree: 5000 kB\nCached: 7000 kB\n');
  w('proc/77/comm', 'jciAAPA\n'); w('proc/77/status', 'VmRSS:\t 9000 kB\nThreads:\t21\n');
  w('aawl/state', '770\n'); w('aawl/audio-events', '13:32 request 10/3 8/1\n'.repeat(900)); w('status', `touch=on\n${'x'.repeat(900)}\n`);
  w('t.sh', `WAA_ROOT=${d}; WORK=${d}/work; AAWL=${d}/aawl; STATUS=${d}/status; U=${d}/usb; WAA_STEP5C_VERSION=9; SET_TOUCH=driving; UW_BAND=5; USBWIFI=1; SET_CRASH=${set}
kv() { echo "$1=$2"; }; mount() { :; }; sync() { :; }
dmesg() { echo 'Out of memory: kill process 77'; echo 'usb 1-1: reset 02:00:00:00:00:01'; echo 'private line'; }
${proc}${block}CRASH_SECS=1
have() { [ -e $CRASH_DIR/last.txt ] && echo have || echo none; }
${body}\n`);
  const out = execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', path.join(d, 't.sh')], { encoding: 'utf8', timeout: 40000 });
  const got = fs.readdirSync(path.join(d, 'usb')).map(n => fs.readFileSync(path.join(d, 'usb', n), 'utf8'));
  const left = storage ? fs.readdirSync(path.join(d, 'tmp/mnt/data_persist')) : [];
  return { d, out, got, left };
}
// Normal session: gone once cleared. It outlives the stop, so that a reboot
// during the restore still leaves it, with the marks so far.
let r = run('OUT=$WORK; echo "700 restore-restart-sent" > $OUT/marks.txt; crash_log_start; sleep 3; have; crash_log_stop; have; grep -c restore-restart-sent $CRASH_DIR/last.txt; crash_log_clear; have');
assert.equal(r.out, 'crash_log=on\nhave\nhave\n1\nnone\n'); assert.deepEqual(r.left, []);
// Off, or no such partition: nothing is written.
r = run('crash_log_start; sleep 1; have; crash_log_stop', { set: 'off' }); assert.equal(r.out, 'none\n'); assert.deepEqual(r.left, []);
r = run('crash_log_start; crash_log_stop', { storage: false }); assert.equal(r.out, 'crash_log=no-storage\n');
// Reboot: the next start moves it to the stick, once, next to older ones.
r = run('echo old > $U/CRASH-1.txt; mkdir -p $CRASH_DIR; crash_write; crash_write; crash_recover $U; have; crash_recover $U; ls $U');
assert.equal(r.out, 'none\nCRASH-1.txt\nCRASH-2.txt\n'); assert.deepEqual(r.left, []);
const t = r.got.find(x => x !== 'old\n');
assert.match(t, /^version=9 touch=driving band=5\nup=812.50 ign= state=770 jciAAPA=9000kB\/21thr memfree\/cached=5000\/7000 load=1.25\nup=/);
assert.match(t, /--- shim\ntouch=on\n[\s\S]*--- audio\n13:32 [\s\S]*--- kernel\nOut of memory: kill process 77\n$/);
assert.ok(t.length < 16001 && !/private|02:00/.test(t));
// 1.4.2: a session that drops within seconds, and the services that restarted.
r = run(`OUT=$WORK; mkdir -p $CRASH_DIR $WAA_ROOT/tmp; echo 000 > $AAWL/state
printf '%s\\n' '1,jciBCA,SM_SVC_CMD_STARTED,35.6' 'Not available,ServiceManager,SM_SERVER_CMD_RUNNING,57.2' '9,jciBCA,SM_SVC_CMD_STOPPED,128.6' '9,jciBCA,SM_SVC_HANDSHAKE_DONE,128.9' '9,jciBCA,SM_SVC_CMD_STARTED,129.6' > $WAA_ROOT/tmp/smevents.txt
session_watch_start; sleep 2; echo 770 > $AAWL/state; sleep 3; echo 768 > $AAWL/state; sleep 3; crash_write; session_watch_stop; echo 770 > $AAWL/state; sleep 2; cat $OUT/sessions.txt; cat $CRASH_DIR/last.txt`);
assert.match(r.out, /^812.50 state=none->000\n812.50 state=000->770\n812.50 state=770->768\nversion=/);
assert.match(r.out, /--- sessions\n812.50 state=none->000\n812.50 state=000->770\n812.50 state=770->768\n--- services\n128.6 jciBCA STOPPED\n129.6 jciBCA STARTED\n--- shim\n/);
// A stick that cannot be written keeps the log on the car.
r = run('mkdir -p $CRASH_DIR; crash_write; crash_recover $U/missing; have'); assert.equal(r.out, 'have\n');
// If the script is killed, the writer ends by itself.
r = run('(sh -c "exit 0"); crash_log_start; sleep 1; kill -9 $$ ; :'.replace('kill -9 $$ ; :', 'rm -rf $WORK; sleep 3; kill -0 $CRASH_PID 2>/dev/null && echo alive || echo ended'));
assert.match(r.out, /ended\n$/);
console.log('Crash log: normal end, off, no storage, reboot recovery, size, filtering, unwritable stick, writer exit passed.');
