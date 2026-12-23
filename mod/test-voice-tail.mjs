// voice_tail_apply (1.4.0) on Mazda's real bytes in a sparse /proc/PID/mem.
// Usage: node test-voice-tail.mjs ROOTFS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const here = path.dirname(new URL(import.meta.url).pathname), rootfs = path.resolve(process.argv[2]);
const src = fs.readFileSync(path.join(here, 'stick.sh'), 'utf8');
const part = src.slice(src.indexOf('VT_LDR='), src.indexOf('aap_timeouts_apply() {'));
const lib = fs.readFileSync(path.join(rootfs, 'jci/aapa/blmjciaapa.so'));
const w = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-tail-'));
fs.mkdirSync(path.join(w, 'proc/7'), { recursive: true });
const mem = path.join(w, 'proc/7/mem'), maps = path.join(w, 'proc/7/maps');
const run = (base, { tail = 'on', edit, map = '/jci/aapa/blmjciaapa.so', ro } = {}) => {
  const text = Buffer.from(lib.subarray(0, 0xc0000)); edit?.(text);
  fs.rmSync(mem, { force: true }); const fd = fs.openSync(mem, 'w'); fs.writeSync(fd, text, 0, text.length, base); fs.closeSync(fd);
  if (ro) fs.chmodSync(mem, 0o444);
  const h = base.toString(16).padStart(8, '0');
  fs.writeFileSync(maps, `00008000-0000a000 r-xp 00000000 b3:01 9 /jci/jci\n${h}-${(base + 0x100000).toString(16)} r-xp 00000000 b3:01 10 ${map}\n`);
  const out = execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', '-c',
    `WAA_ROOT=${w} AAPA=a SET_TAIL=${tail}\nkv() { echo "$1=$2"; }; proc_pid() { echo 7; }\n${part}\nvoice_tail_apply`],
  { encoding: 'utf8', env: { ...process.env, PATH: process.env.WAA_BB_PATH || process.env.PATH } }).trim();
  const after = Buffer.alloc(text.length), f = fs.openSync(mem, 'r'); fs.readSync(f, after, 0, after.length, base); fs.closeSync(f);
  const diff = []; for (let i = 0; i < text.length; i += 4) if (text.readUInt32LE(i) !== after.readUInt32LE(i)) diff.push(i);
  return { out, diff, after };
};
try {
  for (const base of [0x41a00000, 0xb6123000]) {
    const r = run(base); assert.equal(r.out, 'voice_tail=999ms'); assert.deepEqual(r.diff, [0xade50, 0xae01c]);
    // The guidance case now loads the voice constant; music's own is unchanged.
    const ins = r.after.readUInt32LE(0xade50); assert.equal(ins >>> 12, 0xe59f3);
    assert.equal(0xade50 + 8 + (ins & 0xfff), 0xae01c); assert.equal(r.after.readUInt32LE(0xae01c), 999000000); assert.equal(r.after.readUInt32LE(0xae018), 200000000);
  }
  console.log('ok - guidance and voice wait 999 ms, music 200 ms, nothing else changes');
  for (const [name, o, out] of [['switched off', { tail: 'off' }, 'off'], ['other library version', { edit: t => t.writeUInt32LE(1, 0xae01c) }, 'mismatch'],
    ['library not loaded', { map: '/jci/other.so' }, 'no-map'], ['memory not writable', { ro: true }, 'write-fail']]) {
    const r = run(0x41a00000, o); assert.equal(r.out, `voice_tail=${out}`, name); assert.deepEqual(r.diff, [], name); console.log(`ok - ${name}: unchanged`);
  }
} finally { fs.rmSync(w, { recursive: true, force: true }); }
