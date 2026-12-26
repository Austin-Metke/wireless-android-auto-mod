// The permanent install against a fake car tree, in the car's busybox ash.
// The session script is a stand-in here; test.mjs runs the real one.
// Usage: node test-resident.mjs ROOTFS PACKAGE_USB_DIR
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
const [rootfs, payload] = process.argv.slice(2).map(p => path.resolve(p));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-res-'));
const bb = path.join(rootfs, 'bin/busybox'), STOCK = '#!/bin/sh\n\n', ID = '0bda:0811';
const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const pause = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what, s = 25) => { for (let i = 0; i < s * 10; i++) { if (f()) return; await pause(100); } assert.fail(`timed out: ${what}`); };
// $M decides how the stand-in session behaves; it reports like the real one.
const SESSION = `R=$WAA_ROOT; D=$R/tmp/mnt/data_persist/waa; O=$PWD/WAA-STEP5C-RUN1; mkdir $R/tmp/waa-step5c.lock $O
echo "$WAA_RESIDENT$WAA_USBWIFI_STAGED" >> $R/started; echo "$WAA_EARLY" >> $R/early-seen; [ "$M" != bad ] || : > $D/early-bad; echo 1000 > $D/attempt
[ "$M" = crash ] && { sleep 60; exit; }
echo '1 bds-ready' > $O/marks.txt; [ "$M" != view ] || echo '2 viewing-start' >> $O/marks.txt; [ "$M" != conn ] || echo '2 session-connected' >> $O/marks.txt; echo x > $O/big.txt
if [ "$M" = fail ]; then echo result=hostapd-bss > $O/report.txt; else
while [ -d $R/sys/bus/usb/devices/1-1 ]; do sleep 1; done; printf 'result=complete\\ndone_ack=dongle-out\\n' > $O/report.txt; fi
echo recovery=restored >> $O/report.txt; rmdir $R/tmp/waa-step5c.lock
`;
let n = 0;
function car({ patch = 'A', ver = 'NA_74.00.324', id = ID, hook = STOCK, hook2 = STOCK } = {}) {
  const r = path.join(base, `car${n++}`), D = path.join(r, 'tmp/mnt/data_persist/waa'), kids = [];
  const w = (f, s) => { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), s); };
  const stick = path.join(r, 'stick');
  fs.cpSync(payload, stick, { recursive: true }); fs.writeFileSync(path.join(stick, 'settings.txt'), 'Logs = ON # keep\r\n');
  for (const f of ['WAA-CHANNEL-11', 'WAA-SSH.pub', 'WAA-HOTSPOT.cred', 'movie.mp4']) fs.writeFileSync(path.join(stick, f), 'x');
  fs.writeFileSync(path.join(stick, 'WAA-STEP3.cred'), 'ssid=AA-test00\npsk=not-a-real-key-000\n');
  w('jci/version.ini', `JCI_SW_VER="${ver}"\r\nJCI_SW_VER_PATCH="${patch}"\r\n`);
  w('jci/scripts/stage_gap2.sh', hook); w('jci/scripts/stage_2.sh', hook2); for (const f of ['stage_gap2.sh', 'stage_2.sh']) fs.chmodSync(path.join(r, 'jci/scripts', f), 0o755);
  w('proc/uptime', '130.0 1.0\n'); w('sys/class/gpio/Watchdog Disable/value', '0\n'); w('sys/class/rtc/rtc0/since_epoch', '5000\n');
  fs.mkdirSync(path.dirname(D), { recursive: true });
  const env = { ...process.env, WAA_ROOT: r, WAA_TICK: '1', WAA_GOOD_SECS: '0', WAA_NOTICE_SECS: '1' };
  const sh = (args, more = {}) => new Promise(done => {
    const k = spawn('/usr/bin/qemu-arm-static', ['-L', rootfs, bb, 'sh', ...args], { env: { ...env, ...more }, detached: true });
    kids.push(k); let out = ''; k.stdout.on('data', d => { out += d; }); k.stderr.on('data', () => {});
    k.on('close', code => done({ code, out: out.trim().split('\n').at(-1) }));
  });
  const c = { r, D, stick, w, sh, env,
    plug: (i = id) => { const [v, p] = i.split(':'); w('sys/bus/usb/devices/1-1/idVendor', `${v}\n`); w('sys/bus/usb/devices/1-1/idProduct', `${p}\n`); },
    unplug: () => fs.rmSync(path.join(r, 'sys/bus/usb/devices/1-1'), { recursive: true, force: true }),
    hook: () => fs.readFileSync(path.join(r, 'jci/scripts/stage_gap2.sh'), 'utf8'),
    hook2: () => fs.readFileSync(path.join(r, 'jci/scripts/stage_2.sh'), 'utf8'),
    wd: () => fs.readFileSync(path.join(r, 'sys/class/gpio/Watchdog Disable/value'), 'utf8').trim(),
    log: () => { try { return fs.readFileSync(`${D}/boot.log`, 'utf8'); } catch { return ''; } },
    has: f => fs.existsSync(path.join(D, f)), starts: () => { try { return fs.readFileSync(path.join(r, 'started'), 'utf8').split('\n').length - 1; } catch { return 0; } },
    res: (...a) => sh([path.join(stick, 'resident.sh'), ...a]),
    install: more => sh([path.join(stick, 'resident.sh'), 'install', stick], more),
    // Swap the session for the stand-in and re-hash, as a package would.
    fake: () => {
      fs.writeFileSync(`${D}/payload/install-patches.sh`, SESSION);
      const sums = fs.readFileSync(`${D}/payload/PAYLOAD.SHA256`, 'utf8').replace(/^\w+(?=  install-patches\.sh$)/m, sha(`${D}/payload/install-patches.sh`));
      fs.writeFileSync(`${D}/payload/PAYLOAD.SHA256`, sums);
    },
    kill: () => { for (const k of kids) try { process.kill(-k.pid, 'SIGKILL'); } catch {} },
    // A new boot: everything running and /tmp (but not its mounts) is gone.
    boot: (M = '', rtc, more = {}) => { c.kill(); for (const f of ['waa-boot.lock', 'waa-usb', 'waa-step5c.lock', 'waa-early']) fs.rmSync(path.join(r, 'tmp', f), { recursive: true, force: true }); if (rtc !== undefined) w('sys/class/rtc/rtc0/since_epoch', `${rtc}\n`); return sh([`${D}/payload/boot.sh`], { M, ...more }); },
    bootKeep: (M = '', rtc) => { c.kill(); for (const f of ['waa-boot.lock', 'waa-usb', 'waa-step5c.lock']) fs.rmSync(path.join(r, 'tmp', f), { recursive: true, force: true }); if (rtc !== undefined) w('sys/class/rtc/rtc0/since_epoch', `${rtc}\n`); return sh([`${D}/payload/boot.sh`], { M }); }
  };
  return c;
}
const ready = async o => { const c = car(o); assert.equal((await c.install()).out, 'installed'); c.fake(); return c; };
// What early.sh leaves behind for boot.sh; "kit" makes an early start possible.
const early = (c, rtc = 1000) => { fs.rmSync(`${c.D}/try`, { force: true }); fs.writeFileSync(`${c.D}/early-used`, `${rtc}\n`); c.w('tmp/waa-early/state', 'storage_ds=142\nbds=in-place\naapa=in-place\n'); c.w('tmp/waa-early/done', ''); };
const kit = c => { fs.mkdirSync(`${c.D}/kit`, { recursive: true }); fs.writeFileSync(`${c.D}/kit/KIT.SHA256`, 'x\n'); };
const T = {
  async '1.6.0: a good start arms the early one, only with a kit; INSTALL starts over'(k) {
    let c = k(await ready()); c.plug(); c.boot(); await until(() => c.log().includes('running'), 'running'); await pause(600); assert.ok(!c.has('try'), 'no kit'); kit(c); await until(() => c.has('try'), 'armed once the kit is there');
    c = k(await ready()); kit(c); c.plug(); c.boot(); await until(() => c.has('try'), 'armed'); assert.match(c.log(), /start 1, slow 0, early 0/);
    fs.writeFileSync(`${c.D}/no-early`, ''); assert.equal((await c.install()).out, 'installed'); for (const f of ['kit', 'try', 'no-early']) assert.ok(!c.has(f), f);
  },
  async '1.6.0: an early start is handed over once, and arms the next one'(k) {
    const c = k(await ready()); kit(c); c.plug(); early(c); c.bootKeep(); await until(() => c.has('try'), 'armed again'); assert.ok(!c.has('early-used'));
    assert.match(c.log(), /early: storage_ds=142 bds=in-place aapa=in-place\n/); assert.match(c.log(), /start 1, slow 0, early 1/); assert.doesNotMatch(c.log(), /unfinished/);
    c.unplug(); await until(() => /ended: complete/.test(c.log()), 'ended'); c.plug(); await until(() => c.starts() === 2, 'again'); assert.equal(fs.readFileSync(path.join(c.r, 'early-seen'), 'utf8'), '1\n0\n');
  },
  async '1.6.0: two early starts that crashed, or six cut short, turn only the early way off'(k) {
    for (const [name, rtcs, limit] of [['crashes', [5000, 5000], 2], ['ends', [1, 1, 1, 1, 1, 1], 6]]) {
      const c = k(await ready()); kit(c); c.plug();
      for (let i = 1; i <= limit; i++) {
        assert.ok(!c.has('no-early'), `${name} ${i}`); fs.writeFileSync(`${c.D}/early-used`, `${rtcs[i - 1]}\n`); fs.rmSync(`${c.D}/try`, { force: true });
        fs.writeFileSync(`${c.D}/boot.log`, ''); c.boot('', 5170); await until(() => c.log().includes('running'), 'running'); await pause(300);
        assert.match(c.log(), new RegExp(`unfinished early start: gap \\d+, ${name === 'crashes' ? `crashes ${i}` : `crashes 0, ends ${i}`}`)); assert.ok(!c.has('early-used'));
      }
      assert.ok(c.has('no-early'), name); assert.ok(!c.has('try')); assert.ok(!c.has('disabled'), 'the mod itself stays on');
    }
  },
  async '1.6.0: two early starts without a connection turn it off; a good one resets the crashes'(k) {
    const c = k(await ready()); kit(c); c.plug(); fs.writeFileSync(`${c.D}/early-crashes`, '1\n');
    early(c); c.bootKeep('bad'); await until(() => c.has('try'), 'one is allowed'); assert.ok(!c.has('early-bad')); assert.ok(c.has('early-crashes'));
    c.kill(); fs.writeFileSync(`${c.D}/boot.log`, ''); early(c); c.bootKeep('bad'); await until(() => c.has('no-early') && /early start off/.test(c.log()), 'second'); assert.match(c.log(), /early start off: no connection/); assert.ok(!c.has('try'));
    // One that connects by itself in between starts the count again.
    const e = k(await ready()); kit(e); e.plug(); fs.writeFileSync(`${e.D}/early-bads`, '1\n'); early(e); e.bootKeep('view'); await until(() => e.has('try') && !e.has('early-bads'), 'count cleared');
    const d = k(await ready()); kit(d); d.plug(); fs.writeFileSync(`${d.D}/early-crashes`, '1\n'); early(d); d.bootKeep(); await until(() => d.has('try'), 'good'); assert.ok(!d.has('early-crashes'));
  },
  async '1.6.0: a good slow start clears the slow mark, not after the third failure'(k) {
    for (const [count, stays] of [['1', false], ['2', false], ['3', true]]) {
      const c = k(await ready()); c.plug(); fs.writeFileSync(`${c.D}/slow-start`, ''); fs.writeFileSync(`${c.D}/slow-count`, `${count}\n`);
      c.boot(); await until(() => c.log().includes('running'), 'running'); await pause(500); assert.match(c.log(), /slow 1, early 0/); assert.equal(c.has('slow-start'), stays, count);
    }
  },
  async 'install copies only the mod; uninstall restores the exact file'(k) {
    const c = k(car()); let x = await c.install(); assert.equal(x.out, 'installed');
    assert.equal(c.hook(), fs.readFileSync(path.join(payload, 'stage_gap2.hooked.sh'), 'utf8')); assert.equal(c.wd(), '0');
    assert.equal(c.hook2(), fs.readFileSync(path.join(payload, 'stage_2.hooked.sh'), 'utf8')); assert.equal(fs.statSync(path.join(c.r, 'jci/scripts/stage_2.sh')).mode & 0o777, 0o755);
    assert.equal(fs.statSync(path.join(c.r, 'jci/scripts/stage_gap2.sh')).mode & 0o777, 0o755);
    assert.equal(fs.statSync(c.D).mode & 0o077, 0, 'the password folder is private');
    for (const f of ['WAA-CHANNEL-11', 'WAA-SSH.pub', 'WAA-HOTSPOT.cred', 'movie.mp4', 'README.txt']) assert.ok(!c.has(`payload/${f}`), f);
    for (const f of ['settings.txt', 'WAA-STEP3.cred', '8821au.ko', 'boot.sh']) assert.ok(c.has(`payload/${f}`), f);
    fs.writeFileSync(`${c.D}/boot.log`, 'old\n'); fs.writeFileSync(`${c.D}/disabled`, ''); fs.writeFileSync(path.join(c.stick, 'settings.txt'), 'touch = parked\n');
    assert.equal((await c.install()).out, 'installed'); assert.equal(c.log(), 'old\n'); assert.ok(!c.has('disabled'), 'INSTALL turns it on again');
    assert.equal(fs.readFileSync(`${c.D}/payload/settings.txt`, 'utf8'), 'touch = parked\n');
    x = await c.res('logs', c.stick); assert.equal(x.out, 'WAA-LOGS-1'); assert.ok(fs.existsSync(path.join(c.stick, 'WAA-LOGS-1/boot.log')));
    assert.ok(!fs.existsSync(path.join(c.stick, 'WAA-LOGS-1/payload')), 'no password in the logs');
    assert.equal((await c.res('uninstall')).out, 'uninstalled'); assert.equal(c.hook(), STOCK); assert.equal(c.hook2(), STOCK); assert.ok(!fs.existsSync(c.D)); assert.equal(c.wd(), '0');
    assert.deepEqual(fs.readdirSync(path.join(c.r, 'jci/scripts')), ['stage_2.sh', 'stage_gap2.sh']); assert.equal((await c.res('uninstall')).out, 'uninstalled');
  },
  async 'wrong firmware, unknown boot script or a damaged file: nothing changes'(k) {
    for (const o of [{ patch: 'B' }, { ver: 'NA_74.00.230' }, { hook: '#!/bin/sh\necho other mod\n' }, { hook2: '#!/bin/sh\necho other mod\n' }, {}]) {
      const c = k(car(o)), h = c.hook(), h2 = c.hook2(); if (!Object.keys(o).length) fs.appendFileSync(path.join(c.stick, '8821au.ko'), 'x');
      const x = await c.install(); assert.notEqual(x.out, 'installed'); assert.equal(c.hook(), h); assert.ok(!fs.existsSync(c.D)); assert.ok(!fs.existsSync(`${c.D}.new`));
      assert.equal(c.hook2(), h2); if (o.hook || o.hook2) { assert.notEqual((await c.res('uninstall')).out, 'uninstalled'); assert.equal(c.hook(), h); }
    }
  },
  async 'the running mod writes to its log during INSTALL and UNINSTALL'(k) {
    const c = k(car()), whole = () => { assert.ok(c.has('payload/boot.sh')); for (const x of ['.new', '.old']) assert.ok(!fs.existsSync(c.D + x), x); assert.ok(!c.has('waa.new')); };
    assert.equal((await c.install()).out, 'installed');
    // Like boot.sh: it only appends, it never makes the folder.
    c.sh(['-c', `while :; do echo '420 stop: replaced' >> ${c.D}/boot.log; done`]);
    for (let i = 0; i < 4; i++) {
      fs.mkdirSync(`${c.D}/runs/1`, { recursive: true }); for (let j = 0; j < 300; j++) fs.writeFileSync(`${c.D}/runs/1/${j}`, 'x');
      assert.equal((await c.install()).out, 'installed'); whole(); assert.ok(c.has('runs/1/299'), 'logs kept');
      fs.truncateSync(`${c.D}/boot.log`);
    }
    assert.equal((await c.res('uninstall')).out, 'uninstalled'); assert.ok(!fs.existsSync(c.D)); assert.equal(c.hook(), STOCK);
    // The state the old installer could leave behind is repaired.
    c.kill(); assert.equal((await c.install()).out, 'installed'); fs.renameSync(c.D, `${c.D}.x`); fs.mkdirSync(c.D); fs.writeFileSync(`${c.D}/boot.log`, 'x\n'); fs.renameSync(`${c.D}.x`, `${c.D}/waa.new`);
    assert.equal((await c.install()).out, 'installed'); whole();
  },
  async 'power cut before the rename leaves a stock boot'(k) {
    const c = k(car()); assert.equal((await c.install({ WAA_FAULT: 'before-rename' })).code, 9); assert.equal(c.hook(), STOCK); assert.equal(c.wd(), '0');
    assert.equal((await c.install()).out, 'installed'); assert.deepEqual(fs.readdirSync(path.join(c.r, 'jci/scripts')), ['stage_2.sh', 'stage_gap2.sh']);
  },
  async 'waits for the dongle, runs, and runs again after it was unplugged'(k) {
    const c = k(await ready()); c.boot(); await until(() => c.log().includes('waiting'), 'waiting'); assert.equal(c.starts(), 0);
    c.plug(); await until(() => c.log().includes('running'), 'running'); assert.ok(!c.has('attempt'), 'a good start clears the mark');
    c.unplug(); await until(() => /ended: complete dongle-out restored/.test(c.log()), 'ended'); assert.ok(c.has('runs/1/report.txt'));
    await until(() => !fs.existsSync(path.join(c.r, 'tmp/waa-usb')), 'RAM copy gone');
    c.plug(); await until(() => c.starts() === 2, 'second start'); assert.equal(fs.readFileSync(path.join(c.r, 'started'), 'utf8'), '11\n11\n');
  },
  async 'a failed start is tried once per drive and is not a crash'(k) {
    const c = k(await ready()); c.plug(); await c.boot('fail'); assert.match(c.log(), /stop: failed\n$/); assert.equal(c.starts(), 1); assert.ok(!c.has('attempt')); assert.ok(!c.has('crashes')); assert.ok(c.has('slow-start'), 'the next start waits longer');
    await c.boot('fail'); assert.match(c.log(), /start 1, slow 0, early 0[\s\S]*start 1, slow 1, early 0/);
  },
  async 'two crashes in a row turn it off'(k) {
    const c = k(await ready()); c.plug(); c.boot('crash', 5000); await until(() => c.has('attempt') && /^5000/.test(fs.readFileSync(`${c.D}/attempt`)), 'refresh');
    c.boot('crash', 5170); await until(() => c.starts() === 2 && c.has('attempt') && /^5170/.test(fs.readFileSync(`${c.D}/attempt`)), 'second start'); assert.match(c.log(), /crashes 1/);
    await c.boot('crash', 5340); assert.match(c.log(), /crashes 2[\s\S]*stop: turned off\n$/); assert.equal(c.starts(), 2);
    await c.boot('', 9999); assert.match(c.log(), /stop: disabled\n$/); assert.equal(c.starts(), 2);
  },
  async 'short trips are not crashes; a good start clears the count'(k) {
    const c = k(await ready()); c.plug();
    for (let i = 1; i <= 5; i++) { fs.writeFileSync(`${c.D}/attempt`, i === 3 ? '0\n' : '1000\n'); c.boot('crash', i === 4 ? 200 : 5000 + i); await until(() => c.starts() === i, `start ${i}`); assert.ok(c.log().includes(`crashes 0, early ends ${i}`), c.log()); }
    fs.writeFileSync(`${c.D}/attempt`, '1000\n'); fs.writeFileSync(`${c.D}/early`, '1\n'); c.boot('', 9000);
    await until(() => c.log().includes('running'), 'running'); assert.ok(!c.has('early'));
    fs.writeFileSync(`${c.D}/attempt`, '1000\n'); fs.writeFileSync(`${c.D}/early`, '5\n'); await c.boot('', 9000); assert.ok(c.has('disabled'));
  },
  async 'other USB device, changed file, other firmware or a stick run: no start'(k) {
    let c = k(await ready()); c.plug('0951:1666'); c.boot(); await pause(3000); assert.equal(c.starts(), 0);
    for (const [f, re] of [[c => fs.appendFileSync(`${c.D}/payload/8821au.ko`, 'x'), /stop: payload/], [c => c.w('jci/version.ini', 'JCI_SW_VER="NA_75.00.001"\nJCI_SW_VER_PATCH="A"\n'), /stop: firmware/]]) {
      c = k(await ready()); c.plug(); f(c); await c.boot(); assert.equal(c.starts(), 0); assert.match(c.log(), re); assert.ok(!c.has('attempt'));
    }
    c = k(await ready()); const p = c.boot(); await until(() => c.log().includes('waiting'), 'waiting'); c.w('tmp/waa-usb/RUN-BASE', '3\n'); c.plug(); await p; assert.match(c.log(), /stop: busy/); assert.ok(fs.existsSync(path.join(c.r, 'tmp/waa-usb/RUN-BASE')));
  },
  async 'uninstall or a new install ends the waiting supervisor'(k) {
    for (const a of [['uninstall'], ['install']]) { const c = k(await ready()), p = c.boot(); await until(() => c.log().includes('waiting'), 'waiting'); await c.res(...a, c.stick); await p; c.plug(); assert.equal(c.starts(), 0); if (a[0] === 'uninstall') assert.ok(!fs.existsSync(c.D)); }
  },
  async 'a left-over session log is kept, newest first'(k) {
    const c = k(await ready()); for (const t of ['one', 'two']) { c.w('tmp/mnt/data_persist/waa-crash/last.txt', t); c.boot(); await until(() => c.has('logs/session-1.txt') && fs.readFileSync(`${c.D}/logs/session-1.txt`, 'utf8') === t, t); } assert.equal(fs.readFileSync(`${c.D}/logs/session-2.txt`, 'utf8'), 'one');
  },
  async 'low storage: no install, no logs, old logs removed, the mod still runs'(k) {
    let c = k(car()); assert.match((await c.install({ WAA_FREE_KB: '60000' })).out, /60 MB/); assert.equal(c.hook(), STOCK); assert.ok(!fs.existsSync(c.D));
    c = k(await ready()); c.env.WAA_FREE_KB = '50000'; fs.mkdirSync(`${c.D}/runs/1`, { recursive: true }); fs.mkdirSync(`${c.D}/logs`); fs.writeFileSync(`${c.D}/boot.log`, 'x\n'); c.plug(); c.boot();
    await until(() => c.starts() === 1 && !c.has('attempt'), 'running'); c.unplug(); await until(() => !fs.existsSync(path.join(c.r, 'tmp/waa-usb')), 'ended');
    for (const f of ['runs', 'logs', 'boot.log']) assert.ok(!c.has(f), f);
  },
  async 'logs = off keeps no session folder; big logs are cut'(k) {
    let c = k(await ready()); fs.writeFileSync(`${c.D}/payload/settings.txt`, 'logs = off\n'); c.plug(); c.boot(); await until(() => c.log().includes('running'), 'running'); c.unplug(); await until(() => c.log().includes('ended'), 'ended'); assert.ok(!c.has('runs'));
    c = k(await ready()); c.plug(); c.boot(); await until(() => c.log().includes('running'), 'running');
    for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(c.r, `tmp/waa-usb/WAA-STEP5C-RUN1/f${i}.txt`), Buffer.alloc(300000, 65));
    c.unplug(); await until(() => c.log().includes('ended'), 'ended'); const s = fs.readdirSync(`${c.D}/runs/1`).map(f => fs.statSync(`${c.D}/runs/1/${f}`).size); assert.ok(Math.max(...s) <= 131072 && s.reduce((a, b) => a + b) <= 2097152, String(s.length));
  },
  async 'rescue SSH: needs a key, works without the mod, repairs itself, survives uninstall'(k) {
    const c = k(car()), KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOM1234synthetickeyfortestsonly9876 test@waa', set = 'ethernet_ssh = on\n', st = path.join(c.stick, 'settings.txt'), pub = path.join(c.stick, 'WAA-SSH.pub');
    assert.equal((await c.install()).out, 'installed'); assert.ok(!c.has('payload/rescue.pub'), 'off: no key on the car');
    const R = () => c.sh([`${c.D}/payload/rescue.sh`]); assert.equal((await R()).code, 0); assert.ok(!fs.existsSync(path.join(c.r, 'tmp/waa-rescue.lock')), 'off: exits');
    fs.writeFileSync(st, set); const before = c.hook();
    for (const bad of [null, 'x', `${KEY}\n${KEY}\n`, 'ssh-dss AAAAB3NzaC1kc3MAAACBAAAAAAAA a\n']) { bad === null ? fs.rmSync(pub) : fs.writeFileSync(pub, bad); assert.match((await c.install()).out, /WAA-SSH\.pub is missing or not valid/); assert.equal(c.hook(), before); assert.ok(c.has('payload/boot.sh'), 'old install kept'); }
    fs.writeFileSync(pub, `${KEY}\r\n`); assert.equal((await c.install()).out, 'installed'); assert.equal(fs.readFileSync(`${c.D}/payload/rescue.pub`, 'utf8'), `${KEY}\n`); assert.ok(!c.has('payload/WAA-SSH.pub'), 'the session script must not see a key');
    const bin = path.join(c.r, 'bin'), fw = path.join(c.r, 'fw'), calls = path.join(c.r, 'calls'), read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
    const stub = (f, s) => { c.w(f, `#!/bin/sh\n${s}\n`); fs.chmodSync(path.join(c.r, f), 0o755); };
    stub('bin/ifconfig', `echo "ifconfig $*" >> ${calls}`); stub('bin/insmod', `echo "insmod $*" >> ${calls}`); stub('bin/ssh-keygen', `echo k > ${c.r}/tmp/waa-eth/hostkey`);
    stub('bin/iptables', `case "$1" in -nL) cat ${fw} 2>/dev/null;; -I) echo dpt:36001 >> ${fw};; -D) rm -f ${fw};; esac`); stub('usr/sbin/sshd', `echo $$ >> ${c.r}/sshd-pids; exec sleep 100`);
    c.env.PATH = `${bin}:${process.env.PATH}`; c.env.PWD = c.r;
    const net = path.join(c.r, 'sys/class/net/eth1/device'), eth = (on, drv = 'asix') => { fs.rmSync(path.dirname(net), { recursive: true, force: true }); if (on) { fs.mkdirSync(net, { recursive: true }); fs.symlinkSync(`../../../bus/usb/drivers/${drv}`, path.join(net, 'driver')); } };
    const pids = () => read(path.join(c.r, 'sshd-pids')).split('\n').filter(Boolean).map(Number), W = path.join(c.r, 'tmp/waa-eth'), live = p => { try { process.kill(p, 0); return true; } catch { return false; } };
    fs.writeFileSync(`${c.D}/payload/boot.sh`, 'exit 1\n'); fs.writeFileSync(`${c.D}/disabled`, '');
    R(); await until(() => /insmod .*asix/.test(read(calls)), 'modules'); assert.equal(pids().length, 0);
    eth(true); await until(() => pids().length === 1 && read(fw), 'sshd up'); assert.equal(read(path.join(W, 'authorized_keys')), `${KEY}\n`); assert.match(read(path.join(W, 'sshd_config')), /ListenAddress 192\.168\.77\.1\n[\s\S]*PasswordAuthentication no/); assert.match(read(calls), /eth1:waa 192\.168\.77\.1/);
    fs.rmSync(fw); await until(() => read(fw), 'firewall rule put back'); assert.equal(read(fw), 'dpt:36001\n', 'one rule only');
    process.kill(pids()[0], 'SIGKILL'); await until(() => pids().length === 2, 'sshd restarted');
    assert.equal((await c.sh([`${c.D}/payload/resident.sh`, 'uninstall'])).out, 'uninstalled'); assert.equal(c.hook(), STOCK); assert.ok(!fs.existsSync(c.D)); await pause(2500); assert.ok(live(pids()[1]), 'still connected after uninstall');
    eth(false); await until(() => !fs.existsSync(W) && !read(fw), 'cleaned up'); assert.ok(!live(pids()[1]));
    await until(() => /insmod .*cdc_ncm/.test(read(calls)), 'cdc_ncm last'); assert.ok(read(calls).indexOf('cdc_ether.ko') < read(calls).indexOf('cdc_ncm.ko')); assert.equal(read(calls).split('cdc_ncm.ko').length, 2, 'loaded once');
    eth(true, 'cdc_ncm'); await until(() => pids().length === 3 && read(fw), 'cdc_ncm adapter'); eth(false); await until(() => !fs.existsSync(W), 'cleaned up again');
    fs.mkdirSync(W); eth(true); await pause(2500); assert.equal(pids().length, 3, "a stick session's SSH is left alone"); assert.deepEqual(fs.readdirSync(W), []);
  },
  async 'the boot hook starts rescue and the mod separately'(k) {
    const c = k(car()), P = '/tmp/mnt/data_persist/waa/payload', h = fs.readFileSync(path.join(payload, 'stage_gap2.hooked.sh'), 'utf8'); assert.ok(h.includes(P));
    for (const [i, boot] of ['echo boot >> $0.ran; exit 1', 'syntax ( error'].entries()) {
      const d = path.join(c.r, `p${i}`); fs.mkdirSync(d); fs.writeFileSync(`${d}/boot.sh`, boot); fs.writeFileSync(`${d}/rescue.sh`, 'sleep 1; echo r > $0.ran; exec sleep 3');
      fs.writeFileSync(`${d}/hook.sh`, h.replace(P, d)); await c.sh([`${d}/hook.sh`]); await until(() => fs.existsSync(`${d}/rescue.sh.ran`), 'rescue'); assert.equal(fs.existsSync(`${d}/boot.sh.ran`), i === 0);
    }
  },
  async '1.6.2: a restart soon after the phone connected is no crash; without a phone it still counts'(k) {
    const real = { WAA_GOOD_SECS: '60', WAA_CONN_SECS: '10' }, up = (c, t) => c.w('proc/uptime', `${t}.0 1.0\n`), at = (c, t) => () => c.has('attempt') && fs.readFileSync(`${c.D}/attempt`, 'utf8').startsWith(t);
    let c = k(await ready()); kit(c); c.plug(); c.boot('conn', 5000, real); await until(at(c, '5000'), 'refresh'); await pause(1500);
    up(c, 138); await pause(2500); assert.ok(c.has('attempt'), 'eight seconds are not enough'); up(c, 141); await until(() => c.has('try'), 'good and armed'); assert.ok(!c.has('attempt'));
    up(c, 130); c.boot('conn', 5131, real); await until(() => c.starts() === 2, 'second start'); assert.doesNotMatch(c.log(), /unfinished|slow 1/); assert.ok(!c.has('crashes'));
    c = k(await ready()); kit(c); c.plug(); c.boot('', 5000, real); await until(at(c, '5000'), 'refresh'); await pause(1500); up(c, 180); await pause(2500); assert.ok(c.has('attempt')); assert.ok(!c.has('try'));
    up(c, 130); c.boot('', 5131, real); await until(() => c.starts() === 2, 'second start'); assert.match(c.log(), /unfinished start: gap 1, crashes 1/); assert.match(c.log(), /slow 1/);
  },
  async 'the boot hook returns at once'(k) {
    const c = k(car()), t = Date.now(); assert.equal((await c.sh([path.join(payload, 'stage_gap2.hooked.sh')])).code, 0); assert.ok(Date.now() - t < 2500);
  }
};
let bad = 0;
await Promise.all(Object.entries(T).map(async ([name, f]) => {
  const cars = []; try { await f(c => { cars.push(c); return c; }); console.log(`ok - ${name}`); } catch (e) { bad++; console.log(`FAIL - ${name}: ${String(e.stack).slice(0, 700)}\n${cars.at(-1)?.log()}`); }
  for (const c of cars) c.kill();
}));
await pause(300); fs.rmSync(base, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
