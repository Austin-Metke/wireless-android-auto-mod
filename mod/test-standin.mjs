#!/usr/bin/env node
// Runs the shell parts of the suite without any Mazda file. A throw-away copy
// of mod/ gets stand-ins with the same names, and the pinned hashes in that
// copy are changed to the stand-ins'. It proves the scripts' logic, not that
// they fit the real firmware: test.mjs with the real rootfs stays the release
// test.
// Usage: node test-standin.mjs ARM_BUSYBOX [part ...]
//   parts: a to n of "test.mjs --usbwifi-only", and resident, early, settings,
//   hold, wait-aapa, fast-start, open-connect. None named: all that work this way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const ARM = ['--target=armv7a-linux-gnueabi', '-march=armv7-a', '-marm', '-mfloat-abi=soft', '-ffreestanding',
  '-fno-builtin', '-w', '-nostdlib', '-shared', '-fuse-ld=lld', '-Wl,--build-id=none'];

// The attribute files hold only what the scripts and the shim look for.
const xml = ucp => `<attributes>
    <!-- stand-in${ucp ? ' UCP' : ''} -->
    <video>
        <resolution><value>800x480</value><fps>60</fps></resolution>
    </video>
    <input_devices>
        <keys>15</keys>
    </input_devices>
    <navigation>
        <subscribe>FALSE</subscribe>
    </navigation>
</attributes>
`;

export function standin(busybox) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-standin-'));
  const mod = path.join(work, 'mod'), rootfs = path.join(work, 'rootfs');
  const put = (f, s, mode = 0o644) => { const p = path.join(rootfs, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, { mode }); return p; };
  for (const d of ['mod', 'driver', 'launcher']) fs.cpSync(path.join(here, '..', d), path.join(work, d), { recursive: true });
  fs.copyFileSync(path.join(here, '..', 'NOTICE'), path.join(work, 'NOTICE'));
  put('bin/busybox', fs.readFileSync(busybox), 0o755);
  put('usr/bin/openssl', '', 0o755);

  // C libraries with the one symbol version the shim may ask for.
  const lib = (name, out, names, map = 'GLIBC_2.4') => {
    const c = path.join(work, 'x.c'), m = path.join(work, 'x.map'), o = path.join(rootfs, out);
    fs.mkdirSync(path.dirname(o), { recursive: true });
    fs.writeFileSync(c, names.map(n => `void ${n}(void) {}\n`).join(''));
    fs.writeFileSync(m, `${map} { global: ${names.join('; ')}; local: *; };\n`);
    execFileSync(process.env.CC || 'clang', [...ARM, `-Wl,-soname,${name}`, ...(map ? [`-Wl,--version-script,${m}`] : []), '-o', o, c]);
  };
  lib('libdl.so.2', 'lib/libdl.so.2', ['dlopen', 'dlsym']);
  lib('libpthread.so.0', 'lib/libpthread.so.0', ['open', 'write', 'close', 'read', 'pthread_create', 'pthread_detach']);
  lib('libc.so.6', 'lib/libc.so.6', ['snprintf', 'strlen', 'times', 'sleep', 'socket', 'ioctl', 'time', 'poll', 'open', 'write', 'close', 'read']);
  const need = ['aap_create_session', 'aap_update_info', 'aap_start_session', 'aap_set_cert_verification_time', 'aap_send_stream_focus_state',
    'aap_set_attributes', 'aap_stop_session', 'aap_send_vehicle_data', 'aap_send_touch_input'];
  lib('libaap_interface.so', 'usr/lib/libaap_interface.so', [...need, ...Array.from({ length: 236 - need.length }, (_, i) => `aap_standin_${i}`)], '');

  put('usr/bin/aap_service', 'stand-in aap_service\n', 0o755);
  put('jci/aapa/blmjciaapa.so', 'stand-in blmjciaapa\n');
  put('jci/lvds/lvds_service', 'stand-in lvds_service\n');
  for (const f of ['bds/bds', 'lib/libjcibds-interface-common.so', 'lib/libjcibds-interface-dbus.so', 'lib/libjcibdsdbusservice.so']) put(`jci/${f}`, `stand-in ${f}\n`);
  put('jci/bds/BdsConfiguration.xml', '<bds>\n    <gap enableRoleSwitch="false"/>\n    <serviceConfiguration>\n    </serviceConfiguration>\n</bds>\n');
  const attr = ['aap_system_attributes.xml', 'aap_system_attributes_UCP.xml'].map((f, i) => put(`etc/${f}`, xml(i === 1)));

  // The pins: only the copy is changed.
  const stick = path.join(mod, 'stick.sh');
  let src = fs.readFileSync(stick, 'utf8');
  const pin = (name, value) => { const re = new RegExp(`^${name}=[0-9a-f]{64}$`, 'm'); if (!re.test(src)) throw new Error(`stick.sh has no ${name}`); src = src.replace(re, `${name}=${value}`); };
  const at = f => sha(path.join(rootfs, f));
  pin('LIB_SHA256', at('usr/lib/libaap_interface.so')); pin('AAPA_SHA256', at('jci/aapa/blmjciaapa.so')); pin('SVC_SHA256', at('usr/bin/aap_service'));
  pin('BDS_SHA256', at('jci/bds/BdsConfiguration.xml')); pin('LVDS_SHA256', at('jci/lvds/lvds_service'));
  src = src.replace(/^( {12}(bds\/bds|lib\/libjcibds[a-z.-]*)\) expected=)[0-9a-f]{64}/gm, (_, a, f) => a + at(`jci/${f}`));
  const fps = src.match(/^fps_xml\(\) \{\n[\s\S]*?^\}\n/m)[0];
  attr.forEach((f, i) => {
    const n = i ? 'ATTR_UCP' : 'ATTR', out = path.join(work, 'fps.xml');
    execFileSync('/usr/bin/qemu-arm-static', [path.join(rootfs, 'bin/busybox'), 'sh', '-c', `${fps}\nfps_xml "$1" "$2"`, 'sh', f, out]);
    pin(`${n}_SHA256`, sha(f)); pin(`${n}_FPS_SHA256`, sha(out));
  });
  fs.writeFileSync(stick, src);
  const edit = (f, ...pairs) => { let s = fs.readFileSync(path.join(mod, f), 'utf8'); for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error(`${f}: ${a}`); s = s.replaceAll(a, b); } fs.writeFileSync(path.join(mod, f), s); };
  edit('build.mjs', ['e9eb5e0d42719c98efc5ef86a270b4b3c86467aced55d4c8158bd99e06bbd436', at('usr/lib/libaap_interface.so')]);
  // openssl only makes digests here: the computer's own does.
  edit('test.mjs', ["wrapper('openssl', path.join(rootfs, 'usr/bin/openssl'));", "fs.symlinkSync('/usr/bin/openssl', path.join(bin, 'openssl'));"],
    // Run below, on the completed package; voice-tail needs the real program.
    ["if (!/^[e-m]$/.test(process.env.WAA_TEST_PART || '')) {", 'if (false) {']);
  edit('test-fast-start.mjs', ["${'/usr/bin/qemu-arm-static'} -L ${rootfs} ${rootfs}/usr/bin/openssl", '/usr/bin/openssl']);
  edit('test-double.mjs', ['#!/usr/bin/node\n', `#!${process.execPath}\n`]);
  return { work, mod, rootfs, launcher: path.join(work, 'launcher') };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [busybox, ...named] = process.argv.slice(2);
  if (!busybox) { console.error('Usage: node test-standin.mjs ARM_BUSYBOX [part ...]'); process.exit(1); }
  const s = standin(path.resolve(busybox));
  const { build } = await import(path.join(s.mod, 'build.mjs'));
  process.env.SOURCE_DATE_EPOCH ??= '1798000000';
  const usb = path.join(s.work, 'package/usb');
  build(s.launcher, s.rootfs, path.join(s.work, 'package'));
  // The package without the real driver, completed as test.mjs does.
  const extra = ['boot.sh', 'early.sh', 'rescue.sh', 'resident.sh', 'stage_2.hooked.sh', 'stage_gap2.hooked.sh', 'usb-ids.txt'];
  fs.writeFileSync(path.join(usb, '8821au.ko'), 'stand-in 8821au\n');
  for (const f of [...extra, 'settings.txt']) fs.copyFileSync(path.join(s.mod, f), path.join(usb, f));
  fs.appendFileSync(path.join(usb, 'PAYLOAD.SHA256'), ['8821au.ko', ...extra].map(f => `${sha(path.join(usb, f))}  ${f}\n`).join(''));
  const own = { resident: [s.rootfs, usb], early: [s.rootfs, usb], settings: [s.rootfs], hold: [s.rootfs], 'wait-aapa': [s.rootfs], 'fast-start': [s.rootfs], 'open-connect': [s.rootfs, usb] };
  const parts = named.length ? named : [...Object.keys(own).filter(p => fs.existsSync(path.join(s.mod, `test-${p}.mjs`))), ...'cefghijklmn'];
  // Side by side: every case has its own fake car. A few at a time, because
  // some cases check how long a step takes.
  const bad = [], queue = [...parts];
  const run = p => new Promise(done => {
    const args = own[p] ? [`test-${p}.mjs`, ...own[p]] : ['test.mjs', s.rootfs, s.launcher, '--usbwifi-only'];
    const k = spawn(process.execPath, args, { cwd: s.mod, env: { ...process.env, ...(own[p] ? {} : { WAA_TEST_PART: p }) } });
    let out = ''; for (const f of [k.stdout, k.stderr]) f.on('data', d => { out += d; });
    k.on('close', code => { if (code) bad.push(p); console.log(`==== ${p}: ${code ? 'FAILED' : 'passed'}\n${code ? out.slice(process.env.WAA_FULL ? 0 : -6000) : out.trim()}`); done(); });
  });
  await Promise.all([1, 2, 3].map(async () => { while (queue.length) await run(queue.shift()); }));
  if (!process.env.WAA_KEEP) fs.rmSync(s.work, { recursive: true, force: true });
  if (bad.length) { console.error(`failed: ${bad.join(' ')}`); process.exit(1); }
}
