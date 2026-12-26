// Execute production video/session functions with synthetic objects and stock
// handlers. These checks cover call arguments, guards and reconnect lifetime;
// they do not establish car HMI, radio or rendering behavior.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const source = fs.readFileSync(new URL('./shim.c', import.meta.url), 'utf8');
const fn = name => source.match(new RegExp(`^(?:static )?(?:void|int|unsigned) ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\}`, 'm'))?.[0];
const names = ['waa_video_gen_get', 'waa_video_active', 'waa_session_status', 'waa_pic_phone', 'waa_note_projection',
  'waa_grant_video_focus', 'waa_request_projection', 'waa_replay_projection_on', 'waa_complete_video_sink',
  'waa_regrant_video', 'waa_not_in_reverse', 'waa_front_again'];
const functions = names.map(fn);
const fronts = source.match(/^#define FRONT_[A-Z]+ [0-9]+$/gm); assert.equal(fronts.length, 2);
const skips = source.match(/^#define WAA_SKIP_[A-Z]+ [0-9]+$/gm);
assert.ok(functions.every(Boolean) && skips?.length === 6);
// RUN90: no diagnostic wait after the focus answer on the starter thread.
assert.doesNotMatch(fn('waa_grant_video_focus'), /sleep\(|for \(/);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-video-replay-'));
const test = `
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <fcntl.h>
#include <unistd.h>
#define sleep fake_sleep
#define REVERSE_PATH "${work}/reverse"
${fronts.join('\n')}
static unsigned waa_front_gen, waa_front_age, waa_front_lost, waa_front_state;
static volatile unsigned waa_pic_last, waa_pic_rearm, waa_pic_early;
static unsigned waa_pic_state;
static unsigned waa_frames(void) { return 77; }
typedef int (*status_fn)(void *, void *);
typedef void (*waa_rfc_fn)(void *, unsigned);
typedef void (*waa_proj_fn)(void *, unsigned);
typedef void *(*waa_member_fn)(void *);
#define JCI_VM_STATE 4
#define JCI_VM_PENDING 8
#define REGRANT_WAIT 3
#define REGRANT_TRIES 6
#define JCI_CM_VSINK_RECV 9
#define JCI_REQ_PROJ 0xb3cd4
#define JCI_RECV_FOCUS 0xb4568
#define JCI_RECV_PROJECTION 0xb4978
#define JCI_RECV_VIDEO_SINK 0x7c1dc
#define JCI_PROJ_ON 0
#define JCI_VP_PROJECTION 0
#define EVENT_LOG_LIMIT 12
${skips.join('\n')}
static int waa_mode, waa_last, tcp_logged, waa_start_pending, waa_sample_pending, waa_stop_pending;
static unsigned waa_video_gen, waa_projection_replay_done, waa_sink_setup_done;
static unsigned waa_proj_pending, waa_sink_setup_pending, waa_projection_replay_pending;
static unsigned waa_video_setup_gen, waa_focus_requested_gen, waa_focus_pending, waa_focus_done_gen;
static unsigned waa_video_asked_gen, waa_regrant_gen, waa_regrant_wait, waa_regrant_tries, waa_regrant_ask;
static void *waa_handle; static int regrants; static unsigned last_uns;
static int waa_sfs_forward(void *h, unsigned t, unsigned s, unsigned u) {
    assert(h == &waa_handle && t == 0xa00 && s == 0x907); regrants++; last_uns = u; return 0;
}
static int waa_projection_noted, waa_proj_logged, waa_wireless_sample_pending;
static unsigned waa_phone_projection;
static unsigned cm_buf[64], vm_buf[16];
static int calls, sink_calls, request_calls, focus_calls, available, cancel, samples, events;
static unsigned sleep_calls, sleep_secs;
static const char *last_status, *last_kind;
static unsigned last_type, last_value;
static int original(void *ctx, void *info) { (void)ctx; (void)info; return 7; }
static status_fn waa_orig_status = original;
static void status(const char *s) { last_status = s; }
static int waa_last_get(void) { return waa_last; }
static void waa_last_set(int st) { waa_last = st; }
static void transition(unsigned st);
void waa_note_projection(void *ctx, unsigned event);
static void sleep(unsigned s) {
    assert(s == 1 || s == 2); sleep_calls++; sleep_secs += s;
    if (cancel == 1) waa_last = 0x300;
    if (cancel == 2) waa_phone_projection = 0x402;
    if (cancel == 3) vm_buf[1] = 4;
    if (cancel == 4) ((unsigned char *)cm_buf)[9] = 1;
    // Drop and reconnect before the worker wakes. State alone is insufficient.
    if (cancel == 5 || (cancel == 6 && s == 2)) {
        cancel = 0; transition(0x300); transition(0x301); transition(0x302);
    }
    if (cancel == 7 && s == 2) { cancel = 0; waa_note_projection(0, 0x403); }
}
static int waa_jci_objs(const char *tag, void **cm, void **vm) {
    (void)tag; *cm = cm_buf; *vm = vm_buf; return available;
}
static unsigned waa_jci_base(void) { return 1; }
static void waa_note_vstate(void *vm) { assert(vm == vm_buf); samples++; }
static void waa_note_cmflag(void *cm) { assert(cm == cm_buf); }
static void waa_note_vsink(void *cm, int change, unsigned *dl, unsigned *cn) {
    assert(cm == cm_buf && change == 0); *dl = 0; *cn = 2;
}
static void stock_request(void *vm, unsigned event) {
    assert(vm == vm_buf && event == JCI_PROJ_ON); request_calls++; vm_buf[1] = 1;
}
static void stock_focus(void *vm, unsigned event) {
    assert(vm == vm_buf && event == JCI_VP_PROJECTION);
    assert(waa_video_setup_gen == waa_video_gen && waa_focus_requested_gen == waa_video_gen);
    focus_calls++; vm_buf[1] = 3;
}
static void stock(void *vm, unsigned event) {
    assert(vm == vm_buf && event == 0x401);
    assert(!strcmp(last_kind, "projection_replay_begin") && last_type == 0x401 && last_value == 3);
    calls++; vm_buf[1] = 4;
}
static void *stock_sink(void *cm) {
    assert(cm == cm_buf); sink_calls++; ((unsigned char *)cm_buf)[9] = 1; return 0;
}
typedef void (*waa_any_fn)(void);
static waa_any_fn waa_sym(unsigned base, unsigned offset) {
    assert(base == 1);
    if (offset == JCI_REQ_PROJ) return (waa_any_fn)stock_request;
    if (offset == JCI_RECV_FOCUS) return (waa_any_fn)stock_focus;
    if (offset == JCI_RECV_VIDEO_SINK) return (waa_any_fn)stock_sink;
    assert(offset == JCI_RECV_PROJECTION); return (waa_any_fn)stock;
}
static void waa_audio_event(const char *kind, unsigned type, unsigned value) {
    last_kind = kind; last_type = type; last_value = value; events++;
}
static void waa_diag_event(const char *kind, unsigned type, unsigned value) {
    (void)kind; (void)type; (void)value;
}
static void waa_note_transition(unsigned st, const void *info, char *line) {
    (void)st; (void)info; (void)line;
}
static void waa_log_session(unsigned st, char *line) { (void)st; (void)line; }
static void waa_off(char *out, unsigned v, unsigned base, unsigned max) {
    assert(v >= base && v <= base + max); snprintf(out, 4, "%u", v - base);
}
${functions.join('\n')}
static void transition(unsigned st) {
    unsigned info[2] = {st, 0}; assert(waa_session_status(0, info) == 7);
}
static void reset(void) {
    waa_mode = 1; waa_projection_replay_done = waa_sink_setup_done = 0; waa_last = 0x302;
    waa_video_gen = 1; waa_proj_pending = waa_sink_setup_pending = waa_projection_replay_pending = 0;
    waa_projection_noted = waa_proj_logged = waa_wireless_sample_pending = 0;
    waa_video_setup_gen = 1; waa_focus_requested_gen = waa_focus_pending = waa_focus_done_gen = 0;
    waa_video_asked_gen = waa_regrant_gen = waa_regrant_wait = waa_regrant_tries = waa_regrant_ask = 0;
    regrants = 0; last_uns = 9;
    sleep_calls = sleep_secs = 0;
    waa_phone_projection = 0x401; available = 1;
    calls = sink_calls = request_calls = focus_calls = cancel = samples = events = 0;
    memset(cm_buf, 0, sizeof cm_buf); memset(vm_buf, 0, sizeof vm_buf);
    ((unsigned char *)cm_buf)[9] = 1; vm_buf[1] = 3;
    last_status = last_kind = ""; last_type = last_value = 1000;
}
static void skipped(const char *kind, unsigned why, unsigned state) {
    assert(!calls && !sink_calls && events == 1);
    assert(!strcmp(last_kind, kind) && last_type == why && last_value == state);
}
static void regrant_reset(void) { reset(); waa_focus_done_gen = 1; waa_phone_projection = 0x404; }
static void passes(int n) { while (n--) waa_regrant_video(); }
static void rev(const char *v) {
    FILE *f; remove(REVERSE_PATH); if (!v) return;
    f = fopen(REVERSE_PATH, "w"); assert(f); fputs(v, f); fclose(f);
}
static void front_reset(void) {
    reset(); waa_focus_done_gen = waa_focus_requested_gen = 1; waa_projection_replay_done = 1; rev("1\\n");
    waa_front_gen = waa_front_age = waa_front_lost = waa_front_state = 0;
}
static void front(int n, unsigned vs) { while (n--) { vm_buf[1] = vs; waa_front_again(); } }
int main(void) {
    // 1.5.1: lost 6 s after the first picture and not back 3 s later: asked for once.
    front_reset(); front(3, 3); front(3, 4); front(3, 0); assert(!focus_calls);
    front(1, 0); assert(focus_calls == 1 && vm_buf[1] == 3 && !waa_projection_replay_done);
    assert(!strcmp(last_status, "front_again=called\\n"));
    front(5, 4); front(100, 0); assert(focus_calls == 1);
    // Mazda gives it back by itself (1.4.3): nothing. Lost again: the wait starts anew.
    front_reset(); front(4, 4); front(2, 0); front(3, 4); front(3, 0); assert(!focus_calls); front(1, 0); assert(focus_calls == 1);
    // The driver leaves after the window: never undone.
    front_reset(); front(15, 4); front(200, 0); assert(!focus_calls);
    // Never shown yet, or on its way out: not ours to repeat.
    front_reset(); front(200, 0); assert(!focus_calls);
    front_reset(); front(3, 4); front(100, 5); assert(!focus_calls);
    // In reverse, or no readable signal: the camera stays, also afterwards.
    front_reset(); rev("0\\n"); front(3, 4); front(4, 0); assert(!strcmp(last_status, "front_again=reverse\\n"));
    rev("1\\n"); front(100, 0); assert(!focus_calls);
    front_reset(); rev(0); front(3, 4); front(100, 0); assert(!focus_calls);
    // 1.6.1: not while the picture check has the screen taken back.
    front_reset(); front(3, 4); waa_pic_state = 2; front(100, 0); assert(!focus_calls); waa_pic_state = 0;
    // No session, no first answer yet, wired mode, objects missing.
    front_reset(); front(3, 4); waa_last = 0x300; front(100, 0); assert(!focus_calls);
    front_reset(); waa_focus_done_gen = 0; front(3, 4); front(100, 0); assert(!focus_calls);
    front_reset(); waa_mode = 2; front(3, 4); front(100, 0); assert(!focus_calls);
    front_reset(); available = 0; front(100, 0); assert(!focus_calls);
    // A new session gets its own chance.
    front_reset(); front(3, 4); front(9, 0); assert(focus_calls == 1);
    waa_video_gen = waa_video_setup_gen = waa_focus_requested_gen = waa_focus_done_gen = 2;
    front(3, 4); front(9, 0); assert(focus_calls == 2);
    // 1.1.1: no ON after the grant: retries as unsolicited, bounded.
    regrant_reset(); passes(3); assert(!regrants); passes(1); assert(regrants == 1 && last_uns == 1);
    passes(200); assert(regrants == 6);
    // A late request still gets one solicited answer, once.
    waa_video_asked_gen = 1; passes(1); assert(regrants == 7 && last_uns == 0);
    passes(50); assert(regrants == 7);
    // A request is answered on the next pass; one from an old session is not.
    regrant_reset(); waa_video_asked_gen = 1; passes(1); assert(regrants == 1 && last_uns == 0);
    regrant_reset(); waa_video_asked_gen = 9; passes(1); assert(!regrants);
    // ON stops it. So do other modes, no first grant and no session.
    regrant_reset(); waa_phone_projection = 0x401; waa_video_asked_gen = 1; passes(50); assert(!regrants);
    regrant_reset(); waa_mode = 2; passes(50); assert(!regrants);
    regrant_reset(); waa_focus_done_gen = 0; waa_video_asked_gen = 1; passes(50); assert(!regrants);
    regrant_reset(); waa_last = 0x300; passes(50); assert(!regrants);
    regrant_reset(); available = 0; passes(50); assert(!regrants);
    for (unsigned s = 0; s <= 6; s++) if (s != 3) { regrant_reset(); vm_buf[1] = s; passes(50); assert(!regrants); }
    // The user asked for the car's own screen meanwhile.
    regrant_reset(); vm_buf[2] = 6; passes(50); assert(!regrants);
    // A new session gets fresh tries once it has its own first grant.
    regrant_reset(); passes(200); waa_video_gen = 2; passes(50); assert(regrants == 6);
    waa_focus_done_gen = 2; passes(200); assert(regrants == 12);
    // 1.6.3: ON before the car's request is remembered; OFF, a later ON and the replay clear it.
    reset(); waa_focus_done_gen = 0; waa_note_projection(0, 0x404); assert(!waa_pic_early); waa_note_projection(0, 0x401); assert(waa_pic_early == 1);
    waa_note_projection(0, 0x402); assert(!waa_pic_early); waa_note_projection(0, 0x401); assert(waa_pic_early == 1);
    waa_focus_done_gen = 1; waa_note_projection(0, 0x401); assert(!waa_pic_early);
    reset(); waa_pic_early = 1; vm_buf[1] = 4; waa_replay_projection_on(1); assert(!calls && waa_pic_early == 1);
    reset(); waa_pic_early = 1; waa_replay_projection_on(1); assert(calls == 1 && !waa_pic_early);
    reset();
    reset(); waa_replay_projection_on(1); assert(calls == 1 && samples == 2 && events == 2);
    assert(!strcmp(last_status, "vprojection_replay=called\\n"));
    assert(!strcmp(last_kind, "projection_replay") && last_type == 0x401 && last_value == 4);
    vm_buf[1] = 3; waa_replay_projection_on(1); assert(calls == 1 && events == 2);
    for (int mode = 0; mode <= 2; mode += 2) {
        reset(); waa_mode = mode; waa_replay_projection_on(1); assert(!calls && !events);
    }
    for (unsigned state = 0; state <= 6; state++) if (state != 3) {
        reset(); vm_buf[1] = state; waa_replay_projection_on(1);
        skipped("projection_replay_skip", WAA_SKIP_VSTATE, state);
        assert(!strcmp(last_status, "vprojection_replay=skipped\\n"));
    }
    for (unsigned event = 0x402; event <= 0x404; event++) {
        reset(); waa_phone_projection = event; waa_replay_projection_on(1);
        skipped("projection_replay_skip", WAA_SKIP_PHONE, 3);
    }
    reset(); waa_phone_projection = 0; waa_replay_projection_on(1);
    skipped("projection_replay_skip", WAA_SKIP_PHONE, 3);
    reset(); waa_last = 0x300; waa_replay_projection_on(1);
    skipped("projection_replay_skip", WAA_SKIP_SESSION, 3);
    reset(); ((unsigned char *)cm_buf)[9] = 0; waa_replay_projection_on(1);
    skipped("projection_replay_skip", WAA_SKIP_SINK, 3);
    reset(); available = 0; waa_replay_projection_on(1);
    skipped("projection_replay_skip", WAA_SKIP_OBJS, 0);
    reset(); cancel = 1; waa_replay_projection_on(1); skipped("projection_replay_skip", WAA_SKIP_SESSION, 3);
    reset(); cancel = 2; waa_replay_projection_on(1); skipped("projection_replay_skip", WAA_SKIP_PHONE, 3);
    reset(); cancel = 3; waa_replay_projection_on(1); skipped("projection_replay_skip", WAA_SKIP_VSTATE, 4);

    reset(); ((unsigned char *)cm_buf)[9] = 0; waa_complete_video_sink(1);
    assert(sink_calls == 1 && !calls && events == 1 && samples == 2);
    assert(!strcmp(last_status, "vsink_setup=called\\n") && !strcmp(last_kind, "sink_setup"));
    ((unsigned char *)cm_buf)[9] = 0; waa_complete_video_sink(1); assert(sink_calls == 1);
    for (int mode = 0; mode <= 2; mode += 2) {
        reset(); ((unsigned char *)cm_buf)[9] = 0; waa_mode = mode;
        waa_complete_video_sink(1); assert(!sink_calls && !events);
    }
    reset(); waa_complete_video_sink(1); skipped("sink_setup_skip", WAA_SKIP_STOCK, 3);
    assert(!strcmp(last_status, "vsink_setup=stock\\n"));
    reset(); ((unsigned char *)cm_buf)[9] = 0; cancel = 4; waa_complete_video_sink(1);
    skipped("sink_setup_skip", WAA_SKIP_STOCK, 3);
    reset(); ((unsigned char *)cm_buf)[9] = 0; waa_last = 0x300; waa_complete_video_sink(1);
    skipped("sink_setup_skip", WAA_SKIP_SESSION, 3);
    assert(!strcmp(last_status, "vsink_setup=skipped\\n"));
    reset(); ((unsigned char *)cm_buf)[9] = 0; cancel = 1; waa_complete_video_sink(1);
    skipped("sink_setup_skip", WAA_SKIP_SESSION, 3);
    reset(); ((unsigned char *)cm_buf)[9] = 0; available = 0; waa_complete_video_sink(1);
    skipped("sink_setup_skip", WAA_SKIP_OBJS, 0);

    reset(); ((unsigned char *)cm_buf)[9] = 0;
    waa_complete_video_sink(1); waa_replay_projection_on(1);
    assert(sink_calls == 1 && calls == 1 && vm_buf[1] == 4);

    // RUN127: the first attempt drops while the focus worker sleeps.
    reset(); cancel = 1; waa_request_projection(1); assert(!request_calls && !focus_calls);
    reset(); cancel = 6; waa_request_projection(1); assert(request_calls == 1 && !focus_calls);
    assert(waa_last == 0x302 && waa_video_gen != 1 && waa_proj_pending == waa_video_gen);
    waa_note_projection(0, 0x403);
    waa_request_projection(waa_proj_pending); assert(request_calls == 2 && focus_calls == 1);
    reset(); cancel = 5; waa_request_projection(1); assert(!request_calls && !focus_calls);
    reset(); cancel = 5; waa_replay_projection_on(1); assert(!calls && last_type == WAA_SKIP_SESSION);
    reset(); ((unsigned char *)cm_buf)[9] = 0; cancel = 5;
    waa_complete_video_sink(1); assert(!sink_calls && last_type == WAA_SKIP_SESSION);

    // Three consecutive sessions must each get their own projection/fallbacks.
    reset(); waa_last = 0;
    for (int attempt = 1; attempt <= 3; attempt++) {
        transition(0x301); transition(0x302);
        unsigned gen = waa_video_gen;
        assert(waa_proj_pending == gen);
        waa_proj_pending = 0; transition(0x302);
        assert(waa_video_gen == gen && !waa_proj_pending); // duplicate callback
        waa_note_projection(0, 0x403);
        waa_request_projection(gen);
        assert(request_calls == attempt && focus_calls == attempt);
        ((unsigned char *)cm_buf)[9] = 0;
        waa_note_projection(0, 0x401);
        assert(waa_sink_setup_pending == gen && waa_projection_replay_pending == gen);
        waa_complete_video_sink(gen); waa_replay_projection_on(gen);
        assert(sink_calls == attempt && calls == attempt && vm_buf[1] == 4);
        waa_complete_video_sink(gen); waa_replay_projection_on(gen);
        assert(sink_calls == attempt && calls == attempt);
        transition(0x300);
        assert(!waa_video_active(gen));
    }
    // RUN129: SETUP arrives after the original focus timer. No fabricated
    // event or polling delay; the callback schedules one native focus answer.
    reset(); waa_video_setup_gen = 0;
    waa_request_projection(1);
    assert(request_calls == 1 && !focus_calls && !waa_focus_pending);
    assert(waa_focus_requested_gen == 1 && sleep_calls == 2 && sleep_secs == 3);
    waa_note_projection(0, 0x403); assert(waa_focus_pending == 1);
    waa_note_projection(0, 0x404); // CONFIG must not erase readiness.
    waa_grant_video_focus(waa_focus_pending);
    assert(focus_calls == 1 && sleep_calls == 2 && sleep_secs == 3);
    waa_note_projection(0, 0x403); waa_grant_video_focus(waa_focus_pending);
    assert(focus_calls == 1); // duplicate SETUP remains bounded

    // SETUP before the request, or during its original HMI grace period.
    reset(); waa_video_setup_gen = 0;
    waa_note_projection(0, 0x403); assert(!waa_focus_pending);
    waa_note_projection(0, 0x404); waa_note_projection(0, 0x401);
    waa_request_projection(1); assert(focus_calls == 1 && waa_video_setup_gen == 1);
    reset(); waa_video_setup_gen = 0; cancel = 7;
    waa_request_projection(1); assert(focus_calls == 1 && waa_focus_pending == 1);
    waa_grant_video_focus(waa_focus_pending); assert(focus_calls == 1);

    // Stale SETUP and queued focus cannot unlock the next attempt.
    reset(); waa_request_projection(1); assert(focus_calls == 1);
    waa_note_projection(0, 0x403); assert(waa_focus_pending == 1);
    transition(0x300); transition(0x301); transition(0x302);
    unsigned next = waa_video_gen;
    waa_grant_video_focus(1); assert(focus_calls == 1);
    waa_request_projection(next); assert(request_calls == 2 && focus_calls == 1);
    waa_note_projection(0, 0x403); assert(waa_focus_pending == next);
    waa_grant_video_focus(next); assert(focus_calls == 2);
    transition(0x300); waa_video_setup_gen = 0;
    waa_note_projection(0, 0x403); assert(!waa_video_setup_gen);

    // A bounded status log must never disable projection behavior.
    reset(); waa_proj_logged = EVENT_LOG_LIMIT + 5;
    waa_note_projection(0, 0x401);
    assert(waa_sink_setup_pending == 1 && waa_projection_replay_pending == 1 && waa_wireless_sample_pending);
    waa_video_setup_gen = 0; waa_focus_requested_gen = 1;
    waa_note_projection(0, 0x403); assert(waa_video_setup_gen == 1 && waa_focus_pending == 1);
    // An ON arriving after a drop must not schedule sink/replay work.
    reset(); transition(0x300); waa_note_projection(0, 0x401);
    assert(!waa_sink_setup_pending && !waa_projection_replay_pending);
    // Wired observe callbacks never schedule wireless projection work.
    reset(); waa_mode = 2; waa_last = 0; transition(0x302);
    assert(waa_sample_pending == 1 && !waa_proj_pending);
    return 0;
}
`;
fs.writeFileSync(path.join(work, 'test.c'), test);
execFileSync('cc', ['-std=c11', '-Wall', '-Wextra', '-Werror', '-o', path.join(work, 'test'), path.join(work, 'test.c')]);
execFileSync(path.join(work, 'test'));
console.log('Video lifecycle: fallback guards; three reconnects; stale work cancellation; SETUP readiness before/during/after focus delay; no SETUP no focus; CONFIG/ON latch; duplicate SETUP once; bounded logging; wired observe passed.');
console.log('ok - 1.5.1: a screen lost right after the first picture is asked for once; never in reverse, never later');
