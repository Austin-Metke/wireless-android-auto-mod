// This mod and Open Connect (github.com/aeharding/open-connect, 0.3.0-dev.40) on
// one car. What is modelled comes from its documentation and behaviour; none of
// its code is in here. Usage: node test-open-connect.mjs ROOTFS PACKAGE_USB_DIR
//   WAA_ARM_ROOT: a folder with a real 32-bit ARM lib/ (the car's rootfs, or
//   /usr/arm-linux-gnueabi) for the library part, which is skipped without it.
//   WAA_OC_LIB: Open Connect's own aa.so in place of the stand-in for it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { buildShim } from './build.mjs';

const [rootfs, payload] = process.argv.slice(2).map(p => path.resolve(p));
const here = path.dirname(new URL(import.meta.url).pathname), qemu = '/usr/bin/qemu-arm-static', bb = path.join(rootfs, 'bin/busybox');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-oc-')), STOCK = '#!/bin/sh\n\n';
const pause = ms => new Promise(r => setTimeout(r, ms));
let n = 0;

// --- 1. files, in the car's shell -------------------------------------------
// What Open Connect keeps on the car, and what it puts in RAM at every start.
const OC = { 'usr/bin/autostart': 'autostart with Open Connect\n', 'usr/bin/open-connect-boot-select': 'boot-select\n',
  'tmp/mnt/data_persist/open-connect/record': 'record\n', 'tmp/mnt/data_persist/open-connect/packages/p/run.sh': 'pkg\n',
  'tmp/mnt/data_persist/open-connect/composed/p/BdsConfiguration.xml': 'composed\n' };
function car() {
  const r = path.join(base, `c${n++}`), D = path.join(r, 'tmp/mnt/data_persist/waa'), stick = path.join(r, 'stick'), kids = [];
  const w = (f, s, mode = 0o644) => { const p = path.join(r, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, { mode }); };
  const read = f => { try { return fs.readFileSync(path.join(r, f), 'utf8'); } catch { return ''; } };
  fs.cpSync(payload, stick, { recursive: true });
  w('stick/settings.txt', 'touch = driving\n'); w('stick/WAA-STEP3.cred', 'ssid=AA-test00\npsk=not-a-real-key-000\n');
  w('jci/version.ini', 'JCI_SW_VER="NA_74.00.324"\nJCI_SW_VER_PATCH="A"\n'); w('usr/bin/autostart', 'stock autostart\n');
  for (const f of ['stage_gap2.sh', 'stage_2.sh']) w(`jci/scripts/${f}`, STOCK, 0o755);
  fs.mkdirSync(path.dirname(D), { recursive: true }); w('proc/uptime', '130.0 1.0\n'); w('sys/class/rtc/rtc0/since_epoch', '5000\n');
  w('bin/umount', `#!/bin/sh\necho "umount $*" >> ${r}/calls\n`, 0o755);
  // BusyBox's own form: timeout -s KILL -t SECS program ...
  w('bin/timeout', '#!/bin/sh\nshift 4\nexec "$@"\n', 0o755);
  w('jci/tools/jci-dialog', `#!/bin/sh\necho "$*" >> ${r}/dialogs\n`, 0o755);
  const env = { ...process.env, PATH: `${r}/bin:${process.env.PATH}`, WAA_ROOT: r, WAA_TICK: '1', WAA_GOOD_SECS: '0', WAA_NOTICE_SECS: '1', WAA_TEST_MODE: '1', WAA_TEST_USBWIFI_FLOW: '1', WAA_MENU_SECS: '1', WAA_FREE_KB: '500000' };
  const sh = (...a) => new Promise(done => { const k = spawn(qemu, ['-L', rootfs, bb, 'sh', ...a], { env, detached: true }); kids.push(k); let out = ''; k.stdout.on('data', d => { out += d; }); k.on('close', () => done(out.trim().split('\n').at(-1))); });
  const files = (dir = r, at = '') => Object.fromEntries(fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap(e => e.isDirectory() ? Object.entries(files(dir, path.join(at, e.name))) : [[path.join(at, e.name), createHash('sha256').update(fs.readFileSync(path.join(dir, at, e.name))).digest('hex')]]));
  return { r, D, w, read, sh, kill: () => { for (const k of kids) try { process.kill(-k.pid, 'SIGKILL'); } catch {} },
    // The car itself: without the stick and this test's own files.
    snap: () => Object.fromEntries(Object.entries(files()).filter(([f]) => !/^(stick|bin|calls|dialogs|sys|proc|tmp\/waa-)/.test(f))),
    has: f => fs.existsSync(path.join(D, f)), waa: (...a) => sh(path.join(stick, 'resident.sh'), ...a), install: () => sh(path.join(stick, 'resident.sh'), 'install', stick),
    ocInstall: () => { for (const [f, s] of Object.entries(OC)) w(f, s); },
    ocRemove: () => { w('usr/bin/autostart', 'stock autostart\n'); fs.rmSync(path.join(r, 'usr/bin/open-connect-boot-select')); fs.rmSync(path.join(r, 'tmp/mnt/data_persist/open-connect'), { recursive: true }); },
    ocOn: (...on) => { fs.rmSync(path.join(r, 'tmp/open-connect'), { recursive: true, force: true }); for (const f of on) w(`tmp/open-connect/feature/${f}.on`, '1\n'); },
    plug: () => { w('sys/bus/usb/devices/1-1/idVendor', '0bda\n'); w('sys/bus/usb/devices/1-1/idProduct', '0811\n'); },
    // A session script that only says that it was started.
    fake: () => { const s = `echo x >> ${r}/started; echo 'recovery=not-needed' > /dev/null\n`; fs.writeFileSync(`${D}/payload/install-patches.sh`, s);
      const h = createHash('sha256').update(s).digest('hex'), f = `${D}/payload/PAYLOAD.SHA256`; fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^\w+(?=  install-patches\.sh$)/m, h)); },
    boot: () => { for (const f of ['waa-boot.lock', 'waa-usb', 'waa-step5c.lock', 'waa-early']) fs.rmSync(path.join(r, 'tmp', f), { recursive: true, force: true }); return sh(`${D}/payload/boot.sh`); },
    log: () => read('tmp/mnt/data_persist/waa/boot.log'), started: () => read('started') !== '' };
}
const T = {
  async 'install and uninstall in every order: neither touches a file of the other'(k) {
    for (const order of [['oc', 'waa', '-waa', '-oc'], ['oc', 'waa', '-oc', '-waa'], ['waa', 'oc', '-waa', '-oc'], ['waa', 'oc', '-oc', '-waa'], ['waa', 'oc', 'waa', '-oc', '-waa']]) {
      const c = k(car()), stock = c.snap(), mine = s => Object.fromEntries(Object.entries(s).filter(([f]) => /stage_|persist\/waa/.test(f))), theirs = s => Object.fromEntries(Object.entries(s).filter(([f]) => !/stage_|persist\/waa/.test(f)));
      for (const step of order) {
        const before = c.snap(), oc = step.endsWith('oc');
        if (step === 'oc') c.ocInstall(); else if (step === '-oc') c.ocRemove();
        else assert.equal(await (step === 'waa' ? c.install() : c.waa('uninstall')), step === 'waa' ? 'installed' : 'uninstalled', `${order}: ${step}`);
        const [f, who] = oc ? [mine, 'this mod'] : [theirs, 'Open Connect or the car']; assert.deepEqual(f(c.snap()), f(before), `${order}: ${step} left the files of ${who} alone`);
      }
      assert.deepEqual(c.snap(), stock, `${order}: the car is as it was`);
    }
  },
  async 'its wireless on: this mod stays out, says so once, and counts nothing'(k) {
    for (const on of ['aa-wireless', 'wireless']) {
      const c = k(car()); assert.equal(await c.install(), 'installed'); c.fake(); c.ocInstall(); c.plug(); c.ocOn('aa-touch', on);
      await c.boot(); assert.match(c.log(), /stop: open connect wireless\n$/); assert.ok(!c.started()); assert.match(c.read('dialogs'), /Only one wireless mod can run at a time/);
      for (const f of ['attempt', 'slow-start', 'crashes', 'early', 'disabled', 'slow-count']) assert.ok(!c.has(f), f);
      fs.rmSync(path.join(c.r, 'dialogs')); await c.boot(); assert.equal(c.read('dialogs'), '', 'said once');
      c.w('tmp/mnt/data_persist/waa/try', ''); c.w('tmp/mnt/data_persist/waa/kit/KIT.SHA256', 'x\n'); fs.rmSync(path.join(c.r, 'tmp/waa-boot.lock'), { recursive: true });
      await c.sh(`${c.D}/payload/early.sh`); assert.ok(c.has('try') && !fs.existsSync(path.join(c.r, 'tmp/waa-early')), 'no early start either'); fs.rmSync(`${c.D}/try`);
      // Off again: it starts by itself, and would say it anew the next time.
      c.ocOn('aa-touch'); c.boot(); for (let i = 0; i < 100 && !c.started(); i++) await pause(100); assert.ok(c.started(), c.log()); assert.ok(!c.has('oc-told'));
    }
  },
  async 'the stick, with its wireless on: says why, changes nothing; UNINSTALL still works'(k) {
    const c = k(car()); c.ocInstall(); c.ocOn('wireless'); c.w('bin/mount', '#!/bin/sh\nexit 0\n', 0o755); const before = c.snap(), stick = () => c.sh(path.join(c.r, 'stick/install-patches.sh'));
    await stick(); assert.match(c.read('dialogs'), /Nothing was changed on the car/); assert.deepEqual(c.snap(), before); assert.ok(!fs.existsSync(path.join(c.r, 'tmp/waa-usb')), 'no run either');
    c.ocOn(); assert.equal(await c.install(), 'installed'); c.ocOn('wireless'); fs.rmSync(path.join(c.r, 'dialogs'));
    // Every question is answered with its first button.
    await stick(); assert.match(c.read('dialogs'), /is installed, but it does not start/); assert.doesNotMatch(c.read('dialogs'), /INSTALL again/); assert.match(c.read('dialogs'), /The original startup files are back/); assert.deepEqual(c.snap(), before);
  },
  async 'the stick, with another mod in a startup file: says why it cannot be installed'(k) {
    const c = k(car()); c.w('jci/scripts/stage_2.sh', '#!/bin/sh\nsh /other.sh &\n', 0o755); c.w('bin/mount', '#!/bin/sh\nexit 0\n', 0o755); c.w('jci/tools/jci-dialog', `#!/bin/sh\necho "$*" >> ${c.r}/dialogs\nexit 1\n`, 0o755); const before = c.snap();
    await c.sh(path.join(c.r, 'stick/install-patches.sh')); assert.match(c.read('dialogs'), /Another change was found in the car's startup files/); assert.deepEqual(c.snap(), before);
  },
  async 'an early start that no session takes over is taken back'(k) {
    const c = k(car()); assert.equal(await c.install(), 'installed'); fs.appendFileSync(`${c.D}/payload/8821au.ko`, 'x'); c.plug();
    const sleeper = spawn('sleep', ['60']); fs.rmSync(path.join(c.r, 'tmp/waa-boot.lock'), { recursive: true, force: true });
    c.w('tmp/waa-early/state', `mon=${sleeper.pid}\nbds=in-place\naapa=in-place\n`); c.w('tmp/waa-early/done', '');
    const gone = new Promise(d => sleeper.on('exit', d)); await c.sh(`${c.D}/payload/boot.sh`); await gone;
    assert.match(c.log(), /stop: payload\n.*early start taken back/); assert.match(c.read('calls'), /^umount -l \S+\/usr\/lib\/libaap_interface\.so\numount -l \S+\/BdsConfiguration\.xml\n$/);
  },
  async 'a startup file with lines of another mod is never overwritten'(k) {
    const add = '# other mod\nsh /tmp/mnt/data_persist/other.sh &\n';
    for (const f of ['stage_gap2.sh', 'stage_2.sh']) {
      const c = k(car()), file = `jci/scripts/${f}`; assert.equal(await c.install(), 'installed'); c.w(file, c.read(file).replace('exit 0\n', `${add}exit 0\n`), 0o755); const now = c.read(file);
      assert.match(await c.waa('status'), /^hook=unknown payload=yes/); assert.match(await c.install(), /Another change/); assert.equal(c.read(file), now);
      assert.equal(await c.waa('uninstall'), 'uninstalled-kept'); assert.equal(c.read(file), now); assert.ok(!fs.existsSync(c.D));
      assert.equal(c.read(`jci/scripts/${f === 'stage_2.sh' ? 'stage_gap2.sh' : 'stage_2.sh'}`), STOCK, 'the other startup file is stock again');
    }
    // The hook of 1.3.0 is still ours: INSTALL replaces it.
    const c = k(car()); c.w('jci/scripts/stage_gap2.sh', `#!/bin/sh\n# Wireless Android Auto Mod: starts in the background and never blocks boot.\nsetsid /bin/sh -c 'F=/tmp/mnt/data_persist/waa/payload/boot.sh; n=0\nwhile [ ! -r "$F" ] && [ "$n" -lt 60 ]; do sleep 1; n=$((n + 1)); done\n[ ! -r "$F" ] || exec /bin/sh "$F"' </dev/null >/dev/null 2>&1 &\nexit 0\n`, 0o755);
    assert.match(await c.waa('status'), /^hook=ours/); assert.equal(await c.install(), 'installed'); assert.equal(c.read('jci/scripts/stage_gap2.sh'), fs.readFileSync(path.join(payload, 'stage_gap2.hooked.sh'), 'utf8'));
  },
};
let bad = 0;
await Promise.all(Object.entries(T).map(async ([name, f]) => { const cars = []; try { await f(c => { cars.push(c); return c; }); console.log(`ok - ${name}`); } catch (e) { bad++; console.log(`not ok - ${name}\n${e.stack.slice(0, 1500)}`); } for (const c of cars) c.kill(); }));

// --- 2. the two libraries, one on top of the other --------------------------
const armRoot = process.env.WAA_ARM_ROOT || '/usr/arm-linux-gnueabi';
if (!fs.existsSync(path.join(armRoot, 'lib/ld-linux.so.3')) || spawnSync('bwrap', ['--version']).error || spawnSync('arm-linux-gnueabi-gcc', ['--version']).error)
  console.log('# SKIPPED the library part: needs an ARM lib/ folder (WAA_ARM_ROOT), bwrap and arm-linux-gnueabi-gcc');
else {
  const xml = ucp => `<attributes>\n    <!-- ${ucp ? 'UCP' : 'WCP'} -->\n    <video>\n        <fps>60</fps>\n    </video>\n    <input_devices>\n        <keys>15</keys>\n    </input_devices>\n    <navigation>\n        <subscribe>FALSE</subscribe>\n    </navigation>\n</attributes>\n`;
  const shim = path.join(base, 'shim.so'); fs.writeFileSync(shim, buildShim(rootfs).data);
  // on: Open Connect's switches; null: it is not on the car.
  const run = ({ on = null, touch = 'off', fps30 = true, ucp = true } = {}) => {
    const root = path.join(base, `lib${n++}`), p = f => path.join(root, f), put = (f, s) => { fs.mkdirSync(path.dirname(p(f)), { recursive: true }); fs.writeFileSync(p(f), s); };
    for (const d of ['usr/lib', 'jci/aapa', 'jci/lib', 'tmp/open-connect/feature', 'b', 'proc', 'dev']) fs.mkdirSync(p(d), { recursive: true });
    fs.cpSync(path.join(armRoot, 'lib'), p('lib'), { recursive: true, verbatimSymlinks: true, filter: f => !/\.[ao]$/.test(f) });
    put('etc/aap_system_attributes.xml', xml(false)); put('etc/aap_system_attributes_UCP.xml', xml(true)); put('tmp/waa-aawl/status', '');
    if (fps30) { put('tmp/waa-aawl/attributes.xml', xml(false).replace('60', '30')); put('tmp/waa-aawl/attributes_ucp.xml', xml(true).replace('60', '30')); }
    if (touch !== 'off') put('tmp/waa-aawl/touch', 'touch\n'); if (touch === 'driving') put('tmp/waa-aawl/touch-driving', 'driving\n');
    put('tmp/waa-aawl/wireless.conf', 'ssid=Car\npsk=password1\nbssid=02:00:00:00:00:01\nif=lo\nip=127.0.0.1\nchannel=6\n');
    for (const f of on || []) put(`tmp/open-connect/feature/${f}.on`, '1\n');
    fs.copyFileSync(shim, p('usr/lib/libaap_interface.so'));
    const cc = (out, src, ...x) => { put(`b/${path.basename(out)}.c`, src); execFileSync('arm-linux-gnueabi-gcc', ['-O1', '-w', '-marm', '-march=armv7-a', '-o', p(out), p(`b/${path.basename(out)}.c`), ...x]); };
    const shared = name => ['-shared', '-fPIC', `-Wl,-soname,${name}`];
    // Mazda's library: prints what reaches it.
    cc('tmp/waa-aawl/libaap_interface.real.so', `#include <stdio.h>
unsigned **cbs;
int aap_create_session(const char *x, void *w, unsigned **c, unsigned *h) { char b[4096]; FILE *f = fopen(x, "r"); int n = f ? fread(b, 1, 4095, f) : 0; b[n] = 0; cbs = c; *h = 0x77; printf("CREATE %s\\n%s", x, b); return 0; }
int aap_send_touch_input(unsigned *h, int *e) { printf("TOUCH a%d %d,%d\\n", e[32], e[2], e[12]); fflush(0); return 0; }
int aap_send_vehicle_data(void *h, void *v) { return 0; } int aap_stop_session(void *h) { return 0; } int aap_destroy_session(void *h) { return 0; }
int aap_update_info(void *h, void *i) { return 0; } int aap_start_session(void *h, void *i) { return 0; } int aap_send_stream_focus_state(void *h, unsigned t, unsigned s, unsigned u) { return 0; }
int fake_status(int st) { int info[64] = {0}; info[0] = st; return ((int (*)(void *, void *))cbs[1])(0, info); }`, ...shared('real.so'));
    // jciAAPA's library: the caller.
    cc('jci/aapa/part.so', `extern int aap_create_session(const char *, void *, void *, void *), aap_send_stream_focus_state(void *, unsigned, unsigned, unsigned char);
static unsigned handle; static int cb(void *c, void *i) { return 0; } static unsigned cbs[19] = {(unsigned)cb, (unsigned)cb, (unsigned)cb, (unsigned)cb, (unsigned)cb};
int jci_create(void) { return aap_create_session("/etc/aap_system_attributes${ucp ? '_UCP' : ''}.xml", 0, cbs, &handle); }
int jci_focus(unsigned s) { return aap_send_stream_focus_state(&handle, 0xa00, s, 0); }`, ...shared('blmjciaapa.so'), '-Wl,--no-as-needed', `-L${p('usr/lib')}`, '-l:libaap_interface.so', '-Wl,--unresolved-symbols=ignore-all');
    fs.symlinkSync('part.so', p('jci/aapa/blmjciaapa.so'));
    const extra = [];
    if (on) {
      if (process.env.WAA_OC_LIB) {
        const soft = f => { const b = fs.readFileSync(f); b.writeUInt32LE(0x5000200, 36); return b; }; // no floats cross the border
        put('tmp/open-connect/feature/aa.so', soft(process.env.WAA_OC_LIB));
        const und = execFileSync('readelf', ['--dyn-syms', '-W', process.env.WAA_OC_LIB], { encoding: 'utf8' }).split('\n').map(l => l.trim().split(/\s+/)).filter(f => f[6] === 'UND' && /^dbus_/.test(f[7] || '')).map(f => f[7]);
        cc('jci/lib/libocstub.so', und.map(s => `int ${s}(void) { return 0; }\n`).join(''), '-shared', '-fPIC');
        for (const l of ['libjcidbus.so', 'libdevmgr_interface.so', 'libdbus-1.so.3']) cc(`jci/lib/${l}`, '', ...shared(l));
        extra.push(`-L${p('jci/lib')}`, '-locstub');
      } else cc('tmp/open-connect/feature/aa.so', `#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <poll.h>
#include <pthread.h>
/* Its documented part: its own attribute file, its own touch reader. */
static void *slot; static int on(const char *f) { char p[99]; snprintf(p, 99, "/tmp/open-connect/feature/%s.on", f); return !access(p, 0); }
static void *reader(void *a) { extern int open(const char *, int, ...); struct { unsigned a, b; unsigned short t, c; int v; } e; int fd = open("/dev/input/filtered-touchscreen0", 0), o[34] = {1, 1}; struct pollfd q = {fd, 1};
  int (*send)(void *, void *) = dlsym(RTLD_NEXT, "aap_send_touch_input");
  while (poll(&q, 1, -1) > 0 && read(fd, &e, 16) == 16) { if (e.t == 3 && e.c == 0x39) { o[32] = e.v < 0 ? 2 : 1; } if (e.t == 0) send(slot, o); } return 0; }
int aap_create_session(const char *x, void *w, void *c, void *h) {
  int (*next)(const char *, void *, void *, void *) = dlsym(RTLD_NEXT, "aap_create_session"), rc; char l[256]; pthread_t t; FILE *i, *o; const char *out = "/tmp/open-connect/feature/aa.xml";
  if (!on("aa-touch") && !on("hud-nav")) return next(x, w, c, h);
  i = fopen(x, "r"); o = fopen(out, "w"); while (fgets(l, 256, i)) { if (on("hud-nav") && strstr(l, "<subscribe>")) strcpy(l, "<subscribe>TRUE</subscribe>\\n"); fputs(l, o); if (on("aa-touch") && strstr(l, "<input_devices>")) fputs("<touch_screen>theirs</touch_screen>\\n", o); }
  fclose(i); fclose(o); slot = h; rc = next(out, w, c, h); if (on("aa-touch")) pthread_create(&t, 0, reader, 0); return rc; }`, ...shared('aa.so'), '-Wl,--no-as-needed', `-L${p('jci/aapa')}`, '-l:blmjciaapa.so', `-L${p('usr/lib')}`, '-l:libaap_interface.so', '-ldl', '-lpthread', '-Wl,--unresolved-symbols=ignore-all');
    }
    // The service manager's part, a finger, and a touch panel that every reader sees.
    cc('host', `#define _GNU_SOURCE
#include <stdio.h>
#include <string.h>
#include <dlfcn.h>
#include <stdarg.h>
#include <unistd.h>
#include <fcntl.h>
static int w[8], n;
int my_open(const char *f, int fl, ...) __asm__("open"); int my_ioctl(int fd, unsigned long q, ...) __asm__("ioctl");
__attribute__((used)) int my_open(const char *f, int fl, ...) { static int (*r)(const char *, int, ...); va_list a; int m, q[2]; va_start(a, fl); m = va_arg(a, int); va_end(a); if (!r) r = dlsym(RTLD_NEXT, "open");
  if (!strstr(f, "filtered-touchscreen0")) return r(f, fl, m); pipe(q); fcntl(q[0], F_SETFL, O_NONBLOCK); w[n++] = q[1]; return q[0]; }
__attribute__((used)) int my_ioctl(int fd, unsigned long q, ...) { static int (*r)(int, unsigned long, ...); va_list a; void *d; va_start(a, q); d = va_arg(a, void *); va_end(a);
  if ((q >> 8 & 255) == 0x45) { if (d) memset(d, 0, q >> 16 & 0x3fff); return 0; } if (!r) r = dlsym(RTLD_NEXT, "ioctl"); return r(fd, q, d); }
static void e(int t, int c, int v) { struct { unsigned a, b; unsigned short t, c; int v; } x = {1, 0, t, c, v}; int i; for (i = 0; i < n; i++) write(w[i], &x, 16); }
int main(void) { void *h = dlopen("${on ? '/tmp/open-connect/feature/aa.so' : '/jci/aapa/blmjciaapa.so'}", RTLD_NOW), *b = dlopen("/jci/aapa/blmjciaapa.so", RTLD_NOW), *r = dlopen("/tmp/waa-aawl/libaap_interface.real.so", RTLD_NOW); int (*st)(int);
  if (!h || !b || !r) { printf("DLOPEN %s\\n", dlerror()); return 1; } st = dlsym(r, "fake_status");
  ((int (*)(void))dlsym(b, "jci_create"))(); st(0x301); st(0x302); sleep(2); ((int (*)(unsigned))dlsym(b, "jci_focus"))(0x907); sleep(2);
  e(3, 0x2f, 0); e(3, 0x39, 5); e(3, 0x35, 2000); e(3, 0x36, 2000); e(1, 0x14a, 1); e(0, 0, 0); usleep(150000); e(3, 0x39, -1); e(1, 0x14a, 0); e(0, 0, 0); usleep(500000); fflush(0); _exit(0); }`, '-Wl,-E', '-Wl,--no-as-needed', '-ldl', ...extra);
    fs.copyFileSync(qemu, p('qemu')); fs.chmodSync(p('qemu'), 0o755);
    return new Promise(done => { const libs = 'LD_LIBRARY_PATH=/lib:/usr/lib:/jci/lib:/jci/aapa', k = spawn('bwrap', ['--bind', root, '/', '--proc', '/proc', '--unshare-pid', '--die-with-parent', '/qemu', '-E', libs, '/host']); let out = ''; for (const s of [k.stdout, k.stderr]) s.on('data', d => { out += d; });
      k.on('close', () => { const log = fs.readFileSync(p('tmp/waa-aawl/status'), 'utf8'); fs.rmSync(root, { recursive: true, force: true }); done({ out, log, taps: (out.match(/^TOUCH a1/gm) || []).length, lifts: (out.match(/^TOUCH a2/gm) || []).length, all: `${out}\n${log}` }); }); });
  };
  const cases = {
    'alone: 30 fps, this mod\'s touch': [{ touch: 'driving' }, r => { assert.match(r.out, /UCP/); assert.match(r.out, /<fps>30/); assert.equal(r.taps, 1); assert.match(r.log, /^attr=fps30-ucp$/m); }],
    'its touch on (its default) and ours on: one tap is one tap, 30 fps, this car\'s own file': [{ on: ['aa-touch'], touch: 'driving' }, r => { assert.deepEqual([r.taps, r.lifts], [1, 1]); assert.match(r.out, /UCP/); assert.match(r.out, /<fps>30/); assert.equal(r.out.split('<touch_screen>').length, 2); assert.match(r.log, /^attr=fps30-oc\n[\s\S]*^touch=open-connect$/m); }],
    'its touch and HUD on, ours off: both reach the phone': [{ on: ['aa-touch', 'hud-nav'] }, r => { assert.equal(r.taps, 1); assert.match(r.out, /<subscribe>TRUE/); assert.match(r.out, /<touch_screen>/); assert.match(r.out, /<fps>30/); }],
    'only its HUD on: our touch works, its directions stay': [{ on: ['hud-nav'], touch: 'driving' }, r => { assert.equal(r.taps, 1); assert.match(r.out, /<subscribe>TRUE/); assert.match(r.out, /<fps>30/); assert.match(r.log, /^touch=on$/m); }],
    'video_fps = 60: its file goes through unchanged': [{ on: ['aa-touch'], touch: 'driving', fps30: false, ucp: false }, r => { assert.match(r.out, /CREATE \/tmp\/open-connect\/feature\/aa\.xml/); assert.match(r.out, /<fps>60/); assert.equal(r.taps, 1); }],
    'installed with all of this off: nothing changes': [{ on: [], touch: 'driving' }, r => { assert.equal(r.taps, 1); assert.match(r.log, /^attr=fps30-ucp$/m); }],
  };
  await Promise.all(Object.entries(cases).map(async ([name, [o, check]]) => { const r = await run(o); try { check(r); console.log(`ok - ${process.env.WAA_OC_LIB ? 'Open Connect\'s own library, ' : ''}${name}`); } catch (e) { bad++; console.log(`not ok - ${name}\n${e.message}\n${r.all}`); } }));
}
fs.rmSync(base, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
