// wait_aapa of stick.sh in the car's shell: jciAAPA is there and on the bus, and
// one thing around it is not perfect for a moment. It should still be found.
// Usage: node test-wait-aapa.mjs ROOTFS [STICK.SH]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const here = path.dirname(new URL(import.meta.url).pathname), rootfs = path.resolve(process.argv[2]), src = fs.readFileSync(process.argv[3] || path.join(here, 'stick.sh'), 'utf8');
const fn = n => src.match(new RegExp(`^${n}\\(\\) \\{\\n[\\s\\S]*?^\\}\\n`, 'm'))[0];
// The car's own values are 90, 15 (3 in an installed start) and a bus that is asked for at most 5 s.
const run = ({ before = '', bus = 'echo "string \\"com.jci.aapa\\""', date = '/bin/date +%s', secs = 6 }) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-wait-'));
  for (const [p, c] of [[1, 'sm'], [3408, 'L_jciAAPA']]) { fs.mkdirSync(path.join(d, `proc/${p}`), { recursive: true }); fs.writeFileSync(path.join(d, `proc/${p}/comm`), `${c}\n`); }
  fs.symlinkSync('/proc/uptime', path.join(d, 'proc/uptime'));
  fs.writeFileSync(path.join(d, 't.sh'), `D=${d}; WAA_ROOT=$D; AAPA=L_jciAAPA READY_SECS=${secs} STABLE_SECS=1 SERVICE_BUS=x
date() { ${date}; }
dbus() { n=$(cat $D/n 2>/dev/null || echo 0); n=$((n + 1)); echo $n > $D/n; ${bus}; }
timeout() { dbus; }
${['proc_pid', 'on_bus', 'wait_aapa'].map(fn).join('')}${src.match(/^(up_now|wait_more)\(\) .*\n/gm).join('')}
${before}
p=$(wait_aapa 3398); echo "rc=$? pid=$p asked=$(cat $D/n)"
`);
  const r = spawnSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', path.join(d, 't.sh')], { encoding: 'utf8', timeout: 60000 }); fs.rmSync(d, { recursive: true, force: true });
  return r.stdout.trim();
};
const yes = 'echo "string \\"com.jci.aapa\\""', T = {
  'nothing wrong': {},
  'the first question to the bus gets no answer': { bus: `[ $n = 1 ] || ${yes}` },
  'the second question, after the settling time, gets no answer in time': { bus: `[ $n = 2 ] || ${yes}` },
  'jciAAPA never comes on the bus': { bus: ':', gives: /^rc=1 pid= / },
  'jciAAPA needs three seconds and the clock is set by GPS meanwhile': { bus: `[ $n -lt 3 ] || ${yes}`, date: '[ -e $D/n ] && echo $(($(/bin/date +%s) + 86400)) || /bin/date +%s' },
};
let bad = 0;
for (const [name, o] of Object.entries(T)) { const out = run(o); try { assert.match(out, o.gives || /^rc=0 pid=3408 /); console.log(`ok - ${name}: ${out}`); } catch { bad++; console.log(`not ok - ${name}: ${out}`); } }
process.exit(bad ? 1 : 0);
