// 1.6.1: the picture check of shim.c against a small model of the car: a player
// that can be locked, a phone that starts its video only when the answer to its
// focus request changes, and Mazda's interface, which locks the player when its
// Android Auto screen is left. One pass is about one second.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const source = fs.readFileSync(new URL('./shim.c', import.meta.url), 'utf8');
const fn = name => source.match(new RegExp(`^static (?:void|int|unsigned) ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\}`, 'm'))?.[0];
const functions = ['waa_frames', 'waa_not_in_reverse', 'waa_ask', 'waa_pic_note', 'waa_pic_phone', 'waa_picture_watch'].map(fn); assert.ok(functions.every(Boolean));
const defines = source.match(/^#define (?:PIC_(?:WAIT|BACK|TRIES|HIDDEN)|JCI_VP_FORCE_\w+) .*$/gm); assert.equal(defines.length, 6);
// Both are jciAAPA's own forced answers; checked against the car's library below.
const vars = source.match(/^static (?:volatile )?unsigned waa_pic_[^;]*;$/gm).join('\n');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-picture-'));
fs.writeFileSync(path.join(work, 't.c'), `
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <fcntl.h>
#include <unistd.h>
#define INTERRUPTS_PATH "${work}/interrupts"
#define REVERSE_PATH "${work}/reverse"
#define UNLOCK_PATH "${work}/unlock-now"
#define PIC_FAILED_PATH "${work}/picture-failed"
#define JCI_VM_STATE 4u
#define JCI_RECV_FOCUS 0xb4568u
${defines.join('\n')}
typedef void (*waa_rfc_fn)(void *, unsigned);
static int waa_mode, active; static unsigned gen, waa_focus_done_gen, vm[4];
static unsigned frames, locked, always_locked, lock_soon, unlocks, playing, native_calls, proj_calls, irq = 1, moving;
static char log_[4000];
static void status(const char *s) { strcat(log_, s); }
static void waa_audio_event(const char *k, unsigned t, unsigned v) { (void)k; (void)t; (void)v; }
static unsigned waa_video_gen_get(void) { return gen; }
static int waa_video_active(unsigned g) { return active && g == gen; }
static int waa_jci_objs(const char *t, void **c, void **v) { (void)t; *c = *v = vm; return 1; }
static unsigned waa_jci_base(void) { return 1; }
static void put(const char *p, const char *s) { FILE *f; remove(p); if (!s) return; f = fopen(p, "w"); assert(f); fputs(s, f); fclose(f); }
static void show(void) {
    char b[4000]; int i, n = 0;
    if (!irq) { put(INTERRUPTS_PATH, 0); return; }
    n += sprintf(b, "           CPU0       CPU1       \\n");
    for (i = 0; i < 12; i++) n += sprintf(b + n, " %d:   99999%d          7       GIC  other device VPU %d\\n", 30 + i, i, i);
    n += sprintf(b + n, " 44:  %u          %u       GIC  VPU_CODEC_IRQ\\nIPI0:  5  6 Timer\\n", frames - frames / 3, frames / 3);
    put(INTERRUPTS_PATH, b);
}
static void waa_pic_phone(unsigned event); static int opened;
static void phone_start(void) {
    if (playing) return;                 /* told nothing new */
    playing = 1;
    if (locked || always_locked) { vm[1] = 3; return; }  /* START is kept from everybody */
    frames++; vm[1] = 4; opened = waa_focus_done_gen == gen; waa_pic_phone(0x401);  /* the interface opens only for a start it has asked for */
}
static void recv_focus(void *v, unsigned a) {
    assert(v == vm);
    if (a == JCI_VP_FORCE_NATIVE) { native_calls++; if (playing) waa_pic_phone(0x402); opened = playing = 0; vm[1] = 0; lock_soon = 2; }
    else { assert(a == JCI_VP_FORCE_PROJECTION); proj_calls++; phone_start(); }
}
static void (*waa_sym(unsigned b, unsigned o))(void) { assert(b == 1 && o == JCI_RECV_FOCUS); return (void (*)(void))recv_focus; }
${vars}
${functions.join('\n')}
static void pass(int n) {
    while (n--) {
        if (lock_soon && !--lock_soon) locked = 1;
        if (!access(UNLOCK_PATH, F_OK)) { remove(UNLOCK_PATH); unlocks = 10; }
        if (unlocks) { unlocks--; locked = 0; }
        if (moving && playing && vm[1] == 4) frames += 20;
        show(); waa_picture_watch();
    }
}
static void car(unsigned lock) {
    log_[0] = 0; remove(UNLOCK_PATH); remove(PIC_FAILED_PATH); put(REVERSE_PATH, "1\\n");
    waa_mode = 1; active = 0; gen++; vm[1] = 0; locked = lock; always_locked = lock_soon = unlocks = playing = native_calls = proj_calls = moving = 0; irq = 1; frames = 18780;
    waa_focus_done_gen = 0; waa_pic_logged = waa_pic_rearm = 0; pass(3); active = 1;
}
static void asked(void) { waa_focus_done_gen = gen; if (vm[1] != 4) vm[1] = 3; }
static void shown(void) { asked(); if (playing) { opened = 1; waa_pic_early = 0; } }  /* first start: the ON is replayed */
#define NOTHING assert(!native_calls && !proj_calls && access(UNLOCK_PATH, F_OK) && access(PIC_FAILED_PATH, F_OK))
int main(void) {
    int i;
    show(); frames = 20061; show(); assert(waa_frames() == 20061);
    put(INTERRUPTS_PATH, " 38: 5 0 GIC imx\\n"); assert(waa_frames() == 0); put(INTERRUPTS_PATH, 0); assert(waa_frames() == 0);
    // A good start, also when the first picture came before the focus answer and nothing moves after it.
    car(0); moving = 1; phone_start(); pass(3); shown(); pass(100); NOTHING; assert(!strcmp(log_, "picture=ok\\n"));
    car(0); phone_start(); pass(3); shown(); pass(100); NOTHING; assert(!strcmp(log_, "picture=ok\\n"));
    // 2026-12-23: the player was locked when the phone started. Healed by one restart.
    car(1); phone_start(); shown(); pass(5); NOTHING; pass(1); assert(native_calls == 1 && !proj_calls && !access(UNLOCK_PATH, F_OK));
    pass(2); assert(!proj_calls); pass(1); assert(proj_calls == 1); pass(200);
    assert(native_calls == 1 && proj_calls == 1 && vm[1] == 4 && !strcmp(log_, "picture=missing\\npicture=again\\n") && access(PIC_FAILED_PATH, F_OK));
    // 2026-12-25, car log 6:09: the phone started before the interface asked, which then never opened: one restart, even with moving frames.
    for (i = 0; i < 2; i++) {
        car(0); moving = i; phone_start(); pass(3); asked(); pass(3); NOTHING; assert(!opened); pass(1); assert(native_calls == 1 && !proj_calls && !strcmp(log_, "picture=hidden\\n"));
        pass(3); assert(proj_calls == 1); pass(200); assert(opened && native_calls == 1 && proj_calls == 1 && !strcmp(log_, "picture=hidden\\npicture=ok\\n") && access(PIC_FAILED_PATH, F_OK));
    }
    // 4:16 in the same log: the interface goes native and back by itself. Nothing to do.
    car(0); phone_start(); pass(2); asked(); pass(2); playing = 0; vm[1] = 0; waa_pic_phone(0x402); waa_pic_rearm = 1; pass(1); vm[1] = 3; phone_start(); pass(100); NOTHING; assert(opened && !strcmp(log_, "picture=ok\\n"));
    // Reverse first: not while the camera is on.
    car(0); phone_start(); asked(); put(REVERSE_PATH, "0\\n"); pass(30); NOTHING; put(REVERSE_PATH, "1\\n"); pass(4); assert(native_calls == 1);
    // A player that stays locked: three tries, one request for a new connection, then quiet.
    car(1); always_locked = 1; phone_start(); shown(); pass(300);
    assert(native_calls == 3 && proj_calls == 3 && !access(PIC_FAILED_PATH, F_OK) && !strcmp(log_, "picture=missing\\npicture=missing\\npicture=missing\\npicture=failed\\n"));
    // ... and the next session starts fresh.
    active = 0; pass(3); remove(PIC_FAILED_PATH); active = 1; gen++; always_locked = 0; locked = 1; playing = 0; phone_start(); shown(); pass(60); assert(native_calls == 4 && vm[1] == 4);
    // The driver leaves Android Auto and comes back; one frame is enough. Never brought back by us.
    car(0); phone_start(); shown(); pass(20); vm[1] = 0; playing = 0; waa_pic_last = waa_frames(); waa_pic_rearm = 1; pass(100); NOTHING; phone_start(); pass(50); NOTHING;
    // Leaves and returns within one pass, and this time the picture is missing.
    car(0); phone_start(); shown(); pass(20); NOTHING; waa_pic_last = waa_frames(); waa_pic_rearm = 1; playing = 0; locked = 1; phone_start(); pass(30); assert(native_calls == 1 && vm[1] == 4);
    // Mazda's interface returns by itself after our "back": no second answer, no second try.
    car(1); phone_start(); shown(); pass(6); assert(native_calls == 1); locked = 0; lock_soon = 0; phone_start(); pass(100); assert(native_calls == 1 && !proj_calls && !strcmp(log_, "picture=missing\\npicture=again\\n"));
    // Leaves while we wait.
    car(1); phone_start(); shown(); pass(4); vm[1] = 0; pass(100); NOTHING;
    // Reverse: nothing, and the wait starts anew afterwards. The same when the signal cannot be read.
    car(1); put(REVERSE_PATH, "0\\n"); phone_start(); shown(); pass(100); NOTHING; put(REVERSE_PATH, "1\\n"); pass(5); NOTHING; pass(1); assert(native_calls == 1);
    // Reverse in the middle of a try: Android Auto does not come over the camera.
    put(REVERSE_PATH, "0\\n"); pass(50); assert(!proj_calls); put(REVERSE_PATH, "1\\n"); pass(20); assert(proj_calls == 1 && vm[1] == 4);
    car(1); put(REVERSE_PATH, 0); phone_start(); shown(); pass(100); NOTHING;
    // No count, wired, no session, no focus answer yet: nothing.
    car(1); irq = 0; phone_start(); shown(); pass(100); NOTHING;
    car(1); waa_mode = 2; phone_start(); shown(); pass(100); NOTHING;
    car(1); phone_start(); shown(); active = 0; pass(100); NOTHING;
    car(1); phone_start(); vm[1] = 3; pass(100); NOTHING;
    // The session ends in the middle of a try: no answer into nowhere.
    car(1); phone_start(); shown(); pass(6); assert(native_calls == 1); active = 0; pass(50); assert(!proj_calls);
    for (i = 0; i < 3; i++) (void)i;
    puts("ok"); return 0;
}
`);
execFileSync('cc', ['-O1', '-Wall', '-Wextra', '-Werror', '-fsanitize=address,undefined', '-o', path.join(work, 't'), path.join(work, 't.c')], { stdio: 'inherit' });
assert.equal(execFileSync(path.join(work, 't'), { encoding: 'utf8' }), 'ok\n');
fs.rmSync(work, { recursive: true });
console.log('ok 1 - a missing picture is noticed and brought back; a good, still, left or reversing screen is left alone');
// The two forced answers in the car's own jciAAPA: 3 sends 0x907 and waits for ON, 4 sends 0x908 and waits for OFF.
if (process.argv[2]) {
  const d = fs.readFileSync(path.join(process.argv[2], 'jci/aapa/blmjciaapa.so')), w = a => d.readUInt32LE(a);
  assert.deepEqual([w(0xb46f8) & 0xffffff, w(0xb46fc) & 0xffffff].map((o, i) => 0xb46f8 + i * 4 + 8 + o * 4), [0xb4808, 0xb484c]);
  assert.deepEqual([w(0xb495c), w(0xb4960)], [0x907, 0x908]); assert.equal(w(0xb4834), 0xe3a02003); assert.equal(w(0xb4878), 0xe3a02006);
  console.log('ok 2 - the two forced focus answers exist in this firmware');
}
