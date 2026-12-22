// Exercise the production collector/parser with missing, malformed and
// changing station data under the car's BusyBox, without starting the AP.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const rootfs = path.resolve(process.argv[2] || 'decrypted/rootfs-324A');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-link-diag-'));
const root = path.join(work, 'root');
const source = fs.readFileSync(new URL('./stick.sh', import.meta.url), 'utf8');
const helpers = source.slice(source.indexOf('cap999() {'), source.indexOf('iw_snapshot() {'));
const functions = source.slice(source.indexOf('DBG_DIR='), source.indexOf('\naudio_diag_sample()'));
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
const bb = path.join(rootfs, 'bin/busybox');
const qemu = '/usr/bin/qemu-arm-static';
const wrappers = ['awk', 'cat', 'grep', 'rm', 'mkdir', 'mv', 'usleep', 'head', 'sed'].map(name =>
  `${name}() { ${qemu} -L ${quote(rootfs)} ${quote(bb)} ${name} "$@"; }`).join('\n');
const put = (rel, value) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
};
const station = 'sys/kernel/debug/ieee80211/phy0/netdev:wlan0/stations/02:00:00:00:00:02';
const sample = (extra = '') => {
  execFileSync(qemu, ['-L', rootfs, bb, 'sh', '-c',
    `${wrappers}\n${helpers}\n${functions}\ntc() { :; }\n${extra}\nlink_diag_sample\nlink_samples_export`],
  { env: { ...process.env, WAA_ROOT: root, WORK: work, OUT: work, IF: 'wlan0' } });
  const text = fs.readFileSync(path.join(work, 'link-samples.txt'), 'utf8');
  assert.doesNotMatch(text, /02:00|SECRET|[0-9]{4,}/);
  return Object.fromEntries(text.trim().split('\n').at(-1).split(' ').slice(1).map(v => v.split('=')));
};
// One firmware-statistics pass (1.0.42): its state and the line it wrote.
const fwStats = path.join(work, 'fw-stats.txt');
const fwPass = label => {
  const st = execFileSync(qemu, ['-L', rootfs, bb, 'sh', '-c',
    `${wrappers}\n${helpers}\n${functions}\nmark() { :; }\nsync() { :; }\n` +
    `fw_stats_snap ${label}\nprintf '%s' "$FWSTAT_ST"`],
  { env: { ...process.env, WAA_ROOT: root, WORK: work, OUT: work, IF: 'wlan0' }, encoding: 'utf8' });
  const text = fs.existsSync(fwStats) ? fs.readFileSync(fwStats, 'utf8') : '';
  assert.doesNotMatch(text, /02:00|SECRET|Rev|[0-9]{4,}/);
  return { st, line: text.trim().split('\n').at(-1) };
};
try {
  put('proc/uptime', '123.00 0\n');
  let line = sample();
  assert.equal(line.sta_n, '0');
  for (const key of ['sta_ps', 'sta_buf', 'sta_retry', 'drv_power', 'drv_retry', 'sta_ht', 'sta_ba_tx'])
    assert.equal(line[key], 'none', key);

  put(`${station}/flags`, 'AUTH\nASSOC\nAUTHORIZED\n');
  put(`${station}/num_ps_buf_frames`, 'AC0: 0\nAC1: 2\nAC2: 3\nAC3: 4\n');
  put(`${station}/tx_retry_count`, '100\n');
  line = sample();
  assert.equal(line.sta_ps, '0');
  assert.equal(line.sta_ps_drv, '0');
  assert.equal(line.sta_buf, '9');
  assert.equal(line.sta_retry, 'none');
  put(`${station}/tx_retry_count`, '110\n');
  assert.equal(sample().sta_retry, '10');
  put(`${station}/tx_retry_count`, '1\n');
  assert.equal(sample().sta_retry, '0', 'counter reset');

  put(`${station}/ht_capa`, 'ht supported\ncap: 0x1234\n');
  put(`${station}/agg_status`, 'TID RX active DTKN SSN TX DTKN pending\n' +
    Array.from({ length: 16 }, (_, i) => `${String(i).padStart(2, '0')} ${i < 3 ? 1 : 0} 0x01 0x123 ${i < 2 ? 1 : 0} 0x02 001\n`).join(''));
  line = sample();
  assert.equal(line.sta_ht, '1');
  assert.equal(line.sta_ba_rx, '3');
  assert.equal(line.sta_ba_tx, '2');

  fs.unlinkSync(path.join(root, station, 'flags'));
  put(`${station}/num_ps_buf_frames`, 'AC0: 2\nAC1: SECRET\nAC2: 3\nAC3: 4\n');
  put(`${station}/tx_retry_count`, 'SECRET\n');
  line = sample();
  for (const key of ['sta_ps', 'sta_ps_drv', 'sta_buf', 'sta_retry']) assert.equal(line[key], 'none', key);

  fs.mkdirSync(path.join(root, path.dirname(station), '02:00:00:00:00:03'));
  line = sample();
  assert.equal(line.sta_n, '2');
  assert.equal(line.sta_ps, 'none');
  assert.equal(line.sta_retry, 'none');
  // driver_state (1.0.39): link power-save bitmaps export as bit counts,
  // per-AC firmware packets as a sum; malformed or long hex is dropped.
  const drv = 'sys/kernel/debug/ieee80211/phy0/wl12xx/driver_state';
  put(drv, 'tx_frames_cnt = 16\nap_fw_ps_map = 0x5\nap_ps_map = 0x0\nsched_scanning = 1\n' +
    'tx_allocated_pkts[0] = 10\ntx_allocated_pkts[1] = 0\ntx_allocated_pkts[2] = 4\ntx_allocated_pkts[3] = 2\n' +
    'flags = 0x1234\nssid = SECRET\n');
  line = sample();
  assert.equal(line.drv_frames, '16');
  assert.equal(line.drv_fw_ps, '2');
  assert.equal(line.drv_ps, '0');
  assert.equal(line.drv_pkts, '16');
  assert.equal(line.drv_sched, '1');
  // Per access category (1.0.42), BE/BK/VI/VO; all four or none.
  assert.equal(line.drv_pkts_ac, '10/0/4/2');
  assert.equal(line.drv_queued_ac, 'none');
  put(drv, 'tx_queue_count[0] = 1234\ntx_queue_count[1] = 0\ntx_queue_count[2] = 5\ntx_queue_count[3] = 1\n' +
    'tx_allocated_pkts[0] = 1\ntx_allocated_pkts[1] = 2\ntx_allocated_pkts[3] = 3\ntx_frames_cnt = 16\n');
  line = sample();
  assert.equal(line.drv_queued_ac, '999/0/5/1', 'capped');
  assert.equal(line.drv_queued, '999');
  assert.equal(line.drv_pkts_ac, 'none', 'one category missing');
  assert.equal(line.drv_pkts, '6');
  put(drv, 'tx_queue_count[0] = 1\ntx_queue_count[1] = x\ntx_queue_count[2] = 5\ntx_queue_count[3] = 1\n');
  assert.equal(sample().drv_queued_ac, 'none', 'malformed category');

  // Firmware statistics: allowlisted single-number files in name order,
  // scaled at 1000; malformed, two-field and out-of-group files dropped.
  const fw = path.join(root, 'sys/kernel/debug/ieee80211/phy0/wl12xx/fw-statistics');
  fs.mkdirSync(fw, { recursive: true });
  for (const [name, value] of Object.entries({ event_tx_stuck: '3\n', ps_pspoll_utilization: '12345\n',
    isr_irqs: '4294967295\n', rx_out_of_mem: '2500000\n', dma_tx_requested: '1000\n', isr_tx_procs: '999\n',
    pwr_ps_enter: '0005\n', aes_encrypt_fail: 'SECRET\n', wep_packets: '12 34\n', event_heart_beat: '',
    chip_fw_ver: 'Rev 6.3.10.0.139\n', isr_dma0_done: '7\n' }))
    fs.writeFileSync(path.join(fw, name), value);
  put(drv, 'tx_frames_cnt = 16\nssid = SECRET\n');
  let pass = fwPass('pre');
  assert.equal(pass.st, 'ok');
  assert.equal(pass.line, 'pre 2:3 st=ok sta_n=2 drv_frames=16 dma_tx_requested=1k event_tx_stuck=3 ' +
    'isr_dma0_done=7 isr_irqs=4g isr_tx_procs=999 ps_pspoll_utilization=12k pwr_ps_enter=5 rx_out_of_mem=2m');
  // A pass blocked in the driver (FIFO = held mutex) is abandoned after
  // 8 s; the next one is skipped while it is out; once it returns, passes
  // run again. No identifiers or raw values on any line.
  execFileSync('mkfifo', [path.join(fw, 'event_calibration')]);
  pass = fwPass('drop');
  assert.equal(pass.st, 'busy');
  assert.equal(pass.line, 'drop 2:3 st=busy sta_n=none drv_frames=none');
  pass = fwPass('end');
  assert.equal(pass.st, 'skipped');
  assert.equal(pass.line, 'end 2:3 st=skipped sta_n=none drv_frames=none');
  fs.closeSync(fs.openSync(path.join(fw, 'event_calibration'), fs.constants.O_WRONLY | fs.constants.O_NONBLOCK));
  fs.unlinkSync(path.join(fw, 'event_calibration'));
  for (let i = 0; i < 50 && !fs.existsSync(path.join(work, 'fwstat-c/done')); i++) execFileSync('sleep', ['0.1']);
  assert.equal(fwPass('end').st, 'ok');
  fs.rmSync(fw, { recursive: true });
  pass = fwPass('end');
  assert.equal(pass.st, 'absent');
  assert.equal(pass.line, 'end 2:3 st=absent sta_n=none drv_frames=none');
  // The report state reads the first line per label.
  const state = label => execFileSync(qemu, ['-L', rootfs, bb, 'sh', '-c',
    `${wrappers}\n${helpers}\n${functions}\nfw_stats_state ${label}`],
  { env: { ...process.env, WAA_ROOT: root, WORK: work, OUT: work, IF: 'wlan0' }, encoding: 'utf8' });
  assert.deepEqual(['pre', 'drop', 'end', 'other'].map(state), ['ok', 'busy', 'skipped', 'none']);
  fs.unlinkSync(fwStats);
  put(drv, 'tx_frames_cnt = 16\nap_fw_ps_map = 0x5\nap_ps_map = 0x0\nsched_scanning = 1\n' +
    'tx_allocated_pkts[0] = 10\ntx_allocated_pkts[1] = 0\ntx_allocated_pkts[2] = 4\ntx_allocated_pkts[3] = 2\n');
  put(drv, 'ap_fw_ps_map = 0xffffffff\nap_ps_map = 0xZZ\n');
  line = sample();
  assert.equal(line.drv_fw_ps, '32');
  assert.equal(line.drv_ps, 'none');
  assert.equal(line.drv_pkts, 'none');
  put(drv, 'ap_fw_ps_map = 0x123456789\nap_ps_map = SECRET\n');
  line = sample();
  assert.equal(line.drv_fw_ps, 'none', 'over 8 hex digits');
  assert.equal(line.drv_ps, 'none');
  assert.doesNotMatch(fs.readFileSync(path.join(work, 'link-samples.txt'), 'utf8'), /0x/);
  // 1.0.43: interrupt lines, driver flags, rx_counter and released TX
  // blocks. The chip line is found by driver_state's hex irq (else by the
  // name wl12xx), the SDIO host by the TI vendor id; counts sum over CPUs,
  // stay exact past 2^31, and no hex or long digit run is exported.
  const irqs = (wl, sdio, other) => put('proc/interrupts', '           CPU0       CPU1\n' +
    ` 53:  ${other}  0  GIC  mmc0\n 54:  ${sdio}  7  GIC  mmc1\n339:  ${wl}  0  GPIO  wl12xx\nErr:          0\n`);
  put('sys/bus/sdio/devices/mmc0:0001:1/vendor', '0x02d0\n');
  put('sys/bus/sdio/devices/mmc1:0001:2/vendor', '0x0097\n');
  const findSdio = 'wl_sdio_find';
  const report = (extra = '', fn = 'wl_irq_report') => {
    fs.rmSync(path.join(work, 'report.txt'), { force: true });
    execFileSync(qemu, ['-L', rootfs, bb, 'sh', '-c', `${wrappers}\n${helpers}\n${functions}\n` +
      `kv() { printf '%s=%s\\n' "$1" "$2" >> "$OUT/report.txt"; }\n${extra}\n${fn}`],
    { env: { ...process.env, WAA_ROOT: root, WORK: work, OUT: work, IF: 'wlan0' } });
    return fs.readFileSync(path.join(work, 'report.txt'), 'utf8');
  };
  put(drv, 'irq = 0x153\nplatform_quirks = 0x1\nflags = 0x1234\nrx_counter = 4000000000\ntx_blocks_freed = 100\n');
  irqs(4000000000, 5000, 9);
  line = sample(findSdio);
  for (const key of ['irq_wl', 'irq_sdio', 'drv_rx', 'drv_freed']) assert.equal(line[key], 'none', `first ${key}`);
  assert.equal(line.drv_flags, 'b2b4b5b9b12');
  put(drv, 'irq = 0x153\nplatform_quirks = 0x1\nflags = 0x0\nrx_counter = 4000000040\ntx_blocks_freed = 130\n');
  irqs(4000000025, 5300, 99);
  line = sample(findSdio);
  assert.equal(line.irq_wl, '25');
  assert.equal(line.irq_sdio, '300', 'mmc1 only, both CPUs');
  assert.equal(line.drv_rx, '40');
  assert.equal(line.drv_freed, '30');
  assert.equal(line.drv_flags, '0');
  assert.equal(report(), 'wl_irq_trigger=edge\nwl_irq_line=found\n');
  // A busy sample carries the interrupt setup over.
  sample('link_collect() { return 1; }');
  assert.equal(report(), 'wl_irq_trigger=edge\nwl_irq_line=found\n');
  // No SDIO host found: no host line. An irq number with no line in
  // /proc/interrupts is reported missing; level when bit 0 is clear.
  put(drv, 'irq = 0x200\nplatform_quirks = 0x6\nflags = 0xZZ\n');
  line = sample();
  assert.equal(line.irq_sdio, 'none');
  assert.equal(line.drv_flags, 'none', 'malformed hex');
  assert.equal(report(), 'wl_irq_trigger=level\nwl_irq_line=missing\n');
  // Without an irq number the line is found by name.
  put(drv, 'flags = 0x123456789\n');
  irqs(100, 1, 1);
  sample();
  irqs(110, 1, 1);
  line = sample();
  assert.equal(line.irq_wl, '10');
  assert.equal(line.drv_flags, 'none', 'over 8 hex digits');
  assert.equal(report(), 'wl_irq_trigger=level\nwl_irq_line=found\n');
  // 1.0.44: the driver noise estimate is a plain signed value per sample,
  // capped at 3 digits. The report keeps the range of the negative values
  // (0 = no frame received yet; earlier samples here have none).
  assert.equal(report('', 'wl_noise_report'), 'wl_noise_min=none\nwl_noise_max=none\nwl_noise_n=0\n');
  for (const [raw, want] of [['0', '0'], ['-91', '-91'], ['-62', '-62'], ['-1200', '-999']]) {
    put(drv, `noise = ${raw}\n`);
    assert.equal(sample().drv_noise, want, `noise ${raw}`);
  }
  put(drv, 'noise = -9x\n');
  assert.equal(sample().drv_noise, 'none', 'malformed noise');
  assert.equal(report('', 'wl_noise_report'), 'wl_noise_min=-999\nwl_noise_max=-62\nwl_noise_n=3\n');
  fs.unlinkSync(path.join(root, 'proc/interrupts'));
  fs.rmSync(path.join(root, 'sys/bus'), { recursive: true });
  fs.unlinkSync(path.join(root, drv));
  // Simulate an outstanding blocked collector: no stale data may escape.
  line = sample('link_collect() { return 1; }');
  assert.equal(line.drv, 'busy');
  for (const key of ['sta_n', 'sta_ps', 'sta_retry', 'drv_retry']) assert.equal(line[key], 'none', key);
  console.log('Link diagnostics: absent/malformed data, awake flags, queue sum, counter deltas/reset, active HT/BA, power-save bitmaps, per-category queues, firmware statistics (scaling, allowlist, busy/skipped/absent), interrupt lines (chip by irq or name, SDIO host by vendor id), driver flag bits, rx_counter/freed-block deltas, interrupt-setup report, noise estimate and its range, multiple stations and busy collector passed.');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
