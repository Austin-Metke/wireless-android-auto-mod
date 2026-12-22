// touch_lockout_lift/restore against a fake /proc, in the car's busybox ash.
// Usage: node test-touch-lockout.mjs ROOTFS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const here = path.dirname(new URL(import.meta.url).pathname), rootfs = path.resolve(process.argv[2]);
const src = fs.readFileSync(path.join(here, 'stick.sh'), 'utf8');
const block = src.slice(src.indexOf('LVDS_BIN="'), src.indexOf('# Connected session: no popup'));
const proc = src.match(/^proc_pid\(\) \{\n[\s\S]*?^\}\n/m)[0];
function run({ word = 1, on = 1, bin = null, mid = '', touch = 'on' } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-lvds-'));
  for (const p of ['proc/77', 'jci/lvds']) fs.mkdirSync(path.join(d, p), { recursive: true });
  fs.writeFileSync(path.join(d, 'proc/77/comm'), 'LVDS_MAIN\n');
  fs.writeFileSync(path.join(d, 'proc/77/maps'), '00008000-00050000 r-xp 00000000 b3:01 9 /jci/lvds/lvds_service\n');
  const mem = Buffer.alloc(0x58600, 0xaa); mem.writeUInt32LE(word, 0x584cc); fs.writeFileSync(path.join(d, 'proc/77/mem'), mem);
  if (bin) fs.writeFileSync(path.join(d, 'jci/lvds/lvds_service'), bin); else fs.copyFileSync(path.join(rootfs, 'jci/lvds/lvds_service'), path.join(d, 'jci/lvds/lvds_service'));
  fs.writeFileSync(path.join(d, 't.sh'), `WAA_ROOT=${d}; STATUS=$WAA_ROOT/status; echo touch=${touch} > $STATUS
kv() { echo "$1=$2"; }; mark() { :; }; sha256_of() { openssl dgst -sha256 "$1" | sed 's/.* //'; }
${proc}${block}AA_TOUCH_DRIVING=${on}
touch_lockout_lift; echo "now=$(lvds_word 77)"; ${mid}
touch_lockout_restore; touch_lockout_restore; echo "end=$(lvds_word 77)"\n`);
  const out = execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', path.join(d, 't.sh')], { encoding: 'utf8', timeout: 30000 });
  const after = fs.readFileSync(path.join(d, 'proc/77/mem')); after.writeUInt32LE(word, 0x584cc);
  assert.ok(after.equals(mem), 'only the one word may change');
  fs.rmSync(d, { recursive: true, force: true });
  return out;
}
assert.equal(run(), 'touch_lockout=lifted\nnow=00000000\ntouch_lockout_restore=ok\nend=01000000\n');
assert.equal(run({ on: 0 }), 'now=01000000\nend=01000000\n');
assert.equal(run({ word: 0 }), 'touch_lockout=already-off\nnow=00000000\nend=00000000\n');
assert.equal(run({ word: 7 }), 'touch_lockout=unexpected-value\nnow=07000000\nend=07000000\n');
assert.equal(run({ bin: 'other' }), 'touch_lockout=unknown-binary\nnow=01000000\nend=01000000\n');
assert.equal(run({ touch: 'xml-refused' }), 'touch_lockout=touch-off\nnow=01000000\nend=01000000\n');
assert.match(run({ mid: 'echo gone > $WAA_ROOT/proc/77/comm' }), /restore=restarted\nend=00000000/);
console.log('Touch lockout: lifted and restored, off by default, unknown value or binary refused, one word only.');
