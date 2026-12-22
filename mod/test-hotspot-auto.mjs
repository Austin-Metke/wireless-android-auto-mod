#!/usr/bin/env node
// Automatic hotspot diagnostic on the CMU BusyBox shell/awk under qemu.
// Every radio/network operation is doubled; production parsing, configuration,
// DHCP event script, trace helper, and orchestration run against private fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootfs = path.resolve(process.argv[2] || path.join(here, '../../decrypted/rootfs-324A'));
const qemu = '/usr/bin/qemu-arm-static';
const bb = path.join(rootfs, 'bin/busybox');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-hotspot-auto-test-'));
const bin = path.join(work, 'bin');
fs.mkdirSync(bin);
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
const parser = path.join(here, 'hotspot-scan.awk');
const moduleFile = path.join(here, 'hotspot-auto.sh');
const ssid = 'Lab "A"\\ WiFi';
const psk = 'PRIVATE-password-7382';
const mac = '02:99:88:77:66:55';
const ip = '192.0.2.37';
const gateway = '192.0.2.1';
const hex = text => Buffer.from(text).toString('hex');
const escaped = text => text.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
const row = (name = ssid, flags = '[WPA2-PSK-CCMP][ESS]', freq = 2462, bssid = mac) =>
  `${bssid}\t${freq}\t-37\t${flags}\t${escaped(name)}\n`;
const scanHeader = 'bssid / frequency / signal level / flags / ssid\n';
const script = (file, text) => fs.writeFileSync(file, text, { mode: 0o755 });
for (const applet of ['sh', 'awk', 'grep', 'sed', 'head', 'tail', 'cat', 'mktemp', 'chmod', 'rm', 'rmdir',
  'mkdir', 'od', 'tr', 'cut', 'wc', 'cp', 'mv', 'sort', 'expr', 'date', 'kill', 'true']) {
  script(path.join(bin, applet), `#!/bin/sh\nexec ${[qemu, '-L', rootfs, bb, applet].map(quote).join(' ')} "$@"\n`);
}
script(path.join(bin, 'sleep'), '#!/bin/sh\nexec /usr/bin/sleep 0.03\n');
script(path.join(bin, 'sync'), '#!/bin/sh\nexit 0\n');
// The stock timeout wrapper is still exercised, but test timeouts stay short.
script(path.join(bin, 'timeout'), `#!/bin/sh\nexec ${[qemu, '-L', rootfs, bb, 'timeout'].map(quote).join(' ')} "$@"\n`);

const mock = `#!/usr/bin/node
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const cmd = path.basename(process.argv[1]), args = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(process.env.HOTSPOT_TEST_CONFIG));
const dir = process.env.HOTSPOT_TEST_DIR;
fs.appendFileSync(path.join(dir, 'commands.jsonl'), JSON.stringify({cmd,args,pid:process.pid})+'\\n');
function text(s) { process.stdout.write(s); }
function count(name) { try { return Number(fs.readFileSync(path.join(dir,name),'utf8')); } catch { return 0; } }
function bump(name) { fs.writeFileSync(path.join(dir,name),String(count(name)+1)); }
function traceReads() {
  try { return fs.readFileSync(path.join(root,'sys/module/wl12xx/parameters/debug_level'),'utf8').trim() === '0' ? 0 : fs.statSync(path.join(dir,'trace-reads')).size; }
  catch { return 0; }
}
const root = process.env.WAA_ROOT, modules = path.join(root,'proc/modules'), net = path.join(root,'sys/class/net/wlan0');
function loaded() { return fs.readFileSync(modules,'utf8').split('\\n').filter(Boolean); }
function hold() { process.on('SIGTERM',()=>process.exit(0)); process.on('SIGINT',()=>process.exit(0)); setInterval(()=>{},1000); }
if (cmd === 'wpa_supplicant') {
  const conf = args[args.indexOf('-c')+1];
  if (conf && fs.existsSync(conf)) {
    const ctrl = /^ctrl_interface=(.+)$/m.exec(fs.readFileSync(conf,'utf8'))?.[1];
    if (ctrl) fs.mkdirSync(ctrl,{recursive:true});
  }
  const line = cfg.authFail ? 'CTRL-EVENT-SSID-TEMP-DISABLED id=0 ssid="PRIVATE" auth_failures=1 duration=10 reason=WRONG_KEY\\n' : '';
  const at = args.indexOf('-f');
  if (at >= 0) fs.writeFileSync(args[at+1], line);
  else if (line) { process.stdout.write(line); process.stderr.write(line); }
  if (cfg.wpaExit) setInterval(()=>{if(fs.existsSync(path.join(dir,'join-enabled')))process.exit(1);},10);
  hold();
} else if (cmd === 'wpa_cli') {
  const index = args.findIndex(a=>['scan','scan_results','status','set_network','enable_network','disable_network','reconfigure','ping','get_network'].includes(a));
  const action = args[index];
  if (action === 'scan') { text(cfg.scanError ? 'FAIL\\n' : 'OK\\n'); process.exit(cfg.scanError ? 1 : 0); }
  if (action === 'scan_results') { text(cfg.scan || ''); process.exit(cfg.scanError ? 1 : 0); }
  if (action === 'status') {
    const counter = path.join(dir,'status-count');
    const number = fs.existsSync(counter) ? Number(fs.readFileSync(counter,'utf8'))+1 : 1;
    fs.writeFileSync(counter,String(number));
    const waiting = cfg.joinTimeout || cfg.authFail || cfg.wpaExit || (cfg.joinFrom && count('enable-count') < cfg.joinFrom) || (cfg.joinUntil && count('enable-count') > cfg.joinUntil);
    text('wpa_state=' + (waiting ? 'DISCONNECTED' : 'COMPLETED') + '\\n' +
      'freq=' + (cfg.channelMove && number>1 ? 2412 : cfg.statusFreq || 2462) + '\\nbssid=${mac}\\nssid=${escaped(ssid).replaceAll('\\', '\\\\')}\\nip_address=${ip}\\n');
  } else if (action === 'ping') text('PONG\\n');
  else if (action === 'get_network') text('0\\n');
  else if (action === 'enable_network') { fs.writeFileSync(path.join(dir,'join-enabled'),''); bump('enable-count'); text('OK\\n'); }
  else text('OK\\n');
} else if (cmd === 'udhcpc') {
  if (cfg.dhcpFail) process.exit(1);
  const hook = args[args.indexOf('-s')+1];
  const r = cp.spawnSync(process.env.HOTSPOT_TEST_QEMU, ['-L', process.env.HOTSPOT_TEST_ROOTFS, process.env.HOTSPOT_TEST_BB, 'sh', hook, 'bound'], {
    env:{...process.env,interface:'wlan0',ip:'${ip}',subnet:'255.255.255.0',router:cfg.missingGateway?'':'${gateway}'},encoding:'utf8'});
  process.exit(r.status || 0);
} else if (cmd === 'ping') {
  if (cfg.pingHang) hold();
  else {
  const count = Number(args[args.indexOf('-c')+1] || 1);
  let target='';try{target=fs.readlinkSync('/proc/self/fd/1');}catch{}
  if (cfg.missingBaseline && target.includes('baseline')) process.exit(0);
  const received = cfg.pingBlocked ? 0 : cfg.pingPartial ? Math.max(1,Math.floor(count/2)) : count;
  // Sleeps are cut to 30 ms here, so a sustained lever ping would end before
  // the trace's first poll. As on the car, let it outlast one poll: the trace
  // reads dmesg once to probe and once to collect.
  if (cfg.leverSecs && count === cfg.leverSecs)
    for (let t = 0; t < 200 && traceReads() < 2; t++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50);
  if (cfg.pingError) { process.stderr.write('ping: permission denied\\n'); process.exit(2); }
  text('PING ${gateway} (${gateway}): 56 data bytes\\n\\n--- ${gateway} ping statistics ---\\n' +
    count+' packets transmitted, '+received+' packets received, '+Math.round((count-received)/count*100)+'% packet loss\\n' +
    (received && !cfg.missingRtt?'round-trip min/avg/max = 1.000/2.500/4.000 ms\\n':''));
  process.exit(received===count?0:1);
  }
} else if (cmd === 'dmesg') {
  if (process.env.HOTSPOT_TEST_TRACING) fs.appendFileSync(path.join(dir,'trace-reads'),'.');
  // The join trace sees stalled completions until the configured attempt.
  let coexOn = true; try { coexOn = fs.readFileSync(path.join(net,'device/bt_coex_state'),'utf8').trim() === '1'; } catch {}
  const lever = cfg.stallWhen === 'coex-on' ? coexOn : cfg.stallWhen === 'sr' ? !fs.existsSync(path.join(dir,'fw-bound')) : false;
  const bad = cfg.txTimeout || (cfg.txTimeoutUntil && count('enable-count') < cfg.txTimeoutUntil) || lever;
  let fw = ''; try { fw = fs.readFileSync(path.join(dir,'fw-boots'),'utf8'); } catch {}
  text(fs.readFileSync(path.join(dir, bad ? 'dmesg-bad' : 'dmesg-good'),'utf8') + fw);
} else if (cmd === 'rmmod') {
  if (cfg.rmmodFail === args[0]) process.exit(1);
  fs.writeFileSync(modules, loaded().filter(l=>!l.startsWith(args[0]+' ')).map(l=>l+'\\n').join(''));
  if (args[0] === 'wl12xx_sdio') fs.rmSync(net,{recursive:true,force:true});
} else if (cmd === 'insmod') {
  const name = path.basename(args[0],'.ko');
  if (!fs.existsSync(args[0])) process.exit(1);
  fs.appendFileSync(modules, name+' 1000 0 - Live 0x00000000\\n');
  if (name === 'wl12xx_sdio' && !cfg.noInterface) {
    fs.mkdirSync(path.join(net,'device'),{recursive:true});
    fs.writeFileSync(path.join(net,'device/bt_coex_state'),'1\\n');
    const mr = fs.existsSync(path.join(dir,'fw-bound')) && !cfg.fwSame;
    fs.appendFileSync(path.join(dir,'fw-boots'),'[ 14.000000] wl12xx: firmware booted (Rev '+(mr?'7.5.7.0.50':'7.3.10.0.142')+')\\n');
  }
} else if (cmd === 'mount') {
  if (cfg.bindFail || args[0] !== '-o' || args[1] !== 'bind' || !args[2].endsWith('wl128x-fw-4-mr.bin') || !args[3].endsWith('wl128x-fw-4-sr.bin')) process.exit(1);
  fs.writeFileSync(path.join(dir,'fw-bound'),'');
} else if (cmd === 'umount') {
  if (!args[0].endsWith('wl128x-fw-4-sr.bin') || !fs.existsSync(path.join(dir,'fw-bound'))) process.exit(1);
  fs.rmSync(path.join(dir,'fw-bound'));
}
else if (cmd === 'iperf') {
  // 1.0.55 load test: the car's client toward the gateway, with tradeoff.
  if (args.join(' ') !== '-c ${gateway} -p 5001 -t 15 -i 1 -y C -r') { process.stderr.write('FORBIDDEN iperf arguments\\n'); process.exit(97); }
  if (cfg.iperfHang) hold();
  else if (!cfg.iperfEmpty) {
    let coexOn = true; try { coexOn = fs.readFileSync(path.join(net,'device/bt_coex_state'),'utf8').trim() === '1'; } catch {}
    const stall = cfg.loadStallWhen === 'coex-on' && coexOn;
    let out = '';
    for (let i=0;i<15;i++) {
      const bytes = stall && i%5>1 ? 0 : 625000;
      out += '20261014010210,${ip},43001,${gateway},5001,4,'+i+'.0-'+(i+1)+'.0,'+bytes+','+bytes*8+'\\n';
    }
    out += '20261014010225,${ip},43001,${gateway},5001,4,0.0-15.0,9375000,5000000\\n';
    if (!cfg.noReverse) for (let i=0;i<15;i++) out += '20261014010240,${ip},5001,${gateway},43002,5,'+i+'.0-'+(i+1)+'.0,1250000,10000000\\n';
    text(out);
  }
}
else if (['ifconfig','iw','iptables','killall'].includes(cmd)) process.exit(0);
else { process.stderr.write('FORBIDDEN operation '+cmd+'\\n'); process.exit(97); }
`;
for (const command of ['wpa_supplicant', 'wpa_cli', 'udhcpc', 'ping', 'dmesg', 'ifconfig', 'iw',
  'iptables', 'killall', 'hostapd', 'smctl', 'dbus-send', 'iperf', 'jci-dialog', 'rmmod', 'insmod', 'mount', 'umount']) script(path.join(bin, command), mock);

const source = fs.readFileSync(path.join(here, 'stick.sh'), 'utf8');
function between(start, end) {
  const a = source.indexOf(`\n${start}() {`), b = source.indexOf(`\n${end}() {`, a);
  assert.ok(a >= 0 && b > a, `production ${start}..${end} helpers exist`);
  return source.slice(a, b);
}
const shell = path.join(work, 'harness.sh');
fs.writeFileSync(shell, `#!/bin/sh
USB=$HOTSPOT_TEST_USB
OUT=$HOTSPOT_TEST_OUT
HOTSPOT=$USB/WAA-HOTSPOT.cred
WORK=
WPA_PID=
UDHCPC_PID=
TX_TRACE_PID=
TX_TRACE_STARTED=0
MADE_WORK=0
IP_SET=0
IPERF_IP=
PORT=5288
FW_RULE=0
SSH_HOLD_SECS=5
IF=wlan0
MODE=client
STA_DHCP_SECS=40
STA_JOIN_SECS=2
FWSTAT_ST=ok
COEX_FILE="$WAA_ROOT/sys/class/net/$IF/device/bt_coex_state"
COEX_ORIG=
COEX_VAL=none
RESULT=none
MESSAGE=
cap999() { case "$1" in ''|*[!0-9-]*) printf none ;; *) if [ "$1" -gt 999 ] 2>/dev/null; then printf 999; else printf '%s' "$1"; fi ;; esac; }
kv() { printf '%s=%s\\n' "$1" "$2" >> "$OUT/report.txt"; }
mark() { printf '%s\\n' "$1" >> "$OUT/marks.txt"; }
popup() { printf 'popup\\n' >> "$OUT/actions.txt"; }
ask() { printf 'FORBIDDEN prompt\\n' >> "$OUT/actions.txt"; exit 98; }
# The 1.0.55 speed-test prompt: SEND only when the case asks for it.
ask_for() { printf 'ask_for %s %s\\n' "$2" "$3" >> "$OUT/actions.txt"; [ "$HOTSPOT_TEST_LOAD" = 1 ]; }
fail() { kv fixture_fail "$1"; exit 1; }
first_pid() { return 1; }
join_start() { :; }
join_stop() { :; }
audio_diag_start() { :; }
audio_diag_stop() { :; }
fw_stats_snap() { FWSTAT_ST=ok; }
fw_stats_finish() { :; }
${between('wpa_token', 'wifi_diag_sample')}
${between('ensure_hotspot', 'run_client')}
${between('tx_trace_stop', 'audio_diag_start')}
${between('coex_io', 'coex_off')}
${between('fw_rev', 'fw_vif_remove')}
cleanup() {
    local rc=$?
    trap - 0
    trap ':' 1 2 15
    client_auto_stop
    tx_trace_stop
    if [ -n "$UDHCPC_PID" ]; then kill "$UDHCPC_PID" 2>/dev/null; wait "$UDHCPC_PID" 2>/dev/null; fi
    if [ -n "$WPA_PID" ]; then kill "$WPA_PID" 2>/dev/null; wait "$WPA_PID" 2>/dev/null; WPA_PID=; fi
    client_auto_restore
    kv fixture_coex_orig "\${COEX_ORIG:-none}"
    kv fixture_fw_rule "$FW_RULE"
    kv fixture_port "$PORT"
    kv fixture_result "$RESULT"
    kv fixture_message "$MESSAGE"
    printf 'done\\n' > "$HOTSPOT_TEST_DIR/done"
    exit "$rc"
}
trap cleanup 0
trap 'exit 143' 15
. "$HOTSPOT_TEST_MODULE"
run_client_auto
`);

let checks = 0;
function check(ok, label) { assert.ok(ok, label); checks++; }
function scanCase(label, input, expected, reason) {
  const dir = path.join(work, `scan-${checks}`); fs.mkdirSync(dir);
  const selected = path.join(dir, 'selected');
  const inputFile = path.join(dir, 'scan-results'); fs.writeFileSync(inputFile,input);
  const result = spawnSync(qemu, ['-L', rootfs, bb, 'awk', '-v', `target=${hex(ssid)}`, '-v', `selected=${selected}`, '-f', parser,inputFile],
    {encoding:'utf8',timeout:5000});
  assert.equal(result.status, 0, result.stderr);
  check(result.stdout.includes(`auto_scan=${expected}\n`), `${label}: ${result.stdout}`);
  if (reason) check(result.stdout.includes(`auto_scan_reason=${reason}\n`), `${label}: reason ${result.stdout}`);
  check(!result.stdout.includes(ssid) && !result.stdout.includes(mac), `${label}: private values stay out of scan summary`);
  return {text:result.stdout, selected:fs.existsSync(selected)?fs.readFileSync(selected,'utf8'):''};
}

async function runCase(label, options, expectedResult, expectedFields = []) {
  const dir = path.join(work, `case-${label}`), runtime = path.join(dir,'root');
  const usb = path.join(dir,'usb'), out = path.join(dir,'out'), cfg0 = options;
  for (const item of [usb,out,path.join(runtime,'tmp'),path.join(runtime,'proc'),path.join(runtime,'sys/module/wl12xx/parameters'),
    path.join(runtime,'sys/class/net/wlan0/device'),path.join(runtime,'lib/firmware/ti-connectivity'),
    path.join(runtime,'lib/modules/3.0.35/kernel/drivers/net/wireless/wl12xx'),path.join(runtime,'usr/bin')]) fs.mkdirSync(item,{recursive:true});
  if (!cfg0.noIperf) fs.symlinkSync(path.join(bin,'iperf'),path.join(runtime,'usr/bin/iperf'));
  const cfg = {scan:scanHeader+row(),...options};
  const config = path.join(dir,'config.json'); fs.writeFileSync(config,JSON.stringify(cfg));
  fs.writeFileSync(path.join(usb,'WAA-HOTSPOT.cred'),`ssid=${ssid}\npsk=${psk}\n`,{mode:0o600});
  fs.copyFileSync(parser,path.join(usb,'hotspot-scan.awk'));
  fs.copyFileSync(path.join(here,'tx-trace.awk'),path.join(usb,'tx-trace.awk'));
  fs.copyFileSync(path.join(here,'throughput-watch.awk'),path.join(usb,'throughput-watch.awk'));
  // Keep the production trace helper; shorten only its bounded polling request.
  fs.writeFileSync(path.join(usb,'tx-trace.sh'),`#!/bin/sh\n: > "$HOTSPOT_TEST_DIR/trace-reads"\nHOTSPOT_TEST_TRACING=1 exec sh "$HOTSPOT_TEST_REAL_TRACE" "$1" ${cfg.interrupt?20:1}\n`);
  const debug = path.join(runtime,'sys/module/wl12xx/parameters/debug_level');
  const initialDebug = cfg.initialDebug || '0'; fs.writeFileSync(debug,initialDebug+'\n');
  fs.writeFileSync(path.join(runtime,'proc/uptime'),'12.00 1.00\n');
  fs.writeFileSync(path.join(runtime,'proc/modules'),'wl12xx_sdio 1000 0 - Live 0x00000000\nwl12xx 1000 1 wl12xx_sdio, Live 0x00000000\nmac80211 1000 1 wl12xx, Live 0x00000000\n');
  fs.writeFileSync(path.join(runtime,'sys/class/net/wlan0/device/bt_coex_state'),'1\n');
  for (const name of ['wl128x-fw-4-mr.bin','wl128x-fw-4-sr.bin']) if (!(cfg.noMr && name.includes('-mr')))
    fs.writeFileSync(path.join(runtime,'lib/firmware/ti-connectivity',name),name);
  for (const name of ['wl12xx.ko','wl12xx_sdio.ko']) fs.writeFileSync(path.join(runtime,'lib/modules/3.0.35/kernel/drivers/net/wireless/wl12xx',name),name);
  fs.writeFileSync(path.join(dir,'fw-boots'),'[ 5.000000] wl12xx: firmware booted (Rev 7.3.10.0.142)\n');
  const kernelFor = stalled => {
    let kernel='[ 11.000000] kernel boot\n';
    const events=[];
    for (let i=0;i<32;i++) {
      const delay=stalled?8.2:cfg.delayed?1.2:0.001;
      const begin=12.1+Math.floor(i/16)*(delay+0.5)+(i%16)*0.02;
      const status=stalled?4:cfg.retryExceeded && i===0?3:0;
      events.push([begin,`[ ${begin.toFixed(6)}] wl12xx: tx_allocate: size: 96, blocks: 2, id: ${i%16}\n`]);
      events.push([begin+delay,`[ ${(begin+delay).toFixed(6)}] wl12xx: tx status id ${i%16} skb 0xdeadbeef failures 0 rate 0x8 status 0x${status}\n`]);
    }
    kernel+=events.sort((a,b)=>a[0]-b[0]).map(item=>item[1]).join('');
    if(cfg.ledgerBad) kernel+='[ 13.000000] wl12xx: WARNING TX result illegal id: 42\n';
    return kernel;
  };
  fs.writeFileSync(path.join(dir,'dmesg-bad'),kernelFor(true));
  fs.writeFileSync(path.join(dir,'dmesg-good'),kernelFor(false));
  const child = spawn(qemu,['-L',rootfs,bb,'sh',shell],{detached:true,stdio:['ignore','pipe','pipe'],env:{
    ...process.env,PATH:`${bin}:${process.env.PATH}`,WAA_ROOT:runtime,TMPDIR:path.join(runtime,'tmp'),
    WAA_AUTO_SCAN_SECS:'1',WAA_AUTO_JOIN_SECS:'2',WAA_AUTO_BENCH_SECS:'2',WAA_AUTO_LEVER_SECS:String(cfg.leverSecs||0),WAA_AUTO_FW_RELOAD:cfg.noReload?'0':'1',WAA_AUTO_LOAD_LIMIT:'2',HOTSPOT_TEST_LOAD:cfg.load?'1':'0',HOTSPOT_TEST_CONFIG:config,HOTSPOT_TEST_DIR:dir,
    HOTSPOT_TEST_USB:usb,HOTSPOT_TEST_OUT:out,HOTSPOT_TEST_MODULE:moduleFile,
    HOTSPOT_TEST_QEMU:qemu,HOTSPOT_TEST_ROOTFS:rootfs,HOTSPOT_TEST_BB:bb,HOTSPOT_TEST_REAL_TRACE:path.join(here,'tx-trace.sh')
  }});
  let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
  const ended = new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
  const timer=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},60000);
  let interruptSent=false;
  const interrupter=cfg.interrupt?setInterval(()=>{
    const log=path.join(dir,'commands.jsonl');
    if(!interruptSent && fs.existsSync(log) && fs.readFileSync(log,'utf8').includes('"cmd":"ping"')) {
      interruptSent=true; child.kill('SIGTERM');
    }
  },20):null;
  let result;
  try { result=await ended; } finally { clearTimeout(timer); if(interrupter)clearInterval(interrupter); }
  assert.equal(result.code,cfg.interrupt?143:0,`${label}: ${stderr} ${stdout}`);
  const files=fs.readdirSync(out).filter(name=>fs.statSync(path.join(out,name)).isFile());
  const output=files.map(name=>fs.readFileSync(path.join(out,name),'utf8')).join('\n')+stdout+stderr;
  const report=fs.readFileSync(path.join(out,'report.txt'),'utf8');
  if(expectedResult) check(report.includes(`auto_result=${expectedResult}\n`),`${label}: result ${report}`);
  for(const field of expectedFields) check(report.includes(field+'\n'),`${label}: ${field}: ${report}`);
  for(const secret of [ssid,psk,mac,ip,gateway,'deadbeef']) check(!output.includes(secret),`${label}: exported secret ${secret}`);
  check(fs.readFileSync(debug,'utf8')===initialDebug+'\n',`${label}: debug mask restored or untouched`);
  const commands = fs.existsSync(path.join(dir,'commands.jsonl'))?fs.readFileSync(path.join(dir,'commands.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[];
  check(!commands.some(c=>['smctl','dbus-send','jci-dialog','hostapd'].includes(c.cmd)),`${label}: no AA/BDS/AP restart`);
  check(cfg.load || !commands.some(c=>c.cmd==='iperf'),`${label}: no load traffic unless SEND was pressed`);
  check(!output.includes('FORBIDDEN'),`${label}: no shell prompt`);
  for(const command of commands.filter(c=>['wpa_supplicant','ping','iperf'].includes(c.cmd))) {
    let alive=false;try{process.kill(command.pid,0);alive=true;}catch{}
    check(!alive,`${label}: ${command.cmd} stopped during cleanup`);
  }
  if (expectedFields.some(field=>['auto_scan=missing','auto_scan=error','auto_scan=unsupported'].includes(field)))
    check(!commands.some(c=>c.cmd==='wpa_cli' && c.args.includes('enable_network')),`${label}: incompatible scan result never enables a network`);
  if (cfg.missingGateway || cfg.dhcpFail)
    check(!commands.some(c=>c.cmd==='ping'),`${label}: no traffic sent without DHCP gateway`);
  console.log(`ok - ${label}`);
  return {report,output,commands,dir,runtime};
}

try {
  scanCase('no AP visible',scanHeader,'missing');
  scanCase('only 5 GHz',scanHeader+row(ssid,undefined,5180),'unsupported','band');
  scanCase('WPA3 only',scanHeader+row(ssid,'[WPA2-SAE-CCMP][ESS]'),'unsupported','security');
  scanCase('open network',scanHeader+row(ssid,'[ESS]'),'unsupported','security');
  const exact=scanCase('escaped SSID exact match',scanHeader+row(ssid+'x')+row(),'compatible');
  check(exact.selected.trim()===`${mac} 2462`,'private selection retains only exact SSID match');
  scanCase('mixed WPA2 and WPA3',scanHeader+row(ssid,'[WPA2-PSK+SAE-CCMP][ESS]'),'compatible');
  scanCase('ambiguous duplicate SSIDs',scanHeader+row()+row(ssid,undefined,2412,'02:99:88:77:66:56'),'ambiguous');
  await runCase('no-visible-hotspot',{scan:scanHeader},'inconclusive',['auto_scan=missing']);
  await runCase('scan-command-error',{scanError:true},'inconclusive',['auto_scan=error']);
  await runCase('unsupported-security',{scan:scanHeader+row(ssid,'[WPA2-SAE-CCMP][ESS]')},'inconclusive',['auto_scan=unsupported']);
  await runCase('authentication-rejected',{authFail:true},'inconclusive',['auto_join=rejected']);
  await runCase('join-timeout',{joinTimeout:true},'inconclusive',['auto_join=timeout']);
  await runCase('supplicant-exited',{wpaExit:true},'inconclusive',['auto_join=wpa-exit']);
  await runCase('DHCP-failed',{dhcpFail:true},'inconclusive',['auto_dhcp=failed']);
  await runCase('missing-gateway',{missingGateway:true},'inconclusive');
  const blocked=await runCase('ICMP-blocked-clean-TX',{pingBlocked:true},null);
  check(!blocked.report.includes('auto_result=client-tx-stall\n'),'ICMP policy alone cannot establish radio TX failure');
  await runCase('firmware-TX-timeout',{txTimeout:true},'client-tx-stall');
  // 1.0.53 bench: a join that only times out is repeated with coexistence
  // off, on the multi-role image, and with both.
  const kinds = r => r.commands.filter(c=>['rmmod','insmod','mount','umount'].includes(c.cmd)).map(c=>c.cmd+':'+path.basename(c.args.at(-1))).join(' ');
  const cycle = 'rmmod:wl12xx_sdio rmmod:wl12xx';
  const load = 'insmod:wl12xx.ko insmod:wl12xx_sdio.ko';
  const full = `${cycle} mount:wl128x-fw-4-sr.bin ${load} ${cycle} umount:wl128x-fw-4-sr.bin ${load}`;
  const stock = r => {
    check(fs.readFileSync(path.join(r.runtime,'proc/modules'),'utf8').split('\n').filter(l=>/^wl12xx(_sdio)? /.test(l)).length===2,'both Wi-Fi modules loaded at the end');
    check(!fs.existsSync(path.join(r.dir,'fw-bound')),'firmware bind removed at the end');
  };
  const none=await runCase('bench-none-joins',{joinTimeout:true,txTimeout:true},'client-tx-stall',[
    'auto_join=timeout','auto_bench=ran','auto_bench_attempts=3','auto_bench_fix=none','auto_coex=off',
    'auto_join_coex=timeout','auto_fw_rev_before=7.3.10.0.142','auto_fw_rev=7.5.7.0.50','auto_fw=switched',
    'auto_join_mr=timeout','auto_coex_mr=off','auto_join_mrcoex=timeout','auto_tx_mrcoex=timeouts',
    'auto_fw_restore=reloaded','auto_fw_rev_restored=7.3.10.0.142','fixture_coex_orig=none']);
  check(kinds(none)===full,`bench reload order: ${kinds(none)}`); stock(none);
  check(none.commands.filter(c=>c.cmd==='wpa_supplicant').length===2,'supplicant restarted once for the reloaded driver');
  check(!none.report.includes('auto_join=completed'),'failed bench never reports a completed join');
  const coex=await runCase('bench-coex-joins',{joinFrom:2,txTimeoutUntil:2},'client-tx-ok',[
    'auto_join=timeout','auto_bench_fix=coex','auto_bench_attempts=1','auto_join_coex=completed','auto_dhcp=ok','fixture_coex_orig=1']);
  check(kinds(coex)==='','coexistence fix never reloads the driver');
  check(fs.readFileSync(path.join(coex.runtime,'sys/class/net/wlan0/device/bt_coex_state'),'utf8')==='0\n','coexistence left off for the data phase; root cleanup restores it');
  check(/Joined with coexistence off/.test(coex.report),'message names the coexistence fix');
  const mr=await runCase('bench-mr-joins',{joinFrom:3,txTimeoutUntil:3},'client-tx-ok',[
    'auto_bench_fix=mr','auto_bench_attempts=2','auto_fw=switched','auto_join_mr=completed','auto_tx_mr=clean',
    'auto_fw_restore=reloaded','fixture_coex_orig=none']);
  check(kinds(mr)===full,`mr fix reload order: ${kinds(mr)}`); stock(mr);
  check(/Joined on the multi-role firmware/.test(mr.report),'message names the firmware fix');
  const both=await runCase('bench-mrcoex-joins',{joinFrom:4,txTimeoutUntil:4},'client-tx-ok',[
    'auto_bench_fix=mrcoex','auto_bench_attempts=3','auto_join_mr=timeout','auto_join_mrcoex=completed','auto_fw_restore=reloaded']);
  stock(both);
  const refused=await runCase('bench-rmmod-refused',{joinTimeout:true,txTimeout:true,rmmodFail:'wl12xx_sdio'},'client-tx-stall',[
    'auto_fw=failed-rmmod-sdio','auto_bench_attempts=1','fixture_coex_orig=1']);
  check(kinds(refused)==='rmmod:wl12xx_sdio','refused unload stops the reload'); stock(refused);
  check(!refused.report.includes('auto_fw_restore='),'nothing to restore when the driver never unloaded');
  check(refused.commands.some(c=>c.cmd==='ifconfig' && c.args.join(' ')==='wlan0 up' ),'interface brought back up after a refused unload');
  const core=await runCase('bench-core-busy',{joinTimeout:true,rmmodFail:'wl12xx'},'inconclusive',['auto_fw=failed-rmmod-core','auto_fw_restore=failed-rmmod-core']);
  check(!kinds(core).includes('mount'),'no firmware bind while the core module is loaded'); stock(core);
  check(/Wi-Fi driver not restored/.test(core.report),'failed restore asks for a power cycle');
  const bind=await runCase('bench-bind-fails',{joinTimeout:true,bindFail:true},'inconclusive',['auto_fw=failed-bind','auto_bench_attempts=1','auto_fw_restore=reloaded']);
  stock(bind);
  await runCase('bench-fw-same',{joinTimeout:true,fwSame:true},'inconclusive',['auto_fw=same','auto_bench_attempts=3','auto_fw_restore=reloaded']);
  const gone=await runCase('bench-no-interface',{joinTimeout:true,noInterface:true},'inconclusive',['auto_fw=failed-no-interface','auto_fw_restore=failed-no-interface']);
  check(/Wi-Fi driver not restored/.test(gone.report),'missing interface asks for a power cycle');
  await runCase('bench-no-mr-image',{joinTimeout:true,noMr:true},'inconclusive',['auto_fw=unavailable','auto_bench_attempts=1']);
  // 1.0.54 levers: after a join that works, one sustained traced ping per
  // radio setting, scored by stalled seconds.
  const lv = (r,name) => Number(new RegExp(`^auto_lever_${name}_stall_s=(\\d+)$`,'m').exec(r.report)?.[1] ?? -1);
  const clean=await runCase('levers-clean',{leverSecs:2},'client-tx-ok',[
    'auto_levers=ran','auto_bench=none','auto_lever_base=ok','auto_lever_coex=ok','auto_lever_mr=ok','auto_lever_mrcoex=ok',
    'auto_coex=off','auto_coex_mr=off','auto_fw=switched','auto_lever_rejoin=completed','auto_lever_dhcp=ok',
    'auto_fw_restore=reloaded','auto_fw_rev_restored=7.3.10.0.142']);
  check(kinds(clean)===full,`lever reload order: ${kinds(clean)}`); stock(clean);
  for (const name of ['base','coex','mr','mrcoex']) check(lv(clean,name)===0,`clean lever ${name} scores zero stalled seconds`);
  check(/Stalled seconds:.*default: 0.*coex off: 0.*multi-role: 0.*multi-role\+coex off: 0/.test(clean.report),'final text lists every lever score');
  check(clean.commands.filter(c=>c.cmd==='ping' && c.args[c.args.indexOf('-c')+1]==='2').length===16,'four sustained ping streams per lever');
  for (const name of ['base','coex','mr','mrcoex']) check(fs.existsSync(path.join(clean.dir,'out',`tx-trace-lever-${name}.txt`)),`lever ${name} trace saved`);
  const lcoex=await runCase('levers-coex-helps',{leverSecs:2,stallWhen:'coex-on'},'client-tx-stall',['auto_levers=ran','auto_fw=switched']);
  check(lv(lcoex,'base')>0 && lv(lcoex,'coex')===0 && lv(lcoex,'mr')>0 && lv(lcoex,'mrcoex')===0,`coexistence lever scored: ${lcoex.report}`); stock(lcoex);
  check(/auto_lever_base_timeouts=[1-9]/.test(lcoex.report) && lcoex.report.includes('auto_lever_coex_timeouts=0\n'),'lever timeouts counted per condition');
  const lmr=await runCase('levers-mr-helps',{leverSecs:2,stallWhen:'sr'},'client-tx-stall',['auto_levers=ran','auto_fw=switched']);
  check(lv(lmr,'base')>0 && lv(lmr,'coex')>0 && lv(lmr,'mr')===0 && lv(lmr,'mrcoex')===0,`firmware lever scored: ${lmr.report}`); stock(lmr);
  const lref=await runCase('levers-rmmod-refused',{leverSecs:2,rmmodFail:'wl12xx_sdio'},'client-tx-ok',[
    'auto_levers=ran','auto_lever_base=ok','auto_lever_coex=ok','auto_fw=failed-rmmod-sdio','fixture_coex_orig=1']);
  check(!lref.report.includes('auto_lever_mr=') && !lref.report.includes('auto_fw_restore='),'refused unload skips the firmware levers'); stock(lref);
  const lsame=await runCase('levers-fw-same',{leverSecs:2,fwSame:true},'client-tx-ok',['auto_fw=same','auto_fw_restore=reloaded']);
  check(!lsame.report.includes('auto_lever_mr='),'unchanged firmware is not scored as multi-role'); stock(lsame);
  const lrej=await runCase('levers-rejoin-fails',{leverSecs:2,joinUntil:1},'client-tx-ok',[
    'auto_fw=switched','auto_lever_rejoin=timeout','auto_fw_restore=reloaded']);
  check(!lrej.report.includes('auto_lever_mr=') && lrej.commands.filter(c=>c.cmd==='wpa_cli' && c.args.includes('enable_network')).length===3,'rejoin retried once, then firmware levers skipped'); stock(lrej);
  const lgone=await runCase('levers-no-interface',{leverSecs:2,noInterface:true},'client-tx-ok',['auto_fw=failed-no-interface','auto_fw_restore=failed-no-interface']);
  check(/Wi-Fi driver not restored/.test(lgone.report),'lever reload failure asks for a power cycle');
  const lbench=await runCase('levers-skip-after-bench',{leverSecs:2,joinFrom:2,txTimeoutUntil:2},'client-tx-ok',['auto_bench_fix=coex','auto_levers=none']);
  check(!lbench.report.includes('auto_lever_base'),'levers do not run after the join bench');
  // 1.0.55 load test: after SEND, the car's iperf2 client runs with
  // coexistence off, then on; each is scored per one-second interval.
  const ld = (r,key) => Number(new RegExp(`^auto_load_${key}=(\\d+)$`,'m').exec(r.report)?.[1] ?? -1);
  const coexState = r => fs.readFileSync(path.join(r.runtime,'sys/class/net/wlan0/device/bt_coex_state'),'utf8');
  const lclean=await runCase('load-clean',{load:true,noReload:true},'client-tx-ok',[
    'auto_load=ran','auto_load_rule=ok','auto_load_coex_set=off','auto_load_coex=ok','auto_load_coex_on=ok','auto_load_base=ok',
    'auto_levers=off','fixture_coex_orig=none','fixture_fw_rule=1','fixture_port=5001']);
  for (const name of ['coex','base']) {
    check(ld(lclean,`${name}_down_n`)===15 && ld(lclean,`${name}_down_stall_s`)===0 && ld(lclean,`${name}_down_mbps_x10`)===50 && ld(lclean,`${name}_down_min_x10`)===50,`clean load ${name}: car-sends score ${lclean.report}`);
    check(ld(lclean,`${name}_up_n`)===15 && ld(lclean,`${name}_up_stall_s`)===0 && ld(lclean,`${name}_up_mbps_x10`)===100,`clean load ${name}: phone-sends score`);
    const rows=fs.readFileSync(path.join(lclean.dir,'out',`load-${name}.txt`),'utf8').trim().split('\n');
    check(rows.length===31 && rows.every(l=>/^[0-9]{1,3}:[0-9]{1,2} dir=(up|down) start_ds=[0-9]{1,3} end_ds=[0-9]{1,3} kib=[0-9]{1,3} mbps_x10=[0-9]{1,3}$/.test(l)),`load ${name}: strict anonymous samples`);
  }
  check(lclean.commands.filter(c=>c.cmd==='iperf').length===2,'one iperf client per load condition');
  check(coexState(lclean)==='1\n','coexistence written back on for the second load phase');
  check(/Car sending to the phone:.*coex off: 5\.0 Mbit\/s, 0 stalled s.*coex on: 5\.0 Mbit\/s, 0 stalled s/.test(lclean.report),'final text lists both load scores');
  check(kinds(lclean)==='','load test never reloads the driver');
  check(!lclean.report.includes('auto_fw'),'no firmware step in a load run');
  const order=fs.readFileSync(path.join(lclean.dir,'out','marks.txt'),'utf8');
  check(order.indexOf('auto-load-coex-off')<order.indexOf('auto-load-coex\n') && order.indexOf('auto-load-done-coex')<order.indexOf('auto-load-coex-on') && order.indexOf('auto-load-coex-on')<order.indexOf('auto-load-base'),'coexistence off is measured first');
  const lhelp=await runCase('load-coex-helps',{load:true,noReload:true,loadStallWhen:'coex-on'},'client-tx-ok',['auto_load_coex=ok','auto_load_base=ok']);
  check(ld(lhelp,'coex_down_stall_s')===0 && ld(lhelp,'base_down_stall_s')===9 && ld(lhelp,'base_down_min_x10')===0 && ld(lhelp,'base_down_mbps_x10')===20,`coexistence scored under load: ${lhelp.report}`);
  check(/coex on: 2\.0 Mbit\/s, 9 stalled s/.test(lhelp.report),'stalled load named on the final screen');
  const lnone=await runCase('load-no-server',{load:true,noReload:true,iperfEmpty:true},'client-tx-ok',['auto_load=ran','auto_load_coex=no-data','auto_load_base=no-data','auto_load_coex_down_n=0']);
  check(/coex off: not measured/.test(lnone.report) && coexState(lnone)==='1\n','no phone server: not measured, coexistence back on');
  const lhang=await runCase('load-hangs',{load:true,noReload:true,iperfHang:true},'client-tx-ok',['auto_load_coex=timeout','auto_load_base=timeout']);
  check(coexState(lhang)==='1\n','hung client is killed and coexistence restored');
  const lone=await runCase('load-no-reverse',{load:true,noReload:true,noReverse:true},'client-tx-ok',['auto_load_coex=ok','auto_load_coex_up_n=0','auto_load_coex_down_n=15']);
  check(ld(lone,'coex_down_mbps_x10')===50,'missing reverse stream does not affect the car-sends score');
  const lskip=await runCase('load-skipped',{noReload:true},'client-tx-ok',['auto_load=skipped','fixture_coex_orig=none','fixture_fw_rule=0']);
  check(!lskip.report.includes('auto_load_coex') && coexState(lskip)==='1\n' && /Speed test skipped/.test(lskip.report),'SKIP leaves coexistence untouched');
  const lmiss=await runCase('load-no-iperf',{load:true,noReload:true,noIperf:true},'client-tx-ok',['auto_load=no-iperf']);
  check(!fs.readFileSync(path.join(lmiss.dir,'out','actions.txt'),'utf8').includes('ask_for'),'no prompt without the car iperf tool');
  const lbenchc=await runCase('load-after-coex-bench',{load:true,noReload:true,joinFrom:2,txTimeoutUntil:2},'client-tx-ok',[
    'auto_bench_fix=coex','auto_load_coex_set=already-off','auto_load_coex=ok','auto_load_coex_on=ok','auto_load_base=ok','fixture_coex_orig=none']);
  check(coexState(lbenchc)==='1\n','bench-joined run still compares both and restores coexistence');
  // 1.0.55: the driver reload is off unless asked for (RUN138).
  const noswap=await runCase('bench-reload-disabled',{joinTimeout:true,txTimeout:true,noReload:true},'client-tx-stall',[
    'auto_bench=ran','auto_bench_attempts=1','auto_fw=disabled','fixture_coex_orig=1']);
  check(kinds(noswap)==='' && !noswap.report.includes('auto_fw_restore='),'disabled reload never touches the modules');
  const lvoff=await runCase('levers-reload-disabled',{leverSecs:2,noReload:true},'client-tx-ok',['auto_levers=ran','auto_lever_base=ok','auto_lever_coex=ok','auto_fw=disabled']);
  check(kinds(lvoff)==='' && !lvoff.report.includes('auto_lever_mr='),'levers without the reload stop after coexistence');
  const good=await runCase('client-good',{},'client-tx-ok',['auto_join=completed','auto_dhcp=ok','auto_channel_change=same','auto_levers=off','auto_load=skipped']);
  const configCommand=good.commands.find(c=>c.cmd==='wpa_supplicant');
  check(!!configCommand,'good client starts the stock supplicant');
  const logAt=configCommand.args.indexOf('-f');
  check(logAt>=0 && path.dirname(configCommand.args[logAt+1])===path.dirname(configCommand.args[configCommand.args.indexOf('-c')+1]),
    'supplicant events use the line-buffered -f log inside the private workspace');
  const configPath=configCommand.args[configCommand.args.indexOf('-c')+1];
  const configText=fs.readFileSync(configPath,'utf8');
  check(configText.includes(`ssid=${hex(ssid)}`),'SSID reaches supplicant as exact hex bytes');
  check((fs.statSync(configPath).mode&0o777)===0o600,'runtime supplicant configuration is private');
  await runCase('mixed-retry-exceeded',{retryExceeded:true},'inconclusive');
  await runCase('delayed-completions',{delayed:true},'inconclusive');
  await runCase('bad-ledger-no-ICMP',{ledgerBad:true,pingBlocked:true},'inconclusive',['auto_tx_data_ledger=bad']);
  await runCase('existing-debug-observer',{initialDebug:'64'},'client-link-ok',['auto_basis=icmp-roundtrip']);
  await runCase('no-trace-or-ICMP',{initialDebug:'64',pingBlocked:true},'inconclusive');
  await runCase('missing-baseline-report',{initialDebug:'64',missingBaseline:true},'inconclusive');
  await runCase('missing-RTT-report',{initialDebug:'64',missingRtt:true},'inconclusive');
  const interrupted=await runCase('interrupt-live-traffic',{interrupt:true,pingHang:true},null);
  check(interrupted.output.includes('trace restore=yes'),'interruption restores saved debug mask');
  await runCase('hotspot-channel-changed',{channelMove:true},'client-tx-ok',[
    'auto_join_channel=11','auto_end_channel=1','auto_channel_change=changed']);
  console.log(`Automatic hotspot: ${checks} checks passed (CMU BusyBox shell/awk under qemu)`);
} finally {
  fs.rmSync(work,{recursive:true,force:true});
}
