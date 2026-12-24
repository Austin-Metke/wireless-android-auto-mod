// 1.3.2: the car's video player is unlocked while no phone is connected, never
// in reverse. Runs the production functions in the car's busybox ash.
// Usage: node test-video-unlock.mjs ROOTFS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const rootfs = path.resolve(process.argv[2]);
const src = fs.readFileSync(new URL('./stick.sh', import.meta.url), 'utf8');
const fn = n => src.match(new RegExp(`^${n}\\(\\) \\{\\n[\\s\\S]*?^\\}\\n`, 'm'))[0];
function run(steps, { reply = 0, usb = 1 } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-unl-')), rev = path.join(d, 'sys/class/gpio/Reverse');
  fs.mkdirSync(rev, { recursive: true }); fs.writeFileSync(`${rev}/value`, '1\n'); fs.writeFileSync(`${d}/state`, '000\n'); fs.writeFileSync(`${d}/status`, '');
  const cases = Object.entries(steps).map(([t, c]) => `${t}) ${c} ;;`).join('\n');
  fs.writeFileSync(`${d}/t.sh`, `D=${d}; WAA_ROOT=$D; AAWL=$D; WORK=$D; STATUS=$D/status; HMI_BUS=bus; USBWIFI=${usb}; UNLOCK_SECS=3; UNLOCK_BURST=10; UNLOCK_PID=; T=0
mark() { echo "mark=$1@$T"; }
timeout() { shift 4; echo "send@$T $DBUS_SESSION_BUS_ADDRESS $*" >&3; return ${reply}; }
sleep() { T=$((T + $1)); case $T in\n${cases}\n30) rm -rf $D/gone; WORK=$D/gone ;; esac; }
exec 3>$D/sent
${['session_is_down', 'video_unlock', 'video_unlock_loop', 'video_unlock_start', 'video_unlock_stop'].map(fn).join('')}
[ ${usb} = 1 ] || { video_unlock_start; echo "pid=$UNLOCK_PID"; exit; }
video_unlock_loop`);
  const out = execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', `${d}/t.sh`], { encoding: 'utf8', timeout: 20000 });
  const sent = fs.readFileSync(`${d}/sent`, 'utf8').trim().split('\n').filter(Boolean); fs.rmSync(d, { recursive: true, force: true });
  return { out, sent, at: sent.map(x => +x.match(/@(\d+)/)[1]) };
}
const st = v => `echo ${v} > $D/state`, rv = v => `echo ${v} > $D/sys/class/gpio/Reverse/value`;
let r = run({ 9: st(770), 18: st(768), 24: st(771) });
assert.deepEqual(r.at, [0, 3, 6, 18, 21], 'only while no phone is connected');
assert.equal(r.sent[0], 'send@0 bus dbus-send --session --print-reply --reply-timeout=2000 --dest=com.jci.AAPVIDEO /com/jci/AAPVIDEO com.jci.AAPVIDEO.NotifyEnable');
assert.equal(r.out, 'mark=video-unlock-ok@0\nmark=video-unlock-ok@18\n');
r = run({ 6: rv(0), 15: rv(1) });
assert.deepEqual(r.at, [0, 3, 15, 18, 21, 24, 27], 'never in reverse'); assert.equal(r.out, 'mark=video-unlock-ok@0\nmark=video-unlock-reverse@6\nmark=video-unlock-ok@15\n');
for (const bad of ['rm -f $D/sys/class/gpio/Reverse/value', rv(''), rv('x')]) assert.deepEqual(run({ 3: bad }).at, [0], bad);
assert.equal(run({}, { reply: 1 }).out, 'mark=video-unlock-failed@0\n');
assert.deepEqual(run({}, { usb: 0 }), { out: 'pid=\n', sent: [], at: [] });
// 1.3.3: a request (screen left, phone asks for Wi-Fi) is served at once and
// for ten rounds, even with a session: the car's 516/520/523 s off/on.
const src2 = src.match(/^video_unlock_soon\(\) .*\n/m)[0]; assert.match(src2, /unlock-now/);
r = run({ 1: st(770), 5: ': > $D/unlock-now' });
assert.deepEqual(r.at, [0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], 'ten rounds after a request');
assert.equal(r.out, 'mark=video-unlock-ok@0\nmark=video-unlock-ok@5\n');
r = run({ 4: ': > $D/unlock-now', 7: st(770) });
assert.deepEqual(r.at, [0, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], 'phone back 3 s after the screen was left: still unlocked after it');
r = run({ 1: st(770), 5: `: > $D/unlock-now; ${rv(0)}`, 9: rv(1) });
assert.deepEqual(r.at, [0, 9, 10, 11, 12, 13, 14], 'a request never unlocks in reverse');
r = run({ 1: st(770), 5: ': > $D/unlock-now', 10: ': > $D/unlock-now' });
assert.deepEqual(r.at, [0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19], 'a new request starts the ten again');
const body = n => src.match(new RegExp(`^${n}\\(\\) \\{\\n[\\s\\S]*?^\\}\\n`, 'm'))[0];
assert.match(body('aa_screen_leave'), /NotifyDeviceConnection boolean:false[\s\S]*video_unlock_soon\n\}/); assert.match(body('resp_loop_start'), /video_unlock_soon\n/);
console.log('video unlock: only without a phone, never in reverse, exact call, failures marked passed.');
