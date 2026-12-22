// Bounded stock-driver diagnostic: overlapping snapshots, descriptor reuse,
// untrusted log redaction, refusal paths, and real TERM restoration.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const parser = join(here, 'tx-trace.awk');
const helper = join(here, 'tx-trace.sh');
const dir = mkdtempSync(join(tmpdir(), 'waa-tx-test-'));
const runtimeRoot = process.argv[2] ? resolve(process.argv[2]) : null;
const runtimeBin = join(dir, 'runtime');
const awkCommand = runtimeRoot ? join(runtimeBin, 'awk') : 'awk';
const shellQuote = value => `'${value.replaceAll("'", "'\\''")}'`;
let checks = 0;
function check(value, message) { assert.ok(value, message); checks++; }
function runAwk(mode, state, input = '', extra = []) {
  const inputFile = join(dir, 'input');
  writeFileSync(inputFile, input);
  const r = spawnSync(awkCommand, ['-v', `mode=${mode}`, '-v', `state=${state}`, ...extra, '-f', parser, inputFile], { encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const log = (t, s) => `[ ${t}] wl12xx: ${s}\n`;
const alloc = (t, id) => log(t, `tx_allocate: size: 96, blocks: 2, id: ${id}`);
const done = (t, id, status = 0, fails = 0) => log(t, `tx status id ${id} skb 0xdeadbeef failures ${fails} rate 0x8 status 0x${status.toString(16)}`);

try {
  if (runtimeRoot) {
    // Also put this adapter on the helper's PATH: its validation, timestamp
    // probe, collector and trapped final summary must use the CMU awk too.
    mkdirSync(runtimeBin);
    writeFileSync(awkCommand, `#!/bin/sh\nexec qemu-arm-static -L ${shellQuote(runtimeRoot)} ${shellQuote(join(runtimeRoot, 'bin/busybox'))} awk "$@"\n`, { mode: 0o755 });
  }
  const state = join(dir, 'state');
  writeFileSync(state, '');
  const pre = alloc('11.999999', 9);
  const first = pre + alloc('12.000000', 0) + alloc('12.000000', 1) + done('12.250000', 0);
  const out1 = runAwk('collect', state, first, ['-v', 'start=12']);
  check(out1.split('\n').filter(Boolean).length === 3 && !out1.includes('id=9'), 'pre-window records rejected, tied timestamps preserve different IDs');
  check(out1.includes('event=done id=0 failures=0 rate=8 status=0 dwell_ms=250'), 'allocation to completion time uses same ID');
  const second = first + done('13.000000', 1, 3, 7) + alloc('13.100000', 0) + done('13.200000', 0, 4) + alloc('13.300000', 0);
  const out2 = runAwk('collect', state, second, ['-v', 'start=12']);
  check(out2.split('\n').filter(Boolean).length === 4, 'overlapping snapshots emit each event once');
  check(out2.includes('dwell_ms=1000') && out2.includes('dwell_ms=100'), 'descriptor reuse pairs each generation separately');
  const secrets = 'ssid=PRIVATE phone=aa:bb:cc:dd:ee:ff token=SUPERSECRET';
  const noisy = `[ 13.400000] ${secrets}\n` + log('13.500000', `tx status id 3 skb 0xdeadbeef failures 0 rate 0x8 status 0x0 ${secrets}`) + done('13.600000', 3) + alloc('13.700000', 2) + alloc('13.800000', 2) + log('13.900000', 'tx_complete received, packets: 2') + log('14.000000', 'WARNING TX result overflow from chipset: 17') + log('14.100000', 'WARNING TX result illegal id: 99');
  const out3 = runAwk('collect', state, noisy, ['-v', 'start=12']);
  const saved = readFileSync(state, 'utf8');
  check(!/deadbeef|PRIVATE|aa:bb|SUPERSECRET|ssid|skb/.test(out1 + out2 + out3 + saved), 'only allowlisted numeric fields leave parser');
  check(out3.includes('event=done id=3') && out3.includes('dwell_ms=none'), 'missing allocation remains explicitly unpaired');
  const summary = runAwk('finish', state, '', ['-v', 'end=15']);
  check(summary.includes('allocated=6 completed=4 paired=3 orphan=1 reused=1 negative=0 success=2 retry_exceeded=1 other=1 outstanding=2'), 'success, retry and missing/reused ID counts reconcile');
  check(summary.includes('dwell_ms_max=1000 dwell_ms_mean=450') && summary.includes('overflow=1 illegal=1'), 'latency and firmware result warnings survive parsing');
  check(summary.includes('pending id=0 age_ms=1700') && summary.includes('pending id=2 age_ms=1200'), 'outstanding descriptors retain age at stop');
  check(runAwk('probe', state, '[ 0.000000] kernel boot\n').trim() === 'ok' && !runAwk('probe', state, 'kernel boot no timestamp\n'), 'timestamp probe fails closed');
  // A wrapped kernel ring can lose an allocation: never invent dwell or silently
  // count a completion as paired; a later reused descriptor remains usable.
  const wrappedState = join(dir, 'wrapped'); writeFileSync(wrappedState, '');
  runAwk('collect', wrappedState, done('18.000000', 15) + alloc('18.100000', 15) + done('18.200000', 15), ['-v', 'start=12']);
  check(runAwk('finish', wrappedState).includes('paired=1 orphan=1'), 'missing ring history is visible in orphan count');
  // 1.0.57 join steps: the 324A module's exact formats, numbers only. The
  // add-interface line carries the AP's MAC and the key dump its bytes:
  // neither format is parsed. Overlapping snapshots emit each step once.
  const joinState = join(dir, 'join'); writeFileSync(joinState, '');
  const joinLog = log('20.000000', 'mac80211 add sta 1') + log('20.000100', 'cmd add peer 2') +
    log('20.000200', 'new peer rates=0x1fff queues=0xf') + log('20.100000', 'mac80211 sta 1 state=3') +
    log('20.100100', 'cmd set peer state (hlid=2)') + log('20.200000', 'mac80211 set key') +
    log('20.300000', 'mac80211 add interface type 3 mac 02:00:00:00:00:01') + log('20.300100', 'KEY: 0x00 11 22 33') +
    log('20.400000', 'cmd remove peer 2') + log('20.400100', 'mac80211 remove sta 1') +
    `[ 20.500000] <3>wl12xx: ERROR failed to send set peer state command\n` +
    log('20.500100', 'ERROR failed to initiate cmd add peer') + log('20.500200', 'WARNING could not set ap keys') +
    log('20.600000', 'cmd add peer 2 02:00:00:00:00:09') + log('20.600100', 'mac80211 sta 1 state=3 extra');
  const j1 = runAwk('collect', joinState, joinLog, ['-v', 'start=12']);
  const j2 = runAwk('collect', joinState, joinLog + log('20.700000', 'cmd add peer 3'), ['-v', 'start=12']);
  check(j1.includes('join 0:20.000000 event=add_sta aid=1\njoin 0:20.000100 event=add_peer hlid=2\n' +
    'join 0:20.000200 event=peer_rates rates=8191 queues=15\njoin 0:20.100000 event=sta_state aid=1 state=3\n' +
    'join 0:20.100100 event=peer_state hlid=2\njoin 0:20.200000 event=set_key\n' +
    'join 0:20.400000 event=remove_peer hlid=2\njoin 0:20.400100 event=remove_sta aid=1\n' +
    'join 0:20.500100 event=peer_error cmd=2\njoin 0:20.500200 event=ap_keys_warning\n'), `join steps in order: ${j1}`);
  check(j2.trim() === 'join 0:20.700000 event=add_peer hlid=3', 'join steps deduplicated across snapshots');
  check(!/02:00|0x00 11|KEY|interface/.test(j1 + j2 + readFileSync(joinState, 'utf8')), 'no MAC, key bytes or other driver text leave the parser');
  check(runAwk('finish', joinState).includes(' joins=11'), 'summary counts join steps');

  const root = join(dir, 'root'), bin = join(dir, 'bin'), temporary = join(dir, 'temporary');
  mkdirSync(join(root, 'sys/module/wl12xx/parameters'), { recursive: true });
  mkdirSync(join(root, 'proc'), { recursive: true });
  mkdirSync(bin); mkdirSync(temporary);
  const debug = join(root, 'sys/module/wl12xx/parameters/debug_level');
  const fixture = join(dir, 'dmesg');
  writeFileSync(join(root, 'proc/uptime'), '12.00 1.00\n');
  writeFileSync(fixture, first + done('13.000000', 1));
  writeFileSync(join(bin, 'dmesg'), '#!/bin/sh\ncat "$TX_FIXTURE"\n', { mode: 0o755 });
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nif [ "$TX_SLOW" = 1 ]; then /usr/bin/sleep 1; fi\n', { mode: 0o755 });
  const env = { ...process.env, PATH: `${runtimeRoot ? `${runtimeBin}:` : ''}${bin}:${process.env.PATH}`, WAA_ROOT: root, TMPDIR: temporary, TX_FIXTURE: fixture };
  const launch = (secs = '2', ...more) => spawnSync('sh', [helper, parser, secs, ...more], { env, encoding: 'utf8', timeout: 5000 });
  writeFileSync(debug, '0\n');
  let r = launch();
  check(r.status === 0 && readFileSync(debug, 'utf8') === '0\n' && r.stdout.includes('trace restore=yes'), 'normal completion restores debug_level');
  check((r.stdout.match(/event=alloc/g) || []).length === 2 && r.stdout.includes('trace st=complete'), 'helper streams deduplicated events across repeated polls');
  check(readdirSync(temporary).length === 0, 'normal completion removes only its own temporary numeric state');
  // Reproduce a slow poll without waiting a minute. The probe runs before
  // debug is enabled. Only the first actual snapshot advances the clock.
  writeFileSync(join(bin, 'dmesg'), `#!/bin/sh
if [ "$(cat "$WAA_ROOT/sys/module/wl12xx/parameters/debug_level")" = 6208 ]; then
  echo '73.00 1.00' > "$WAA_ROOT/proc/uptime"
fi
cat "$TX_FIXTURE"
`);
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\necho tick >> "$WAA_ROOT/ticks"\n');
  r = launch('60', '6208');
  check(r.status === 0 && readFileSync(join(root, 'ticks'), 'utf8') === 'tick\n' &&
    r.stdout.includes('paired=2') && r.stdout.includes('trace restore=yes') &&
    readFileSync(debug, 'utf8') === '0\n', 'stop after elapsed budget even when one poll takes over a minute');
  writeFileSync(join(root, 'proc/uptime'), '12.00 1.00\n');
  writeFileSync(join(bin, 'dmesg'), '#!/bin/sh\ncat "$TX_FIXTURE"\n');
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nif [ "$TX_SLOW" = 1 ]; then /usr/bin/sleep 1; fi\n');
  for (const [value, reason] of [['64', 'debug-active'], ['garbage', 'debug-value']]) {
    writeFileSync(debug, `${value}\n`); r = launch();
    check(r.status === 1 && r.stdout.includes(`reason=${reason}`) && readFileSync(debug, 'utf8') === `${value}\n`, `refuses ${reason} without writing`);
  }
  // 1.0.57 join mask: written, read back and restored; anything else
  // (512 would dump key bytes) is refused before debug_level is touched.
  writeFileSync(debug, '0\n'); r = launch('2', '6208');
  check(r.status === 0 && r.stdout.includes('debug=6208') && readFileSync(debug, 'utf8') === '0\n' && r.stdout.includes('trace restore=yes'), 'join mask restores debug_level');
  for (const mask of ['512', '6720', '64x']) {
    writeFileSync(debug, '0\n'); r = launch('2', mask);
    check(r.status === 1 && r.stdout.includes('reason=mask') && readFileSync(debug, 'utf8') === '0\n', `refuses mask ${mask} without writing`);
  }
  writeFileSync(debug, '0\n'); r = launch('61');
  check(r.status === 1 && r.stdout.includes('reason=duration') && readFileSync(debug, 'utf8') === '0\n', 'duration is bounded to sixty seconds');
  writeFileSync(fixture, 'kernel boot without timestamps\n'); r = launch();
  check(r.status === 1 && r.stdout.includes('reason=kernel-timestamps') && readFileSync(debug, 'utf8') === '0\n', 'no timestamp support means no debug write');
  writeFileSync(fixture, first);
  const child = spawn('sh', [helper, parser, '20'], { env: { ...env, TX_SLOW: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '', signaled = false;
  child.stdout.on('data', chunk => {
    out += chunk;
    if (!signaled && out.includes('trace st=running')) { signaled = true; child.kill('SIGTERM'); }
  });
  child.stderr.on('data', chunk => { err += chunk; });
  const ended = await Promise.race([
    new Promise(resolve => child.on('close', (code, signal) => resolve({ code, signal }))),
    new Promise((_, reject) => { const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('TERM restoration timed out')); }, 4000); timer.unref(); })
  ]);
  check(ended.code === 143 && readFileSync(debug, 'utf8') === '0\n' && out.includes('trace restore=yes'), `TERM restores promptly: ${err}`);
  check(out.includes('summary ') && readdirSync(temporary).length === 0, 'cancellation emits partial summary and removes temporary state');
  console.log(`TX trace: ${checks} checks passed${runtimeRoot ? ' (CMU BusyBox awk under qemu)' : ''}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
