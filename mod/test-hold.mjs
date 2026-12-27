// quiet_hold (1.1.2): drive-length session, run in the car's busybox ash with
// a stubbed clock. Usage: node test-hold.mjs ROOTFS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const here = path.dirname(new URL(import.meta.url).pathname);
const rootfs = path.resolve(process.argv[2] || 'decrypted/rootfs-324A');
const src = fs.readFileSync(path.join(here, 'stick.sh'), 'utf8');
const fn = n => src.match(new RegExp(`^${n}\\(\\) \\{\\n[\\s\\S]*?^\\}\\n`, 'm'))[0];
const car = src.match(/\n    QUIET_HOLD_SECS=(\d+)\n    DROP_SECS=(\d+)\n/);
assert.deepEqual([car[1], car[2]], ['43200', '300']);

// `events` maps a second to shell run at that second.
async function run(events, { hold = 400, state = '770', usb = 1, setup = '', resident = 0, ign = 1 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-hold-'));
  fs.mkdirSync(path.join(dir, 'sys/class/net/wlan1'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'sys/class/net/wlan1/ifindex'), '9\n'); fs.mkdirSync(path.join(dir, 'proc')); fs.writeFileSync(path.join(dir, 'proc/mounts'), '');
  fs.writeFileSync(path.join(dir, 'ign'), '1\n'); fs.writeFileSync(path.join(dir, 'status'), '');
  if (state !== null) fs.writeFileSync(path.join(dir, 'state'), `${state}\n`);
  const cases = Object.entries(events).map(([t, c]) => `${t}) ${c} ;;`).join('\n');
  const sh = `D='${dir}'; WAA_ROOT=$D; AAWL=$D; WORK=$D; STATUS=$D/status; IF=wlan1
USBWIFI=${usb}; UW_FLOW=1; RESIDENT=${resident}; AAPA=a; NEW_PID=7; stable=yes; proc_pid() { cat $D/pid 2>/dev/null || echo 7; }; QUIET_HOLD_SECS=${hold}; DROP_SECS=30; GONE_SECS=5; HOLD_LOG_MAX=1000000
T=0; DONGLE_GONE=0; DONGLE_RETURNS=0; IF_INDEX=; IGN_ON=${ign}; IGN_CHECK_SECS=10; IGN_SETTLE_SECS=30; RETURN_SECS=15
ign_read() { cat $D/ign; }; aa_screen_leave() { echo leave@$T; }; ap_stop_procs() { :; }
ap_resume() { [ ! -e $D/noap ] || return 1; if_index; IF_INDEX=$IF_NOW; echo ap@$T; }
kv() { echo "$1=$2"; }
mark() { echo "mark=$1"; }
close_popup() { :; }; touch_lockout_lift() { echo lift@$T; }; touch_lockout_restore() { echo restore@$T; }; crash_log_start() { :; }; bca_kick_check() { :; }; kit_save() { :; }; picture_check() { :; }; crash_log_stop() { :; }; hold_begin() { :; }; hold_end() { :; }; cap999() { printf %s "$1"; }
sleep() { T=$((T + 1)); case $T in
${cases}
*) : ;; esac; }
${setup}
${src.match(/^if_index\(\) .*\n/m)[0]}${['session_is_down', 'hold_trim_logs', 'dongle_lost', 'stick_in_port', 'dongle_wait', 'quiet_hold'].map(fn).join('')}
quiet_hold; echo "ack=$done_ack"; [ ! -r $D/hostapd.log ] || wc -c < $D/hostapd.log
`;
  fs.writeFileSync(path.join(dir, 't.sh'), sh);
  const { stdout: out } = await promisify(execFile)('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', path.join(dir, 't.sh')],
    { encoding: 'utf8', timeout: 200000 });
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}
const st = v => `echo ${v} > $D/state`;
const many = {};
for (let i = 0; i < 15; i++) { many[5 + i * 25] = st(768); many[20 + i * 25] = st(770); }
const out = 'rm -rf $D/sys/class/net/wlan1', back = 'mkdir -p $D/sys/class/net/wlan1; echo $((T + 20)) > $D/sys/class/net/wlan1/ifindex';
const ig = v => `echo ${v} > $D/ign`, stick = 'mkdir -p $D/tmp/mnt/sda1; echo x > $D/tmp/mnt/sda1/PAYLOAD.SHA256; echo /dev/sda1 /tmp/mnt/sda1 vfat > $D/proc/mounts';
const t = n => `for k in ${Array(n).fill(1).join(' ')}; do echo trans=770-768 >> $D/status; done`;
// The real 300 s limit is asserted above; 30 s here keeps the test quick.
const cases = [
  ['timer', run({}), /viewed_secs=400\nhold_drops=0\n[\s\S]*ack=timer/],
  ['15 short reconnects survive', run(many), /viewed_secs=400\nhold_drops=15\n[\s\S]*ack=timer/],
  ['29 s away survives', run({ 100: st(768), 129: st(769) }), /ack=timer/],
  ['staying away ends it', run({ 100: st('000') }), /viewed_secs=129\n[\s\S]*ack=dropped/],
  // 1.3.1: Mazda's own screens at once, then the network again.
  ['dongle back within seconds: new network', run({ 100: out, 102: back }), /mark=dongle-lost\nleave@102\nmark=dongle-back\nap@102\n[\s\S]*dongle_returns=1\n[\s\S]*ack=timer/],
  ['car off and on: network again, session kept', run({ 100: `${out}; ${ig(0)}`, 180: ig(1), 190: `${back}; ${st(768)}`, 205: st(770) }),
    /leave@104\nmark=ignition-off\nmark=ignition-on-again\nleave@180\nmark=dongle-back\nap@190\nleave@190\nmark=ap-resumed\n[\s\S]*lift@205\n[\s\S]*dongle_returns=1\n[\s\S]*ack=timer/],
  ['car stays off: waits, restarts nothing', run({ 100: `${out}; ${ig(0)}`, 2000: 'echo still@$T; exit' }), /mark=ignition-off\nstill@2000\n$/],
  ['dongle pulled ends it', run({ 100: out }), /leave@104\n[\s\S]*mark=dongle-removed\n[\s\S]*mark=viewing-end\nack=dongle-out/],
  ['no ignition signal: waits longer', run({ 100: out, 200: back }, { ign: '' }), /ap@200\n[\s\S]*ack=timer/],
  ['swapped for the stick after off and on', run({ 100: `${out}; ${ig(0)}`, 110: ig(1), 112: stick }), /mark=ignition-on-again\nleave@110\nmark=dongle-removed\n[\s\S]*ack=dongle-out/],
  ['jciAAPA gone meanwhile ends it', run({ 100: out, 106: 'echo 8 > $D/pid' }), /mark=aapa-gone\nmark=dongle-removed[\s\S]*ack=dongle-out/],
  ['network will not start: ends after five tries', run({ 100: `${out}; : > $D/noap`, 102: back }), /(mark=dongle-back\nmark=ap-resume-failed\n){5}mark=dongle-removed/],
  ['phone gone: leaves the empty screen once', run({ 100: st(768), 125: st(770) }), /^(?![\s\S]*leave@[\s\S]*leave@)[\s\S]*leave@109\n[\s\S]*ack=timer/],
  ['internal radio ignored', run({ 100: out }, { usb: 0 }), /ack=timer/],
  ['no state file: trail', run({ 10: t(1) }, { state: null, hold: 90 }), /ack=dropped/],
  ['no state file: capped trail', run({ 10: t(12) }, { state: null, hold: 90 }), /ack=timer/],
  // Installed (1.3.0): no time limit, the phone may be away for hours, and
  // Mazda's touch lockout is back on 10 s after the phone has gone.
  ['installed: phone away for long, back, dongle out', run({ 100: st('000'), 700: st(770), 900: out }, { resident: 1 }),
    /lift@0\nrestore@109\nleave@109\nlift@700\n[\s\S]*hold_drops=1\n[\s\S]*ack=dongle-out/],
  ['installed: jciAAPA replaced ends it', run({ 100: 'echo 8 > $D/pid' }, { resident: 1 }), /viewed_secs=120\n[\s\S]*ack=aapa-restarted/],
  ['log trimmed, end kept', run({}, { hold: 130, setup: 'head -c 3000000 /dev/zero | tr "\\000" x > $D/hostapd.log' }),
    /hold_log_trims=1\n[\s\S]*ack=timer\n\s*262144/]
];
for (const [name, p, re] of cases) { assert.match(await p, re, name); console.log(`ok - ${name}`); }
