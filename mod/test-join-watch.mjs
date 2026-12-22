// Exercise join-watch's nl80211 parser on synthetic netlink datagrams under
// qemu. The WAA_JOIN_TEST build reads one datagram batch from stdin with
// family id 42 and interface index 3; the production build (build.mjs) has
// no such branch. Numbers are the Linux nl80211/genetlink UAPI values.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const qemu = '/usr/bin/qemu-arm-static';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-join-watch-'));
const exe = path.join(work, 'join-watch-test');
execFileSync(process.env.CC || 'clang', ['--target=armv7a-linux-gnueabi', '-march=armv7-a',
  '-mfloat-abi=soft', '-Os', '-ffreestanding', '-fno-builtin', '-fno-stack-protector',
  '-fomit-frame-pointer', '-nostdlib', '-static', '-fuse-ld=lld', '-Wl,--build-id=none',
  '-Wl,-e,_start', '-DWAA_JOIN_TEST', '-o', exe, path.join(here, 'join-watch.c')]);

const CMD = { newStation: 19, delStation: 20, auth: 37, assoc: 38, deauth: 39, disassoc: 40,
  connect: 46, roam: 47, disconnect: 48 };
const ATTR = { ifindex: 3, mac: 6, frame: 51, reason: 54, timedOut: 65, byAp: 71, status: 72 };
const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
const nla = (type, data = Buffer.alloc(0), len = 4 + data.length) => {
  const pad = Buffer.alloc((4 - (data.length % 4)) % 4);
  return Buffer.concat([u16(len), u16(type), data, pad]);
};
const msg = (cmd, attrs, type = 42) => {
  const body = Buffer.concat([Buffer.from([cmd, 1, 0, 0]), ...attrs]);
  return Buffer.concat([u32(16 + body.length), u16(type), u16(0), u32(1), u32(0), body]);
};
const ifi = (n = 3) => nla(ATTR.ifindex, u32(n));
const mac = nla(ATTR.mac, Buffer.from([0x02, 0x00, 0x00, 0x00, 0x12, 0x34]));
// 802.11 management frame: 24-byte header then the fixed fields.
const frame = (fc0, fields) => nla(ATTR.frame, Buffer.concat([Buffer.from([fc0, 0]), Buffer.alloc(22, 0x55), fields]));
const run = (...messages) => {
  const out = execFileSync(qemu, [exe, '3'], { input: Buffer.concat(messages), encoding: 'utf8' });
  assert.doesNotMatch(out, /[0-9]{4,}|[0-9a-f]{2}:[0-9a-f]{2}:/i);
  return out.split('\n').filter(Boolean).map(line => {
    assert.match(line, /^[0-9]{1,3}:[0-9]{1,2} [a-z-]+ status=(none|[0-9]{1,3}) reason=(none|[0-9]{1,3}) timeout=[01] by_ap=[01]$/);
    return line.slice(line.indexOf(' ') + 1);
  });
};

try {
  assert.deepEqual(run(msg(CMD.newStation, [ifi(), mac]), msg(CMD.delStation, [ifi(), mac])),
    ['station-add status=none reason=none timeout=0 by_ap=0',
      'station-del status=none reason=none timeout=0 by_ap=0']);
  assert.deepEqual(run(msg(CMD.newStation, [ifi(4), mac])), [], 'other interface ignored');
  assert.deepEqual(run(msg(1, [ifi()])), [], 'non-MLME command ignored');
  assert.deepEqual(run(msg(CMD.disconnect, [ifi(), nla(ATTR.reason, u16(3)), nla(ATTR.byAp)])),
    ['disconnect status=none reason=3 timeout=0 by_ap=1']);
  assert.deepEqual(run(msg(CMD.connect, [ifi(), nla(ATTR.status, u16(5000))])),
    ['connect status=999 reason=none timeout=0 by_ap=0'], 'status capped');
  assert.deepEqual(run(msg(CMD.auth, [ifi(), nla(ATTR.timedOut)])),
    ['auth status=none reason=none timeout=1 by_ap=0']);
  // Status/reason come from the fixed fields of the matching subtype only.
  assert.deepEqual(run(
    msg(CMD.auth, [ifi(), frame(0xb0, Buffer.concat([u16(0), u16(2), u16(1)]))]),
    msg(CMD.assoc, [ifi(), frame(0x10, Buffer.concat([u16(0x411), u16(17), u16(1)]))]),
    msg(CMD.assoc, [ifi(), frame(0x30, Buffer.concat([u16(0x411), u16(0), u16(1)]))]),
    msg(CMD.deauth, [ifi(), frame(0xc0, u16(7))]),
    msg(CMD.disassoc, [ifi(), frame(0xa0, u16(8))]),
    msg(CMD.deauth, [ifi(), frame(0xa0, u16(9))])),
  ['auth status=1 reason=none timeout=0 by_ap=0', 'assoc status=17 reason=none timeout=0 by_ap=0',
    'assoc status=0 reason=none timeout=0 by_ap=0', 'deauth status=none reason=7 timeout=0 by_ap=0',
    'disassoc status=none reason=8 timeout=0 by_ap=0', 'deauth status=none reason=none timeout=0 by_ap=0']);
  // A non-management frame (type bits set) is never inspected.
  assert.deepEqual(run(msg(CMD.deauth, [ifi(), frame(0xc8, u16(7))])),
    ['deauth status=none reason=none timeout=0 by_ap=0']);
  assert.deepEqual(run(msg(CMD.newStation, [], 4)), ['overrun status=none reason=none timeout=0 by_ap=0']);
  // Malformed input: a short ifindex attribute, an attribute overrunning the
  // message, and a header overrunning the batch end processing safely.
  assert.deepEqual(run(msg(CMD.newStation, [nla(ATTR.ifindex, u32(3), 3)])), []);
  assert.deepEqual(run(msg(CMD.newStation, [nla(ATTR.ifindex, u32(3), 200)])), []);
  assert.deepEqual(run(msg(CMD.connect, [ifi(), nla(ATTR.status, u16(5), 40)])),
    ['connect status=none reason=none timeout=0 by_ap=0']);
  const long = msg(CMD.newStation, [ifi()]);
  long.writeUInt32LE(400, 0);
  assert.deepEqual(run(msg(CMD.delStation, [ifi()]), long, msg(CMD.newStation, [ifi()])),
    ['station-del status=none reason=none timeout=0 by_ap=0']);
  console.log('join-watch parser: MLME events, frame status/reason, caps, overrun and malformed input passed.');
} finally {
  fs.rmSync(work, { recursive: true });
}
