#!/usr/bin/node
// Car-facing command doubles. Only step5c/test.mjs places these on PATH.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { execFileSync, spawn } from 'node:child_process';

const cmd = path.basename(process.argv[1]);
const args = process.argv.slice(2);
const dir = process.env.STEP5C_TEST_DIR;
const root = process.env.WAA_ROOT;
const mode = process.env.STEP5C_CASE || 'success';
const statePath = path.join(dir, 'state.json');
const state = () => JSON.parse(fs.readFileSync(statePath, 'utf8'));
const save = value => fs.writeFileSync(statePath, JSON.stringify(value));
const log = (kind, data = {}) =>
  fs.appendFileSync(path.join(dir, 'commands.jsonl'), JSON.stringify({ kind, pid: process.pid, ...data }) + '\n');
const lib = root && path.join(root, 'usr/lib/libaap_interface.so');
const aawl = root && path.join(root, 'tmp/waa-aawl');
const hiddenShim = path.join(dir, 'stock-lib-under-mount');
const hiddenBds = path.join(dir, 'stock-bds-under-mount');
log(cmd, { args });

// Link-sampler sources that change between samples. Each `tc` call (one
// per link sample) advances them, standing in for the time between
// samples. Identifiers (MMIO address, firmware string, SSID) are synthetic
// and must never reach the USB; only allowlisted integers may.
// driver_state's sg_enabled follows the bt_coex_state switch, as in wl12xx.
// Odd samples stand in for RUN96's stall: all 16 TX descriptors in flight
// while the firmware reports two dozing links (ap_fw_ps_map 0x5).
function coexState() {
  const file = path.join(root, 'sys/class/net/wlan0/device/bt_coex_state');
  try {
    // Never open the 'stuck' FIFO case: that read would block the double.
    if (!fs.statSync(file).isFile()) return 1;
    return fs.readFileSync(file, 'utf8').split('\n')[0] === '0' ? 0 : 1;
  } catch { return 1; }
}
function linkTick(calls) {
  // late-session: RUN99's AA socket sat in SYN_RECV, then was briefly
  // absent when the watch ended. Two samples see it half-open; later ones
  // see only the listener, so only the samples can open the window.
  if (mode === 'late-session') fs.writeFileSync(path.join(root, 'proc/net/tcp'),
    '  sl  local_address rem_address   st tx_queue:rx_queue tr tm->when retrnsmt   uid  timeout inode\n' +
    (calls <= 2 ? '   0: 0135A8C0:14A8 0235A8C0:C1A2 03 00000000:00000000 01:00000014 00000001     0        0 0 1\n' : '') +
    '   1: 00000000:14A8 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 54320 1\n');
  fs.writeFileSync(path.join(root, 'proc/net/snmp'), [
    'Ip: Forwarding DefaultTTL InReceives',
    'Ip: 2 64 4321',
    'Tcp: RtoAlgorithm RtoMin RtoMax MaxConn ActiveOpens PassiveOpens AttemptFails EstabResets CurrEstab InSegs OutSegs RetransSegs InErrs OutRsts',
    `Tcp: 1 200 120000 -1 5 7 0 1 2 ${1000 + calls * 20} ${900 + calls * 15} ${10 + calls * 3} 0 3`,
    'Udp: InDatagrams NoPorts', 'Udp: 77 1'].join('\n') + '\n');
  fs.mkdirSync(path.join(root, 'proc/tty/driver'), { recursive: true });
  fs.writeFileSync(path.join(root, 'proc/tty/driver/IMX-uart'), [
    'serinfo:1.0 driver revision:',
    `0: uart:IMX mmio:0x02020000 irq:58 tx:${9000 + calls} rx:77777 RTS|DTR`,
    `3: uart:IMX mmio:0x021F0000 irq:61 tx:${1000 + calls * 2048} rx:${5000 + calls * 40960}` +
      `${calls > 2 ? ` oe:${calls - 2}` : ''} RTS|CTS|DTR|DSR|CD`].join('\n') + '\n');
  const wl = path.join(root, 'sys/kernel/debug/ieee80211/phy0/wl12xx');
  if (!fs.existsSync(wl)) return;
  const stall = calls % 2 === 1;
  fs.writeFileSync(path.join(wl, 'driver_state'), [
    'tx_blocks_available = 120', 'tx_allocated_blocks = 3', 'tx_allocated_pkts[0] = 9',
    'tx_allocated_pkts[1] = 1', 'tx_allocated_pkts[2] = 0', 'tx_allocated_pkts[3] = 2',
    `tx_frames_cnt = ${stall ? 16 : 2}`, `ap_fw_ps_map = 0x${stall ? 5 : 0}`, `ap_ps_map = 0x${stall ? 1 : 0}`,
    'sched_scanning = 0', 'flags = 0x1234', 'tx_queue_count[0] = 1', 'tx_queue_count[1] = 2', 'tx_queue_count[2] = 3',
    'tx_queue_count[3] = 4', `tx_packets_count = ${100 + calls * 7}`, `tx_results_count = ${100 + calls * 5}`,
    `tx_blocks_freed = ${4000 + calls * 6}`, `rx_counter = ${1234 + calls * 11}`, 'state = 2', 'channel = 6', 'band = 0',
    'irq = 0x153', 'platform_quirks = 0x0', 'noise = -87',
    'power_level = 18', `sg_enabled = ${coexState()}`, 'chip.fw_ver_str = Rev 6.3.10.0.139', 'ssid = AA-SECRET', 'aid = 1'].join('\n') + '\n');
  // 1.0.43: the chip's GPIO line (driver_state irq 0x153 = 339) and the
  // SDIO host's line, with counts past 2^31 and a foreign mmc line.
  fs.writeFileSync(path.join(root, 'proc/interrupts'), '           CPU0\n' +
    ` 53:   ${7000 + calls}   GIC  mmc0\n 54:   ${5000000 + calls * 300}   GIC  mmc1\n` +
    `339:   ${4000000000 + calls * 25}   GPIO  wl12xx\nErr:          0\n`);
  fs.writeFileSync(path.join(wl, 'vifs_state'), 'ssid = AA-SECRET\nba_support = 1\nba_allowed = 0\n');
  fs.writeFileSync(path.join(wl, 'retry_count'), `${100 + calls * 9}\n`);
  fs.writeFileSync(path.join(wl, 'excessive_retries'), `${10 + calls * 2}\n`);
  const sta = path.join(wl, '../netdev:wlan0/stations/02:00:00:00:00:02');
  fs.writeFileSync(path.join(sta, 'flags'), 'AUTH\nASSOC\nAUTHORIZED\nPS_STA\nPS_DRIVER\nSECRET\n');
  fs.writeFileSync(path.join(sta, 'num_ps_buf_frames'), 'AC0: 1\nAC1: 2\nAC2: 3\nAC3: 4\n');
  for (const [name, value] of Object.entries({ tx_retry_count: 40 + calls * 4,
    tx_retry_failed: 10 + calls, tx_filtered: 20 + calls * 3 }))
    fs.writeFileSync(path.join(sta, name), `${value}\n`);
  // listen_interval is absent in the shipped mac80211 station layout.
  fs.writeFileSync(path.join(sta, 'ht_capa'), 'ht not supported\n');
  fs.writeFileSync(path.join(sta, 'agg_status'), 'next dialog_token: 0x1\nTID\t\tRX active\tDTKN\tSSN\t\tTX\tDTKN\tpending\n' +
    Array.from({ length: 16 }, (_, i) => `${String(i).padStart(2, '0')}\t\t0\t0\t0\t\t0\t0\t000\n`).join(''));
}

function writeAapaProc(pid, maps) {
  const d = path.join(root, 'proc', String(pid));
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'comm'), 'L_jciAAPA\n');
  fs.writeFileSync(path.join(d, 'status'), 'Name:\tL_jciAAPA\nUid:\t0\t0\t0\t0\n');
  fs.writeFileSync(path.join(d, 'maps'), maps.map(([ino, file]) =>
    `b6c00000-b6c34000 r-xp 00000000 1f:03 ${ino}       ${file}\n`).join(''));
}

if (cmd === 'jci-dialog') {
  if (args.includes('--confirm')) {
    const text = args.find(arg => arg.startsWith('--text=')) || '';
    log('dialog-confirm', { text });
    // 1.0.58: OTHER at the Android Auto question, SSH at the Ethernet hold
    // question, then the hold dialog: DONE at once (done), or held open
    // until the run ends it (timer); stop creates the stop file over
    // "SSH", pull takes the launcher script off the "stick".
    const hold = process.env.STEP5C_ETH_HOLD;
    if (hold) {
      if (text.includes('wireless Android Auto test')) process.exit(1);
      if (text.includes('Hold SSH over Ethernet')) process.exit(0);
      if (text.includes('SSH over Ethernet is up')) {
        if (hold === 'done') process.exit(0);
        process.on('SIGTERM', () => process.exit(0));
        if (hold === 'stop') setTimeout(() => fs.writeFileSync(path.join(root, 'tmp/waa-eth/stop'), ''), 1500);
        if (hold === 'pull') setTimeout(() => fs.unlinkSync(path.join(dir, 'usb/install-patches.sh')), 1500);
        setInterval(() => {}, 1000);
      } else process.exit(1);
    } else {
    // Every other case declines the Ethernet hold when it is offered.
    if (text.includes('Hold SSH over Ethernet')) process.exit(1);
    // 1.1.0: after saving dongle results, decline another run unless asked.
    if (text.includes('Start another USB Wi-Fi run')) process.exit(process.env.STEP5C_USBWIFI_ANOTHER === '1' ? 0 : 1);
    // 1.3.0: the install menu; RUN ONCE unless the case names an answer.
    if (/Install Wireless Android Auto on this car|INSTALL again|Choose INSTALL to turn/.test(text)) process.exit(process.env.STEP5C_MENU === 'install' ? 0 : 1);
    if (text.includes('Remove Wireless Android Auto')) process.exit(process.env.STEP5C_MENU === 'uninstall' ? 0 : 1);
    if (text.includes('Copy the logs from the car')) process.exit(process.env.STEP5C_MENU === 'logs' ? 0 : 1);
    // 1.0.52: the Android Auto question comes first; these cases answer
    // OTHER there and reach the automatic hotspot question.
    if (mode.startsWith('hotspot-auto'))
      process.exit(text.includes('wireless Android Auto test') || mode === 'hotspot-auto-cancel' ? 1 : 0);
    // Wired cases pass on the wireless test and take the wired recording.
    if (mode.startsWith('wired'))
      process.exit(text.includes('wireless Android Auto test') || text.includes('Test Wi-Fi speed') ? 1 : 0);
    // Speed and client cases: OTHER, then WIFI (and HOTSPOT), NEXT, SEND;
    // throughput-skip-send declines the car's send.
    if (mode === 'throughput-skip-send' && text.includes('Now the car sends')) process.exit(1);
    if (mode.startsWith('throughput') || mode.startsWith('client') || mode.startsWith('cca'))
      process.exit(text.includes('wireless Android Auto test') ? 1 : 0);
    process.exit(mode === 'cancel' ? 1 : 0);
    }
  } else {
  log('dialog-open', { text: args.find(arg => arg.startsWith('--text=')) });
  process.on('SIGTERM', () => process.exit(0));
  setInterval(() => {}, 1000);
  }
} else if (cmd === 'iperf') {
  if (mode === 'throughput-start-fail') process.exit(1);
  // The car's server on its AP address or its hotspot lease (client
  // mode), and from 1.0.45 its client toward the phone: the AP lease or
  // the hotspot's router. Addresses are synthetic and must stay off the USB.
  const a = args.join(' ');
  const server = /^-s -B (192\.168\.53\.1|192\.168\.43\.50) -p 5001 -i 1 -y C$/.exec(a);
  // 1.0.55: the automatic hotspot load test adds -r (tradeoff).
  const client = /^-c (192\.168\.53\.20|192\.168\.43\.1) -p 5001 -t 15 -i 1 -y C( -r)?$/.exec(a);
  if (client) {
    const car = client[1] === '192.168.43.1' ? '192.168.43.50' : '192.168.53.1';
    log('iperf-send', { peer: client[1], tradeoff: !!client[2] });
    if (mode !== 'throughput-empty')
      process.stdout.write(`20261014010210,${car},43001,${client[1]},5001,4,0.0-1.0,625000,5000000\n`);
    process.exit(0);
  }
  if (!server) throw new Error('Bad throughput server arguments');
  const s = state(); s.iperf = true; save(s);
  const phone = server[1] === '192.168.43.50' ? '192.168.43.1' : '192.168.53.20';
  if (mode !== 'throughput-empty') process.stdout.write(
    `20261014010203,${server[1]},5001,${phone},43000,3,0.0-1.0,1250000,10000000\n`);
  process.on('SIGTERM', () => { const s=state(); s.iperf=false; save(s); process.exit(0); });
  setInterval(() => {}, 1000);
} else if (cmd === 'wpa_supplicant') {
  // Client mode (1.0.45): the car's own wpa_supplicant on wlan0, as NMS
  // starts it. Like the real one, own the control socket wpa_cli uses.
  // The automatic hotspot test (1.0.51) also logs events with -f <file>.
  const conf = args[5];
  const auto = mode.startsWith('hotspot-auto');
  if (args.slice(0, 5).join(' ') !== '-i wlan0 -D nl80211 -c' || args.length !== (auto ? 8 : 6) ||
    (auto && (args[6] !== '-f' || path.dirname(args[7]) !== path.dirname(conf)))) throw new Error('Bad wpa_supplicant arguments');
  if (auto) fs.writeFileSync(args[7], '');
  const text = fs.readFileSync(conf, 'utf8');
  log('wpa-conf', { mode: fs.statSync(conf).mode & 0o777, text });
  const ctrl = /^ctrl_interface=(.*)$/m.exec(text)?.[1];
  fs.mkdirSync(ctrl, { recursive: true });
  net.createServer().on('error', () => {}).listen(path.join(ctrl, 'wlan0'));
  const s = state(); s.wpa = true; save(s);
  process.on('SIGTERM', () => { const t = state(); t.wpa = false; save(t); process.exit(0); });
  setInterval(() => {}, 1000);
} else if (cmd === 'wpa_cli') {
  // `wpa_cli -p DIR -i wlan0 status` while wpa_supplicant runs: SCANNING,
  // ASSOCIATING, 4WAY_HANDSHAKE, then COMPLETED on 2412 MHz (client), or
  // SCANNING throughout (client-no-join). The network's identifiers are
  // synthetic and must never reach the USB; only state tokens and the
  // channel may.
  if (args.slice(0, 4).join(' ') !== `-p ${args[1]} -i wlan0` || !state().wpa) process.exit(1);
  const request = args.slice(4);
  if (mode.startsWith('hotspot-auto')) {
    if (request[0] === 'ping') { console.log('PONG'); process.exit(0); }
    if (request[0] === 'scan') { console.log('OK'); process.exit(0); }
    if (request[0] === 'scan_results') {
      console.log('bssid / frequency / signal level / flags / ssid');
      console.log('02:00:00:00:00:07\t2462\t-38\t[WPA2-PSK-CCMP][ESS]\tTest \\"Hot#spot\\" 9876');
      process.exit(0);
    }
    if (request[0] === 'set_network') {
      if (request[1] !== '0' || !request[2] || !request[3]) throw new Error('Bad auto set_network arguments');
      console.log('OK'); process.exit(0);
    }
    if (request[0] === 'enable_network') {
      if (request[1] !== '0') throw new Error('Bad auto enable_network arguments');
      fs.writeFileSync(path.join(dir, 'auto-network-enabled'), '');
      console.log('OK'); process.exit(0);
    }
    if (request[0] !== 'status') throw new Error(`Unexpected auto wpa_cli command: ${request}`);
    const st = fs.existsSync(path.join(dir, 'auto-network-enabled')) ? 'COMPLETED' : 'SCANNING';
    console.log([`wpa_state=${st}`, 'freq=2462', 'ssid=Test SECRET hotspot',
      'bssid=02:00:00:00:00:07', 'key_mgmt=WPA2-PSK', 'pairwise_cipher=CCMP',
      'ip_address=192.168.43.50'].join('\n'));
    process.exit(0);
  }
  if (request.join(' ') !== 'status') throw new Error('Unexpected legacy wpa_cli command');
  const counter = path.join(dir, 'wpa_cli.calls');
  const calls = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;
  fs.writeFileSync(counter, String(calls + 1));
  const states = mode === 'client-no-join' ? ['SCANNING'] : ['SCANNING', 'ASSOCIATING', '4WAY_HANDSHAKE', 'COMPLETED'];
  const st = states[Math.min(calls, states.length - 1)];
  console.log([...(st === 'COMPLETED' ? ['bssid=02:00:00:00:00:07', 'freq=2412', 'ssid=Test SECRET hotspot',
    'id=0', 'mode=station', 'pairwise_cipher=CCMP', 'key_mgmt=WPA2-PSK'] : []),
  `wpa_state=${st}`, ...(st === 'COMPLETED' ? ['ip_address=192.168.43.50'] : []),
  'address=02:00:00:00:00:01', 'uuid=12345678-SECRET'].join('\n'));
} else if (cmd === 'ping') {
  // Never execute the host's network tools from the deployment harness.
  if (!mode.startsWith('hotspot-auto')) throw new Error('Unexpected ping outside automatic hotspot test');
  if (args.includes('-i') || args.includes('-f')) throw new Error('CMU BusyBox ping has no -i/-f');
  if (!args.includes('-I') || args[args.indexOf('-I') + 1] !== 'wlan0') throw new Error('Ping must use wlan0');
  if (args.at(-1) !== '192.168.43.1') throw new Error('Ping must use the leased gateway');
  const count = args.includes('-c') ? Number(args[args.indexOf('-c') + 1]) : 5;
  if (!Number.isSafeInteger(count) || count < 1 || count > 30) throw new Error('Unbounded ping');
  console.log('PING 192.168.43.1 (192.168.43.1): 1024 data bytes');
  for (let i = 0; i < count; i++) console.log(`1032 bytes from 192.168.43.1: seq=${i} ttl=64 time=0.6 ms`);
  console.log(`--- 192.168.43.1 ping statistics ---\n${count} packets transmitted, ${count} packets received, 0% packet loss`);
  console.log('round-trip min/avg/max = 0.4/0.6/0.8 ms');
} else if (cmd === 'udhcpc') {
  // BusyBox udhcpc in the foreground, once: its event script gets
  // deconfig, then bound with the hotspot's (synthetic) lease.
  const script = args[args.length - 1];
  if (args.join(' ') !== `-i wlan0 -f -q -n -t 5 -T 3 -s ${script}`) throw new Error('Bad udhcpc arguments');
  log('udhcpc');
  if (mode === 'client-no-dhcp') process.exit(1);
  execFileSync(script, ['deconfig'], { env: { ...process.env, interface: 'wlan0' } });
  execFileSync(script, ['bound'], { env: { ...process.env, interface: 'wlan0', ip: '192.168.43.50',
    subnet: '255.255.255.0', router: '192.168.43.1 192.168.43.2', dns: '192.168.43.1', lease: '3600' } });
} else if (cmd === 'wl-cca') {
  // The CCA testmode read (1.0.45). cca-fail: the firmware rejected the
  // interrogate (-EIO) and the driver logged a recovery (see dmesg).
  if (args[0] !== '3') throw new Error('Unexpected interface index');
  if (args.length === 2) {
    // The write (1.0.46). cca-set-fail: rejected like cca-fail.
    // cca-set-lost: accepted, then a later recovery reboots the firmware
    // (dmesg calls after this one show it).
    if (!/^[0-9A-Fa-f]{4}$/.test(args[1])) throw new Error('Bad CCA value');
    log('cca-set', { value: args[1] });
    if (mode === 'cca-set-fail') {
      fs.writeFileSync(path.join(dir, 'cca.recovery'), '');
      console.log('st=err code=5');
      process.exit(1);
    }
    if (mode === 'cca-set-lost') {
      const counter = path.join(dir, 'dmesg.calls');
      fs.writeFileSync(path.join(dir, 'cca.reboot'), fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8') : '0');
    }
    console.log('st=ok');
    process.exit(0);
  }
  if (args.length !== 1) throw new Error('Unexpected wl-cca arguments');
  log('cca-read');
  if (mode === 'cca-fail') {
    fs.writeFileSync(path.join(dir, 'cca.recovery'), '');
    console.log('st=err code=5');
    process.exit(1);
  }
  console.log('st=ok status=1 ie=16 len=4 rx_hi=20 rx_lo=10 ed=0');
} else if (cmd === 'join-watch') {
  if (args.join(' ') !== '3') throw new Error('Unexpected interface index');
  const s=state(); s.join=true; save(s);
  process.stdout.write('5:0 ready status=none reason=none timeout=0 by_ap=0\n' +
    '5:1 assoc status=17 reason=none timeout=0 by_ap=0\n' +
    '5:2 disassoc status=none reason=4 timeout=0 by_ap=1\n');
  process.on('SIGTERM', () => { const s=state(); s.join=false; save(s); process.exit(0); });
  setInterval(() => {}, 1000);
} else if (cmd === 'ps') {
  console.log(' 100 cmu S /jci/sm/sm /jci/sm/sm.conf');
} else if (cmd === 'pidof') {
  const s = state();
  const name = args[0];
  if (name === 'bds') console.log(s.bdsPid);
  else if (name === 'hostapd' && s.hostapd) console.log('2001');
  else if (name === 'udhcpd' && s.udhcpd) console.log('2002');
  else if (name === 'wpa_supplicant' && !s.wpaKilled) console.log('2003');
  else process.exit(1);
} else if (cmd === 'hostapd') {
  const s = state(); s.hostapd = true; save(s);
  fs.writeFileSync(path.join(dir, 'hostapd.pid'), String(process.pid));
  // Like hostapd, own the control socket the stick's event monitor waits for.
  const conf = fs.readFileSync(args[args.length - 1], 'utf8');
  // 1.1.0: the dongle AP: 5 GHz HT40 on 36-48, or its 2.4 GHz HT20 form.
  const dongle = process.env.STEP5C_USBWIFI !== undefined;
  if (dongle && !(/^interface=wlan1$/m.test(conf) && /^wmm_enabled=1$/m.test(conf) && !/^dtim_period=/m.test(conf) &&
      ((/^hw_mode=a$/m.test(conf) && /^channel=(36|40|44|48)$/m.test(conf) && /^ieee80211n=1$/m.test(conf) &&
        /^ht_capab=\[HT40[+-]\]\[SHORT-GI-20\]\[SHORT-GI-40\]$/m.test(conf)) ||
       (/^hw_mode=g$/m.test(conf) && /^channel=([1-9]|1[01])$/m.test(conf) && /^ieee80211n=1$/m.test(conf) &&
        /^ht_capab=\[SHORT-GI-20\]$/m.test(conf)))))
    throw new Error('Expected the dongle AP config');
  if (dongle) log('dongle-ap', { hw: /^hw_mode=(.)$/m.exec(conf)?.[1], channel: /^channel=(\d+)$/m.exec(conf)?.[1],
    ht: /^ht_capab=(.*)$/m.exec(conf)?.[1] });
  if (!dongle && (!/^hw_mode=g$/m.test(conf) || !/^channel=(1|6|11)$/m.test(conf) || !/^ieee80211n=1$/m.test(conf) ||
      !/^ht_capab=\[SMPS-STATIC\]\[GF\]\[SHORT-GI-20\]\[RX-STBC1\]$/m.test(conf) ||
      !/^wmm_enabled=1$/m.test(conf) || /^dtim_period=/m.test(conf)))
    throw new Error('Expected HT AP with WMM, known HT capabilities and default DTIM');
  log('ap-mode', { mode: 'n', channel: /^channel=(\d+)$/m.exec(conf)?.[1], txq: conf.match(/^tx_queue_.*$/mg) || [],
    rates: conf.match(/^(basic|supported)_rates=.*$/mg) || [],
    keys: conf.match(/^(wpa_group_rekey|disassoc_low_ack)=.*$/mg) || [] });
  const ctrl = /^ctrl_interface=(.*)$/m.exec(conf)?.[1];
  const iface = /^interface=(.*)$/m.exec(conf)?.[1];
  if (ctrl && iface) {
    fs.mkdirSync(ctrl, { recursive: true });
    fs.rmSync(path.join(ctrl, iface), { force: true });
    net.createServer().on('error', () => {}).listen(path.join(ctrl, iface));
  }
  // 1.0.57: hostapd -d -t output, which the stick appends to a tmpfs log
  // and filters. Station MACs must leave only as aliases; the SSID line,
  // the quoted SSID, the hexdump, the passphrase and the unlisted lines
  // must not leave at all.
  if (args.includes('-d') && args.includes('-t')) process.stdout.write([
    '200.100000: wlan0: interface state UNINITIALIZED->ENABLED',
    '200.100100: Using interface wlan0 with hwaddr 02:00:00:00:00:01 and ssid "AA-test"',
    '200.200000: authentication: STA=02:00:00:00:00:02 auth_alg=0 auth_transaction=1 status_code=0 wep=0 seq_ctrl=0x10',
    '200.200100: wlan0: STA 02:00:00:00:00:02 IEEE 802.11: authentication OK (open system)',
    '200.200200: MLME-AUTHENTICATE.indication(02:00:00:00:00:02, OPEN_SYSTEM)',
    '200.300000: association request: STA=02:00:00:00:00:02 capab_info=0x431 listen_interval=10 seq_ctrl=0x20',
    '200.300100: wlan0: STA 02:00:00:00:00:02 IEEE 802.11: associated (aid 1)',
    '200.300200: nl80211: NL80211_CMD_SET_STATION result: -17 (File exists)',
    '200.400000: WPA: PMK - hexdump(len=32): [REMOVED]',
    '200.400100: wlan0: STA 02:00:00:00:00:02 WPA: pairwise key handshake completed (RSN)',
    "200.400200: Station tried to associate with unknown SSID 'AA-test'",
    '200.500000: wlan0: AP-STA-CONNECTED 02:00:00:00:00:02',
    '200.600000: authentication: STA=02:00:00:00:00:03 auth_alg=0 auth_transaction=1 status_code=1 wep=0 seq_ctrl=0x30',
    '200.600100: WPA: passphrase synthetic-passphrase status_code=0',
    '200.650000: send deauth to 02:00:00:00:00:01 bssid=02-00-00-00-00-09 reason_code=7',
    '200.700000: deauthentication: STA=02:00:00:00:00:02 reason_code=3',
    '200.700100: MLME-DEAUTHENTICATE.indication(02:00:00:00:00:02, 3) ff:ff:ff:ff:ff:ff',
    '200.700200: random words 0123456789abcdef that no filter keeps',
    '260.800000: Data frame from not associated STA 02:00:00:00:00:04',
    'no timestamp: AP-STA-CONNECTED 02:00:00:00:00:02',
  ].join('\n') + '\n');
  process.on('SIGTERM', () => { const t = state(); t.hostapd = false; save(t); process.exit(0); });
  setInterval(() => {}, 1000);
} else if (cmd === 'hostapd_cli') {
  const joined = fs.existsSync(path.join(dir, 'handshake.done'));
  if (args.includes('-a')) {
    // Action mode: deliver an allowlisted event and a non-allowlisted one,
    // each followed by a synthetic station MAC, then stay attached until
    // killed. Neither the MAC nor the unknown event may reach the USB.
    const file = args[args.indexOf('-a') + 1];
    for (const event of ['AP-STA-CONNECTED', 'CTRL-EVENT-SECRET', 'AP-STA-POSSIBLE-PSK-MISMATCH'])
      execFileSync(file, ['wlan0', event, '02:00:00:00:00:02'], { env: process.env });
    log('hapd-monitor', { action: path.basename(file) });
    process.on('SIGTERM', () => process.exit(0));
    setInterval(() => {}, 1000);
  } else if (args.includes('deauthenticate')) {
    // 1.0.57: the stale-station kick. The address stays in this log only.
    log('deauth', { sta: args.at(-1) });
    fs.writeFileSync(path.join(dir, 'sta.kicked'), '');
  } else if (args.includes('all_sta')) {
    // stale-sta (RUN141): the phone left without the car noticing, so the
    // entry is 15 s inactive until the stick deauthenticates it; then the
    // phone's fresh join is active. A second, auth-only entry has no
    // driver data and is never kicked.
    const stale = ['stale-sta', 'stale-sta-off'].includes(mode) && !fs.existsSync(path.join(dir, 'sta.kicked'));
    if (joined) console.log(['02:00:00:00:00:02', 'flags=[AUTH][ASSOC][AUTHORIZED][WMM][HT]',
      'aid=1', 'supported_rates=82 84 8b 96', `inactive_msec=${stale ? 15000 : 2500}`,
      `connected_time=${stale ? 20 : 42}`, 'rx_packets=1234', 'signal=-41',
      ...(stale ? ['02:00:00:00:00:05', 'flags=[AUTH]', 'aid=0'] : [])].join('\n'));
  } else if (mode === 'hostapd-fail') console.log('state=DISABLED');
  // 1.1.0 no5g: the dongle refuses an AP on 5 GHz (hostapd stays DISABLED).
  else if (process.env.STEP5C_USBWIFI === 'no5g' && args.includes('status') &&
    /^hw_mode=a$/m.test(fs.readFileSync(path.join(path.dirname(args[args.indexOf('-p') + 1]), 'hostapd.conf'), 'utf8')))
    console.log('state=DISABLED');
  else console.log(`state=ENABLED\nnum_sta[0]=${joined ? 1 : 0}`);
} else if (cmd === 'udhcpd') {
  const s = state(); s.udhcpd = true; save(s);
} else if (cmd === 'ifconfig') {
  // 1.0.52 (WAA-FW-MR): bringing the second interface up is what makes
  // the driver change firmware; 'same' keeps the old image.
  if (args[0] === 'waa1') {
    log(`fw-vif-${args[1]}`);
    if (process.env.STEP5C_FW === 'up-fail' && args[1] === 'up') process.exit(1);
    if (args[1] === 'up' && process.env.STEP5C_FW !== 'same') fs.writeFileSync(path.join(dir, 'fw.mr'), '');
  }
  if (args[0] === 'wlan0' && args[1] === '0.0.0.0') log('wlan0-cleared');
  else if (args[0] === 'wlan0' && /^[0-9]/.test(args[1] || '')) log('wlan0-up');
  // 1.0.58: the USB-Ethernet link (sysfs flags follow up/down) and the
  // stick's alias address on it.
  const eth = /^((?:eth|usb)[0-9]+)(:waa)?$/.exec(args[0] || '');
  if (eth && process.env.STEP5C_ETH_ADAPTER !== undefined) {
    const s = state();
    if (eth[2] && args[1] === 'down') { s.ethAlias = false; log('eth-alias-down', { dev: eth[1] }); }
    else if (eth[2]) {
      if (process.env.STEP5C_ETH_ADDR_FAIL === '1') process.exit(1);
      s.ethAlias = true;
      log('eth-alias', { dev: eth[1], addr: args[1], mask: args[3] });
    } else if (args[1] === 'up' || args[1] === 'down') {
      fs.writeFileSync(path.join(root, 'sys/class/net', eth[1], 'flags'), args[1] === 'up' ? '0x1003\n' : '0x1002\n');
      s.ethLink = args[1] === 'up';
      log(`eth-link-${args[1]}`, { dev: eth[1] });
    }
    save(s);
  }
} else if (cmd === 'insmod') {
  // 1.0.58: loading the adapter's driver makes its interface appear, bound
  // to that driver, link down (the stock eth1 DHCP loop is not doubled).
  const name = path.basename(args[0] || '', '.ko');
  log('module-load', { module: name, args: args.slice(1) });
  // 1.1.0: the dongle driver; 'params' rejects any parameter, 'fail' every load.
  if (name === '8821au') {
    const how = process.env.STEP5C_USBWIFI_INSMOD || '';
    if (how === 'fail' || (how === 'params' && args.length > 1)) process.exit(1);
    fs.mkdirSync(path.join(root, 'sys/module/8821au'), { recursive: true });
    process.exit(0);
  }
  if ((process.env.STEP5C_ETH_INSMOD_FAIL || '').split(',').includes(name)) process.exit(1);
  fs.appendFileSync(path.join(root, 'proc/modules'), `${name} 16384 0 - Live 0xbf000000\n`);
  if (process.env.STEP5C_ETH_ADAPTER === name) {
    const drv = path.join(root, 'sys/bus/usb/drivers', name);
    const net = path.join(root, 'sys/class/net/eth1');
    fs.mkdirSync(drv, { recursive: true });
    fs.mkdirSync(path.join(net, 'device'), { recursive: true });
    fs.symlinkSync(drv, path.join(net, 'device/driver'));
    fs.writeFileSync(path.join(net, 'flags'), '0x1002\n');
  }
} else if (cmd === 'iptables' && args[0] === '-t' && args[1] === 'mangle') {
  // 1.0.60: the DSCP chain, logged on its own; STEP5C_MANGLE_FAIL=<word>
  // fails the first command containing that word.
  log('mangle', { args });
  const word = process.env.STEP5C_MANGLE_FAIL;
  if (word && args.some(a => a === word || a.startsWith(word + ' ') || a.includes(word)) && args[2] === '-A') process.exit(1);
} else if (cmd === 'iptables') {
  const s = state();
  const at = args.indexOf('-i');
  if (at >= 0 && /^(eth|usb)[0-9]+$/.test(args[at + 1] || '')) {
    // 1.0.58: the Ethernet SSH rule is tracked on its own.
    if (args[0] === '-I') { s.ethFirewall = true; log('eth-firewall-add', { args }); }
    if (args[0] === '-D') { s.ethFirewall = false; log('eth-firewall-delete', { args }); }
  } else {
    if (args[0] === '-I') { s.firewall = true; log('firewall-add'); }
    if (args[0] === '-D') { s.firewall = false; log('firewall-delete'); }
  }
  save(s);
} else if (cmd === 'dbus-monitor') {
  process.stdout.write(process.env.STEP5C_VALID_CONNECT);
  // late-wpp (RUN112): the phone reopens the WPP channel after the session
  // started, so a second service-15 connection arrives.
  if (mode === 'late-wpp') {
    const marks = path.join(dir, 'usb/WAA-STEP5C-RUN1/marks.txt');
    const poll = setInterval(() => {
      let text = '';
      try { text = fs.readFileSync(marks, 'utf8'); } catch {}
      if (!text.includes(' wireless-complete\n')) return;
      clearInterval(poll);
      process.stdout.write(process.env.STEP5C_VALID_CONNECT);
    }, 100);
  }
  process.on('SIGTERM', () => process.exit(0));
  setInterval(() => {}, 1000);
} else if (cmd === 'dbus-send') {
  if (mode === 'no-bus') process.exit(1);
  const s = state();
  if (args.includes('org.freedesktop.DBus.ListNames')) {
    console.log('method return sender=org.freedesktop.DBus -> dest=:1.9 reply_serial=2\n   array [');
    console.log('      string "org.freedesktop.DBus"\n      string "com.jci.bds"');
    if (fs.existsSync(path.join(root, 'proc', String(s.aapaPid)))) console.log('      string "com.jci.aapa"');
    console.log('   ]');
  } else if (args.includes('com.jci.aapa.NotifyDeviceConnection')) {
    // 1.3.1: leaves Mazda's Android Auto screen. Only this exact call counts.
    assert.deepEqual(args, ['--session', '--type=signal', '/com/jci/aapa', 'com.jci.aapa.NotifyDeviceConnection', 'boolean:false']);
    assert.equal(process.env.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/tmp/dbus_hmi_socket');
    log('aa-leave', { aapa: fs.existsSync(path.join(root, 'proc', String(s.aapaPid))) });
  } else if (args.includes('com.jci.aapa.MDSettingModeData')) {
    log('hmi-mode', {
      dest: args.includes('--dest=com.jci.aapa'),
      mode: args.find(a => a.startsWith('uint32:')),
      reply: args.includes('--print-reply'),
    });
    if (!args.includes('--dest=com.jci.aapa') || !args.includes('uint32:1')) process.exit(1);
    console.log('method return sender=:1.119 -> dest=:1.165 reply_serial=2');
  } else process.exit(1);
} else if (cmd === 'mount' && args[0] === '-t' && args[1] === 'debugfs') {
  // debugfs for the link sampler: the wl12xx entries it reads, plus a
  // station directory named by MAC (mac80211 layout), never exported.
  const dst = args.at(-1);
  if (dst !== path.join(root, 'sys/kernel/debug')) process.exit(1);
  fs.mkdirSync(path.join(dst, 'ieee80211/phy0/netdev:wlan0/stations/02:00:00:00:00:02'), { recursive: true });
  fs.mkdirSync(path.join(dst, 'ieee80211/phy0/wl12xx'), { recursive: true });
  fs.writeFileSync(path.join(dst, 'ieee80211/phy0/wl12xx/tx_queue_len'), '5\n');
  // fw-statistics (1.0.42): one counter per file, flat, named
  // <group>_<counter>. Values of 4+ digits must reach the USB scaled; a
  // malformed value, a two-field line and a name outside the groups must
  // not reach it at all.
  const fw = path.join(dst, 'ieee80211/phy0/wl12xx/fw-statistics');
  fs.mkdirSync(fw);
  for (const [name, value] of Object.entries({ event_tx_stuck: '3', ps_pspoll_utilization: '12345',
    ps_pspoll_timeouts: '0', isr_irqs: '4294967295', rx_out_of_mem: '2500000', dma_tx_requested: '1000',
    isr_tx_procs: '999', tx_internal_desc_overflow: '0', aes_encrypt_fail: 'SECRET',
    wep_packets: '12 34', chip_fw_ver: 'Rev 6.3.10.0.139' }))
    fs.writeFileSync(path.join(fw, name), `${value}\n`);
  // A held wl12xx mutex: opening the FIFO blocks the pass. The hard link
  // outside debugfs lets the harness release the reader after the case.
  if (process.env.STEP5C_FWSTAT_STUCK === '1') {
    execFileSync('mkfifo', [path.join(fw, 'event_heart_beat')]);
    fs.linkSync(path.join(fw, 'event_heart_beat'), path.join(dir, 'fwstat.fifo'));
  }
  linkTick(0);
  const s = state(); s.debugfs = true; save(s);
  log('mount-debugfs');
} else if (cmd === 'mount') {
  if (args.includes('rw,remount')) process.exit(mode === 'remount-fail' ? 1 : 0);
  if (mode === 'bind-fail') process.exit(1);
  const [src, dst] = args.slice(-2);
  const s = state();
  if (dst.endsWith('libaap_interface.so')) {
    // A hard link gives the target the shim's inode, as a real bind mount does.
    fs.renameSync(dst, hiddenShim);
    fs.linkSync(src, dst);
    s.boundShim = true;
    log('bind-shim');
  } else if (dst.endsWith('wl128x-fw-4-sr.bin')) {
    fs.renameSync(dst, dst + '.stock');
    fs.copyFileSync(src, dst);
    s.boundFw = true;
    log('bind-fw', { byte: fs.readFileSync(dst)[0x19446] });
  } else if (dst.endsWith('BdsConfiguration.xml')) {
    fs.renameSync(dst, hiddenBds);
    fs.copyFileSync(src, dst);
    s.boundBds = true;
    s.configBds = src;
    log('bind-bds');
  } else process.exit(1);
  save(s);
} else if (cmd === 'calibrator') {
  log('plt', { arg: args.at(-1) });
  if (mode === 'plt-fail') process.exit(1);
} else if (cmd === 'umount') {
  const s = state();
  const dst = args.at(-1);
  if (dst === path.join(root, 'sys/kernel/debug')) {
    fs.rmSync(path.join(dst, 'ieee80211'), { recursive: true, force: true });
    s.debugfs = false;
    log('umount-debugfs');
  } else if (dst.endsWith('libaap_interface.so')) {
    // A plain umount is busy while jciAAPA maps the shim; only -l detaches.
    if (!args.includes('-l')) process.exit(1);
    fs.unlinkSync(dst);
    fs.renameSync(hiddenShim, dst);
    s.boundShim = false;
    log('unmount-shim');
  } else if (dst.endsWith('wl128x-fw-4-sr.bin')) {
    if (!s.boundFw) process.exit(1);
    fs.unlinkSync(dst);
    fs.renameSync(dst + '.stock', dst);
    s.boundFw = false;
    log('unmount-fw');
  } else if (dst.endsWith('BdsConfiguration.xml')) {
    fs.unlinkSync(dst);
    fs.renameSync(hiddenBds, dst);
    s.boundBds = false;
    log('unmount-bds');
  } else process.exit(1);
  save(s);
} else if (cmd === 'smctl') {
  const svc = args.at(-1);
  const s = state();
  if (svc === 'bds') {
    s.restartsBds++;
    s.bdsPid = String(Number(s.bdsPid) + 1);
    fs.copyFileSync(s.boundBds ? s.configBds : path.join(dir, 'stock-bds.xml'),
      path.join(root, 'tmp/BdsConfiguration.xml'));
    log('restart-bds', { bound: s.boundBds });
  } else {
    s.restartsAapa++;
    const first = s.restartsAapa === 1;
    if (mode === 'restart-hang' && first) {
      // The car run-4 case: smctl itself stalls until the timeout, before
      // the new process (and its shim status) can appear.
      log('restart-aapa', { bound: s.boundShim, hung: true });
      save(s);
      process.exit(1);
    }
    fs.rmSync(path.join(root, 'proc', String(s.aapaPid)), { recursive: true, force: true });
    const dead = mode === 'dead' || (mode === 'shim-crash' && first);
    if (!dead) {
      s.aapaPid += 10;
      const libIno = mode === 'shim-not-loaded' && first ? s.stockIno : fs.statSync(lib).ino;
      const maps = [[libIno, '/usr/lib/libaap_interface.so']];
      const onShim = fs.existsSync(path.join(aawl, 'libaap_interface.so')) &&
        libIno === fs.statSync(path.join(aawl, 'libaap_interface.so')).ino;
      if (onShim) {
        // What the shim's constructor and jciAAPA's create call leave
        // behind. Post-create lines (update_info and later) arrive only via
        // the waa-handshake branch below, in the real order: nothing the
        // phone has not done yet is visible before the handshake runs.
        const status = ['shim=1.3.1'];
        if (fs.existsSync(path.join(aawl, 'touch'))) status.push('touch=on');
        if (mode === 'stock-missing') status.push('load=dlopen-failed');
        else {
          maps.push([fs.statSync(path.join(aawl, 'libaap_interface.real.so')).ino,
            '/tmp/waa-aawl/libaap_interface.real.so']);
          status.push('load=ok');
        }
        if (mode === 'create-fail') status.push('wireless=enabled', 'create_session=260',
          'create_session=260', 'create_session=-1');
        else if (mode === 'no-create') status.push('wireless=enabled');
        else if (mode.startsWith('wired')) {
          // Observe mode needs the flag and must never see AP credentials.
          if (!fs.existsSync(path.join(aawl, 'observe')) || fs.existsSync(path.join(aawl, 'wireless.conf')))
            log('wired-conf-wrong');
          status.push('wireless=observe', 'create_session=0');
          // A recorded wired session: jciAAPA's own start, the states, the
          // video state reaching AA, grants, phone events, a collapsed run
          // of errors, then the unplug. Malformed lines must be dropped.
          if (mode === 'wired') status.push('jstart=0', 'jstart_info=1:0:0:same', 'jstart=12345',
            'jstart_info=1:0:0:1234', 'trans=0-769', 'session=769', 'trans=769-770', 'session=770',
            'observe=on', 'conn=2', 'cmflag=0', 'cmflag=1', 'cmflag=1234',
            'vstate=0', 'vstate=1', 'vstate=2', 'vstate=3', 'vstate=4', 'vsink=0:1:0:2', 'vsink=1:0:0:2',
            'sfs=0:7:0', 'sfs=1:0:0', 'sreq=0:4', 'proj=3', 'proj=4', 'proj=1', 'astate=3:0',
            'err=264:E_AAP_REQ_SEND_VEHICLE_DATA', 'err=264:E_AAP_REQ_SEND_VEHICLE_DATA', 'err_skip=5',
            'err_skip=1234', 'err=271:AAP_ERR_MD_STOPPED', 'stream_req', 'projection', 'audio_state',
            'trans=770-768', 'session=768', 'drop=770:0');
        }
        else if (mode !== 'stock-missing') status.push('wireless=enabled', 'create_session=0');
        // 1.0.59: in wireless mode the shim names the XML it handed
        // aap_service, whose parse then logs (or not) the stack fallbacks;
        // jciAAPA's set_attributes follows before any shim start.
        if (fs.existsSync(path.join(aawl, 'wireless.conf')) && !['stock-missing', 'create-fail', 'no-create'].includes(mode)) {
          const fps = fs.existsSync(path.join(aawl, 'attributes.xml'));
          if (process.env.STEP5C_COMBINED === '1') {
            for (const suffix of ['', '_ucp']) {
              const xml = fs.readFileSync(path.join(aawl, 'attributes' + suffix + '.xml'), 'utf8');
              const legacy = 'aap_system_attributes' + suffix.toUpperCase() + '.xml';
              if (fs.existsSync(path.join(aawl, legacy)) ||
                  !xml.split('</resolution>')[0].includes('<fps>30</fps>') ||
                  !xml.split('<stream_media>')[1].split('</stream_media>')[0].includes(
                    '<type>' + (process.env.STEP5C_COMBINED_MEDIA || 'AAC_LC_48KHZ_2') + '</type>'))
                throw new Error('Combined AA attributes missing or shadowed');
            }
          }
          status.push(fps ? 'attr=fps30' : 'attr=stock', 'setattr=before-start', 'setattr=bogus');
          if (!fps && process.env.STEP5C_FPS_LOG) fs.appendFileSync(path.join(root, 'tmp/ALLGO_LOG.txt'),
            'Mandatory 800x480 resolution was missing in the XML. It is added by the stack\n' +
            'Mandatory AAP_SENSOR_DRIVING_STATUS_DATA was missing in the XML. It is added by the stack\n');
        }
        // Lines outside the allowlist must never reach the report.
        status.push('create_session=0 02:00:00:00:00:09', 'phone=02:00:00:00:00:09',
          'ssid=AA-SECRET', 'psk=secret-passphrase');
        fs.appendFileSync(path.join(aawl, 'status'), status.join('\n') + '\n');
      }
      writeAapaProc(s.aapaPid, maps);
      if (mode === 'unstable' && first) {
        spawn('/bin/sh', ['-c', `sleep 3; rm -rf '${path.join(root, 'proc', String(s.aapaPid))}'`],
          { detached: true, stdio: 'ignore' }).unref();
      }
    }
    log('restart-aapa', { bound: s.boundShim, dead });
    if (mode === 'restore-hang' && !first) {
      // The six stock-recovery failures: the restore restart happens, but
      // smctl does not return before its timeout.
      save(s);
      process.exit(1);
    }
  }
  save(s);
} else if (cmd === 'waa-handshake') {
  // The stick must never start the TCP listener: aap_service owns port 5288
  // once the shim passes it the Wi-Fi info.
  if (args[0] === '--listen' || args[0] === '--listen-local-test') {
    log('listener-forbidden');
    process.exit(3);
  }
  if (mode !== 'no-handshake') {
    process.stdout.write('status=start_sent\nstatus=info_request_received\nstatus=info_response_sent\n' +
      'status=phone_status_received\nframe id=9 size=3 ssid=AA-test\nframe id=7 size=15 f2=5277 f3=0\n' +
      'status=phone_status_received\nframe id=6 size=11 f1=-2\nstatus=complete\n');
    fs.writeFileSync(path.join(dir, 'handshake.done'), '');
    log('responder');
    // The shim's later lines appear only now, once per run, in the order
    // the real events happen: AP watch, phone TCP, session start, states.
    if (!['create-fail', 'no-create', 'stock-missing'].includes(mode) &&
        !fs.existsSync(path.join(dir, 'shim-state.done'))) {
      fs.writeFileSync(path.join(dir, 'shim-state.done'), '');
      const extra = [];
      if (mode === 'no-update') extra.push('update_info=260');
      else {
        extra.push('update_info=0');
        if (mode === 'start-fail') extra.push('tcp_conn', 'start_session=295');
        // RUN99: nothing from the shim before the watch ends. The session
        // lines arrive only once the post-watch window is open (they never
        // do if it stays shut), and the poller gives up after 60 s.
        else if (mode === 'late-session') spawn(process.execPath, ['-e', `
          const fs = require('fs');
          const [marks, status] = process.argv.slice(1);
          const end = Date.now() + 60000;
          const poll = setInterval(() => {
            let text = '';
            try { text = fs.readFileSync(marks, 'utf8'); } catch {}
            if (text.includes(' post-watch-start\\n')) fs.appendFileSync(status,
              'tcp_conn\\nstart_session=0\\nsession=769\\nsession=770\\nvideo_proj=on\\n');
            if (text.includes(' post-watch-start\\n') || Date.now() > end) clearInterval(poll);
          }, 100);`, path.join(dir, 'usb/WAA-STEP5C-RUN1/marks.txt'), path.join(aawl, 'status')],
          { detached: true, stdio: 'ignore' }).unref();
        // start-no-connect falls back from 0x301 like car RUN48, with a
        // TLS reason; success drops after 0x302 with phone ByeBye codes.
        // Malformed or 4-digit drop lines must never reach the report.
        else if (mode === 'start-no-connect') extra.push('tcp_conn', 'start_session=0', 'session=769', 'trans=768-769', 'trans=768-769-770',
          'session=768', 'trans=769-768', 'drop=769:274', 'drop=769:2740', 'drop=769:');
        else if (mode !== 'no-tcp' && mode !== 'late-session') extra.push('tcp_conn', 'start_session=0', 'session=769', 'session=770',
          'video_proj=on', 'trans=769-771', 'trans=771-770', 'trans=769-770-771', 'trans=nan',
          'drop=770:1', 'drop=768:-1', 'drop=768:other', 'drop=770:1234', 'drop=999:1', 'drop=770:x',
          // video-sink samples: recv stays 0, timer 1->2, dialog 0->3 (the
          // No-Video-Sink stall), connected 2. Malformed vsink lines must
          // not reach the report.
          'vsink=0:1:0:2', 'vsink=0:2:3:2', 'vsink=0:2:3:9999', 'vsink=bad', 'vsink=0:2:3',
          // stream-focus wrapper (type:state:rc): jciAAPA grants audio and
          // phase-1 video NATIVE, the shim answers projection focus
          // (vfocus=proj) and jciAAPA grants video PROJECTION. x:x:other is
          // valid but neither video nor audio; 1.0.17-style, 4-digit and
          // garbage lines must not reach the report.
          'sfs=1:0:0', 'sfs=0:8:0', 'vfocus=proj', 'sfs=0:7:0', 'sfs=x:x:other',
          'sfs=video', 'sfs=0:7:1234', 'sfs=bad', 'vfocus=sent',
          'vprojection_replay=called', 'vprojection_replay=private-invalid',
          // jciAAPA's video state on each change, then phone events and
          // error callbacks; malformed ones are dropped.
          'vstate=0', 'vstate=1', 'vstate=3', 'vstate=4', 'vstate=1234', 'vstate=x',
          'sreq=0:4', 'sreq=1:0', 'sreq=9:9', 'sreq=x:x',
          'proj=3', 'proj=1', 'proj=123', 'proj=x',
          'astate=3:0', 'astate=3:0:1',
          'err=271:E_AAP_REQ_SET_STREAM_FOCUS', 'err=32/9:AAP_ERR_MD_STOPPED', 'err=5:-',
          'err=1:phone', 'err=1234:-', 'err=1:AAP_9');
        // RUN90/95/96: CONNECTED, then the phone quits (271) seconds later.
        if (mode === 'connected-drop') extra.push('trans=770-768', 'session=768', 'drop=770:271');
        if (mode !== 'no-tcp') extra.push('clock=unset', 'clock=1970', 'cert_time=value-0');
      }
      if (extra.length) fs.appendFileSync(path.join(aawl, 'status'), extra.join('\n') + '\n');
    }
    // Canned aap_service log lines (/tmp/ALLGO_LOG.txt). The stick records
    // count deltas of fixed tokens only, so synthetic lines exercise the
    // plumbing without any real identifiers.
    if (!['create-fail', 'no-create', 'stock-missing'].includes(mode)) {
      const lines = ['Starting TCP Server with IP Address 192.168.53.1:5288'];
      if (mode !== 'no-update' && mode !== 'no-tcp') {
        lines.push('Starting session with WiFi',
          'Got TCP connection callback from Wifi transport',
          'Forwarded TCP connection callback to event work queue',
          'Curr session status=0X300, new status=0X301');
        // start-no-connect reaches 301 but never 302, like the car RUN18.
        if (mode === 'success') lines.push('Curr session status=0X301, new status=0X302');
        // 1.0.59: the video sink's offer, at the rate the parsed XML gave.
        const fps = fs.existsSync(path.join(aawl, 'attributes.xml')) ? 30 : 60;
        lines.push(`ADDING Resolution:480p RealDensity:160, Density:160, WM=0, HM=0, Fps=${fps}, PAR=10000, DecAddDep=3`);
      }
      fs.appendFileSync(path.join(root, 'tmp/ALLGO_LOG.txt'), lines.join('\n') + '\n');
    }
  }
} else if (cmd === 'ssh-keygen') {
  // Fakes key generation by creating the named key files.
  const at = args.indexOf('-f');
  if (at < 0 || !args[at + 1]) process.exit(1);
  fs.writeFileSync(args[at + 1], 'fake-ssh-host-key\n');
  fs.writeFileSync(`${args[at + 1]}.pub`, 'fake-ssh-host-key-pub\n');
  log('keygen');
} else if (cmd === 'sshd') {
  // Like the car's OpenSSH 5.9p1, checked before config and bind: started by
  // name (PATH lookup) rather than at its install path, it dies on the
  // re-exec guard (car RUN35: exit 255, 55 bytes of stderr).
  if (process.argv[1] !== path.join(root, 'usr/sbin/sshd')) {
    process.stderr.write('sshd re-exec requires execution with an absolute path\r\n');
    process.exit(255);
  }
  // Kill-switch for the ssh-hold-fail case: die at startup the way an
  // unbindable address does on the car, so the run must still hold DONE.
  if (process.env.STEP5C_SSHD_FAIL === '1') {
    process.stderr.write('Bind to port 36001 on 192.168.53.1 failed: Cannot assign requested address.\n' +
      'Cannot bind any address.\n');
    process.exit(255);
  }
  // Like the car: the stock sshd already holds 0.0.0.0:36000 (car RUN26),
  // and without -D a real sshd forks and the parent exits at once.
  const at = args.indexOf('-f');
  const config = at >= 0 && args[at + 1] ? fs.readFileSync(args[at + 1], 'utf8') : '';
  if (/^Port 36000$/m.test(config)) {
    process.stderr.write('Bind to port 36000 on 192.168.53.1 failed: Address already in use.\n' +
      'Cannot bind any address.\n');
    process.exit(255);
  }
  // Like the car's OpenSSH 5.9p1: prohibit-password is not in its
  // vocabulary, so it refuses the config with its own message.
  const pp = config.split('\n').indexOf('PermitRootLogin prohibit-password');
  if (pp >= 0) {
    process.stderr.write(`${args[at + 1]} line ${pp + 1}: unsupported option "prohibit-password".\r\n`);
    process.exit(255);
  }
  // 1.0.58: the Ethernet instance listens on its own address and is
  // tracked as ethSshd; STEP5C_ETH_SSHD_FAIL fails only that one.
  const listen = /^ListenAddress (.+)$/m.exec(config)?.[1];
  const key = listen === '192.168.77.1' ? 'ethSshd' : 'sshd';
  if (key === 'ethSshd' && process.env.STEP5C_ETH_SSHD_FAIL === '1') {
    process.stderr.write('Bind to port 36001 on 192.168.77.1 failed: Cannot assign requested address.\n' +
      'Cannot bind any address.\n');
    process.exit(255);
  }
  if (!args.includes('-D')) { log('sshd-daemonized'); process.exit(0); }
  const s = state(); s[key] = true; save(s);
  const hostKey = /^HostKey (.+)$/m.exec(config)?.[1];
  // Every accepted key, so a test can prove only the stick's own key gets in.
  const keyFile = /^AuthorizedKeysFile (.+)$/m.exec(config)?.[1];
  log('sshd-start', { hostKey: Boolean(hostKey && fs.existsSync(hostKey)), listen,
    keys: keyFile && fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8') : null,
    clientAlive: /^ClientAliveInterval [0-9]+$/m.test(config) });
  process.on('SIGTERM', () => { const t = state(); t[key] = false; save(t); process.exit(0); });
  setInterval(() => {}, 1000);
} else if (cmd === 'dumpleases') {
  // BusyBox layout. Identifiers are synthetic and must never reach the report.
  if (args[0] !== '-f' || path.basename(args[1] || '') !== 'udhcpd.leases') process.exit(1);
  console.log('Mac Address       IP Address      Host Name           Expires in');
  if (!['no-handshake'].includes(mode))
    console.log('02:00:00:00:00:02 192.168.53.20   AA-phone            23:59:59');
} else if (cmd === 'killall') {
  const s = state(); s.wpaKilled = true; save(s);
} else if (cmd === 'dmesg') {
  // The ring grows between calls: the first call is the sampler baseline,
  // later calls add a TX-stuck recovery. Lines carry synthetic identifiers
  // that must never reach the USB; only token counts may.
  const counter = path.join(dir, 'dmesg.calls');
  const calls = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;
  fs.writeFileSync(counter, String(calls + 1));
  const lines = ['[  10.000000] wl12xx: firmware booted (Rev 6.3.10.0.139)',
    '[  11.000000] wl12xx: ERROR could not find sta 02:00:00:00:00:02 for starting ps',
    '[  12.000000] wl12xx: WARNING could not allocate HLID - too much stations',
    '[  13.000000] (hci_tty): st_register failed -22',
    '[  14.000000] usb 1-1: new high speed USB device AA-test'];
  if (calls > 0) lines.push('[ 200.000000] wl12xx: ERROR Tx stuck (in FW) for 1000 ms. Starting recovery',
    '[ 200.100000] wl12xx: Hardware recovery in progress. FW ver: Rev 6.3.10.0.139',
    '[ 201.000000] wl12xx: firmware booted (Rev 6.3.10.0.139)');
  // After a rejected CCA interrogate (cca-fail): wl1271_cmd_send's error
  // and the recovery it queues.
  if (fs.existsSync(path.join(dir, 'cca.recovery'))) lines.push('[ 300.000000] wl12xx: ERROR command execute failure 3',
    '[ 300.100000] wl12xx: Hardware recovery in progress. FW ver: Rev 6.3.10.0.139');
  // cca-set-lost: a Tx-stuck recovery and firmware reboot after the write
  // and its own check (the second dmesg call after it onwards).
  const reboot = path.join(dir, 'cca.reboot');
  if (fs.existsSync(reboot) && calls > Number(fs.readFileSync(reboot, 'utf8')) + 1)
    lines.push('[ 400.000000] wl12xx: ERROR Tx stuck (in FW) for 1000 ms. Starting recovery',
      '[ 400.100000] wl12xx: Hardware recovery in progress. FW ver: Rev 6.3.10.0.139',
      '[ 401.000000] wl12xx: firmware booted (Rev 6.3.10.0.139)');
  // 1.0.52: the multi-role image boots once the second interface is up.
  if (fs.existsSync(path.join(dir, 'fw.mr'))) lines.push('[ 500.000000] wl12xx: forcing mr firmware',
    '[ 500.100000] wl12xx: Hardware recovery in progress. FW ver: Rev 6.3.10.0.139',
    '[ 501.000000] wl12xx: firmware booted (Rev 6.5.7.0.42)');
  console.log(lines.join('\n'));
} else if (cmd === 'tc') {
  // iproute2 `tc -s qdisc show dev wlan0`: the mq root aggregate first,
  // then a child. The sampler keeps only the first Sent/backlog lines.
  if (args.join(' ') !== '-s qdisc show dev wlan0') process.exit(1);
  const counter = path.join(dir, 'tc.calls');
  const calls = (fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0) + 1;
  fs.writeFileSync(counter, String(calls));
  linkTick(calls);
  console.log(['qdisc mq 0: root ',
    ` Sent 123456 bytes 1234 pkt (dropped ${calls * 2}, overlimits 0 requeues ${calls}) `,
    ` backlog 4542b 3p requeues ${calls} `,
    'qdisc pfifo_fast 0: parent :1 bands 3 priomap  1 2 2 2 1 2 0 0 1 1 1 1 1 1 1 1',
    ' Sent 1000 bytes 10 pkt (dropped 9, overlimits 0 requeues 9) ',
    ' backlog 0b 0p requeues 9 '].join('\n'));
} else if (cmd === 'iw') {
  // 1.0.52 (WAA-FW-MR): the idle second interface, added and deleted.
  if (args[0] === 'dev' && args[2] === 'interface' && args[3] === 'add') {
    log('fw-vif-add', { on: args[1], name: args[4], type: args.slice(5).join(' ') });
    if (process.env.STEP5C_FW === 'refused') process.exit(1);
  }
  if (args[0] === 'dev' && args[2] === 'del') log('fw-vif-del', { name: args[1] });
  // The car's iw on kernel 3.0 prints no channel line for `dev info`
  // (RUN94: ch=none on every sample).
  if (args[0] === 'dev' && args[2] === 'info') {
    console.log(['Interface wlan0', '\tifindex 3', '\taddr 02:00:00:00:00:01', '\tssid AA-test',
      '\ttype AP', '\twiphy 0'].join('\n'));
  }
  // One canned associated station for the hold-bracket link snapshots
  // (first call of the case = hold begin, second = hold end). Identifiers
  // are synthetic and must never reach the report: the stick parses only
  // integers out of this (leading-tab layout like the real dump).
  if (args[0] === 'dev' && args[2] === 'station' && args[3] === 'dump') {
    // Background startup samples must not consume the hold's baseline or
    // race service doubles by rewriting shared state.json.
    const second = fs.readdirSync(path.join(root, 'tmp')).some(name =>
      name.startsWith('waa-step5c.') &&
      fs.existsSync(path.join(root, 'tmp', name, 'hold_cpu0')));
    console.log(['Station 02:00:00:00:00:02 (on wlan0)',
      `\tsignal:  \t${second ? '-59' : '-57'} dBm`,
      `\tsignal avg:\t${second ? '-60' : '-58'} dBm`,
      `\trx packets:\t${second ? '1500' : '1200'}`,
      `\ttx packets:\t${second ? '3900' : '3400'}`,
      `\ttx retries:\t${second ? '15' : '11'}`,
      '\ttx failed:\t2'].join('\n'));
  }
} else if (cmd === 'sync') {
  // Deliberately no output: identifiers must not reach result files.
} else {
  throw new Error(`Unknown step-5c double: ${cmd}`);
}
