// Exercise wl-cca's request encoding and reply parser under qemu, for the
// read (1.0.45) and the write (1.0.46). The WAA_CCA_TEST build writes its
// TESTMODE request to stderr and parses one reply batch from stdin with
// family id 42; the production build (build.mjs) has no such branch. Numbers are the nl80211/genetlink UAPI
// values and the wl12xx testmode layout checked in the car's modules.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const qemu = '/usr/bin/qemu-arm-static';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-wl-cca-'));
const exe = path.join(work, 'wl-cca-test');
execFileSync(process.env.CC || 'clang', ['--target=armv7a-linux-gnueabi', '-march=armv7-a',
  '-mfloat-abi=soft', '-Os', '-ffreestanding', '-fno-builtin', '-fno-stack-protector',
  '-fomit-frame-pointer', '-nostdlib', '-static', '-fuse-ld=lld', '-Wl,--build-id=none',
  '-Wl,-e,_start', '-DWAA_CCA_TEST', '-o', exe, path.join(here, 'wl-cca.c')]);

const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
const nla = (type, data = Buffer.alloc(0), len = 4 + data.length) => {
  const pad = Buffer.alloc((4 - (data.length % 4)) % 4);
  return Buffer.concat([u16(len), u16(type), data, pad]);
};
const msg = (type, body, seq = 2) =>
  Buffer.concat([u32(16 + body.length), u16(type), u16(0), u32(seq), u32(0), body]);
// The driver's answer: genl TESTMODE, WIPHY, TESTDATA{DATA(576-byte command buffer)}.
const command = (status, ie, len, rx, ed) => {
  const b = Buffer.alloc(576, 0x5a);
  b.writeUInt16LE(1, 0); b.writeUInt16LE(status, 2); b.writeUInt16LE(ie, 4);
  b.writeUInt16LE(len, 6); b.writeUInt16LE(rx, 8); b[10] = ed; b[11] = 0;
  return b;
};
const answer = (data, cmd = 45, seq = 2, family = 42) => msg(family, Buffer.concat([Buffer.from([cmd, 1, 0, 0]),
  nla(1, u32(0)), nla(69, nla(3, data))]), seq);
const ack = (code, seq = 2) => msg(2, Buffer.concat([u32(code), Buffer.alloc(16)]), seq);
const call = (args, messages) => {
  const r = spawnSync(qemu, [exe, ...args], { input: Buffer.concat(messages) });
  assert.equal(r.status, 0);
  const out = r.stdout.toString();
  assert.doesNotMatch(out, /[0-9]{4,}/);
  return { out, request: r.stderr };
};
const run = (...messages) => {
  const { out, request } = call(['3'], messages);
  assert.match(out, /^st=(ok status=[0-9]{1,3} ie=[0-9]{1,3} len=[0-9]{1,3} rx_hi=[0-9]{1,3} rx_lo=[0-9]{1,3} ed=[0-9]{1,3}|err code=[0-9]{1,3}|none)\n$/);
  return { out: out.trim(), request };
};
const write = (value, ...messages) => {
  const { out, request } = call(['3', value], messages);
  assert.match(out, /^st=(ok|err code=[0-9]{1,3}|none)\n$/);
  return { out: out.trim(), request };
};

try {
  // The request: nlmsghdr (REQUEST|ACK, seq 2), genl TESTMODE v0,
  // IFINDEX 3, TESTDATA { CMD_ID = 2 (interrogate), IE_ID = 16 }.
  const { request } = run();
  assert.equal(request.toString('hex'), Buffer.concat([u32(48), u16(42), u16(5), u32(2), u32(0),
    Buffer.from([45, 0, 0, 0]), nla(3, u32(3)), nla(69, Buffer.concat([nla(1, u32(2)), nla(4, u32(16))]))]).toString('hex'));
  // Firmware values reach the output as bytes, so no 4-digit run: 0x140a.
  assert.equal(run(answer(command(1, 16, 4, 0x140a, 3)), ack(0)).out,
    'st=ok status=1 ie=16 len=4 rx_hi=20 rx_lo=10 ed=3');
  assert.equal(run(answer(command(1, 16, 568, 0, 0)), ack(0)).out,
    'st=ok status=1 ie=16 len=568 rx_hi=0 rx_lo=0 ed=0');
  // A driver or cfg80211 error: -EIO (firmware rejected), -EINVAL (off),
  // -EOPNOTSUPP (no testmode), with or without a partial answer.
  assert.equal(run(ack(-5)).out, 'st=err code=5');
  assert.equal(run(ack(-22)).out, 'st=err code=22');
  assert.equal(run(answer(command(1, 16, 4, 1, 1)), ack(-95)).out, 'st=err code=95');
  // Nothing usable: no reply, another sequence number or command, a short
  // DATA attribute, an attribute overrunning its message.
  assert.equal(run().out, 'st=none');
  assert.equal(run(answer(command(1, 16, 4, 1, 1), 45, 7), ack(0, 7)).out, 'st=none');
  assert.equal(run(answer(command(1, 16, 4, 1, 1), 46)).out, 'st=none');
  assert.equal(run(answer(Buffer.alloc(8, 1))).out, 'st=none');
  const bad = answer(command(1, 16, 4, 1, 1));
  bad.writeUInt16LE(900, 20);
  assert.equal(run(bad, ack(0)).out, 'st=none');
  const long = answer(command(1, 16, 4, 1, 1));
  long.writeUInt32LE(4000, 0);
  assert.equal(run(long).out, 'st=none');
  // The write: CMD_ID = 3 (configure), IE_ID = 16 and DATA, the 12-byte
  // ACX (8 header bytes the driver fills in, rx_cca_threshold le16 at 8,
  // tx_energy_detection 0, pad). Hex digits in either case.
  const acx = v => Buffer.concat([Buffer.alloc(8), u16(v), Buffer.from([0, 0])]);
  const setRequest = v => Buffer.concat([u32(64), u16(42), u16(5), u32(2), u32(0), Buffer.from([45, 0, 0, 0]),
    nla(3, u32(3)), nla(69, Buffer.concat([nla(1, u32(3)), nla(4, u32(16)), nla(3, acx(v))]))]).toString('hex');
  assert.equal(write('FFEF').request.toString('hex'), setRequest(0xffef));
  assert.equal(write('140a').request.toString('hex'), setRequest(0x140a));
  assert.equal(write('0000').request.toString('hex'), setRequest(0));
  // Only the ACK answers a configure: 0 is ok, an errno is the driver's
  // (-EIO: the firmware rejected it), nothing or another sequence is none.
  assert.equal(write('FFEF', ack(0)).out, 'st=ok');
  assert.equal(write('FFEF', ack(-5)).out, 'st=err code=5');
  assert.equal(write('FFEF').out, 'st=none');
  assert.equal(write('FFEF', ack(0, 7)).out, 'st=none');
  // Anything but exactly four hex digits is refused before any request.
  for (const bad of ['FFE', 'FFEFF', 'FFEG', '-FFE', ''])
    assert.equal(spawnSync(qemu, [exe, '3', bad], { input: '' }).status, 2, bad);
  assert.equal(spawnSync(qemu, [exe, '3', 'FFEF', 'x'], { input: '' }).status, 2);
  console.log('wl-cca: TESTMODE interrogate and configure requests, reply bytes, errors and malformed replies passed.');
} finally {
  fs.rmSync(work, { recursive: true });
}
