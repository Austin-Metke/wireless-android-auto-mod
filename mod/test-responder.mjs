#!/usr/bin/env node
// 1.0.57: the real step-5c responder (responder.c, ARM, under qemu) against
// a synthetic phone on a socat pty pair. Checks the handshake bytes, and that
// of the phone's two status frames only the message id, size and numeric
// fields are reported: never strings, the credentials or the BSSID.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const qemu = '/usr/bin/qemu-arm-static';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-step5c-responder-'));
const binary = path.join(work, 'waa-handshake');
execFileSync(process.env.CC || 'clang', [
  '--target=armv7a-linux-gnueabi', '-march=armv7-a', '-mfloat-abi=soft',
  '-Os', '-ffreestanding', '-fno-builtin', '-fno-stack-protector',
  '-fomit-frame-pointer', '-nostdlib', '-static', '-fuse-ld=lld',
  '-Wl,--build-id=none', '-Wl,-e,_start', '-Werror', '-Wall',
  '-o', binary, path.join(here, 'responder.c'),
]);
const undefinedSymbols = execFileSync('llvm-nm', ['--undefined-only', binary], { encoding: 'utf8' }).trim();
assert.equal(undefinedSymbols, '', 'freestanding: no library calls (constant division only)');

function readExact(fd, size) {
  const out = Buffer.alloc(size);
  let got = 0;
  const end = Date.now() + 5000;
  while (got < size) {
    try { got += fs.readSync(fd, out, got, size - got, null); }
    catch (error) { if (error.code !== 'EAGAIN' || Date.now() > end) throw error; }
  }
  return out;
}
const frame = (id, body) => Buffer.concat([Buffer.from([body.length >> 8, body.length & 255, id >> 8, id & 255]), body]);
// protobuf varint, int32 negatives as 10 bytes like protobuf does
function varint(value) {
  let v = BigInt.asUintN(64, BigInt(value));
  const out = [];
  do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; out.push(b); } while (v);
  return Buffer.from(out);
}
const field = (n, value) => Buffer.concat([varint(n << 3), varint(value)]);
const text = (n, s) => Buffer.concat([varint((n << 3) | 2), varint(Buffer.byteLength(s)), Buffer.from(s)]);

async function runCase(name, phoneFrames, expectFrames, expectStatus = 2, hangup = false) {
  const dir = fs.mkdtempSync(path.join(work, name + '-'));
  const car = path.join(dir, 'car'), phone = path.join(dir, 'phone');
  const socat = spawn('/usr/bin/socat', [`PTY,raw,echo=0,link=${car}`, `PTY,raw,echo=0,link=${phone}`], { stdio: 'ignore' });
  try {
    const end = Date.now() + 3000;
    while ((!fs.existsSync(car) || !fs.existsSync(phone)) && Date.now() < end) await pause(20);
    assert.ok(fs.existsSync(car) && fs.existsSync(phone), 'socat ptys');
    const config = path.join(dir, 'config');
    fs.writeFileSync(config, 'ssid=AA-test\nkey=synthetic-passphrase\nbssid=02:00:00:00:00:01\n', { mode: 0o600 });
    const proc = spawn(qemu, [binary, car, config]);
    let stdout = '', stderr = '';
    proc.stdout.on('data', data => { stdout += data; });
    proc.stderr.on('data', data => { stderr += data; });
    const fd = fs.openSync(phone, fs.constants.O_RDWR);
    try {
      assert.deepEqual(readExact(fd, 4), Buffer.from([0, 17, 0, 1]));
      assert.deepEqual(readExact(fd, 17), Buffer.concat([Buffer.from([0x0a, 12]),
        Buffer.from('192.168.53.1'), Buffer.from([0x10, 0xa8, 0x29])]));
      fs.writeSync(fd, Buffer.from([0, 0, 0, 2]));
      const header = readExact(fd, 4);
      assert.equal(header.readUInt16BE(2), 3);
      readExact(fd, header.readUInt16BE(0));
      for (const f of phoneFrames) fs.writeSync(fd, f);
      // The phone going away mid-handshake: socat's exit closes the car's
      // pty master, so the responder's next read fails instead of waiting.
      if (hangup) { await pause(300); socat.kill('SIGKILL'); }
    } finally {
      fs.closeSync(fd);
    }
    const exit = await new Promise(resolve => proc.once('close', resolve));
    assert.equal(exit, 0, stderr);
    const lines = stdout.trim().split('\n');
    assert.deepEqual(lines.filter(l => l.startsWith('frame ')), expectFrames, name);
    assert.equal(lines.filter(l => l === 'status=phone_status_received').length, expectStatus, name);
    assert.equal(lines.at(-1), 'status=complete');
    for (const secret of ['AA-test', 'synthetic-passphrase', '02:00', '192.168', 'phone-ip', '10.1.2.3'])
      assert.ok(!stdout.includes(secret), `${name}: ${secret} must not be reported`);
  } finally {
    if (alive(socat.pid)) socat.kill('SIGKILL');
  }
}

try {
  // WifiStartResponse-like (ip string, port, status 0) then a connect
  // status of -2 (protobuf int32 negative: 10-byte varint).
  await runCase('status-codes', [
    frame(7, Buffer.concat([text(1, '10.1.2.3'), field(2, 5277), field(3, 0)])),
    frame(6, field(1, -2)),
  ], ['frame id=7 size=15 f2=5277 f3=0', 'frame id=6 size=11 f1=-2']);
  // Empty bodies, as step 4's synthetic phone sent.
  await runCase('empty', [frame(6, Buffer.alloc(0)), frame(7, Buffer.alloc(0))],
    ['frame id=6 size=0', 'frame id=7 size=0']);
  // A fixed32 and a fixed64 field are skipped; a field number above 15 is
  // not reported; parsing stops at a truncated length without reading past.
  await runCase('skips', [
    frame(6, Buffer.concat([Buffer.from([0x0d, 1, 2, 3, 4]), Buffer.from([0x11, 1, 2, 3, 4, 5, 6, 7, 8]),
      field(16, 9), field(4, 77)])),
    frame(9, Buffer.concat([Buffer.from([0x12, 50]), Buffer.from('phone-ip')])),
  ], ['frame id=6 size=19 f4=77', 'frame id=9 size=10']);
  // Only one status frame, then the phone hangs up: one frame line.
  await runCase('one-frame', [frame(7, field(3, -1))], ['frame id=7 size=11 f3=-1'], 1, true);
  // At most six numeric fields per frame.
  await runCase('six-max', [
    frame(6, Buffer.concat([1, 2, 3, 4, 5, 6, 7, 8].map(n => field(n, n * 10)))),
    frame(6, Buffer.alloc(0)),
  ], ['frame id=6 size=16 f1=10 f2=20 f3=30 f4=40 f5=50 f6=60', 'frame id=6 size=0']);
  console.log('responder: 5 phone-frame cases ok');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
