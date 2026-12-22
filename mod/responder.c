/*
 * Minimal Wireless Android Auto Bluetooth bootstrap responder.
 *
 * Wire protocol derived from the GPL-3.0-or-later WirelessAndroidAutoDongle
 * project. Protobuf is encoded directly to keep the CMU binary dependency-free.
 * Of the bytes received from the phone it reports only the message id, the
 * frame size and the numeric (varint) fields of its two status frames, as
 * "frame id=N size=N fK=V" lines (1.0.57). Strings and bytes are skipped.
 */

typedef unsigned int u32;
typedef unsigned short u16;
typedef unsigned char u8;

#define SYS_EXIT  1
#define SYS_READ  3
#define SYS_WRITE 4
#define SYS_OPEN  5
#define SYS_CLOSE 6
#define SYS_SOCKET 281
#define SYS_BIND   282
#define SYS_LISTEN 284
#define SYS_ACCEPT 285
#define SYS_SETSOCKOPT 294
#define O_RDONLY  0
#define O_RDWR    2
#define O_NOCTTY  0400

static long syscall1(long n, long a) {
    register long r0 __asm__("r0") = a;
    register long r7 __asm__("r7") = n;
    __asm__ volatile("svc 0" : "+r"(r0) : "r"(r7) : "memory");
    return r0;
}

static long syscall3(long n, long a, long b, long c) {
    register long r0 __asm__("r0") = a;
    register long r1 __asm__("r1") = b;
    register long r2 __asm__("r2") = c;
    register long r7 __asm__("r7") = n;
    __asm__ volatile("svc 0" : "+r"(r0) : "r"(r1), "r"(r2), "r"(r7) : "memory");
    return r0;
}

static long syscall5(long n, long a, long b, long c, long d, long e) {
    register long r0 __asm__("r0") = a;
    register long r1 __asm__("r1") = b;
    register long r2 __asm__("r2") = c;
    register long r3 __asm__("r3") = d;
    register long r4 __asm__("r4") = e;
    register long r7 __asm__("r7") = n;
    __asm__ volatile("svc 0" : "+r"(r0) :
        "r"(r1), "r"(r2), "r"(r3), "r"(r4), "r"(r7) : "memory");
    return r0;
}

static long xread(int fd, void *buf, u32 count) {
    return syscall3(SYS_READ, fd, (long)buf, count);
}

static long xwrite(int fd, const void *buf, u32 count) {
    return syscall3(SYS_WRITE, fd, (long)buf, count);
}

static int xopen(const char *path, int flags) {
    return (int)syscall3(SYS_OPEN, (long)path, flags, 0);
}

static void xclose(int fd) {
    syscall1(SYS_CLOSE, fd);
}

__attribute__((noreturn)) static void xexit(int status) {
    syscall1(SYS_EXIT, status);
    for (;;) {}
}

static u32 length(const char *s) {
    u32 n = 0;
    while (s[n]) n++;
    return n;
}

static int write_all(int fd, const void *source, u32 count) {
    const u8 *p = (const u8 *)source;
    while (count) {
        long n = xwrite(fd, p, count);
        if (n <= 0) return -1;
        p += n;
        count -= (u32)n;
    }
    return 0;
}

static int read_exact(int fd, void *destination, u32 count) {
    u8 *p = (u8 *)destination;
    while (count) {
        long n = xread(fd, p, count);
        if (n <= 0) return -1;
        p += n;
        count -= (u32)n;
    }
    return 0;
}

static void status(const char *name) {
    write_all(1, "status=", 7);
    write_all(1, name, length(name));
    write_all(1, "\n", 1);
}

__attribute__((noreturn)) static void fail(const char *name) {
    status(name);
    xexit(1);
}

static int equal_prefix(const char *s, const char *prefix) {
    while (*prefix) {
        if (*s++ != *prefix++) return 0;
    }
    return 1;
}

static int equal(const char *a, const char *b) {
    while (*a && *a == *b) { a++; b++; }
    return *a == 0 && *b == 0;
}

static int is_hex(char c) {
    return (c >= '0' && c <= '9') ||
           (c >= 'a' && c <= 'f') ||
           (c >= 'A' && c <= 'F');
}

static int valid_text(const char *s, u32 n, u32 min, u32 max) {
    u32 i;
    if (n < min || n > max) return 0;
    for (i = 0; i < n; i++)
        if ((u8)s[i] < 0x20 || (u8)s[i] > 0x7e) return 0;
    return 1;
}

static int valid_bssid(const char *s, u32 n) {
    u32 i;
    if (n != 17) return 0;
    for (i = 0; i < n; i++) {
        if (i % 3 == 2) {
            if (s[i] != ':') return 0;
        } else if (!is_hex(s[i])) return 0;
    }
    return 1;
}

struct field {
    const char *value;
    u32 size;
};

static int parse_config(char *buf, u32 size, struct field *ssid,
                        struct field *key, struct field *bssid) {
    u32 start = 0, i;
    int seen = 0;
    for (i = 0; i <= size; i++) {
        if (i != size && buf[i] != '\n') continue;
        if (i == start) return -1;
        buf[i] = 0;
        if (equal_prefix(buf + start, "ssid=") && !(seen & 1)) {
            ssid->value = buf + start + 5;
            ssid->size = i - start - 5;
            seen |= 1;
        } else if (equal_prefix(buf + start, "key=") && !(seen & 2)) {
            key->value = buf + start + 4;
            key->size = i - start - 4;
            seen |= 2;
        } else if (equal_prefix(buf + start, "bssid=") && !(seen & 4)) {
            bssid->value = buf + start + 6;
            bssid->size = i - start - 6;
            seen |= 4;
        } else {
            return -1;
        }
        start = i + 1;
    }
    if (seen != 7 || !valid_text(ssid->value, ssid->size, 1, 32) ||
        !valid_text(key->value, key->size, 8, 63) ||
        !valid_bssid(bssid->value, bssid->size)) return -1;
    return 0;
}

static u32 put_string(u8 *out, u8 tag, const char *value, u32 size) {
    u32 i;
    out[0] = tag;
    out[1] = (u8)size;
    for (i = 0; i < size; i++) out[2 + i] = (u8)value[i];
    return size + 2;
}

static int send_frame(int fd, u16 message_id, const u8 *payload, u16 size) {
    u8 header[4];
    header[0] = (u8)(size >> 8);
    header[1] = (u8)size;
    header[2] = (u8)(message_id >> 8);
    header[3] = (u8)message_id;
    if (write_all(fd, header, 4) || write_all(fd, payload, size)) return -1;
    return 0;
}

/* Frame bodies are at most 512 bytes; body may be 0 to discard. */
static int read_frame(int fd, u16 *message_id, u16 *size, u8 *body) {
    u8 header[4], discard[256];
    u32 left;
    if (read_exact(fd, header, 4)) return -1;
    *size = ((u16)header[0] << 8) | header[1];
    *message_id = ((u16)header[2] << 8) | header[3];
    if (*size > 512) return -2;
    if (body) return read_exact(fd, body, *size);
    left = *size;
    while (left) {
        u32 chunk = left > sizeof(discard) ? sizeof(discard) : left;
        if (read_exact(fd, discard, chunk)) return -1;
        left -= chunk;
    }
    return 0;
}

static u32 put_text(char *out, u32 at, const char *s) {
    while (*s && at < 150) out[at++] = *s++;
    return at;
}

static u32 put_number(char *out, u32 at, long value) {
    char digits[12];
    u32 n = 0, magnitude;
    if (value < 0) {
        if (at < 150) out[at++] = '-';
        magnitude = (u32)(-(value + 1)) + 1;
    } else {
        magnitude = (u32)value;
    }
    do { digits[n++] = (char)('0' + magnitude % 10); magnitude /= 10; } while (magnitude);
    while (n && at < 150) out[at++] = digits[--n];
    return at;
}

/* Reads one varint; keeps the low 32 bits. Returns bytes used, 0 if bad. */
static u32 varint(const u8 *p, u32 left, u32 *value) {
    u32 used = 0, v = 0, shift = 0;
    while (used < left && used < 10) {
        u8 b = p[used++];
        if (shift < 32) v |= (u32)(b & 0x7f) << shift;
        shift += 7;
        if (!(b & 0x80)) { *value = v; return used; }
    }
    return 0;
}

/* "frame id=N size=N" plus up to six "fK=V" for varint fields 1-15,
 * V as signed 32-bit (protobuf int32 status codes are negative). */
static void report_frame(u16 message_id, u16 size, const u8 *body) {
    char line[160];
    u32 at = 0, i = 0, fields = 0, key, value, used;
    at = put_text(line, at, "frame id=");
    at = put_number(line, at, message_id);
    at = put_text(line, at, " size=");
    at = put_number(line, at, size);
    while (i < size && fields < 6) {
        used = varint(body + i, size - i, &key);
        if (!used) break;
        i += used;
        if ((key & 7) == 0) {
            used = varint(body + i, size - i, &value);
            if (!used) break;
            i += used;
            if ((key >> 3) >= 1 && (key >> 3) <= 15) {
                at = put_text(line, at, " f");
                at = put_number(line, at, (long)(key >> 3));
                at = put_text(line, at, "=");
                at = put_number(line, at, (long)(int)value);
                fields++;
            }
        } else if ((key & 7) == 2) {
            used = varint(body + i, size - i, &value);
            if (!used || value > size - i - used) break;
            i += used + value;
        } else if ((key & 7) == 5) {
            i += 4;
        } else if ((key & 7) == 1) {
            i += 8;
        } else {
            break;
        }
    }
    line[at++] = '\n';
    write_all(1, line, at);
}

static int run(const char *pty, const char *config) {
    static const char ip[] = "192.168.53.1";
    char cfg[192];
    u8 payload[160], body[512];
    struct field ssid = {0, 0}, key = {0, 0}, bssid = {0, 0};
    int cfgfd, fd;
    long got;
    u32 used;
    u16 message_id, size;

    cfgfd = xopen(config, O_RDONLY);
    if (cfgfd < 0) fail("config_open_failed");
    got = xread(cfgfd, cfg, sizeof(cfg) - 1);
    xclose(cfgfd);
    if (got <= 0 || got >= (long)sizeof(cfg) - 1) fail("config_read_failed");
    if (cfg[got - 1] == '\n') got--;
    cfg[got] = 0;
    if (parse_config(cfg, (u32)got, &ssid, &key, &bssid))
        fail("config_invalid");

    fd = xopen(pty, O_RDWR | O_NOCTTY);
    if (fd < 0) fail("pty_open_failed");

    used = put_string(payload, 0x0a, ip, sizeof(ip) - 1);
    payload[used++] = 0x10;
    payload[used++] = 0xa8;
    payload[used++] = 0x29; /* 5288 */
    if (send_frame(fd, 1, payload, (u16)used)) fail("start_write_failed");
    status("start_sent");

    if (read_frame(fd, &message_id, &size, 0)) fail("request_read_failed");
    if (message_id != 2 || size != 0) fail("unexpected_request");
    status("info_request_received");

    used = put_string(payload, 0x0a, ssid.value, ssid.size);
    used += put_string(payload + used, 0x12, key.value, key.size);
    used += put_string(payload + used, 0x1a, bssid.value, bssid.size);
    payload[used++] = 0x20;
    payload[used++] = 8; /* WPA2_PERSONAL */
    payload[used++] = 0x28;
    payload[used++] = 0; /* STATIC */
    if (send_frame(fd, 3, payload, (u16)used)) fail("info_write_failed");
    status("info_response_sent");

    if (!read_frame(fd, &message_id, &size, body)) {
        status("phone_status_received");
        report_frame(message_id, size, body);
        if (!read_frame(fd, &message_id, &size, body)) {
            status("phone_status_received");
            report_frame(message_id, size, body);
        }
    }
    xclose(fd);
    status("complete");
    return 0;
}

static int listen_once(int local_test) {
    /* sockaddr_in bytes: AF_INET, port 5288, fixed IPv4, zero padding. */
    u8 address[16] = {2, 0, 0x14, 0xa8, 192, 168, 53, 1, 0, 0, 0, 0, 0, 0, 0, 0};
    int fd, client, one = 1;
    if (local_test) {
        address[2] = 0x3b; /* 15288: avoids a production-port collision in tests */
        address[3] = 0xb8;
        address[4] = 127;
        address[5] = 0;
        address[6] = 0;
        address[7] = 1;
    }
    fd = (int)syscall3(SYS_SOCKET, 2, 1, 0); /* AF_INET, SOCK_STREAM */
    if (fd < 0) fail("listener_socket_failed");
    if (syscall5(SYS_SETSOCKOPT, fd, 1, 2, (long)&one, sizeof(one)) < 0)
        fail("listener_option_failed"); /* SOL_SOCKET, SO_REUSEADDR */
    if (syscall3(SYS_BIND, fd, (long)address, sizeof(address)) < 0)
        fail("listener_bind_failed");
    if (syscall3(SYS_LISTEN, fd, 1, 0) < 0) fail("listener_listen_failed");
    status("listener_ready");
    client = (int)syscall3(SYS_ACCEPT, fd, 0, 0);
    if (client < 0) fail("listener_accept_failed");
    xclose(client);
    xclose(fd);
    status("tcp_reached");
    return 0;
}

__attribute__((used, noreturn)) void start_c(long *stack) {
    long argc = stack[0];
    char **argv = (char **)(stack + 1);
    if (argc == 2 && equal(argv[1], "--listen"))
        xexit(listen_once(0));
    if (argc == 2 && equal(argv[1], "--listen-local-test"))
        xexit(listen_once(1));
    if (argc != 3) fail("usage");
    xexit(run(argv[1], argv[2]));
}

__attribute__((naked, noreturn)) void _start(void) {
    __asm__ volatile("mov r0, sp\nb start_c");
}
