// Exercise wl-sg's ACX_SG_CFG (22) request encoding and reply parser under
// qemu. The WAA_SG_TEST build writes its TESTMODE request to stderr and
// parses one reply batch from stdin with family id 42. If WAA_WL12XX_KO
// names the car's 324A wl12xx.ko, the compiled defaults are also checked
// against its default_conf.sg bytes (.rodata+0x154).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const qemu = '/usr/bin/qemu-arm-static';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-wl-sg-'));
const exe = path.join(work, 'wl-sg-test');
execFileSync(process.env.CC || 'clang', ['--target=armv7a-linux-gnueabi', '-march=armv7-a',
  '-mfloat-abi=soft', '-Os', '-ffreestanding', '-fno-builtin', '-fno-stack-protector',
  '-fomit-frame-pointer', '-nostdlib', '-static', '-fuse-ld=lld', '-Wl,--build-id=none',
  '-Wl,-e,_start', '-DWAA_SG_TEST', '-o', exe, path.join(here, 'wl-sg.c')]);

const defaults = [10, 180, 10, 180, 10, 80, 10, 80, 8, 8, 20, 20, 20, 35, 16, 35, 32, 50, 28, 50,
  10, 20, 75, 15, 27, 17, 170, 50, 100, 800, 200, 200, 0, 0, 0, 1, 0, 60, 5000, 1200, 1000, 1, 19, 6,
  10, 10, 2, 5, 30, 3, 10, 2, 0, 25, 25, ...Array(12).fill(0)];
assert.equal(defaults.length, 67);
const ko = process.env.WAA_WL12XX_KO;
if (ko) {
  const d = fs.readFileSync(ko);
  // .rodata file offset from the section header, then default_conf at +0x154.
  const shoff = d.readUInt32LE(32), shentsize = d.readUInt16LE(46), shnum = d.readUInt16LE(48);
  const shstr = shoff + d.readUInt16LE(50) * shentsize, strOff = d.readUInt32LE(shstr + 16);
  let rodata = -1;
  for (let i = 0; i < shnum; i++) {
    const s = shoff + i * shentsize, name = d.toString('latin1', strOff + d.readUInt32LE(s), strOff + d.readUInt32LE(s) + 8);
    if (name === '.rodata\0') rodata = d.readUInt32LE(s + 16);
  }
  assert.notEqual(rodata, -1);
  const car = Array.from({ length: 67 }, (_, i) => d.readUInt32LE(rodata + 0x154 + 4 * i));
  assert.deepEqual(car, defaults);
}

const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
const nla = (type, data = Buffer.alloc(0), len = 4 + data.length) => {
  const pad = Buffer.alloc((4 - (data.length % 4)) % 4);
  return Buffer.concat([u16(len), u16(type), data, pad]);
};
const msg = (type, body, seq = 2) =>
  Buffer.concat([u32(16 + body.length), u16(type), u16(0), u32(seq), u32(0), body]);
const command = (status, params, size = 576) => {
  const b = Buffer.alloc(size, 0);
  b.writeUInt16LE(1, 0); b.writeUInt16LE(status, 2); b.writeUInt16LE(22, 4); b.writeUInt16LE(272, 6);
  params.forEach((v, i) => { if (8 + 4 * i + 4 <= size) b.writeUInt32LE(v, 8 + 4 * i); });
  return b;
};
const answer = (data, cmd = 45, seq = 2, family = 42) => msg(family, Buffer.concat([Buffer.from([cmd, 1, 0, 0]),
  nla(1, u32(0)), nla(69, nla(3, data))]), seq);
const ack = (code, seq = 2) => msg(2, Buffer.concat([u32(code), Buffer.alloc(16)]), seq);
const call = (args, messages) => {
  const r = spawnSync(qemu, [exe, ...args], { input: Buffer.concat(messages) });
  assert.equal(r.status, 0);
  return { out: r.stdout.toString().trim(), request: r.stderr };
};
const acx = params => {
  const b = Buffer.alloc(280);
  params.forEach((v, i) => b.writeUInt32LE(v, 8 + 4 * i));
  b[276] = 0xff;
  return b;
};
const requestHex = (cmd, data) => {
  const testdata = Buffer.concat([nla(1, u32(cmd)), nla(4, u32(22)), ...(data ? [nla(3, data)] : [])]);
  const body = Buffer.concat([Buffer.from([45, 0, 0, 0]), nla(3, u32(3)), nla(69, testdata)]);
  return msg(42, body).toString('hex').replace(/^.{12}0000/, m => m.slice(0, 12) + '0500');
};

try {
  // Read: TESTDATA { CMD_ID 2, IE_ID 22 }, flags REQUEST|ACK.
  assert.equal(call(['3'], []).request.toString('hex'), requestHex(2));
  assert.equal(call(['3'], [answer(command(1, defaults)), ack(0)]).out,
    'st=ok status=1 ie=22 len=272 default=1');
  const live = defaults.slice(); live[53] = 15; live[54] = 60; live[38] = 123456;
  assert.equal(call(['3'], [answer(command(1, live)), ack(0)]).out,
    'st=ok status=1 ie=22 len=272 default=0 38=123456 53=15 54=60');
  assert.equal(call(['3'], [ack(-5)]).out, 'st=err code=5');
  assert.equal(call(['3'], []).out, 'st=none');
  assert.equal(call(['3'], [answer(command(1, defaults, 200)), ack(0)]).out, 'st=none');
  assert.equal(call(['3'], [answer(command(1, defaults), 45, 7), ack(0, 7)]).out, 'st=none');
  const bad = answer(command(1, defaults)); bad.writeUInt16LE(900, 20);
  assert.equal(call(['3'], [bad, ack(0)]).out, 'st=none');
  // Write: CMD_ID 3, IE_ID 22, DATA = 280-byte ACX of defaults + overrides.
  assert.equal(call(['3', 'set'], []).request.toString('hex'), requestHex(3, acx(defaults)));
  const tuned = defaults.slice(); tuned[53] = 15; tuned[54] = 60; tuned[49] = 1;
  const w = call(['3', 'set', '53=15', '54=60', '49=1'], [ack(0)]);
  assert.equal(w.request.toString('hex'), requestHex(3, acx(tuned)));
  assert.equal(w.out, 'st=ok wrote 49=1 53=15 54=60');
  assert.equal(call(['3', 'set', '53=25'], [ack(0)]).out, 'st=ok wrote');
  assert.equal(call(['3', 'set', '53=15'], [ack(-5)]).out, 'st=err code=5');
  assert.equal(call(['3', 'set', '53=15'], []).out, 'st=none');
  // Coexistence mode: CMD_ID 3, IE_ID 21 (ACX_SG_ENABLE), DATA = 12 bytes,
  // the mode at byte 8 (wl1271_acx_sg_enable's layout).
  const sgEnable = m => { const b = Buffer.alloc(12); b[8] = m; return b; };
  const modeHex = m => {
    const testdata = Buffer.concat([nla(1, u32(3)), nla(4, u32(21)), nla(3, sgEnable(m))]);
    return msg(42, Buffer.concat([Buffer.from([45, 0, 0, 0]), nla(3, u32(3)), nla(69, testdata)]))
      .toString('hex').replace(/^.{12}0000/, x => x.slice(0, 12) + '0500');
  };
  for (const m of [0, 1, 2]) {
    const r = call(['3', 'mode', String(m)], [ack(0)]);
    assert.equal(r.request.toString('hex'), modeHex(m));
    assert.equal(r.out, `st=ok mode=${m}`);
  }
  assert.equal(call(['3', 'mode', '2'], [ack(-5)]).out, 'st=err code=5');
  assert.equal(call(['3', 'mode', '2'], []).out, 'st=none');
  // Refused before any request.
  for (const args of [[], ['0'], ['x'], ['3', 'sett'], ['3', 'set', '67=1'], ['3', 'set', '53'],
    ['3', 'set', '53=100001'], ['3', 'set', '=5'], ['3', 'set', '53=-1'], ['3', 'set', '1234567=1'], ['3', 'get'],
    ['3', 'mode'], ['3', 'mode', '3'], ['3', 'mode', '12'], ['3', 'mode', '1', 'x'], ['3', 'mod', '1'], ['3', 'mode', '-1']])
    assert.equal(spawnSync(qemu, [exe, ...args], { input: '' }).status, 2, args.join(' '));
  console.log(`wl-sg: ACX_SG_CFG read/write requests, replies and argument checks passed${ko ? ' (defaults match wl12xx.ko)' : ''}.`);
} finally {
  fs.rmSync(work, { recursive: true });
}
