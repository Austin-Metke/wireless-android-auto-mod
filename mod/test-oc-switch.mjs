// Open Connect's wireless Android Auto and the dongle, at every awkward moment.
// Part "n" of test.mjs (WAA_TEST_PART=n, or n:WORDS for the cases whose name
// matches): node test-standin.mjs ARM_BUSYBOX n. The car here is started and
// switched off as a whole: both startup files run, Mazda starts BDS and jciAAPA
// at their usual times, the clocks run, and a power cut empties /tmp.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

const pause = ms => new Promise(r => setTimeout(r, ms));
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(`${f}.t`, s); fs.renameSync(`${f}.t`, f); };
const STOCK_HOOK = '#!/bin/sh\n\n';

class Car {
  constructor({ dir, root, usb, shEnv, mode }, h) {
    Object.assign(this, { dir, root, usb, shEnv, mode, h, D: path.join(root, 'tmp/mnt/data_persist/waa'), pid: 5000, ifindex: 9, plugged: false, base: 0, t0: Date.now(), rtc: 1000000 });
    this.at = f => path.join(root, f);
    this.stock = fs.readFileSync(this.at('jci/bds/BdsConfiguration.xml'), 'utf8');
    // Its Bluetooth settings: Mazda's with the role switch on and service 15.
    this.theirs = this.stock.replace('enableRoleSwitch="false"', 'enableRoleSwitch="true"').replace(/^( *<\/serviceConfiguration>)$/m,
      '       <serialPort id="15" name="Android Auto Wireless" noOfInstances="1" critical="false" enabled="true" uuidServer="4DE17A0052CB11E6BDF40800200C9A66" uuidClient="4DE17A0052CB11E6BDF40800200C9A66" writeDelay="3"/>\n$1');
    this.stick = path.join(dir, 'stick-away'); fs.renameSync(usb, this.stick);
    this.clock = setInterval(() => this.tick(), 250);
  }
  // --- time
  now() { return this.base + (Date.now() - this.t0) / 1000; }
  tick() { if (this.off) return; try { put(this.at('proc/uptime'), `${this.now().toFixed(2)} 9.00\n`); put(this.at('sys/class/rtc/rtc0/since_epoch'), `${Math.floor(this.rtc + this.now())}\n`); } catch {} }
  up(v) { if (this.now() < v) { this.base += v - this.now(); this.tick(); } }
  // --- state of the doubles
  st() { return JSON.parse(fs.readFileSync(path.join(this.dir, 'state.json'), 'utf8')); }
  set(o) { this.h.setState(path.join(this.dir, 'state.json'), o); }
  log(kind, data = {}) { fs.appendFileSync(path.join(this.dir, 'commands.jsonl'), JSON.stringify({ kind, pid: 0, ...data }) + '\n'); }
  cmds() { return read(path.join(this.dir, 'commands.jsonl')).trim().split('\n').filter(l => l.endsWith('}')).map(l => JSON.parse(l)); }
  marks() { return read(this.at('tmp/waa-usb/WAA-STEP5C-RUN1/marks.txt')); }
  blog() { return read(`${this.D}/boot.log`); }
  ends() { return this.blog().match(/ended: .*/g) || []; }
  has(f) { return fs.existsSync(path.join(this.D, f)); }
  flag() { return fs.existsSync(this.at('tmp/open-connect/feature/aa-wireless.on')); }
  held() { return fs.existsSync(this.at('tmp/waa-oc-wireless.on')); }
  E() { return read(this.at('tmp/waa-early/state')); }
  async until(f, what, secs = 60) { for (let i = 0; i < secs * 50; i++) { if (f()) return; await pause(20); } assert.fail(`${this.mode}: timed out: ${what}\n${this.why()}`); }
  why() { return `--- boot.log\n${this.blog()}--- early\n${this.E()}--- marks\n${this.marks()}--- processes\n${this.procs().map(p => p.cmd).join('\n')}\n--- services\n${this.starts().map(s => JSON.stringify(s)).join('\n')}\nflag ${this.flag()} held ${this.held()}\n--- report\n${(read(this.at('tmp/waa-usb/WAA-STEP5C-RUN1/report.txt')) || read(`${this.D}/runs/1/report.txt`)).split('\n').filter(l => /^(open_connect|bds_base|early|restart|recovery|result|done_ack|usbwifi|start_signal|fast_start|kit|maps_check|aa_files|capture|restore)/.test(l)).join('\n')}`; }
  // Every start of the two services since the last power-on: [who, on what].
  starts() {
    const all = this.cmds(), from = all.map(c => c.kind).lastIndexOf('power-on');
    return all.slice(from + 1).filter(c => /^(mazda|restart)-(aapa|bds)$|^builtin-wifi-off$/.test(c.kind)).map(({ kind, bound, oc }) => kind === 'builtin-wifi-off' ? { svc: 'wifi-off' } :
      { svc: kind.split('-')[1], by: kind.split('-')[0], bound, ...(kind.endsWith('aapa') ? { oc } : {}) });
  }
  procs() {
    const out = [];
    for (const p of fs.readdirSync('/proc')) {
      if (!/^[0-9]+$/.test(p) || +p === process.pid) continue;
      try { if (fs.readFileSync(`/proc/${p}/environ`, 'latin1').split('\0').includes(`WAA_ROOT=${this.root}`)) out.push({ pid: +p, cmd: fs.readFileSync(`/proc/${p}/cmdline`, 'latin1').split('\0').slice(0, -1).filter(a => !/qemu-arm-static|^-L$|\/rootfs$|bin\/busybox$/.test(a)).join(' ').replaceAll(this.root, '') }); } catch {}
    }
    return out;
  }
  // What runs besides the waiting boot.sh. Its own short commands do not count.
  strays() {
    let left; const nap = new Int32Array(new SharedArrayBuffer(4));
    for (let i = 0; i < 4; i++) { const now = this.procs().filter(p => !/\/payload\/boot\.sh$|^sleep |jci-dialog/.test(p.cmd)); left = left ? left.filter(p => now.some(q => q.pid === p.pid && q.cmd === p.cmd)) : now; if (!left.length) break; Atomics.wait(nap, 0, 0, 500); }
    return left.map(p => p.cmd);
  }
  killAll() { for (let i = 0; i < 6; i++) { const all = this.procs(); if (!all.length) return; for (const p of all) try { process.kill(p.pid, 'SIGKILL'); } catch {} } }
  // --- the dongle
  plug() {
    this.plugged = true;
    for (const f of ['shim-state.done', 'handshake.done']) fs.rmSync(path.join(this.dir, f), { force: true });
    const sys = this.at('sys/bus/usb/devices/1-1'), drv = this.at('sys/bus/usb/drivers/rtl8821au'), net = this.at(`sys/class/net/${fs.existsSync(this.at('sys/module/8821au/own')) ? 'waa0' : 'wlan1'}`);
    for (const d of [drv, `${net}/device`, `${net}/statistics`, sys]) fs.mkdirSync(d, { recursive: true });
    for (const k of ['tx_packets', 'rx_packets', 'tx_dropped', 'tx_errors']) fs.writeFileSync(`${net}/statistics/${k}`, '0\n');
    fs.writeFileSync(`${net}/address`, '02:00:00:00:00:07\n'); fs.writeFileSync(`${net}/ifindex`, `${this.ifindex++}\n`);
    fs.symlinkSync(drv, `${net}/device/driver`); fs.writeFileSync(`${sys}/idVendor`, '0bda\n'); fs.writeFileSync(`${sys}/idProduct`, '0811\n');
  }
  unplug() { this.plugged = false; fs.rmSync(this.at('sys/bus/usb/devices/1-1'), { recursive: true, force: true }); for (const n of ['wlan1', 'waa0']) fs.rmSync(this.at(`sys/class/net/${n}`), { recursive: true, force: true }); }
  // --- the car
  run(file, more = {}) { spawn(this.h.qemu, ['-L', this.h.rootfs, this.h.bb, 'sh', file], { env: { ...this.shEnv, STEP5C_MENU: '', WAA_EARLY_MON_US: '300000', ...more }, stdio: 'ignore', detached: true }).unref(); }
  sh(...a) { const r = spawnSync(this.h.qemu, ['-L', this.h.rootfs, this.h.bb, 'sh', ...a], { env: { ...this.shEnv, STEP5C_MENU: '' }, encoding: 'utf8', timeout: 100000 }); return r.stdout.trim().split('\n').at(-1); }
  // The startup files as they are on the car: a hook that is not there starts nothing.
  hook(stage, script) { if (read(this.at(`jci/scripts/${stage}.sh`)) !== STOCK_HOOK && this.has(`payload/${script}`)) this.run(`${this.D}/payload/${script}`); }
  sm(l) { fs.appendFileSync(this.at('tmp/smevents.txt'), `${l}\n`); }
  bindBds(xml) { for (const f of [this.at('jci/bds/BdsConfiguration.xml'), path.join(this.dir, 'stock-bds.xml')]) fs.writeFileSync(f, xml); }
  startBds() {
    fs.copyFileSync(this.at('jci/bds/BdsConfiguration.xml'), this.at('tmp/BdsConfiguration.xml')); this.set({ bdsOff: false, bdsPid: String(this.pid++) });
    this.log('mazda-bds', { bound: this.st().boundBds }); this.sm(`2,bds,SM_SVC_CMD_START,${this.now().toFixed(3)}`); this.sm(`2,bds,SM_SVC_CMD_STARTED,${this.now().toFixed(3)}`); this.sm(`3,jciBCA,SM_SVC_CMD_STARTED,${(this.now() + 2).toFixed(3)}`);
  }
  startAapa() {
    const pid = this.pid += 10, d = this.at(`proc/${pid}`), lib = this.at('usr/lib/libaap_interface.so'), a = this.at('tmp/waa-aawl');
    this.sm(`4,jciAAPA,SM_SVC_CMD_START,${this.now().toFixed(3)}`); fs.mkdirSync(d); fs.writeFileSync(`${d}/cmdline`, '/jci/sm/sm_svclauncher\0jciAAPA\0');
    const ino = fs.statSync(lib).ino, ours = fs.existsSync(`${a}/libaap_interface.real.so`) && ino === fs.statSync(`${a}/libaap_interface.so`).ino, oc = this.flag();
    fs.writeFileSync(`${d}/status`, 'Name:\tL_jciAAPA\nUid:\t0\t0\t0\t0\n'); fs.writeFileSync(`${d}/maps`, [[ino, '/usr/lib/libaap_interface.so'], ...(ours ? [[fs.statSync(`${a}/libaap_interface.real.so`).ino, '/tmp/waa-aawl/libaap_interface.real.so']] : [])].map(([i, f]) => `b6c00000-b6c34000 r-xp 00000000 1f:03 ${i}       ${f}\n`).join(''));
    fs.writeFileSync(`${d}/comm`, 'L_jciAAPA\n'); this.set({ aapaPid: pid, ...(oc ? { ocHostapd: true } : {}) }); this.log('mazda-aapa', { bound: ours, oc }); this.sm(`4,jciAAPA,SM_SVC_CMD_STARTED,${this.now().toFixed(3)}`);
    if (ours) fs.appendFileSync(`${a}/status`, 'shim=1.6.6\nload=ok\nattr=fps30\nwireless=waiting\ncreate_session=0\n');
  }
  // dongle: before (early.sh), bds (before BDS), aapa (30 s, as in the car),
  // a number (that many ms before or after jciAAPA starts), after, never.
  async powerOn({ dongle = 'never', aaw = true, cpw = false, xml = this.theirs, away = 60, gap2 = 41 } = {}) {
    this.rtc += away; this.base = 11.6; this.t0 = Date.now(); this.off = false; this.tick();
    this.log('power-on'); put(this.at('tmp/smevents.txt'), '1,stage_2,SM_SVC_CMD_STARTED,11.600\n');
    const feature = this.at('tmp/open-connect/feature');
    if (aaw || cpw) { fs.mkdirSync(feature, { recursive: true }); if (aaw) fs.writeFileSync(`${feature}/aa-wireless.on`, '1\n'); if (cpw) fs.writeFileSync(`${feature}/wireless.on`, '1\n'); }
    this.server = createServer().listen(this.at('tmp/dbus_service_socket')); await pause(50);
    if (dongle === 'before') this.plug();
    this.hook('stage_2', 'early.sh'); await pause(400);
    if (aaw) this.bindBds(xml);
    if (dongle === 'bds') this.plug();
    // 11 s in the car.
    if (this.has('early-used') || this.has('try')) await this.until(() => /^(bds|skipped)=/m.test(this.E()) || !this.has('try'), 'early.sh ready for BDS', 20); await pause(500);
    this.up(23); this.startBds(); await pause(300); this.up(30); if (cpw) this.set({ ocHostapd: true });
    if (gap2 === 'taken') this.until(() => /^(oc|aapa)=/m.test(this.E()), 'taken', 10).then(() => this.hook('stage_gap2', 'boot.sh'), () => {});
    if (dongle === 'aapa') { this.plug(); await pause(1500); }
    this.up(32); this.sm('300,start_network,SM_SVC_CMD_STARTED,32.501'); await pause(300); this.up(36);
    if (typeof dongle === 'number') { if (dongle < 0) { this.plug(); await pause(-dongle); this.startAapa(); } else { this.startAapa(); await pause(dongle); this.plug(); } } else this.startAapa();
    await pause(500); this.up(41); if (gap2 === 41) this.hook('stage_gap2', 'boot.sh'); this.up(43); this.sm('303,start_wifi,SM_SVC_CMD_STARTED,42.112'); await pause(1500);
    this.up(58); this.sm('Not available,ServiceManager,SM_SERVER_CMD_RUNNING,57.252');
    if (dongle === 'after') { await pause(1500); this.plug(); }
  }
  // Everything stops at once, /tmp and the bind mounts are gone, the storage stays.
  powerOff() {
    this.killAll(); this.off = true; this.rtc += this.now(); this.server?.close();
    const plugged = this.plugged; this.unplug(); this.plugged = plugged;
    for (const [hidden, f] of [['stock-lib-under-mount', 'usr/lib/libaap_interface.so'], ['stock-bds-under-mount', 'jci/bds/BdsConfiguration.xml']]) if (fs.existsSync(path.join(this.dir, hidden))) { fs.rmSync(this.at(f)); fs.renameSync(path.join(this.dir, hidden), this.at(f)); }
    this.bindBds(this.stock);
    for (const f of fs.readdirSync(this.at('tmp'))) if (f !== 'mnt') fs.rmSync(this.at(`tmp/${f}`), { recursive: true, force: true });
    for (const m of ['8821au', 'compat', 'cfg80211']) fs.rmSync(this.at(`sys/module/${m}`), { recursive: true, force: true });
    for (const p of fs.readdirSync(this.at('proc'))) if (/^(5002001|5002002|33[^9].|339[^06]|3[4-9]..|[4-9]\d{3,}|\d{5,})$/.test(p)) fs.rmSync(this.at(`proc/${p}`), { recursive: true, force: true });
    fs.rmSync(path.join(this.dir, 'state.json.lock'), { recursive: true, force: true });
    this.set({ aapaPid: 4999999, bdsOff: true, boundShim: false, boundBds: false, configBds: '', hostapd: false, ocHostapd: false, udhcpd: false, firewall: false, rules: [], wpaKilled: false, sshd: false, debugfs: false, join: false });
    const mem = this.at('proc/3390/mem'); if (fs.existsSync(mem)) { const b = fs.readFileSync(mem); b.writeUInt32LE(1, 0x584cc); fs.writeFileSync(mem, b); }
  }
  // The car's storage: startup files, the library, the settings and the mod's own program files.
  storage() {
    const sum = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16), out = {};
    for (const f of ['jci/scripts/stage_2.sh', 'jci/scripts/stage_gap2.sh', 'usr/lib/libaap_interface.so', 'jci/bds/BdsConfiguration.xml']) out[f] = sum(this.at(f));
    for (const k of ['payload', 'kit']) if (this.has(k)) for (const f of fs.readdirSync(`${this.D}/${k}`)) out[`${k}/${f}`] = sum(`${this.D}/${k}/${f}`);
    return out;
  }
  counters() { return Object.fromEntries(['disabled', 'attempt', 'crashes', 'early', 'slow-start', 'slow-count', 'no-early', 'early-used', 'early-crashes', 'early-ends', 'early-bads'].filter(f => this.has(f)).map(f => [f, read(`${this.D}/${f}`).trim()])); }
  async idle(secs = 60) { let quiet = 0; await this.until(() => { quiet = fs.existsSync(this.at('tmp/waa-step5c.lock')) || fs.existsSync(this.at('tmp/waa-usb')) ? 0 : quiet + 1; return quiet > 100; }, 'the session is over', secs); }
  // Open Connect has the car, as if this mod were not there.
  theirsNow(what, { aaw = true, cpw = false, xml = this.theirs, touched = true } = {}) {
    const s = this.starts(), w = `${this.mode}, ${what}\n${this.why()}`, aapa = s.map(x => x.svc).lastIndexOf('aapa'), bds = s.map(x => x.svc).lastIndexOf('bds');
    if (aaw) { assert.ok(this.flag(), `its flag is back: ${w}`); assert.equal(s[aapa].oc, true, `jciAAPA runs with its wireless: ${w}`); }
    assert.ok(!this.held(), `nothing held: ${w}`); assert.equal(s[aapa].bound, false, `jciAAPA runs on Mazda's library: ${w}`);
    if (touched && s.some(x => x.by === 'restart')) assert.ok(bds > aapa, `BDS after jciAAPA: ${w}`);
    if (!touched) assert.ok(!s.some(x => x.by === 'restart' || x.svc === 'wifi-off'), `nothing restarted: ${w}`);
    // Without its wireless, an early start leaves our settings in a BDS that nobody restarts (1.6.2).
    if (aaw || touched) assert.equal(read(this.at('tmp/BdsConfiguration.xml')), aaw ? xml : this.stock, `BDS runs on the right settings: ${w}`); assert.equal(read(this.at('jci/bds/BdsConfiguration.xml')), aaw ? xml : this.stock, `the settings file: ${w}`);
    assert.equal(fs.statSync(this.at('usr/lib/libaap_interface.so')).ino, this.st().stockIno, `Mazda's library: ${w}`);
    if (cpw) { assert.ok(this.st().ocHostapd, `the network of its CarPlay: ${w}`); assert.ok(!s.some(x => x.svc === 'wifi-off'), `never switched off: ${w}`); }
    assert.deepEqual(this.st().rules || [], [], `no firewall rule left: ${w}`);
    for (const f of ['waa-aawl', 'waa-step5c.lock', 'waa-usb']) assert.ok(!fs.existsSync(this.at(`tmp/${f}`)), `${f} is gone: ${w}`);
    assert.deepEqual(this.strays(), [], `no stray processes: ${w}`);
  }
  // This mod has the phone, and nobody else answers it.
  async oursNow(what, { cpw = false, aaw = true } = {}) {
    await this.until(() => this.marks().includes(' viewing-start\n'), `on the dongle: ${what}`, 90);
    const s = this.starts().filter(x => x.svc === 'aapa').at(-1), w = `${this.mode}, ${what}\n${this.why()}`;
    if (aaw) { assert.ok(!this.flag() && this.held(), `its flag is held: ${w}`); assert.equal(s.oc, false, `its wireless is off in jciAAPA: ${w}`); }
    assert.equal(s.bound, true, `jciAAPA on our library: ${w}`); assert.equal(!!this.st().ocHostapd, cpw, `the built-in network: ${w}`);
  }
  async good() { await this.until(() => !this.has('attempt') && /running$/m.test(this.blog().split('start ').at(-1)), 'a good start', 30); }
  // The first drive after INSTALL: saves the kit, so that the next start is an early one.
  async firstDrive(o = {}) {
    this.powerOff(); await this.powerOn({ ...o, dongle: 'after' }); await this.oursNow('first drive', o); await this.until(() => this.has('try'), 'armed');
    const n = this.ends().length; this.unplug(); await this.until(() => this.ends().length > n, 'end of the first drive'); await this.idle(); this.theirsNow('after the first drive', o); this.powerOff();
    assert.deepEqual(this.counters(), {}, `nothing counted: ${this.why()}`); this.saved = this.storage();
  }
  async pull(what, { ack = 'complete dongle-out restored', ...o } = {}) {
    const n = this.ends().length; this.unplug(); await this.until(() => this.ends().length > n, `end: ${what}`, 90); await this.idle();
    if (ack) assert.equal(this.ends().at(-1), `ended: ${ack}`, `${this.mode}, ${what}\n${this.why()}`); this.theirsNow(what, o);
  }
  sameStorage(what) { assert.deepEqual(this.storage(), this.saved, `${this.mode}: storage as it was: ${what}`); }
}

// name: test. Every test gets a car on which the mod has just been installed.
const T = {};
for (const when of ['before', 'bds', 'aapa', 'after']) T[`appear-${when}`] = async c => {
  await c.firstDrive(); await c.powerOn({ dongle: when }); await c.oursNow(when);
  if (when !== 'after') assert.ok(!c.starts().some(s => s.by === 'restart'), `nothing restarted: ${c.why()}`);
  await c.good(); await c.pull(when); c.powerOff(); c.sameStorage(when); assert.deepEqual(c.counters(), {}, c.why()); assert.ok(c.has('try'));
};
// jciAAPA reads the flag in the moment it starts; the dongle shows up around it.
for (const ms of [-600, -300, -150, -50, 0, 50, 200, 500]) T[`appear-moment${ms}`] = async c => {
  await c.firstDrive(); await c.powerOn({ dongle: ms }); await c.oursNow(`${ms} ms`); await c.good(); await c.pull(`${ms} ms`); c.powerOff(); c.sameStorage(ms); assert.deepEqual(c.counters(), {}, c.why());
};
T['appear-never'] = async c => {
  await c.firstDrive(); await c.powerOn(); await c.until(() => /waiting for the dongle/.test(c.blog().split('boot,').at(-1)), 'boot.sh waits'); await pause(3000); c.theirsNow('no dongle', { touched: false });
  c.powerOff(); c.sameStorage('no dongle'); assert.deepEqual(c.counters(), {}); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('next start with it'); await c.good(); await c.pull('and out');
};
// Out again before the session has taken over.
T['pull-early-handover'] = async c => {
  await c.firstDrive(); const p = c.powerOn({ dongle: 'aapa' }); await c.until(() => /^oc=taken$/m.test(c.E()), 'taken'); c.unplug(); await p; await pause(12000); c.theirsNow('pulled between early.sh and the session');
};
for (const mark of ['boot-wait-start', 'boot-ready', 'usbwifi-dongle', 'ap-ready', 'bds-ready']) T[`pull-early-${mark}`] = async c => {
  await c.firstDrive(); const p = c.powerOn({ dongle: 'aapa' }); await c.until(() => c.marks().includes(` ${mark}\n`), mark); c.unplug(); await p; await c.until(() => c.ends().length === 2, 'end', 90); await c.idle(); c.theirsNow(`pulled at ${mark}`); c.ended = c.ends().at(-1);
  c.powerOff(); await c.powerOn({ dongle: 'aapa' }); c.up(121); await c.oursNow('next start'); await c.pull('and out');
};
for (const mark of ['boot-ready', 'oc-take', 'oc-taken', 'usbwifi-start', 'usbwifi-dongle', 'ap-ready', 'bds-restart-sent', 'bds-back', 'restart1-sent', 'restart1-ready', 'viewing-start']) T[`pull-late-${mark}`] = async c => {
  c.powerOff(); await c.powerOn({ dongle: 'after' }); await c.until(() => c.marks().includes(` ${mark}\n`), mark); c.unplug(); const t = Date.now(); await c.until(() => c.ends().length === 1, 'end', 90); await c.idle(); c.theirsNow(`pulled at ${mark}`);
  console.log(`# pull-late-${mark}: ${c.ends()[0]}, ${((Date.now() - t) / 1000).toFixed(0)} s, ${JSON.stringify(c.counters())}`);
  // After a start that failed the next one waits until the car has been on for two minutes.
  c.up(121); c.plug(); await c.oursNow('in again'); await c.pull('and out');
};
T['swap-quick'] = async c => {
  c.powerOff(); await c.powerOn(); await pause(2500); let x = 7; const rnd = n => { x = x * 16807 % 2147483647; return x % n; };
  for (let i = 0; i < 8; i++) { c.plug(); await pause(300 + rnd(6000)); c.unplug(); await pause(200 + rnd(2500)); }
  await c.idle(120); c.theirsNow('after eight quick swaps'); console.log(`# swap-quick: ${c.ends().join('; ')}; ${c.blog().trim().split('\n').at(-1)}, ${JSON.stringify(c.counters())}`);
  c.powerOff(); await c.powerOn({ dongle: 'aapa' }); c.up(121); await c.oursNow('next start'); await c.good(); await c.pull('and out'); c.powerOff(); assert.ok(!c.has('disabled'));
};
// A loose contact while the network is being set up: the dongle is in at the end.
T['swap-while-starting'] = async c => { c.powerOff(); await c.powerOn({ dongle: 'after' }); await c.until(() => c.marks().includes(' usbwifi-dongle\n'), 'started'); c.unplug(); await pause(700); c.plug(); await pause(12000); c.up(121); await c.oursNow('the dongle is in'); };
// Out for good at the same moment: no fault, so the next start is not the slow one.
T['pull-no-fault'] = async c => {
  c.powerOff(); await c.powerOn({ dongle: 'after' });
  for (const mark of ['usbwifi-dongle', 'hostapd-start', 'usbwifi-start']) { const n = c.ends().length; await c.until(() => c.marks().includes(` ${mark}\n`), mark); c.unplug(); await c.until(() => c.ends().length > n, `end: ${mark}`, 90); await c.idle(); assert.match(c.ends().at(-1), / dongle-out restored$/, c.why()); assert.deepEqual(c.counters(), {}, c.why()); c.theirsNow(`pulled at ${mark}`); c.plug(); }
  await c.oursNow('in to stay'); await c.good(); await c.pull('and out');
};
// A dongle that leaves by itself every time: three tries in a drive, then the car is left alone.
T['pull-by-itself'] = async c => {
  c.powerOff(); await c.powerOn({ dongle: 'after' });
  for (let i = 1; i < 4; i++) { await c.until(() => new RegExp(`start ${i},`).test(c.blog()) && c.marks().includes(' usbwifi-dongle\n'), `try ${i}`, 90); c.unplug(); await c.until(() => c.marks().includes(' cleanup-start\n'), 'ending'); c.plug(); await c.until(() => c.ends().length === i, `end ${i}`, 90); }
  await c.until(() => /stop: the dongle does not stay/.test(c.blog()), 'stop'); await c.idle(); c.theirsNow('after three tries'); assert.deepEqual(c.counters(), {}, c.why());
};
// With the waits of the car: how long is Open Connect without its wireless?
T['pull-carwaits-oc-taken'] = async c => { Object.assign(c.shEnv, { WAA_UW_IF_WAIT_SECS: '300', WAA_RETURN_SECS: '120', WAA_GONE_SECS: '5' }); c.powerOff(); await c.powerOn({ dongle: 'after' }); await c.until(() => c.marks().includes(' oc-taken\n'), 'taken'); c.unplug(); const t = Date.now(); await c.until(() => c.flag(), 'its wireless is back within three minutes', 180); console.log(`# back after ${((Date.now() - t) / 1000).toFixed(0)} s`); await c.idle(90); c.theirsNow('back'); };
T['swap-inout-early'] = async c => {
  await c.firstDrive(); const p = c.powerOn({ dongle: 'aapa' }); await c.until(() => /^oc=taken$/m.test(c.E()), 'taken'); for (let i = 0; i < 4; i++) { c.unplug(); await pause(700); c.plug(); await pause(700); } await p;
  await c.oursNow('in after the shaking'); await c.pull('and out');
};
// The dongle comes back while Open Connect is given its wireless again.
for (const mark of ['cleanup-start', 'restore-restart-sent', 'bds-restore-sent']) T[`replug-${mark}`] = async c => {
  c.powerOff(); await c.powerOn({ dongle: 'after' }); await c.oursNow('session'); await c.good(); c.unplug(); await c.until(() => c.marks().includes(` ${mark}\n`), mark); c.plug();
  await c.until(() => c.ends().length === 1, 'end'); await c.until(() => /start 2/.test(c.blog()), 'second session'); await c.oursNow('in again'); await c.pull('and out');
};
// The other startup file runs just when early.sh hands over.
T['early-gap2-overlap'] = async c => { await c.firstDrive(); await c.powerOn({ dongle: 'aapa', gap2: 'taken' }); await c.oursNow('both startup files at the same moment'); await c.pull('and out'); };
// The power goes while one hands over to the other.
for (const mark of ['oc-take', 'oc-taken', 'ap-ready', 'restart1-sent', 'viewing-start']) T[`cut-take-${mark}`] = async c => {
  c.powerOff(); await c.powerOn({ dongle: 'after' }); await c.until(() => c.marks().includes(` ${mark}\n`), mark); c.powerOff(); const k = JSON.stringify(c.counters());
  await c.powerOn({ dongle: 'never', away: 5 }); await pause(4000); c.theirsNow('start without the dongle', { touched: false }); const after = JSON.stringify(c.counters()); console.log(`# cut-take-${mark}: ${k} -> ${after}`);
  c.powerOff(); await c.powerOn({ dongle: 'after' }); c.up(121); await c.oursNow('start with the dongle'); await c.good(); await c.pull('and out'); assert.ok(!c.has('disabled'));
};
for (const mark of ['cleanup-start', 'restore-restart-sent', 'restore-ready', 'bds-restore-sent']) T[`cut-give-${mark}`] = async c => {
  await c.firstDrive(); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('session'); await c.good(); c.unplug(); await c.until(() => c.marks().includes(` ${mark}\n`), mark); c.powerOff(); c.sameStorage(mark);
  await c.powerOn({ away: 5 }); await pause(3000); c.theirsNow('start without the dongle', { touched: false }); assert.deepEqual(c.counters(), {}, `a good session that was ending is no crash: ${c.why()}`);
  c.powerOff(); await c.powerOn({ dongle: 'aapa', away: 5 }); await c.oursNow('start with the dongle'); await c.good(); await c.pull('and out'); assert.deepEqual(c.counters(), {}, c.why());
};
T['cut-early'] = async c => {
  await c.firstDrive(); const p = c.powerOn({ dongle: 'aapa' }).catch(() => {}); await c.until(() => /^oc=taken$/m.test(c.E()), 'taken'); await pause(300); c.killAll(); await p; c.powerOff(); c.sameStorage('cut in the early start');
  await c.powerOn({ away: 5 }); await pause(4000); c.theirsNow('start without the dongle', { touched: false }); console.log(`# cut-early: ${JSON.stringify(c.counters())}`); assert.ok(!c.has('disabled'));
  c.powerOff(); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('start with the dongle'); await c.good(); await c.pull('and out');
};
// The dongle is pulled before the start was called good, and the car is switched
// off while the services go back; twice, back on within three minutes.
T['cut-after-pull-twice'] = async c => {
  c.powerOff();
  for (const n of [1, 2]) { await c.powerOn({ dongle: 'after', away: 20 }); if (n > 1) c.up(121); await c.until(() => c.marks().includes(' usbwifi-start\n'), 'started'); c.unplug(); await pause(3000); c.powerOff(); console.log(`# cut-after-pull ${n}: ${JSON.stringify(c.counters())}`); }
  await c.powerOn({ away: 20 }); await pause(6000); assert.ok(!c.has('disabled'), `turned itself off: ${c.why()}`);
};
// Wireless CarPlay keeps the built-in radio's network for itself.
T['carplay-only'] = async c => { const o = { aaw: false, cpw: true }; await c.firstDrive(o); await c.powerOn({ ...o, dongle: 'aapa' }); await c.oursNow('CarPlay only', o); await c.good(); await c.pull('and out', o); c.powerOff(); await c.powerOn(o); await pause(3000); c.theirsNow('without the dongle', { ...o, touched: false }); };
T['carplay-both'] = async c => { const o = { cpw: true }; await c.firstDrive(o); await c.powerOn({ ...o, dongle: 'aapa' }); await c.oursNow('both', o); await c.good(); await c.pull('and out', o); c.plug(); await c.oursNow('in again', o); await c.pull('and out again', o); c.powerOff(); await c.powerOn({ ...o, dongle: 'after' }); await c.oursNow('late', o); await c.pull('late, out', o); };
// Another version of Open Connect: settings this mod does not know.
const other = c => c.theirs.replace('writeDelay="3"/>\n', 'writeDelay="3"/>\n       <serialPort id="16" name="New" noOfInstances="1"/>\n');
T['xml-unknown-late'] = async c => { const xml = other(c); c.powerOff(); await c.powerOn({ dongle: 'after', xml }); await c.until(() => c.ends().length === 1, 'end'); await pause(2500); assert.match(c.ends()[0], /nonstock-config none not-needed/); c.theirsNow('left alone', { xml, touched: false }); console.log(`# xml-unknown-late: ${JSON.stringify(c.counters())}`);
  c.powerOff(); await c.powerOn({ xml }); await pause(2000); c.theirsNow('without the dongle', { xml, touched: false }); };
T['xml-unknown-early'] = async c => { await c.firstDrive(); const xml = other(c); await c.powerOn({ dongle: 'aapa', xml }); await c.until(() => c.ends().length === 2, 'end'); await pause(2500); console.log(`# xml-unknown-early: ${c.ends().at(-1)} ${JSON.stringify(c.counters())}`); c.theirsNow('given back', { xml });
  c.powerOff(); c.sameStorage('unknown settings'); await c.powerOn({ dongle: 'aapa', xml }); c.up(121); await c.until(() => c.ends().length === 3, 'end'); await pause(2500); c.theirsNow('second start: left alone', { xml, touched: false }); assert.ok(!c.has('disabled')); };
T['xml-not-mounted'] = async c => { await c.firstDrive(); const xml = c.stock; await c.powerOn({ dongle: 'aapa', xml }); await c.oursNow('its settings are not there'); await c.good(); await c.pull('out', { xml }); c.plug(); await c.oursNow('in again'); await c.pull('out again', { xml }); };
// boot.sh gives up with the flag put aside.
for (const [name, spoil, why] of [['payload', c => fs.appendFileSync(`${c.D}/payload/8821au.ko`, 'x'), 'payload'], ['firmware', c => fs.writeFileSync(c.at('jci/version.ini'), 'JCI_SW_VER="NA_74.00.335"\nJCI_SW_VER_PATCH="A"\n'), 'firmware']]) T[`stop-${name}`] = async c => {
  await c.firstDrive(); spoil(c); await c.powerOn({ dongle: 'aapa' }); await c.until(() => new RegExp(`stop: ${why}\n.*early start taken back`).test(c.blog()), 'taken back'); await pause(1500); assert.ok(c.flag() && !c.held(), c.why()); assert.equal(fs.statSync(c.at('usr/lib/libaap_interface.so')).ino, c.st().stockIno); assert.equal(read(c.at('jci/bds/BdsConfiguration.xml')), c.theirs);
  assert.deepEqual(c.strays(), [], 'nothing left'); console.log(`# stop-${name}: jciAAPA was started with ${JSON.stringify(c.starts().at(-1))}, ${JSON.stringify(c.counters())}`);
  c.powerOff(); await c.powerOn(); await pause(2000); c.theirsNow('next start', { touched: false });
};
// The session script dies (out of memory, for example) and cannot clean up.
T['session-killed'] = async c => { c.powerOff(); await c.powerOn({ dongle: 'after' }); await c.oursNow('session'); for (const p of c.procs()) if (/waa-usb\/install-patches\.sh/.test(p.cmd)) process.kill(p.pid, 'SIGKILL'); await c.until(() => /stock state not confirmed/.test(c.blog()), 'boot.sh stops'); await pause(1000); assert.ok(c.flag() && !c.held(), `its flag, for the next start of jciAAPA: ${c.why()}`); };
// INSTALL, update and UNINSTALL while Open Connect's wireless is on.
const install = c => assert.equal(c.sh(path.join(c.stick, 'resident.sh'), 'install', c.stick), 'installed');
const uninstall = c => assert.equal(c.sh(path.join(c.stick, 'resident.sh'), 'uninstall'), 'uninstalled');
const hooksStock = c => { for (const f of ['stage_2.sh', 'stage_gap2.sh']) assert.equal(read(c.at(`jci/scripts/${f}`)), STOCK_HOOK); assert.ok(!fs.existsSync(c.D)); };
T['uninstall-held'] = async c => { await c.firstDrive(); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('session'); uninstall(c); hooksStock(c); await pause(1000); c.unplug(); await c.idle(90); await pause(1500); c.theirsNow('uninstalled during the session'); assert.ok(!fs.existsSync(c.D), 'nothing written again'); assert.ok(!c.procs().some(p => /boot\.sh/.test(p.cmd)), c.why()); c.powerOff(); await c.powerOn({ dongle: 'aapa' }); await pause(2000); assert.ok(c.flag()); };
T['uninstall-ending'] = async c => { await c.firstDrive(); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('session'); c.unplug(); await c.until(() => c.marks().includes(' cleanup-start\n'), 'ending'); uninstall(c); await c.idle(90); await pause(1500); hooksStock(c); c.theirsNow('uninstalled while it ended'); };
T['uninstall-taking'] = async c => { c.powerOff(); await c.powerOn({ dongle: 'after' }); await c.until(() => c.marks().includes(' oc-take\n'), 'taking over'); uninstall(c); await pause(500); c.unplug(); await c.until(() => !fs.existsSync(c.at('tmp/waa-step5c.lock')), 'over', 90); await pause(2500); hooksStock(c); c.theirsNow('uninstalled while it took over'); };
T['uninstall-menu-ending'] = async c => { await c.firstDrive(); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('session'); c.unplug(); await c.until(() => c.marks().includes(' cleanup-start\n'), 'ending'); fs.renameSync(c.stick, c.usb); const n = c.cmds().length;
  c.run(path.join(c.usb, 'install-patches.sh'), { STEP5C_MENU: 'uninstall' }); await c.until(() => !fs.existsSync(c.D), 'uninstalled from the menu', 90); await pause(2500); fs.renameSync(c.usb, c.stick); hooksStock(c); c.theirsNow('uninstalled from the menu while it ended'); assert.ok(n > 0); };
// The early start waits for a dongle that has gone again: UNINSTALL or an update then.
T['uninstall-waiting-held'] = async c => { await c.firstDrive(); const p = c.powerOn({ dongle: 'aapa' }); await c.until(() => /^oc=taken$/m.test(c.E()), 'taken'); c.unplug(); await p; await pause(3000); uninstall(c); await pause(4000); hooksStock(c); assert.ok(c.flag() && !c.held(), `its flag: ${c.why()}`); assert.equal(fs.statSync(c.at('usr/lib/libaap_interface.so')).ino, c.st().stockIno, `Mazda's library: ${c.why()}`); };
T['update-orders'] = async c => {
  await c.firstDrive(); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('session'); install(c); await pause(1500); assert.ok(c.held() && !c.flag(), 'the running session goes on'); c.unplug(); await c.idle(90); c.theirsNow('updated during the session'); assert.ok(!c.has('kit'), 'a new kit is needed');
  c.powerOff(); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('first drive of the update'); await c.good(); await c.until(() => c.has('try'), 'armed'); await c.pull('and out'); c.powerOff();
  uninstall(c); hooksStock(c); await c.powerOn({ dongle: 'aapa' }); await pause(2000); c.theirsNow('uninstalled', { touched: false }); install(c); c.powerOff(); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('installed again'); await c.pull('and out');
};
// Open Connect is removed, or its switch turned off, between two starts.
T['oc-off-on'] = async c => { await c.firstDrive(); const o = { aaw: false }; await c.powerOn({ ...o, dongle: 'aapa' }); await c.oursNow('its wireless is off now', o); await c.good(); await c.pull('and out', o); c.powerOff(); await c.powerOn({ dongle: 'aapa' }); await c.oursNow('and on again'); await c.good(); await c.pull('and out'); c.powerOff(); assert.deepEqual(c.counters(), {}); };

export async function run(h) {
  const want = new RegExp(h.only || '.'), bad = [];
  for (const [name, f] of Object.entries(T).filter(([n]) => want.test(n))) {
    let c; const t = Date.now();
    try {
      await h.runCase(`oc-${name}`, { testCase: 'success', expected: null, restartsAapa: 0, restartsBds: 0, env: h.rEnv,
        usbWifi: { settings: 'touch = off\nlogs = on\n', resident: async x => { c = new Car(x, h); try { await f(c); } finally { clearInterval(c.clock); c.powerOff(); c.set({ restartsAapa: 0, restartsBds: 0 }); fs.writeFileSync(path.join(c.dir, 'commands.jsonl.all'), read(path.join(c.dir, 'commands.jsonl'))); } return '/nonexistent'; } } });
      console.log(`ok - ${name} (${((Date.now() - t) / 1000).toFixed(0)} s)`);
    } catch (e) { bad.push(name); console.log(`not ok - ${name}\n${(e.stack || String(e)).slice(0, 5000)}`); }
  }
  assert.deepEqual(bad, [], 'cases that failed');
}
