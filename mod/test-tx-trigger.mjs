#!/usr/bin/env node
// Exercise the production trace orchestrator under the CMU's actual shell.
// Radio commands use fixtures; one case runs the real trace helper/parser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootfs = path.resolve(process.argv[2] || path.join(here, '../../decrypted/rootfs-324A'));
const qemu = '/usr/bin/qemu-arm-static';
const busybox = path.join(rootfs, 'bin/busybox');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-tx-trigger-'));
const bin = path.join(work, 'bin');
fs.mkdirSync(bin);
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
const source = fs.readFileSync(path.join(here, 'stick.sh'), 'utf8');
const begin = source.indexOf('\ntx_trace_trigger() {');
const end = source.indexOf('\naudio_diag_start() {', begin);
assert.ok(begin >= 0 && end > begin, 'production trace functions are present');
// 1.1.3: options are read through flag(), so take the production lookup too.
const lookup = source.match(/^flag\(\) \{\n[\s\S]*?^\}\n/m)?.[0];
assert.ok(lookup, 'production option lookup is present');
const functions = lookup + source.slice(begin, end);
const writeScript = (file, text) => fs.writeFileSync(file, text, { mode: 0o755 });
for (const applet of ['sh', 'awk', 'grep', 'mktemp', 'chmod', 'rm', 'rmdir', 'cat']) {
  writeScript(path.join(bin, applet), `#!/bin/sh\nexec ${[qemu, '-L', rootfs, busybox, applet].map(quote).join(' ')} "$@"\n`);
}
// Preserve asynchronous waits while keeping the twenty-poll helper test short.
writeScript(path.join(bin, 'sleep'), '#!/bin/sh\nexec /usr/bin/sleep 0.03\n');
writeScript(path.join(bin, 'sync'), '#!/bin/sh\nexit 0\n');
writeScript(path.join(bin, 'dmesg'), '#!/bin/sh\nexec cat "$TX_DMESG"\n');
const harness = path.join(work, 'harness.sh');
fs.writeFileSync(harness, `#!/bin/sh
MODE=$TX_MODE
USB=$TX_USB
OUT=$TX_OUT
WORK=$TX_WORK
STATUS=$TX_STATUS
SETTINGS_ON=0
TX_TRACE_PID=
TX_TRACE_STARTED=0
kv() { printf '%s=%s\\n' "$1" "$2" >> "$OUT/report.txt"; }
${functions}
trap 'tx_trace_stop' 0
trap 'exit 143' 15
tx_trace_start
[ "$TX_DUPLICATE" != 1 ] || tx_trace_start
printf 'ready\\n' > "$WORK/ready"
while [ ! -f "$WORK/stop" ]; do sleep 1; done
tx_trace_stop
printf 'stopped\\n' > "$WORK/stopped"
`);

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const read = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
let checks = 0;
async function until(predicate, label, limit = 6000) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await pause(15);
  }
  throw new Error(`Timed out: ${label}`);
}
async function scenario(name, { mode = 'wireless', real = false, duplicate = false, disabled = false } = {}, test) {
  const dir = path.join(work, name);
  const runtime = path.join(dir, 'root');
  const usb = path.join(dir, 'usb');
  const out = path.join(dir, 'out');
  const state = path.join(dir, 'state');
  const temporary = path.join(dir, 'temporary');
  for (const entry of [usb, out, state, temporary, path.join(runtime, 'proc'), path.join(runtime, 'sys/module/wl12xx/parameters')])
    fs.mkdirSync(entry, { recursive: true });
  const debug = path.join(runtime, 'sys/module/wl12xx/parameters/debug_level');
  const status = path.join(dir, 'status');
  const dmesg = path.join(dir, 'dmesg');
  const calls = path.join(dir, 'calls');
  const trace = path.join(out, 'tx-trace.txt');
  fs.writeFileSync(debug, '0\n');
  fs.writeFileSync(path.join(runtime, 'proc/uptime'), '12.00 1.00\n');
  fs.writeFileSync(status, 'wireless=enabled\n'); // Deliberately no tcp_conn token.
  fs.writeFileSync(path.join(state, 'audio-diag-active'), '');
  fs.writeFileSync(dmesg,
    '[ 11.000000] kernel boot\n' +
    '[ 12.100000] wl12xx: tx_allocate: size: 96, blocks: 2, id: 3\n' +
    '[ 12.350000] wl12xx: tx status id 3 skb 0xdeadbeef failures 0 rate 0x8 status 0x0\n');
  fs.copyFileSync(path.join(here, 'tx-trace.awk'), path.join(usb, 'tx-trace.awk'));
  if (disabled) fs.writeFileSync(path.join(usb, 'WAA-TX-TRACE-OFF'), '');
  if (real) fs.copyFileSync(path.join(here, 'tx-trace.sh'), path.join(usb, 'tx-trace.sh'));
  else fs.writeFileSync(path.join(usb, 'tx-trace.sh'), `#!/bin/sh
printf 'called\\n' >> "$TX_CALLS"
trap 'printf "trace fixture=stopped\\n"; exit 0' 1 2 15
printf 'trace fixture=running\\n'
while :; do sleep 1; done
`);
  const child = spawn(qemu, ['-L', rootfs, busybox, 'sh', harness], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, WAA_ROOT: runtime, TMPDIR: temporary,
      TX_MODE: mode, TX_USB: usb, TX_OUT: out, TX_WORK: state, TX_STATUS: status,
      TX_DMESG: dmesg, TX_CALLS: calls, TX_DUPLICATE: duplicate ? '1' : '0' },
    stdio: ['ignore', 'pipe', 'pipe'], detached: true
  });
  let stderr = '', stdout = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdout.on('data', chunk => { stdout += chunk; });
  const closed = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })));
  const stop = () => fs.writeFileSync(path.join(state, 'stop'), '');
  const fixture = { dir, state, status, debug, trace, calls, out, stop, text: () => read(trace) };
  try {
    await until(() => fs.existsSync(path.join(state, 'ready')), `${name}: shell ready`);
    await test(fixture);
    stop();
    await until(() => fs.existsSync(path.join(state, 'stopped')), `${name}: cleanup`);
    const result = await closed;
    assert.equal(result.code, 0, `${name}: ${stderr} ${stdout}`);
    assert.equal(read(debug), '0\n', `${name}: debug level restored`);
    assert.deepEqual(fs.readdirSync(temporary), [], `${name}: temporary state removed`);
    checks++;
    console.log(`ok ${checks} - ${name}`);
  } finally {
    stop();
    if (child.exitCode === null && child.signalCode === null) {
      await Promise.race([closed, pause(2000)]);
      if (child.exitCode === null && child.signalCode === null) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch {}
        await closed;
      }
    }
  }
}

try {
  await scenario('driver-pending-before-TCP', { real: true }, async f => {
    assert.match(f.text(), /trace st=waiting trigger=radio-traffic/);
    fs.writeFileSync(path.join(f.state, 'link-samples'), '4:44 drv_frames=0 drv_pkts=0\n');
    await pause(90);
    assert.doesNotMatch(f.text(), /st=triggered/);
    fs.appendFileSync(path.join(f.state, 'link-samples'), '4:45 drv_frames=3 drv_pkts=3\n');
    await until(() => f.text().includes('event=done id=3'), 'real helper captures management TX before TCP');
    assert.match(f.text(), /trace st=triggered reason=driver-pending/);
    assert.match(f.text(), /event=done id=3.*dwell_ms=250/);
    assert.doesNotMatch(read(f.status), /^tcp_conn$/m);
    f.stop();
    await until(() => f.text().includes('trace restore=yes'), 'real helper restores mask on cancellation');
    await until(() => f.text().includes('summary '), 'real helper finishes its cancellation summary');
    assert.match(f.text(), /summary .*paired=1/);
    assert.doesNotMatch(f.text(), /deadbeef|skb/);
  });
  for (const event of ['auth', 'assoc', 'station-add']) {
    await scenario(`${event}-without-TCP`, {}, async f => {
      fs.writeFileSync(path.join(f.state, 'join-events'), `4:44 ${event} status=none reason=none timeout=0 by_ap=0\n`);
      await until(() => f.text().includes('fixture=running'), `${event}: helper starts`);
      assert.match(f.text(), /trace st=triggered reason=station/);
      assert.doesNotMatch(read(f.status), /^tcp_conn$/m);
    });
  }
  await scenario('speed-mode-station', { mode: 'throughput' }, async f => {
    fs.writeFileSync(path.join(f.state, 'hapd-events'), '4:44 AP-STA-CONNECTED\n');
    await until(() => f.text().includes('fixture=running'), 'speed-mode association starts helper');
    assert.match(f.text(), /trace st=triggered reason=station/);
  });
  await scenario('TCP-fallback-and-duplicate-start', { duplicate: true }, async f => {
    fs.appendFileSync(f.status, 'tcp_conn\n');
    await until(() => f.text().includes('fixture=running'), 'TCP fallback starts helper');
    assert.match(f.text(), /trace st=triggered reason=tcp/);
    assert.equal(read(f.calls), 'called\n');
    assert.equal((f.text().match(/st=waiting/g) || []).length, 1);
    assert.equal(read(path.join(f.out, 'report.txt')), 'tx_trace=armed\n');
  });
  await scenario('trace-disabled', { disabled: true, duplicate: true }, async f => {
    fs.appendFileSync(f.status, 'tcp_conn\n');
    assert.equal(read(path.join(f.out, 'report.txt')), 'tx_trace=off\n');
    assert.equal(fs.existsSync(f.trace), false);
    assert.equal(read(f.calls), '');
  });
  await scenario('cancel-before-any-trigger', {}, async f => {
    assert.match(f.text(), /trace st=waiting trigger=radio-traffic/);
    f.stop();
    await until(() => f.text().includes('reason=stopped-before-trigger'), 'cancellation is recorded');
    assert.match(f.text(), /trace st=not-started reason=stopped-before-trigger/);
    assert.equal(read(f.calls), '');
    assert.doesNotMatch(f.text(), /fixture=running/);
  });
  for (const mode of ['wired', 'client']) {
    await scenario(`${mode}-excluded`, { mode }, async f => {
      assert.equal(fs.existsSync(f.trace), false);
      assert.equal(read(path.join(f.out, 'report.txt')), '');
      assert.equal(read(f.calls), '');
    });
  }
  console.log(`TX trigger: ${checks} scenarios passed (CMU BusyBox shell under qemu)`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
