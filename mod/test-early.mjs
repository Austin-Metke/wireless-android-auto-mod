// 1.6.0: early.sh and boot.sh's rules for it, against a fake car tree in the
// car's busybox ash. mount, umount, dbus-monitor and pidof are stand-ins.
// Usage: node test-early.mjs ROOTFS PACKAGE_USB_DIR
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
const [rootfs, payload] = process.argv.slice(2).map(p => path.resolve(p));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-early-')), bb = path.join(rootfs, 'bin/busybox');
const sha = d => createHash('sha256').update(d).digest('hex'), pause = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what, s = 20) => { for (let i = 0; i < s * 20; i++) { if (f()) return; await pause(50); } assert.fail(`timed out: ${what}`); };
let n = 0;
function car({ dongle = true, armed = true, stock = 'stock-lib', bdsRuns = false, aapaRuns = false, bus = true, mountFails = '' } = {}) {
  const r = path.join(base, `c${n++}`), D = path.join(r, 'tmp/mnt/data_persist/waa'), E = path.join(r, 'tmp/waa-early'), A = path.join(r, 'tmp/waa-aawl'), kids = [];
  const w = (f, s, mode) => { const p = path.isAbsolute(f) && f.startsWith(r) ? f : path.join(r, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, mode ? { mode } : {}); };
  const has = f => fs.existsSync(path.join(D, f)), read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  w('usr/lib/libaap_interface.so', stock); w('jci/bds/BdsConfiguration.xml', 'stock-xml'); w('proc/uptime', '14.27 9.1\n');
  w('sys/class/rtc/rtc0/since_epoch', '5000\n'); w('tmp/smevents.txt', '1,stage_2,SM_SVC_CMD_STARTED,11.6\n');
  const kit = { 'libaap_interface.real.so': 'stock-lib', 'libaap_interface.so': 'our-lib', 'attributes.xml': 'a', touch: 't', 'BdsConfiguration.xml': 'our-xml', 'bds.stock.xml': 'stock-xml' };
  for (const [f, s] of Object.entries(kit)) w(`${D}/kit/${f}`, s);
  w(`${D}/kit/KIT.SHA256`, Object.keys(kit).sort().map(f => `${sha(kit[f])}  ${f}\n`).join(''));
  if (armed) w(`${D}/try`, '');
  for (const f of ['early.sh', 'usb-ids.txt', 'pty-watch.awk']) w(`${D}/payload/${f}`, fs.readFileSync(path.join(payload, f)));
  w(`${D}/payload/boot.sh`, 'echo boot >> $WAA_ROOT/booted\n');
  // Each place() logs which of our files is there; the service may appear at that moment.
  w('bin/mount', `#!/bin/sh\necho "mount $4" >> ${r}/calls\ncase "$4" in ${mountFails ? `*${mountFails}*` : 'none'}) exit 1 ;; esac\n[ ! -e ${r}/appear ] || cat ${r}/appear >> ${r}/tmp/smevents.txt\n`, 0o755);
  w('bin/umount', `#!/bin/sh\necho "umount $1" >> ${r}/calls\n`, 0o755);
  w('bin/dbus-monitor', '#!/bin/sh\nexec sleep 60\n', 0o755); w('bin/pidof', `#!/bin/sh\n[ -e ${r}/bds-pid ]\n`, 0o755);
  if (bdsRuns) w('bds-pid', '1');
  if (aapaRuns) w('proc/77/cmdline', '/jci/sm/sm_svclauncher\0jciAAPA\0');
  const plug = () => { w('sys/bus/usb/devices/1-1/idVendor', '0bda\n'); w('sys/bus/usb/devices/1-1/idProduct', '0811\n'); };
  if (dongle) plug();
  let server; const listen = () => new Promise(d => { server = net.createServer().listen(path.join(r, 'tmp/dbus_service_socket'), d); });
  const go = async (script = `${D}/payload/early.sh`, more = {}) => {
    if (bus && !server) await listen();
    return new Promise(done => {
      const env = { ...process.env, PATH: `${r}/bin:${process.env.PATH}`, WAA_ROOT: r, WAA_EARLY_MON_US: '300000', WAA_EARLY_LIMIT_DS: '600', WAA_TICK: '1', WAA_GOOD_SECS: '0', ...more };
      const k = spawn('/usr/bin/qemu-arm-static', ['-L', rootfs, bb, 'sh', script], { env, detached: true, stdio: 'ignore' }); kids.push(k); k.on('exit', code => done(code));
    });
  };
  const state = () => Object.fromEntries(read(`${E}/state`).split('\n').filter(Boolean).map(l => l.split('=')));
  return { r, D, E, A, w, has, read, go, plug, state, calls: () => read(`${r}/calls`), booted: () => fs.existsSync(`${r}/booted`), log: () => read(`${D}/boot.log`),
    kill: () => { for (const k of kids) try { process.kill(-k.pid, 'SIGKILL'); } catch {} server?.close(); } };
}
const untouched = (c, why) => { assert.equal(c.calls(), '', why); assert.ok(!fs.existsSync(c.A), why); assert.ok(!c.booted(), why); assert.ok(!c.has('early-used'), why); };
const until162 = async (f, what) => { for (let n = 0; n < 200; n++) { try { if (f()) return; } catch {} await pause(50); } assert.fail(`timed out: ${what}`); };
const T = {
  async 'both services not started yet: both files in place, flag gone, session started'(k) {
    const c = k(car()); await c.go(); const s = c.state();
    assert.equal(s.bds, 'in-place'); assert.equal(s.aapa, 'in-place'); assert.ok(+s.mon > 1 && +s.red > 1); assert.match(s.stock_ino, /^\d+$/); assert.equal(s.storage_ds, '142');
    assert.match(c.calls(), /^mount \S+BdsConfiguration\.xml\nmount \S+libaap_interface\.so\n$/); assert.ok(!c.has('try')); assert.equal(c.read(`${c.D}/early-used`), '5000\n');
    assert.ok(c.booted()); assert.ok(fs.existsSync(`${c.E}/done`)); assert.deepEqual(fs.readdirSync(c.A).sort(), ['attributes.xml', 'early', 'libaap_interface.real.so', 'libaap_interface.so', 'status', 'touch']);
    assert.equal(c.read(`${c.E}/BdsConfiguration.xml`), 'our-xml'); assert.equal(fs.statSync(`${c.A}/status`).mode & 0o777, 0o666);
  },
  async 'a service that already runs gets its own file back'(k) {
    for (const [o, bds, aapa] of [[{ bdsRuns: true }, 'restart', 'in-place'], [{ aapaRuns: true }, 'in-place', 'restart'], [{ bdsRuns: true, aapaRuns: true }, 'restart', 'restart']]) {
      const c = k(car(o)); await c.go(); const s = c.state(); assert.deepEqual([s.bds, s.aapa], [bds, aapa]);
      assert.equal(/umount \S+Bds/.test(c.calls()), bds === 'restart'); assert.equal(/umount \S+libaap/.test(c.calls()), aapa === 'restart'); assert.ok(c.booted());
    }
  },
  async 'a service that starts in the very moment of the swap counts as running'(k) {
    for (const [l, bds, aapa] of [['9,bds,SM_SVC_CMD_START,23.2\n', 'restart', 'in-place'], ['9,jciAAPA,SM_SVC_CMD_START,36.6\n', 'in-place', 'restart']]) {
      const c = k(car()); c.w('appear', l); await c.go(); const s = c.state(); assert.deepEqual([s.bds, s.aapa], [bds, aapa]);
    }
  },
  async 'a mount that fails: that service is restarted later'(k) {
    let c = k(car({ mountFails: 'bds' })); await c.go(); assert.deepEqual([c.state().bds, c.state().aapa], ['restart', 'in-place']);
    c = k(car({ mountFails: 'libaap' })); await c.go(); assert.deepEqual([c.state().bds, c.state().aapa], ['in-place', 'restart']);
  },
  async 'no working "nice" on the car: the session starts all the same'(k) {
    const c = k(car()); for (const f of ['nice', 'busybox']) c.w(`bin/${f}`, '#!/bin/sh\nexit 127\n', 0o755); await c.go(); assert.equal(c.state().aapa, 'in-place'); assert.ok(c.booted());
  },
  async 'no listener for the phone: Bluetooth is left alone'(k) {
    const c = k(car({ bus: false })); await c.go(); assert.deepEqual([c.state().bds, c.state().aapa], ['restart', 'in-place']); assert.doesNotMatch(c.calls(), /bds/);
  },
  async 'not armed, or any doubt about the last start: nothing happens'(k) {
    let c = k(car({ armed: false })); await c.go(); untouched(c, 'not armed'); assert.ok(!fs.existsSync(c.E));
    for (const f of ['disabled', 'attempt', 'slow-start', 'no-early', 'early-used']) { c = k(car()); c.w(`${c.D}/${f}`, '1'); await c.go(); assert.equal(c.calls(), '', f); assert.ok(!c.booted(), f); assert.ok(c.has('try'), f); }
  },
  async 'damaged kit or other car files: nothing happens'(k) {
    let c = k(car()); fs.appendFileSync(`${c.D}/kit/libaap_interface.so`, 'x'); await c.go(); untouched(c, 'kit'); assert.equal(c.state().skipped, 'kit');
    c = k(car()); fs.rmSync(`${c.D}/kit/touch`); await c.go(); untouched(c, 'file missing'); assert.equal(c.state().skipped, 'kit');
    c = k(car({ stock: 'other-firmware' })); await c.go(); untouched(c, 'firmware'); assert.equal(c.state().skipped, 'car-files');
  },
  async 'no dongle: Mazda starts as usual; plugged in late: still used'(k) {
    let c = k(car({ dongle: false })), p = c.go(); await until162(() => /bds=/.test(c.read(`${c.r}/tmp/waa-early/state`)), 'BDS prepared before the dongle is there'); assert.match(c.calls(), /^mount \S+BdsConfiguration\.xml\n$/); assert.ok(!c.has('try')); assert.ok(c.has('early-used'));
    fs.appendFileSync(`${c.r}/tmp/smevents.txt`, '9,jciAAPA,SM_SVC_CMD_START,36.6\n'); await p; const s = c.state();
    assert.match(c.calls(), /^mount \S+BdsConfiguration\.xml\numount \S+BdsConfiguration\.xml\n$/, 'taken back'); assert.equal(s.skipped, 'no-dongle'); assert.ok(!fs.existsSync(c.A)); assert.ok(!c.booted()); assert.ok(!c.has('early-used')); assert.ok(!c.has('try'));
    for (const x of [s.mon, s.red]) assert.ok(!fs.existsSync(`/proc/${x}`) || /State:\tZ/.test(fs.readFileSync(`/proc/${x}/status`, 'utf8')), 'no listener left');
    // As in the car: BDS starts at 23 s, the dongle is seen at 30 s, jciAAPA starts at 36 s.
    c = k(car({ dongle: false })); p = c.go(); await until162(() => /bds=/.test(c.read(`${c.r}/tmp/waa-early/state`)), 'prepared'); fs.appendFileSync(`${c.r}/tmp/smevents.txt`, '8,bds,SM_SVC_CMD_START,23.2\n'); await pause(500); c.plug(); await p; assert.equal(c.state().bds, 'in-place'); assert.equal(c.state().aapa, 'in-place'); assert.ok(c.booted());
  },
  async 'Open Connect\'s wireless on: put aside before jciAAPA starts, its Bluetooth settings stay; without a dongle nothing is touched'(k) {
    const on = (c, x = 'its-xml') => { fs.mkdirSync(`${c.r}/tmp/open-connect/feature`, { recursive: true }); c.w('tmp/open-connect/feature/aa-wireless.on', '1\n'); c.w('jci/bds/BdsConfiguration.xml', x); return { on: () => fs.existsSync(`${c.r}/tmp/open-connect/feature/aa-wireless.on`), held: () => fs.existsSync(`${c.r}/tmp/waa-oc-wireless.on`) }; };
    let c = k(car()), oc = on(c); await c.go(); let s = c.state();
    assert.deepEqual([s.bds, s.oc, s.aapa], ['open-connect', 'taken', 'in-place']); assert.match(c.calls(), /^mount \S+libaap_interface\.so\n$/); assert.ok(!oc.on() && oc.held()); assert.ok(+s.mon > 1); assert.ok(c.booted());
    // jciAAPA was there already, or came in that very moment: the session restarts it.
    c = k(car({ aapaRuns: true })); oc = on(c); await c.go(); s = c.state(); assert.deepEqual([s.oc, s.aapa], [undefined, 'restart']); assert.ok(oc.on() && !oc.held());
    c = k(car({ bdsRuns: true })); oc = on(c); await c.go(); s = c.state(); assert.deepEqual([s.bds, s.oc], ['restart', 'taken']);
    c = k(car({ dongle: false })); oc = on(c); const p = c.go(); await until162(() => /bds=/.test(c.read(`${c.r}/tmp/waa-early/state`)), 'waiting for the dongle'); fs.appendFileSync(`${c.r}/tmp/smevents.txt`, '9,jciAAPA,SM_SVC_CMD_START,36.6\n'); await p; s = c.state();
    assert.equal(s.skipped, 'no-dongle'); assert.equal(c.calls(), ''); assert.ok(oc.on() && !oc.held()); assert.ok(!c.booted()); assert.ok(!c.has('early-used'));
    for (const x of [s.mon, s.red]) assert.ok(!fs.existsSync(`/proc/${x}`) || /State:\tZ/.test(fs.readFileSync(`/proc/${x}/status`, 'utf8')), 'no listener left');
  },
  async 'cut off at any moment: the flag is gone before anything is touched'(k) {
    await Promise.all(Array.from({ length: 10 }, async (_, i) => {
      const c = k(car()); c.go(); await pause(300 + i * 260); const touched = c.calls() !== ''; c.kill(); await pause(50);
      if (touched || c.calls() !== '') { assert.ok(!c.has('try')); assert.ok(c.has('early-used')); }
    }));
  },
};
let bad = 0; const all = Object.entries(T);
await Promise.all([0, 1, 2, 3].map(async () => {
  while (all.length) { const [name, f] = all.shift(), cars = []; try { await f(c => { cars.push(c); return c; }); console.log(`ok - ${name}`); } catch (e) { bad++; console.log(`not ok - ${name}\n${e.stack.slice(0, 900)}`); } finally { for (const c of cars) c.kill(); } }
}));
fs.rmSync(base, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
