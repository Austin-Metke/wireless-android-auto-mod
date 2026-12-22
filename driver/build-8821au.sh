#!/bin/bash
# Build 8821au.ko (RTL8811AU / RTL8821AU, morrownr/8821au-20210708) for the
# Mazda CMU 74.00.324A: Linux 3.0.35 (i.MX 3.0.35_4.1.0 + the car's own
# config from kernel/configs.ko) with TI compat-wireless ol_R5.SP8.01
# (wl12xx.git 1aa2c8e = ol_R5.SP5.01, a 3.2-rc5 wireless tree) providing
# cfg80211. No modversions on the car: vermagic must be exactly
# "3.0.35 SMP preempt mod_unload ARMv7".
#
# Kernel APIs follow 3.0.35 (LINUX_VERSION_CODE); cfg80211/nl80211 APIs follow
# the compat tree, so the driver's cfg80211 files compare against
# RTW_CFG80211_VERSION_CODE = 3.2.0 instead. Any incompatible-pointer or
# implicit-declaration warning fails the build: an ops table with a wrong
# prototype would crash the car's cfg80211.
#
# Usage: build-8821au.sh TOOLCHAIN_BIN_DIR KERNEL_TREE COMPAT_TREE DRIVER_SRC OUT_DIR
#   KERNEL_TREE: modules_prepare'd with the car config (see README.md)
#   COMPAT_TREE: TI compat-wireless after admin-update.sh + driver-select
#                wl12xx + include/linux/compat_autoconf.h
set -euo pipefail
TC=$1 KSRC=$2 CW=$3 SRC=$4 OUT=$5
CROSS=$(ls "$TC"/*-gcc | head -n 1); CROSS=${CROSS%gcc}
[ -x "${CROSS}gcc" ] || { echo "no cross gcc in $TC" >&2; exit 1; }
grep -q '^CONFIG_PREEMPT=y' "$KSRC/.config" && grep -q '^CONFIG_SMP=y' "$KSRC/.config" || { echo "kernel tree not configured" >&2; exit 1; }
[ -f "$CW/include/linux/compat_autoconf.h" ] && [ -f "$CW/include/net/cfg80211.h" ] || { echo "compat tree not generated" >&2; exit 1; }
mkdir -p "$OUT"
# A fixed name: the driver embeds its source paths, so a random one would make
# every build different. Build under a neutral path (see README.md).
W="$OUT/build"; mkdir "$W"
cp -r "$SRC"/. "$W/"
cd "$W"
# cfg80211-facing files compare against the compat tree's version.
for f in os_dep/linux/ioctl_cfg80211.c os_dep/linux/ioctl_cfg80211.h os_dep/linux/wifi_regd.c \
         os_dep/linux/rtw_cfgvendor.c os_dep/linux/rtw_cfgvendor.h; do
    [ -f "$f" ] || continue
    sed -i 's/\bLINUX_VERSION_CODE\b/RTW_CFG80211_VERSION_CODE/g' "$f"
done
# TI's ol_R5 tree already has mgmt_tx's dont_wait_for_ack (mainline 3.3).
python3 - os_dep/linux/ioctl_cfg80211.c <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
old = "#if (RTW_CFG80211_VERSION_CODE >= KERNEL_VERSION(3, 3, 0))\n\tbool dont_wait_for_ack,"
assert s.count(old) == 1, "mgmt_tx dont_wait_for_ack guard not found"
s = s.replace(old, "#if 1 /* TI compat ol_R5: present */\n\tbool dont_wait_for_ack,")
open(p, "w").write(s)
PY
cat > include/rtw_cfg80211_ver.h <<'H'
#ifndef RTW_CFG80211_VER_H
#define RTW_CFG80211_VER_H
#include <linux/version.h>
/* TI compat-wireless ol_R5.SP8.01: cfg80211 from a 3.2.0-rc5 wireless tree. */
#define RTW_CFG80211_VERSION_CODE KERNEL_VERSION(3, 2, 0)
/* Realtek treats any compat/backports build as the newest cfg80211 API;
 * TI's compat tree is 3.2, so the version checks alone must decide. */
#undef COMPAT_KERNEL_RELEASE
/* Radiotap fields newer than the 3.2 header, upstream values. Used only by
 * the monitor-injection path (rtw_monitor_xmit_entry), never by the AP. */
#define IEEE80211_RADIOTAP_MCS_HAVE_STBC 0x20
#define IEEE80211_RADIOTAP_MCS_STBC_MASK 0x60
#define IEEE80211_RADIOTAP_MCS_STBC_SHIFT 5
#define IEEE80211_RADIOTAP_VHT 21
#define IEEE80211_RADIOTAP_VHT_KNOWN_STBC 0x0001
#define IEEE80211_RADIOTAP_VHT_KNOWN_GI 0x0004
#define IEEE80211_RADIOTAP_VHT_KNOWN_BANDWIDTH 0x0040
#define IEEE80211_RADIOTAP_VHT_FLAG_STBC 0x01
#define IEEE80211_RADIOTAP_VHT_FLAG_SGI 0x04
#define IEEE80211_RADIOTAP_CODING_LDPC_USER0 0x01
/* strscpy (Linux 4.3+) with its semantics: always NUL-terminates, returns the
 * copied length or -E2BIG on truncation. */
#include <linux/types.h>
#include <linux/errno.h>
#include <linux/string.h>
static inline ssize_t rtw_strscpy(char *d, const char *s, size_t n)
{
	size_t l;
	if (!n)
		return -E2BIG;
	l = strnlen(s, n);
	if (l >= n) {
		memcpy(d, s, n - 1);
		d[n - 1] = 0;
		return -E2BIG;
	}
	memcpy(d, s, l + 1);
	return l;
}
#define strscpy rtw_strscpy
#endif
H
NOSTD="-I$CW/include -include $CW/include/linux/compat-2.6.h -include $W/include/rtw_cfg80211_ver.h"
make -C "$KSRC" M="$W" ARCH=arm CROSS_COMPILE="$CROSS" \
    NOSTDINC_FLAGS="$NOSTD" \
    CONFIG_RTL8821AU=m CONFIG_PLATFORM_AUTODETECT=y CONFIG_PLATFORM_I386_PC=n \
    CONFIG_TDLS=n CONFIG_WIFI_MONITOR=n CONFIG_BR_EXT=n CONFIG_MP_INCLUDED=n \
    CONFIG_RTW_DEBUG=n CONFIG_PROC_DEBUG=n CONFIG_WOWLAN=n CONFIG_MP_VHT_HW_TX_MODE=n \
    CONFIG_RTW_NAPI=y CONFIG_RTW_GRO=y CONFIG_RTW_NETIF_SG=y \
    modules 2>&1 | tee "$OUT/build.log"
[ "${PIPESTATUS[0]}" = 0 ] || exit 1
if grep -E 'incompatible pointer type|implicit declaration|initialization from incompatible|makes pointer from integer|too (few|many) arguments' "$OUT/build.log"; then
    echo "FAIL: API mismatch warnings above" >&2; exit 1
fi
KO="$W/8821au.ko"
"${CROSS}strip" --strip-debug "$KO"
modinfo=$("${CROSS}readelf" -p .modinfo "$KO")
grep -q 'vermagic=3.0.35 SMP preempt mod_unload ARMv7 ' <<<"$modinfo" || { echo "FAIL: vermagic" >&2; exit 1; }
cp "$KO" "$OUT/8821au.ko"
"${CROSS}readelf" -sW "$OUT/8821au.ko" | awk '$7 == "UND" && $8 != "" { print $8 }' | sort -u > "$OUT/8821au.undefined.txt"
sha256sum "$OUT/8821au.ko" | tee "$OUT/8821au.ko.sha256"
