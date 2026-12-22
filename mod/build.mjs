#!/usr/bin/env node
// Build the step-5c wireless libaap_interface.so shim, the handshake
// responder and the join-watch / wl-cca helpers, and package them with
// probe1's unchanged, digest-pinned launcher.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pinned } from './launcher-pins.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const hash = data => createHash('sha256').update(data).digest('hex');
export const RESIDENT = ['boot.sh', 'resident.sh', 'stage_gap2.hooked.sh', 'usb-ids.txt'];
export const LIB_SHA256 = 'e9eb5e0d42719c98efc5ef86a270b4b3c86467aced55d4c8158bd99e06bbd436';
const symbols = file => execFileSync('readelf', ['--dyn-syms', '-W', file], { encoding: 'utf8' })
  .split('\n').map(line => line.trim().split(/\s+/)).filter(f => /^[0-9]+:$/.test(f[0]));

// The export list is read from the stock library at build time and never committed.
export function exportNames(rootfs) {
  const lib = path.join(rootfs, 'usr/lib/libaap_interface.so');
  if (hash(fs.readFileSync(lib)) !== LIB_SHA256) throw new Error('rootfs libaap_interface.so is not the 324A stock file');
  const names = symbols(lib)
    .filter(f => f[3] === 'FUNC' && f[4] === 'GLOBAL' && f[6] !== 'UND')
    .map(f => f[7]).filter(name => name !== '_init' && name !== '_fini');
  for (const name of names) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Unexpected export name: ${name}`);
  const unique = [...new Set(names)].sort();
  if (unique.length !== 236 || !unique.includes('aap_create_session')) throw new Error(`Unexpected export count ${unique.length}`);
  for (const name of ['aap_update_info', 'aap_start_session', 'aap_set_cert_verification_time',
    'aap_send_stream_focus_state', 'aap_set_attributes', 'aap_stop_session',
    'aap_send_vehicle_data', 'aap_send_touch_input'])
    if (!unique.includes(name)) throw new Error(`Stock library lacks ${name}`);
  return unique;
}

function generate(names) {
  const create = names.indexOf('aap_create_session');
  const update = names.indexOf('aap_update_info');
  const start = names.indexOf('aap_start_session');
  const cert = names.indexOf('aap_set_cert_verification_time');
  const sfs = names.indexOf('aap_send_stream_focus_state');
  const setattr = names.indexOf('aap_set_attributes');
  const stop = names.indexOf('aap_stop_session');
  const vehicle = names.indexOf('aap_send_vehicle_data');
  const touch = names.indexOf('aap_send_touch_input');
  const asm = ['\t.syntax unified', '\t.arm', '\t.data', '\t.p2align 2', '\t.globl waa_slots',
    '\t.hidden waa_slots', '\t.type waa_slots, %object', 'waa_slots:'];
  for (let i = 0; i < names.length; i++) asm.push('\t.word waa_fail_stub');
  asm.push(`\t.size waa_slots, ${4 * names.length}`,
    '\t.section .data.rel.ro,"aw",%progbits', '\t.p2align 2', '\t.globl waa_names',
    '\t.hidden waa_names', '\t.type waa_names, %object', 'waa_names:');
  names.forEach((_, i) => asm.push(`\t.word .Lname${i}`));
  asm.push(`\t.size waa_names, ${4 * names.length}`, '\t.section .rodata.str1.1,"aMS",%progbits,1');
  names.forEach((name, i) => asm.push(`.Lname${i}:`, `\t.asciz "${name}"`));
  asm.push('\t.text');
  names.forEach((name, i) => {
    // create, start and the stream-focus grant are C wrappers in shim.c.
    if (i === create || i === start || i === sfs) return;
    // ip is the AAPCS intra-procedure scratch register: free to use, and
    // r0-r3, lr and the stack reach the stock function untouched.
    asm.push('\t.p2align 2', `\t.globl ${name}`, `\t.type ${name}, %function`, `${name}:`);
    // The cert-time export only gains a tripwire call: r0-r3, r12 and lr
    // are saved around it (24 bytes keeps sp 8-byte aligned) and restored
    // before the same tail jump, so the stock code sees the original call.
    if (i === cert) asm.push('\tpush {r0-r3, r12, lr}', '\tbl waa_note_cert', '\tpop {r0-r3, r12, lr}');
    // 1.0.59: set_attributes gains the same kind of tripwire (WAA-FPS-30).
    if (i === setattr) asm.push('\tpush {r0-r3, r12, lr}', '\tbl waa_note_setattr', '\tpop {r0-r3, r12, lr}');
    // WAA-AA-TOUCH: the same kind of tripwire feeds the parked gate.
    if (i === vehicle) asm.push('\tpush {r0-r3, r12, lr}', '\tbl waa_note_vehicle', '\tpop {r0-r3, r12, lr}');
    asm.push(`\tldr ip, .Loff${i}`, `.Lpc${i}:`, '\tadd ip, pc, ip', '\tldr ip, [ip]', '\tbx ip',
      `.Loff${i}:`, `\t.word waa_slots + ${4 * i} - (.Lpc${i} + 8)`, `\t.size ${name}, . - ${name}`);
  });
  asm.push('\t.section .note.GNU-stack,"",%progbits', '');
  const header = `#define WAA_COUNT ${names.length}\n` +
    `#define WAA_CREATE_INDEX ${create}\n` +
    `#define WAA_UPDATE_INDEX ${update}\n` +
    `#define WAA_START_INDEX ${start}\n` +
    `#define WAA_CERT_INDEX ${cert}\n` +
    `#define WAA_SFS_INDEX ${sfs}\n` +
    `#define WAA_STOP_INDEX ${stop}\n` +
    `#define WAA_TOUCH_INDEX ${touch}\n`;
  return { asm: asm.join('\n'), header };
}

export function verifyShim(file, names) {
  const header = execFileSync('readelf', ['-h', file], { encoding: 'utf8' });
  if (!/Class:\s+ELF32/.test(header) || !/Machine:\s+ARM/.test(header) || !/Type:\s+DYN/.test(header))
    throw new Error('Shim is not a 32-bit ARM shared object');
  const dynamic = execFileSync('readelf', ['-d', file], { encoding: 'utf8' });
  const needed = [...dynamic.matchAll(/\(NEEDED\)\s+Shared library: \[([^\]]+)\]/g)].map(m => m[1]).sort();
  if (needed.join(',') !== 'libc.so.6,libdl.so.2,libpthread.so.0') throw new Error(`Unexpected NEEDED: ${needed}`);
  if (!/\bBIND_NOW\b/.test(dynamic)) throw new Error('Shim must bind its PLT eagerly');
  // The CMU's glibc 2.11 loader applies DT_RELCOUNT to each relocation range
  // it processes. LLD emits .rel.dyn and .rel.plt with .ARM.exidx between
  // them, so under non-lazy binding the loader walks .rel.plt alone with a
  // relative count meant for the combined range and mistreats every
  // R_ARM_JUMP_SLOT as R_ARM_RELATIVE; the constructor's first PLT call
  // then jumps through an uninitialized GOT entry. -z nocombreloc keeps the
  // tag out entirely. Either way this guard must stay: it keeps a relapse
  // from reaching the car.
  if (/RELCOUNT/.test(dynamic)) throw new Error('DT_RELCOUNT breaks the CMU 2.11 loader with split rel sections under non-lazy binding');
  if (/SONAME|TEXTREL|RPATH|RUNPATH/.test(dynamic)) throw new Error('Unexpected dynamic tag');
  const syms = symbols(file);
  const exported = syms.filter(f => f[3] === 'FUNC' && f[6] !== 'UND').map(f => f[7]).sort();
  if (exported.join(',') !== [...names].sort().join(',')) throw new Error('Shim exports differ from the stock library');
  // The self-supplied cert verification time (1.0.8) must be compiled in:
  // its status token lives in .rodata, so a build that dropped the path
  // fails here instead of shipping a shim that stays silent at 0x301.
  const rodata = execFileSync('readelf', ['-p', '.rodata', file], { encoding: 'utf8' });
  if (!rodata.includes('cert_time=self')) throw new Error('Shim lacks the cert_time=self token');
  if (!rodata.includes('trans=')) throw new Error('Shim lacks the transition trail token');
  // 1.0.18: the projection-focus answer replaces 1.0.17's NATIVE replay,
  // and the error/stream-focus observers must be compiled in.
  for (const token of ['vfocus=proj', 'vstate=', 'err=', 'sfs=', 'sreq=', 'wireless=observe', 'jstart=',
    'cmflag=', 'err_skip=', 'setattr=before-start', 'attr=fps30', 'attr=stock', 'stop_session=', 'start_retry=']) {
    if (!rodata.includes(token)) throw new Error(`Shim lacks the ${token} token`);
  }
  if (rodata.includes('vfocus=sent')) throw new Error('Shim still carries the 1.0.17 NATIVE focus replay');
  if (syms.some(f => f[3] === 'OBJECT' && f[6] !== 'UND')) throw new Error('Shim exports data');
  for (const f of syms.filter(f => f[6] === 'UND' && f[7])) {
    const version = /@(GLIBC_[0-9.]+)/.exec(f[7])?.[1];
    if (version && version !== 'GLIBC_2.4') throw new Error(`Needs ${f[7]}`);
  }
}

// Verification-time stamp for the shim's self-supplied cert time (1.0.8):
// the package build date as UTC seconds. SOURCE_DATE_EPOCH wins when set;
// otherwise the git commit time, so rebuilding the same source reproduces
// the binary byte for byte. A floor rejects garbage without a constant
// that could rot.
function buildEpoch() {
  const env = process.env.SOURCE_DATE_EPOCH;
  if (env !== undefined) {
    if (!/^[0-9]+$/.test(env) || Number(env) < 1000000000) throw new Error('SOURCE_DATE_EPOCH must be UTC seconds');
    return env;
  }
  const stamped = execFileSync('git', ['-C', path.join(here, '..'), 'log', '-1', '--format=%ct'],
    { encoding: 'utf8' }).trim();
  if (!/^[0-9]+$/.test(stamped) || Number(stamped) < 1000000000) throw new Error('Cannot determine build epoch from git');
  return stamped;
}

export function buildShim(rootfs) {
  const names = exportNames(rootfs);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-step5c-build-'));
  try {
    const { asm, header } = generate(names);
    fs.writeFileSync(path.join(dir, 'exports.S'), asm);
    fs.writeFileSync(path.join(dir, 'exports.h'), header);
    const output = path.join(dir, 'libaap_interface.so');
    execFileSync(process.env.CC || 'clang', [
      '--target=armv7a-linux-gnueabi', '-march=armv7-a', '-marm', '-mfloat-abi=soft',
      `-DWAA_BUILD_EPOCH=${buildEpoch()}`,
      '-Os', '-fPIC', '-ffreestanding', '-fno-builtin', '-fvisibility=hidden',
      '-fno-stack-protector', '-fno-exceptions', '-fno-unwind-tables', '-fno-asynchronous-unwind-tables',
      '-nostdlib', '-shared', '-fuse-ld=lld', '-Wl,--hash-style=both', '-Wl,--build-id=none',
      '-Wl,--no-undefined', '-Wl,-z,noexecstack', '-Wl,-z,now', '-Wl,-z,nocombreloc',
      // One linker thread: under load, threaded LLD once emitted .rel.dyn in
      // a different order and broke the byte-for-byte rebuild check.
      '-Wl,--threads=1',
      '-I', dir, '-o', output,
      path.join(here, 'shim.c'), path.join(dir, 'exports.S'),
      path.join(rootfs, 'lib/libdl.so.2'), path.join(rootfs, 'lib/libpthread.so.0'),
      path.join(rootfs, 'lib/libc.so.6'),
    ]);
    verifyShim(output, names);
    return { data: fs.readFileSync(output), names };
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

// 1.0.68: the raw AAC-LC -> ADTS hook (aac-hook.S), a flat blob that
// stick.sh writes into the running aap_service. Its sha256 must equal the
// AAC_HOOK_SHA256 pin in stick.sh, and it must fit the 0x800-byte cave.
function buildAacHook() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-step5c-build-'));
  try {
    const obj = path.join(dir, 'aac-hook.o'), bin = path.join(dir, 'aac-hook.bin');
    execFileSync(process.env.CC || 'clang', ['--target=armv7a-linux-gnueabi', '-march=armv7-a', '-marm',
      '-mfloat-abi=soft', '-c', '-o', obj, path.join(here, 'aac-hook.S')]);
    execFileSync(process.env.OBJCOPY || 'llvm-objcopy', ['-O', 'binary', '-j', '.text', obj, bin]);
    const data = fs.readFileSync(bin);
    const pin = /^AAC_HOOK_SHA256=([0-9a-f]{64})$/m.exec(fs.readFileSync(path.join(here, 'stick.sh'), 'utf8'))?.[1];
    const words = /^AAC_HOOK_WORDS=([0-9]+)$/m.exec(fs.readFileSync(path.join(here, 'stick.sh'), 'utf8'))?.[1];
    if (hash(data) !== pin) throw new Error(`aac-hook.bin ${hash(data)} != stick.sh AAC_HOOK_SHA256 ${pin}`);
    if (data.length % 4 || data.length / 4 !== Number(words) || data.length > 0x800)
      throw new Error(`aac-hook.bin is ${data.length} bytes, stick.sh expects ${words} words`);
    return data;
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

function buildResponder(source = 'responder.c', name = 'waa-handshake') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-step5c-build-'));
  const output = path.join(dir, name);
  try {
    execFileSync(process.env.CC || 'clang', [
      '--target=armv7a-linux-gnueabi', '-march=armv7-a', '-mfloat-abi=soft',
      '-Os', '-ffreestanding', '-fno-builtin', '-fno-stack-protector',
      '-fomit-frame-pointer', '-nostdlib', '-static', '-fuse-ld=lld',
      '-Wl,--build-id=none', '-Wl,-e,_start', '-Wl,--threads=1',
      '-o', output, path.join(here, source),
    ]);
    const data = fs.readFileSync(output);
    if (data.subarray(0, 4).toString('hex') !== '7f454c46' ||
        data[4] !== 1 || data[5] !== 1 || data.readUInt16LE(18) !== 40) {
      throw new Error('Responder is not a 32-bit little-endian ARM ELF');
    }
    return data;
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

// 1.1.0: the RTL8811AU/8821AU driver for WAA-USB-WIFI, built separately
// (usbwifi/build-8821au.sh) against the car's 3.0.35 kernel and TI
// compat-wireless headers. Checked here: ARM relocatable ELF, the car's exact
// vermagic, the rtl8821au driver name and no undefined symbol outside what the
// car's kernel and loaded modules export (usbwifi/car-symbols.txt).
export const CAR_VERMAGIC = 'vermagic=3.0.35 SMP preempt mod_unload ARMv7 ';
export function verifyUsbWifiModule(file, rootfs) {
  const data = fs.readFileSync(file);
  if (data.subarray(0, 4).toString('hex') !== '7f454c46' || data[4] !== 1 || data[5] !== 1 ||
      data.readUInt16LE(16) !== 1 || data.readUInt16LE(18) !== 40)
    throw new Error('8821au.ko is not a 32-bit little-endian ARM relocatable ELF');
  const modinfo = execFileSync('readelf', ['-p', '.modinfo', file], { encoding: 'utf8' });
  if (!modinfo.includes(CAR_VERMAGIC)) throw new Error('8821au.ko vermagic does not match the car kernel');
  if (!data.includes(Buffer.from('rtl8821au\0'))) throw new Error('8821au.ko lacks the rtl8821au driver name');
  if (rootfs) {
    const have = carSymbols(rootfs);
    const missing = staticSymbols(file).filter(f => f[6] === 'UND' && f[7]).map(f => f[7]).filter(n => !have.has(n));
    if (missing.length) throw new Error(`8821au.ko needs symbols the car may lack: ${missing.join(', ')}`);
  }
  return data;
}
const staticSymbols = file => execFileSync('readelf', ['-s', '-W', file], { encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\n').map(line => line.trim().split(/\s+/)).filter(f => /^[0-9]+:$/.test(f[0]));
// What the car can resolve, conservatively: every symbol a stock module
// imports (the kernel or another module must export it) and every symbol a
// stock module exports (__ksymtab_<name>).
export function carSymbols(rootfs) {
  const have = new Set();
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name.endsWith('.ko')) {
        for (const f of staticSymbols(p)) {
          if (!f[7]) continue;
          if (f[6] === 'UND') have.add(f[7]);
          else if (f[7].startsWith('__ksymtab_')) have.add(f[7].slice('__ksymtab_'.length));
        }
      }
    }
  };
  walk(path.join(rootfs, 'lib/modules/3.0.35'));
  // Unconditional EXPORT_SYMBOL(_GPL) in i.MX 3.0.35 (kernel/time/timekeeping.c,
  // kernel/signal.c, net/core/dev.c, lib/string.c, kernel/softirq.c) that no
  // stock module happens to import. 8821au.ko is GPL.
  for (const n of ['get_monotonic_boottime', 'kill_pid', 'napi_gro_receive', 'strpbrk', '__tasklet_hi_schedule']) have.add(n);
  return have;
}

export function build(launcherDir, rootfs, output, usbWifiKo = process.env.WAA_USBWIFI_KO) {
  const files = new Map();
  const readPinned = (name, digest) => {
    const source = path.join(launcherDir, name);
    if (!fs.lstatSync(source).isFile()) throw new Error(`Not a regular file: ${name}`);
    const data = fs.readFileSync(source);
    if (hash(data) !== digest) throw new Error(`Launcher integrity check failed: ${name}`);
    files.set(name, data);
    return data;
  };

  const launcherName = readPinned('LAUNCHER.NAME', pinned['LAUNCHER.NAME']).toString().trimEnd();
  if (launcherName.includes('/') || launcherName.includes('\n')) throw new Error('Invalid launcher name');
  readPinned(launcherName, pinned['@launcher']);
  readPinned('TOUCHTUNE.ID', pinned['TOUCHTUNE.ID']);
  readPinned('jci-autoupdate', pinned['jci-autoupdate']);
  files.set('install-patches.sh', fs.readFileSync(path.join(here, 'stick.sh')));
  files.set('pty-watch.awk', fs.readFileSync(path.join(here, 'pty-watch.awk')));
  files.set('throughput-watch.awk', fs.readFileSync(path.join(here, 'throughput-watch.awk')));
  files.set('tx-trace.sh', fs.readFileSync(path.join(here, 'tx-trace.sh')));
  files.set('tx-trace.awk', fs.readFileSync(path.join(here, 'tx-trace.awk')));
  files.set('hotspot-auto.sh', fs.readFileSync(path.join(here, 'hotspot-auto.sh')));
  files.set('hotspot-scan.awk', fs.readFileSync(path.join(here, 'hotspot-scan.awk')));
  files.set('join-watch', buildResponder('join-watch.c', 'join-watch'));
  files.set('wl-cca', buildResponder('wl-cca.c', 'wl-cca'));
  files.set('waa-handshake', buildResponder());
  for (const name of ['install-patches.sh', 'pty-watch.awk'])
    if (files.get(name).includes(13)) throw new Error(`${name} must use LF line endings`);
  files.set('aawl-shim.so', buildShim(rootfs).data);
  files.set('aac-hook.bin', buildAacHook());
  if (usbWifiKo) files.set('8821au.ko', verifyUsbWifiModule(usbWifiKo, rootfs));
  // 1.3.0: the permanent install (resident.sh) and what it runs at boot.
  if (usbWifiKo) for (const f of RESIDENT) files.set(f, fs.readFileSync(path.join(here, f)));

  const version = /^WAA_STEP5C_VERSION=([0-9]+\.[0-9]+\.[0-9]+)$/m
    .exec(files.get('install-patches.sh').toString())?.[1];
  if (!version) throw new Error('stick.sh has no WAA_STEP5C_VERSION');
  const shimVersion = /#define SHIM_VERSION "([0-9.]+)"/.exec(fs.readFileSync(path.join(here, 'shim.c'), 'utf8'))?.[1];
  if (shimVersion !== version) throw new Error(`shim.c version ${shimVersion} != stick.sh ${version}`);
  files.set('README.txt', fs.readFileSync(path.join(here, 'README.txt')));
  // CRLF so Windows Notepad of any age shows separate lines. User-edited, so
  // it is not in PAYLOAD.SHA256.
  if (usbWifiKo) files.set('settings.txt', Buffer.from(fs.readFileSync(path.join(here, 'settings.txt'), 'utf8').replace(/\n/g, '\r\n')));
  files.set('LICENSE', fs.readFileSync(path.join(launcherDir, 'LICENSE')));
  // This project's notice first, then the launcher's own, unmodified.
  files.set('NOTICE', Buffer.concat([fs.readFileSync(path.join(here, '..', 'NOTICE')),
    Buffer.from('\n==== TouchTune launcher notice ====\n\n'), fs.readFileSync(path.join(launcherDir, 'NOTICE'))]));
  if (usbWifiKo) files.set('GPL-2.0.txt', fs.readFileSync(path.join(here, '..', 'driver', 'GPL-2.0.txt')));
  files.set('SOURCE.txt', Buffer.from(
    `Wireless Android Auto Mod ${version}. The complete source is published next to this download.\n` +
    'aawl-shim.so is built from shim.c; it contains no Mazda code and forwards to the stock library on the car.\n' +
    'aac-hook.bin is assembled from aac-hook.S; it contains no Mazda code (it adds ADTS headers in memory only).\n' +
    (usbWifiKo ? '8821au.ko is the Realtek RTL8811AU/RTL8821AU driver (GPL-2.0, github.com/morrownr/8821au-20210708, commit 1a81999), built for the car kernel by driver/build-8821au.sh.\n' +
      'Its complete corresponding source is the driver-source archive published next to this download. Licence text: GPL-2.0.txt.\n' : '') +
    'Handshake protocol derived from nisargjhaveri/WirelessAndroidAutoDongle (GPL-3.0-or-later).\n' +
    'Unmodified TouchTune launcher: https://github.com/Miatafy/TouchTune (GPL-3.0-or-later).\n' +
    'INSTALL changes one startup file on the car, /jci/scripts/stage_gap2.sh, and UNINSTALL restores it. RUN ONCE changes nothing permanently.\n'));

  const runtime = ['install-patches.sh', 'aawl-shim.so', 'aac-hook.bin', 'pty-watch.awk', 'throughput-watch.awk', 'tx-trace.sh', 'tx-trace.awk', 'hotspot-auto.sh', 'hotspot-scan.awk', 'join-watch', 'wl-cca',
    'waa-handshake', 'TOUCHTUNE.ID', 'LAUNCHER.NAME', 'jci-autoupdate', ...(usbWifiKo ? ['8821au.ko', ...RESIDENT] : [])];
  files.set('PAYLOAD.SHA256', Buffer.from(runtime.map(rel => `${hash(files.get(rel))}  ${rel}\n`).join('')));

  // No SSH key may ship: it would open other people's cars to its owner.
  for (const [rel, data] of files)
    if (/(ssh-(rsa|ed25519)|ecdsa-sha2-nistp[0-9]+) AAAA[A-Za-z0-9+/]{20}/.test(data.toString('latin1')))
      throw new Error(`Embedded SSH key: ${rel}`);

  fs.mkdirSync(output);
  const usb = path.join(output, 'usb');
  fs.mkdirSync(usb);
  for (const [rel, data] of files) {
    const dest = path.join(usb, rel);
    const executable = ['install-patches.sh', 'waa-handshake', 'join-watch', 'wl-cca'].includes(rel);
    fs.writeFileSync(dest, data, { flag: 'wx', mode: executable ? 0o755 : 0o644 });
    fs.utimesSync(dest, new Date('2026-10-07T00:00:00Z'), new Date('2026-10-07T00:00:00Z'));
    if (hash(fs.readFileSync(dest)) !== hash(data)) throw new Error(`Read-back mismatch: ${rel}`);
  }

  const zip = path.join(output, `wireless-aa-step5c-${version}.zip`);
  execFileSync('zip', ['-q', '-X', zip, ...files.keys()], { cwd: usb, env: { ...process.env, TZ: 'UTC' } });
  execFileSync('unzip', ['-tq', zip]);
  const verify = fs.mkdtempSync(path.join(output, 'verify-'));
  try {
    execFileSync('unzip', ['-q', zip, '-d', verify]);
    for (const [rel, data] of files)
      if (hash(fs.readFileSync(path.join(verify, rel))) !== hash(data))
        throw new Error(`ZIP read-back mismatch: ${rel}`);
  } finally {
    fs.rmSync(verify, { recursive: true });
  }
  const digest = hash(fs.readFileSync(zip));
  fs.writeFileSync(`${zip}.sha256`, `${digest}  ${path.basename(zip)}\n`, { flag: 'wx' });
  return { zip, sha256: digest, files: files.size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [launcherDir, rootfs, output] = process.argv.slice(2);
  if (!launcherDir || !rootfs || !output) {
    console.error('Usage: node build.mjs LAUNCHER_USB ROOTFS NEW_OUTPUT_DIR');
    process.exit(1);
  }
  console.log(JSON.stringify(build(path.resolve(launcherDir), path.resolve(rootfs), path.resolve(output)), null, 2));
}
