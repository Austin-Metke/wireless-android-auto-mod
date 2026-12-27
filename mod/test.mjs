#!/usr/bin/env node
// Step 5c tests: the ARM wireless shim on the CMU's own ld-linux/glibc under
// qemu, and the deployment shell under the CMU's BusyBox with car commands
// doubled.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { build, exportNames, LIB_SHA256, RESIDENT } from './build.mjs';
import { payload, monitorText } from './decoder-fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const [rootfsArg, launcherArg] = process.argv.slice(2);
const armOnly = process.argv.includes('--arm-only');
const usbwifiOnly = process.argv.includes('--usbwifi-only');
if (!rootfsArg || !launcherArg) throw new Error('Usage: node test.mjs ROOTFS LAUNCHER_USB');
const rootfs = path.resolve(rootfsArg);
const launcher = path.resolve(launcherArg);
const qemu = '/usr/bin/qemu-arm-static';
const bb = path.join(rootfs, 'bin/busybox');
// qemu refuses a CMU binary without its execute bit (ENOEXEC). An extraction
// that dropped file modes then fails every openssl digest, which looks like a
// payload-integrity bug in stick.sh.
for (const rel of ['bin/busybox', 'usr/bin/openssl']) {
  try { fs.accessSync(path.join(rootfs, rel), fs.constants.X_OK); }
  catch { throw new Error(`${rel} in ${rootfs} is missing or not executable: extract the rootfs with its file modes`); }
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-step5c-tests-'));
// A failed case can leave a session behind that waits for its phone for ever and
// slows down everything after it: stop whatever still runs in this work folder.
process.on('exit', () => {
  for (let round = 0, left = 1; left && round < 5; round++) {
    left = 0;
    for (const p of fs.readdirSync('/proc')) {
      if (!/^[0-9]+$/.test(p) || +p === process.pid) continue;
      try { if (fs.readFileSync(`/proc/${p}/environ`, 'latin1').includes(`WAA_ROOT=${work}/`)) { process.kill(+p, 'SIGKILL'); left++; } } catch {}
    }
  }
});
const bin = path.join(work, 'bin');
fs.mkdirSync(bin);
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const wrapper = (name, binary, args = []) => fs.writeFileSync(path.join(bin, name),
  '#!/bin/sh\nexec ' + [qemu, '-L', rootfs, binary, ...args].map(quote).join(' ') + ' "$@"\n',
  { mode: 0o755 });
for (const name of execFileSync(qemu, ['-L', rootfs, bb, '--list'], { encoding: 'utf8' }).trim().split('\n'))
  wrapper(name, bb, [name]);
wrapper('openssl', path.join(rootfs, 'usr/bin/openssl'));
for (const name of ['jci-dialog', 'ps', 'pidof', 'hostapd', 'hostapd_cli', 'udhcpd',
  'ifconfig', 'iptables', 'dbus-monitor', 'dbus-send', 'mount', 'umount',
  'smctl', 'killall', 'iw', 'sync', 'dumpleases', 'sshd', 'ssh-keygen', 'dmesg', 'tc', 'iperf',
  'insmod', 'calibrator']) {
  fs.copyFileSync(path.join(here, 'test-double.mjs'), path.join(bin, name));
  fs.chmodSync(path.join(bin, name), 0o755);
}
const { DBUS_SESSION_BUS_ADDRESS: _ignored, LD_LIBRARY_PATH: _ld, ...hostEnv } = process.env;
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// state.json of a fake car, with the same lock as test-double.mjs.
const setState = (file, o) => {
  const lock = `${file}.lock`, nap = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; ; i++) { try { fs.mkdirSync(lock); break; } catch { if (i > 1000) fs.rmSync(lock, { recursive: true, force: true }); Atomics.wait(nap, 0, 0, 5); } }
  try { fs.writeFileSync(`${file}.new`, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...o })); fs.renameSync(`${file}.new`, file); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
};
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const undefinedNames = file => execFileSync('readelf', ['--dyn-syms', '-W', file], { encoding: 'utf8' })
  .split('\n').map(line => line.trim().split(/\s+/))
  .filter(f => /^[0-9]+:$/.test(f[0]) && f[6] === 'UND' && f[7]).map(f => f[7].replace(/@.*/, ''));
let checks = 0;
const ok = name => console.log(`ok ${++checks} - ${name}`);
const ARM = ['--target=armv7a-linux-gnueabi', '-march=armv7-a', '-marm', '-mfloat-abi=soft',
  '-Os', '-ffreestanding', '-fno-builtin', '-fno-stack-protector', '-fno-unwind-tables',
  '-fno-asynchronous-unwind-tables', '-nostdlib', '-fuse-ld=lld'];

try {
  if (!usbwifiOnly) {
  execFileSync(process.execPath, [path.join(here, 'test-video-replay.mjs')], { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(here, 'test-picture.mjs'), rootfs], { stdio: 'inherit' });
  ok('production projection replay guards and stock-handler arguments');
  execFileSync(process.execPath, [path.join(here, 'test-tx-trace.mjs'), rootfs], { stdio: 'inherit' });
  ok('bounded TX trace parsing, privacy and debug restoration');
  execFileSync(process.execPath, [path.join(here, 'test-tx-trigger.mjs'), rootfs], { stdio: 'inherit' });
  ok('TX trace starts before DHCP/TCP and records untriggered cleanup');
  execFileSync(process.execPath, [path.join(here, 'test-join-watch.mjs')], { stdio: 'inherit' });
  ok('join-watch nl80211 parser on synthetic MLME datagrams');
  execFileSync(process.execPath, [path.join(here, 'test-wl-cca.mjs')], { stdio: 'inherit' });
  ok('wl-cca testmode request and reply parser on synthetic datagrams');
  execFileSync(process.execPath, [path.join(here, 'test-wl-sg.mjs')], { stdio: 'inherit' });
  ok('wl-sg ACX_SG_CFG request and reply parser on synthetic datagrams');
  execFileSync(process.execPath, [path.join(here, 'test-responder.mjs')], { stdio: 'inherit' });
  ok('real responder reports phone frame ids and numeric fields only');
  }
  execFileSync(qemu, ['-L', rootfs, bb, 'sh', '-n', path.join(here, 'stick.sh')]);
  const pack = build(launcher, rootfs, path.join(work, 'package'));
  const repeat = build(launcher, rootfs, path.join(work, 'repeat'));
  assert.equal(pack.sha256, repeat.sha256);
  assert.equal(digest(pack.zip), pack.sha256);
  assert.throws(() => build(launcher, rootfs, path.join(work, 'repeat')), /EEXIST/);
  const badLauncher = path.join(work, 'bad-launcher');
  fs.cpSync(path.join(work, 'package/usb'), badLauncher, { recursive: true });
  fs.appendFileSync(path.join(badLauncher, 'TOUCHTUNE.ID'), 'bad');
  assert.throws(() => build(badLauncher, rootfs, path.join(work, 'bad-out')), /integrity check failed/);
  // The smctl double's canned constructor lines must track the shipped
  // shim version, or every shell case misreports it (caught late twice).
  const shippedVersion = /^WAA_STEP5C_VERSION=([0-9]+\.[0-9]+\.[0-9]+)$/m
    .exec(fs.readFileSync(path.join(work, 'package/usb/install-patches.sh'), 'utf8'))?.[1];
  assert.ok(shippedVersion, 'package has a version');
  assert.ok(fs.readFileSync(path.join(here, 'test-double.mjs'), 'utf8')
    .includes(`const status = ['shim=${shippedVersion}']`), 'double tracks the shipped shim version');
  ok('CMU shell syntax; reproducible package and shim; pinned launcher');

  // The early-start parts e to h leave these to the other parts.
  if (!/^[e-m]$/.test(process.env.WAA_TEST_PART || '')) {
  execFileSync(process.execPath, [path.join(here, 'test-resident.mjs'), rootfs, path.join(work, 'package/usb')], { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(here, 'test-early.mjs'), rootfs, path.join(work, 'package/usb')], { stdio: 'inherit' });
  ok('installer, boot supervisor, early start and uninstaller on a fake car tree');
  execFileSync(process.execPath, [path.join(here, 'test-fast-start.mjs'), rootfs], { stdio: 'inherit' });
  ok('faster start: services settled first, 120 s otherwise');
  execFileSync(process.execPath, [path.join(here, 'test-voice-tail.mjs'), rootfs], { stdio: 'inherit' });
  ok('voice replies: only the two audio constants change');
  }

  if (!usbwifiOnly) {
  // ---- The shipped shim binary on the CMU's loader ----
  const shim = path.join(work, 'package/usb/aawl-shim.so');
  const names = exportNames(rootfs);
  const stockLib = path.join(rootfs, 'usr/lib/libaap_interface.so');
  const jciImports = new Set(undefinedNames(path.join(rootfs, 'jci/aapa/blmjciaapa.so')));
  const fromStock = names.filter(name => jciImports.has(name));
  assert.equal(fromStock.filter(name => name.startsWith('aap_')).length, 14);
  for (const name of jciImports) if (name.startsWith('aap_')) assert.ok(names.includes(name), name);
  ok('shim exports every stock function jciAAPA imports (14 aap_*), all 236 stock functions');

  const arm = path.join(work, 'arm');
  fs.mkdirSync(arm);
  fs.writeFileSync(path.join(arm, 'names.h'), `#define WAA_TEST_COUNT ${names.length}\n` +
    `static const char *const waa_test_names[] = {\n${names.map(n => `  "${n}",`).join('\n')}\n};\n`);
  const keySource = names.map((name, i) => {
    const key = `${(i + 1) * 2654435761 % 2 ** 32}u`;
    // create and the stream-focus grant are C wrappers with exactly four
    // register arguments; every other export is a six-argument trampoline.
    if (name === 'aap_start_session')
      return `unsigned ${name}(unsigned a, unsigned b) { return ${key} ^ a ^ (b << 1); }\n`;
    return name === 'aap_create_session' || name === 'aap_send_stream_focus_state'
      ? `unsigned ${name}(unsigned a, unsigned b, unsigned c, unsigned d) { return ${key} ^ a ^ (b << 1) ^ (c << 2) ^ (d << 3); }\n`
      : `unsigned ${name}(unsigned a, unsigned b, unsigned c, unsigned d, unsigned e, unsigned f) ` +
        `{ return ${key} ^ a ^ (b << 1) ^ (c << 2) ^ (d << 3) ^ (e << 4) ^ (f << 5); }\n`;
  }).join('');
  const recordHeader = `
unsigned waa_t_create_wifi = 0;
unsigned waa_t_create_attr = 0;
unsigned waa_t_create_cbs = 0;
unsigned waa_t_handle_value = 0x12340001;
unsigned waa_t_update_calls = 0;
unsigned waa_t_update_hptr = 0;
unsigned waa_t_update_hderef = 0;
unsigned waa_t_update_type = 0;
char waa_t_update_ip[128];
unsigned waa_t_update_port = 0;
char waa_t_update_ssid[128];
char waa_t_update_bssid[128];
char waa_t_update_psk[256];
unsigned waa_t_update_sec = 0;
unsigned waa_t_update_nchan = 0;
unsigned waa_t_update_ch0 = 0;
unsigned waa_t_update_rcvbuf = 0;
unsigned waa_t_update_rc = 0;
unsigned waa_t_cert_calls = 0;
unsigned waa_t_stop_calls = 0;
unsigned waa_t_stop_hderef = 0;
unsigned waa_t_cert_hptr = 0;
unsigned waa_t_cert_hderef = 0;
unsigned waa_t_cert_time = 0;
unsigned waa_t_start_calls = 0;
unsigned waa_t_start_hptr = 0;
unsigned waa_t_start_hderef = 0;
unsigned waa_t_start_type = 0;
char waa_t_start_name[64];
char waa_t_start_serial[64];
unsigned waa_t_start_tmpl[12];
unsigned waa_t_start_b10 = 0;
unsigned waa_t_start_b11 = 0;
unsigned waa_t_start_rc = 0;
unsigned waa_t_sfs_calls = 0;
unsigned waa_t_sfs_args[4];
unsigned waa_t_sfs_rc = 0;
static unsigned r32(char *p, unsigned off) {
  return (unsigned)(unsigned char)p[off] | ((unsigned)(unsigned char)p[off + 1] << 8) |
    ((unsigned)(unsigned char)p[off + 2] << 16) | ((unsigned)(unsigned char)p[off + 3] << 24);
}
static void copy(char *d, char *s, unsigned n) {
  unsigned i;
  for (i = 0; i + 1 < n && s[i]; i++) d[i] = s[i];
  d[i] = 0;
}
unsigned waa_t_update(unsigned h, unsigned ui) {
  char *p = (char *)ui;
  /* The stock client dereferences the handle slot and returns 256 for
   * NULL, so the fake does the same: passing the value crashes here. */
  waa_t_update_hptr = h;
  waa_t_update_hderef = *(unsigned *)h;
  waa_t_update_type = r32(p, 0);
  copy(waa_t_update_ip, p + 4, 128);
  waa_t_update_port = r32(p, 4 + 0x80);
  copy(waa_t_update_bssid, p + 4 + 0x84, 128);
  copy(waa_t_update_ssid, p + 4 + 0x104, 128);
  copy(waa_t_update_psk, p + 4 + 0x184, 256);
  waa_t_update_sec = r32(p, 4 + 0x284);
  waa_t_update_nchan = r32(p, 4 + 0x288);
  waa_t_update_ch0 = r32(p, 4 + 0x28c);
  waa_t_update_rcvbuf = r32(p, 4 + 0x2b4);
  /* Counted last: the test host reads the values as soon as it sees the count. */
  __sync_synchronize();
  waa_t_update_calls++;
  return waa_t_update_rc;
}
unsigned waa_t_start(unsigned h, unsigned si) {
  char *p = (char *)si;
  unsigned k;
  static const unsigned off[12] = {0xd8, 0xdc, 0xe0, 0xe4, 0xec, 0xf0, 0xf4, 0xf8, 0x114, 0x118, 0x11c, 0x120};
  waa_t_start_hptr = h;
  waa_t_start_hderef = *(unsigned *)h;
  waa_t_start_type = r32(p, 0x14);
  copy(waa_t_start_name, p + 0x14 + 4, 64);
  copy(waa_t_start_serial, p + 0x14 + 0x44, 64);
  waa_t_start_b10 = (unsigned)(unsigned char)p[0x10];
  waa_t_start_b11 = (unsigned)(unsigned char)p[0x11];
  for (k = 0; k < 12; k++) waa_t_start_tmpl[k] = r32(p, off[k]);
  /* Counted last: the test host reads the values as soon as it sees the count. */
  __sync_synchronize();
  waa_t_start_calls++;
  return waa_t_start_rc;
}
`;
  const recordSource = recordHeader + names.map(name => {
    if (name === 'aap_create_session')
      return `unsigned aap_create_session(unsigned a, unsigned b, unsigned c, unsigned d) { ` +
        `waa_t_create_attr = a; waa_t_create_wifi = b; waa_t_create_cbs = c; *(unsigned *)d = waa_t_handle_value; return 0; }\n`;
    if (name === 'aap_update_info')
      return `unsigned aap_update_info(unsigned h, unsigned ui) { return waa_t_update(h, ui); }\n`;
    if (name === 'aap_start_session')
      return `unsigned aap_start_session(unsigned h, unsigned si) { return waa_t_start(h, si); }\n`;
    if (name === 'aap_send_stream_focus_state')
      return `unsigned aap_send_stream_focus_state(unsigned h, unsigned t, unsigned s, unsigned u) { ` +
        `waa_t_sfs_calls++; waa_t_sfs_args[0] = h; waa_t_sfs_args[1] = t; waa_t_sfs_args[2] = s; ` +
        `waa_t_sfs_args[3] = u; return waa_t_sfs_rc; }\n`;
    if (name === 'aap_stop_session')
      return `unsigned aap_stop_session(unsigned h) { waa_t_stop_calls++; ` +
        `waa_t_stop_hderef = *(unsigned *)h; waa_t_start_rc = 0; return 0; }\n`;
    if (name === 'aap_set_cert_verification_time')
      return `unsigned aap_set_cert_verification_time(unsigned h, unsigned t) { ` +
        `waa_t_cert_calls++; waa_t_cert_hptr = h; waa_t_cert_hderef = *(unsigned *)h; ` +
        `waa_t_cert_time = t; return 0; }\n`;
    const key = `${(names.indexOf(name) + 1) * 2654435761 % 2 ** 32}u`;
    return `unsigned ${name}(unsigned a, unsigned b, unsigned c, unsigned d, unsigned e, unsigned f) ` +
      `{ return ${key} ^ a ^ (b << 1) ^ (c << 2) ^ (d << 3) ^ (e << 4) ^ (f << 5); }\n`;
  }).join('');
  for (const [file, source] of [['fake.so', keySource], ['fake-partial.so', keySource.replace(
    /unsigned aap_start_session\([^)]*\)[^}]*\}\n/, '')],
    ['fake-record.so', recordSource]]) {
    fs.writeFileSync(path.join(arm, `${file}.c`), source);
    execFileSync('clang', [...ARM, '-fPIC', '-shared', '-o', path.join(arm, file), path.join(arm, `${file}.c`)]);
  }
  const overlay = path.join(work, 'overlay');
  fs.mkdirSync(path.join(overlay, 'shim'), { recursive: true });
  fs.symlinkSync(path.join(rootfs, 'lib'), path.join(overlay, 'lib'));
  fs.symlinkSync(path.join(rootfs, 'usr'), path.join(overlay, 'usr'));
  fs.copyFileSync(shim, path.join(overlay, 'shim/libaap_interface.so'));
  execFileSync('clang', [...ARM, '-no-pie', '-Wl,--dynamic-linker=/lib/ld-linux.so.3', '-Wl,-e,_start',
    '-Wl,--allow-shlib-undefined', '-I', arm, '-o', path.join(overlay, 'host'), path.join(here, 'test-host.c'),
    '-L', path.join(overlay, 'shim'), '-laap_interface',
    // libm is in scope on the car: sm_svclauncher links it globally and the
    // stock library needs its powf, which the shim's eager dlopen resolves.
    path.join(rootfs, 'lib/libm.so.6'),
    path.join(rootfs, 'lib/libdl.so.2'), path.join(rootfs, 'lib/libc.so.6')]);
  const aawl = path.join(overlay, 'tmp/waa-aawl');
  const runHost = (mode, real, conf = null, timeout = 30000, observe = false, files = {}, wrap = []) => {
    fs.rmSync(path.join(overlay, 'tmp'), { recursive: true, force: true });
    fs.mkdirSync(aawl, { recursive: true });
    fs.writeFileSync(path.join(aawl, 'status'), '');
    fs.writeFileSync(path.join(aawl, 'audio-events'), '');
    fs.mkdirSync(path.join(overlay, 'proc'), { recursive: true });
    fs.writeFileSync(path.join(overlay, 'proc/uptime'), '123.45 0.00\n');
    if (real) fs.copyFileSync(real, path.join(aawl, 'libaap_interface.real.so'));
    if (conf) fs.writeFileSync(path.join(aawl, 'wireless.conf'), conf);
    if (observe) fs.writeFileSync(path.join(aawl, 'observe'), 'observe\n');
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(aawl, name), body);
    const [cmd, ...pre] = [...wrap, qemu];
    const run = spawnSync(cmd, [...pre, '-L', overlay, path.join(overlay, 'host'), mode], {
      env: { PATH: '/usr/bin:/bin', LD_LIBRARY_PATH: '/shim' }, encoding: 'utf8', timeout,
    });
    return { ...run, status: run.status, log: fs.readFileSync(path.join(aawl, 'status'), 'utf8') };
  };
  const createIndex = names.indexOf('aap_create_session');
  const createWant = ((((createIndex + 1) * 2654435761) % 2 ** 32) ^ 0x11 ^ (0 << 1) ^
    (0x333333 << 2) ^ (0x4444 << 3)) | 0;
  // The sweep calls the stream-focus wrapper with (index, 0x2222, 0x333333,
  // 0x4444): type and state are out of range ("x") and the fake's key is
  // logged only when it is a small integer.
  const sfsIndex = names.indexOf('aap_send_stream_focus_state');
  const sfsRc = ((((sfsIndex + 1) * 2654435761) % 2 ** 32) ^ sfsIndex ^ (0x2222 << 1) ^
    (0x333333 << 2) ^ (0x4444 << 3)) | 0;
  const sfsSweep = `sfs=x:x:${sfsRc >= -99 && sfsRc <= 999 ? sfsRc : 'other'}`;
  const startIndex = names.indexOf('aap_start_session');
  const startRc = ((((startIndex + 1) * 2654435761) % 2 ** 32) ^ startIndex ^ (0x2222 << 1)) | 0;
  const startSweep = `jstart=${startRc >= -99 && startRc <= 999 ? startRc : 'other'}`;

  let run = runHost('fake', path.join(arm, 'fake.so'));
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout, `fake checked=${names.length} failures=0\n`);
  assert.equal(run.log, `shim=1.6.6\nload=ok\nwireless=disabled\ncreate_session=${createWant}\nattr_path=stock\n${sfsSweep}\nsetattr=before-create\ncert_time=before-start\n${startSweep}\n`);
  ok('ARM shim: all 236 exports forward; create forces wifiInfo NULL and gates on wireless.conf; cert-time and stream-focus sweep noted');

  run = runHost('missing', null);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout, 'missing returns=-1\n');
  assert.equal(run.log, 'shim=1.6.6\nload=dlopen-failed\nwireless=disabled\ncreate_session=-1\nattr_path=stock\njstart=-1\n');
  ok('ARM shim: no stock copy means -1 from every call, never a crash');

  run = runHost('load', path.join(arm, 'fake-partial.so'));
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.log, 'shim=1.6.6\nload=missing-1\n');
  ok('ARM shim: a stock copy lacking a symbol is reported as missing-1');

  run = runHost('real', stockLib);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout, 'real length=8\n');
  assert.equal(run.log, 'shim=1.6.6\nload=ok\n');
  ok('ARM shim: the stock 324A library loads behind it and stock code answers through it');

  // ---- Regression: the car-run-1 reset ----
  // sm_svclauncher loads blmjciaapa.so with dlopen(path, RTLD_NOW) after the
  // shim is bind-mounted over libaap_interface.so. The step-5b 1.0.0 shim
  // carried LLD's DT_RELCOUNT entry, under which the CMU's 2.11 loader walks
  // the non-contiguous .rel.plt alone with a combined-range relative count
  // and mistreats every R_ARM_JUMP_SLOT as R_ARM_RELATIVE, so the
  // constructor's first PLT call jumps through an uninitialized GOT entry
  // under non-lazy binding. buildShim passes -z nocombreloc instead of
  // patching the binary, and verifyShim asserts RELCOUNT stays absent.
  // This loads the real plugin exactly that way and requires success.
  fs.symlinkSync(path.join(rootfs, 'jci'), path.join(overlay, 'jci'));
  // Linked like sm_svclauncher so the same libraries are in scope.
  execFileSync('clang', [...ARM, '-no-pie', '-Wl,--dynamic-linker=/lib/ld-linux.so.3', '-Wl,-e,_start',
    '-o', path.join(overlay, 'plugin-host'), path.join(here, 'test-plugin-host.c'),
    path.join(rootfs, 'lib/librt.so.1'), path.join(rootfs, 'lib/libdl.so.2'),
    path.join(rootfs, 'jci/lib/libjcicommon.so'), path.join(rootfs, 'jci/lib/libjcicommon_util.so'),
    path.join(rootfs, 'jci/lib/libjcism_service.so'), path.join(rootfs, 'jci/lib/libjcids.so'),
    path.join(rootfs, 'lib/libpthread.so.0'), path.join(rootfs, 'usr/lib/libstdc++.so.6'),
    path.join(rootfs, 'lib/libm.so.6'), path.join(rootfs, 'lib/libgcc_s.so.1'),
    path.join(rootfs, 'lib/libc.so.6')]);
  fs.rmSync(path.join(overlay, 'tmp'), { recursive: true, force: true });
  fs.mkdirSync(aawl, { recursive: true });
  fs.writeFileSync(path.join(aawl, 'status'), '');
  fs.copyFileSync(stockLib, path.join(aawl, 'libaap_interface.real.so'));
  run = spawnSync(qemu, ['-L', overlay, path.join(overlay, 'plugin-host'), '/jci/aapa/blmjciaapa.so'], {
    env: { PATH: '/usr/bin:/bin', LD_LIBRARY_PATH: '/shim:/jci/lib' }, encoding: 'utf8', timeout: 60000,
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout, 'dlopen-ok\n');
  assert.equal(fs.readFileSync(path.join(aawl, 'status'), 'utf8'), 'shim=1.6.6\nload=ok\n');
  ok('ARM shim: the real jciAAPA plugin loads through it under dlopen(RTLD_NOW) like sm_svclauncher');

  run = runHost('passthrough', path.join(arm, 'fake-record.so'));
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout, 'passthrough wifi=0 swapped=0 updates=0\n');
  assert.match(run.log, /^shim=1\.6\.6\nload=ok\nwireless=disabled\ncreate_session=0\nattr_path=stock\n$/);
  ok('ARM shim: without wireless.conf the callback table passes through unswapped');

  // 1.6.0: started by early.sh before the network exists. The callbacks are in
  // place, nothing is asked of aap_service, and once wireless.conf appears the
  // same session goes on exactly as if it had been there from the start.
  run = runHost('waiting', path.join(arm, 'fake-record.so'), null, 60000, false, { early: '' });
  assert.equal(run.status, 0, run.stdout + run.stderr); assert.equal(run.stdout, 'waiting ok\n');
  assert.match(run.log, /\nwireless=waiting\ncreate_session=0\n/); assert.doesNotMatch(run.log, /wireless=enabled|update_info/);
  ok('ARM shim 1.6.0: early start waits for the network details: every callback is passed on, nothing is asked of aap_service');

  const wirelessConf = 'ssid=AA-test\npsk=synthetic-passphrase\nbssid=02:00:00:00:00:01\nif=lo\nip=127.0.0.1\n';
  // 1.0.60: CONNECTING drop -> stop; 279 -> stop and one retry; CONNECTED drop untouched.
  run = runHost('stopretry', path.join(arm, 'fake-record.so'), wirelessConf, 60000);
  assert.equal(run.status, 0, run.stdout + run.stderr + run.log);
  assert.equal(run.stdout, 'stopretry ok starts=3 stops=2\n');
  {
    const lines = run.log.split('\n');
    const at = l => lines.indexOf(l);
    for (const l of ['drop=769:280', 'stop_session=0', 'start_session=279', 'stop_before_retry=0', 'start_retry=0', 'drop=770:271'])
      assert.ok(at(l) >= 0, `${l} in:\n${run.log}`);
    assert.ok(at('drop=769:280') < at('stop_session=0') && at('stop_session=0') < at('start_session=279') &&
      at('start_session=279') < at('stop_before_retry=0') && at('stop_before_retry=0') < at('start_retry=0'),
      `stop/retry order in:\n${run.log}`);
    assert.equal(lines.filter(l => l.startsWith('stop_')).length, 2, `two stops in:\n${run.log}`);
  }
  ok('ARM shim 1.0.60: CONNECTING drop is stopped, 279 is stopped and retried once, CONNECTED drop left to jciAAPA');
  run = runHost('wireless', path.join(arm, 'fake-record.so'), wirelessConf, 60000);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout, 'wireless ok update=2 start=2 swallowed=2 forwarded=6 hooks=4 cert=2 drops=3 sfs=3 errs=6\n');
  for (const line of ['shim=1.6.6', 'load=ok', 'attr=stock', 'wireless=enabled', 'create_session=0',
    'update_info=0', 'tcp_conn', 'start_session=0', 'session=768', 'session=770', 'session=771',
    'video_proj=no-map',
    'stream_req', 'projection', 'audio_state', 'cert_time=self', 'clock=set',
    'cert_time=after-start', 'sreq=0:4', 'sreq=x:x', 'proj=1', 'astate=3:0',
    'err=271:E_AAP_REQ_SET_STREAM_FOCUS', 'err=32/9:AAP_ERR_MD_STOPPED', 'err=-1:other',
    'err=other:-', 'err=5:-', 'err=6:other', 'sfs=0:7:0', 'sfs=1:0:257', 'sfs=0:8:other'])
    assert.ok(run.log.split('\n').includes(line), `${line} in:\n${run.log}`);
  const occurrences = (log, line) => log.split('\n').filter(l => l === line).length;
  {
    const late = path.join(overlay, 'late.conf'); fs.writeFileSync(late, wirelessConf);
    const k = spawn('sh', ['-c', `sleep 4; cp ${late} ${aawl}/wireless.new && mv ${aawl}/wireless.new ${aawl}/wireless.conf`], { stdio: 'ignore' });
    // qemu -L remembers a missing file as /tmp/..., so that name must lead there too.
    const early = runHost('wireless', path.join(arm, 'fake-record.so'), null, 60000, false, { early: '' },
      ['/usr/bin/bwrap', '--dev-bind', '/', '/', '--tmpfs', '/tmp', '--bind', work, work, '--bind', aawl, '/tmp/waa-aawl']); k.kill();
    assert.equal(early.status, 0, early.stdout + early.stderr + early.log); assert.equal(early.stdout, run.stdout, 'same calls as a normal start');
    const l = early.log.split('\n'); assert.ok(l.indexOf('wireless=waiting') >= 0 && l.indexOf('wireless=waiting') < l.indexOf('wireless=enabled') && l.indexOf('wireless=enabled') < l.indexOf('update_info=0'), early.log);
    ok('ARM shim 1.6.0: details that arrive later give the same session as a normal start');
  }
  assert.equal(occurrences(run.log, 'cert_time=self'), 1, `self-supplied once in:\n${run.log}`);
  // Transition trail in arrival order: 300 forward, 303 swallow, 303
  // swallow, 302 forward, busy 303 forward, then three 300s.
  const trail = run.log.split('\n').filter(l => l.startsWith('trans=')).map(l => l.slice('trans='.length));
  assert.deepEqual(trail, ['768-771', '771-771', '771-770', '770-771', '771-768', '768-768', '768-768']);
  // Disconnect reasons: none for the first 300 (no known state before it),
  // then the +4 word of each later one, out-of-range collapsed.
  const drops = run.log.split('\n').filter(l => l.startsWith('drop='));
  assert.deepEqual(drops, ['drop=771:274', 'drop=768:-1', 'drop=768:other']);
  assert.equal(occurrences(run.log, 'tcp_conn'), 1, `tcp_conn logged once in:\n${run.log}`);
  assert.equal(occurrences(run.log, 'session=768'), 1, `session=768 logged once in:\n${run.log}`);
  assert.equal(occurrences(run.log, 'stream_req'), 1, `stream_req logged once in:\n${run.log}`);
  assert.equal(occurrences(run.log, 'video_proj=no-map'), 1, `projection once in:\n${run.log}`);
  assert.doesNotMatch(run.log, /02:00|AA-test|synthetic|127\.0\.0|phone|12:34/);
  const audioEvents = fs.readFileSync(path.join(aawl, 'audio-events'), 'utf8');
  assert.match(audioEvents, /^2:3 request 10\/0 8\/4$/m);
  assert.match(audioEvents, /^2:3 session 3\/2 0\/0$/m);
  assert.match(audioEvents, /^2:3 session 3\/0 1\/18$/m);
  assert.match(audioEvents, /^2:3 audio 10\/3 9\/0$/m);
  assert.match(audioEvents, /^2:3 grant 10\/0 9\/7$/m);
  assert.match(audioEvents, /^2:3 grant_begin 10\/0 9\/7$/m);
  assert.ok(audioEvents.indexOf('grant_begin 10/0 9/7') < audioEvents.indexOf('grant_rc 10/0 0/0'));
  assert.doesNotMatch(audioEvents, /AA-test|synthetic|02:00|[0-9]{4,}/);
  assert.doesNotMatch(run.log, /[0-9]{4,}/);
  ok('ARM shim: 0x4c swap, type-1 update_info, 0x303 swallow, type-2 start, negotiation tripwires; status stays anonymous');

  // 1.0.59: WAA-FPS-30. With the stick's copies, create hands the stock
  // library the copy's path; without them, jciAAPA's own path.
  run = runHost('fps', path.join(arm, 'fake-record.so'), wirelessConf, 60000, false,
    { 'attributes.xml': '<a/>\n', 'attributes_ucp.xml': '<a/>\n' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout, 'fps ok\n');
  for (const line of ['setattr=before-create', 'attr=fps30-ucp', 'setattr=before-start', 'attr=fps30'])
    assert.ok(run.log.split('\n').includes(line), `${line} in:\n${run.log}`);
  assert.ok(run.log.indexOf('setattr=before-create') < run.log.indexOf('attr=fps30-ucp'), run.log);
  run = runHost('fps-missing', path.join(arm, 'fake-record.so'), wirelessConf, 60000, false,
    { 'attributes_ucp.xml': '<a/>\n' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout, 'fps ok\n');
  assert.ok(run.log.split('\n').includes('attr=stock'), run.log);
  assert.doesNotMatch(run.log, /^attr=fps30/m);
  ok('ARM shim: WAA-FPS-30 copies replace the attribute XML path in create; set_attributes tripwire notes timing');

  run = runHost('observe', path.join(arm, 'fake-record.so'), null, 60000, true);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout, 'observe ok hooks=5 forwarded=3 jstart=3 errs=6\n');
  for (const line of ['wireless=observe', 'create_session=0', 'session=769', 'session=770', 'session=771',
    'observe=no-map', 'jstart=0', 'jstart_info=1:0:0:same', 'jstart_info=1:0:1:216', 'jstart=295',
    'err=264:E_AAP_REQ_SEND_VEHICLE_DATA', 'err_skip=3', 'err=271:AAP_ERR_MD_STOPPED'])
    assert.ok(run.log.split('\n').includes(line), `${line} in:\n${run.log}`);
  assert.equal(run.log.split('\n').filter(l => l === 'err=264:E_AAP_REQ_SEND_VEHICLE_DATA').length, 2,
    `identical errors logged twice in:\n${run.log}`);
  // Nothing driven: no Wi-Fi update, no swallow, no shim start, no
  // projection request or focus answer, no self-supplied cert time.
  assert.doesNotMatch(run.log, /^(update_info|tcp_conn|start_session|video_proj|vfocus|cert_time|clock)=?/m);
  assert.doesNotMatch(run.log, /[0-9]{4,}/);
  ok('ARM shim: observe mode hooks and logs a wired session, drives nothing, logs jciAAPA starts and collapses repeated errors');

  }
  if (armOnly) {
    console.log(`# ${checks} targeted checks passed; artifacts: ${work}`);
    process.exit(0);
  }

  // ---- Deployment shell ----
  async function runCase(mode, { expected = 'complete', code = 0, firmware = '74.00.324',
    restartsAapa = 2, restartsBds = 2, uptime = '300.00 200.00\n', ssh = null, testCase = null, sshdFail = false,
    wired = false, coex = 'file', fwstat = null, channels = [], edca = false, cca = [], runs = [],
    runDir = 'WAA-STEP5C-RUN1', fwMr = false, coexLate = false, staKickOff = false, apOfdm = false,
    aapTimeouts = null, aapPing = false, dscpOff = false, fwBcn = false,
    ethFlag = false, eth = null, ethPreload = false, ethInUse = false, fps = null, usbWifi = null, env = {} } = {}) {
    const dir = path.join(work, `case-${mode}`);
    const root = path.join(dir, 'root');
    // 1.1.0: a USB Wi-Fi case keeps the stick where the car mounts it, so
    // the stick can be "pulled" (unmounted) and put back.
    const usb = usbWifi ? path.join(root, 'tmp/mnt/sda1') : path.join(dir, 'usb');
    fs.mkdirSync(dir);
    fs.mkdirSync(path.dirname(usb), { recursive: true });
    fs.cpSync(path.join(work, 'package/usb'), usb, { recursive: true });
    // Only cases that name settings use the file; the rest use empty files.
    fs.rmSync(path.join(usb, 'settings.txt'), { force: true });
    // The real ARM binary is tested above. Double it here to isolate shell orchestration.
    fs.copyFileSync(path.join(here, 'test-double.mjs'), path.join(usb, 'waa-handshake'));
    fs.chmodSync(path.join(usb, 'waa-handshake'), 0o755);
    fs.copyFileSync(path.join(here, 'test-double.mjs'), path.join(usb, 'join-watch'));
    fs.chmodSync(path.join(usb, 'join-watch'), 0o755);
    fs.copyFileSync(path.join(here, 'test-double.mjs'), path.join(usb, 'wl-cca'));
    fs.chmodSync(path.join(usb, 'wl-cca'), 0o755);
    const runtime = ['install-patches.sh', 'aawl-shim.so', 'pty-watch.awk', 'throughput-watch.awk', 'tx-trace.sh', 'tx-trace.awk', 'join-watch', 'wl-cca',
      'waa-handshake', 'TOUCHTUNE.ID', 'LAUNCHER.NAME', 'jci-autoupdate', 'aac-hook.bin'];
    if (usbWifi) {
      // The real module when the package was built with it; insmod is doubled.
      if (!fs.existsSync(path.join(usb, '8821au.ko'))) fs.writeFileSync(path.join(usb, '8821au.ko'), 'stand-in 8821au\n');
      runtime.push('8821au.ko', ...RESIDENT);
      for (const f of RESIDENT) fs.copyFileSync(path.join(here, f), path.join(usb, f));
      // 1.1.3: settings.txt replaces WAA-USB-WIFI, so that file is left out.
      if (usbWifi.settings) fs.writeFileSync(path.join(usb, 'settings.txt'), usbWifi.settings);
      else fs.writeFileSync(path.join(usb, 'WAA-USB-WIFI'), '');
      if (usbWifi.band24) fs.writeFileSync(path.join(usb, 'WAA-USB-WIFI-24'), '');
      // A ZIP and a .sha256 on the stick must not be staged.
      fs.writeFileSync(path.join(usb, 'old.zip'), 'zip');
      fs.writeFileSync(path.join(usb, 'movie.mp4'), 'big');
      fs.writeFileSync(path.join(usb, 'old.zip.sha256'), 'sum');
    }
    fs.writeFileSync(path.join(usb, 'PAYLOAD.SHA256'),
      runtime.map(rel => `${digest(path.join(usb, rel))}  ${rel}\n`).join(''));
    if (mode === 'payload-tamper') fs.appendFileSync(path.join(usb, 'aawl-shim.so'), 'x');
    // Opt-in SSH key, like the user's own WAA-SSH.pub. The body carries a
    // digit run so the report privacy assert would catch any leakage.
    if (ssh === 'good')
      fs.writeFileSync(path.join(usb, 'WAA-SSH.pub'),
        'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOM1234synthetickeyfortestsonly9876 test@waa\n');
    else if (ssh === 'bad') fs.writeFileSync(path.join(usb, 'WAA-SSH.pub'), 'not-a-key\n');
    for (const rel of ['tmp', 'jci/bds', 'jci/tools', 'jci/sm', 'jci/lib', 'jci/aapa', 'usr/lib', 'usr/bin', 'usr/sbin',
      'sys/class/gpio/DI_TP1056', 'sys/class/gpio/DI_TP1029', 'sys/class/net/wlan0', 'proc', 'dev'])
      fs.mkdirSync(path.join(root, rel), { recursive: true });
    for (const rel of ['usr/lib/libaap_interface.so', 'usr/bin/aap_service', 'jci/aapa/blmjciaapa.so'])
      fs.copyFileSync(path.join(rootfs, rel), path.join(root, rel));
    for (const rel of ['bds/bds', 'lib/libjcibds-interface-common.so',
      'lib/libjcibds-interface-dbus.so', 'lib/libjcibdsdbusservice.so'])
      fs.copyFileSync(path.join(rootfs, 'jci', rel), path.join(root, 'jci', rel));
    const lib = path.join(root, 'usr/lib/libaap_interface.so');
    if (mode === 'nonstock') fs.appendFileSync(lib, 'x');
    if (mode === 'stale-workspace') fs.mkdirSync(path.join(root, 'tmp/waa-aawl'));
    const stockIno = fs.statSync(lib).ino;
    const stockBds = fs.readFileSync(path.join(rootfs, 'jci/bds/BdsConfiguration.xml'));
    fs.writeFileSync(path.join(dir, 'stock-bds.xml'), stockBds);
    fs.writeFileSync(path.join(root, 'jci/bds/BdsConfiguration.xml'), stockBds);
    fs.writeFileSync(path.join(root, 'tmp/BdsConfiguration.xml'), stockBds);
    fs.writeFileSync(path.join(root, 'jci/version.ini'),
      `JCI_SW_VER="NA_${firmware}"\nJCI_SW_VER_PATCH="A"\n`);
    fs.symlinkSync(path.join(bin, 'smctl'), path.join(root, 'jci/sm/smctl'));
    fs.symlinkSync(path.join(bin, 'jci-dialog'), path.join(root, 'jci/tools/jci-dialog'));
    fs.symlinkSync(path.join(bin, 'sshd'), path.join(root, 'usr/sbin/sshd'));
    fs.symlinkSync(path.join(bin, 'iperf'), path.join(root, 'usr/bin/iperf'));
    fs.writeFileSync(path.join(root, 'sys/class/net/wlan0/ifindex'), '3\n');
    // wl12xx's Soft Gemini switch on wlan0's parent device, in the
    // driver's show format. 'stuck' is a FIFO: opening it blocks the way a
    // held wl12xx mutex would.
    const coexFile = path.join(root, 'sys/class/net/wlan0/device/bt_coex_state');
    const coexStock = '1\n\n0 - off\n1 - on\n';
    if (coex !== 'missing') fs.mkdirSync(path.dirname(coexFile), { recursive: true });
    if (['file', 'keep', 'off'].includes(coex)) fs.writeFileSync(coexFile, coexStock);
    if (coex === 'stuck') execFileSync('mkfifo', [coexFile]);
    // 1.0.39: on by default; WAA-COEX-OFF opts into 1.0.38's off run, and
    // the old WAA-COEX-ON file is harmless.
    if (coex === 'keep') fs.writeFileSync(path.join(usb, 'WAA-COEX-ON'), '');
    // 'stuck' asks for the switch too: unreadability only matters then.
    if (coex === 'off' || coex === 'stuck') fs.writeFileSync(path.join(usb, 'WAA-COEX-OFF'), '');
    // 1.0.43: the wl12xx card's SDIO function under host mmc1 (TI vendor
    // id), after a non-TI card on mmc0, and any WAA-CHANNEL-<n> files.
    for (const [dev, vendor] of [['mmc0:0001:1', '0x02d0'], ['mmc1:0001:2', '0x0097']]) {
      fs.mkdirSync(path.join(root, 'sys/bus/sdio/devices', dev), { recursive: true });
      fs.writeFileSync(path.join(root, 'sys/bus/sdio/devices', dev, 'vendor'), `${vendor}\n`);
    }
    for (const n of channels) fs.writeFileSync(path.join(usb, `WAA-CHANNEL-${n}`), '');
    // 1.0.44: WAA-EDCA-FAST, and run folders left by earlier runs.
    if (edca) fs.writeFileSync(path.join(usb, 'WAA-EDCA-FAST'), '');
    // 1.0.52: WAA-FW-MR.
    if (fwMr) fs.writeFileSync(path.join(usb, 'WAA-FW-MR'), '');
    // 1.0.56: WAA-COEX-LATE-OFF.
    if (coexLate) fs.writeFileSync(path.join(usb, 'WAA-COEX-LATE-OFF'), '');
    // 1.0.57: WAA-NO-STA-KICK.
    if (staKickOff) fs.writeFileSync(path.join(usb, 'WAA-NO-STA-KICK'), '');
    // 1.0.58b: WAA-AP-OFDM.
    if (apOfdm) fs.writeFileSync(path.join(usb, 'WAA-AP-OFDM'), '');
    if (aapTimeouts) fs.writeFileSync(path.join(usb, 'WAA-AAP-TIMEOUTS'), '');
    if (aapPing) fs.writeFileSync(path.join(usb, 'WAA-AAP-PING'), '');
    if (fwBcn) fs.writeFileSync(path.join(usb, 'WAA-FW-BCN'), '');
    if (dscpOff) fs.writeFileSync(path.join(usb, 'WAA-DSCP-OFF'), '');
    // 1.0.46: WAA-CCA-<hhhh> files.
    for (const v of cca) fs.writeFileSync(path.join(usb, `WAA-CCA-${v}`), '');
    for (const n of runs) fs.mkdirSync(path.join(usb, `WAA-STEP5C-RUN${n}`));
    // 1.0.58: WAA-ETH-SSH. eth names the adapter's driver ('none': no
    // adapter); the insmod double makes its interface appear. Decoys: fec
    // owns eth0 and the CarPlay gadget usb0 has no driver link, both up.
    // ethPreload is the stock boot state: usbnet and asix loaded, eth1
    // already up from the stock DHCP loop.
    if (ethFlag) fs.writeFileSync(path.join(usb, 'WAA-ETH-SSH'), '');
    // 1.0.59: WAA-FPS-30 with the stock attribute XMLs ('stock'), or with
    // one of them edited ('edited'), so the hash check refuses it.
    if (fps !== null) {
      fs.writeFileSync(path.join(usb, 'WAA-FPS-30'), '');
      fs.mkdirSync(path.join(root, 'etc'), { recursive: true });
      for (const f of ['aap_system_attributes.xml', 'aap_system_attributes_UCP.xml'])
        fs.copyFileSync(path.join(rootfs, 'etc', f), path.join(root, 'etc', f));
      if (fps === 'combined') fs.writeFileSync(path.join(usb, 'WAA-AA-AAC'), '');
      // 1.0.68: WAA-AA-ADTS, alone or next to a stale WAA-AA-AAC (ADTS wins).
      if (fps === 'combined-adts' || fps === 'combined-both') fs.writeFileSync(path.join(usb, 'WAA-AA-ADTS'), '');
      if (fps === 'combined-both') fs.writeFileSync(path.join(usb, 'WAA-AA-AAC'), '');
      if (fps === 'edited') fs.appendFileSync(path.join(root, 'etc/aap_system_attributes_UCP.xml'), '\n');
    }
    if (eth !== null) {
      const mods = path.join(root, 'lib/modules/3.0.35/kernel/drivers/net/usb');
      fs.mkdirSync(mods, { recursive: true });
      for (const m of ['usbnet', 'asix', 'cdc_ether', 'cdc_ncm']) fs.writeFileSync(path.join(mods, `${m}.ko`), '');
      fs.writeFileSync(path.join(root, 'proc/modules'), 'wl12xx_sdio 16384 0 - Live 0xbf000000\n' +
        (ethPreload ? 'asix 16384 0 - Live 0xbf100000\nusbnet 16384 1 asix, Live 0xbf200000\n' : ''));
      const bind = (ifname, drv, flags) => {
        const net = path.join(root, 'sys/class/net', ifname);
        fs.mkdirSync(path.join(net, 'device'), { recursive: true });
        if (drv) {
          fs.mkdirSync(drv, { recursive: true });
          fs.symlinkSync(drv, path.join(net, 'device/driver'));
        }
        fs.writeFileSync(path.join(net, 'flags'), flags);
      };
      bind('eth0', path.join(root, 'sys/bus/platform/drivers/fec'), '0x1003\n');
      bind('usb0', null, '0x1003\n');
      if (ethPreload) bind('eth1', path.join(root, 'sys/bus/usb/drivers', eth), '0x1003\n');
    }
    if (ethInUse) fs.mkdirSync(path.join(root, 'tmp/waa-eth'));
    fs.writeFileSync(path.join(root, 'sys/class/gpio/DI_TP1056/value'), '0\n');
    if (!usbWifi?.noIgnition) { fs.mkdirSync(path.join(root, 'sys/class/gpio/CAN_Ignition_Status')); fs.writeFileSync(path.join(root, 'sys/class/gpio/CAN_Ignition_Status/value'), '1\n'); }
    fs.writeFileSync(path.join(root, 'sys/class/gpio/DI_TP1029/value'), '0\n');
    fs.writeFileSync(path.join(root, 'sys/class/net/wlan0/address'), '02:00:00:00:00:01\n');
    const mountsBase = '/dev/root / relfs rw 0 0\ntmpfs /tmp tmpfs rw 0 0\n';
    const stickLine = '/dev/sda1 /tmp/mnt/sda1 vfat rw,relatime 0 0\n';
    fs.writeFileSync(path.join(root, 'proc/mounts'), mountsBase + (usbWifi ? stickLine : ''));
    fs.writeFileSync(path.join(root, 'proc/uptime'), uptime);
    if (mode === 'ssh-hold') {
      const pcm = path.join(root, 'proc/asound/card0/pcm0p/sub0');
      fs.mkdirSync(pcm, { recursive: true });
      fs.writeFileSync(path.join(pcm, 'status'), 'state: XRUN\nowner_pid: 12345678\n');
    }
    fs.writeFileSync(path.join(root, 'dev/urandom'), Buffer.alloc(64, 7));
    for (const [pid, comm, maps] of [[1, 'sm', ''], [3396, 'aap_service', ''],
      [3398, 'L_jciAAPA', `b6c00000-b6c34000 r-xp 00000000 1f:03 ${stockIno}       /usr/lib/libaap_interface.so\n`]]) {
      fs.mkdirSync(path.join(root, 'proc', String(pid)));
      fs.writeFileSync(path.join(root, 'proc', String(pid), 'comm'), `${comm}\n`);
      fs.writeFileSync(path.join(root, 'proc', String(pid), 'status'), `Name:\t${comm}\nUid:\t0\t0\t0\t0\n`);
      fs.writeFileSync(path.join(root, 'proc', String(pid), 'maps'), maps);
    }
    // Static CPU sources for the hold-bracket snapshots: unchanging, so the
    // hold deltas are 0 and the guards are what get exercised. aap_service
    // is pid 3396 (utime 50, stime 30).
    if (usbWifi?.resident) { for (const d of ['jci/scripts', 'tmp/mnt/data_persist']) fs.mkdirSync(path.join(root, d), { recursive: true }); for (const f of ['stage_gap2.sh', 'stage_2.sh']) fs.writeFileSync(path.join(root, 'jci/scripts', f), '#!/bin/sh\n\n', { mode: 0o755 }); }
    if (usbWifi?.settings) {
      // settings.txt turns on FPS-30 and may lift the touch lockout.
      fs.mkdirSync(path.join(root, 'etc'), { recursive: true });
      for (const f of ['aap_system_attributes.xml', 'aap_system_attributes_UCP.xml'])
        fs.copyFileSync(path.join(rootfs, 'etc', f), path.join(root, 'etc', f));
      for (const d of ['proc/3390', 'jci/lvds']) fs.mkdirSync(path.join(root, d), { recursive: true });
      fs.copyFileSync(path.join(rootfs, 'jci/lvds/lvds_service'), path.join(root, 'jci/lvds/lvds_service'));
      // As in the car (results/probe1-1.0.1-run2/system.txt, pid 61): the
      // program renames itself with prctl in LVDS_main.
      fs.writeFileSync(path.join(root, 'proc/3390/comm'), 'LVDS_MAIN\n');
      fs.writeFileSync(path.join(root, 'proc/3390/maps'), '00008000-00050000 r-xp 00000000 b3:01 9 /jci/lvds/lvds_service\n');
      const mem = Buffer.alloc(0x58600); mem.writeUInt32LE(1, 0x584cc);
      fs.writeFileSync(path.join(root, 'proc/3390/mem'), mem);
    }
    fs.writeFileSync(path.join(root, 'proc/stat'), 'cpu  1000 0 500 8000 100 0 0 0 0 0\n');
    // 1.0.60: aap_service's text mapping and a sparse stand-in for its
    // memory holding the three stock timer words (or, for 'mismatch', a
    // different receive-timeout word).
    // 1.0.63: a stand-in for the single-role firmware with the beacon
    // process's movw r1,#0x1ff at file offset 0x19444 ('mismatch': #0x1fe).
    {
      const fwd = path.join(root, 'lib/firmware/ti-connectivity');
      fs.mkdirSync(fwd, { recursive: true });
      const img = Buffer.alloc(0x19500, 0x5a);
      Buffer.from([0x40, 0xf2, fwBcn === 'mismatch' ? 0xfe : 0xff, 0x11]).copy(img, 0x19444);
      fs.writeFileSync(path.join(fwd, 'wl128x-fw-4-sr.bin'), img);
    }
    fs.writeFileSync(path.join(root, 'proc/3396/maps'),
      '00008000-001ec000 r-xp 00000000 1f:03 4242       /usr/bin/aap_service\n');
    {
      const mem = Buffer.alloc(0x40000);
      mem.writeUInt32LE(aapTimeouts === 'mismatch' ? 6000 : 5000, 0x32660);
      mem.writeUInt32LE(3000, 0x3c7e8);
      mem.writeUInt32LE(18000, 0x190b8);
      fs.writeFileSync(path.join(root, 'proc/3396/mem'), mem);
    }
    fs.writeFileSync(path.join(root, 'proc/3396/stat'),
      '3396 (aap_service) S 1 3396 3396 0 -1 4202752 100 0 0 0 50 30 0 0 20 0 1 0 100 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n');
    // /proc/net/tcp for recvq_kb and the link sampler: an ESTABLISHED :5288
    // (0x14A8) socket with tx_queue 0x5DC (1500 bytes unacked), rx_queue
    // 0x8000 (= 32 KiB unread), the retransmit timer armed and 2 RTO
    // retries, plus the aap_service LISTEN socket. Addresses are synthetic;
    // only the queue/timer integers reach the USB.
    fs.mkdirSync(path.join(root, 'proc/net'), { recursive: true });
    fs.writeFileSync(path.join(root, 'proc/net/tcp'),
      '  sl  local_address rem_address   st tx_queue:rx_queue tr tm->when retrnsmt   uid  timeout inode\n' +
      '   0: 0135A8C0:14A8 0235A8C0:C1A2 01 000005DC:00008000 01:00000014 00000002     0        0 54321 1\n' +
      '   1: 00000000:14A8 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 54320 1\n');
    // Static wlan0 netdev counters (deltas 0). /proc/net/snmp and the
    // serial-port counters start here; the tc double advances them.
    fs.mkdirSync(path.join(root, 'sys/class/net/wlan0/statistics'), { recursive: true });
    for (const [name, value] of [['tx_packets', 5000], ['rx_packets', 7000], ['tx_dropped', 0], ['tx_errors', 0]])
      fs.writeFileSync(path.join(root, 'sys/class/net/wlan0/statistics', name), `${value}\n`);
    fs.writeFileSync(path.join(root, 'proc/net/snmp'),
      'Tcp: RtoAlgorithm RtoMin RtoMax MaxConn ActiveOpens PassiveOpens AttemptFails EstabResets CurrEstab InSegs OutSegs RetransSegs InErrs OutRsts\n' +
      'Tcp: 1 200 120000 -1 5 7 0 1 2 1000 900 10 0 3\n');
    fs.mkdirSync(path.join(root, 'proc/tty/driver'), { recursive: true });
    fs.writeFileSync(path.join(root, 'proc/tty/driver/IMX-uart'), 'serinfo:1.0 driver revision:\n' +
      '3: uart:IMX mmio:0x021F0000 irq:61 tx:1000 rx:5000 RTS|CTS|DTR|DSR|CD\n');
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({
      aapaPid: 3398, bdsPid: '100', restartsAapa: 0, restartsBds: 0,
      boundShim: false, boundBds: false, configBds: '', stockIno,
      hostapd: false, udhcpd: false, firewall: false, wpaKilled: false, sshd: false,
    }));
    const shEnv = {
        ...hostEnv, PATH: `${bin}:/usr/bin:/bin`, WAA_TEST_MODE: '1', WAA_ROOT: root,
        WAA_WAIT_SECS: '3', WAA_READY_SECS: '3', WAA_STABLE_SECS: '1', WAA_WATCH_SECS: '4',
        WAA_CONNECT_SECS: '3', WAA_RESP_SECS: '2', STEP5C_TEST_DIR: dir, STEP5C_CASE: testCase || mode,
        STEP5C_VALID_CONNECT: monitorText(payload()),
        ...(sshdFail ? { STEP5C_SSHD_FAIL: '1' } : {}),
        ...(fwstat === 'stuck' ? { STEP5C_FWSTAT_STUCK: '1' } : {}),
        ...(eth !== null ? { STEP5C_ETH_ADAPTER: eth } : {}),
        ...(usbWifi ? { WAA_TEST_USBWIFI_FLOW: '1', STEP5C_USBWIFI: usbWifi.ap || '5g',
          WAA_IGN_CHECK_SECS: '1', WAA_IGN_SETTLE_SECS: '3', WAA_UW_IF_WAIT_SECS: '8', WAA_UW_SAVE_WAIT_SECS: '8',
          ...(usbWifi.insmod ? { STEP5C_USBWIFI_INSMOD: usbWifi.insmod } : {}) } : {}),
        ...env,
    };
    const result = spawnSync(qemu, ['-L', rootfs, bb, 'sh', path.join(usb, 'install-patches.sh')], {
      env: shEnv, encoding: 'utf8', timeout: 120000,
    });
    assert.equal(result.status, usbWifi ? 0 : code, `${mode}: ${result.error || result.stderr}`);
    let resultBase = usb;
    if (usbWifi?.resident) resultBase = await usbWifi.resident({ dir, root, usb, shEnv, mode });
    else if (usbWifi) {
      // Phase A only stages: no run folder or lock on the stick yet, the
      // copy is in /tmp/waa-usb without run folders or ZIPs, RUN-BASE is
      // the stick's highest run.
      const staged = path.join(root, 'tmp/waa-usb');
      assert.ok(fs.existsSync(staged), `${mode}: staged copy`);
      assert.ok(!fs.existsSync(path.join(usb, runDir)) || runs.length, `${mode}: phase A wrote no run`);
      for (const n of ['old.zip', 'old.zip.sha256', 'movie.mp4', 'README.txt']) assert.ok(!fs.existsSync(path.join(staged, n)), `${mode}: ${n} not staged`);
      assert.ok(!fs.readdirSync(staged).some(n => n.startsWith('WAA-STEP5C-RUN')), `${mode}: no run folders staged`);
      assert.equal(fs.readFileSync(path.join(staged, 'RUN-BASE'), 'utf8'), `${Math.max(0, ...runs)}\n`);
      assert.equal(fs.statSync(staged).mode & 0o777, 0o700, `${mode}: staged copy is private`);
      const away = path.join(dir, 'stick-away');
      const cmds = () => (fs.existsSync(path.join(dir, 'commands.jsonl'))
        ? fs.readFileSync(path.join(dir, 'commands.jsonl'), 'utf8') : '');
      // Dialog texts wrap with a literal \\n; match across the wrap.
      const seen = text => cmds().split('\n').some(l => l.includes('"dialog-open"') && l.replaceAll('\\\\n', ' ').includes(text));
      const until = async (cond, secs, what) => {
        for (let t = 0; t < secs * 10; t++) { if (cond()) return true; await pause(100); }
        if (what) assert.fail(`${mode}: timed out waiting for ${what}\n${cmds()}`);
        return false;
      };
      const pull = () => { fs.renameSync(usb, away); fs.writeFileSync(path.join(root, 'proc/mounts'), mountsBase); };
      const putBack = () => { fs.renameSync(away, usb); fs.writeFileSync(path.join(root, 'proc/mounts'), mountsBase + stickLine); };
      const dongle = () => {
        const drv = path.join(root, 'sys/bus/usb/drivers/rtl8821au');
        const net = path.join(root, 'sys/class/net/wlan1');
        fs.mkdirSync(drv, { recursive: true });
        fs.mkdirSync(path.join(net, 'device'), { recursive: true });
        fs.mkdirSync(path.join(net, 'statistics'), { recursive: true });
        for (const [k, v] of [['tx_packets', 10], ['rx_packets', 20], ['tx_dropped', 0], ['tx_errors', 0]])
          fs.writeFileSync(path.join(net, 'statistics', k), `${v}\n`);
        fs.writeFileSync(path.join(net, 'address'), '02:00:00:00:00:07\n');
        fs.writeFileSync(path.join(net, 'ifindex'), '9\n');
        fs.symlinkSync(drv, path.join(net, 'device/driver'));
        fs.mkdirSync(path.join(root, 'proc/sys/net/ipv6/conf/wlan1'), { recursive: true });
        fs.writeFileSync(path.join(root, 'proc/sys/net/ipv6/conf/wlan1/disable_ipv6'), '0\n');
      };
      // The user: pull the stick at the prompt, then plug the dongle in.
      if (await until(() => seen('Unplug the USB stick now') || seen('USB stick back in'), 90, 'the swap prompt') &&
          seen('Unplug the USB stick now')) {
        pull();
        if (usbWifi.dongle !== false) {
          await until(() => seen('Stick removed'), 10, 'the stick-removed prompt');
          dongle();
          if (usbWifi.pullDongle) {
            const marks = path.join(staged, runDir, 'marks.txt');
            await until(() => fs.existsSync(marks) && fs.readFileSync(marks, 'utf8').includes(' viewing-start\n'), 90, 'the viewing hold');
            fs.rmSync(path.join(root, 'sys/class/net/wlan1'), { recursive: true });
          }
        }
      }
      // At the end: put the stick back (or not) when asked.
      await until(() => seen('USB stick back in'), 120, 'the reinsert prompt');
      const pulled = fs.existsSync(away);
      if (usbWifi.back !== false && pulled) { await pause(500); putBack(); }
      await until(() => seen('Results: WAA-STEP5C-RUN') && !fs.existsSync(path.join(root, 'tmp/waa-step5c.lock')), 60, 'the final popup');
      await pause(500);
      if (usbWifi.back === false && pulled) { resultBase = staged; putBack(); }
    }
    await pause(120);
    if (coex === 'stuck') {
      // Release the abandoned reader so no emulator process outlives the case.
      fs.closeSync(fs.openSync(coexFile, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK));
      await pause(500);
    }
    if (fwstat === 'stuck') {
      // Release the abandoned firmware-statistics pass the same way.
      fs.closeSync(fs.openSync(path.join(dir, 'fwstat.fifo'), fs.constants.O_WRONLY | fs.constants.O_NONBLOCK));
      await pause(500);
    }
    // 1.0.56: a late switch writes coexistence back on before the recovery.
    let leverReport = ''; try { leverReport = fs.readFileSync(path.join(resultBase, runDir, 'report.txt'), 'utf8'); } catch {}
    if (/^bt_coex_late=off$/m.test(leverReport)) assert.equal(fs.readFileSync(coexFile, 'utf8').split('\n')[0], '1', `${mode}: coexistence restored after the late switch`);
    else if (coex === 'keep' || coex === 'file') assert.equal(fs.readFileSync(coexFile, 'utf8'), coexStock, `${mode}: coexistence untouched`);
    if (coex === 'off') assert.equal(fs.readFileSync(coexFile, 'utf8').split('\n')[0], '1', `${mode}: coexistence restored`);

    const s = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    const reportPath = path.join(resultBase, runDir, 'report.txt');
    let report = '';
    if (expected === null) assert.ok(!fs.existsSync(reportPath));
    else {
      report = fs.readFileSync(reportPath, 'utf8');
      const marks = fs.readFileSync(path.join(resultBase, runDir, 'marks.txt'), 'utf8');
      assert.match(report, new RegExp(`^result=${expected}$`, 'm'), report);
      // The two fixed timer settings contain five-digit milliseconds.
      // Only exempt the exact public setting requested for this case.
      const timerLine = aapTimeouts ? 'aap_timeouts_ms=30000:15000:60000' :
        aapPing || usbWifi?.settings ? 'aap_timeouts_ms=ping:15000,recv:15000' : '';
      assert.doesNotMatch(report.split('\n').filter(line => line !== timerLine).join('\n'), /02:00|[0-9]{4,}/);
      assert.match(marks, / finish\n$/);
      const at = name => marks.indexOf(` ${name}\n`);
      // Firmware statistics (1.0.42): pre first, then at most one of drop
      // or end, each line strict, scaled and free of identifiers. Never in
      // wired mode.
      const fwPath = path.join(resultBase, runDir, 'fw-stats.txt');
      if (wired) {
        assert.ok(!fs.existsSync(fwPath), `${mode}: no firmware statistics in wired mode`);
        assert.doesNotMatch(report, /^fw_stats_/m);
      } else if (fs.existsSync(fwPath)) {
        const fwLines = fs.readFileSync(fwPath, 'utf8').trim().split('\n');
        assert.ok(fwLines.length <= 2, `${mode}: at most two firmware passes`);
        assert.match(fwLines[0], /^pre /);
        if (fwLines[1]) assert.match(fwLines[1], /^(drop|end) /);
        for (const line of fwLines) assert.match(line,
          /^(pre|drop|end) ([0-9]{1,3}:[0-9]{1,2}|none) st=(ok|busy|absent|skipped) sta_n=([0-9]{1,3}|none) drv_frames=([0-9]{1,3}|none)( [a-z0-9_]+=[0-9]{1,3}[kmg]?)*$/);
        assert.doesNotMatch(fwLines.join('\n'), /SECRET|Rev|chip|[0-9]{4,}/);
        assert.ok(at('ap-ready') < at('fw-stats-pre'), `${mode}: pre pass after the AP is up`);
      }
      const restored = report.includes('recovery=restored');
      const pairs = [], earlyAapa = /^early_aapa=1$/m.test(report);
      if (wired) {
        // No AP and no BDS: the shim restart, the recording, the restore.
        pairs.push(['copy-ready', 'bind-mounted'], ['bind-mounted', 'restart1-sent'],
          ['restart1-sent', 'restart1-ready'], ['restart1-ready', 'wired-ready'],
          ['wired-ready', 'cleanup-start'], ['cleanup-start', 'unmounted'],
          ['unmounted', 'restore-restart-sent'], ['restore-restart-sent', 'restore-ready'],
          ['restore-ready', 'session-settled']);
        assert.equal(at('ap-ready'), -1, `${mode}: no AP in wired mode`);
        assert.equal(at('ap-stopped'), -1, `${mode}: no AP teardown in wired mode`);
        assert.equal(at('bds-ready'), -1, `${mode}: no BDS change in wired mode`);
      } else if (restartsAapa > 0) pairs.push(['ap-ready', 'copy-ready'], ...(earlyAapa ? [['copy-ready', 'early-aapa-ready']] : [['copy-ready', 'bind-mounted'], ['bind-mounted', 'restart1-sent']]),
        ['ap-ready', 'audio-diag-start'],
        ['audio-diag-start', 'copy-ready']);
      if (at('audio-diag-start') >= 0) {
        assert.equal(marks.split(' audio-diag-start\n').length - 1, 1, 'sampler starts once');
        assert.ok(fs.readFileSync(path.join(resultBase, runDir, 'audio-samples.txt'), 'utf8').length > 0);
      }
      if (/^restart1=ok$/m.test(report)) pairs.push(['restart1-sent', 'restart1-ready']);
      if (restartsBds > 0 && restored) pairs.push([earlyAapa ? 'early-aapa-ready' : 'restart1-ready', 'bds-ready'],
        ['bds-ready', 'cleanup-start']);
      if (!wired && restartsAapa > 0 && restored) pairs.push(['cleanup-start', 'ap-stopped'],
        ['ap-stopped', 'unmounted'],
        ['unmounted', 'restore-restart-sent'], ['restore-restart-sent', 'restore-ready'],
        ['restore-ready', 'session-settled']);
      else if (!wired && restartsAapa > 0) pairs.push(['cleanup-start', 'ap-stopped'],
        ['ap-stopped', 'unmounted'],
        ['unmounted', 'restore-restart-sent']);
      if (restartsBds > 0 && restored) pairs.push(['session-settled', 'bds-restored']);
      // Ended before the network and our library: only the way back counts.
      if (at('oc-taken') >= 0 && at('ap-ready') < 0) pairs.splice(0, pairs.length, ['oc-take', 'oc-taken'], ['oc-taken', 'cleanup-start'],
        ['cleanup-start', 'restore-restart-sent'], ['restore-restart-sent', 'restore-ready'], ['restore-ready', 'bds-restored']);
      for (const [a, b] of pairs)
        assert.ok(at(a) >= 0 && at(a) < at(b), `${mode}: ${a} before ${b} in:\n${marks}`);
    }
    assert.equal(s.boundShim, false, `${mode}: shim mount`);
    assert.equal(s.boundBds, false, `${mode}: bds mount`);
    assert.equal(s.firewall, false, `${mode}: firewall`);
    assert.equal(s.sshd || false, false, `${mode}: sshd stopped`);
    assert.equal(s.debugfs || false, false, `${mode}: debugfs unmounted`);
    assert.equal(s.iperf || false, false, `${mode}: throughput server stopped`);
    assert.equal(s.join || false, false, `${mode}: join observer stopped`);
    assert.equal(s.wpa || false, false, `${mode}: wpa_supplicant stopped`);
    // 1.0.58: nothing of the Ethernet SSH outlives the run but the modules.
    assert.equal(s.ethSshd || false, false, `${mode}: Ethernet sshd stopped`);
    assert.equal(s.ethFirewall || false, false, `${mode}: Ethernet firewall rule removed`);
    assert.equal(s.ethAlias || false, false, `${mode}: Ethernet address removed`);
    assert.equal(fs.existsSync(path.join(root, 'tmp/waa-eth')), ethInUse, `${mode}: Ethernet workspace`);
    // Nothing that identifies the network or phone may reach the USB.
    if (expected !== null) for (const name of fs.readdirSync(path.join(resultBase, runDir)))
      assert.doesNotMatch(fs.readFileSync(path.join(resultBase, runDir, name), 'utf8'),
        /Hot#spot|pa"ss|SECRET|192\.168\.43|02:00:00|02-00-00|AA-test|synthetic/, `${mode}: ${name} is clean`);
    assert.equal(fs.statSync(lib).ino, stockIno);
    if (mode !== 'nonstock') assert.equal(digest(lib), LIB_SHA256);
    assert.equal(s.restartsAapa, restartsAapa, `${mode}: aapa restarts`);
    assert.equal(s.restartsBds, restartsBds, `${mode}: bds restarts`);
    const final = path.join(root, 'proc', String(s.aapaPid), 'maps');
    if (fs.existsSync(final) && restartsAapa > 0) {
      const maps = fs.readFileSync(final, 'utf8');
      assert.match(maps, new RegExp(` ${stockIno} `));
      assert.doesNotMatch(maps, /waa-aawl/);
    }
    const kept = ['dead', 'stale-workspace'].includes(mode);
    assert.equal(fs.existsSync(path.join(root, 'tmp/waa-aawl')), kept, `${mode}: workspace`);
    assert.ok(!fs.existsSync(path.join(root, 'tmp/waa-step5c.lock')));
    assert.ok(!fs.readdirSync(path.join(root, 'tmp')).some(name => name.startsWith('waa-step5c.')));

    // The final dialog is its own process: on a busy computer it may log its start
    // just after the script ended. Wait for it; the check below still decides.
    if (!usbWifi?.resident) for (let t = 0; t < 100; t++) {
      const last = fs.existsSync(path.join(dir, 'commands.jsonl')) && fs.readFileSync(path.join(dir, 'commands.jsonl'), 'utf8')
        .split('\n').filter(l => l.startsWith('{"kind":"dialog-open"') && l.endsWith('}')).map(l => JSON.parse(l)).at(-1);
      if (last && alive(last.pid)) break;
      await pause(100);
    }
    const commands = fs.existsSync(path.join(dir, 'commands.jsonl'))
      ? fs.readFileSync(path.join(dir, 'commands.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
      : [];
    assert.ok(!commands.some(command => command.kind === 'listener-forbidden'), `${mode}: TCP listener started`);
    const restarts = commands.filter(command => command.kind === 'restart-aapa');
    if (restartsAapa) {
      // Open Connect's wireless has to leave jciAAPA before anything else.
      assert.ok(restarts[0].bound === true || restarts[0].oc === false, `${mode}: first restart must run on the shim`);
      assert.equal(restarts.at(-1).bound, false, `${mode}: restore restart must run on the stock path`);
    }
    const dialogs = commands.filter(command => command.kind === 'dialog-open');
    if (!usbWifi?.resident) assert.ok(dialogs.length && alive(dialogs.at(-1).pid), `${mode}: final dialog missing`);
    // By now another process may have the number of a dialog that is long gone.
    const mine = pid => { try { return fs.readFileSync(`/proc/${pid}/environ`, 'latin1').includes(`STEP5C_TEST_DIR=${dir}\0`); } catch { return false; } };
    for (const command of dialogs) if (mine(command.pid)) process.kill(command.pid, 'SIGTERM');
    ok(mode);
    return report;
  }

  // ---- 1.1.0: USB Wi-Fi dongle (WAA-USB-WIFI), stick and dongle taking turns ----
  if (process.env.WAA_TEST_SKIP_USBWIFI === '1' && !usbwifiOnly) console.log('# usbwifi SKIPPED (WAA_TEST_SKIP_USBWIFI=1): run --usbwifi-only too');
  else {
    const caseFile = (m, rel) => path.join(work, `case-${m}`, rel);
    const caseCmds = m => fs.readFileSync(caseFile(m, 'commands.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    const lastPopup = m => caseCmds(m).filter(c => c.kind === 'dialog-open').at(-1).text;
    const has = (r, lines, m) => { for (const l of lines) assert.match(r, new RegExp(`^${l}$`, 'm'), `${m}: ${l}\n${r}`); };
    const PARAMS = ['rtw_power_mgnt=0', 'rtw_ips_mode=0', 'rtw_led_ctrl=0', 'rtw_switch_usb_mode=0', 'rtw_country_code=US', 'rtw_regd_src=0'];
    const savedOk = m => {
      assert.ok(!fs.existsSync(caseFile(m, 'root/tmp/waa-usb')), `${m}: /tmp/waa-usb removed after the save`);
      assert.match(lastPopup(m), /Saved to the stick/, `${m}: final popup`);
      assert.ok(!fs.readdirSync(caseFile(m, 'root/tmp/mnt/sda1')).some(n => n.endsWith('.part')), `${m}: no partial copies`);
    };

    const lvdsWord = m => fs.readFileSync(caseFile(m, 'root/proc/3390/mem')).readUInt32LE(0x584cc);
    // WAA_TEST_PART=a to m runs one part, so that the parts can run side by side.
    const part = p => !process.env.WAA_TEST_PART || process.env.WAA_TEST_PART === p;
    let r;
    if (part('a')) {
    // The full flow on 5 GHz: stage, swap, run, stick back, saved. Run
    // numbering continues above the stick's highest folder (RUN12).
    r = await runCase('usbwifi', { testCase: 'success', usbWifi: {}, runs: [5, 12], runDir: 'WAA-STEP5C-RUN13' });
    has(r, ['usb_wifi=on', 'usb_wifi_staged=yes', 'mode=wireless', 'usbwifi_params=set', 'usbwifi_module=loaded',
      'usbwifi_stick_left_s=[0-9]+', 'usbwifi_found_s=[0-9]+', 'usbwifi_if=wlan1', 'ap_band=5', 'ap_channel_force=none',
      'ap_bss=enabled', 'ap_channel=36', 'usbwifi_down=ok', 'result=complete', 'recovery=restored'], 'usbwifi');
    assert.doesNotMatch(r, /^ap_5g_fallback=/m);
    {
      const c = caseCmds('usbwifi');
      const load = c.filter(x => x.kind === 'module-load' && x.module === '8821au');
      assert.equal(load.length, 1, 'usbwifi: one driver load');
      assert.deepEqual(load[0].args, PARAMS, 'usbwifi: driver parameters');
      const ap = c.filter(x => x.kind === 'dongle-ap');
      assert.deepEqual(ap.map(x => [x.hw, x.channel, x.ht]), [['a', '36', '[HT40+][SHORT-GI-20][SHORT-GI-40]']]);
      // The internal radio is never brought up as the AP.
      assert.ok(!c.some(x => x.kind === 'wlan0-up'), 'usbwifi: wlan0 not configured');
      assert.equal(c.filter(x => x.kind === 'ap-mode').length, ap.length, 'usbwifi: every hostapd start is the dongle AP');
      const texts = c.filter(x => x.kind === 'dialog-open').map(x => x.text).join('\n');
      assert.ok(texts.indexOf('Unplug the USB stick now') < texts.indexOf('Stick removed') &&
        texts.indexOf('Stick removed') < texts.indexOf('Wi-Fi dongle found. Leave it plugged in'), 'usbwifi: swap prompts in order');
    }
    // Only DHCP and Android Auto may come in on the dongle, IPv6 is off, and the
    // car's own Wi-Fi client is left alone.
    has(r, ['ap_ipv6=off', 'ap_closed=1'], 'usbwifi');
    const rules = caseCmds('usbwifi').filter(x => x.kind === 'firewall-add').at(-1).rules;
    assert.deepEqual(rules, ['INPUT -i wlan1 -p tcp --dport 5288 -j ACCEPT', 'INPUT -i wlan1 -p udp --dport 67 -j ACCEPT', 'INPUT -i wlan1 -j DROP']);
    assert.ok(!caseCmds('usbwifi').some(x => x.kind === 'killall'), 'usbwifi: wpa_supplicant not killed');
    savedOk('usbwifi');
    ok('USB Wi-Fi: staged copy, stick-dongle swap, 5 GHz HT40 AP on the dongle, results saved back to the stick');

    r = await runCase('usbwifi-24', { testCase: 'success', usbWifi: { band24: true } });
    has(r, ['ap_band=24', 'ap_channel=11', 'result=complete'], 'usbwifi-24');
    assert.deepEqual(caseCmds('usbwifi-24').filter(x => x.kind === 'dongle-ap').map(x => [x.hw, x.channel, x.ht]),
      [['g', '11', '[SHORT-GI-20]']]);
    savedOk('usbwifi-24');
    ok('USB Wi-Fi: WAA-USB-WIFI-24 runs the dongle AP on 2.4 GHz channel 11');

    r = await runCase('usbwifi-ch44', { testCase: 'success', usbWifi: {}, channels: ['44'] });
    has(r, ['ap_band=5', 'ap_channel_force=44', 'ap_channel=44', 'result=complete'], 'usbwifi-ch44');
    assert.deepEqual(caseCmds('usbwifi-ch44').filter(x => x.kind === 'dongle-ap').map(x => x.ht), ['[HT40+][SHORT-GI-20][SHORT-GI-40]']);
    ok('USB Wi-Fi: WAA-CHANNEL-44 forces 5 GHz channel 44');

    r = await runCase('usbwifi-ch11', { testCase: 'success', usbWifi: {}, channels: ['11'] });
    has(r, ['ap_band=24', 'ap_channel_force=11', 'ap_channel=11', 'result=complete'], 'usbwifi-ch11');
    ok('USB Wi-Fi: WAA-CHANNEL-11 (on the user stick) forces 2.4 GHz channel 11');

    }
    if (part('b')) {
    // 1.1.3: settings.txt alone (no WAA-USB-WIFI file) stages, runs and saves.
    r = await runCase('usbwifi-settings', { testCase: 'success', usbWifi: { settings: 'wifi_band = 5\r\ntouch = driving\r\n' }, channels: ['11'] });
    has(r, ['usb_wifi_staged=yes', 'video_fps=30', 'settings=band:5,touch:driving,eth:off,crash:off', 'ap_band=5', 'ap_channel=36', 'fps30=on', 'ap_dscp=off',
      'aap_timeouts=patched', 'aap_timeouts_restore=ok', 'aa_touch_driving=on', 'aa_touch=on', 'touch_lockout=lifted', 'touch_lockout_restore=ok', 'result=complete', 'recovery=restored'], 'usbwifi-settings');
    assert.equal(lvdsWord('usbwifi-settings'), 1, 'usbwifi-settings: lockout on after the run');
    savedOk('usbwifi-settings');
    ok('USB Wi-Fi: settings.txt alone stages, runs and saves, and the touch lockout is on afterwards');

    r = await runCase('usbwifi-settings-24', { testCase: 'success', usbWifi: { settings: 'wifi_band = 2.4\ntouch = parked\nvideo_fps = 60\n' } });
    has(r, ['video_fps=60'], 'usbwifi-settings-24'); assert.doesNotMatch(r, /^fps30=/m, '60 leaves the car\'s own video settings');
    has(r, ['settings=band:24,touch:parked,eth:off,crash:off', 'ap_band=24', 'ap_channel=11', 'aa_touch=on', 'result=complete'], 'usbwifi-settings-24');
    assert.doesNotMatch(r, /^(touch_lockout|aa_touch_driving)/m);
    assert.equal(lvdsWord('usbwifi-settings-24'), 1);
    savedOk('usbwifi-settings-24');
    ok('USB Wi-Fi: settings.txt 2.4 GHz with parked touch leaves the lockout alone');

    }
    // 1.3.0: INSTALL from the menu, then boots without the stick. The real
    // boot.sh and session script; two dongle cycles in one boot.
    const resident = act => async ({ dir, root, usb, shEnv, mode }) => {
      const D = path.join(root, 'tmp/mnt/data_persist/waa'), sys = path.join(root, 'sys/bus/usb/devices/1-1');
      const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
      const until = async (cond, what, secs = 90) => { for (let t = 0; t < secs * 10; t++) { if (cond()) return; await pause(100); }
        assert.fail(`${mode}: timed out waiting for ${what}\n${read(`${D}/boot.log`)}\n${read(path.join(root, 'tmp/waa-usb/WAA-STEP5C-RUN1/marks.txt'))}`); };
      const sh = (file, more = {}) => spawnSync(qemu, ['-L', rootfs, bb, 'sh', file], { env: { ...shEnv, ...more }, encoding: 'utf8', timeout: 60000 });
      assert.ok(fs.existsSync(`${D}/payload/boot.sh`), `${mode}: installed from the menu`);
      assert.match(read(path.join(root, 'jci/scripts/stage_gap2.sh')), /Wireless Android Auto Mod/);
      fs.renameSync(usb, path.join(dir, 'stick-away'));
      let ifindex = 9;
      const plug = () => {
        // The fake phone connects once; each new dongle session gets it again.
        for (const f of ['shim-state.done', 'handshake.done']) fs.rmSync(path.join(dir, f), { force: true });
        const drv = path.join(root, 'sys/bus/usb/drivers/rtl8821au'), net = path.join(root, 'sys/class/net', fs.existsSync(path.join(root, 'sys/module/8821au/own')) ? 'waa0' : 'wlan1');
        for (const d of [drv, path.join(net, 'device'), path.join(net, 'statistics'), sys]) fs.mkdirSync(d, { recursive: true });
        for (const k of ['tx_packets', 'rx_packets', 'tx_dropped', 'tx_errors']) fs.writeFileSync(path.join(net, 'statistics', k), '0\n');
        fs.writeFileSync(path.join(net, 'address'), '02:00:00:00:00:07\n'); fs.writeFileSync(path.join(net, 'ifindex'), `${ifindex++}\n`);
        fs.symlinkSync(drv, path.join(net, 'device/driver'));
        fs.writeFileSync(`${sys}/idVendor`, '0bda\n'); fs.writeFileSync(`${sys}/idProduct`, '0811\n');
      };
      const unplug = () => { fs.rmSync(sys, { recursive: true }); for (const n of ['wlan1', 'waa0']) fs.rmSync(path.join(root, 'sys/class/net', n), { recursive: true, force: true }); };
      let boot; const start = (file, more = {}) => { boot = spawn(qemu, ['-L', rootfs, bb, 'sh', `${D}/payload/${file}`], { env: { ...shEnv, STEP5C_MENU: '', ...more }, stdio: 'ignore' }); }, kill = () => boot.kill('SIGKILL'); start('boot.sh');
      const marks = () => read(path.join(root, 'tmp/waa-usb/WAA-STEP5C-RUN1/marks.txt')), ends = () => (read(`${D}/boot.log`).match(/ended: .*/g) || []);
      try { await act({ D, root, plug, unplug, until, marks, ends, sh, read, start, kill }); } finally { boot.kill('SIGKILL'); }
      fs.renameSync(path.join(dir, 'stick-away'), usb);
      for (const [menu, done] of [['logs', () => fs.existsSync(path.join(usb, 'WAA-LOGS-1/boot.log'))], ['uninstall', () => !fs.existsSync(D)]]) {
        assert.equal(sh(path.join(usb, 'install-patches.sh'), { STEP5C_MENU: menu }).status, 0); assert.ok(done(), `${mode}: ${menu} from the menu`);
      }
      for (const f of ['stage_gap2.sh', 'stage_2.sh']) assert.equal(read(path.join(root, 'jci/scripts', f)), '#!/bin/sh\n\n', `${mode}: original ${f}`);
      return path.join(usb, 'WAA-LOGS-1/runs');
    };
    const rEnv = { WAA_FREE_KB: '500000', STEP5C_MENU: 'install', WAA_MENU_SECS: '0', WAA_TICK: '1', WAA_GOOD_SECS: '0', WAA_GONE_SECS: '2', WAA_RETURN_SECS: '2' };
    if (part('c')) {
    r = await runCase('usbwifi-resident', { testCase: 'success', runDir: '1', restartsAapa: 4, restartsBds: 4, env: rEnv,
      usbWifi: { settings: 'touch = driving\nlogs = on\n', resident: resident(async c => {
        for (const n of [1, 2]) {
          c.plug(); await c.until(() => c.marks().includes(' touch-lockout-lifted\n'), `session ${n}`);
          assert.equal(lvdsWord('usbwifi-resident'), 0, 'touch lockout lifted while Android Auto is on');
          await c.until(() => !fs.existsSync(`${c.D}/attempt`), 'a good start');
          c.unplug(); await c.until(() => c.ends().length === n, `end ${n}`);
        }
        assert.deepEqual(c.ends(), Array(2).fill('ended: complete dongle-out restored'));
      }) } });
    has(r, ['usb_wifi_staged=yes', 'settings=band:5,touch:driving,eth:off,crash:off', 'done_ack=dongle-out', 'result=complete', 'recovery=restored'], 'usbwifi-resident');
    assert.equal(lvdsWord('usbwifi-resident'), 1, 'touch lockout back on');
    assert.ok(!caseCmds('usbwifi-resident').some(x => x.kind === 'dialog-open' && /Unplug the USB stick|Results|Ready for|Restoring/.test(x.text)), 'no pop-ups while driving');
    ok('Permanent install: menu install, two stick-free sessions in one boot, logs, uninstall restores the startup files');
    // The car is switched off: the dongle loses power first. No service may be
    // restarted at all (1.3.1): the same session gets its network back.
    r = await runCase('usbwifi-ignition', { testCase: 'success', runDir: '1', restartsAapa: 2, restartsBds: 2, env: rEnv,
      usbWifi: { settings: 'touch = off\nlogs = on\n', resident: resident(async c => {
        const ign = v => fs.writeFileSync(path.join(c.root, 'sys/class/gpio/CAN_Ignition_Status/value'), `${v}\n`);
        const restarts = () => caseCmds('usbwifi-ignition').filter(x => /^restart-/.test(x.kind)).length;
        fs.writeFileSync(path.join(c.root, 'tmp/smevents.txt'), 'Not available,ServiceManager,SM_SERVER_CMD_RUNNING,57.252\n1467,bds,SM_SVC_CMD_STARTED,31.298\n7977,bds,SM_SVC_CMD_STARTED,99999999.4\n9237,jciBCA,SM_SVC_CMD_STARTED,99999999.5\n');
        const gpio = path.join(c.root, 'sys/class/gpio/Reverse'); fs.mkdirSync(gpio, { recursive: true }); fs.writeFileSync(path.join(gpio, 'value'), '1\n');
        c.plug(); await c.until(() => c.marks().includes(' viewing-start\n'), 'session 1');
        const before = restarts(); assert.equal(before, 3);
        assert.match(c.marks(), / bds-ready\n[\s\S]* bca-back\n[\s\S]* info-response-sent\n/, 'the phone is answered after jciBCA is back');
        assert.match(c.marks(), / bds-restart-sent\n[\s\S]* bds-back\n[\s\S]* restart1-sent\n[\s\S]* restart1-ready\n[\s\S]* bds-ready\n/, '1.5.0: BDS first, jciAAPA once it is back');
        assert.deepEqual(caseCmds('usbwifi-ignition').map(x => x.kind).filter(k => /^restart-/.test(k)), ['restart-bds', 'restart-bca', 'restart-aapa']);
        assert.match(c.marks(), / bds-back\n[\s\S]* bca-kick-done\n[\s\S]* restart1-sent\n/, '1.5.2: jciAAPA only after jciBCA'); assert.ok(!fs.existsSync(`${c.D}/no-bca-kick`));
        assert.match(c.read(`${c.D}/boot.log`), /storage: unknown/);
        ign(0); c.unplug(); await c.until(() => c.marks().includes(' ignition-off\n'), 'ignition off noticed'); await pause(8000);
        assert.equal(restarts(), before, 'no restarts while the car is switching off'); assert.equal(c.ends().length, 0);
        const kinds = k => caseCmds('usbwifi-ignition').filter(x => x.kind === k), resumed = n => () => c.marks().split(' ap-resumed\n').length === n + 1;
        assert.equal(kinds('aa-leave').length, 1, 'the empty screen is left at once');
        ign(1); c.plug(); await c.until(resumed(1), 'network again');
        assert.ok(kinds('aa-leave').length >= 2, 'and again once the car is back on');
        // 1.3.3: Mazda locks the player again when its screen is left, so an
        // unlock must follow the last leave, also with the phone already back.
        const lastLeave = () => caseCmds('usbwifi-ignition').map(x => x.kind).lastIndexOf('aa-leave');
        await c.until(() => caseCmds('usbwifi-ignition').map(x => x.kind).lastIndexOf('video-unlock') > lastLeave(), 'unlock after the leave');
        // Off and on faster than the dongle counts as gone: a new interface.
        c.unplug(); c.plug(); await c.until(resumed(2), 'network again after a blip');
        assert.equal(restarts(), before, 'no service restarted'); assert.equal(c.ends().length, 0, 'the same session');
        assert.equal(kinds('dongle-ap').length, 3); assert.deepEqual([...new Set(kinds('dongle-ap').map(x => x.channel))], ['36']);
        // 1.6.1: the library asks for an unlock, and after three tries for a new
        // connection: the network starts again, twice at most, and no service does.
        const aawl = path.join(c.root, 'tmp/waa-aawl'), unlocks = kinds('video-unlock').length; await pause(12000);
        const quiet = kinds('video-unlock').length; fs.writeFileSync(path.join(aawl, 'unlock-now'), ''); await c.until(() => kinds('video-unlock').length > quiet, 'unlock on request'); assert.ok(quiet >= unlocks);
        for (const i of [1, 2, 3]) {
          fs.writeFileSync(path.join(aawl, 'picture-failed'), ''); await c.until(() => !fs.existsSync(path.join(aawl, 'picture-failed')), 'request taken');
          if (i < 3) await c.until(() => kinds('dongle-ap').length === 3 + i, 'network started again'); else await pause(4000);
        }
        assert.equal(kinds('dongle-ap').length, 5, 'twice at most'); assert.equal(c.marks().split(' picture-reconnect\n').length, 3);
        assert.equal(restarts(), before, 'a missing picture restarts no service');
        // The phone drops out: the car's video player is unlocked for its return.
        const word = path.join(c.root, 'tmp/waa-aawl/state'), was = fs.existsSync(word) ? fs.readFileSync(word) : null, n = kinds('video-unlock').length;
        fs.writeFileSync(word, '768\n'); await c.until(() => kinds('video-unlock').length > n, 'player unlocked');
        if (was) fs.writeFileSync(word, was); else fs.rmSync(word);
        c.unplug(); await c.until(() => c.ends().length === 1, 'end'); assert.match(c.ends()[0], /dongle-out restored/);
      }) } });
    has(r, ['bca_kick=ok', 'fast_start=yes', 'restart_order=bds-first', 'start_signal=sm-running', 'ignition_start=1', 'aa_screen_leave=sent', 'dongle_returns=2', 'ignition_end=on', 'recovery=restored'], 'usbwifi-ignition');
    ok('Permanent install: car switched off and on again leaves the empty screen, restarts no service and brings the network back');
    // No phone for longer than the stick's limit: it keeps waiting, quietly.
    r = await runCase('usbwifi-resident-wait', { testCase: 'no-handshake', runDir: '1', expected: 'no-handshake', env: rEnv,
      usbWifi: { settings: 'touch = off\nlogs = on\n', resident: resident(async c => {
        // 1.5.0: after a start that went wrong the old order is used.
        fs.writeFileSync(`${c.D}/slow-start`, '');
        c.plug(); await c.until(() => c.marks().includes(' bds-ready\n'), 'ready'); await pause(12000);
        assert.match(c.marks(), / restart1-ready\n[\s\S]* bds-restart-sent\n[\s\S]* bds-ready\n/); assert.ok(!c.marks().includes(' bds-back\n'), 'slow start: jciAAPA first');
        assert.match(c.read(`${c.D}/boot.log`), /start 1, slow 1/);
        assert.ok(!c.marks().includes('cleanup-start'), 'still waiting after the stick limit');
        c.unplug(); await c.until(() => c.ends().length === 1, 'end');
      }) } });
    has(r, ['done_ack=dongle-out', 'recovery=restored'], 'usbwifi-resident-wait');
    ok('Permanent install: waits for the phone without a time limit');

    }
    // 1.6.0: a normal first drive saves the kit; then the car is off and on, and
    // early.sh is there before Mazda starts BDS and jciAAPA.
    const early = (how, act) => resident(async c => {
      const { root, D } = c, F = path.join(root, 'tmp/smevents.txt'), st = () => JSON.parse(fs.readFileSync(path.join(root, '../state.json'), 'utf8')), up = v => fs.writeFileSync(path.join(root, 'proc/uptime'), `${v}.10 9.0\n`);
      const set = o => setState(path.join(root, '../state.json'), o);
      c.plug(); await c.until(() => fs.existsSync(`${D}/try`), 'armed'); assert.ok(fs.existsSync(`${D}/kit/KIT.SHA256`));
      assert.deepEqual(fs.readdirSync(`${D}/kit`).filter(f => !/^touch/.test(f)).sort(), ['BdsConfiguration.xml', 'KIT.SHA256', ...(how === 'mixed' ? [] : ['attributes.xml', 'attributes_ucp.xml']), 'bds.stock.xml', 'libaap_interface.real.so', 'libaap_interface.so']);
      c.unplug(); await c.until(() => c.ends().length === 1, 'end of the first drive'); c.kill();
      // Power off: RAM is empty, nothing runs.
      for (const m of ['8821au', 'compat', 'cfg80211']) fs.rmSync(path.join(root, 'sys/module', m), { recursive: true, force: true });
      for (const f of fs.readdirSync(path.join(root, 'tmp'))) if (/^waa-|^BdsConf/.test(f)) fs.rmSync(path.join(root, 'tmp', f), { recursive: true });
      const old = st(); fs.rmSync(path.join(root, 'proc', String(old.aapaPid)), { recursive: true }); set({ bdsOff: true });
      fs.rmSync(path.join(root, 'var/run/start_wifi_ready'), { force: true }); fs.writeFileSync(F, '1,stage_2,SM_SVC_CMD_STARTED,11.600\n'); up(14);
      const bus = path.join(root, 'tmp/dbus_service_socket'); fs.rmSync(bus, { force: true }); const server = createServer().listen(bus);
      const startBds = () => { const s = st(); fs.copyFileSync(path.join(root, 'jci/bds/BdsConfiguration.xml'), path.join(root, 'tmp/BdsConfiguration.xml')); set({ bdsOff: false, bdsPid: String(Number(s.bdsPid) + 1) }); fs.appendFileSync(F, '2,bds,SM_SVC_CMD_STARTED,31.298\n3,jciBCA,SM_SVC_CMD_STARTED,34.100\n'); };
      const startAapa = () => {
        const pid = st().aapaPid + 10, d = path.join(root, 'proc', String(pid)), lib = path.join(root, 'usr/lib/libaap_interface.so'), real = path.join(root, 'tmp/waa-aawl/libaap_interface.real.so'); fs.mkdirSync(d);
        const ours = fs.existsSync(real) && fs.statSync(lib).ino === fs.statSync(path.join(root, 'tmp/waa-aawl/libaap_interface.so')).ino;
        fs.writeFileSync(path.join(d, 'status'), 'Name:\tL_jciAAPA\nUid:\t0\t0\t0\t0\n'); fs.writeFileSync(path.join(d, 'comm'), 'L_jciAAPA\n');
        fs.writeFileSync(path.join(d, 'maps'), [[fs.statSync(lib).ino, '/usr/lib/libaap_interface.so'], ...(ours ? [[fs.statSync(real).ino, '/tmp/waa-aawl/libaap_interface.real.so']] : [])].map(([i, f]) => `b6c00000-b6c34000 r-xp 00000000 1f:03 ${i}       ${f}\n`).join(''));
        set({ aapaPid: pid }); fs.appendFileSync(F, '4,jciAAPA,SM_SVC_CMD_STARTED,40.400\n');
        if (ours) fs.appendFileSync(path.join(root, 'tmp/waa-aawl/status'), 'shim=1.6.6\nload=ok\nattr=fps30\nwireless=waiting\ncreate_session=0\n');
      };
      const wifi = () => { fs.appendFileSync(F, '303,start_wifi,SM_SVC_CMD_STARTED,42.112\n'); up(43); }, running = () => { fs.appendFileSync(F, 'Not available,ServiceManager,SM_SERVER_CMD_RUNNING,57.252\n'); up(58); };
      const E = () => c.read(path.join(root, 'tmp/waa-early/state')), n0 = st();
      const go = () => { c.plug(); c.start('early.sh', { WAA_EARLY_MON_US: '300000' }); };
      try { const after = await act({ ...c, st, up, startBds, startAapa, wifi, running, go, E, n0 }); up(120); if (!/RUNNING/.test(c.read(F))) running(); up(120); c.unplug(); await c.until(() => c.ends().length === 2, 'end'); after?.(); } finally { server.close(); }
      for (const [, name, pid] of c.read(path.join(root, 'tmp/waa-early/state')).matchAll(/^(mon|red)=([0-9]+)$/gm)) assert.ok(!fs.existsSync(`/proc/${pid}`), `${how}: ${name} of the early start still runs`);
      assert.equal(c.ends()[1], 'ended: complete dongle-out restored'); assert.ok(fs.existsSync(`${D}/try`), `${how}: armed again`); assert.ok(!fs.existsSync(`${D}/early-used`));
    });
    if (part('e')) {
    r = await runCase('usbwifi-early', { testCase: 'success', runDir: '1', restartsAapa: 3, restartsBds: 3, env: rEnv,
      usbWifi: { settings: 'touch = driving\nlogs = on\n', resident: early('in place', async c => {
        c.go(); await c.until(() => /aapa=in-place/.test(c.E()), 'both files in place'); assert.match(c.E(), /bds=in-place/);
        c.startBds(); await pause(500); c.startAapa(); await pause(2500); assert.ok(!c.marks().includes(' ap-ready\n'), 'no network before Mazda has its own Wi-Fi up');
        c.wifi(); await c.until(() => c.marks().includes(' viewing-start\n'), 'connected before Mazda has finished starting');
        assert.deepEqual([c.st().restartsAapa, c.st().restartsBds], [c.n0.restartsAapa, c.n0.restartsBds], 'nothing restarted');
        c.running(); await c.until(() => /running/.test(c.read(`${c.D}/boot.log`).split('early 1').pop()), 'counted as a good start'); await c.until(() => fs.existsSync(`${c.D}/try`), 'armed again');
      }) } });
    has(r, ['early_aapa=1', 'early_bds=1', 'fps30_early=on', 'video_fps=30', 'restart_order=none', 'restart1=not-needed', 'result=complete', 'recovery=restored'], 'usbwifi-early');
    ok('Early start: connected without restarting any service, before Mazda has finished starting; the end restores the car');
    }
    // 1.6.5: Mazda's firewall is up (start_network), its own Wi-Fi is not:
    // there is no wlan0 yet. The dongle gets its own name and does not wait.
    const W0 = c => path.join(c.root, 'sys/class/net/wlan0'), away = c => fs.renameSync(W0(c), `${W0(c)}.away`.replace('class/net', '')), back = c => fs.renameSync(`${W0(c)}.away`.replace('class/net', ''), W0(c));
    const network = c => fs.appendFileSync(path.join(c.root, 'tmp/smevents.txt'), '300,start_network,SM_SVC_CMD_STARTED,32.501\n');
    const loads = n => caseCmds(n).filter(x => x.kind === 'module-load' && /^(compat|cfg80211|8821au)$/.test(x.module));
    // Open Connect's wireless Android Auto is on: the built-in radio without the
    // dongle, this mod with it, in both directions and in one drive.
    const ocOn = (c, extra = {}) => {
      const feature = path.join(c.root, 'tmp/open-connect/feature'), target = path.join(c.root, 'jci/bds/BdsConfiguration.xml'), stock = fs.readFileSync(target, 'utf8');
      const theirs = stock.replace('enableRoleSwitch="false"', 'enableRoleSwitch="true"').replace(/^( *<\/serviceConfiguration>)$/m, '       <serialPort id="15" name="Android Auto Wireless" noOfInstances="1" critical="false" enabled="true" uuidServer="4DE17A0052CB11E6BDF40800200C9A66" uuidClient="4DE17A0052CB11E6BDF40800200C9A66" writeDelay="3"/>\n$1');
      assert.notEqual(theirs, stock); assert.match(theirs, /RoleSwitch="true"/);
      const put = s => { for (const f of [target, path.join(c.root, '../stock-bds.xml')]) fs.writeFileSync(f, s); };
      const state = path.join(c.root, '../state.json'), set = o => setState(state, o);
      fs.mkdirSync(feature, { recursive: true }); fs.writeFileSync(path.join(feature, 'aa-wireless.on'), '1\n'); put(theirs); set(extra);
      const flag = () => fs.existsSync(path.join(feature, 'aa-wireless.on'));
      return { flag, set, feature, state: () => JSON.parse(fs.readFileSync(state, 'utf8')), theirs: () => fs.readFileSync(target, 'utf8') === theirs,
        off: () => { fs.rmSync(path.join(c.root, 'tmp/open-connect'), { recursive: true }); put(stock); set({ ocHostapd: false }); } };
    };
    const order = m => caseCmds(m).filter(x => /^(restart-|builtin-wifi-off|dongle-ap)/.test(x.kind)).map(x => x.kind.replace('restart-', '') + (x.kind === 'restart-aapa' ? `:${x.bound ? 'ours' : 'stock'}:${x.oc ? 'oc-wireless' : 'no-oc-wireless'}` : ''));
    if (part('k')) {
    r = await runCase('usbwifi-oc-switch', { testCase: 'success', runDir: '1', restartsAapa: 6, restartsBds: 4, env: rEnv,
      usbWifi: { settings: 'touch = off\nlogs = on\n', resident: resident(async c => {
        const oc = ocOn(c, { ocHostapd: true }); fs.copyFileSync(path.join(c.root, 'jci/bds/BdsConfiguration.xml'), path.join(c.root, 'tmp/BdsConfiguration.xml'));
        await pause(2500); assert.ok(oc.flag() && oc.state().ocHostapd && !caseCmds('usbwifi-oc-switch').some(x => /^restart-/.test(x.kind)), 'no dongle: Open Connect is left alone');
        assert.equal(c.read(path.join(c.root, 'tmp/waa-usb/WAA-STEP5C-RUN1/marks.txt')), '');
        for (const n of [1, 2]) {
          c.plug(); await c.until(() => c.marks().includes(' viewing-start\n'), `on the dongle ${n}`);
          assert.ok(!oc.flag() && !oc.state().ocHostapd, 'its wireless is off meanwhile');
          c.unplug(); await c.until(() => c.ends().length === n, `end ${n}`);
          assert.ok(oc.flag() && oc.theirs() && oc.state().ocHostapd, 'and back afterwards'); assert.ok(!fs.existsSync(path.join(c.root, 'tmp/waa-oc-wireless.on')));
        }
        assert.deepEqual(c.ends(), Array(2).fill('ended: complete dongle-out restored'));
        const kit = path.join(c.D, 'kit'); assert.equal(digest(path.join(kit, 'bds.stock.xml')), digest(path.join(rootfs, 'jci/bds/BdsConfiguration.xml')), 'the kit holds the car\'s own settings');
        assert.match(fs.readFileSync(path.join(kit, 'BdsConfiguration.xml'), 'utf8'), /RoleSwitch="false"[\s\S]*name="AA"/); oc.off();
      }) } });
    has(r, ['open_connect=taken-over', 'open_connect_ap=off', 'bds_base=open-connect', 'open_connect_back=yes', 'result=complete', 'recovery=restored'], 'usbwifi-oc-switch');
    assert.deepEqual(order('usbwifi-oc-switch').filter(x => x !== 'bca'), Array(2).fill(['aapa:stock:no-oc-wireless', 'builtin-wifi-off', 'dongle-ap', 'bds', 'aapa:ours:no-oc-wireless', 'aapa:stock:oc-wireless', 'bds']).flat());
    ok('Open Connect\'s built-in Wi-Fi without the dongle, this mod with it: both ways, twice in one drive');
    }
    if (part('m')) {
    // A dongle whose driver does not start: Open Connect gets the wireless back.
    r = await runCase('usbwifi-oc-fail', { testCase: 'success', runDir: '1', expected: 'usbwifi-module', restartsAapa: 2, restartsBds: 1, env: rEnv,
      usbWifi: { insmod: 'fail', settings: 'touch = off\nlogs = on\n', resident: resident(async c => {
        const oc = ocOn(c, { ocHostapd: true }); fs.copyFileSync(path.join(c.root, 'jci/bds/BdsConfiguration.xml'), path.join(c.root, 'tmp/BdsConfiguration.xml'));
        c.plug(); await c.until(() => c.ends().length === 1, 'end'); assert.match(c.ends()[0], /^ended: usbwifi-module \S+ restored$/);
        assert.ok(oc.flag() && oc.theirs() && oc.state().ocHostapd, 'Open Connect runs again'); c.unplug(); oc.off();
      }) } });
    has(r, ['open_connect=taken-over', 'open_connect_back=yes', 'recovery=restored'], 'usbwifi-oc-fail');
    ok('Open Connect is on and the dongle does not start: its wireless comes back in the same drive');
    }
    if (part('l')) {
    r = await runCase('usbwifi-oc-early', { testCase: 'success', runDir: '1', restartsAapa: 3, restartsBds: 3, env: rEnv,
      usbWifi: { settings: 'touch = driving\nlogs = on\n', resident: early('in place', async c => {
        const oc = ocOn(c); fs.writeFileSync(path.join(oc.feature, 'wireless.on'), '1\n'); oc.set({ ocHostapd: true });
        c.go(); await c.until(() => /aapa=in-place/.test(c.E()), 'our library in place'); assert.match(c.E(), /^bds=open-connect$/m); assert.match(c.E(), /^oc=taken$/m); assert.ok(!oc.flag());
        c.startBds(); await pause(500); c.startAapa(); c.wifi(); await c.until(() => c.marks().includes(' viewing-start\n'), 'connected before Mazda has finished starting');
        assert.deepEqual([c.st().restartsAapa, c.st().restartsBds], [c.n0.restartsAapa, c.n0.restartsBds], 'nothing restarted'); assert.ok(oc.state().ocHostapd, 'its wireless CarPlay keeps its network');
        c.running(); await c.until(() => /running/.test(c.read(`${c.D}/boot.log`).split('early 1').pop()), 'counted as a good start'); await c.until(() => fs.existsSync(`${c.D}/try`), 'armed again');
        return () => { assert.ok(oc.flag() && oc.theirs(), 'back to Open Connect'); assert.equal(order('usbwifi-oc-early').slice(-2).join(), 'aapa:stock:oc-wireless,bds'); oc.off(); };
      }) } });
    has(r, ['early_aapa=1', 'early_bds=1', 'bds_base=open-connect', 'open_connect_ap=carplay', 'restart_order=none', 'restart1=not-needed', 'open_connect_back=yes', 'result=complete', 'recovery=restored'], 'usbwifi-oc-early');
    ok('Open Connect\'s wireless on and the dongle in from the start: taken over before Mazda starts Android Auto, nothing restarted');
    }
    // Every awkward moment of the switch: test-oc-switch.mjs.
    if (/^n/.test(process.env.WAA_TEST_PART || '')) await (await import('./test-oc-switch.mjs')).run({ runCase, rEnv, setState, qemu, rootfs, bb, only: process.env.WAA_TEST_PART.slice(2) });
    if (part('i')) {
    r = await runCase('usbwifi-early-net', { testCase: 'success', runDir: '1', restartsAapa: 3, restartsBds: 3, env: rEnv,
      usbWifi: { settings: 'touch = driving\nlogs = on\n', resident: early('in place', async c => {
        away(c); c.go(); await c.until(() => /aapa=in-place/.test(c.E()), 'both files in place'); c.up(31);
        c.startBds(); await pause(2500); assert.ok(!fs.existsSync(path.join(c.root, 'sys/module/8821au')), 'no driver before the firewall is up');
        network(c); c.up(33); await c.until(() => fs.existsSync(path.join(c.root, 'sys/class/net/waa0')), 'the dongle has its own name');
        assert.ok(fs.existsSync(`${c.D}/attempt`), 'boot.sh knows of the driver load'); assert.ok(!c.marks().includes(' boot-ready\n'));
        c.up(38); c.startAapa(); await c.until(() => c.marks().includes(' viewing-start\n'), 'connected before Mazda has its own Wi-Fi up');
        assert.ok(!fs.existsSync(W0(c)), 'wlan0 is still free for Mazda'); back(c); c.wifi();
        assert.deepEqual([c.st().restartsAapa, c.st().restartsBds], [c.n0.restartsAapa, c.n0.restartsBds], 'nothing restarted');
        c.unplug(); await pause(2500); c.plug(); await c.until(() => c.marks().includes(' ap-resumed\n'), 'off/on: the network comes back under the same name');
        c.running(); await c.until(() => /running/.test(c.read(`${c.D}/boot.log`).split('early 1').pop()), 'counted as a good start');
      }) } });
    has(r, ['early_aapa=1', 'early_bds=1', 'usbwifi_module=early', 'usbwifi_if=waa0', 'early_bds_since=[0-9]+', 'restart1=not-needed', 'result=complete', 'recovery=restored'], 'usbwifi-early-net');
    assert.deepEqual(loads('usbwifi-early-net').slice(-3).map(x => x.module), ['compat', 'cfg80211', '8821au'], 'the modules in the order they need each other');
    ok('Early start with the dongle before Mazda\'s own Wi-Fi: its own name, wlan0 stays free, nothing restarted, off/on works');
    }
    if (part('j')) {
    r = await runCase('usbwifi-early-nocfg', { testCase: 'success', runDir: '1', restartsAapa: 3, restartsBds: 3, env: { ...rEnv, STEP5C_CFG_FAIL: '1' },
      usbWifi: { settings: 'touch = off\nlogs = on\n', resident: early('in place', async c => {
        away(c); c.go(); await c.until(() => /aapa=in-place/.test(c.E()), 'both files in place'); c.startBds(); network(c); c.up(33); await pause(500); c.up(38); c.startAapa();
        await pause(3500); assert.ok(!c.marks().includes(' boot-ready\n') && !fs.existsSync(path.join(c.root, 'sys/module/8821au')), 'without the modules it waits for Mazda\'s Wi-Fi');
        back(c); c.wifi(); await c.until(() => c.marks().includes(' viewing-start\n'), 'connected the old way');
      }) } });
    has(r, ['usbwifi_module=loaded', 'usbwifi_if=wlan1', 'result=complete', 'recovery=restored'], 'usbwifi-early-nocfg');
    ok('Early start where the modules do not load early: it waits for Mazda\'s own Wi-Fi as before');
    }
    if (part('f')) {
    r = await runCase('usbwifi-early-late', { testCase: 'success', runDir: '1', restartsAapa: 4, restartsBds: 4, env: rEnv,
      usbWifi: { settings: 'touch = off\nlogs = on\n', resident: early('too late', async c => {
        c.startBds(); c.startAapa(); c.go(); await c.until(() => /aapa=restart/.test(c.E()), 'too late'); assert.match(c.E(), /bds=restart/);
        c.wifi(); await pause(3000); assert.deepEqual([c.st().restartsAapa, c.st().restartsBds], [c.n0.restartsAapa, c.n0.restartsBds], 'no restart while Mazda is starting');
        c.running(); await c.until(() => c.marks().includes(' viewing-start\n'), 'connected');
      }) } });
    has(r, ['early_aapa=0', 'early_bds=0', 'restart_order=bds-first', 'result=complete', 'recovery=restored'], 'usbwifi-early-late');
    ok('Early start that comes too late: both services are restarted once, after Mazda has finished starting');
    }
    if (part('g')) {
    r = await runCase('usbwifi-early-mixed', { testCase: 'success', runDir: '1', restartsAapa: 3, restartsBds: 4, env: rEnv,
      usbWifi: { settings: 'touch = off\nlogs = on\nvideo_fps = 60\n', resident: early('mixed', async c => {
        c.startBds(); c.go(); await c.until(() => /aapa=in-place/.test(c.E()), 'one in place'); assert.match(c.E(), /bds=restart/); c.startAapa(); c.wifi(); await pause(1500);
        c.running(); await c.until(() => c.marks().includes(' viewing-start\n'), 'connected');
        assert.equal(c.st().restartsAapa, c.n0.restartsAapa);
      }) } });
    has(r, ['early_aapa=1', 'early_bds=0', 'restart_order=bds-first', 'result=complete', 'recovery=restored'], 'usbwifi-early-mixed'); has(r, ['fps30_early=off', 'video_fps=60'], 'usbwifi-early-mixed');
    ok('Early start with only one file in time: only the other service is restarted');
    }
    if (part('h')) {
    r = await runCase('usbwifi-early-nudge', { testCase: 'early-nudge', runDir: '1', restartsAapa: 3, restartsBds: 4, env: rEnv,
      usbWifi: { settings: 'touch = off\nlogs = on\n', resident: early('nudge', async c => {
        c.go(); await c.until(() => /aapa=in-place/.test(c.E()), 'in place'); c.startBds(); c.startAapa(); c.wifi();
        await c.until(() => c.marks().includes(' bca-back\n'), 'ready for the phone'); c.running(); await pause(5000);
        assert.equal(c.st().restartsBds, c.n0.restartsBds, 'the phone gets time to call again'); c.up(100);
        await c.until(() => c.marks().includes(' viewing-start\n'), 'connected after one restart'); assert.equal(c.st().restartsBds, c.n0.restartsBds + 1); assert.match(c.marks(), / early-nudge\n/);
        await c.until(() => c.read(`${c.D}/early-bads`).trim() === '1', 'counted');
      }) } });
    has(r, ['early_aapa=1', 'early_bds=1', 'result=complete', 'recovery=restored'], 'usbwifi-early-nudge');
    ok('Early start, phone takes no answer: BDS is restarted exactly once and it connects; the start is counted');
    }
    if (part('d')) {
    // The driver unplugs the dongle to stop: the hold ends, and the whole
    // restore and save work with the interface gone.
    r = await runCase('usbwifi-pulled', { testCase: 'success', usbWifi: { pullDongle: true }, env: { WAA_QUIET_HOLD_SECS: '60', WAA_GONE_SECS: '2', WAA_RETURN_SECS: '2' } });
    has(r, ['aa_screen_leave=sent', 'done_ack=dongle-out', 'result=complete', 'recovery=restored'], 'usbwifi-pulled');
    savedOk('usbwifi-pulled');
    ok('USB Wi-Fi: unplugging the dongle mid-session ends the hold, restores stock and saves');

    r = await runCase('usbwifi-no5g', { testCase: 'success', usbWifi: { ap: 'no5g' } });
    has(r, ['ap_5g_fallback=yes', 'ap_channel=11', 'ap_bss=enabled', 'result=complete'], 'usbwifi-no5g');
    assert.ok(fs.existsSync(caseFile('usbwifi-no5g', 'root/tmp/mnt/sda1/WAA-STEP5C-RUN1/hostapd-5g.txt')), 'the 5 GHz refusal is saved');
    assert.deepEqual(caseCmds('usbwifi-no5g').filter(x => x.kind === 'dongle-ap').map(x => [x.hw, x.channel]),
      [['a', '36'], ['g', '11']]);
    ok('USB Wi-Fi: a refused 5 GHz AP falls back once to 2.4 GHz channel 11');

    r = await runCase('usbwifi-params', { testCase: 'success', usbWifi: { insmod: 'params' } });
    has(r, ['usbwifi_params=rejected', 'usbwifi_module=loaded', 'result=complete'], 'usbwifi-params');
    assert.deepEqual(caseCmds('usbwifi-params').filter(x => x.kind === 'module-load' && x.module === '8821au').map(x => x.args.length), [PARAMS.length, 0]);
    ok('USB Wi-Fi: rejected driver parameters retry the load without them');

    r = await runCase('usbwifi-insmod-fail', { testCase: 'success', usbWifi: { insmod: 'fail' },
      expected: 'usbwifi-module', restartsAapa: 0, restartsBds: 0 });
    has(r, ['usbwifi_module=fail:1'], 'usbwifi-insmod-fail');
    assert.ok(fs.existsSync(caseFile('usbwifi-insmod-fail', 'root/tmp/mnt/sda1/WAA-STEP5C-RUN1/usbwifi-kmsg.txt')));
    assert.ok(!caseCmds('usbwifi-insmod-fail').some(x => x.kind === 'dialog-open' && x.text.includes('Unplug the USB stick')),
      'usbwifi-insmod-fail: no swap prompt');
    savedOk('usbwifi-insmod-fail');
    ok('USB Wi-Fi: a driver that will not load stops before the swap and saves the reason');

    r = await runCase('usbwifi-no-dongle', { testCase: 'success', usbWifi: { dongle: false },
      expected: 'usbwifi-no-dongle', restartsAapa: 0, restartsBds: 0 });
    has(r, ['usbwifi_stick_left_s=[0-9]+', 'usbwifi_found_s=none'], 'usbwifi-no-dongle');
    savedOk('usbwifi-no-dongle');
    ok('USB Wi-Fi: no dongle within the wait ends the run and saves when the stick returns');

    // The stick does not come back in time: results stay in /tmp/waa-usb,
    // and the next stick insertion (phase A) saves them.
    r = await runCase('usbwifi-no-return', { testCase: 'success', usbWifi: { back: false } });
    has(r, ['result=complete'], 'usbwifi-no-return');
    assert.match(lastPopup('usbwifi-no-return'), /Results not saved: insert the stick before power-off/);
    const nrRoot = caseFile('usbwifi-no-return', 'root');
    const nrUsb = path.join(nrRoot, 'tmp/mnt/sda1');
    assert.ok(fs.existsSync(path.join(nrRoot, 'tmp/waa-usb/WAA-STEP5C-RUN1/report.txt')));
    assert.ok(!fs.existsSync(path.join(nrUsb, 'WAA-STEP5C-RUN1')));
    const again = spawnSync(qemu, ['-L', rootfs, bb, 'sh', path.join(nrUsb, 'install-patches.sh')], {
      env: { ...hostEnv, PATH: `${bin}:/usr/bin:/bin`, WAA_TEST_MODE: '1', WAA_ROOT: nrRoot, WAA_WAIT_SECS: '3',
        STEP5C_TEST_DIR: caseFile('usbwifi-no-return', ''), STEP5C_CASE: 'success', WAA_TEST_USBWIFI_FLOW: '1' },
      encoding: 'utf8', timeout: 60000 });
    assert.equal(again.status, 0, again.stderr);
    assert.ok(fs.existsSync(path.join(nrUsb, 'WAA-STEP5C-RUN1/report.txt')), 'usbwifi-no-return: saved on reinsertion');
    assert.ok(!fs.existsSync(path.join(nrRoot, 'tmp/waa-usb')), 'usbwifi-no-return: /tmp copy removed');
    assert.ok(caseCmds('usbwifi-no-return').some(x => x.kind === 'dialog-confirm' && x.text.includes('Saved 1 USB Wi-Fi result folder')));
    ok('USB Wi-Fi: results left on the car are saved by the next stick insertion');

    // A stick inserted while a dongle run holds the lock changes nothing.
    fs.mkdirSync(path.join(nrRoot, 'tmp/waa-step5c.lock'));
    const before = fs.readdirSync(nrUsb).sort().join();
    const locked = spawnSync(qemu, ['-L', rootfs, bb, 'sh', path.join(nrUsb, 'install-patches.sh')], {
      env: { ...hostEnv, PATH: `${bin}:/usr/bin:/bin`, WAA_TEST_MODE: '1', WAA_ROOT: nrRoot,
        STEP5C_TEST_DIR: caseFile('usbwifi-no-return', ''), STEP5C_CASE: 'success', WAA_TEST_USBWIFI_FLOW: '1' },
      encoding: 'utf8', timeout: 60000 });
    assert.equal(locked.status, 0, locked.stderr);
    assert.equal(fs.readdirSync(nrUsb).sort().join(), before);
    assert.ok(!fs.existsSync(path.join(nrRoot, 'tmp/waa-usb')));
    fs.rmdirSync(path.join(nrRoot, 'tmp/waa-step5c.lock'));
    ok('USB Wi-Fi: a stick inserted during a dongle run leaves it alone');

    }
    if (usbwifiOnly) {
      console.log(`# ${checks} USB Wi-Fi checks passed; artifacts: ${work}`);
      process.exit(0);
    }
  }

  // 1.0.68 hardware comparison (the stick's flags). Run this combination as
  // one case since the isolated flag tests won't catch interactions during
  // recovery. 1.0.68 drops WAA-FW-BCN: RUN206, RUN212 and RUN214 (all with
  // it) died in cleanup, RUN208 (without it) restored. A stale WAA-AA-AAC
  // stays next to WAA-AA-ADTS here, so the precedence is exercised too.
  const combined = !process.argv.includes('--stock-priority-only');
  const comparison = await runCase('stock-priority', {
    ...(combined ? { fps: 'combined-both', env: { STEP5C_FPS_LOG: '1', STEP5C_COMBINED: '1',
      STEP5C_COMBINED_MEDIA: 'AAC_LC_ADTS_48KHZ_2' } } : {}),
    testCase: 'success', firmware: '74.00.324A', apOfdm: true, channels: ['11'],
    aapPing: true, dscpOff: true, ethFlag: true, eth: 'cdc_ncm', ssh: 'good',
  });
  for (const line of ['shim_version=1.6.6', 'ap_dscp=off', 'bt_coex=kept', 'ap_rates=ofdm',
    'ap_channel_force=11', 'ap_fw_bcn=off', 'aap_timeouts_restore=ok',
    'session_connected=yes', 'recovery=restored'])
    assert.ok(comparison.split('\n').includes(line), line);
  assert.doesNotMatch(comparison, /^ap_fw_bcn_restore=/m);
  assert.doesNotMatch(fs.readFileSync(path.join(work, 'case-stock-priority/commands.jsonl'), 'utf8'), /"mangle"/);
  if (combined) {
    for (const line of ['aa_fps=30', 'aa_media=adts', 'attr_mount=combined', 'fps30=on', 'fps30_attr=fps30', 'fps30_offered=30'])
      assert.ok(comparison.split('\n').includes(line), line);
    ok('30 fps and AAC-LC ADTS in the same staged profile, ADTS over a stale WAA-AA-AAC');
  }
  if (process.argv.includes('--combined-only') || process.argv.includes('--stock-priority-only')) {
    console.log(`# ${checks} targeted checks passed`);
    process.exit(0);
  }

  // 1.0.59: WAA-FPS-30 (cases from the cloud branch, run in sequence here).
  {
    const etcSha = root => ['aap_system_attributes.xml', 'aap_system_attributes_UCP.xml']
      .map(f => createHash('sha256').update(fs.readFileSync(path.join(root, 'etc', f))).digest('hex'));
    let r = await runCase('fps30', { testCase: 'success', fps: 'stock', env: { STEP5C_FPS_LOG: '1' } });
    for (const line of ['fps30=on', 'fps30_attr=fps30', 'setattr_calls=1', 'setattr_first=before-start',
      'setattr_before_start=yes', 'fps30_res_fallback=0', 'fps30_sensor_fallback=0', 'fps30_invalid_fps=0',
      'fps30_invalid_par=0', 'fps30_offers=1', 'fps30_offered=30', 'result=complete', 'recovery=restored'])
      assert.match(r, new RegExp(`^${line}$`, 'm'), line);
    assert.equal(r.match(/^fps30=/gm).length, 1, 'fps30 once');
    const froot = path.join(work, 'case-fps30/root');
    assert.deepEqual(etcSha(froot), [
      'bc852037615dcb4e4eb24ab6f30a2e6f817fe00a22a2f767478b25f75b036812',
      '6a59ae58b903af4a943dfc2cd94560128b2d42f3d097c8c82d43b5d899c17063'], 'fps30: /etc untouched');
    assert.ok(!fs.existsSync(path.join(froot, 'tmp/waa-aawl')), 'fps30: copies removed with the workspace');
    const marks = fs.readFileSync(path.join(work, 'case-fps30/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    assert.ok(at('fps30-on') >= 0 && at('fps30-on') < at('bind-mounted'), `fps30: copies before the bind in:\n${marks}`);
    r = await runCase('fps30-edited', { testCase: 'success', fps: 'edited', env: { STEP5C_FPS_LOG: '1' } });
    for (const line of ['fps30=hash-mismatch', 'fps30_attr=stock', 'fps30_res_fallback=1', 'fps30_sensor_fallback=1',
      'fps30_offered=60', 'result=complete'])
      assert.match(r, new RegExp(`^${line}$`, 'm'), line);
    r = await runCase('fps30-wired', { testCase: 'wired', restartsBds: 0, wired: true, fps: 'stock' });
    assert.match(r, /^fps30=not-used$/m);
    assert.doesNotMatch(r, /^fps30_|^setattr_/m);
    r = await runCase('fps30-off', { testCase: 'success' });
    assert.doesNotMatch(r, /^fps30|^setattr_/m);
    ok('stick: WAA-FPS-30 writes hash-checked 30 fps copies; edited, wired and flagless runs leave it out');
  }

  let report = await runCase('success');
  for (const line of ['mode=wireless', 'aa_files=stock', 'maps_check=ok', 'aapa_root=yes', 'ap_bss=enabled',
    'restart1=ok', 'shim_loaded=yes', 'real_loaded=yes', 'shim_stable=yes', 'shim_version=1.6.6',
    'shim_load=ok', 'create_session_calls=1', 'create_session_last=0', 'wireless=enabled',
    'update_info=0', 'tcp_conn=yes', 'start_session=0', 'session_connected=yes',
    'hmi_mode=none', 'hmi_dbus=none', 'video_proj=on',
    'pre_saw_769=yes', 'pre_saw_770=yes', 'pre_trail=769-771-771-770', 'pre_dhcp=1',
    'pre_drops=770:1,768:-1,768:other', 'pre_drop_reason=bye-user-exit,failure,unmapped',
    'pre_info_responses=1', 'pre_associated=yes',
    'drops=770:1,768:-1,768:other', 'drop_reason=bye-user-exit,failure,unmapped',
    // Video-sink probe: last valid sample is recv=0 dialog=3 (No-Video-Sink
    // stall), the 4-digit/short/garbage vsink lines are rejected, and the
    // :5288 backlog is 0x8000 = 32 KiB. pre_ copies are flushed too.
    'vsink=0:2:3:2', 'vsink_dialog3=yes', 'vsink_recv1=no', 'recvq_kb=32',
    'pre_vsink=0:2:3:2', 'pre_vsink_dialog3=yes', 'pre_vsink_recv1=no', 'pre_recvq_kb=32',
    // Stream focus in arrival order (type:state:rc): audio, video NATIVE,
    // video PROJECTION, then a valid x:x:other counted as neither; the
    // malformed lines are dropped. The shim's answer is vfocus=proj.
    'sfs_video=yes', 'sfs_audio=yes', 'sfs_video_calls=2', 'sfs_audio_calls=1', 'vfocus=proj',
    'sfs_video_proj=yes', 'sfs_trail=1:0:0,0:8:0,0:7:0,x:x:other',
    'vstate_trail=0-1-3-4', 'sreq_trail=0:4,1:0,x:x', 'proj_trail=3,1,x', 'astate_trail=3:0',
    'err_trail=271:E_AAP_REQ_SET_STREAM_FOCUS,32/9:AAP_ERR_MD_STOPPED,5:-',
    'pre_sfs_video=yes', 'pre_sfs_audio=yes', 'pre_vfocus=proj',
    'pre_sfs_trail=1:0:0,0:8:0,0:7:0,x:x:other', 'pre_sreq_trail=0:4,1:0,x:x',
    'pre_err_trail=271:E_AAP_REQ_SET_STREAM_FOCUS,32/9:AAP_ERR_MD_STOPPED,5:-',
    'pre_vstate_trail=0-1-3-4',
    'done_ack=timer', 'viewing_secs=1', 'vprojection_replay=called', 'info_responses_sent=1', 'phone_joined=yes', 'dhcp_leases=1',
    'lease_max=1', 'udhcpd_alive=yes', 'final_associated=yes',
    'stream_req=no', 'projection=no', 'audio_state=no', 'ssh=no', 'ssh_fail=none',
    'cert_time_calls=0', 'cert_time_first=none', 'clock_at_start=unset',
    'cert_time_self=no', 'saw_0=no', 'saw_768=no', 'saw_769=yes',
    'saw_770=yes', 'saw_771=no', 'saw_other=no', 'state_trail=769-771-771-770',
    'wifi_signal_a=-57', 'wifi_signal_b=-59', 'wifi_tx_retries=4',
    'wifi_tx_failed=0', 'cpu_hold_pct=0', 'svc_cpu_pct=0',
    'ssh_exit=none', 'ssh_err_bytes=none',
    'aap_service_unchanged=yes', 'recovery=restored', 'ap_channel_force=none', 'ap_channel=11', 'ap_edca=default', 'ap_rates=default',
    // 1.0.58: no WAA-ETH-SSH, nothing Ethernet runs.
    'eth=off', 'eth_driver=none', 'eth_if=none', 'eth_modules=none', 'eth_fail=none', 'eth_ssh=no', 'eth_secs=none'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.match(report, /^joined_secs=[1-9][0-9]*$/m);
  assert.match(report, /^lease_first=[0-9]{1,3}$/m);
  // 1.0.57: an active station is never kicked; the phone's two status
  // frames reach the report as numbers (the port as big) after the
  // malformed line is dropped; hostapd's log leaves only as aliased,
  // allowlisted station decisions.
  for (const line of ['sta_kick=on', 'sta_kicks=0', 'sta_kick_trail=none', 'phone_frame_trail=7:f2=big:f3=0,6:f1=-2'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.match(fs.readFileSync(path.join(work, 'case-success/usb/WAA-STEP5C-RUN1/handshake-frames.txt'), 'utf8'),
    /^1 [0-9]{1,3}s id=7 size=15 f2=5277 f3=0\n1 [0-9]{1,3}s id=6 size=11 f1=-2\n$/);
  const hapdDebug = fs.readFileSync(path.join(work, 'case-success/usb/WAA-STEP5C-RUN1/hostapd-debug.txt'), 'utf8');
  const hapdOnce = [
    '3:20.200 authentication: STA=s1 auth_alg=0 auth_transaction=1 status_code=0 wep=0 seq_ctrl=0x10',
    '3:20.200 wlan0: STA s1 IEEE 802.11: authentication OK (open system)',
    '3:20.200 MLME-AUTHENTICATE.indication(s1, OPEN_SYSTEM)',
    '3:20.300 association request: STA=s1 capab_info=0x431 listen_interval=10 seq_ctrl=0x20',
    '3:20.300 wlan0: STA s1 IEEE 802.11: associated (aid 1)',
    '3:20.300 nl80211: NL80211_CMD_SET_STATION result: -17 (File exists)',
    '3:20.400 wlan0: STA s1 WPA: pairwise key handshake completed (RSN)',
    '3:20.500 wlan0: AP-STA-CONNECTED s1',
    '3:20.600 authentication: STA=s2 auth_alg=0 auth_transaction=1 status_code=1 wep=0 seq_ctrl=0x30',
    '3:20.700 deauthentication: STA=s1 reason_code=3',
    '3:20.700 MLME-DEAUTHENTICATE.indication(s1, 3) bcast',
    '4:20.800 Data frame from not associated STA s3'].join('\n') + '\n';
  assert.ok(hapdDebug.length > 0 && hapdDebug.split(hapdOnce).join('') === '', `hostapd-debug.txt: ${hapdDebug}`);
  assert.doesNotMatch(hapdDebug, /02:00|02-00|AA-test|synthetic|hexdump|PMK|ssid|interface state|random/i);
  // 1.0.45: one service-15 connection, answered in the watch loop; the
  // responder loop then had nothing to do. No CCA read in a
  // wireless run.
  for (const line of ['pty_events=1', 'late_pty_attempts=0', 'late_start_sent=0', 'late_info_responses=0'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.doesNotMatch(report, /^cca/m);
  assert.match(report, /^pre_joined_secs=[0-9]{1,3}$/m);
  assert.match(report, /^pre_lease_first=([0-9]{1,3}|none)$/m);
  assert.match(report, /^log_present=yes$/m);
  // Soft Gemini stays on by default (1.0.39); the boot gate is bracketed
  // by marks. The connected hold runs its full timer without a drop.
  for (const line of ['bt_coex_before=1', 'bt_coex=kept', 'viewed_secs=1', 'restore_restart=ok'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.doesNotMatch(report, /^bt_coex_restore=|^restore_old_/m);
  for (const line of ['post_watch_secs=0', 'post_watch_reason=none', 'post_watch_trigger=none'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  {
    const marks = fs.readFileSync(path.join(work, 'case-success/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    for (const [a, b] of [['boot-wait-start', 'boot-ready'], ['boot-ready', 'ap-ready']])
      assert.ok(at(a) >= 0 && at(a) < at(b), `success: ${a} before ${b} in:\n${marks}`);
    for (const name of ['coex-off', 'coex-restored', 'session-dropped', 'restore-restart-late'])
      assert.equal(at(name), -1, `success: no ${name} mark`);
  }
  const confirms = mode => fs.readFileSync(path.join(work, `case-${mode}`, 'commands.jsonl'), 'utf8')
    .trim().split('\n').filter(Boolean).map(JSON.parse)
    .filter(c => c.kind === 'dialog-confirm').map(c => c.text || '');
  {
    const dir = path.join(work, 'case-success');
    const cmds = fs.readFileSync(path.join(dir, 'commands.jsonl'), 'utf8')
      .trim().split('\n').filter(Boolean).map(JSON.parse);
    assert.ok(!cmds.some(c => c.kind === 'hmi-mode'),
      'success: no MDSettingModeData after CONNECTED');
    assert.ok(!cmds.some(c => (c.text || '').includes('should be on screen')),
      'success: no connected viewing popup');
    assert.ok(!confirms('success').some(t => t.includes('did not finish connecting')),
      'success: no stall text');
  }
  assert.match(report, /^log_wifi_start=[1-9][0-9]*$/m);
  assert.match(report, /^log_tcp_cb=[1-9][0-9]*$/m);
  assert.match(report, /^log_tcp_fwd=[1-9][0-9]*$/m);
  assert.match(report, /^log_reached_301=[1-9][0-9]*$/m);
  assert.match(report, /^log_reached_302=[1-9][0-9]*$/m);
  assert.match(report, /^log_tcp_server=[1-9][0-9]*$/m);
  for (const line of ['log_wrong_state=0', 'log_invalid_start=0', 'log_transport_err=0',
    'log_send_err=0', 'log_videoink=0', 'log_wifi_restart=0'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);

  report = await runCase('no-handshake', { expected: 'no-handshake' });
  assert.match(report, /^info_responses_sent=0$/m);
  assert.match(report, /^hmi_mode=none$/m);
  assert.match(report, /^hmi_dbus=none$/m);
  assert.match(report, /^video_proj=none$/m);
  assert.doesNotMatch(report, /^pre_trail=/m);
  assert.doesNotMatch(report, /^pre_drops=/m);
  assert.doesNotMatch(report, /^pre_vsink=/m);
  assert.match(report, /^drops=none$/m);
  assert.match(report, /^drop_reason=none$/m);
  // Never connected: no video-sink samples, so none without a false stall.
  assert.match(report, /^vsink=none$/m);
  assert.match(report, /^vsink_dialog3=no$/m);
  assert.match(report, /^vsink_recv1=no$/m);
  // No stream-focus grants and no injected video focus when never connected.
  assert.match(report, /^sfs_video=no$/m);
  assert.match(report, /^sfs_video_calls=0$/m);
  assert.match(report, /^vfocus=none$/m);
  for (const key of ['sfs_trail', 'vstate_trail', 'sreq_trail', 'proj_trail', 'astate_trail', 'err_trail'])
    assert.match(report, new RegExp(`^${key}=none$`, 'm'), key);
  assert.match(report, /^sfs_video_proj=no$/m);
  assert.match(report, /^joined_secs=0$/m);
  assert.match(report, /^lease_max=0$/m);
  assert.match(report, /^lease_first=none$/m);
  assert.match(report, /^udhcpd_alive=yes$/m);
  assert.match(report, /^final_associated=no$/m);
  assert.match(report, /^stream_req=no$/m);
  assert.match(report, /^projection=no$/m);
  assert.match(report, /^audio_state=no$/m);
  assert.match(report, /^log_present=no$/m);
  for (const line of ['log_wifi_start=0', 'log_tcp_cb=0', 'log_tcp_fwd=0',
    'log_reached_301=0', 'log_reached_302=0', 'log_wrong_state=0',
    'log_invalid_start=0', 'log_transport_err=0', 'log_send_err=0',
    'log_videoink=0', 'log_wifi_restart=0', 'log_tcp_server=0'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  report = await runCase('no-update', { expected: 'no-update' });
  assert.match(report, /^update_info=260$/m);
  // A 2 s window: with 1 s, the clock can pass the deadline during the
  // post-watch-start mark's sync under qemu load, and the loop never runs.
  report = await runCase('no-tcp', { expected: 'no-tcp', env: { WAA_POST_WATCH_SECS: '2' } });
  assert.match(report, /^update_info=0$/m);
  assert.match(report, /^tcp_conn=no$/m);
  // The :5288 socket (ESTABLISHED in the static /proc/net/tcp) opens the
  // post-watch window; no shim line follows, so it ends.
  for (const line of ['post_watch_trigger=socket', 'post_watch_reason=ended', 'post_watch_secs=[1-9]'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.match(report, /^hmi_dbus=none$/m);
  assert.doesNotMatch(report, /^pre_trail=/m);
  assert.doesNotMatch(report, /^pre_drops=/m);
  assert.match(report, /^drops=none$/m);
  // No disconnect is ever logged, so the closing pass is end.
  for (const line of ['fw_stats_pre=ok', 'fw_stats_drop=none', 'fw_stats_end=ok'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.match(fs.readFileSync(path.join(work, 'case-no-tcp/usb/WAA-STEP5C-RUN1/fw-stats.txt'), 'utf8'),
    /^pre .* st=ok .*\nend .* st=ok .* event_tx_stuck=3 /);
  report = await runCase('start-fail', { expected: 'start-failed' });
  assert.match(report, /^start_session=295$/m);
  report = await runCase('start-no-connect', { expected: 'complete' });
  assert.match(report, /^start_session=0$/m);
  assert.match(report, /^session_connecting=yes$/m);
  assert.match(report, /^session_connected=no$/m);
  assert.match(report, /^hmi_mode=none$/m);
  assert.match(report, /^hmi_dbus=none$/m);
  assert.match(report, /^video_proj=none$/m);
  assert.match(report, /^pre_saw_769=yes$/m);
  assert.match(report, /^pre_saw_770=no$/m);
  assert.match(report, /^pre_trail=768-769-769-768$/m);
  assert.match(report, /^pre_drops=769:274$/m);
  assert.match(report, /^pre_drop_reason=ssl-auth$/m);
  assert.match(report, /^pre_dhcp=1$/m);
  assert.match(report, /^pre_info_responses=1$/m);
  assert.match(report, /^pre_associated=yes$/m);
  assert.match(report, /^saw_769=yes$/m);
  assert.match(report, /^saw_770=no$/m);
  assert.match(report, /^state_trail=768-769-769-768$/m);
  assert.match(report, /^drops=769:274$/m);
  assert.match(report, /^drop_reason=ssl-auth$/m);
  // 0x302 never reached, so no video-sink samples, flushed as none.
  assert.match(report, /^pre_vsink=none$/m);
  assert.match(report, /^pre_vsink_dialog3=no$/m);
  assert.match(report, /^vsink=none$/m);
  assert.match(report, /^sfs_video=no$/m);
  assert.match(report, /^vfocus=none$/m);
  assert.match(report, /^done_ack=done$/m);
  assert.match(report, /^log_reached_301=[1-9][0-9]*$/m);
  assert.match(report, /^log_reached_302=0$/m);
  assert.ok(confirms('start-no-connect').some(t => t.includes('did not finish connecting')),
    'start-no-connect: stall hold text');
  assert.ok(!confirms('start-no-connect').some(t => t.includes('should be on screen')),
    'start-no-connect: no connected hold text');
  // RUN99: when the watch ended the only sign of the phone was a :5288
  // socket seen half-open in earlier link samples (gone at the deadline).
  // The window must open on that, and start_session=0 arriving inside it
  // must start the session (1.0.40 had neither).
  report = await runCase('late-session', { env: { WAA_POST_WATCH_SECS: '20' } });
  for (const line of ['post_watch_trigger=socket', 'post_watch_reason=connected', 'tcp_conn=yes',
    'start_session=0', 'session_connecting=yes', 'session_connected=yes', 'done_ack=timer'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.match(report, /^post_watch_secs=([1-9]|1[0-9])$/m);
  {
    const marks = fs.readFileSync(path.join(work, 'case-late-session/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    for (const [a, b] of [['post-watch-start', 'wireless-complete'], ['wireless-complete', 'post-watch-end'],
      ['post-watch-end', 'session-connected'], ['session-connected', 'viewing-start']])
      assert.ok(at(a) >= 0 && at(a) < at(b), `late-session: ${a} before ${b} in:\n${marks}`);
    assert.equal(marks.split(' wireless-complete\n').length - 1, 1, 'late-session: wireless-complete once');
    const samples = fs.readFileSync(path.join(work, 'case-late-session/usb/WAA-STEP5C-RUN1/link-samples.txt'), 'utf8');
    assert.match(samples, / tcp=synrecv tcp_n=1 /);
    assert.match(samples, / tcp=none tcp_n=0 /);
  }

  // SSH hold: success behavior with a valid opt-in key. The hold replaces
  // the DONE prompt; sshd serves the stall, then everything restores.
  report = await runCase('ssh-hold', { testCase: 'success', ssh: 'good' });
  assert.match(report, /^ssh=hold$/m);
  const audioSamples = fs.readFileSync(path.join(work, 'case-ssh-hold/usb/WAA-STEP5C-RUN1/audio-samples.txt'), 'utf8');
  assert.match(audioSamples, /recvq_kb=32/);
  assert.match(audioSamples, /pcm_statuses=1 pcm_running=0 pcm_xrun=1/);
  assert.doesNotMatch(audioSamples, /owner|12345678|02:00/);
  const connectionSamples = fs.readFileSync(path.join(work, 'case-ssh-hold/usb/WAA-STEP5C-RUN1/connection-samples.txt'), 'utf8');
  assert.match(connectionSamples, /ap=enabled associated=yes session_trail=/);
  assert.match(connectionSamples, /ap=enabled associated=no session_trail=/);
  assert.doesNotMatch(connectionSamples, /02:00|ssid|passphrase|owner|[0-9]{4,}/);
  // Wi-Fi link diagnostics (1.0.38): iw answer state, interface mode and
  // channel, hostapd's station flags, kernel-log token growth, and the
  // hostapd_cli -a event file. Fixed tokens and capped integers only.
  const runDir = path.join(work, 'case-ssh-hold/usb/WAA-STEP5C-RUN1');
  const wifiSamples = fs.readFileSync(path.join(runDir, 'wifi-samples.txt'), 'utf8');
  const kmsgRe = '(none|err:[0-9a-z]{1,4},warn:[0-9a-z]{1,4},recov:[0-9a-z]{1,4},boot:[0-9a-z]{1,4},' +
    'stuck:[0-9a-z]{1,4},wdog:[0-9a-z]{1,4},hlid:[0-9a-z]{1,4},elp:[0-9a-z]{1,4},bt:[0-9a-z]{1,4})';
  const wifiLine = new RegExp('^[0-9]{1,3}:[0-9]{1,2} iw=(ok|empty|timeout|error|none) ' +
    'if=(ap|managed|other|unknown) ch=([0-9]{1,3}|none) sta_n=([0-9]{1,3}|none|unknown) ' +
    'sta=(none|unknown|auth|auth\\+assoc|auth\\+assoc\\+authorized|assoc|assoc\\+authorized|authorized|auth\\+authorized) ' +
    `inactive_s=([0-9]{1,3}|none) conn_s=([0-9]{1,3}|none) kmsg=${kmsgRe}$`);
  for (const line of wifiSamples.trim().split('\n')) assert.match(line, wifiLine);
  assert.match(wifiSamples, / iw=ok if=ap ch=none sta_n=1 sta=auth\+assoc\+authorized inactive_s=2 conn_s=42 /);
  assert.match(wifiSamples, / sta_n=0 sta=none inactive_s=none conn_s=none /);
  assert.match(wifiSamples, /kmsg=err:1,warn:0,recov:1,boot:1,stuck:1,wdog:0,hlid:0,elp:0,bt:0$/m);
  assert.doesNotMatch(wifiSamples, /02:00|AA-test|ssid|Rev|[0-9]{4,}/);
  const hapdEvents = fs.readFileSync(path.join(runDir, 'hostapd-events.txt'), 'utf8');
  for (const line of hapdEvents.trim().split('\n'))
    assert.match(line, /^[0-9]{1,3}:[0-9]{1,2} (AP-STA-CONNECTED|AP-STA-POSSIBLE-PSK-MISMATCH)$/);
  assert.match(hapdEvents, / AP-STA-CONNECTED$/m);
  assert.doesNotMatch(hapdEvents, /SECRET|02:00/);
  // Transmit-path samples (1.0.38): once a second, socket queues, TCP and
  // netdev counters, the qdisc, wl12xx driver_state and the BT UART counters.
  const linkSamples = fs.readFileSync(path.join(runDir, 'link-samples.txt'), 'utf8');
  const n3 = '(-?[0-9]{1,3}|none)';
  const ac = '(-?[0-9]{1,3}(/-?[0-9]{1,3}){3}|none)';
  const linkLine = new RegExp('^[0-9]{1,3}:[0-9]{1,2} ' +
    'tcp=(est|synsent|synrecv|finwait1|finwait2|timewait|close|closewait|lastack|closing|other|none) ' +
    `tcp_n=${n3} txq_b=${n3} txq_kb=${n3} rxq_kb=${n3} tmr=${n3} rto=${n3} ` +
    `seg_in=${n3} seg_out=${n3} seg_retx=${n3} dev_tx=${n3} dev_rx=${n3} dev_txdrop=${n3} dev_txerr=${n3} ` +
    `q=(ok|none|busy) q_backlog=${n3} q_drop=${n3} q_requeue=${n3} ` +
    `drv=(ok|none|busy) drv_txq=${n3} drv_blocks=${n3} drv_alloc=${n3} drv_frames=${n3} drv_queued=${n3} ` +
    `drv_sent=${n3} drv_done=${n3} drv_sg=${n3} drv_ch=${n3} ` +
    `drv_power=${n3} drv_ba_support=${n3} drv_ba_allowed=${n3} drv_retry=${n3} drv_failed=${n3} ` +
    `drv_fw_ps=${n3} drv_ps=${n3} drv_pkts=${n3} drv_sched=${n3} drv_pkts_ac=${ac} drv_queued_ac=${ac} ` +
    `irq_wl=${n3} irq_sdio=${n3} drv_rx=${n3} drv_freed=${n3} drv_flags=(none|0|(b[0-9]{1,2}){1,32}) ` +
    `drv_noise=(none|-?[0-9]{1,3}) sta_n=${n3} sta_ps=${n3} sta_ps_drv=${n3} sta_buf=${n3} sta_listen=${n3} sta_retry=${n3} sta_failed=${n3} sta_filtered=${n3} ` +
    `sta_ht=${n3} sta_ba_rx=${n3} sta_ba_tx=${n3} bt=(ok|none|busy) bt_tx_kb=${n3} bt_rx_kb=${n3} bt_oe=${n3}$`);
  const linkLines = linkSamples.trim().split('\n');
  assert.ok(linkLines.length >= 2, linkSamples);
  for (const line of linkLines) assert.match(line, linkLine);
  assert.match(linkSamples, / tcp=est tcp_n=1 txq_b=999 txq_kb=1 rxq_kb=32 tmr=1 rto=2 /);
  assert.match(linkLines[0], / seg_in=none seg_out=none seg_retx=none dev_tx=none .* q_drop=none .* bt_tx_kb=none /);
  assert.match(linkSamples, new RegExp(' seg_in=20 seg_out=15 seg_retx=3 dev_tx=0 dev_rx=0 dev_txdrop=0 dev_txerr=0 ' +
    'q=ok q_backlog=3 q_drop=2 q_requeue=1 drv=ok drv_txq=5 drv_blocks=120 drv_alloc=3 drv_frames=2 drv_queued=10 ' +
    'drv_sent=7 drv_done=5 drv_sg=1 drv_ch=6 drv_power=18 drv_ba_support=1 drv_ba_allowed=0 drv_retry=9 drv_failed=2 ' +
    'drv_fw_ps=0 drv_ps=0 drv_pkts=12 drv_sched=0 drv_pkts_ac=9/1/0/2 drv_queued_ac=1/2/3/4 ' +
    'irq_wl=25 irq_sdio=300 drv_rx=11 drv_freed=6 drv_flags=b2b4b5b9b12 drv_noise=-87 sta_n=1 sta_ps=1 sta_ps_drv=1 sta_buf=10 sta_listen=none sta_retry=4 sta_failed=1 sta_filtered=3 ' +
    'sta_ht=0 sta_ba_rx=0 sta_ba_tx=0 bt=ok bt_tx_kb=2 bt_rx_kb=40 bt_oe=[01]$', 'm'));
  assert.match(linkLines[0], / drv_retry=none drv_failed=none /);
  // The stall samples: 16 frames in flight with two dozing links.
  assert.match(linkSamples, / drv_frames=16 .* drv_fw_ps=2 drv_ps=1 drv_pkts=12 drv_sched=0 /);
  assert.match(linkLines[0], / sta_retry=none sta_failed=none sta_filtered=none /);
  assert.doesNotMatch(linkSamples, /AA-SECRET|ssid|Rev|02:00|mmio|irq:|0x|[0-9]{4,}/);
  assert.match(linkLines[0], / irq_wl=none irq_sdio=none drv_rx=none drv_freed=none drv_flags=b2b4b5b9b12 drv_noise=-87 /);
  // 1.0.43: the interrupt setup, once per run.
  for (const line of ['wl_sdio_host=mmc1', 'wl_irq_trigger=level', 'wl_irq_line=found',
    'wl_noise_min=-87', 'wl_noise_max=-87', 'wl_noise_n=[1-9][0-9]*'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  const holdCommands = fs.readFileSync(path.join(work, 'case-ssh-hold/commands.jsonl'), 'utf8')
    .trim().split('\n').filter(Boolean).map(JSON.parse);
  assert.equal(holdCommands.filter(c => c.kind === 'mount-debugfs').length, 1, 'debugfs mounted once');
  assert.equal(holdCommands.filter(c => c.kind === 'umount-debugfs').length, 1, 'debugfs unmounted');
  assert.match(report, /^link_dbg=mounted$/m);
  assert.match(report, /^link_samples=[1-9][0-9]{0,2}$/m);
  assert.match(report, /^link_busy=0$/m);
  assert.match(report, /^link_drv_ok=[1-9][0-9]{0,2}$/m);
  assert.match(report, /^link_txq_b_max=999$/m);
  assert.match(report, /^link_rto_max=2$/m);
  assert.match(report, /^link_q_backlog_max=3$/m);
  assert.match(report, /^link_drv_txq_max=5$/m);
  assert.match(report, /^link_drv_frames_max=16$/m);
  {
    const at16 = Number(/^link_at16=([0-9]+)$/m.exec(report)?.[1]);
    assert.ok(at16 >= 1, 'link_at16 counts the stall samples');
    assert.match(report, new RegExp(`^link_at16_fw_ps=${at16}$`, 'm'));
    assert.match(report, new RegExp(`^link_fw_ps_samples=${at16}$`, 'm'));
    // Per access category (BE/BK/VI/VO): the double holds 9/1/0/2 in
    // firmware and queues 1/2/3/4 in every sample.
    assert.match(report, new RegExp(`^link_at16_pkts_ac=${at16}/${at16}/0/${at16}$`, 'm'));
  }
  assert.match(report, /^link_pkts_ac_max=9\/1\/0\/2$/m);
  assert.match(report, /^link_queued_ac_max=1\/2\/3\/4$/m);
  // Firmware statistics: pre after AP up, then drop (the success shim
  // logs disconnects), so no end pass. Counters are scaled; the malformed,
  // two-field and out-of-group files never reach the USB.
  {
    const runDir = path.join(work, 'case-ssh-hold/usb/WAA-STEP5C-RUN1');
    const fwLines = fs.readFileSync(path.join(runDir, 'fw-stats.txt'), 'utf8').trim().split('\n');
    assert.deepEqual(fwLines.map(line => line.split(' ')[0]), ['pre', 'drop']);
    for (const line of fwLines) assert.match(line, new RegExp(' st=ok sta_n=1 drv_frames=(2|16) ' +
      'dma_tx_requested=1k event_tx_stuck=3 isr_irqs=4g isr_tx_procs=999 ps_pspoll_timeouts=0 ' +
      'ps_pspoll_utilization=12k rx_out_of_mem=2m tx_internal_desc_overflow=0$'));
    assert.doesNotMatch(fwLines.join('\n'), /aes_encrypt_fail|wep_packets|SECRET/);
    for (const line of ['fw_stats_pre=ok', 'fw_stats_drop=ok', 'fw_stats_end=none'])
      assert.match(report, new RegExp(`^${line}$`, 'm'), line);
    const marks = fs.readFileSync(path.join(runDir, 'marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    assert.ok(at('fw-stats-pre') < at('copy-ready') && at('copy-ready') < at('fw-stats-drop'),
      `ssh-hold: pre before the shim, drop after it in:\n${marks}`);
    assert.equal(at('fw-stats-end'), -1);
  }
  assert.match(report, /^link_drv_fw_ps_max=2$/m);
  assert.match(report, /^link_drv_ps_max=1$/m);
  assert.match(report, /^link_drv_pkts_max=12$/m);
  assert.match(report, /^link_drv_sched_max=0$/m);
  assert.match(report, /^link_drv_blocks_min=120$/m);
  assert.match(report, /^link_drv_ch=6$/m);
  assert.match(report, /^link_drv_sg_max=1$/m);
  assert.match(report, /^ap_mode=n$/m);
  assert.match(report, /^link_drv_power_max=18$/m);
  assert.match(report, /^link_drv_ba_allowed_max=0$/m);
  assert.match(report, /^link_sta_ps_max=1$/m);
  assert.match(report, /^link_sta_buf_max=10$/m);
  assert.match(report, /^link_sta_ht_max=0$/m);
  assert.match(report, /^link_sta_ba_tx_max=0$/m);
  // Delta keys need two samples before the summary is written.
  assert.match(report, /^link_bt_rx_kb_max=(40|none)$/m);
  assert.match(report, /^link_seg_retx_sum=([0-9]{1,3}|none)$/m);
  assert.match(report, /^hapd_mon_starts=1$/m);
  assert.match(report, /^hapd_connected=1$/m);
  assert.match(report, /^hapd_psk_mismatch=1$/m);
  assert.match(report, /^hapd_disconnected=0$/m);
  assert.match(report, /^wifi_iw_timeouts=0$/m);
  assert.match(report, /^wifi_unauthorized=0$/m);
  assert.match(report, /^wifi_if_not_ap=0$/m);
  assert.match(report, /^wifi_kmsg_last=err:1,warn:0,recov:1,boot:1,stuck:1,wdog:0,hlid:0,elp:0,bt:0$/m);
  assert.match(report, /^ssh_fail=none$/m);
  assert.match(report, /^done_ack=timer$/m);
  assert.match(report, /^session_connected=yes$/m);
  assert.match(report, /^hmi_mode=none$/m);
  assert.match(report, /^hmi_dbus=none$/m);
  assert.match(report, /^video_proj=on$/m);
  assert.match(report, /^vsink=0:2:3:2$/m);
  assert.match(report, /^vsink_dialog3=yes$/m);
  assert.match(report, /^recvq_kb=32$/m);
  assert.match(report, /^pre_saw_770=yes$/m);
  assert.match(report, /^recovery=restored$/m);
  assert.doesNotMatch(report, /ssh-ed25519|AAAAC3|test@waa/);
  {
    const dir = path.join(work, 'case-ssh-hold');
    const marks = fs.readFileSync(path.join(dir, 'usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    for (const [a, b] of [['bds-ready', 'ssh-ready'], ['ssh-ready', 'cleanup-start'],
      ['cleanup-start', 'ssh-stopped'], ['ssh-stopped', 'ap-stopped']])
      assert.ok(at(a) >= 0 && at(a) < at(b), `ssh-hold: ${a} before ${b} in:\n${marks}`);
    const cmds = fs.readFileSync(path.join(dir, 'commands.jsonl'), 'utf8')
      .trim().split('\n').filter(Boolean).map(JSON.parse);
    const ipt = cmds.filter(c => c.kind === 'iptables');
    const has = (op, port) => ipt.some(c => c.args[0] === op && JSON.stringify(c.args).includes(port));
    assert.ok(has('-I', '36001'), 'ssh-hold: 36001 ACCEPT added');
    assert.ok(has('-I', '5288'), 'ssh-hold: 5288 ACCEPT added');
    assert.ok(has('-D', '36001'), 'ssh-hold: 36001 ACCEPT removed');
    assert.ok(has('-D', '5288'), 'ssh-hold: 5288 ACCEPT removed');
    assert.ok(cmds.some(c => c.kind === 'sshd-start'), 'ssh-hold: sshd started');
    assert.ok(cmds.some(c => c.kind === 'sshd-start' && c.hostKey), 'ssh-hold: sshd serves the fresh host key');
    assert.ok(cmds.some(c => c.kind === 'keygen'), 'ssh-hold: host key generated');
  }
  // SSH hold requested but the daemon dies at startup (car RUN30): the run
  // must still hold the DONE viewing window instead of restoring at once,
  // and the death must land on a telling token (bind-fail here).
  report = await runCase('ssh-hold-fail', { testCase: 'success', ssh: 'good', sshdFail: true });
  assert.match(report, /^ssh=failed$/m);
  assert.match(report, /^ssh_fail=bind-fail$/m);
  assert.match(report, /^ssh_exit=255$/m);
  assert.match(report, /^ssh_err_bytes=[1-9][0-9]*$/m);
  assert.match(report, /^done_ack=timer$/m);
  assert.match(report, /^session_connected=yes$/m);
  assert.match(report, /^recovery=restored$/m);
  for (const mode of ['success', 'ssh-hold', 'ssh-hold-fail']) {
    const dir = path.join(work, `case-${mode}`);
    const marks = fs.readFileSync(path.join(dir, 'usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const stamp = name => Number(new RegExp(`^(\\d+) ${name}$`, 'm').exec(marks)?.[1]);
    assert.ok(stamp('viewing-end') - stamp('viewing-start') >= 1, `${mode}: timed viewing window`);
    assert.ok(stamp('cleanup-start') >= stamp('viewing-end'), `${mode}: cleanup after viewing`);
    assert.ok(!confirms(mode).some(t => /should be on screen|Press DONE/.test(t)), `${mode}: no viewing confirmation`);
  }
  // Car RUN44/RUN48: SSH hold after a 0x301 fallback. The prompt must say
  // the phone did not connect, and the reason must already be on the stick
  // before the prompt opens.
  report = await runCase('ssh-hold-stall', { testCase: 'start-no-connect', ssh: 'good' });
  assert.match(report, /^ssh=hold$/m);
  assert.match(report, /^session_connected=no$/m);
  assert.match(report, /^pre_drops=769:274$/m);
  assert.match(report, /^pre_drop_reason=ssl-auth$/m);
  assert.match(report, /^wifi_signal_a=-57$/m);
  assert.match(report, /^recovery=restored$/m);
  assert.ok(report.indexOf('pre_drops=') < report.indexOf('wifi_signal_a='), 'ssh-hold-stall: reason flushed before the hold opens');
  assert.ok(confirms('ssh-hold-stall').some(t => t.includes('did not finish connecting') && t.includes('SSH is up')),
    'ssh-hold-stall: stall hold text');
  await runCase('ssh-badkey', {
    expected: 'ssh-key', code: 1, restartsAapa: 0, restartsBds: 0,
    testCase: 'success', ssh: 'bad',
  });

  // ---- 1.0.58: SSH over USB Ethernet ----
  const caseCmds = mode => fs.readFileSync(path.join(work, `case-${mode}`, 'commands.jsonl'), 'utf8')
    .trim().split('\n').filter(Boolean).map(JSON.parse);
  const caseMarks = mode => fs.readFileSync(path.join(work, `case-${mode}`, 'usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
  const inOrder = (mode, names) => {
    const marks = caseMarks(mode);
    const at = name => marks.indexOf(` ${name}\n`);
    for (let i = 1; i < names.length; i++)
      assert.ok(at(names[i - 1]) >= 0 && at(names[i - 1]) < at(names[i]), `${mode}: ${names[i - 1]} before ${names[i]} in:\n${marks}`);
  };
  const ethRule = c => c.args.slice(c.args.indexOf('-i')).join(' ') ===
    '-i eth1 -d 192.168.77.1 -p tcp --dport 36001 -j ACCEPT' && c.args[1] === 'INPUT';
  // Flag absent (key present): byte-for-byte 1.0.57, only the AP sshd.
  for (const mode of ['success', 'ssh-hold']) {
    const cmds = caseCmds(mode);
    // 1.0.60: the DSCP netfilter modules are not Ethernet.
    const ethCmd = c => ['insmod', 'eth-alias', 'eth-firewall-add'].includes(c.kind) &&
      !(c.kind === 'insmod' && /\/kernel\/net\/(ipv4\/)?netfilter\//.test(c.args[0] || ''));
    assert.ok(!cmds.some(ethCmd), `${mode}: nothing Ethernet`);
    assert.ok(!cmds.some(c => c.kind === 'sshd-start' && c.listen === '192.168.77.1'), `${mode}: no Ethernet sshd`);
    assert.ok(!confirms(mode).some(t => t.includes('Hold SSH over Ethernet')), `${mode}: no Ethernet hold offered`);
    assert.equal(caseMarks(mode).indexOf(' eth-'), -1, `${mode}: no Ethernet marks`);
  }
  assert.match(report, /^eth=off$/m);
  // An asix adapter in the stock boot state (usbnet/asix loaded, eth1 up
  // with the stock DHCP loop's address): only cdc_ether is loaded, the
  // alias goes on eth1, the link stays up afterwards. Ethernet SSH is up
  // before the first question and through the AA test, the viewing window
  // (the AP hold's own sshd runs beside it) and the whole restore.
  report = await runCase('eth-asix', { testCase: 'success', ssh: 'good', ethFlag: true, eth: 'asix', ethPreload: true });
  for (const line of ['eth=up', 'eth_driver=asix', 'eth_if=eth1', 'eth_modules=usbnet:have,asix:have,cdc_ether:ok',
    'eth_fail=none', 'eth_ssh=ready', 'ssh=hold', 'session_connected=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.match(report, /^eth_secs=[0-9]{1,2}$/m);
  assert.ok(report.indexOf('eth_ssh=ready') < report.indexOf('mode=wireless'), 'eth-asix: Ethernet keys before the mode');
  {
    const cmds = caseCmds('eth-asix');
    assert.deepEqual(cmds.filter(c => c.kind === 'module-load' && !['iptable_mangle', 'xt_DSCP', 'xt_length'].includes(c.module)).map(c => c.module), ['cdc_ether']);
    assert.ok(cmds.some(c => c.kind === 'eth-alias' && c.dev === 'eth1' && c.addr === '192.168.77.1' && c.mask === '255.255.255.0'));
    assert.ok(!cmds.some(c => c.kind === 'eth-link-up' || c.kind === 'eth-link-down'), 'eth-asix: the stock link state is kept');
    assert.ok(cmds.some(c => c.kind === 'eth-alias-down' && c.dev === 'eth1'));
    assert.ok(cmds.some(c => c.kind === 'iptables' && c.args[0] === '-I' && ethRule(c)), 'eth-asix: rule added');
    assert.ok(cmds.some(c => c.kind === 'iptables' && c.args[0] === '-D' && ethRule(c)), 'eth-asix: rule removed');
    const ethSshd = cmds.filter(c => c.kind === 'sshd-start' && c.listen === '192.168.77.1');
    assert.equal(ethSshd.length, 1);
    assert.ok(ethSshd[0].hostKey && ethSshd[0].clientAlive, 'eth-asix: fresh host key, client-alive');
    assert.ok(cmds.some(c => c.kind === 'sshd-start' && c.listen === '192.168.53.1'), 'eth-asix: AP sshd too');
    for (const c of cmds.filter(c => c.kind === 'sshd-start'))
      assert.equal(c.keys, 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOM1234synthetickeyfortestsonly9876 test@waa\n',
        `eth-asix: only the stick's own key is accepted on ${c.listen}`);
    assert.ok(cmds.findIndex(c => c.kind === 'sshd-start' && c.listen === '192.168.77.1') <
      cmds.findIndex(c => c.kind === 'hostapd'), 'eth-asix: Ethernet sshd before the AP');
    assert.ok(!confirms('eth-asix').some(t => t.includes('Hold SSH over Ethernet')), 'eth-asix: RUN skips the hold question');
    inOrder('eth-asix', ['boot-ready', 'eth-start', 'eth-ssh-ready', 'ap-ready', 'bds-ready', 'ssh-ready',
      'cleanup-start', 'ssh-stopped', 'ap-stopped', 'bds-restored', 'eth-stopped', 'finish']);
  }
  // A cdc_ncm-only adapter in the wired mode, nothing preloaded: all four
  // modules in order (cdc_ncm only after the first wait finds nothing), the
  // link brought up and taken down again. The hold is offered and declined.
  report = await runCase('eth-ncm-wired', { testCase: 'wired', restartsBds: 0, wired: true, ssh: 'good', ethFlag: true, eth: 'cdc_ncm' });
  for (const line of ['mode=wired', 'eth=up', 'eth_driver=cdc_ncm', 'eth_if=eth1',
    'eth_modules=usbnet:ok,asix:ok,cdc_ether:ok,cdc_ncm:ok', 'eth_fail=none', 'eth_ssh=ready', 'result=complete'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  {
    const cmds = caseCmds('eth-ncm-wired');
    assert.deepEqual(cmds.filter(c => c.kind === 'module-load' && !['iptable_mangle', 'xt_DSCP', 'xt_length'].includes(c.module)).map(c => c.module), ['usbnet', 'asix', 'cdc_ether', 'cdc_ncm']);
    const up = cmds.findIndex(c => c.kind === 'eth-link-up');
    assert.ok(up >= 0 && up < cmds.findIndex(c => c.kind === 'eth-alias'), 'eth-ncm-wired: link up before the address');
    assert.ok(cmds.findIndex(c => c.kind === 'eth-alias-down') < cmds.findIndex(c => c.kind === 'eth-link-down'),
      'eth-ncm-wired: address removed, then the link down');
    assert.ok(confirms('eth-ncm-wired').some(t => t.includes('Hold SSH over Ethernet')), 'eth-ncm-wired: hold offered');
    inOrder('eth-ncm-wired', ['eth-ssh-ready', 'wired-ready', 'cleanup-start', 'session-settled', 'eth-stopped', 'finish']);
  }
  // No adapter and a failed insmod: reported, and the AA run carries on.
  // The fec-owned eth0 is never taken.
  report = await runCase('eth-none', { testCase: 'success', ssh: 'good', ethFlag: true, eth: 'none',
    env: { STEP5C_ETH_INSMOD_FAIL: 'cdc_ether' } });
  for (const line of ['eth=no-adapter', 'eth_driver=none', 'eth_if=none', 'eth_modules=usbnet:ok,asix:ok,cdc_ether:fail,cdc_ncm:ok',
    'eth_fail=no-interface', 'eth_ssh=no', 'ssh=hold', 'session_connected=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  {
    const cmds = caseCmds('eth-none');
    assert.ok(!cmds.some(c => ['eth-alias', 'eth-link-up', 'eth-firewall-add'].includes(c.kind)), 'eth-none: nothing configured');
    assert.ok(!cmds.some(c => c.kind === 'sshd-start' && c.listen === '192.168.77.1'));
    assert.equal(caseMarks('eth-none').indexOf(' eth-ssh-ready'), -1);
    assert.equal(caseMarks('eth-none').indexOf(' eth-stopped'), -1);
  }
  // The Ethernet sshd dies at startup: the address and rule are undone at
  // once, before the AP, and the run (with its AP hold) is unchanged.
  report = await runCase('eth-sshd-fail', { testCase: 'success', ssh: 'good', ethFlag: true, eth: 'asix', ethPreload: true,
    env: { STEP5C_ETH_SSHD_FAIL: '1' } });
  for (const line of ['eth=up', 'eth_ssh=fail', 'eth_fail=bind-fail', 'eth_driver=asix', 'ssh=hold', 'ssh_fail=none',
    'session_connected=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  inOrder('eth-sshd-fail', ['eth-start', 'eth-stopped', 'ap-ready', 'ssh-ready', 'finish']);
  // The flag without WAA-SSH.pub, and a workspace another run owns: nothing
  // is loaded or touched, and no hold is offered.
  report = await runCase('eth-no-key', { testCase: 'cancel', expected: 'cancelled', restartsAapa: 0, restartsBds: 0,
    ethFlag: true, eth: 'asix' });
  for (const line of ['eth=fail', 'eth_fail=no-key', 'eth_ssh=no', 'eth_modules=none'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  report = await runCase('eth-in-use', { testCase: 'cancel', expected: 'cancelled', restartsAapa: 0, restartsBds: 0,
    ssh: 'good', ethFlag: true, eth: 'asix', ethPreload: true, ethInUse: true });
  for (const line of ['eth=fail', 'eth_fail=in-use', 'eth_ssh=no', 'eth_modules=none'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  for (const mode of ['eth-no-key', 'eth-in-use']) {
    assert.ok(!caseCmds(mode).some(c => ['insmod', 'eth-alias', 'iptables', 'sshd-start'].includes(c.kind)), `${mode}: untouched`);
    assert.ok(!confirms(mode).some(t => t.includes('Hold SSH over Ethernet')), `${mode}: no hold offered`);
  }
  // OTHER -> SSH: the Ethernet hold alone. No AP, no shim, no BDS; the
  // lock is released for the hold; it ends on the stop file, the timer,
  // the stick being pulled, or DONE; then the usual teardown.
  for (const [mode, hold, why, extra] of [
    ['eth-hold-stop', 'stop', 'stop-file', { eth: 'asix', ethPreload: true }],
    ['eth-hold-timer', 'timer', 'timer', { eth: 'cdc_ether' }],
    ['eth-hold-pull', 'pull', 'pulled', { eth: 'asix', ethPreload: true }],
    ['eth-hold-done', 'done', 'done', { eth: 'asix', ethPreload: true }]]) {
    report = await runCase(mode, { expected: 'eth-hold', restartsAapa: 0, restartsBds: 0, ssh: 'good', ethFlag: true, ...extra,
      env: { STEP5C_ETH_HOLD: hold, WAA_ETH_HOLD_SECS: hold === 'timer' ? '3' : '30' } });
    for (const line of ['mode=eth-ssh', 'eth=up', 'eth_ssh=ready', `eth_hold=${why}`, 'eth_hold_min=0', 'recovery=not-needed'])
      assert.match(report, new RegExp(`^${line}$`, 'm'), `${mode}: ${line}`);
    const cmds = caseCmds(mode);
    for (const kind of ['hostapd', 'udhcpd', 'restart-aapa', 'restart-bds', 'bind-shim', 'bind-bds', 'waa-handshake'])
      assert.ok(!cmds.some(c => c.kind === kind), `${mode}: no ${kind}`);
    assert.ok(!cmds.some(c => c.kind === 'sshd-start' && c.listen !== '192.168.77.1'), `${mode}: no AP sshd`);
    assert.ok(cmds.some(c => c.kind === 'iptables' && c.args[0] === '-D' && ethRule(c)), `${mode}: rule removed`);
    const texts = confirms(mode);
    assert.ok(texts[0].includes('wireless Android Auto test') && texts[1].includes('Hold SSH over Ethernet') &&
      texts[2].includes('SSH over Ethernet is up'), `${mode}: prompts in:\n${texts.join('\n')}`);
    assert.doesNotMatch(texts.join('\n'), /192\.168|36001/, `${mode}: no address on screen`);
    inOrder(mode, ['eth-ssh-ready', 'lock-released', 'eth-hold-start', 'eth-hold-end', 'cleanup-start', 'eth-stopped', 'finish']);
    const marks = caseMarks(mode);
    const stamp = name => Number(new RegExp(`^(\\d+) ${name}$`, 'm').exec(marks)?.[1]);
    const held = stamp('eth-hold-end') - stamp('eth-hold-start');
    if (hold === 'timer') assert.ok(held >= 3, `${mode}: held ${held} s`);
    else assert.ok(held < 15, `${mode}: ended early (${held} s)`);
  }
  assert.ok(caseCmds('eth-hold-timer').some(c => c.kind === 'eth-link-down'), 'eth-hold-timer: link restored down');
  report = await runCase('restart-hang', { expected: 'restart-command', code: 1, restartsAapa: 2, restartsBds: 0 });
  assert.match(report, /^capture_aapa=present$/m);
  assert.match(report, /^capture_maps_shim=no$/m);
  assert.match(report, /^recovery=restored$/m);
  report = await runCase('create-fail', { expected: 'create-failed' });
  assert.match(report, /^create_session_calls=3$/m);
  assert.match(report, /^create_session_last=-1$/m);
  report = await runCase('no-create', { expected: 'no-create' });
  assert.match(report, /^create_session_calls=0$/m);
  assert.match(report, /^create_session_last=none$/m);
  report = await runCase('stock-missing', { expected: 'stock-not-loaded' });
  assert.match(report, /^real_loaded=no$/m);
  assert.match(report, /^shim_load=dlopen-failed$/m);
  report = await runCase('shim-not-loaded', { expected: 'shim-not-loaded' });
  assert.match(report, /^shim_loaded=no$/m);
  assert.match(report, /^shim_version=none$/m);
  report = await runCase('unstable', { expected: 'unstable' });
  assert.match(report, /^shim_stable=no$/m);
  assert.match(report, /^recovery=restored$/m);
  report = await runCase('shim-crash', { expected: 'aapa-not-ready', code: 1, restartsBds: 0 });
  assert.match(report, /^restart1=not-ready$/m);
  assert.match(report, /^capture_aapa=absent$/m);
  assert.match(report, /^recovery=restored$/m);
  report = await runCase('dead', { expected: 'recovery-failed', code: 1, restartsBds: 0 });
  assert.match(report, /^recovery=failed$/m);
  assert.match(report, /^restore_restart=ok$/m);
  assert.match(report, /^restore_old_aapa=gone$/m);
  // The restore restart works but smctl times out (RUN55/66/67/91/92/94):
  // the stick must still find the new jciAAPA instead of giving up.
  report = await runCase('restore-hang');
  assert.match(report, /^restore_restart=late$/m);
  assert.match(report, /^recovery=restored$/m);
  assert.doesNotMatch(report, /^restore_old_/m);
  {
    const marks = fs.readFileSync(path.join(work, 'case-restore-hang/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    assert.ok(at('restore-restart-sent') < at('restore-restart-late') && at('restore-restart-late') < at('restore-ready'),
      `restore-hang: late restart then ready in:\n${marks}`);
  }
  // RUN90/95/96: CONNECTED, then the phone quits. The 30 s viewing timer
  // must end once the session has been down for DROP_SECS.
  report = await runCase('connected-drop', { env: { WAA_QUIET_HOLD_SECS: '30', WAA_DROP_SECS: '2' } });
  assert.match(report, /^session_connected=yes$/m);
  assert.match(report, /^viewing_secs=30$/m);
  assert.match(report, /^done_ack=dropped$/m);
  assert.match(report, /^viewed_secs=[2-5]$/m);
  assert.match(report, /^recovery=restored$/m);
  {
    const marks = fs.readFileSync(path.join(work, 'case-connected-drop/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    assert.ok(at('viewing-start') < at('session-dropped') && at('session-dropped') < at('viewing-end'),
      `connected-drop: drop ends the window in:\n${marks}`);
  }

  await runCase('cancel', { expected: 'cancelled', restartsAapa: 0, restartsBds: 0 });
  // Wired observe mode: OTHER at the wireless prompt, WIRED at the next.
  // Only jciAAPA is restarted (onto the shim with the observe flag, then
  // back); no AP, no BDS, no handshake. The report is the reference
  // recording.
  report = await runCase('wired', { restartsBds: 0, wired: true });
  for (const line of ['mode=wired', 'restart1=ok', 'shim_loaded=yes', 'real_loaded=yes',
    'wired_connected=yes', 'done_ack=done', 'wired_unplugged=yes',
    'saw_0=no', 'saw_768=yes', 'saw_769=yes', 'saw_770=yes', 'saw_771=no',
    'state_trail=0-769-769-770-770-768', 'drops=770:0', 'drop_reason=success',
    'jstart=0', 'jstart_info=1:0:0:same', 'observe=on', 'conn_trail=2', 'cmflag_trail=0-1', 'vstate_trail=0-1-2-3-4',
    'vsink=1:0:0:2', 'vsink_recv1=yes', 'vsink_dialog3=no',
    'sfs_video=yes', 'sfs_audio=yes', 'sfs_video_calls=1', 'sfs_audio_calls=1', 'sfs_video_proj=yes',
    'sfs_trail=0:7:0,1:0:0', 'sreq_trail=0:4', 'proj_trail=3,4,1', 'astate_trail=3:0',
    'err_trail=264:E_AAP_REQ_SEND_VEHICLE_DATA,264:E_AAP_REQ_SEND_VEHICLE_DATA,+5,271:AAP_ERR_MD_STOPPED',
    'stream_req=yes', 'projection=yes', 'audio_state=yes', 'cert_time_calls=0', 'cert_time_first=none',
    'shim_version=1.6.6', 'shim_load=ok', 'create_session_calls=1', 'create_session_last=0',
    'wireless=observe', 'aap_service_unchanged=yes', 'shim_stable=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line.replace(/[+]/g, '\\+')}$`, 'm'), line);
  for (const key of ['ap_bss', 'update_info', 'tcp_conn', 'pre_trail', 'wifi_signal_a', 'dhcp_leases', 'video_proj'])
    assert.doesNotMatch(report, new RegExp(`^${key}=`, 'm'), key);
  {
    const cmds = fs.readFileSync(path.join(work, 'case-wired', 'commands.jsonl'), 'utf8')
      .trim().split('\n').filter(Boolean).map(JSON.parse);
    for (const kind of ['hostapd', 'udhcpd', 'restart-bds', 'responder', 'wired-conf-wrong', 'iptables'])
      assert.ok(!cmds.some(c => c.kind === kind), `wired: unexpected ${kind}`);
  }
  report = await runCase('wired-noconnect', { expected: 'wired-no-connect', restartsBds: 0, wired: true });
  for (const line of ['mode=wired', 'wired_connected=no', 'done_ack=none', 'wired_unplugged=no',
    'wireless=observe', 'state_trail=none', 'vstate_trail=none', 'jstart=none', 'observe=none', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  await runCase('stale-workspace', { expected: 'stale-workspace', code: 1, restartsAapa: 0, restartsBds: 0 });
  // Coexistence A/B and failure paths: the run itself is unaffected.
  // WAA-COEX-OFF: 1.0.38's run. Off once the AP is up, back on after the
  // AP teardown.
  report = await runCase('coex-off', { testCase: 'success', coex: 'off' });
  for (const line of ['bt_coex_before=1', 'bt_coex=off', 'bt_coex_restore=ok'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  {
    const marks = fs.readFileSync(path.join(work, 'case-coex-off/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    for (const [a, b] of [['boot-ready', 'coex-off'], ['coex-off', 'ap-ready'],
      ['ap-stopped', 'coex-restored'], ['coex-restored', 'finish']])
      assert.ok(at(a) >= 0 && at(a) < at(b), `coex-off: ${a} before ${b} in:\n${marks}`);
  }
  assert.match(fs.readFileSync(path.join(work, 'case-coex-off/usb/WAA-STEP5C-RUN1/link-samples.txt'), 'utf8'), / drv_sg=0 /);
  report = await runCase('coex-keep', { testCase: 'success', coex: 'keep' });
  assert.match(report, /^bt_coex_before=1$/m);
  assert.match(report, /^bt_coex=kept$/m);
  assert.doesNotMatch(report, /^bt_coex_restore=/m);
  report = await runCase('coex-missing', { testCase: 'success', coex: 'missing' });
  assert.match(report, /^bt_coex=unavailable$/m);
  assert.doesNotMatch(report, /^bt_coex_before=|^bt_coex_restore=/m);
  report = await runCase('coex-stuck', { testCase: 'success', coex: 'stuck' });
  assert.match(report, /^bt_coex_before=none$/m);
  assert.match(report, /^bt_coex=unreadable$/m);
  assert.doesNotMatch(report, /^bt_coex_restore=/m);
  assert.doesNotMatch(report, /^bt_coex_late/m);
  // 1.0.56: WAA-COEX-LATE-OFF keeps coexistence on through the Bluetooth
  // handshakes, switches it off once the phone's AA connection reaches the
  // car (tcp_conn), and writes it back on before the stock recovery
  // restarts BDS.
  report = await runCase('coex-late', { testCase: 'success', coexLate: true });
  for (const line of ['bt_coex_before=1', 'bt_coex=kept', 'bt_coex_late=off', 'bt_coex_restore=ok'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.match(report, /^bt_coex_late_secs=[0-9]{1,3}$/m);
  assert.equal(report.match(/^bt_coex_restore=/gm).length, 1, 'coex-late: one restore line');
  assert.doesNotMatch(report, /^bt_coex_late=not-reached$/m);
  {
    const marks = fs.readFileSync(path.join(work, 'case-coex-late/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    for (const [a, b] of [['bds-ready', 'info-response-sent'], ['info-response-sent', 'coex-late-off'],
      ['coex-late-off', 'wireless-complete'], ['wireless-complete', 'cleanup-start'], ['cleanup-start', 'coex-restored'], ['coex-restored', 'ap-stopped'],
      ['ap-stopped', 'finish']])
      assert.ok(at(a) >= 0 && at(a) < at(b), `coex-late: ${a} before ${b} in:\n${marks}`);
    assert.equal(marks.split(' coex-late-off\n').length, 2, 'coex-late: switched once');
  }
  // Already off from WAA-COEX-OFF: nothing more to switch; the original
  // restore after the AP teardown still runs.
  report = await runCase('coex-late-already', { testCase: 'success', coex: 'off', coexLate: true });
  for (const line of ['bt_coex=off', 'bt_coex_late=already-off', 'bt_coex_restore=ok'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  // Credentials sent but the AA connection never reached the car (and no
  // handshake at all): coexistence is never touched.
  for (const [name, testCase, expected, env] of [
    ['no-tcp-coex-late', 'no-tcp', 'no-tcp', { WAA_POST_WATCH_SECS: '2' }],
    ['no-handshake-coex-late', 'no-handshake', 'no-handshake', {}]]) {
    report = await runCase(name, { testCase, expected, coexLate: true, env });
    assert.match(report, /^bt_coex_late=not-reached$/m, name);
    assert.doesNotMatch(report, /^bt_coex_late_secs=|^bt_coex_restore=/m, name);
    assert.equal(fs.readFileSync(path.join(work, `case-${name}/root/sys/class/net/wlan0/device/bt_coex_state`), 'utf8'),
      '1\n\n0 - off\n1 - on\n', `${name}: coexistence untouched`);
  }
  // The connection arrives only in the post-watch window (RUN99's shape):
  // the switch happens there.
  report = await runCase('late-session-coex-late', { testCase: 'late-session', coexLate: true,
    env: { WAA_POST_WATCH_SECS: '20' } });
  for (const line of ['post_watch_trigger=socket', 'bt_coex_late=off', 'bt_coex_restore=ok'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  {
    const marks = fs.readFileSync(path.join(work, 'case-late-session-coex-late/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    for (const [a, b] of [['post-watch-start', 'coex-late-off'], ['coex-late-off', 'wireless-complete'],
      ['cleanup-start', 'coex-restored'], ['coex-restored', 'ap-stopped']])
      assert.ok(at(a) >= 0 && at(a) < at(b), `late-session-coex-late: ${a} before ${b} in:\n${marks}`);
  }
  // 1.0.57: RUN141's stale entry. The station hostapd lists as 15 s
  // inactive is deauthenticated once (the auth-only entry without driver
  // data is left alone); the phone's fresh join is active and stays. The
  // address goes to hostapd_cli only, never to the USB. WAA-NO-STA-KICK
  // leaves it.
  {
    const deauths = name => fs.readFileSync(path.join(work, `case-${name}`, 'commands.jsonl'), 'utf8')
      .trim().split('\n').filter(Boolean).map(JSON.parse).filter(c => c.kind === 'deauth');
    report = await runCase('stale-sta');
    for (const line of ['sta_kick=on', 'sta_kicks=1', 'recovery=restored'])
      assert.match(report, new RegExp(`^${line}$`, 'm'), line);
    assert.match(report, /^sta_kick_trail=[0-9]{1,3}$/m);
    assert.deepEqual(deauths('stale-sta').map(c => c.sta), ['02:00:00:00:00:02']);
    const marks = fs.readFileSync(path.join(work, 'case-stale-sta/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    assert.ok(at('info-response-sent') >= 0 && at('info-response-sent') < at('sta-kick') && at('sta-kick') < at('cleanup-start'), marks);
    assert.equal(marks.split(' sta-kick\n').length, 2, 'stale-sta: kicked once');
    report = await runCase('stale-sta-off', { staKickOff: true });
    for (const line of ['sta_kick=off', 'sta_kicks=0', 'sta_kick_trail=none'])
      assert.match(report, new RegExp(`^${line}$`, 'm'), line);
    assert.deepEqual(deauths('stale-sta-off'), []);
  }
  // 1.0.43: an empty WAA-CHANNEL-<n> fixes the AP channel in hostapd.conf,
  // the shim's wireless.conf and the report, in both AP modes; two such
  // files are a conflict and keep channel 11. The no-station channel retry
  // is skipped while a channel is forced.
  const apChannels = name => fs.readFileSync(path.join(work, `case-${name}`, 'commands.jsonl'), 'utf8')
    .trim().split('\n').filter(Boolean).map(JSON.parse).filter(c => c.kind === 'ap-mode').map(c => c.channel);
  report = await runCase('channel-11', { testCase: 'success', channels: ['11'] });
  for (const line of ['ap_channel_force=11', 'ap_channel=11', 'ap_channel_retries=0', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.deepEqual(apChannels('channel-11'), ['11']);
  report = await runCase('channel-conflict', { testCase: 'success', channels: ['1', '11'] });
  assert.match(report, /^ap_channel_force=conflict$/m);
  assert.match(report, /^ap_channel=11$/m);
  assert.deepEqual(apChannels('channel-conflict'), ['11']);
  report = await runCase('throughput-ch1', { testCase: 'throughput', channels: ['1'], restartsAapa: 0, restartsBds: 0 });
  for (const line of ['mode=throughput', 'ap_channel_force=1', 'ap_channel=1'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.deepEqual(apChannels('throughput-ch1'), ['1']);
  assert.match(fs.readFileSync(path.join(work, 'case-throughput-ch1/usb/WAA-STEP5C-RUN1/link-samples.txt'), 'utf8'),
    / irq_wl=25 irq_sdio=300 drv_rx=11 drv_freed=6 drv_flags=b2b4b5b9b12 /);
  assert.match(fs.readFileSync(path.join(here, 'stick.sh'), 'utf8'),
    /if \[ -z "\$CH_FORCED" \] && \[ "\$USBWIFI" = 0 \] && \[ "\$ap_no_sta_secs" -ge 15 \]/, 'retry guarded');
  // 1.0.44: WAA-EDCA-FAST gives the AP's own BE queue hostapd's AP voice
  // parameters (tx_queue_data2_*), in speed mode as in RUN108; without the
  // file hostapd.conf has no tx_queue lines. The noise estimate is a plain
  // value per sample, summarised once in the report.
  const apTxq = name => fs.readFileSync(path.join(work, `case-${name}`, 'commands.jsonl'), 'utf8')
    .trim().split('\n').filter(Boolean).map(JSON.parse).filter(c => c.kind === 'ap-mode').map(c => c.txq);
  assert.deepEqual(apTxq('success'), [[]]);
  report = await runCase('edca-fast', { testCase: 'throughput', channels: ['11'], coex: 'off', edca: true,
    restartsAapa: 0, restartsBds: 0 });
  for (const line of ['mode=throughput', 'ap_channel_force=11', 'ap_edca=fast', 'wl_noise_min=-87', 'wl_noise_max=-87'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.deepEqual(apTxq('edca-fast'), [['tx_queue_data2_aifs=1', 'tx_queue_data2_cwmin=3',
    'tx_queue_data2_cwmax=7', 'tx_queue_data2_burst=1.5']]);
  assert.match(fs.readFileSync(path.join(work, 'case-edca-fast/usb/WAA-STEP5C-RUN1/link-samples.txt'), 'utf8'),
    / drv_flags=b2b4b5b9b12 drv_noise=-87 sta_n=/);
  // 1.0.58b: WAA-AP-OFDM gives hostapd an OFDM-only rate set (basic
  // 6/12/24, supported 6-54 Mbit/s); without the file hostapd.conf has no
  // rate lines.
  const apRates = name => fs.readFileSync(path.join(work, `case-${name}`, 'commands.jsonl'), 'utf8')
    .trim().split('\n').filter(Boolean).map(JSON.parse).filter(c => c.kind === 'ap-mode').map(c => c.rates);
  assert.deepEqual(apRates('success'), [[]]);
  report = await runCase('ap-ofdm', { testCase: 'success', apOfdm: true });
  for (const line of ['mode=wireless', 'ap_rates=ofdm', 'ap_edca=default', 'session_connected=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.deepEqual(apRates('ap-ofdm'), [['basic_rates=60 120 240',
    'supported_rates=60 90 120 180 240 360 480 540']]);
  // 1.0.60: hostapd never rekeys the group key or disassociates on low ACK;
  // aap_service's TCP 5288 output on wlan0 is marked CS6 and the chain is
  // removed at cleanup; without WAA-AAP-TIMEOUTS aap_service's memory is
  // not touched.
  {
    const cmds = name => fs.readFileSync(path.join(work, `case-${name}`, 'commands.jsonl'), 'utf8')
      .trim().split('\n').filter(Boolean).map(JSON.parse);
    const ap = cmds('success').filter(c => c.kind === 'ap-mode');
    assert.deepEqual(ap.map(c => c.keys), [['wpa_group_rekey=0', 'disassoc_low_ack=0']]);
    const mangle = cmds('success').filter(c => c.kind === 'mangle').map(c => c.args.slice(2).join(' '));
    assert.deepEqual(mangle, [
      '-N waa_prio',
      '-A waa_prio -p tcp --tcp-flags SYN SYN -j DSCP --set-dscp-class CS6',
      '-A waa_prio -p tcp --tcp-flags PSH PSH -j DSCP --set-dscp-class CS6',
      '-A waa_prio -m length --length 101:65535 -j DSCP --set-dscp-class CS6',
      '-A OUTPUT -o wlan0 -p tcp --sport 5288 -j waa_prio',
      '-D OUTPUT -o wlan0 -p tcp --sport 5288 -j waa_prio',
      '-F waa_prio', '-X waa_prio']);
    const mods = cmds('success').filter(c => c.kind === 'module-load').map(c => c.module);
    for (const m of ['iptable_mangle', 'xt_DSCP', 'xt_length']) assert.ok(mods.includes(m), m);
    const rep0 = fs.readFileSync(path.join(work, 'case-success/usb/WAA-STEP5C-RUN1/report.txt'), 'utf8');
    for (const line of ['ap_dscp=cs6', 'aap_timeouts=off']) assert.match(rep0, new RegExp(`^${line}$`, 'm'), line);
    assert.doesNotMatch(rep0, /^aap_timeouts_restore=/m);
    const mem = fs.readFileSync(path.join(work, 'case-success/root/proc/3396/mem'));
    assert.deepEqual([mem.readUInt32LE(0x32660), mem.readUInt32LE(0x3c7e8), mem.readUInt32LE(0x190b8)], [5000, 3000, 18000]);
  }
  report = await runCase('dscp-off', { testCase: 'success', dscpOff: true });
  assert.match(report, /^ap_dscp=off$/m);
  assert.match(report, /^session_connected=yes$/m);
  assert.ok(!fs.readFileSync(path.join(work, 'case-dscp-off', 'commands.jsonl'), 'utf8').includes('"mangle"'), 'dscp-off: no mangle');
  report = await runCase('dscp-fail', { testCase: 'success', env: { STEP5C_MANGLE_FAIL: 'length' } });
  assert.match(report, /^ap_dscp=rule-fail$/m);
  assert.match(report, /^session_connected=yes$/m);
  {
    const mangle = fs.readFileSync(path.join(work, 'case-dscp-fail', 'commands.jsonl'), 'utf8').trim().split('\n')
      .map(JSON.parse).filter(c => c.kind === 'mangle').map(c => c.args.slice(2, 4).join(' '));
    assert.deepEqual(mangle.slice(-2), ['-F waa_prio', '-X waa_prio']);
    assert.ok(!mangle.includes('-A OUTPUT') && !mangle.includes('-D OUTPUT'), 'dscp-fail: OUTPUT never hooked');
  }
  // WAA-AAP-TIMEOUTS: the three stock words are verified, raised to
  // 30000/15000/60000 ms for the run and written back at cleanup.
  report = await runCase('aap-timeouts', { testCase: 'success', aapTimeouts: 'ok' });
  for (const line of ['aap_timeouts=patched', 'aap_timeouts_ms=30000:15000:60000', 'aap_timeouts_restore=ok',
    'session_connected=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.match(fs.readFileSync(path.join(work, 'case-aap-timeouts/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8'), / aap-timeouts-patched\n/);
  {
    const mem = fs.readFileSync(path.join(work, 'case-aap-timeouts/root/proc/3396/mem'));
    assert.equal(mem.length, 0x40000, 'mem not truncated or extended');
    assert.deepEqual([mem.readUInt32LE(0x32660), mem.readUInt32LE(0x3c7e8), mem.readUInt32LE(0x190b8)], [5000, 3000, 18000]);
  }
  report = await runCase('aap-timeouts-mismatch', { testCase: 'success', aapTimeouts: 'mismatch' });
  assert.match(report, /^aap_timeouts=mismatch$/m);
  assert.doesNotMatch(report, /^aap_timeouts_restore=/m);
  assert.match(report, /^session_connected=yes$/m);
  {
    const mem = fs.readFileSync(path.join(work, 'case-aap-timeouts-mismatch/root/proc/3396/mem'));
    assert.deepEqual([mem.readUInt32LE(0x32660), mem.readUInt32LE(0x3c7e8), mem.readUInt32LE(0x190b8)], [6000, 3000, 18000]);
  }
  // 1.0.61: WAA-AAP-PING alone raises only the ping word and restores it.
  report = await runCase('aap-ping', { testCase: 'success', aapPing: true });
  for (const line of ['aap_timeouts=patched', 'aap_timeouts_ms=ping:15000,recv:15000', 'aap_timeouts_restore=ok', 'session_connected=yes'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  {
    const mem = fs.readFileSync(path.join(work, 'case-aap-ping/root/proc/3396/mem'));
    assert.deepEqual([mem.readUInt32LE(0x32660), mem.readUInt32LE(0x3c7e8), mem.readUInt32LE(0x190b8)], [5000, 3000, 18000]);
  }
  ok('1.0.60: hostapd keys, DSCP CS6 chain up and down (off/fail), aap_service timers patched and restored, mismatch untouched');
  // 1.0.63: WAA-FW-BCN. Without the file nothing is bound or cycled.
  {
    const kinds = name => fs.readFileSync(path.join(work, `case-${name}`, 'commands.jsonl'), 'utf8')
      .trim().split('\n').filter(Boolean).map(JSON.parse);
    const fwFile = name => fs.readFileSync(path.join(work, `case-${name}`, 'root/lib/firmware/ti-connectivity/wl128x-fw-4-sr.bin'));
    assert.match(fs.readFileSync(path.join(work, 'case-success/usb/WAA-STEP5C-RUN1/report.txt'), 'utf8'), /^ap_fw_bcn=off$/m);
    assert.ok(!kinds('success').some(c => ['bind-fw', 'plt'].includes(c.kind)), 'no firmware change by default');
    report = await runCase('fw-bcn', { testCase: 'success', fwBcn: true });
    for (const line of ['ap_fw_bcn=patched', 'ap_fw_bcn_restore=ok', 'session_connected=yes', 'recovery=restored'])
      assert.match(report, new RegExp(`^${line}$`, 'm'), line);
    const c = kinds('fw-bcn');
    const seq = c.filter(x => ['bind-fw', 'plt', 'ap-mode', 'unmount-fw'].includes(x.kind))
      .map(x => x.kind === 'plt' ? `plt-${x.arg}` : x.kind === 'bind-fw' ? `bind-fw-${x.byte}` : x.kind);
    assert.deepEqual(seq, ['bind-fw-254', 'plt-on', 'plt-off', 'ap-mode', 'unmount-fw', 'plt-on', 'plt-off']);
    assert.equal(fwFile('fw-bcn')[0x19446], 0xff, 'stock firmware file untouched');
    // 1.0.64: a mark before each cleanup step, so a mid-restore crash can be placed.
    const marks = fs.readFileSync(path.join(work, 'case-fw-bcn/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8')
      .trim().split('\n').map(l => l.split(' ')[1]);
    const want = ['stop-ap-begin', 'stop-ap-dhcp', 'stop-ap-hostapd', 'ap-stopped', 'fw-bcn-restore-begin',
      'fw-bcn-restore-down', 'fw-bcn-restore-umounted', 'fw-plt-on', 'fw-plt-off', 'fw-bcn-restored'];
    const got = marks.filter(m => want.includes(m));
    assert.deepEqual(got.slice(-want.length), want, 'cleanup marks in order');
    assert.doesNotMatch(report, /^stop_(udhcpd|hostapd|hapd_mon)=killed$/m, 'children stop on TERM');
    report = await runCase('fw-bcn-mismatch', { testCase: 'success', fwBcn: 'mismatch' });
    assert.match(report, /^ap_fw_bcn=mismatch$/m);
    assert.doesNotMatch(report, /^ap_fw_bcn_restore=/m);
    assert.ok(!kinds('fw-bcn-mismatch').some(c => ['bind-fw', 'plt'].includes(c.kind)), 'mismatch: untouched');
  }
  ok('1.0.63/1.0.64: WAA-FW-BCN binds the one-byte firmware copy, PLT-cycles it in and out, marks each cleanup step, stock file untouched');
  // 1.0.52: WAA-FW-MR. Without the file nothing is added and the kernel
  // log is not read for a revision. With it, once the AP is enabled and
  // before its address is set, an idle station interface goes up, the
  // report records the revision change, and the interface is deleted after
  // hostapd stops and before the address is cleared.
  const fwCommands = name => fs.readFileSync(path.join(work, `case-${name}`, 'commands.jsonl'), 'utf8')
    .trim().split('\n').filter(Boolean).map(JSON.parse);
  const fwKinds = name => fwCommands(name).map(c => c.kind).filter(k => k.startsWith('fw-vif-'));
  assert.deepEqual(fwKinds('success'), []);
  assert.match(fs.readFileSync(path.join(work, 'case-success/usb/WAA-STEP5C-RUN1/report.txt'), 'utf8'), /^ap_fw_force=none$/m);
  assert.doesNotMatch(fs.readFileSync(path.join(work, 'case-success/usb/WAA-STEP5C-RUN1/report.txt'), 'utf8'), /^ap_fw_(vif|rev|switch)/m);
  report = await runCase('fw-mr', { testCase: 'success', fwMr: true });
  for (const line of ['mode=wireless', 'ap_fw_force=mr', 'ap_fw_rev_before=6.3.10.0.139', 'ap_fw_vif=up',
    'ap_fw_rev=6.5.7.0.42', 'ap_fw_switch=yes', 'ap_fw_vif_removed=yes', 'session_connected=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line.replace(/\./g, '\\.')}$`, 'm'), line);
  assert.deepEqual(fwKinds('fw-mr'), ['fw-vif-add', 'fw-vif-up', 'fw-vif-down', 'fw-vif-del']);
  {
    const c = fwCommands('fw-mr');
    const at = kind => c.findIndex(x => x.kind === kind);
    const add = c[at('fw-vif-add')];
    assert.deepEqual([add.on, add.name, add.type], ['wlan0', 'waa1', 'type managed']);
    assert.ok(at('ap-mode') >= 0 && at('ap-mode') < at('fw-vif-add'), 'interface added after hostapd starts');
    assert.ok(at('fw-vif-up') < at('wlan0-up'), 'firmware change before the AP address');
    assert.ok(at('fw-vif-del') < at('wlan0-cleared'), 'interface deleted in the AP teardown');
    assert.equal(c[at('fw-vif-del')].name, 'waa1');
    const marks = fs.readFileSync(path.join(work, 'case-fw-mr/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    assert.match(marks, / fw-vif-add\n/);
    assert.match(marks, / fw-switched\n/);
  }
  // Speed mode shares the AP path.
  report = await runCase('fw-mr-speed', { testCase: 'throughput', fwMr: true, restartsAapa: 0, restartsBds: 0 });
  for (const line of ['mode=throughput', 'ap_fw_force=mr', 'ap_fw_switch=yes', 'ap_fw_vif_removed=yes'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  // A refused interface: the run goes on with the single-role image.
  report = await runCase('fw-mr-refused', { testCase: 'success', fwMr: true, env: { STEP5C_FW: 'refused' } });
  for (const line of ['ap_fw_force=mr', 'ap_fw_vif=add-failed', 'session_connected=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.doesNotMatch(report, /^ap_fw_(switch|rev|vif_removed)=/m);
  assert.deepEqual(fwKinds('fw-mr-refused'), ['fw-vif-add']);
  // An interface that will not come up is deleted at once.
  report = await runCase('fw-mr-up-fail', { testCase: 'success', fwMr: true, env: { STEP5C_FW: 'up-fail' } });
  for (const line of ['ap_fw_vif=up-failed', 'ap_fw_vif_removed=yes', 'session_connected=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.doesNotMatch(report, /^ap_fw_switch=/m);
  assert.deepEqual(fwKinds('fw-mr-up-fail'), ['fw-vif-add', 'fw-vif-up', 'fw-vif-down', 'fw-vif-del']);
  // No new firmware boot in the log: reported, the run goes on, and the
  // interface is still deleted at teardown.
  report = await runCase('fw-mr-same', { testCase: 'success', fwMr: true, env: { STEP5C_FW: 'same' } });
  for (const line of ['ap_fw_vif=up', 'ap_fw_rev=6.3.10.0.139', 'ap_fw_switch=no', 'ap_fw_vif_removed=yes',
    'session_connected=yes', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line.replace(/\./g, '\\.')}$`, 'm'), line);
  // 1.0.44: the run folder is one above the highest numbered one; a gap
  // (RUN2) is not reused, and non-numeric or zero-padded names are ignored.
  report = await runCase('run-number', { testCase: 'throughput', runs: ['1', '3', '107', '0999', 'x2'],
    runDir: 'WAA-STEP5C-RUN108', restartsAapa: 0, restartsBds: 0 });
  assert.match(report, /^mode=throughput$/m);
  assert.ok(!fs.existsSync(path.join(work, 'case-run-number/usb/WAA-STEP5C-RUN2')), 'gap not reused');
  assert.ok(!fs.existsSync(path.join(work, 'case-run-number/usb/WAA-STEP5C-RUN1000')), 'zero-padded name ignored');
  // A firmware-statistics read that never returns (held wl12xx mutex): pre
  // is abandoned after 8 s, the drop pass is skipped while it is still
  // out, no end pass follows, and the run still completes and restores.
  report = await runCase('fwstat-stuck', { testCase: 'success', fwstat: 'stuck' });
  for (const line of ['fw_stats_pre=busy', 'fw_stats_drop=skipped', 'fw_stats_end=none', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.match(fs.readFileSync(path.join(work, 'case-fwstat-stuck/usb/WAA-STEP5C-RUN1/fw-stats.txt'), 'utf8'),
    /^pre [0-9:]+ st=busy sta_n=none drv_frames=none\ndrop [0-9:]+ st=skipped sta_n=none drv_frames=none\n$/);
  for (const mode of ['throughput', 'throughput-empty', 'throughput-start-fail']) {
    const expected = mode === 'throughput' ? 'complete' : mode === 'throughput-empty' ? 'throughput-incomplete' : 'throughput-start';
    report = await runCase(mode, { expected, code: mode === 'throughput-start-fail' ? 1 : 0, restartsAapa: 0, restartsBds: 0 });
    assert.match(report, /^mode=throughput$/m);
    assert.doesNotMatch(report, /^shim_loaded=|^restart1=|^viewing_secs=/m);
    const dir=path.join(work, `case-${mode}`);
    const cmds=fs.readFileSync(path.join(dir,'commands.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(!cmds.some(c=>['bind-shim','bind-bds','waa-handshake','sshd-start'].includes(c.kind)));
    assert.ok(cmds.some(c=>c.kind==='iptables' && c.args[0]==='-I' && c.args.includes('5001')));
    assert.ok(cmds.some(c=>c.kind==='iptables' && c.args[0]==='-D' && c.args.includes('5001')));
    // Speed mode: pre, then end after the iperf run; a failed server start
    // exits before it.
    assert.match(report, /^fw_stats_pre=ok$/m);
    if (mode === 'throughput-start-fail') assert.doesNotMatch(report, /^fw_stats_end=/m);
    else assert.match(report, /^fw_stats_drop=none\nfw_stats_end=ok$/m);
    // 1.0.45: the CCA read comes after the pre pass and before the server.
    for (const line of ['cca=ok', 'cca_status=1', 'cca_ie=16', 'cca_len=4', 'cca_rx_hi=20', 'cca_rx_lo=10',
      'cca_ed=0', 'cca_recovery=no'])
      assert.match(report, new RegExp(`^${line}$`, 'm'), `${mode}: ${line}`);
    {
      const marks = fs.readFileSync(path.join(dir, 'usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
      const at = name => marks.indexOf(` ${name}\n`);
      assert.ok(at('fw-stats-pre') < at('cca-read') && at('cca-read') < at('cca-done'), `${mode}: cca order`);
      if (mode !== 'throughput-start-fail') assert.ok(at('cca-done') < at('throughput-ready'), `${mode}: cca before the server`);
    }
    if (mode === 'throughput-empty') assert.match(report, /^throughput_send=no-data$/m);
    if(mode==='throughput') {
      assert.match(report, /^throughput_send=ok$/m);
      assert.ok(cmds.some(c => c.kind === 'iperf-send' && c.peer === '192.168.53.20'), 'car sends to the AP lease');
      assert.match(report, /^throughput_up_samples=1$/m);
      assert.match(report, /^throughput_down_samples=1$/m);
      const samples=fs.readFileSync(path.join(dir,'usb/WAA-STEP5C-RUN1/throughput-samples.txt'),'utf8');
      assert.match(samples,/dir=up .*mbps_x10=100/);
      assert.match(samples,/dir=down .*mbps_x10=50/);
      assert.doesNotMatch(samples,/192\.168|202610|4300/);
    }
  }
  // The car's send declined: phone -> car only, incomplete.
  report = await runCase('throughput-skip-send', { expected: 'throughput-incomplete', restartsAapa: 0, restartsBds: 0 });
  for (const line of ['throughput_send=skipped', 'throughput_up_samples=1', 'throughput_down_samples=0'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  // A CCA interrogate the firmware rejects: -EIO, a driver recovery in the
  // kernel log, and the speed test still runs.
  report = await runCase('cca-fail', { testCase: 'cca-fail', restartsAapa: 0, restartsBds: 0 });
  for (const line of ['mode=throughput', 'cca=failed', 'cca_err=5', 'cca_recovery=yes', 'throughput_send=ok'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  assert.doesNotMatch(report, /^cca_(rx|ed|ie|len|status)/m);
  // 1.0.46: WAA-CCA-<hhhh> writes rx_cca_threshold once the AP is up, in
  // both AP modes, after the pre statistics pass and before the read and
  // the server. ap_cca_kept says whether the firmware rebooted (losing the
  // value) before cleanup. Without a valid single file nothing is written.
  const ccaSets = name => fs.readFileSync(path.join(work, `case-${name}`, 'commands.jsonl'), 'utf8')
    .trim().split('\n').filter(Boolean).map(JSON.parse).filter(c => c.kind === 'cca-set').map(c => c.value);
  const ccaMarks = name => {
    const marks = fs.readFileSync(path.join(work, `case-${name}/usb/WAA-STEP5C-RUN1/marks.txt`), 'utf8');
    return n => marks.indexOf(` ${n}\n`);
  };
  assert.match(report, /^ap_cca_force=none$/m);
  assert.doesNotMatch(report, /^ap_cca_(set|kept)/m);
  assert.deepEqual(ccaSets('cca-fail'), []);
  report = await runCase('cca-set', { testCase: 'throughput', cca: ['FFEF'], restartsAapa: 0, restartsBds: 0 });
  for (const line of ['mode=throughput', 'ap_cca_force=255:239', 'ap_cca_set=ok', 'ap_cca_set_recovery=no',
    'ap_cca_kept=yes', 'cca=ok', 'throughput_send=ok', 'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), `cca-set: ${line}`);
  assert.deepEqual(ccaSets('cca-set'), ['FFEF']);
  {
    const at = ccaMarks('cca-set');
    for (const [a, b] of [['fw-stats-pre', 'cca-set'], ['cca-set', 'cca-set-done'], ['cca-set-done', 'cca-read'],
      ['cca-done', 'throughput-ready'], ['cleanup-start', 'ap-stopped']])
      assert.ok(at(a) >= 0 && at(a) < at(b), `cca-set: ${a} before ${b}`);
  }
  report = await runCase('cca-set-wireless', { testCase: 'success', cca: ['140a'], channels: ['11'] });
  for (const line of ['mode=wireless', 'ap_cca_force=20:10', 'ap_cca_set=ok', 'ap_cca_kept=yes', 'result=complete',
    'recovery=restored'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), `cca-set-wireless: ${line}`);
  assert.deepEqual(ccaSets('cca-set-wireless'), ['140a']);
  {
    const at = ccaMarks('cca-set-wireless');
    assert.ok(at('ap-ready') < at('cca-set') && at('cca-set-done') < at('bds-ready'), 'cca-set-wireless: AP up, then the write, then BDS');
  }
  // Rejected (-EIO): one recovery, no kept check, the speed test still runs.
  report = await runCase('cca-set-fail', { testCase: 'cca-set-fail', cca: ['FFEF'], restartsAapa: 0, restartsBds: 0 });
  for (const line of ['mode=throughput', 'ap_cca_set=failed', 'ap_cca_set_err=5', 'ap_cca_set_recovery=yes',
    'throughput_send=ok'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), `cca-set-fail: ${line}`);
  assert.doesNotMatch(report, /^ap_cca_kept=/m);
  // Accepted, then a firmware reboot later in the run.
  report = await runCase('cca-set-lost', { testCase: 'cca-set-lost', cca: ['FFEF'], restartsAapa: 0, restartsBds: 0 });
  for (const line of ['ap_cca_set=ok', 'ap_cca_kept=no'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), `cca-set-lost: ${line}`);
  report = await runCase('cca-conflict', { testCase: 'throughput', cca: ['FFEF', '140A'], restartsAapa: 0, restartsBds: 0 });
  assert.match(report, /^ap_cca_force=conflict$/m);
  assert.doesNotMatch(report, /^ap_cca_(set|kept)/m);
  assert.deepEqual(ccaSets('cca-conflict'), []);
  report = await runCase('cca-invalid', { testCase: 'throughput', cca: ['FFE', 'FFEFF', 'XYZW'], restartsAapa: 0,
    restartsBds: 0 });
  assert.match(report, /^ap_cca_force=invalid$/m);
  assert.deepEqual(ccaSets('cca-invalid'), []);
  // RUN112: the phone reopens WPP after the session started. The responder
  // loop answers the second service-15 connection.
  report = await runCase('late-wpp', { env: { WAA_QUIET_HOLD_SECS: '6' } });
  for (const line of ['pty_events=2', 'pty_attempts=1', 'late_pty_attempts=1', 'late_start_sent=1', 'late_info_responses=1'])
    assert.match(report, new RegExp(`^${line}$`, 'm'), line);
  {
    const dir = path.join(work, 'case-late-wpp');
    const marks = fs.readFileSync(path.join(dir, 'usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    const at = name => marks.indexOf(` ${name}\n`);
    assert.ok(at('wireless-complete') < at('info-response-late') && at('info-response-late') < at('cleanup-start'),
      `late-wpp: late answer during the hold in:\n${marks}`);
    const cmds = fs.readFileSync(path.join(dir, 'commands.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(cmds.filter(c => c.kind === 'responder').length, 2);
  }
  await runCase('bind-fail', { expected: 'bind-failed', code: 1, restartsAapa: 0, restartsBds: 0 });
  await runCase('nonstock', { expected: 'nonstock-aa', code: 1, restartsAapa: 0, restartsBds: 0 });
  await runCase('payload-tamper', { expected: null, code: 1, restartsAapa: 0, restartsBds: 0 });
  await runCase('bad-firmware', { expected: null, code: 1, firmware: '70.00.100', restartsAapa: 0, restartsBds: 0 });
  await runCase('hostapd-fail', { expected: 'hostapd-bss', code: 1, restartsAapa: 0, restartsBds: 0 });
  await runCase('early-boot', { expected: 'boot-wait', code: 1, restartsAapa: 0, restartsBds: 0, uptime: '30.12 100.00\n' });
  {
    const marks = fs.readFileSync(path.join(work, 'case-early-boot/usb/WAA-STEP5C-RUN1/marks.txt'), 'utf8');
    assert.match(marks, / boot-wait-start\n/);
    assert.doesNotMatch(marks, / boot-ready\n| coex-off\n/);
  }

  // Exercise the production remount refusal in a mount-isolated bwrap sandbox.
  const remountDir = path.join(work, 'remount');
  const remountRoot = path.join(remountDir, 'root');
  const remountUsb = path.join(remountDir, 'usb');
  fs.mkdirSync(path.join(remountRoot, 'jci'), { recursive: true });
  fs.cpSync(path.join(work, 'package/usb'), remountUsb, { recursive: true });
  fs.writeFileSync(path.join(remountRoot, 'jci/version.ini'),
    'JCI_SW_VER="NA_74.00.324"\nJCI_SW_VER_PATCH="A"\n');
  fs.writeFileSync(path.join(remountDir, 'state.json'), JSON.stringify({
    aapaPid: 1, bdsPid: '1', restartsAapa: 0, restartsBds: 0, boundShim: false, boundBds: false,
  }));
  const bwrap = ['/usr/bin/bwrap', '--tmpfs', '/', '--ro-bind', '/usr', '/usr',
    '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/sbin', '/sbin',
    '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
    '--ro-bind', '/etc', '/etc', '--ro-bind', '/home', '/home', '--dev', '/dev',
    '--proc', '/proc', '--tmpfs', '/tmp', '--bind', work, work,
    '--bind', path.join(remountRoot, 'jci'), '/jci',
    '--ro-bind', path.join(bin, 'mount'), '/usr/bin/mount', '--chdir', remountUsb,
    qemu, '-L', rootfs, bb, 'sh', path.join(remountUsb, 'install-patches.sh')];
  const remount = spawnSync(bwrap[0], bwrap.slice(1), {
    env: { ...hostEnv, PATH: `${bin}:/usr/bin:/bin`, WAA_TEST_MODE: '0',
      STEP5C_TEST_DIR: remountDir, STEP5C_CASE: 'remount-fail' },
    encoding: 'utf8', timeout: 40000,
  });
  assert.equal(remount.status, 1, remount.stderr);
  assert.ok(!fs.existsSync(path.join(remountUsb, 'WAA-STEP5C-RUN1')));
  ok('bwrap production sandbox refuses read-only USB before mutation');

  console.log(`# ${checks} checks passed; artifacts: ${work}`);
} catch (error) {
  console.error(`# failing artifacts: ${work}`);
  throw error;
}
