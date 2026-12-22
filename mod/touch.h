/* WAA-AA-TOUCH (prototype, off by default, never run in a car).
 *
 * Stock 324A declares only key codes to the phone (/etc/aap_system_attributes
 * *.xml has no <touch_screen>) and nothing in jciAAPA ever creates its
 * WInputTouchScreen work item, so neither half of touch is wired up. This
 * file holds the pure logic: the XML edit, the multitouch decoder, and the
 * parked gate. shim.c does the I/O. No libc calls, so it also builds natively
 * for test-touch.mjs.
 *
 * The gate only ever removes touches. The stock lockout (lvds_service drops
 * panel packets above the speed threshold, before evdev) sits below us and is
 * not read, changed or worked around. The gate fails closed: every signal must
 * have been seen, and the speed must be fresh. */
#ifndef WAA_TOUCH_H
#define WAA_TOUCH_H

/* AAP_SensorType and gear values as jciAAPA sends them (blmjciaapa.so:
 * SendSpeed 0xc8c50, SendGearInfo 0xc6454, SendDriveLevel 0xc5934;
 * gears at 0xc687c: P 0xf0c, R 0xf0d, D 0xf0b, N 0xf00). With a manual
 * gearbox PARK means neutral with the parking brake on (0xc6938). */
#define TOUCH_SENSOR_SPEED 3
#define TOUCH_SENSOR_GEAR 8
#define TOUCH_SENSOR_DRIVING 13
#define TOUCH_GEAR_PARK 0xf0c
/* jciAAPA sends the speed every 100 ms (SendSpeedTh, usleep 0x186a0). */
#define TOUCH_SPEED_MAX_AGE_MS 1000u

struct touch_gate {
    volatile int gear, driving, speed;
    volatile unsigned speed_ms;
    volatile int have;              /* bit 0 gear, 1 driving, 2 speed */
};

static void touch_gate_note(struct touch_gate *g, unsigned type, int value, unsigned now_ms) {
    if (type == TOUCH_SENSOR_GEAR) { g->gear = value; __sync_fetch_and_or(&g->have, 1); }
    else if (type == TOUCH_SENSOR_DRIVING) { g->driving = value; __sync_fetch_and_or(&g->have, 2); }
    else if (type == TOUCH_SENSOR_SPEED) {
        g->speed = value;
        g->speed_ms = now_ms;
        __sync_fetch_and_or(&g->have, 4);
    }
}

/* 0 = parked, touch may pass; otherwise the first reason it may not:
 * 1 signals missing, 2 speed stale, 3 moving, 4 not in park, 5 the car's own
 * driving-status restriction is on. */
static int touch_gate_block(struct touch_gate *g, unsigned now_ms) {
    if (__sync_fetch_and_or(&g->have, 0) != 7) return 1;
    if (now_ms - g->speed_ms > TOUCH_SPEED_MAX_AGE_MS) return 2;
    if (g->speed != 0) return 3;
    if (g->gear != TOUCH_GEAR_PARK) return 4;
    if (g->driving != 0) return 5;
    return 0;
}

/* Linux input_event on 32-bit ARM: two 32-bit time words, then these. */
struct touch_ev { unsigned sec, usec; unsigned short type, code; int value; };

/* AAP_TouchEvent, 0x88 bytes, as HMIEventHandler::InputTouchScreen fills it
 * (0xba900-0xbaaac) and AAPInputSource::onTouchEvent reads it. */
struct touch_out {
    int device;                     /* 0x00: 1 = touch screen */
    int count;                      /* 0x04: 1..10 */
    int x[10], y[10], id[10];       /* 0x08, 0x30, 0x58 */
    int action;                     /* 0x80: 1 down, 2 up, 3 moved */
    int index;                      /* 0x84 */
};
typedef char touch_out_size[sizeof(struct touch_out) == 0x88 ? 1 : -1];

#define TOUCH_DOWN 1
#define TOUCH_UP 2
#define TOUCH_MOVE 3

#define TOUCH_SLOTS 10

/* One finger only, like the stock handler: the first contact is followed
 * until it lifts and later fingers are ignored. */
struct touch_state {
    int slot, track, tx, ty;        /* followed slot (-1 none) and raw position */
    int moved, lifted, fresh;       /* since the last SYN */
    int dropped;                    /* SYN_DROPPED: ignore until the next SYN */
    int down, x, y;                 /* what the phone was last told */
    int refused;                    /* contact began while blocked */
    int px[TOUCH_SLOTS], py[TOUCH_SLOTS]; /* last position seen in each slot */
};

static void touch_reset(struct touch_state *s) {
    char *p = (char *)s;
    unsigned i;
    for (i = 0; i < sizeof *s; i++) ((volatile char *)p)[i] = 0;
    s->track = -1;
    for (i = 0; i < TOUCH_SLOTS; i++) s->px[i] = s->py[i] = -1;
}

/* Stock scale: raw * 800 / 4099 and raw * 480 / 4099. */
static int touch_scale(int raw, int size) {
    int v;
    if (raw < 0) raw = 0;
    if (raw > 4095) raw = 4095;
    v = raw * size / 4099;
    return v;
}

static int touch_fill(struct touch_state *s, struct touch_out *o, int action) {
    unsigned i;
    for (i = 0; i < sizeof *o; i++) ((volatile char *)o)[i] = 0;
    o->device = 1;
    o->count = 1;
    o->x[0] = s->x;
    o->y[0] = s->y;
    o->action = action;
    s->down = action != TOUCH_UP;
    return 1;
}

/* Lift the finger as far as the phone is concerned and ignore the rest of
 * this contact. 1 when *o must be sent. */
static int touch_cancel(struct touch_state *s, struct touch_out *o) {
    s->refused = 1;
    return s->down ? touch_fill(s, o, TOUCH_UP) : 0;
}

/* Feed one event; 1 when *o must be sent. block is touch_gate_block(). */
static int touch_feed(struct touch_state *s, const struct touch_ev *e, int block, struct touch_out *o) {
    if (e->type == 3) {             /* EV_ABS, protocol B */
        int known = s->slot >= 0 && s->slot < TOUCH_SLOTS;
        if (s->dropped) return 0;
        /* The kernel sends a position only when it differs from the slot's
         * last one, even across contacts, so it has to be remembered. */
        if (known && e->code == 0x35) s->px[s->slot] = e->value;
        if (known && e->code == 0x36) s->py[s->slot] = e->value;
        if (e->code == 0x2f) s->slot = e->value;
        else if (e->code == 0x39) {
            if (e->value >= 0 && s->track < 0) {
                s->track = s->slot;
                s->fresh = 1;
                s->lifted = 0;
                s->refused = 0;
                s->tx = known ? s->px[s->slot] : -1;
                s->ty = known ? s->py[s->slot] : -1;
                s->moved = 1;
            } else if (e->value < 0 && s->track == s->slot) s->lifted = 1;
        } else if (s->track >= 0 && s->track == s->slot) {
            if (e->code == 0x35) { s->tx = e->value; s->moved = 1; }
            else if (e->code == 0x36) { s->ty = e->value; s->moved = 1; }
        }
        return 0;
    }
    if (e->type != 0) return 0;
    if (e->code == 3) {             /* SYN_DROPPED: state is unknown */
        int send = touch_cancel(s, o), slot = s->slot;
        touch_reset(s);
        s->slot = slot;
        s->dropped = 1;
        return send;
    }
    if (e->code != 0) return 0;
    if (s->dropped) { s->dropped = 0; return 0; }
    if (s->track < 0) return 0;
    if (s->lifted) {
        int send = s->down ? touch_fill(s, o, TOUCH_UP) : 0;
        s->track = -1;
        s->lifted = s->moved = s->fresh = 0;
        return send;
    }
    if (block) return touch_cancel(s, o);
    if (s->refused || !s->moved || s->tx < 0 || s->ty < 0) return 0;
    s->moved = 0;
    {
        int x = touch_scale(s->tx, 800), y = touch_scale(s->ty, 480);
        if (s->down && x == s->x && y == s->y) return 0;
        s->x = x;
        s->y = y;
    }
    if (s->fresh) { s->fresh = 0; return touch_fill(s, o, TOUCH_DOWN); }
    return s->down ? touch_fill(s, o, TOUCH_MOVE) : 0;
}

#define TOUCH_XML_TAG "<input_devices>"
#define TOUCH_XML_ADD "<touch_screen><use_internally>FALSE</use_internally><type>AAP_TOUCH_SCREEN_TYPE_CAPACITIVE</type><as_secondary_input>FALSE</as_secondary_input></touch_screen>"

/* Offset just past the only <input_devices>, or 0 when the file does not have
 * exactly one or already declares a touch screen. */
static unsigned touch_xml_at(const char *b, unsigned n) {
    static const char tag[] = TOUCH_XML_TAG, ts[] = "<touch_screen";
    unsigned i, j, at = 0;
    for (i = 0; i < n; i++) {
        for (j = 0; j < sizeof ts - 1 && i + j < n && b[i + j] == ts[j]; j++) ;
        if (j == sizeof ts - 1) return 0;
        for (j = 0; j < sizeof tag - 1 && i + j < n && b[i + j] == tag[j]; j++) ;
        if (j == sizeof tag - 1) {
            if (at) return 0;
            at = i + j;
        }
    }
    return at;
}
#endif
