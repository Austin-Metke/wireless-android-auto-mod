// WAA-AA-TOUCH prototype tests (offline only; nothing here has run in a car).
// 1. touch.h logic, built natively. 2. The stock aap_service's own XML parser
// and input-combination check, under qemu, on the stock and the edited files.
// 3. The built shim end to end under qemu: a FIFO stands in for the touch node.
// Usage: node test-touch.mjs ROOTFS
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { buildShim } from './build.mjs';

if (!process.argv[2]) throw new Error('Usage: node test-touch.mjs ROOTFS');
const rootfs = path.resolve(process.argv[2]);
const here = path.dirname(fileURLToPath(import.meta.url));
const qemu = '/usr/bin/qemu-arm-static';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-touch-'));
const put = (name, text) => { const f = path.join(work, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const ARM = ['--target=armv7a-linux-gnueabi', '-march=armv7-a', '-marm', '-mfloat-abi=soft', '-O1', '-w',
  '-ffreestanding', '-fno-builtin', '-fno-stack-protector', '-nostdlib', '-fuse-ld=lld', '-Wl,--hash-style=both'];
const libs = ['lib/libdl.so.2', 'lib/libpthread.so.0', 'lib/libc.so.6'].map(f => path.join(rootfs, f));
try {
  // --- 1. logic ---
  const unit = put('unit.c', `
#include <stdio.h>
#include <string.h>
#include <assert.h>
#include "${here}/touch.h"
static struct touch_state s; static struct touch_out o; static int blk;
static int f(int t, int c, int v) { struct touch_ev e = {0, 0, t, c, v}; return touch_feed(&s, &e, blk, &o); }
#define ABS(c, v) assert(!f(3, c, v))
#define SYN() f(0, 0, 0)
int main(void) {
  struct touch_gate g; memset(&g, 0, sizeof g);
  assert(touch_gate_block(&g, 0) == 1);
  touch_gate_note(&g, 8, 0xf0c, 0); touch_gate_note(&g, 13, 0, 0);
  assert(touch_gate_block(&g, 0) == 1);                 /* no speed yet */
  touch_gate_note(&g, 3, 0, 5000);
  assert(touch_gate_block(&g, 5100) == 0);
  assert(touch_gate_block(&g, 6001) == 2);              /* stale speed */
  touch_gate_note(&g, 3, 1, 7000); assert(touch_gate_block(&g, 7000) == 3);
  touch_gate_note(&g, 3, -1, 7000); assert(touch_gate_block(&g, 7000) == 3);
  touch_gate_note(&g, 3, 0, 7000);
  int gears[] = {0xf0b, 0xf0d, 0xf00, 0, -1, 1};
  for (int i = 0; i < 6; i++) { touch_gate_note(&g, 8, gears[i], 0); assert(touch_gate_block(&g, 7000) == 4); }
  touch_gate_note(&g, 8, 0xf0c, 0);
  touch_gate_note(&g, 13, 18, 0); assert(touch_gate_block(&g, 7000) == 5);
  touch_gate_note(&g, 13, 0, 0); assert(touch_gate_block(&g, 7000) == 0);
  touch_gate_note(&g, 3, 0, 0xfffffff0u); assert(touch_gate_block(&g, 0x10) == 0); /* wrap */

  touch_reset(&s);
  ABS(0x2f, 0); ABS(0x39, 7); ABS(0x35, 4095); ABS(0x36, 4095);
  assert(SYN() && o.action == 1 && o.x[0] == 799 && o.y[0] == 479 && o.device == 1 && o.count == 1 && o.index == 0);
  assert(!SYN());
  ABS(0x35, 2048); assert(SYN() && o.action == 3 && o.x[0] == 399 && o.y[0] == 479);
  ABS(0x2f, 1); ABS(0x39, 8); ABS(0x35, 10); ABS(0x36, 10); assert(!SYN());   /* second finger ignored */
  ABS(0x39, -1); assert(!SYN());
  ABS(0x2f, 0); ABS(0x39, -1); assert(SYN() && o.action == 2 && o.x[0] == 399);
  /* A contact that starts while blocked stays ignored after the gate opens. */
  blk = 3; ABS(0x39, 9); ABS(0x35, 5); ABS(0x36, 5); assert(!SYN());
  blk = 0; ABS(0x35, 500); assert(!SYN()); ABS(0x39, -1); assert(!SYN());
  /* Closing the gate mid-contact lifts once, and nothing follows. */
  ABS(0x39, 10); ABS(0x35, 5); ABS(0x36, 5); assert(SYN() && o.action == 1);
  blk = 3; ABS(0x35, 900); assert(SYN() && o.action == 2);
  ABS(0x35, 950); assert(!SYN()); blk = 0; ABS(0x35, 990); assert(!SYN());
  ABS(0x39, -1); assert(!SYN());
  /* SYN_DROPPED lifts and discards until the next SYN. */
  ABS(0x39, 11); ABS(0x35, 5); ABS(0x36, 5); assert(SYN() && o.action == 1);
  assert(f(0, 3, 0) && o.action == 2); ABS(0x39, 12); ABS(0x35, 9); assert(!SYN());
  ABS(0x35, 90); assert(!SYN());
  ABS(0x39, 13); ABS(0x35, 5); ABS(0x36, 5); assert(SYN() && o.action == 1);
  /* The kernel drops an unchanged coordinate, so a tap may carry only one
   * axis, or none, after its tracking id. */
  touch_reset(&s);
  ABS(0x39, 1); ABS(0x35, 2000); ABS(0x36, 1000); assert(SYN() && o.action == 1); ABS(0x39, -1); assert(SYN() && o.action == 2);
  ABS(0x39, 2); ABS(0x36, 1400); assert(SYN() && o.action == 1 && o.x[0] == 390 && o.y[0] == 163); ABS(0x39, -1); assert(SYN() && o.action == 2);
  ABS(0x39, 3); assert(SYN() && o.action == 1 && o.x[0] == 390 && o.y[0] == 163); ABS(0x39, -1); assert(SYN() && o.action == 2);
  ABS(0x2f, 1); ABS(0x39, 4); assert(!SYN()); ABS(0x35, 10); assert(!SYN()); ABS(0x36, 10); assert(SYN() && o.action == 1);
  ABS(0x39, -1); assert(SYN() && o.action == 2); ABS(0x2f, 0);
  const char *a = "<x><input_devices><k/></input_devices></x>";
  assert(touch_xml_at(a, strlen(a)) == 18);
  a = "<input_devices><input_devices>"; assert(!touch_xml_at(a, strlen(a)));
  a = "<input_devices><touch_screen>"; assert(!touch_xml_at(a, strlen(a)));
  assert(!touch_xml_at("<input_dev", 10));
  puts("ok"); return 0; }
`);
  execFileSync('clang', ['-g', '-fsanitize=address,undefined', '-w', '-o', path.join(work, 'unit'), unit]);
  assert.equal(execFileSync(path.join(work, 'unit'), { encoding: 'utf8' }), 'ok\n');
  console.log('ok - gate, decoder and XML logic');

  // --- 2. stock parser ---
  const add = /TOUCH_XML_ADD "(.*)"/.exec(fs.readFileSync(path.join(here, 'touch.h'), 'utf8'))[1];
  const probe = path.join(work, 'probe.so');
  execFileSync('clang', [...ARM, '-fPIC', '-shared', '-o', probe, put('probe.c', `
int printf(const char *, ...); char *getenv(const char *); void _exit(int); int fflush(void *);
static unsigned hu[65536], n, type[8], ts[64], tp[64], key[2048], combo[4];
/* aap_service 0x2a8b0 aap_get_config_from_xml(hu, path), 0x17ab8
 * AAPConfigurations::aap_config_get_input_parameters, 0x1ba58
 * is_valid_input_combination (clone: n, types, pad, keys, out). */
int __libc_start_main(void) {
  unsigned obj[2] = {0, (unsigned)hu}, i;
  int rc = ((int (*)(void *, char *))0x2a8b0)(hu, getenv("XML"));
  int in = ((int (*)(void *, void *, void *, void *, void *, void *))0x17ab8)(obj, &n, type, key, ts, tp);
  int ok = ((int (*)(unsigned, void *, void *, void *, void *))0x1ba58)(n, type, tp, key, combo);
  printf("\\nRESULT xml=%d input=%d valid=%d n=%u", rc, in, ok, n);
  for (i = 0; i < n && i < 8; i++) printf(" t%u", type[i]);
  printf(" screen=%u secondary=%u internal=%u keys=%u\\n", ts[0], ((unsigned char *)ts)[4], ((unsigned char *)ts)[0x85], key[0]);
  fflush(0); _exit(0);
}`), path.join(rootfs, 'lib/libc.so.6')]);
  // The rootfs copy lost its exec bits (FAT), so run a private copy.
  const svc = path.join(work, 'aap_service');
  fs.copyFileSync(path.join(rootfs, 'usr/bin/aap_service'), svc);
  fs.chmodSync(svc, 0o755);
  const parse = file => {
    const r = spawnSync(qemu, ['-L', rootfs, '-E', 'LD_LIBRARY_PATH=/jci/lib:/usr/lib:/lib', '-E', `LD_PRELOAD=${probe}`, '-E', `XML=${file}`,
      svc], { encoding: 'utf8', timeout: 20000 });
    const m = /RESULT .*/.exec(r.stdout);
    assert.ok(m, `no result: ${r.signal} ${r.stderr.slice(0, 500)} ${r.stdout.slice(-500)}`);
    return m[0];
  };
  for (const name of ['aap_system_attributes.xml', 'aap_system_attributes_UCP.xml']) {
    const stock = path.join(rootfs, 'etc', name);
    const text = fs.readFileSync(stock, 'utf8');
    const edited = put(name, text.replace('<input_devices>', `<input_devices>${add}`));
    const before = parse(stock), after = parse(edited);
    console.log(`#  stock  ${before}\n#  edited ${after}`);
    assert.match(before, /xml=0 input=0 valid=1 n=1 t3 .* keys=15/);
    assert.match(after, /xml=0 input=0 valid=1 n=2 t1 t3 screen=16 secondary=0 internal=0 keys=15/);
  }
  console.log('ok - stock aap_service parses the edited XML as touch screen + the same 15 keys');

  // --- 3. shim ---
  const root = path.join(work, 'root'), aawl = path.join(root, 'tmp/waa-aawl');
  for (const d of ['shim', 'dev/input', 'etc', 'tmp/waa-aawl']) fs.mkdirSync(path.join(root, d), { recursive: true });
  for (const d of ['lib', 'usr']) fs.symlinkSync(path.join(rootfs, d), path.join(root, d));
  fs.writeFileSync(path.join(root, 'shim/libaap_interface.so'), buildShim(rootfs).data);
  fs.copyFileSync(path.join(rootfs, 'etc/aap_system_attributes_UCP.xml'), path.join(root, 'etc/aap_system_attributes_UCP.xml'));
  const node = path.join(root, 'dev/input/filtered-touchscreen0');
  execFileSync('mkfifo', [node]);
  const fake = put('fake.c', `
int printf(const char *, ...);
unsigned **cbs;
int aap_create_session(const char *x, void *w, unsigned **c, unsigned *h) { cbs = c; *h = 0x77; printf("create %s\\n", x); return 0; }
int aap_send_vehicle_data(unsigned *h, unsigned *v) { return *h == 0x77 ? 700 + v[0] : -9; }
int aap_send_touch_input(unsigned *h, int *e) { printf("touch %x a%d %d,%d n%d d%d\\n", *h, e[32], e[2], e[12], e[1], e[0]); return 0; }
int aap_stop_session(void *h) { return 0; } int aap_update_info(void *h, void *i) { return 0; }
int aap_start_session(void *h, void *i) { return 0; }
int waa_fake_status(int st) { int info[64] = {0}; info[0] = st; return ((int (*)(void *, void *))cbs[1])(0, info); }
`);
  execFileSync('clang', [...ARM, '-fPIC', '-shared', '-o', path.join(aawl, 'libaap_interface.real.so'), fake, ...libs]);
  execFileSync('clang', [...ARM, '-no-pie', '-Wl,--dynamic-linker=/lib/ld-linux.so.3', '-Wl,-e,main',
    '-o', path.join(root, 'host'), put('host.c', `
int printf(const char *, ...); int fflush(void *); void exit(int); int usleep(unsigned); int open(const char *, int, ...);
int write(int, const void *, unsigned); void *dlopen(const char *, int); void *dlsym(void *, const char *);
static int cb(void *c, void *i) { return 0; }
static int fd, (*veh)(void *, void *); static unsigned handle;
static int note(unsigned type, int v) { unsigned d[3] = {type, (unsigned)&v, type == 3 ? 12 : 4}; int b[3] = {v}; d[1] = (unsigned)b; return veh(&handle, d); }
static void ev(int t, int c, int v) { struct { unsigned a, b; unsigned short t, c; int v; } e = {0, 0, t, c, v}; write(fd, &e, sizeof e); }
static void tap(int id, int x, int y) { ev(3, 0x2f, 0); ev(3, 0x39, id); ev(3, 0x35, x); ev(3, 0x36, y); ev(0, 0, 0); ev(3, 0x39, -1); ev(0, 0, 0); usleep(250000); }
static void run(int speed, int n) { while (n--) { note(3, speed); usleep(50000); } }
__attribute__((naked)) void main(void) { asm("bic sp, sp, #7\\n bl go"); }
void go(void) {
  void *s = dlopen("/shim/libaap_interface.so", 2), *r = dlopen("/tmp/waa-aawl/libaap_interface.real.so", 2);
  unsigned cbs[19] = {(unsigned)cb, (unsigned)cb, (unsigned)cb, (unsigned)cb, (unsigned)cb};
  int (*st)(int) = dlsym(r, "waa_fake_status");
  fd = open("/dev/input/filtered-touchscreen0", 2);
  veh = dlsym(s, "aap_send_vehicle_data");
  ((int (*)(void *, void *, void *, void *))dlsym(s, "aap_create_session"))("/etc/aap_system_attributes_UCP.xml", 0, cbs, &handle);
  st(0x301); st(0x302); usleep(1300000);
  printf("fwd %d %d %d\\n", note(8, 0xf0c), note(13, 0), note(7, 1));
  printf("- no speed\\n"); tap(1, 2000, 2000);
  printf("- parked\\n"); run(0, 5); tap(2, 1025, 2050);
  printf("- moving\\n"); run(300, 2); tap(3, 2000, 2000);
  printf("- drive\\n"); note(8, 0xf0b); run(0, 2); tap(4, 2000, 2000);
  printf("- restricted\\n"); note(8, 0xf0c); note(13, 9); run(0, 2); tap(5, 2000, 2000);
  printf("- parked again\\n"); note(13, 0); run(0, 2); tap(6, 0, 0);
  printf("- held then stale\\n"); run(0, 2); ev(3, 0x39, 7); ev(3, 0x35, 2000); ev(3, 0x36, 2000); ev(0, 0, 0); usleep(1500000);
  printf("- end\\n"); fflush(0); exit(0);
}`), ...libs]);
  const run = (flag, driving = false) => {
    fs.writeFileSync(path.join(aawl, 'status'), '');
    // qemu -L only redirects paths that exist, so the shim's output file is
    // made beforehand; it must stay empty with the flag off.
    fs.writeFileSync(path.join(aawl, 'attributes_touch.xml'), '');
    fs.writeFileSync(path.join(aawl, 'wireless.conf'),
      'ssid=Car\npsk=password1\nbssid=02:00:00:00:00:01\nif=lo\nip=127.0.0.1\nchannel=6\n');
    if (flag) fs.writeFileSync(path.join(aawl, 'touch'), 'touch\n'); else fs.rmSync(path.join(aawl, 'touch'), { force: true });
    if (driving) fs.writeFileSync(path.join(aawl, 'touch-driving'), 'driving\n'); else fs.rmSync(path.join(aawl, 'touch-driving'), { force: true });
    const r = spawnSync(qemu, ['-L', root, path.join(root, 'host')], { encoding: 'utf8', timeout: 50000 });
    return { out: r.stdout, log: fs.readFileSync(path.join(aawl, 'status'), 'utf8'), err: `${r.status} ${r.signal} ${r.stderr}` };
  };
  const off = run(false);
  assert.equal(fs.readFileSync(path.join(aawl, 'attributes_touch.xml'), 'utf8'), '');
  const on = run(true);
  const heads = ['no speed', 'parked', 'moving', 'drive', 'restricted', 'parked again', 'held then stale', 'end'].map(h => `- ${h}\n`);
  assert.equal(off.out, `create /etc/aap_system_attributes_UCP.xml\nfwd 708 713 707\n${heads.join('')}`, off.err + off.log);
  assert.ok(!/touch/.test(off.log), off.log);
  assert.equal(on.out, 'create /tmp/waa-aawl/attributes_touch.xml\nfwd 708 713 707\n' +
    '- no speed\n- parked\ntouch 77 a1 200,240 n1 d1\ntouch 77 a2 200,240 n1 d1\n- moving\n- drive\n- restricted\n' +
    '- parked again\ntouch 77 a1 0,0 n1 d1\ntouch 77 a2 0,0 n1 d1\n' +
    '- held then stale\ntouch 77 a1 390,234 n1 d1\ntouch 77 a2 390,234 n1 d1\n- end\n', on.err + on.log);
  const copy = fs.readFileSync(path.join(aawl, 'attributes_touch.xml'), 'utf8');
  assert.equal(copy.replace(add, ''), fs.readFileSync(path.join(root, 'etc/aap_system_attributes_UCP.xml'), 'utf8'));
  console.log('ok - shim: flag off is stock; flag on sends touches only while parked');
  // Driving mode: every tap arrives; vehicle data to the phone is unchanged.
  const drv = run(true, true);
  assert.match(drv.out, /fwd 708 713 707/);
  for (const h of ['no speed', 'parked', 'moving', 'drive', 'restricted', 'parked again'])
    assert.match(drv.out, new RegExp(`- ${h}\\ntouch 77 a1 [^\\n]*\\ntouch 77 a2 `), `${h}: ${drv.out}${drv.err}`);
  assert.match(drv.log, /touch_driving=on/);
  // The driving file alone does nothing in the shim.
  assert.equal(run(false, true).out, off.out);
  console.log('ok - shim: driving flag sends touches in motion, phone still gets the driving status');
} finally { fs.rmSync(work, { recursive: true, force: true }); }
