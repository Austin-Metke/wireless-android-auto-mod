/*
 * ARM test host for the step-5c shim, run under qemu on the CMU's own
 * ld-linux/glibc. It links libaap_interface.so (the shim) like jciAAPA does.
 *   fake         every export resolves to the shim and forwards six arguments
 *                (two on the stack) to the fake stock library; create
 *                forwards four with wifiInfo forced to NULL
 *   missing      with no stock library, calls return -1 instead of crashing
 *   real         the stock library loads; one pure stock function answers
 *   load         constructor only (status line check)
 *   passthrough  with no wireless.conf, create passes wifi NULL and the
 *                caller's callback table through unchanged (no swap, no
 *                threads)
 *   wireless     with wireless.conf (if=lo, ip=127.0.0.1), create swaps slot
 *                +0x04, the watcher sends type-1 update_info, 0x300/0x302
 *                forward, 0x303 is swallowed and the worker sends a type-2
 *                start; every struct field is checked against the findings.
 *                Slots +0x08/+0x0c/+0x10 become asm tripwires that log one
 *                fixed token each and forward args/returns untouched.
 *                No cert call precedes the first start, so the shim must
 *                supply the verification time itself (cert_time=self, aimed
 *                at the handle slot with a sane time); later host calls are
 *                noted as after-start. A second create gets a second update,
 *                and repeated states (plus repeat tcp_conn) are logged once.
 *                Each DISCONNECTED after a known state logs its +4 reason
 *                as drop=<from>:<code> (-99..999, else "other").
 *   fps          (1.0.59) with wireless.conf and the stick's attribute
 *                copies, create forwards the copy matching the requested
 *                XML (plain or _UCP) instead of jciAAPA's /etc path, and the
 *                set_attributes tripwire notes before-create/before-start
 *   fps-missing  copies absent: the caller's path is forwarded unchanged
 *   stopretry    (1.0.60) a CONNECTING drop is stopped on the starter
 *                thread, a 279 start is stopped and retried once, and a
 *                CONNECTED drop is left to jciAAPA
 */
#include <stddef.h>
#include "names.h"

typedef struct { const char *dli_fname; void *dli_fbase; const char *dli_sname; void *dli_saddr; } Dl_info;
void *dlopen(const char *, int);
void *dlsym(void *, const char *);
int dladdr(const void *, Dl_info *);
int open(const char *, int, ...);
int read(int, void *, unsigned);
int close(int);
unsigned sleep(unsigned);
long time(long *);
int printf(const char *, ...);
int strcmp(const char *, const char *);
size_t strlen(const char *);

#define RTLD_NOW 2
#define RTLD_GLOBAL 0x100

__asm__(
    "\t.text\n\t.globl _start\n\t.type _start, %function\n_start:\n"
    "\tmov fp, #0\n\tmov lr, #0\n\tldr r1, [sp], #4\n\tmov r2, sp\n"
    "\tstr r2, [sp, #-4]!\n\tstr r0, [sp, #-4]!\n\tmov ip, #0\n\tstr ip, [sp, #-4]!\n"
    "\tmov r3, #0\n\tldr r0, =main\n\tbl __libc_start_main\n\tbkpt\n\t.ltorg\n");

typedef int (*six_fn)(int, int, int, int, int, int);
typedef int (*four_fn)(int, int, int, int);
typedef int (*createp_fn)(void *, void *, void *, void *);
typedef int (*two_fn)(void *, void *);
typedef int (*three_fn)(void *, void *, void *);

static int from_shim(void *fn) {
    Dl_info info;
    const char *suffix = "/shim/libaap_interface.so";
    size_t n, m = strlen(suffix);
    if (!fn || !dladdr(fn, &info) || !info.dli_fname) return 0;
    n = strlen(info.dli_fname);
    return n >= m && !strcmp(info.dli_fname + n - m, suffix);
}

/* Caller-side callback table stand-in for the passthrough/wireless modes. */
static unsigned test_cbs[19];
static unsigned orig_calls;
static unsigned orig_last_state;
static unsigned stream_calls;
static unsigned proj_calls;
static unsigned audio_calls;
static unsigned stream_last_a;
static unsigned stream_last_b;
static unsigned err_calls;
static unsigned err_last_ctx;
static unsigned err_last_code;
static const char *err_last_msg;

static int test_orig_error(void *ctx, int code, const char *msg) {
    err_calls++;
    err_last_ctx = (unsigned)ctx;
    err_last_code = (unsigned)code;
    err_last_msg = msg;
    return 19;
}

static int test_orig_status(void *ctx, void *info) {
    (void)ctx;
    orig_calls++;
    orig_last_state = info ? *(unsigned *)info : 0xdead;
    return 7;
}

static int test_orig_stream(void *ctx, void *info) {
    stream_calls++;
    stream_last_a = (unsigned)ctx;
    stream_last_b = (unsigned)info;
    return 11;
}

static int test_orig_projection(void *ctx, void *info) {
    (void)ctx;
    (void)info;
    proj_calls++;
    return 13;
}

static int test_orig_audio(void *ctx, void *info) {
    (void)ctx;
    (void)info;
    audio_calls++;
    return 17;
}

static unsigned long fake_lib(const char *name) {
    static void *handle;
    void *sym;
    if (!handle) {
        handle = dlopen("/tmp/waa-aawl/libaap_interface.real.so", RTLD_NOW | RTLD_GLOBAL);
        if (!handle) {
            printf("fake-dlopen-failed\n");
            return 0;
        }
    }
    sym = dlsym(handle, name);
    if (!sym) printf("fake-missing %s\n", name);
    return (unsigned long)sym;
}

static int wait_nonzero(unsigned *cell, unsigned secs) {
    unsigned i;
    for (i = 0; i < secs; i++) {
        if (*cell) return 1;
        sleep(1);
    }
    return *cell != 0;
}

static int wait_value(unsigned *cell, unsigned want, unsigned secs) {
    unsigned i;
    for (i = 0; i < secs; i++) {
        if (*cell == want) return 1;
        sleep(1);
    }
    return *cell == want;
}

static int wait_status(const char *line) {
    char buf[2048];
    char *p, *q;
    unsigned want = strlen(line), i, t;
    for (t = 0; t < 12; t++) {
        int fd = open("/tmp/waa-aawl/status", 0, 0);
        int n;
        if (fd >= 0) {
            n = read(fd, buf, sizeof buf - 1);
            close(fd);
            if (n > 0) {
                buf[n] = 0;
                for (p = buf; *p; p = q) {
                    q = p;
                    while (*q && *q != '\n') q++;
                    if ((unsigned)(q - p) == want) {
                        for (i = 0; i < want; i++)
                            if (p[i] != line[i]) break;
                        if (i == want) return 1;
                    }
                    if (*q) q++;
                }
            }
        }
        sleep(1);
    }
    return 0;
}

static unsigned get32(char *p, unsigned off) {
    return (unsigned)(unsigned char)p[off] |
           ((unsigned)(unsigned char)p[off + 1] << 8) |
           ((unsigned)(unsigned char)p[off + 2] << 16) |
           ((unsigned)(unsigned char)p[off + 3] << 24);
}

static int check_text(char *p, unsigned off, const char *want, unsigned max) {
    unsigned i;
    for (i = 0; want[i]; i++) {
        if (i >= max || p[off + i] != want[i]) return 0;
    }
    return p[off + i] == 0;
}

int main(int argc, char **argv) {
    unsigned i, failures = 0;
    if (argc < 2) return 2;
    if (!strcmp(argv[1], "load")) return 0;
    if (!strcmp(argv[1], "fake")) {
        for (i = 0; i < WAA_TEST_COUNT; i++) {
            void *fn = dlsym(0, waa_test_names[i]);
            unsigned key = (i + 1) * 2654435761u, got, want;
            if (!from_shim(fn)) { printf("not-shim %s\n", waa_test_names[i]); failures++; continue; }
            if (!strcmp(waa_test_names[i], "aap_create_session")) {
                /* The shim forces wifiInfo to NULL: the fake sees b=0. */
                got = (unsigned)((four_fn)fn)(0x11, 0x2222, 0x333333, 0x4444);
                want = key ^ 0x11 ^ (0u << 1) ^ (0x333333u << 2) ^ (0x4444u << 3);
            } else if (!strcmp(waa_test_names[i], "aap_start_session")) {
                /* A C wrapper with exactly two register arguments; the
                 * fake's non-zero return keeps it from reading the struct. */
                got = (unsigned)((four_fn)fn)(i, 0x2222, 0x333333, 0x4444);
                want = key ^ i ^ (0x2222u << 1);
            } else if (!strcmp(waa_test_names[i], "aap_send_stream_focus_state")) {
                /* A C wrapper with exactly four register arguments. */
                got = (unsigned)((four_fn)fn)(i, 0x2222, 0x333333, 0x4444);
                want = key ^ i ^ (0x2222u << 1) ^ (0x333333u << 2) ^ (0x4444u << 3);
            } else {
                got = (unsigned)((six_fn)fn)(i, 0x2222, 0x333333, 0x4444, 0x55555, 0x666);
                want = key ^ i ^ (0x2222u << 1) ^ (0x333333u << 2) ^ (0x4444u << 3) ^
                    (0x55555u << 4) ^ (0x666u << 5);
            }
            if (got != want) { printf("bad-forward %s\n", waa_test_names[i]); failures++; }
        }
        printf("fake checked=%u failures=%u\n", WAA_TEST_COUNT, failures);
        return failures != 0;
    }
    if (!strcmp(argv[1], "missing")) {
        four_fn create = (four_fn)dlsym(0, "aap_create_session");
        six_fn start = (six_fn)dlsym(0, "aap_start_session");
        if (!from_shim(create) || !from_shim(start)) return 1;
        if (create(0, 0, 0, 0) != -1 || start(1, 2, 3, 4, 5, 6) != -1) return 1;
        printf("missing returns=-1\n");
        return 0;
    }
    if (!strcmp(argv[1], "real")) {
        typedef unsigned (*length_fn)(const char *);
        length_fn length = (length_fn)dlsym(0, "ales_osal_string_get_length");
        if (!from_shim(length)) return 1;
        printf("real length=%u\n", length("wireless"));
        return 0;
    }
    if (!strcmp(argv[1], "fps") || !strcmp(argv[1], "fps-missing")) {
        createp_fn create = (createp_fn)dlsym(0, "aap_create_session");
        six_fn setattr = (six_fn)dlsym(0, "aap_set_attributes");
        unsigned *rec_attr;
        unsigned handle = 0;
        int copies = !strcmp(argv[1], "fps");
        const char *ucp = "/etc/aap_system_attributes_UCP.xml";
        const char *plain = "/etc/aap_system_attributes.xml";
        if (!from_shim(create) || !from_shim(setattr)) { printf("fps not-shim\n"); return 1; }
        /* Only the status slot is set: the threads this create starts
         * never call a NULL slot. */
        for (i = 0; i < 19; i++) test_cbs[i] = 0;
        test_cbs[1] = (unsigned)test_orig_status;
        rec_attr = (unsigned *)fake_lib("waa_t_create_attr");
        if (!rec_attr) return 1;
        setattr(1, 2, 3, 4, 5, 6);
        if (!wait_status("setattr=before-create")) { printf("fps setattr-pre\n"); return 1; }
        if (create((void *)ucp, (void *)0x2222, (void *)test_cbs, (void *)&handle) != 0) return 1;
        if (strcmp((const char *)*rec_attr, copies ? "/tmp/waa-aawl/attributes_ucp.xml" : ucp)) {
            printf("fps ucp=%s\n", (const char *)*rec_attr);
            return 1;
        }
        setattr(1, 2, 3, 4, 5, 6);
        if (!wait_status("setattr=before-start")) { printf("fps setattr-start\n"); return 1; }
        if (create((void *)plain, (void *)0x2222, (void *)test_cbs, (void *)&handle) != 0) return 1;
        if (strcmp((const char *)*rec_attr, copies ? "/tmp/waa-aawl/attributes.xml" : plain)) {
            printf("fps plain=%s\n", (const char *)*rec_attr);
            return 1;
        }
        printf("fps ok\n");
        return 0;
    }
    if (!strcmp(argv[1], "passthrough")) {
        createp_fn create = (createp_fn)dlsym(0, "aap_create_session");
        unsigned *rec_wifi, *rec_cbs, *rec_updates;
        unsigned handle = 0;
        int rc;
        if (!from_shim(create)) { printf("not-shim create\n"); return 1; }
        for (i = 0; i < 19; i++) test_cbs[i] = 0x7000 + i;
        test_cbs[1] = (unsigned)test_orig_status;
        rec_wifi = (unsigned *)fake_lib("waa_t_create_wifi");
        rec_cbs = (unsigned *)fake_lib("waa_t_create_cbs");
        rec_updates = (unsigned *)fake_lib("waa_t_update_calls");
        if (!rec_wifi || !rec_cbs || !rec_updates) return 1;
        rc = create((void *)0x11, (void *)0x2222, (void *)test_cbs, (void *)&handle);
        if (rc != 0) { printf("passthrough rc=%d\n", rc); return 1; }
        if (*rec_wifi != 0) { printf("passthrough wifi-not-null\n"); return 1; }
        if (*rec_cbs != (unsigned)test_cbs) { printf("passthrough swapped\n"); return 1; }
        sleep(2);
        if (*rec_updates != 0) { printf("passthrough updated\n"); return 1; }
        printf("passthrough wifi=0 swapped=0 updates=0\n");
        return 0;
    }
    if (!strcmp(argv[1], "waiting")) {
        /* 1.6.0: our callbacks are in, but until the network details arrive
         * every one of them only passes on, whatever the state is. */
        createp_fn create = (createp_fn)dlsym(0, "aap_create_session");
        unsigned *rec_wifi, *rec_cbs, *rec_updates, *rec_starts, *cbs;
        unsigned handle = 0, k, info[8] = {0};
        static const unsigned states[] = {0x300, 0x301, 0x303, 0x302, 0x303, 0x300};
        if (!from_shim(create)) { printf("not-shim create\n"); return 1; }
        for (i = 0; i < 19; i++) test_cbs[i] = 0x7000 + i;
        test_cbs[0] = (unsigned)test_orig_error;
        test_cbs[1] = (unsigned)test_orig_status;
        test_cbs[2] = (unsigned)test_orig_stream;
        test_cbs[3] = (unsigned)test_orig_projection;
        test_cbs[4] = (unsigned)test_orig_audio;
        rec_wifi = (unsigned *)fake_lib("waa_t_create_wifi");
        rec_cbs = (unsigned *)fake_lib("waa_t_create_cbs");
        rec_updates = (unsigned *)fake_lib("waa_t_update_calls");
        rec_starts = (unsigned *)fake_lib("waa_t_start_calls");
        if (!rec_wifi || !rec_cbs || !rec_updates || !rec_starts) return 1;
        if (create((void *)0x11, (void *)0x2222, (void *)test_cbs, (void *)&handle)) { printf("waiting create\n"); return 1; }
        if (*rec_wifi != 0) { printf("waiting wifi-not-null\n"); return 1; }
        cbs = (unsigned *)*rec_cbs;
        if (cbs == (unsigned *)test_cbs) { printf("waiting not-swapped\n"); return 1; }
        for (k = 0; k < 5; k++) if (!from_shim((void *)cbs[k])) { printf("waiting slot%u\n", k); return 1; }
        for (k = 0; k < sizeof(states) / sizeof(states[0]); k++) {
            info[0] = states[k];
            if (((two_fn)cbs[1])((void *)0x1111, (void *)info) != 7 || orig_calls != k + 1 || orig_last_state != states[k]) {
                printf("waiting state %x not passed on\n", states[k]);
                return 1;
            }
        }
        if (((three_fn)cbs[0])((void *)0x1111, (void *)5, (void *)0) != 19 || err_calls != 1) { printf("waiting error\n"); return 1; }
        if (((two_fn)cbs[2])((void *)0x1111, (void *)info) != 11 || stream_calls != 1) { printf("waiting stream\n"); return 1; }
        if (((two_fn)cbs[3])((void *)0x1111, (void *)info) != 13 || proj_calls != 1) { printf("waiting projection\n"); return 1; }
        if (((two_fn)cbs[4])((void *)0x1111, (void *)info) != 17 || audio_calls != 1) { printf("waiting audio\n"); return 1; }
        sleep(3);
        if (*rec_updates != 0 || *rec_starts != 0) { printf("waiting asked aap_service\n"); return 1; }
        printf("waiting ok\n");
        return 0;
    }
    if (!strcmp(argv[1], "wireless")) {
        createp_fn create = (createp_fn)dlsym(0, "aap_create_session");
        unsigned *rec_wifi, *rec_cbs;
        unsigned *up_calls, *st_calls;
        unsigned *up_hptr, *up_hderef, *st_hptr, *st_hderef;
        unsigned *up_type, *up_port, *up_sec, *up_nchan, *up_ch0, *up_rcvbuf;
        unsigned *st_type;
        unsigned *st_b10, *st_b11;
        six_fn cert;
        char *up_ip, *up_ssid, *up_bssid, *st_name, *st_serial, *st_tmpl;
        unsigned *up_rc_ptr, *st_rc_ptr;
        unsigned *ct_calls, *ct_hptr, *ct_hderef, *ct_time;
        unsigned *sf_calls, *sf_args, *sf_rc;
        four_fn sfs;
        unsigned swapped, slot0, slot1, slot2, slot3, slot4, k;
        unsigned info[2];
        unsigned handle = 0;
        int rc;
        if (!from_shim(create)) { printf("not-shim create\n"); return 1; }
        for (i = 0; i < 19; i++) test_cbs[i] = 0x7000 + i;
        test_cbs[0] = (unsigned)test_orig_error;
        test_cbs[1] = (unsigned)test_orig_status;
        test_cbs[2] = (unsigned)test_orig_stream;
        test_cbs[3] = (unsigned)test_orig_projection;
        test_cbs[4] = (unsigned)test_orig_audio;
        rec_wifi = (unsigned *)fake_lib("waa_t_create_wifi");
        rec_cbs = (unsigned *)fake_lib("waa_t_create_cbs");
        up_calls = (unsigned *)fake_lib("waa_t_update_calls");
        st_calls = (unsigned *)fake_lib("waa_t_start_calls");
        up_hptr = (unsigned *)fake_lib("waa_t_update_hptr");
        up_hderef = (unsigned *)fake_lib("waa_t_update_hderef");
        st_hptr = (unsigned *)fake_lib("waa_t_start_hptr");
        st_hderef = (unsigned *)fake_lib("waa_t_start_hderef");
        up_type = (unsigned *)fake_lib("waa_t_update_type");
        up_port = (unsigned *)fake_lib("waa_t_update_port");
        up_sec = (unsigned *)fake_lib("waa_t_update_sec");
        up_nchan = (unsigned *)fake_lib("waa_t_update_nchan");
        up_ch0 = (unsigned *)fake_lib("waa_t_update_ch0");
        up_rcvbuf = (unsigned *)fake_lib("waa_t_update_rcvbuf");
        st_type = (unsigned *)fake_lib("waa_t_start_type");
        st_b10 = (unsigned *)fake_lib("waa_t_start_b10");
        st_b11 = (unsigned *)fake_lib("waa_t_start_b11");
        up_ip = (char *)fake_lib("waa_t_update_ip");
        up_ssid = (char *)fake_lib("waa_t_update_ssid");
        up_bssid = (char *)fake_lib("waa_t_update_bssid");
        st_name = (char *)fake_lib("waa_t_start_name");
        st_serial = (char *)fake_lib("waa_t_start_serial");
        st_tmpl = (char *)fake_lib("waa_t_start_tmpl");
        up_rc_ptr = (unsigned *)fake_lib("waa_t_update_rc");
        st_rc_ptr = (unsigned *)fake_lib("waa_t_start_rc");
        ct_calls = (unsigned *)fake_lib("waa_t_cert_calls");
        ct_hptr = (unsigned *)fake_lib("waa_t_cert_hptr");
        ct_hderef = (unsigned *)fake_lib("waa_t_cert_hderef");
        ct_time = (unsigned *)fake_lib("waa_t_cert_time");
        sf_calls = (unsigned *)fake_lib("waa_t_sfs_calls");
        sf_args = (unsigned *)fake_lib("waa_t_sfs_args");
        sf_rc = (unsigned *)fake_lib("waa_t_sfs_rc");
        if (!rec_wifi || !rec_cbs || !up_calls || !st_calls || !up_hptr ||
            !up_hderef || !st_hptr || !st_hderef || !up_type ||
            !st_type || !st_b10 || !st_b11 || !up_ip || !st_name ||
            !up_rcvbuf || !up_rc_ptr || !st_rc_ptr || !ct_calls || !ct_hptr ||
            !ct_hderef || !ct_time || !sf_calls || !sf_args || !sf_rc) return 1;
        *up_rc_ptr = 0;
        *st_rc_ptr = 0;
        rc = create((void *)0x11, (void *)0x2222, (void *)test_cbs, (void *)&handle);
        if (rc != 0) { printf("wireless create rc=%d\n", rc); return 1; }
        if (*rec_wifi != 0) { printf("wireless wifi-not-null\n"); return 1; }
        swapped = *rec_cbs;
        if (swapped == (unsigned)test_cbs) { printf("wireless not-swapped\n"); return 1; }
        for (k = 0; k < 19; k++) {
            unsigned got = ((unsigned *)swapped)[k];
            if (k <= 4) continue;
            if (got != test_cbs[k]) { printf("wireless slot-changed %u\n", k); return 1; }
        }
        slot0 = ((unsigned *)swapped)[0];
        slot1 = ((unsigned *)swapped)[1];
        slot2 = ((unsigned *)swapped)[2];
        slot3 = ((unsigned *)swapped)[3];
        slot4 = ((unsigned *)swapped)[4];
        if (!from_shim((void *)slot1)) { printf("wireless slot1-not-shim\n"); return 1; }
        if (!from_shim((void *)slot0) || !from_shim((void *)slot2) ||
            !from_shim((void *)slot3) || !from_shim((void *)slot4)) {
            printf("wireless hook-not-shim\n");
            return 1;
        }
        if (!wait_nonzero(up_calls, 12)) { printf("wireless no-update\n"); return 1; }
        /* Handle slot pointer, not the value: the stock client derefs it. */
        if (*up_hptr == handle || *up_hderef != handle) {
            printf("wireless update-handle\n");
            return 1;
        }
        if (*up_type != 1) { printf("wireless update-type\n"); return 1; }
        if (strcmp(up_ip, "127.0.0.1")) { printf("wireless update-ip\n"); return 1; }
        if (*up_port != 5288) { printf("wireless update-port\n"); return 1; }
        if (strcmp(up_bssid, "02:00:00:00:00:01")) { printf("wireless update-bssid\n"); return 1; }
        if (strcmp(up_ssid, "AA-test")) { printf("wireless update-ssid\n"); return 1; }
        if (*up_sec != 5 || *up_nchan != 1 || *up_ch0 != 6) {
            printf("wireless update-sec\n");
            return 1;
        }
        if (*up_rcvbuf != 0x40000) { printf("wireless update-rcvbuf\n"); return 1; }
        if (!wait_status("update_info=0")) { printf("wireless update-status\n"); return 1; }
        /* Negotiation hooks: registers and stack reach the original
         * handler untouched (checked via forwarded args and return), the
         * first-call token is logged once, and each call logs its enum
         * offsets (out-of-range values as "x"). */
        rc = ((three_fn)slot2)((void *)0x2222, (void *)0xa00, (void *)0x804);
        if (rc != 11 || stream_calls != 1 ||
            stream_last_a != 0x2222 || stream_last_b != 0xa00) {
            printf("wireless stream-forward\n");
            return 1;
        }
        rc = ((three_fn)slot2)((void *)0x4444, (void *)0x5555, (void *)0x6666);
        if (rc != 11 || stream_calls != 2) { printf("wireless stream-repeat\n"); return 1; }
        if (!wait_status("stream_req")) { printf("wireless stream-status\n"); return 1; }
        if (!wait_status("sreq=0:4") || !wait_status("sreq=x:x")) {
            printf("wireless sreq-status\n");
            return 1;
        }
        rc = ((three_fn)slot3)((void *)0x1, (void *)0x401, (void *)0);
        if (rc != 13 || proj_calls != 1) { printf("wireless proj-forward\n"); return 1; }
        if (!wait_status("projection") || !wait_status("proj=1")) {
            printf("wireless proj-status\n");
            return 1;
        }
        rc = ((three_fn)slot4)((void *)0x1, (void *)0xa03, (void *)0x900);
        if (rc != 17 || audio_calls != 1) { printf("wireless audio-forward\n"); return 1; }
        if (!wait_status("audio_state") || !wait_status("astate=3:0")) {
            printf("wireless audio-status\n");
            return 1;
        }
        /* Error hook: (ctx, code, msg) reach the original untouched. The
         * code is kept small or split into bytes; the msg only as an
         * AAP_/E_AAP_ enum name, never free text. */
        rc = ((three_fn)slot0)((void *)0x1234, (void *)271, (void *)"E_AAP_REQ_SET_STREAM_FOCUS");
        if (rc != 19 || err_calls != 1 || err_last_ctx != 0x1234 || err_last_code != 271 ||
            strcmp(err_last_msg, "E_AAP_REQ_SET_STREAM_FOCUS")) {
            printf("wireless err-forward\n");
            return 1;
        }
        ((three_fn)slot0)((void *)0x1, (void *)0x2009, (void *)"AAP_ERR_MD_STOPPED");
        ((three_fn)slot0)((void *)0x1, (void *)-1, (void *)"phone 12:34");
        ((three_fn)slot0)((void *)0x1, (void *)0x10000, (void *)"");
        ((three_fn)slot0)((void *)0x1, (void *)5, (void *)0);
        ((three_fn)slot0)((void *)0x1, (void *)6, (void *)"AAP_ERR9");
        if (err_calls != 6) { printf("wireless err-repeat\n"); return 1; }
        if (!wait_status("err=271:E_AAP_REQ_SET_STREAM_FOCUS") ||
            !wait_status("err=32/9:AAP_ERR_MD_STOPPED") || !wait_status("err=-1:other") ||
            !wait_status("err=other:-") || !wait_status("err=5:-") ||
            !wait_status("err=6:other")) {
            printf("wireless err-status\n");
            return 1;
        }
        /* Stream-focus grant wrapper: all four arguments reach the stock
         * function, its return comes back, and each call logs
         * type:state:rc. */
        sfs = (four_fn)dlsym(0, "aap_send_stream_focus_state");
        if (!from_shim(sfs)) { printf("wireless sfs-not-shim\n"); return 1; }
        *sf_rc = 0;
        rc = sfs((int)&handle, 0xa00, 0x907, 1);
        if (rc != 0 || *sf_calls != 1 || sf_args[0] != (unsigned)&handle ||
            sf_args[1] != 0xa00 || sf_args[2] != 0x907 || sf_args[3] != 1) {
            printf("wireless sfs-forward\n");
            return 1;
        }
        *sf_rc = 257;
        rc = sfs((int)&handle, 0xa01, 0x900, 0);
        if (rc != 257) { printf("wireless sfs-rc\n"); return 1; }
        *sf_rc = 0x10000;
        sfs((int)&handle, 0xa00, 0x908, 0);
        if (!wait_status("sfs=0:7:0") || !wait_status("sfs=1:0:257") ||
            !wait_status("sfs=0:8:other")) {
            printf("wireless sfs-status\n");
            return 1;
        }
        /* Cert-time tripwire export resolves through the shim (forwarding
         * itself is covered by the fake sweep over all exports). Nothing
         * calls it before the first start, so the shim must supply the
         * verification time itself there (checked below). */
        cert = (six_fn)dlsym(0, "aap_set_cert_verification_time");
        if (!from_shim(cert)) { printf("wireless cert-not-shim\n"); return 1; }
        info[1] = 0;
        info[0] = 0x300;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 7 || orig_calls != 1 || orig_last_state != 0x300) {
            printf("wireless forward-300\n");
            return 1;
        }
        info[0] = 0x303;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 0 || orig_calls != 1) { printf("wireless no-swallow\n"); return 1; }
        if (!wait_nonzero(st_calls, 10)) { printf("wireless no-start\n"); return 1; }
        if (*st_hptr == handle || *st_hderef != handle) {
            printf("wireless start-handle\n");
            return 1;
        }
        if (*st_type != 2) { printf("wireless start-type\n"); return 1; }
        if (*st_b10 != 1 || *st_b11 != 0) { printf("wireless start-flag\n"); return 1; }
        if (strcmp(st_name, "Android Auto") || strcmp(st_serial, "WAA-WIFI-01")) {
            printf("wireless start-id\n");
            return 1;
        }
        if (get32(st_tmpl, 0) != 1 || get32(st_tmpl, 4) != 0xf ||
            get32(st_tmpl, 8) != 1 || get32(st_tmpl, 12) != 1 ||
            get32(st_tmpl, 16) != 1 || get32(st_tmpl, 20) != 0xf ||
            get32(st_tmpl, 24) != 1 || get32(st_tmpl, 28) != 1 ||
            get32(st_tmpl, 32) != 1 || get32(st_tmpl, 36) != 0x10 ||
            get32(st_tmpl, 40) != 1 || get32(st_tmpl, 44) != 1) {
            printf("wireless start-template\n");
            return 1;
        }
        if (!wait_status("tcp_conn") || !wait_status("start_session=0")) {
            printf("wireless start-status\n");
            return 1;
        }
        /* The host clock is set, so the start notes clock=set. */
        if (!wait_status("clock=set")) { printf("wireless clock-status\n"); return 1; }
        /* Self-supplied verification time: exactly one cert_time=self line,
         * aimed at the session handle slot, carrying a sane time (no older
         * than 2026, no later than now plus slack). */
        if (!wait_status("cert_time=self")) { printf("wireless cert-self\n"); return 1; }
        if (*ct_calls != 1) { printf("wireless cert-self-calls\n"); return 1; }
        if (*ct_hptr == 0 || *ct_hderef != handle) { printf("wireless cert-self-handle\n"); return 1; }
        {
            long now = time(0);
            if (*ct_time < 1767225600UL || (long)*ct_time > now + 120) {
                printf("wireless cert-self-time\n");
                return 1;
            }
        }
        /* Host cert calls use a valid slot pointer: the record fake
         * dereferences it the way the stock library does. */
        ((two_fn)cert)((void *)&handle, (void *)0x10000000);
        if (!wait_status("cert_time=after-start")) { printf("wireless cert-after\n"); return 1; }
        ((two_fn)cert)((void *)&handle, (void *)0x10000000);
        if (!wait_status("cert_time=after-start")) { printf("wireless cert-after2\n"); return 1; }
        info[0] = 0x303;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 0 || orig_calls != 1) { printf("wireless second-303\n"); return 1; }
        info[0] = 0x302;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 7 || orig_calls != 2 || orig_last_state != 0x302) {
            printf("wireless forward-302\n");
            return 1;
        }
        if (!wait_status("session=770")) { printf("wireless session-status\n"); return 1; }
        /* Desktop qemu has no blmjciaapa.so mapping, so the projection
         * call must refuse rather than jump at a guessed address. */
        if (!wait_status("video_proj=no-map")) { printf("wireless video-proj\n"); return 1; }
        /* No longer idle, so 0x303 must forward instead of starting again. */
        info[0] = 0x303;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 7 || orig_calls != 3) { printf("wireless busy-303\n"); return 1; }
        /* A second session (create again after a failure) must get the
         * Wi-Fi details too. */
        handle = 0;
        rc = create((void *)0x11, (void *)0x2222, (void *)test_cbs, (void *)&handle);
        if (rc != 0) { printf("wireless recreate rc=%d\n", rc); return 1; }
        if (!wait_value(up_calls, 2, 15)) { printf("wireless no-reupdate\n"); return 1; }
        /* Repeated states are logged once. Each DISCONNECTED after a known
         * state also logs the +4 reason: SSL auth failure (274), then
         * failure (-1), then a value outside -99..999 that must collapse
         * to "other". */
        info[0] = 0x300;
        info[1] = 274;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 7 || orig_calls != 4) { printf("wireless repeat-300\n"); return 1; }
        if (!wait_status("drop=771:274")) { printf("wireless drop-reason\n"); return 1; }
        info[1] = (unsigned)-1;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 7 || orig_calls != 5) { printf("wireless drop-neg\n"); return 1; }
        if (!wait_status("drop=768:-1")) { printf("wireless drop-neg-status\n"); return 1; }
        info[1] = 0x10000;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 7 || orig_calls != 6) { printf("wireless drop-big\n"); return 1; }
        if (!wait_status("drop=768:other")) { printf("wireless drop-big-status\n"); return 1; }
        printf("wireless ok update=2 start=2 swallowed=2 forwarded=6 hooks=4 cert=2 drops=3 sfs=3 errs=6\n");
        return 0;
    }
    if (!strcmp(argv[1], "stopretry")) {
        /* 1.0.60: a 0x301 -> 0x300 drop (reason 280) makes the starter call
         * aap_stop_session on the handle slot; a start that returns 279 is
         * stopped and retried once; a drop from CONNECTED (0x302) is left
         * to jciAAPA (no stop). The record fake's stop clears start_rc. */
        createp_fn create = (createp_fn)dlsym(0, "aap_create_session");
        unsigned *rec_cbs, *up_calls, *st_calls, *st_rc, *sp_calls, *sp_hderef;
        unsigned info[2];
        unsigned handle = 0, slot1;
        int rc;
        for (i = 0; i < 19; i++) test_cbs[i] = 0x7000 + i;
        test_cbs[0] = (unsigned)test_orig_error;
        test_cbs[1] = (unsigned)test_orig_status;
        test_cbs[2] = (unsigned)test_orig_stream;
        test_cbs[3] = (unsigned)test_orig_projection;
        test_cbs[4] = (unsigned)test_orig_audio;
        rec_cbs = (unsigned *)fake_lib("waa_t_create_cbs");
        up_calls = (unsigned *)fake_lib("waa_t_update_calls");
        st_calls = (unsigned *)fake_lib("waa_t_start_calls");
        st_rc = (unsigned *)fake_lib("waa_t_start_rc");
        sp_calls = (unsigned *)fake_lib("waa_t_stop_calls");
        sp_hderef = (unsigned *)fake_lib("waa_t_stop_hderef");
        if (!rec_cbs || !up_calls || !st_calls || !st_rc || !sp_calls || !sp_hderef) return 1;
        *st_rc = 0;
        rc = create((void *)0x11, (void *)0x2222, (void *)test_cbs, (void *)&handle);
        if (rc != 0) { printf("stopretry create rc=%d\n", rc); return 1; }
        slot1 = ((unsigned *)*rec_cbs)[1];
        if (!wait_nonzero(up_calls, 12)) { printf("stopretry no-update\n"); return 1; }
        info[0] = 0x300; info[1] = 0;
        ((two_fn)slot1)((void *)0x1111, (void *)info);
        info[0] = 0x303;
        ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (!wait_nonzero(st_calls, 10) || !wait_status("start_session=0")) {
            printf("stopretry no-start\n");
            return 1;
        }
        info[0] = 0x301;
        ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (*sp_calls != 0) { printf("stopretry early-stop\n"); return 1; }
        info[0] = 0x300; info[1] = 280;
        ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (!wait_value(sp_calls, 1, 10) || !wait_status("stop_session=0")) {
            printf("stopretry no-stop\n");
            return 1;
        }
        if (*sp_hderef != handle) { printf("stopretry stop-handle\n"); return 1; }
        /* Stale flag: the first start returns 279, the shim stops, sleeps
         * and starts again, and the second start succeeds. */
        *st_rc = 279;
        info[0] = 0x303; info[1] = 0;
        ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (!wait_value(st_calls, 3, 15) || !wait_status("start_session=279") ||
            !wait_status("stop_before_retry=0") || !wait_status("start_retry=0")) {
            printf("stopretry no-retry\n");
            return 1;
        }
        if (*sp_calls != 2) { printf("stopretry retry-stops=%u\n", *sp_calls); return 1; }
        /* A drop after CONNECTED belongs to jciAAPA's own timer. */
        info[0] = 0x302;
        ((two_fn)slot1)((void *)0x1111, (void *)info);
        info[0] = 0x300; info[1] = 271;
        ((two_fn)slot1)((void *)0x1111, (void *)info);
        sleep(3);
        if (*sp_calls != 2) { printf("stopretry connected-stop\n"); return 1; }
        printf("stopretry ok starts=%u stops=%u\n", *st_calls, *sp_calls);
        return 0;
    }
    if (!strcmp(argv[1], "observe")) {
        /* Observe flag, no wireless.conf: every hook is installed, nothing
         * is driven (no update_info, no swallow, no start, no projection),
         * and jciAAPA's own starts are logged through the start wrapper. */
        createp_fn create = (createp_fn)dlsym(0, "aap_create_session");
        two_fn start = (two_fn)dlsym(0, "aap_start_session");
        unsigned *rec_cbs, *up_calls, *st_calls, *st_rc_ptr;
        unsigned swapped, slot0, slot1, k;
        unsigned info[2];
        unsigned handle = 0;
        char si[0x130];
        int rc;
        if (!from_shim(create) || !from_shim(start)) { printf("observe not-shim\n"); return 1; }
        for (i = 0; i < 19; i++) test_cbs[i] = 0x7000 + i;
        test_cbs[0] = (unsigned)test_orig_error;
        test_cbs[1] = (unsigned)test_orig_status;
        test_cbs[2] = (unsigned)test_orig_stream;
        test_cbs[3] = (unsigned)test_orig_projection;
        test_cbs[4] = (unsigned)test_orig_audio;
        rec_cbs = (unsigned *)fake_lib("waa_t_create_cbs");
        up_calls = (unsigned *)fake_lib("waa_t_update_calls");
        st_calls = (unsigned *)fake_lib("waa_t_start_calls");
        st_rc_ptr = (unsigned *)fake_lib("waa_t_start_rc");
        if (!rec_cbs || !up_calls || !st_calls || !st_rc_ptr) return 1;
        rc = create((void *)0x11, (void *)0x2222, (void *)test_cbs, (void *)&handle);
        if (rc != 0) { printf("observe create rc=%d\n", rc); return 1; }
        swapped = *rec_cbs;
        if (swapped == (unsigned)test_cbs) { printf("observe not-swapped\n"); return 1; }
        for (k = 5; k < 19; k++)
            if (((unsigned *)swapped)[k] != test_cbs[k]) { printf("observe slot-changed %u\n", k); return 1; }
        for (k = 0; k <= 4; k++)
            if (!from_shim((void *)((unsigned *)swapped)[k])) { printf("observe hook-not-shim %u\n", k); return 1; }
        slot0 = ((unsigned *)swapped)[0];
        slot1 = ((unsigned *)swapped)[1];
        if (!wait_status("wireless=observe")) { printf("observe mode-status\n"); return 1; }
        /* 0x303 is forwarded, never swallowed, and starts nothing. */
        info[1] = 0;
        info[0] = 0x301;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        info[0] = 0x303;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 7 || orig_calls != 2 || orig_last_state != 0x303) { printf("observe swallowed\n"); return 1; }
        info[0] = 0x302;
        rc = ((two_fn)slot1)((void *)0x1111, (void *)info);
        if (rc != 7 || orig_calls != 3) { printf("observe forward-302\n"); return 1; }
        if (!wait_status("session=770")) { printf("observe session-status\n"); return 1; }
        /* The sampler refuses without a blmjciaapa.so mapping, and nothing
         * else ran: no update_info, no shim start, no projection request. */
        if (!wait_status("observe=no-map")) { printf("observe sampler\n"); return 1; }
        sleep(2);
        if (*up_calls != 0 || *st_calls != 0) { printf("observe drove\n"); return 1; }
        /* jciAAPA's own start: return code always, the struct only when
         * accepted. A StartInfo carrying the shim's own table is "same"; a
         * changed word at +0xd8 reports offset 216. */
        for (k = 0; k < sizeof si; k++) si[k] = 0;
        si[0x14] = 1;
        si[0xd8] = 1; si[0xdc] = 0xf; si[0xe0] = 1; si[0xe4] = 1; si[0xec] = 1; si[0xf0] = 0xf;
        si[0xf4] = 1; si[0xf8] = 1; si[0x114] = 1; si[0x118] = 0x10; si[0x11c] = 1; si[0x120] = 1;
        *st_rc_ptr = 0;
        if (start((void *)&handle, (void *)si) != 0) { printf("observe start-rc\n"); return 1; }
        si[0xd8] = 2;
        si[0x11] = 1;
        start((void *)&handle, (void *)si);
        *st_rc_ptr = 295;
        if (start((void *)&handle, (void *)si) != 295) { printf("observe start-fail\n"); return 1; }
        if (!wait_status("jstart=0") || !wait_status("jstart_info=1:0:0:same") ||
            !wait_status("jstart_info=1:0:1:216") || !wait_status("jstart=295")) {
            printf("observe jstart-status\n");
            return 1;
        }
        /* A run of identical errors is logged twice; the rest are counted
         * and reported as err_skip before the next different error. */
        for (k = 0; k < 5; k++)
            ((three_fn)slot0)((void *)0x1, (void *)264, (void *)"E_AAP_REQ_SEND_VEHICLE_DATA");
        ((three_fn)slot0)((void *)0x1, (void *)271, (void *)"AAP_ERR_MD_STOPPED");
        if (err_calls != 6) { printf("observe err-forward\n"); return 1; }
        if (!wait_status("err_skip=3") || !wait_status("err=271:AAP_ERR_MD_STOPPED")) {
            printf("observe err-status\n");
            return 1;
        }
        printf("observe ok hooks=5 forwarded=3 jstart=3 errs=6\n");
        return 0;
    }
    return 2;
}
