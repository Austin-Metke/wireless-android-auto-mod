#!/bin/sh
# Wireless Android Auto step 5c for Mazda Connect 74.00.324 / 74.00.324A.
# Runtime-only: starts the tested step-3 AP, writes the shim's wireless.conf,
# bind-mounts the wireless shim over libaap_interface.so, restarts jciAAPA on
# it, injects BDS service 15 with a bind mount, and runs waa-handshake on its
# validated pty. aap_service owns the TCP 5288 listener once the shim sends
# it the Wi-Fi info, so no userspace listener is started. No phone payload is
# logged; credentials travel only through mode-0600 runtime files.

WAA_STEP5C_VERSION=1.6.6
TEST=${WAA_TEST_MODE:-0}
if [ "$TEST" = 1 ]; then
    case "${WAA_ROOT:-}" in /*) ;; *) exit 1 ;; esac
    [ "$WAA_ROOT" != / ] || exit 1
    WAIT_SECS=${WAA_WAIT_SECS:-5}
    READY_SECS=${WAA_READY_SECS:-4}
    STABLE_SECS=${WAA_STABLE_SECS:-1}
    WATCH_SECS=${WAA_WATCH_SECS:-4}
    CONNECT_SECS=${WAA_CONNECT_SECS:-4}
    POST_WATCH_SECS=${WAA_POST_WATCH_SECS:-1}
    RESP_SECS=${WAA_RESP_SECS:-2}
    UPTIME_MIN=${WAA_UPTIME_MIN:-120}
    UPTIME_TIMEOUT=${WAA_UPTIME_TIMEOUT:-3}
    SETTLE_SECS=${WAA_SETTLE_SECS:-0}
    SSH_HOLD_SECS=${WAA_SSH_HOLD_SECS:-5}
    VIEW_SECS=${WAA_VIEW_SECS:-0}
    QUIET_HOLD_SECS=${WAA_QUIET_HOLD_SECS:-1}
    DROP_SECS=${WAA_DROP_SECS:-2}
    WIRED_CONNECT_SECS=${WAA_WIRED_CONNECT_SECS:-4}
    WIRED_HOLD_SECS=${WAA_WIRED_HOLD_SECS:-5}
    WIRED_UNPLUG_SECS=${WAA_WIRED_UNPLUG_SECS:-2}
    SEND_SECS=${WAA_SEND_SECS:-5}
    CCA_SETTLE_SECS=${WAA_CCA_SETTLE_SECS:-0}
    FW_WAIT_SECS=${WAA_FW_WAIT_SECS:-3}
    STA_KICK_SECS=${WAA_STA_KICK_SECS:-12}
    STA_KICK_MAX=${WAA_STA_KICK_MAX:-10}
    ETH_WAIT_SECS=${WAA_ETH_WAIT_SECS:-2}
    ETH_NCM_WAIT_SECS=${WAA_ETH_NCM_WAIT_SECS:-1}
    ETH_HOLD_SECS=${WAA_ETH_HOLD_SECS:-3}
else
    WAA_ROOT=
    PATH="/sbin:/bin:/usr/sbin:/usr/bin${PATH:+:$PATH}"
    export PATH
    WAIT_SECS=180
    READY_SECS=90
    STABLE_SECS=15
    WATCH_SECS=240
    CONNECT_SECS=60
    POST_WATCH_SECS=30
    RESP_SECS=30
    UPTIME_MIN=120
    UPTIME_TIMEOUT=300
    SETTLE_SECS=3
    SSH_HOLD_SECS=1800
    VIEW_SECS=20
    QUIET_HOLD_SECS=43200
    DROP_SECS=300
    WIRED_CONNECT_SECS=180
    WIRED_HOLD_SECS=900
    WIRED_UNPLUG_SECS=20
    SEND_SECS=40
    STA_KICK_SECS=12
    STA_KICK_MAX=10
    CCA_SETTLE_SECS=2
    FW_WAIT_SECS=20
    ETH_WAIT_SECS=10
    ETH_NCM_WAIT_SECS=5
    ETH_HOLD_SECS=3600
fi
LC_ALL=C
export LC_ALL
USB=$(CDPATH='' cd "$(dirname "$0")" && pwd) || exit 1
# --- settings.txt (1.1.3) ---
# With this file on the stick the mod runs on the USB Wi-Fi dongle with the
# proven tuning, and wifi_band, touch and ethernet_ssh come from the file; the
# empty WAA-* files for those are then ignored, so a forgotten one cannot
# override a setting. Without it, the empty files work as before. A line that
# is not understood keeps its safe default and is named in the RUN dialog.
SETTINGS="$USB/settings.txt"
# 1.3.0: started by boot.sh from the car's own storage. No questions and no
# progress pop-ups; the session has no time limit and ends when the dongle is
# unplugged or the car is switched off.
RESIDENT=${WAA_RESIDENT:-0}
RESIDENT_DIR="$WAA_ROOT/tmp/mnt/data_persist/waa"
SETTINGS_ON=0 SET_BAND=5 SET_TOUCH=off SET_ETH=off SET_CRASH=off SET_TAIL=off SET_FPS=30 SET_BAD=
settings_read() {
    local line key val n=0 tab cr
    [ -f "$SETTINGS" ] && [ ! -L "$SETTINGS" ] || return 0
    SETTINGS_ON=1
    tab=$(printf '\t') cr=$(printf '\r')
    while read -r line || [ -n "$line" ]; do
        n=$((n + 1))
        [ "$n" -le 200 ] || break
        # Notepad may put a UTF-8 mark in front of the first line.
        [ "$n" != 1 ] || line=${line#"$(printf '\357\273\277')"}
        line=${line%%#*}
        line=$(printf '%s' "$line" | tr 'A-Z' 'a-z' | tr -d " $tab$cr\"'")
        [ -n "$line" ] || continue
        key=${line%%=*} val=${line#*=}
        case "$line" in
            wifi_band=5|wifi_band=5ghz) SET_BAND=5 ;;
            wifi_band=2.4|wifi_band=2.4ghz) SET_BAND=24 ;;
            touch=off|touch=parked|touch=driving) SET_TOUCH=$val ;;
            ethernet_ssh=off|ethernet_ssh=on) SET_ETH=$val ;;
            crash_log=off|crash_log=on) SET_CRASH=$val ;;
            voice_tail=off|voice_tail=on) SET_TAIL=$val ;;
            video_fps=30|video_fps=60) SET_FPS=$val ;;
            logs=off|logs=on) ;; # read by boot.sh
            *) SET_BAD="${SET_BAD:+$SET_BAD, }$n"
                case "$key" in wifi_band) SET_BAND=5 ;; touch) SET_TOUCH=off ;; ethernet_ssh) SET_ETH=off ;; crash_log) SET_CRASH=off ;; video_fps) SET_FPS=30 ;; esac ;;
        esac
    done < "$SETTINGS"
    [ "${#SET_BAD}" -le 12 ] || SET_BAD="$(printf '%.9s' "$SET_BAD")..."
    # Installed: the dongle has the port; SSH over Ethernet is then rescue.sh's.
    [ "$RESIDENT" = 0 ] || SET_ETH=off
}
# flag NAME: is this option on, from settings.txt or its empty file?
flag() {
    if [ "$SETTINGS_ON" = 1 ]; then
        case "$1" in
            WAA-USB-WIFI|WAA-AAP-PING|WAA-FPS-30|WAA-DSCP-OFF) return 0 ;;
            WAA-USB-WIFI-24) [ "$SET_BAND" = 24 ]; return ;;
            WAA-CHANNEL-*) return 1 ;;
            WAA-AA-TOUCH) [ "$SET_TOUCH" = parked ]; return ;;
            WAA-AA-TOUCH-DRIVING) [ "$SET_TOUCH" = driving ]; return ;;
            WAA-ETH-SSH) [ "$SET_ETH" = on ]; return ;;
        esac
    fi
    [ -e "$USB/$1" ]
}
settings_read
cd "$USB" || exit 1

DIALOG="$WAA_ROOT/jci/tools/jci-dialog"
TARGET="$WAA_ROOT/jci/bds/BdsConfiguration.xml"
SERVICE_BUS=unix:path=/tmp/dbus_service_socket
# 1.1.2 drive-length hold (quiet_hold).
GONE_SECS=${WAA_GONE_SECS:-5}
HOLD_LOG_MAX=${WAA_HOLD_LOG_MAX:-2097152}
LIB="$WAA_ROOT/usr/lib/libaap_interface.so"
LIB_SHA256=e9eb5e0d42719c98efc5ef86a270b4b3c86467aced55d4c8158bd99e06bbd436
AAPA_SHA256=10e7235bfce075b44c1a8ffc99bbc9b63af85d9262df868ca1874ec36d8d3b71
SVC_SHA256=a0187afab34eaf0e0fb84db6974162465004ad1227ad7866eeb15ac7672546cd
BDS_SHA256=33a2450c5c932f2ae3523f21e148effcce7db8341f163f7cb72ac277d96e301d
AAPA=L_jciAAPA
# Fixed path: the shim has it compiled in.
AAWL_PATH=/tmp/waa-aawl
AAWL="$WAA_ROOT$AAWL_PATH"
REAL="$AAWL/libaap_interface.real.so"
SHIM="$AAWL/libaap_interface.so"
STATUS="$AAWL/status"
WCONF="$AAWL/wireless.conf"
OBSERVE="$AAWL/observe"
IF=wlan0
AP_IP=192.168.53.1
PORT=5288
# Channel 11 from the known-good 1.0.31 AP recipe. Retries move to 1,
# then 11. From 1.0.43 an empty
# WAA-CHANNEL-<n> file on the USB fixes it (channel_override).
CH=11
CH_FORCED=
# 1.0.44: an empty WAA-EDCA-FAST gives the AP's own best-effort queue the
# channel access hostapd uses by default for the AP's voice queue
# (edca_override).
EDCA=default
# 1.0.58b: an empty WAA-AP-OFDM gives hostapd an OFDM-only rate set
# (rates_override).
RATES=default
# 1.0.60: DSCP CS6 for aap_service's outgoing AA segments (dscp_up; an
# empty WAA-DSCP-OFF skips it) and the opt-in WAA-AAP-TIMEOUTS live patch
# of aap_service's three connection timers (aap_timeouts_apply).
DSCP_CHAIN=0
DSCP_MODS="$WAA_ROOT/lib/modules/3.0.35/kernel/net"
AAP_TMO=off
AAP_TMO_DONE=0
# 1.0.58f: the overlay no longer bind-mounts anything over /etc. Every
# 1.0.58c-e overlay run failed, the unedited control (RUN176) too. attr_mount
# only stages the copies in $AAWL; the shim swaps aap_create_session's XML
# path to the copy of the same name (report: attr_path=override).
# 1.0.58e: an empty WAA-AA-ATTR-COPY binds an unedited copy of the
# attributes XML (control run: does the bind mount alone break the session?).
# 1.0.58d tried chmod 0644 on the copies; moot, since cmu is uid 0. 1.0.58e
# uses cp -p instead.
# 1.0.58c: empty WAA-AA-30FPS / WAA-AA-AAC files overlay an edited
# /etc/aap_system_attributes.xml for the run (attr_mount).
AA_FPS=default
AA_MEDIA=pcm
ATTR_MOUNTED=""
# 1.0.46: an empty WAA-CCA-<hhhh> file on the USB writes that
# rx_cca_threshold to the firmware once the AP is up (cca_override,
# cca_set); CCA_SET_BOOTS is the firmware boot count from just before a
# successful write, compared at cleanup (cca_kept).
CCA_FORCE=
CCA_SET_BOOTS=
# 1.0.52: an empty WAA-FW-MR file on the USB runs the AP on the wl12xx
# multi-role firmware (fw_override, fw_mr_start). FW_VIF is the idle
# second interface that makes the driver choose it.
FW_MR=0
# 1.0.63: an empty WAA-FW-BCN file on the USB boots the AP on a copy of
# wl128x-fw-4-sr.bin with one byte changed (sr file offset 0x19446,
# movw r1,#0x1ff -> #0x1fe at code 0x19438): the AP beacon process no
# longer suspends host data until its beacon is sent (fw-tx-scheduler.md
# lever L1). The copy is bind-mounted over the stock name and loaded by a
# PLT round trip (RUN150's method; the driver caches its firmware until the
# type changes). Cleanup unbinds it and does a second round trip.
FW_BCN_BOUND=0
FW_BCN_PATH=/lib/firmware/ti-connectivity/wl128x-fw-4-sr.bin
FW_VIF=waa1
FW_VIF_MADE=0
CRED="$USB/WAA-STEP3.cred"
SSH_PUB="$USB/WAA-SSH.pub"
# The address the speed test's iperf2 server binds: the AP address.
IPERF_IP=$AP_IP
# The stock sshd already listens on 0.0.0.0:36000 (every probe and step-3
# netstat shows it), so a second sshd there can never bind (car RUN26).
SSHD_PORT=36001
# OpenSSH 5.9p1 re-execs itself per connection and dies at startup unless
# argv[0] is absolute ("sshd re-exec requires execution with an absolute
# path", exit 255, 55 bytes of stderr: car RUN35), so never run it by name.
SSHD="$WAA_ROOT/usr/sbin/sshd"
# 1.0.58: SSH over a USB-Ethernet adapter, opt-in with an empty WAA-ETH-SSH
# next to WAA-SSH.pub (eth_start). The 324A firmware already loads usbnet
# and asix at boot, names asix adapters eth1 (udev 99-usbnet.rules) and runs
# a DHCP-client loop on eth1 that falls back to 192.168.42.1/24
# (start_eth1_dhcp.sh). Our address goes on the alias label <if>:waa, which
# that loop's "ifconfig eth1 ..." calls never match. 192.168.77.0/24 appears
# nowhere in the 324A rootfs. The workspace path is fixed so the hold's stop
# file is /tmp/waa-eth/stop.
ETH_FLAG="$USB/WAA-ETH-SSH"
# These two are used as paths: settings.txt itself stands for "on".
if [ "$SETTINGS_ON" = 1 ]; then flag WAA-ETH-SSH && ETH_FLAG=$SETTINGS || ETH_FLAG=$SETTINGS.off; fi
ETH_IP=192.168.77.1
ETH_DIR="$WAA_ROOT/tmp/waa-eth"
ETH_MODS="$WAA_ROOT/lib/modules/3.0.35/kernel/drivers/net/usb"
ETH_IF= ETH_SSH_PID=
ETH_FW=0 ETH_ALIAS=0 ETH_LINK_UP=0 ETH_READY=0 MADE_ETH_DIR=0
eth_state=off
eth_driver=none
eth_if=none
eth_modules=none
eth_fail=none
eth_ssh=no
eth_secs=none
# 1.1.0: wireless AA over a USB Wi-Fi dongle (RTL8811AU / RTL8821AU,
# Realtek's 8821au driver built for the car's 3.0.35 kernel and its TI
# compat-wireless cfg80211), opt-in with an empty WAA-USB-WIFI. The car has
# one free USB port, so the stick and the dongle take turns in it:
# 1. From the stick (phase A, usbwifi_stage) the script copies itself, the
#    payload, the flags and the credentials to /tmp/waa-usb, starts that copy
#    detached (setsid) and exits. Nothing is held open on the stick.
# 2. The copy (phase B, WAA_USBWIFI_STAGED=1) is a normal run with USB=
#    /tmp/waa-usb, so results go to /tmp/waa-usb/WAA-STEP5C-RUN<n>. After
#    RUN, usbwifi_up loads 8821au.ko, asks for the stick to be swapped for
#    the dongle and runs the AP on the dongle's interface instead of wlan0.
#    The internal wl12xx radio stays down and untouched.
# 3. At the end it waits for the stick to come back and copies the results
#    to it. If that times out, plugging the stick in again before the next
#    power cycle saves them (phase A finds them in /tmp/waa-usb).
# Default band 5 GHz (channel 36, HT40+); an empty WAA-USB-WIFI-24 or a
# WAA-CHANNEL-<1..11> file selects 2.4 GHz. hostapd 2.6 on the car has no
# 802.11ac, so 5 GHz runs as 802.11n.
USBWIFI=0
flag WAA-USB-WIFI && USBWIFI=1
UW_STAGED=${WAA_USBWIFI_STAGED:-0}
UW_STICK=${WAA_STICK_MNT:-}
# The staging and the save run on the car; the shell tests opt in.
UW_FLOW=1
[ "$TEST" = 1 ] && [ "${WAA_TEST_USBWIFI_FLOW:-0}" != 1 ] && UW_FLOW=0
UW_DIR_PATH=/tmp/waa-usb
UW_DIR="$WAA_ROOT$UW_DIR_PATH"
UW_KO=8821au.ko
UW_MOD=8821au
UW_DRV=rtl8821au
# Power save off (AP latency), no USB 3 mode switch (the car is USB 2), LED
# off, US channel plan so 5 GHz channels 36-48 allow an AP without CRDA.
# 1.1.4: rtw_regd_src=0 makes the driver use that plan. Its build default is 1
# (the kernel's rules), and with no CRDA those are the world rules, which
# forbid an AP on every 5 GHz channel: the 1.1.3 car run fell back to 2.4 GHz.
UW_PARAMS="rtw_power_mgnt=0 rtw_ips_mode=0 rtw_led_ctrl=0 rtw_switch_usb_mode=0 rtw_country_code=US rtw_regd_src=0"
UW_BAND=5
UW_IF_WAIT_SECS=${WAA_UW_IF_WAIT_SECS:-300}
# 1.6.5: loaded before Mazda's own Wi-Fi, the dongle must not become wlan0. It
# gets a name of its own, so the order of the two does not matter any more.
UW_OWN_NAME="ifname=waa%d if2name=waa%d"
UW_PRE=0 UW_SEEN=
UW_SAVE_WAIT_SECS=${WAA_UW_SAVE_WAIT_SECS:-600}
UW_SAVED=0 UW_SAVE_FAILS=0 UW_UP=0
MENU_SECS=${WAA_MENU_SECS:-20}
MENU_WAIT_SECS=${WAA_MENU_WAIT_SECS:-240}
# 1.0.59: 30 fps video, opt-in with an empty WAA-FPS-30 (wireless runs
# only). The stock attribute XMLs put <fps> and decoder_additional_depth
# outside <resolution>, so aap_service's parser (aap_get_config_from_xml
# @0x2a8b0) never completes an entry, logs "Mandatory 800x480 resolution was
# missing" and falls back to 800x480, density 160, real density 160, 60 fps,
# PAR 10000, depth 3. The stick writes copies of both files with that same
# entry in the parser's order and fps 30, and the shim hands aap_service the
# copy's path in create (jciAAPA passes the XML path there). /etc is never
# touched. Both stock files are hash-checked first and the copies after.
FPS_FLAG="$USB/WAA-FPS-30"
[ "$SETTINGS_ON" = 0 ] || FPS_FLAG=$SETTINGS
# 1.6.4: video_fps = 60 leaves the car's own 60 fps settings in place.
[ "$SETTINGS_ON:$SET_FPS" != 1:60 ] || FPS_FLAG=$SETTINGS.no-fps30
ATTR_SHA256=bc852037615dcb4e4eb24ab6f30a2e6f817fe00a22a2f767478b25f75b036812
ATTR_UCP_SHA256=6a59ae58b903af4a943dfc2cd94560128b2d42f3d097c8c82d43b5d899c17063
ATTR_FPS_SHA256=d22672ffbeb7533ad085bead2646f25d4267f7f4bd0b9ce64db3b38e8b2d98b7
ATTR_UCP_FPS_SHA256=c950cf6de1bfcd52ae3e2388c721bb828b52f3cd5d0938a466bbde6cdc295f5e
ATTR_FPS_AAC_SHA256=681070f2ff69156eba07da62d762011b13188beba08996a4372f168d99f47e27
ATTR_UCP_FPS_AAC_SHA256=6bc45e2efb874fa9efd2adb34a95c4b4a98f5418848371f5097c99049edc69ac
# 1.0.67: an empty WAA-AA-ADTS sets stream_media to AAC_LC_ADTS_48KHZ_2
# (AAP codec 4) and takes precedence over WAA-AA-AAC. RUN214-218: AAC cut
# the AP's TX dwell from 126-154 ms to 38 ms median but stayed silent.
# aap_service ignores the phone's codec pick (setupCallback @0x477f0 calls
# cc_audio_setup_cb @0x18248, a bare bx lr), so the player keeps the XML's
# codec, and libaap_adplayer's AAC pipeline (appsrc ! aacparse ! beepdec,
# codec 1 and 2) sets no caps and pushes the AudioSpecificConfig as data:
# raw AAC-LC never syncs. cc_audiosink_init maps type 12 to the same
# pipeline as player codec 2, and ADTS frames carry their own headers.
# setupCallback only warns ("AAC_LC_ADTS support is currently not
# available in Media") and returns 0. aap_service also offers a default
# PCM_48KHZ_2 media endpoint, so the phone's developer setting must ask
# for ADTS: "negotiate" picks PCM, which this player cannot play.
ATTR_FPS_ADTS_SHA256=664b76063e2b1cbda4397f2dd4d7c730a9c1622d5ef78afb971daba060a85003
ATTR_UCP_FPS_ADTS_SHA256=39f51f7cdfc8b48a3325a0d9162718210dbd1b13ac56a457fb1b079f14a36d80
FPS_LOG="$WAA_ROOT/tmp/ALLGO_LOG.txt"
FPS30=off FPS_REPORTED=0
fps_b_res=0 fps_b_sensor=0 fps_b_add=0 fps_b_fps=0 fps_b_par=0
LOCK="$WAA_ROOT/tmp/waa-step5c.lock"
OUT= WORK= CONFIG=
STOCK_INO= SHIM_INO= REAL_INO= SHIM_SHA256= DIALOG_PID=
HOSTAPD_PID= DHCP_PID= MON_PID= RED_PID= RESP_PID= SSH_PID= HAPD_MON_PID=
HAPD_MON_STARTS=0
AUDIO_DIAG_PID=
TX_TRACE_PID=
TX_TRACE_STARTED=0
IPERF_PID= IPERF_FILTER_PID=
JOIN_PID=
RESP_LOOP_PID=
DHCP_RESTARTS=0 DHCP_NO_LEASE_SECS=0
LOCKED=0 SHIM_MOUNTED=0 AAPA_RESTARTED=0 BDS_MOUNTED=0 BDS_RESTARTED=0
# The Bluetooth settings this start found: Mazda's, or Open Connect's (stock_files).
BDS_BASE=$BDS_SHA256
IP_SET=0 FW_RULE=0 DHCP_FW_RULE=0 CLOSE_RULE=0 IPV6=none SSH_FW=0 SSH_UP=0 SSH=0 MADE_AAWL=0 MADE_WORK=0
ssh_state=no
ssh_fail=none
ssh_exit=none
ssh_err_bytes=none
RESULT=interrupted
done_ack=none
HOLD_TRIMS=0
MESSAGE="Wireless Android Auto was interrupted."
RECOVERY=not-needed
# Hold text when the session started but never reached CONNECTED. RUN44 and
# RUN48 were pulled at a prompt that said Android Auto should be on screen,
# so the end-of-run report and the restore never ran.
# jci-dialog draws at most 5 lines of 63 characters and silently drops the
# rest, so every dialog text must fit (test-dialog-text.mjs checks literals).
UI_TITLE="WIRELESS ANDROID AUTO MOD"
STALL_TEXT="The phone did not finish connecting.\nPress DONE and wait about a minute\nfor the restore before pulling the stick."

# The USB is mounted without sync on the car, so every record is flushed: the
# last mark on disk must identify the last stage reached if the board resets.
# 1.5.0: not when installed. The records are in RAM then, and a flush is of all the
# car's storage: about 90 of them held up the start while the car was writing too.
flush() { [ "$RESIDENT" = 1 ] || sync; }
kv() { [ -z "$OUT" ] || { printf '%s=%s\n' "$1" "$2" >> "$OUT/report.txt"; flush; }; }
mark() { [ -z "$OUT" ] || { printf '%s %s\n' "$(date +%s)" "$1" >> "$OUT/marks.txt"; flush; }; }
fail() { RESULT=$1; MESSAGE=$2; exit 1; }

close_popup() {
    local pid deadline
    [ -n "$DIALOG_PID" ] || return 0
    pid=$DIALOG_PID
    DIALOG_PID=
    kill "$pid" 2>/dev/null
    # A TERM that never takes effect would hang the wait below forever
    # with the session up, so escalate to KILL after a short grace period.
    deadline=$(($(date +%s) + 5))
    while kill -0 "$pid" 2>/dev/null && [ "$(date +%s)" -lt "$deadline" ]; do
        sleep 1
    done
    kill -s KILL "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
}
popup() {
    [ "$RESIDENT" = 0 ] || [ "${2:-}" = always ] || return 0
    close_popup
    [ -x "$DIALOG" ] || { printf '%s\n' "$1" >&2; return 0; }
    "$DIALOG" --info --title="$UI_TITLE" --text="$1" --no-cancel >/dev/null 2>&1 &
    DIALOG_PID=$!
}
ask() {
    close_popup
    [ -x "$DIALOG" ] || return 1
    timeout -s KILL -t "$WAIT_SECS" "$DIALOG" --confirm --title="$UI_TITLE" \
        --text="$3" --ok-label="$1" --cancel-label="$2" >/dev/null 2>&1
}
# ask with its own timeout: $1 seconds, then ok label, cancel label, text.
ask_for() {
    close_popup
    [ -x "$DIALOG" ] || return 1
    timeout -s KILL -t "$1" "$DIALOG" --confirm --title="$UI_TITLE" \
        --text="$4" --ok-label="$2" --cancel-label="$3" >/dev/null 2>&1
}
# Long-hold variant for the SSH inspection window (30 min on the car).
ask_hold() {
    local rc
    close_popup
    [ -x "$DIALOG" ] || return 1
    hold_begin
    timeout -s KILL -t "$SSH_HOLD_SECS" "$DIALOG" --confirm --title="$UI_TITLE" \
        --text="$3" --ok-label="$1" --cancel-label="$2" >/dev/null 2>&1
    rc=$?
    hold_end
    return "$rc"
}
# 1.1.3, WAA-AA-TOUCH-DRIVING only: the car drops all touches in motion in
# lvds_service (LVDS_GetTouchEvents) while g_SpeedRestrictionConfig is set. It
# is read from nvram once, at that program's start, so clearing the word in the
# running program lifts the lockout for the whole screen until it is put back
# here or the car restarts. Nothing is written to nvram or the car's files.
# Exact stock binary only; the word must read 1 before and as written after.
LVDS_BIN="$WAA_ROOT/jci/lvds/lvds_service"
# LVDS_main renames the process (prctl), so /proc/PID/comm is not the file name.
LVDS_COMM=LVDS_MAIN
LVDS_SHA256=19a56b9e7b9f7399b152dbc7e8bd8de3fa01f154e45e8981becec6e96d3f70eb
LVDS_ADDR=$((0x584cc))
LVDS_PID=
AA_TOUCH_DRIVING=0
lvds_word() {
    dd if="$WAA_ROOT/proc/$1/mem" bs=4 skip=$((LVDS_ADDR / 4)) count=1 2>/dev/null | od -An -tx1 | tr -d ' \n'
}
# $1 pid, $2 = 0 or 1 (little-endian word)
lvds_put() {
    printf "\\00$2\\000\\000\\000" |
        dd of="$WAA_ROOT/proc/$1/mem" bs=4 seek=$((LVDS_ADDR / 4)) count=1 conv=notrunc 2>/dev/null
}
touch_lockout_lift() {
    local pid
    [ "$AA_TOUCH_DRIVING" = 1 ] && [ -z "$LVDS_PID" ] || return 0
    # No touch in Android Auto (the shim refused the XML): nothing to lift it for.
    grep -q '^touch=on$' "$STATUS" 2>/dev/null || { kv touch_lockout touch-off; return 0; }
    pid=$(proc_pid "$LVDS_COMM") || { kv touch_lockout no-service; return 0; }
    grep -q '^00008000-[0-9a-f]* r-xp 00000000 .* /jci/lvds/lvds_service$' "$WAA_ROOT/proc/$pid/maps" 2>/dev/null &&
        [ "$(sha256_of "$LVDS_BIN")" = "$LVDS_SHA256" ] || { kv touch_lockout unknown-binary; return 0; }
    case "$(lvds_word "$pid")" in
        00000000) kv touch_lockout already-off; return 0 ;;
        01000000) ;;
        *) kv touch_lockout unexpected-value; return 0 ;;
    esac
    LVDS_PID=$pid
    lvds_put "$pid" 0
    if [ "$(lvds_word "$pid")" = 00000000 ]; then
        kv touch_lockout lifted
        mark touch-lockout-lifted
    else
        kv touch_lockout write-fail
        touch_lockout_restore
    fi
}
touch_lockout_restore() {
    [ -n "$LVDS_PID" ] || return 0
    # A restarted program has read the stock setting again by itself.
    if [ "$(proc_pid "$LVDS_COMM")" != "$LVDS_PID" ]; then kv touch_lockout_restore restarted
    else
        lvds_put "$LVDS_PID" 1
        if [ "$(lvds_word "$LVDS_PID")" = 01000000 ]; then kv touch_lockout_restore ok
        else kv touch_lockout_restore failed
        fi
    fi
    LVDS_PID=
}
# Connected session: no popup or confirmation over the AA screen.
# The diagnostic workers stop at their own limits; normal cleanup follows.
# 1.1.2: this lasts for the drive. It ends when
#  - the phone has been gone for DROP_SECS (long enough for a Bluetooth
#    toggle or a fuel stop's reconnect),
#  - the USB Wi-Fi dongle has been unplugged for GONE_SECS (then the network
#    is gone and the port is free for the stick), or
#  - QUIET_HOLD_SECS is reached.
# The state comes from the shim's one-line state file. Without it (older shim,
# test double) the capped trail decides: at its 12-line cap the last line may
# be stale, so then only the other two conditions count.
session_is_down() {
    local st= trail
    # Shell builtin: this runs every second for a whole drive.
    [ ! -r "$AAWL/state" ] || read -r st < "$AAWL/state"
    case "$st" in
        000|768) return 0 ;;
        769|770|771) return 1 ;;
    esac
    trail=$(awk '/^trans=[0-9]+-[0-9]+$/ { n++; t = $0 } END { print n + 0, t }' "$STATUS" 2>/dev/null)
    case "$trail" in
        [0-9]\ *-768|[0-9]\ *-0|1[01]\ *-768|1[01]\ *-0) return 0 ;;
    esac
    return 1
}
# /tmp is RAM shared with the car's own programs. hostapd and the log are ours
# (opened for append, so emptying is safe). Called once a minute.
hold_trim_logs() {
    local n
    [ -r "$WORK/hostapd.log" ] || return 0
    n=$(wc -c < "$WORK/hostapd.log")
    case "$n" in ''|*[!0-9]*) return 0 ;; esac
    [ "$n" -gt "$HOLD_LOG_MAX" ] || return 0
    tail -c 262144 "$WORK/hostapd.log" > "$WORK/hostapd.tail" 2>/dev/null &&
        cat "$WORK/hostapd.tail" > "$WORK/hostapd.log"
    rm -f "$WORK/hostapd.tail"
    HOLD_TRIMS=$((HOLD_TRIMS + 1))
}
# 1.1.4, "crash_log = on" in settings.txt: everything else is in /tmp, so a
# reboot of the unit erases it. While a session is up, a separate process keeps
# one small file (under 16 KB, replaced every 5 s) on the car's own data
# partition. A normal end deletes it, so one that is still there at the next
# start means the car rebooted or lost power; it is then moved to the stick.
# Fixed tokens, counters and filtered kernel lines only. No addresses or keys.
CRASH_DIR="$WAA_ROOT/tmp/mnt/data_persist/waa-crash"
CRASH_SECS=5
CRASH_PID=
crash_sample() {
    local up rest p rss thr a=none
    read -r up rest < "$WAA_ROOT/proc/uptime"
    p=$(proc_pid jciAAPA) && a=$(awk '$1 == "VmRSS:" { r = $2 } $1 == "Threads:" { t = $2 } END { print r + 0 "kB/" t + 0 "thr" }' "$WAA_ROOT/proc/$p/status" 2>/dev/null)
    rest=$(awk '$1 == "MemFree:" { f = $2 } $1 == "Cached:" { c = $2 } END { print f + 0 "/" c + 0 }' "$WAA_ROOT/proc/meminfo" 2>/dev/null)
    p=; [ ! -r "$AAWL/state" ] || read -r p < "$AAWL/state"
    read -r thr rss < "$WAA_ROOT/proc/loadavg"
    echo "up=$up ign=$(ign_read) state=$p jciAAPA=$a memfree/cached=$rest load=$thr"
}
# 1.4.2: every change of the session state with its uptime, from the moment the
# phone may connect. The shim's own status file lists each state only once, and
# the samples above are 5 s apart, so a session that dropped at once left no trace.
SESSW_PID=
session_watch_start() {
    [ -n "$OUT" ] || return 0
    ( trap - HUP INT TERM EXIT
      was=none
      while kill -0 "$$" 2>/dev/null && [ -d "$WORK" ]; do
          s=none
          [ ! -r "$AAWL/state" ] || read -r s < "$AAWL/state"
          if [ "$s" != "$was" ]; then
              read -r up rest < "$WAA_ROOT/proc/uptime"
              echo "$up state=$was->$s" >> "$OUT/sessions.txt"
              was=$s
          fi
          sleep 1
      done ) >/dev/null 2>&1 &
    SESSW_PID=$!
}
session_watch_stop() {
    [ -n "$SESSW_PID" ] || return 0
    kill "$SESSW_PID" 2>/dev/null
    wait "$SESSW_PID" 2>/dev/null
    SESSW_PID=
}
# Stops and starts of the car's services after the boot: names and times only.
service_events() {
    awk -F, '$3 == "SM_SERVER_CMD_RUNNING" { on = 1; next } on && $3 ~ /^SM_SVC_CMD_(STOPPED|STARTED)$/ { print $NF, $2, substr($3, 12) }' "$WAA_ROOT/tmp/smevents.txt" 2>/dev/null | tail -n 30
}
crash_write() {
    crash_sample >> "$WORK/crash.trail"
    tail -n 36 "$WORK/crash.trail" > "$WORK/crash.tmp" && mv "$WORK/crash.tmp" "$WORK/crash.trail"
    {
        echo "version=$WAA_STEP5C_VERSION touch=$SET_TOUCH band=$UW_BAND"
        cat "$WORK/crash.trail"
        echo "--- marks"; tail -n 60 "$OUT/marks.txt" 2>/dev/null
        echo "--- sessions"; tail -n 40 "$OUT/sessions.txt" 2>/dev/null
        echo "--- services"; service_events
        echo "--- shim"; tail -n 40 "$STATUS" 2>/dev/null
        echo "--- picture, first events"; grep -hE '^[0-9]+:[0-9]+ (projection|focus_origin|front)' "$AAWL/audio-events" 2>/dev/null | head -n 30
        echo "--- audio"; tail -n 40 "$AAWL/audio-events" 2>/dev/null
        echo "--- kernel"
        dmesg 2>/dev/null | grep -iE 'oops|panic|segfault|unhandled|out of memory|oom|killed process|watchdog|usb .*(disconnect|reset)|8821au.*(error|fail)' |
            grep -viE '([0-9a-f]{2}:){5}[0-9a-f]{2}' | tail -n 20
    } | cut -c1-200 | head -c 16000 > "$CRASH_DIR/last.new" 2>/dev/null &&
        mv "$CRASH_DIR/last.new" "$CRASH_DIR/last.txt" && sync
}
crash_log_start() {
    local n
    [ "$SET_CRASH" = on ] && [ "$USBWIFI" = 1 ] || return 0
    [ -d "${CRASH_DIR%/*}" ] && mkdir -p "$CRASH_DIR" 2>/dev/null || { kv crash_log no-storage; return 0; }
    # Never on nearly full storage: 50 MB must stay free.
    n=${WAA_FREE_KB:-$(df -kP "${CRASH_DIR%/*}" 2>/dev/null | awk 'NR > 1 { v = $4 } END { print v }')}
    case "$n" in ''|*[!0-9]*) n=0 ;; esac
    [ "$n" -ge 51200 ] || { kv crash_log storage-low; rmdir "$CRASH_DIR" 2>/dev/null; return 0; }
    kv crash_log on
    : > "$WORK/crash.trail"
    # Its own process: slow storage must not hold up the session loop.
    ( trap - HUP INT TERM EXIT
      while kill -0 "$$" 2>/dev/null && [ -d "$WORK" ]; do crash_write; sleep "$CRASH_SECS"; done ) >/dev/null 2>&1 &
    CRASH_PID=$!
}
crash_log_stop() {
    [ -n "$CRASH_PID" ] || return 0
    kill "$CRASH_PID" 2>/dev/null
    wait "$CRASH_PID" 2>/dev/null
    CRASH_PID=
    CRASH_KEPT=1
    crash_write
}
# 1.3.1: the file outlives the restore (it used to be deleted just before it,
# and a forced reboot of a blank screen then left nothing). It goes once the
# restore has worked or the results are on the stick.
CRASH_KEPT=0
crash_log_clear() {
    [ "$CRASH_KEPT" = 1 ] || return 0
    CRASH_KEPT=0
    rm -f "$CRASH_DIR/last.txt" "$CRASH_DIR/last.new"
    rmdir "$CRASH_DIR" 2>/dev/null
}
# From the stick, before anything starts: $1 = the stick's folder.
crash_recover() {
    local n=1
    [ -s "$CRASH_DIR/last.txt" ] || return 0
    while [ -e "$1/CRASH-$n.txt" ]; do n=$((n + 1)); [ "$n" -le 99 ] || return 0; done
    mount -o rw,remount "$1" 2>/dev/null
    cp "$CRASH_DIR/last.txt" "$1/CRASH-$n.txt" 2>/dev/null && sync &&
        cmp -s "$CRASH_DIR/last.txt" "$1/CRASH-$n.txt" || return 0
    rm -f "$CRASH_DIR/last.txt" "$CRASH_DIR/last.new"
    rmdir "$CRASH_DIR" 2>/dev/null
}
# 1.3.0: switching the car off cuts the dongle's power while the unit is still
# shutting down. RUN224 took that for an unplugged dongle and restarted jciAAPA
# in the middle of it: it never came back, and the screen was blank when the
# car was switched on again. The signal's meaning is not documented, so its
# value at the start of the run (certainly "on") is the reference.
IGN_FILE="$WAA_ROOT/sys/class/gpio/CAN_Ignition_Status/value"
IGN_ON=
IGN_SETTLE_SECS=${WAA_IGN_SETTLE_SECS:-30}
IGN_CHECK_SECS=${WAA_IGN_CHECK_SECS:-10}
ign_read() { local v=; [ ! -r "$IGN_FILE" ] || read -r v < "$IGN_FILE"; case "$v" in 0|1) printf %s "$v" ;; esac; }
# Before any car service is restarted at the end: wait until the ignition has
# been on for a while. If the car stays off, the unit loses power right here
# with its services untouched, and starts normally next time.
ignition_wait() {
    local ok=0 need=$IGN_CHECK_SECS off=0
    [ "$UW_UP" = 1 ] && [ ! -e "$WAA_ROOT/sys/class/net/$IF" ] || return 0
    [ "$AAPA_RESTARTED" = 1 ] || [ "$BDS_RESTARTED" = 1 ] || return 0
    if [ -z "$IGN_ON" ]; then
        # No signal: give a car that is switching off the time to do so.
        kv ignition_end unknown
        sleep $((IGN_CHECK_SECS * 9))
        return 0
    fi
    while [ "$ok" -lt "$need" ]; do
        if [ "$(ign_read)" = "$IGN_ON" ]; then ok=$((ok + 1))
        else
            [ "$off" = 1 ] || mark ignition-off
            off=1 ok=0 need=$IGN_SETTLE_SECS
        fi
        sleep 1
    done
    if [ "$off" = 1 ]; then mark ignition-on-again; kv ignition_end was-off
    else kv ignition_end on
    fi
}
# 1.3.1: Mazda's Android Auto screen is a transparent page over the video. A
# wireless session that ends never takes it down: jciAAPA only reports a lost
# device for USB (session state 0), so without video the screen stayed black
# with nothing but Mazda's own notices on it. This sends the signal a USB
# unplug sends; Mazda's interface then leaves that screen, from any other
# screen it does nothing. It also works when jciAAPA itself is gone.
HMI_BUS=unix:path=/tmp/dbus_hmi_socket
AA_LEFT=0
aa_screen_leave() {
    local st=sent
    DBUS_SESSION_BUS_ADDRESS="$HMI_BUS" timeout -s KILL -t 5 dbus-send --session --type=signal \
        /com/jci/aapa com.jci.aapa.NotifyDeviceConnection boolean:false >/dev/null 2>&1 || st=failed
    [ "$AA_LEFT" = 1 ] || kv aa_screen_leave "$st"
    AA_LEFT=1
    mark "aa-screen-leave-$st"
    video_unlock_soon
}
# 1.3.2: the car's video player refuses to play while Mazda's video control
# has it locked: StopVideo locks it when the Android Auto screen is left, and
# only opening that screen (NotifyEnable) unlocks it. Wireless, Mazda opens it
# once video runs, so after a reconnect both waited: music, no picture. While
# no phone is connected the lock is undone every few seconds, which is also the
# player's state after a boot. Mazda's own start rule is kept: only when the
# reverse signal reads 1 (not in reverse), so the camera is never covered.
# 1.3.3: leaving the screen (aa_screen_leave) makes Mazda lock the player again a
# moment later, and a phone that is back within 3 s was missed (car, 2026-12-23:
# unlocked 516, left 520, phone 523, no picture). So a request file makes the loop
# unlock every second for UNLOCK_BURST rounds, phone there or not. It is made
# after every leave and when the phone asks for the Wi-Fi details.
UNLOCK_PID= UNLOCK_SECS=${WAA_UNLOCK_SECS:-3} UNLOCK_BURST=${WAA_UNLOCK_BURST:-10}
video_unlock_soon() { [ -z "$WORK" ] || [ ! -d "$WORK" ] || : > "$WORK/unlock-now"; }
video_unlock() {
    local rev=
    read -r rev < "$WAA_ROOT/sys/class/gpio/Reverse/value" 2>/dev/null
    [ "$rev" = 1 ] || return 2
    DBUS_SESSION_BUS_ADDRESS="$HMI_BUS" timeout -s KILL -t 5 dbus-send --session --print-reply --reply-timeout=2000 \
        --dest=com.jci.AAPVIDEO /com/jci/AAPVIDEO com.jci.AAPVIDEO.NotifyEnable >/dev/null 2>&1
}
# Its own process: a slow bus must not hold up the session loop. Marks only
# changes: ok, failed (no answer) or reverse, and the first one of each wait.
video_unlock_loop() {
    local last= now burst=0 n
    while kill -0 "$$" 2>/dev/null && [ -d "$WORK" ]; do
        # The second one comes from the library when no picture arrives.
        if [ -e "$WORK/unlock-now" ] || [ -e "$AAWL/unlock-now" ]; then
            rm -f "$WORK/unlock-now" "$AAWL/unlock-now"
            burst=$UNLOCK_BURST last=
        fi
        if [ "$burst" -gt 0 ] || session_is_down; then
            video_unlock
            case $? in 0) now=ok ;; 2) now=reverse ;; *) now=failed ;; esac
            [ "$now" = "$last" ] || mark "video-unlock-$now"
            last=$now
        else
            last=
        fi
        if [ "$burst" -gt 0 ]; then
            burst=$((burst - 1))
            sleep 1
        else
            # A request must not wait for the end of the pause.
            n=0
            while [ "$n" -lt "$UNLOCK_SECS" ] && [ ! -e "$WORK/unlock-now" ] && [ ! -e "$AAWL/unlock-now" ]; do
                sleep 1
                n=$((n + 1))
            done
        fi
    done
}
video_unlock_start() {
    [ "$USBWIFI" = 1 ] && [ -z "$UNLOCK_PID" ] || return 0
    ( trap - HUP INT TERM EXIT; video_unlock_loop ) >/dev/null 2>&1 &
    UNLOCK_PID=$!
}
video_unlock_stop() {
    [ -n "$UNLOCK_PID" ] || return 0
    kill "$UNLOCK_PID" 2>/dev/null
    wait "$UNLOCK_PID" 2>/dev/null
    UNLOCK_PID=
}
# 1.3.1: the dongle loses its power with the car, but the unit often keeps
# running and the car is on again seconds later. Up to 1.3.0 that ended the
# session and restarted jciAAPA, a restart that failed in 3 of 6 logged runs
# and left Android Auto dead until a reboot. Now everything stays as it is and
# only the Wi-Fi network is started again when the dongle is back; the phone
# then reconnects by itself. Only a dongle that stays away ends the session.
DONGLE_GONE=0
DONGLE_RETURNS=0
IF_INDEX=
# Installed, a longer wait: the restore restarts the car's services.
if [ "$RESIDENT" = 1 ]; then RETURN_SECS=${WAA_RETURN_SECS:-120}; else RETURN_SECS=${WAA_RETURN_SECS:-15}; fi
if_index() { local v=; [ ! -r "$WAA_ROOT/sys/class/net/$IF/ifindex" ] || read -r v < "$WAA_ROOT/sys/class/net/$IF/ifindex"; IF_NOW=$v; }
# Called every second. A dongle that was away for less than GONE_SECS comes
# back as a new interface: the old network is gone with the old one.
dongle_lost() {
    [ "$USBWIFI" = 1 ] && [ "$UW_FLOW" = 1 ] || return 1
    if_index
    if [ -n "$IF_NOW" ]; then
        DONGLE_GONE=0
        [ -n "$IF_INDEX" ] || IF_INDEX=$IF_NOW
        [ "$IF_NOW" != "$IF_INDEX" ]
    elif [ -e "$WAA_ROOT/sys/class/net/$IF" ]; then
        DONGLE_GONE=0
        return 1
    else
        DONGLE_GONE=$((DONGLE_GONE + 1))
        [ "$DONGLE_GONE" -ge "$GONE_SECS" ]
    fi
}
# Any stick with this mod in the port: the user swapped the dongle for it.
stick_in_port() {
    local dev mnt rest
    while read -r dev mnt rest; do
        case "$mnt" in /tmp/mnt/sd*) [ ! -f "$WAA_ROOT$mnt/PAYLOAD.SHA256" ] || return 0 ;; esac
    done < "$WAA_ROOT/proc/mounts"
    return 1
}
# Mazda turns IPv6 off on wlan0, and Android Auto does not use it here. A new
# interface starts with it on, so this runs before every start of the network.
ipv6_off() {
    local f="$WAA_ROOT/proc/sys/net/ipv6/conf/$IF/disable_ipv6"
    [ -e "$f" ] || { IPV6=none; return 0; }
    echo 1 > "$f" 2>/dev/null
    if [ "$(cat "$f" 2>/dev/null)" = 1 ]; then IPV6=off; else IPV6=on; fi
}
# The access point again, on the new interface, with the same settings.
ap_resume() {
    local i=0 mac
    sleep "$SETTLE_SECS"
    mac=$(cat "$WAA_ROOT/sys/class/net/$IF/address" 2>/dev/null)
    [ -n "$mac" ] || return 1
    printf 'ssid=%s\nkey=%s\nbssid=%s\n' "$SSID" "$PSK" "$mac" > "$WORK/responder.next" &&
        mv "$WORK/responder.next" "$WORK/responder.conf" || return 1
    ap_stop_procs
    if_index
    IF_INDEX=$IF_NOW
    ifconfig "$IF" down >/dev/null 2>&1
    ipv6_off
    rm -rf "$WORK/hostapd.ctrl"
    hostapd -d -t "$WORK/hostapd.conf" >> "$WORK/hostapd.log" 2>&1 &
    HOSTAPD_PID=$!
    while ! timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null | grep -q '^state=ENABLED'; do
        i=$((i + 1))
        [ "$i" -lt "$READY_SECS" ] && kill -0 "$HOSTAPD_PID" 2>/dev/null || return 1
        sleep 1
    done
    ifconfig "$IF" "$AP_IP" netmask 255.255.255.0 up >/dev/null 2>&1 || return 1
    udhcpd "$WORK/udhcpd.conf" >/dev/null 2>&1
    DHCP_PID=$(dhcp_pid || echo "")
    [ -n "$DHCP_PID" ] || return 1
    HAPD_MON_STARTS=0
    hapd_mon_ensure
}
ap_stop_procs() {
    hapd_mon_stop
    [ -z "$DHCP_PID" ] || { stop_pid "$DHCP_PID" udhcpd; DHCP_PID=; }
    [ -z "$HOSTAPD_PID" ] || { stop_pid "$HOSTAPD_PID" hostapd; HOSTAPD_PID=; }
}
# Installed: pulled out is not a crash, so boot.sh must not count this start as one
# if the car is switched off now.
no_crash() { [ "$RESIDENT" = 0 ] || rm -f "$RESIDENT_DIR/attempt"; }
# Returns 0 once the network is up again, 1 when the dongle is really gone.
dongle_wait() {
    local n=0 off=0 limit=$RETURN_SECS tries=0
    mark dongle-lost
    no_crash
    aa_screen_leave
    ap_stop_procs
    [ -n "$IGN_ON" ] || limit=$((RETURN_SECS + IGN_CHECK_SECS * 9))
    while [ "$n" -lt "$limit" ]; do
        # Without jciAAPA there is nothing to reconnect to.
        [ "$(proc_pid "$AAPA")" = "$NEW_PID" ] || { mark aapa-gone; break; }
        if_index
        if [ -n "$IF_NOW" ]; then
            tries=$((tries + 1))
            mark dongle-back
            if ap_resume; then
                DONGLE_GONE=0
                DONGLE_RETURNS=$((DONGLE_RETURNS + 1))
                # Mazda may have brought the last screen back with the car.
                aa_screen_leave
                mark ap-resumed
                return 0
            fi
            mark ap-resume-failed
            [ "$tries" -lt 5 ] || break
        fi
        if [ -n "$IGN_ON" ] && [ "$(ign_read)" != "$IGN_ON" ]; then
            # Off: the power goes any moment, or the car comes back on.
            [ "$off" = 1 ] || mark ignition-off
            off=1 n=0
        else
            if [ "$off" = 1 ]; then
                off=0 n=0
                [ "$limit" -ge $((IGN_SETTLE_SECS * 2)) ] || limit=$((IGN_SETTLE_SECS * 2))
                mark ignition-on-again
                aa_screen_leave
            fi
            n=$((n + 1))
            [ "$n" -lt "$IGN_CHECK_SECS" ] || ! stick_in_port || break
        fi
        sleep 1
    done
    return 1
}
# 1.6.1: the library has asked the phone three times to start its video again and
# no picture came. Then the network is started again, as after the car was
# switched off and on: the phone reconnects by itself and starts from nothing.
# Twice at most, so that a real fault does not end in a circle.
PICTURE_RETRIES=0
picture_check() {
    [ -e "$AAWL/picture-failed" ] || return 0
    rm -f "$AAWL/picture-failed"
    [ "$PICTURE_RETRIES" -lt 2 ] && ! session_is_down && ! dongle_lost || return 0
    PICTURE_RETRIES=$((PICTURE_RETRIES + 1))
    mark picture-reconnect
    ap_stop_procs
    aa_screen_leave
    ap_resume || mark ap-resume-failed
    video_unlock_soon
}
quiet_hold() {
    local i=0 down=0 was=up drops=0
    HOLD_TRIMS=0
    close_popup
    hold_begin
    kv viewing_secs "$QUIET_HOLD_SECS"
    mark viewing-start
    bca_kick_check
    kit_save
    touch_lockout_lift
    crash_log_start
    done_ack=timer
    while [ "$RESIDENT" = 1 ] || [ "$i" -lt "$QUIET_HOLD_SECS" ]; do
        sleep 1
        i=$((i + 1))
        if session_is_down; then
            down=$((down + 1))
            [ "$was" = down ] || drops=$((drops + 1))
            was=down
            # Installed, the wait for the phone can last all day: Mazda's
            # touch lockout is only lifted while Android Auto is there.
            [ "$RESIDENT" = 0 ] || [ "$down" != 10 ] || touch_lockout_restore
            # The phone is gone: do not leave its empty screen up.
            [ "$down" != 10 ] || aa_screen_leave
        else
            [ "$was" = up ] || touch_lockout_lift
            down=0
            was=up
        fi
        picture_check
        if dongle_lost; then
            # Mazda's touch lockout is back on while there is no session.
            touch_lockout_restore
            if ! dongle_wait; then
                done_ack=dongle-out
                mark dongle-removed
                break
            fi
            down=1 was=down
        fi
        if [ "$RESIDENT" = 1 ]; then
            if [ $((i % 60)) -eq 0 ] && [ "$(proc_pid "$AAPA")" != "$NEW_PID" ]; then
                stable=no
                done_ack=aapa-restarted
                mark aapa-restarted
                break
            fi
        elif [ "$down" -ge "$DROP_SECS" ]; then
            done_ack=dropped
            mark session-dropped
            break
        fi
        [ $((i % 60)) -ne 0 ] || hold_trim_logs
    done
    touch_lockout_restore
    kv dongle_returns "$DONGLE_RETURNS"
    kv viewed_secs "$i"
    kv hold_drops "$(cap999 "$drops")"
    kv hold_log_trims "$(cap999 "$HOLD_TRIMS")"
    mark viewing-end
    hold_end
}
# Failed connection: hold a DONE prompt with a long timeout before
# the restore ends the session. Used both without SSH and when the SSH
# hold failed to start: a failed inspection must never cut the run short
# (car RUN30 restored 3 s after connect because this hold was skipped).
ask_done_hold() {
    local rc
    if [ "$sess_connected" = yes ] || [ "$RESIDENT" = 1 ]; then
        quiet_hold
        return
    fi
    hold_begin
    ask DONE RESTORE "$STALL_TEXT"
    rc=$?
    hold_end
    if [ "$rc" = 0 ]; then
        done_ack=done
    else
        done_ack=restore
    fi
}
# Saturating integer for the report: non-integers become none, magnitudes
# above 999 stay 999 (documented as "at least"), so no 4-digit run can
# ever reach the report. Handles negative dBm readings too.
cap999() {
    local v="$1"
    case "$v" in ''|-) printf 'none'; return 0 ;; esac
    v=${v#-}
    case "$v" in ''|*[!0-9]*) printf 'none'; return 0 ;; esac
    if [ "$1" -gt 999 ] 2>/dev/null; then printf '999'
    elif [ "$1" -lt -999 ] 2>/dev/null; then printf '%s' '-999'
    else printf '%s' "$1"; fi
}
# All arguments are non-empty digit runs.
allnum() {
    local v
    [ $# -gt 0 ] || return 1
    for v in "$@"; do case "$v" in ''|*[!0-9]*) return 1 ;; esac; done
}
# One `iw dev wlan0 station dump` snapshot into $1 (st/sig/rx/tx/retries/
# failed lines). First associated station only; anything missing stays
# empty (cap999 reports it as none). MACs are never extracted. st says
# whether the driver answered with a station (ok), answered with none
# (empty), was killed after 2 s (timeout) or failed (error): RUN91-93 could
# not tell a hung driver from a missing station.
iw_snapshot() {
    local out="$1" dump rc st
    dump=$(timeout -s KILL -t 2 iw dev "$IF" station dump 2>/dev/null)
    rc=$?
    if [ "$rc" != 0 ]; then
        case "$rc" in 124|137|143) st=timeout ;; *) st=error ;; esac
    elif printf '%s\n' "$dump" | grep -q '^Station '; then st=ok
    else st=empty
    fi
    {
        printf 'st=%s\n' "$st"
        printf 'sig=%s\n' "$(printf '%s\n' "$dump" | sed -n 's/^[[:space:]]*signal[^:]*:[[:space:]]*\(-\?[0-9][0-9]*\) dBm.*/\1/p' | head -n 1)"
        printf 'rx=%s\n' "$(printf '%s\n' "$dump" | sed -n 's/^[[:space:]]*rx packets:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -n 1)"
        printf 'tx=%s\n' "$(printf '%s\n' "$dump" | sed -n 's/^[[:space:]]*tx packets:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -n 1)"
        printf 'retries=%s\n' "$(printf '%s\n' "$dump" | sed -n 's/^[[:space:]]*tx retries:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -n 1)"
        printf 'failed=%s\n' "$(printf '%s\n' "$dump" | sed -n 's/^[[:space:]]*tx failed:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -n 1)"
    } > "$out" 2>/dev/null
}
# Overall CPU snapshot into $1 ("total idle" jiffies from /proc/stat).
snap_cpu() {
    awk 'NR==1 && $1=="cpu" { print ($2+$3+$4+$5+$6+$7+$8) " " ($5+$6); exit }' \
        "$WAA_ROOT/proc/stat" 2>/dev/null > "$1"
}
# aap_service CPU snapshot into $1 ("utime stime epoch"); empty when the
# process is gone. USER_HZ is 100 on this kernel, so jiffy math below holds.
# Pure shell (no set/awk): strip "pid (comm)" then 11 fields to land on
# utime (field 14); the pid came from an exact comm match, so no parens
# inside can misalign the strip.
snap_svc() {
    local out="$1" pid line rest ut st
    pid=$(proc_pid aap_service) || return 1
    line=$(cat "$WAA_ROOT/proc/$pid/stat" 2>/dev/null) || return 1
    rest=${line##*) }
    rest=${rest#* * * * * * * * * * * }
    ut=${rest%% *}
    allnum "$ut" || return 1
    rest=${rest#* }
    st=${rest%% *}
    allnum "$st" || return 1
    printf '%s %s %s\n' "$ut" "$st" "$(date +%s)" > "$out" 2>/dev/null
}
val_of() {
    sed -n "s/^$2=//p" "$1" 2>/dev/null | head -n 1
}
# Counter delta $3 between snapshot files $1 (before) and $2 (after);
# empty when either side is missing, clamped at 0 on reset. Plain
# arithmetic only: this BusyBox ash rejects 10# base prefixes.
delta_of() {
    local a b
    a=$(val_of "$1" "$3"); b=$(val_of "$2" "$3")
    case "$a" in ''|*[!0-9]*) printf ''; return 0 ;; esac
    case "$b" in ''|*[!0-9]*) printf ''; return 0 ;; esac
    if [ "$b" -lt "$a" ] 2>/dev/null; then printf '0'; else printf '%s' "$((b - a))"; fi
}
# Link + CPU snapshots bracket each viewing hold (SSH or DONE). The bounded
# background playback sampler also observes the link while the dialog blocks.
hold_begin() {
    iw_snapshot "$WORK/hold_iw0"
    snap_cpu "$WORK/hold_cpu0"
    snap_svc "$WORK/hold_svc0" || true
    # Written now, not at hold end: a stick pulled during the hold
    # (RUN44, RUN48) still has the signal the session started on.
    kv wifi_signal_a "$(cap999 "$(val_of "$WORK/hold_iw0" sig)")"
    audio_diag_start
}
hold_end() {
    local sb t0 i0 t1 i1 u0 s0 e0 u1 s1 e1 dt di el dj
    audio_diag_stop
    iw_snapshot "$WORK/hold_iw1"
    snap_cpu "$WORK/hold_cpu1"
    snap_svc "$WORK/hold_svc1" || true
    sb=$(val_of "$WORK/hold_iw1" sig)
    kv wifi_signal_b "$(cap999 "$sb")"
    kv wifi_tx_retries "$(cap999 "$(delta_of "$WORK/hold_iw0" "$WORK/hold_iw1" retries)")"
    kv wifi_tx_failed "$(cap999 "$(delta_of "$WORK/hold_iw0" "$WORK/hold_iw1" failed)")"
    read -r t0 i0 < "$WORK/hold_cpu0" 2>/dev/null
    read -r t1 i1 < "$WORK/hold_cpu1" 2>/dev/null
    if ! allnum "$t0" "$i0" "$t1" "$i1"; then kv cpu_hold_pct none
    else
        dt=$((t1 - t0)); di=$((i1 - i0))
        if [ "$dt" -le 0 ] 2>/dev/null; then kv cpu_hold_pct 0
        else kv cpu_hold_pct "$(cap999 "$(( (dt - di) * 100 / dt ))")"; fi
    fi
    read -r u0 s0 e0 < "$WORK/hold_svc0" 2>/dev/null
    read -r u1 s1 e1 < "$WORK/hold_svc1" 2>/dev/null
    if ! allnum "$u0" "$s0" "$e0" "$u1" "$s1" "$e1"; then kv svc_cpu_pct none
    else
        el=$((e1 - e0)); dj=$((u1 - u0 + s1 - s0))
        if [ "$el" -le 0 ] 2>/dev/null; then kv svc_cpu_pct 0
        else kv svc_cpu_pct "$(cap999 "$(( dj * 100 / (el * 100) ))")"; fi
    fi
}
sha256_of() {
    local value
    value=$(openssl dgst -sha256 "$1" 2>/dev/null) || return 1
    printf '%s\n' "${value##* }"
}
# 1.5.0: many files with one openssl: starting it once per file took seconds while
# the car was starting up. Prints one hash a line, in the order given.
sha256_list() { openssl dgst -sha256 "$@" 2>/dev/null | sed 's/^.*)= *//'; }
# Our own DHCP server, never one that the car or another mod runs.
dhcp_pid() {
    local p
    for p in $(pidof udhcpd 2>/dev/null); do
        case "$p" in ''|*[!0-9]*) continue ;; esac
        tr '\0' '\n' 2>/dev/null < "$WAA_ROOT/proc/$p/cmdline" | grep -qF "$WORK/udhcpd.conf" && { printf '%s\n' "$p"; return 0; }
    done
    return 1
}
inode_of() { stat -c %i "$1" 2>/dev/null; }
firmware() {
    local ini="$WAA_ROOT/jci/version.ini" ver patch
    [ -r "$ini" ] || return 1
    ver=$(grep '^JCI_SW_VER=' "$ini" | cut -d'"' -f2 | tr -d '\r' | tr '[:lower:]' '[:upper:]')
    ver=${ver##*_}
    patch=$(grep '^JCI_SW_VER_PATCH=' "$ini" | cut -d'"' -f2 | tr -d '\r' | tr '[:lower:]' '[:upper:]')
    case "$ver" in *"$patch") ;; *) ver="$ver$patch" ;; esac
    [ -n "$ver" ] || return 1
    printf '%s\n' "$ver"
}
is_wcp() {
    local a b
    a=$(cat "$WAA_ROOT/sys/class/gpio/DI_TP1056/value" 2>/dev/null)
    b=$(cat "$WAA_ROOT/sys/class/gpio/DI_TP1029/value" 2>/dev/null)
    case "$a:$b" in 0:1|1:0|1:1) return 0 ;; esac
    ps 2>/dev/null | grep -q '[s]m_WCP\.conf'
}
verify_layout() {
    local rel expected want= got
    set --
    for rel in bds/bds lib/libjcibds-interface-common.so lib/libjcibds-interface-dbus.so lib/libjcibdsdbusservice.so; do
        case "$rel" in
            bds/bds) expected=3afd74c7385023ad97855bc75c259c06c64e4e3d6f237bdc8214568ad66a9198 ;;
            lib/libjcibds-interface-common.so) expected=d4c8de0962470674648ad4eb369a31d72e939a06785850c19944a0907cc979f6 ;;
            lib/libjcibds-interface-dbus.so) expected=3236aed7089ef9210e2fe66a9b5d44937144d4ffe8215fb0eb03fc4f25c9e4aa ;;
            lib/libjcibdsdbusservice.so) expected=71b8956f7b61269a6ee1705e1b16fe66db540e23808d290ae0057b4bd4a6649d ;;
        esac
        want="$want $expected"
        set -- "$@" "$WAA_ROOT/jci/$rel"
    done
    got=$(sha256_list "$@")
    # Unquoted: the hashes one after the other, whatever separates them.
    # shellcheck disable=SC2086
    [ "$(echo $got)" = "$(echo $want)" ]
}
verify_payload() {
    local expected rel extra got want= count=0 seen='|'
    set --
    [ -f "$USB/PAYLOAD.SHA256" ] && [ ! -L "$USB/PAYLOAD.SHA256" ] || return 1
    while read -r expected rel extra; do
        [ -z "$extra" ] || return 1
        case "$rel" in
            install-patches.sh|aawl-shim.so|aac-hook.bin|pty-watch.awk|throughput-watch.awk|tx-trace.sh|tx-trace.awk|join-watch|wl-cca|waa-handshake|TOUCHTUNE.ID|LAUNCHER.NAME|jci-autoupdate|8821au.ko|boot.sh|rescue.sh|resident.sh|stage_gap2.hooked.sh|usb-ids.txt|early.sh|stage_2.hooked.sh) ;;
            *) return 1 ;;
        esac
        case "$seen" in *"|$rel|"*) return 1 ;; esac
        seen="$seen$rel|"
        [ "${#expected}" = 64 ] || return 1
        case "$expected" in *[!0-9a-f]*) return 1 ;; esac
        [ -f "$USB/$rel" ] && [ ! -L "$USB/$rel" ] || return 1
        want="$want $expected"
        set -- "$@" "$USB/$rel"
        [ "$rel" = aawl-shim.so ] && SHIM_SHA256=$expected
        count=$((count + 1))
    done < "$USB/PAYLOAD.SHA256"
    # 21 with the dongle driver, which WAA-USB-WIFI requires, and the
    # permanent install's seven files.
    case "$seen" in *'|8821au.ko|'*) [ "$count" = 21 ] || return 1 ;;
        *) [ "$count" = 13 ] && [ "$USBWIFI" = 0 ] || return 1 ;; esac
    got=$(sha256_list "$@")
    # shellcheck disable=SC2086
    [ "$(echo $got)" = "$(echo $want)" ] || return 1
    [ -n "$SHIM_SHA256" ]
}
# --- Open Connect's wireless Android Auto on the built-in radio ---
# (github.com/aeharding/open-connect) With the dongle in the port this mod does
# the wireless; without it nothing of this runs and Open Connect does. Its library
# inside jciAAPA looks once, when jciAAPA starts, for a flag that Open Connect
# writes to RAM at every start of the car. So the flag is put aside before jciAAPA
# starts (early.sh) or is restarted (oc_take), and put back before the restart
# that ends our session (oc_give). Nothing of Open Connect's on the car's storage
# is touched, and the next start of the car is its own again.
OC_RAM="$WAA_ROOT/tmp/open-connect/feature"
OC_FLAG="$OC_RAM/aa-wireless.on"
OC_HELD="$WAA_ROOT/tmp/waa-oc-wireless.on"
OC_TAKEN=0
oc_wireless() { [ -e "$OC_FLAG" ] || [ -e "$OC_HELD" ]; }
# Its wireless CarPlay keeps the built-in radio's own network up all the time.
oc_carplay() { [ -e "$OC_RAM/wireless.on" ]; }
# Its Bluetooth settings are Mazda's with two changes: the same service 15 as ours
# and the role switch. $1 without them, and without our line, on standard output.
bds_plain() {
    sed -e '/<serialPort id="15" name="AA" /d' -e '/<serialPort id="15" name="Android Auto Wireless" /d' "$1" |
        if [ "$(sha256_of "$1")" = "$BDS_BASE" ] && [ "$BDS_BASE" != "$BDS_SHA256" ]; then
            sed 's/enableRoleSwitch="true"/enableRoleSwitch="false"/'
        else cat
        fi
}
# Takes over its settings as what this start found, if they are what they should be.
bds_base() {
    BDS_BASE=$(sha256_of "$TARGET")
    [ "$BDS_BASE" != "$BDS_SHA256" ] || return 0
    [ "$(bds_plain "$TARGET" | openssl dgst -sha256 2>/dev/null | sed 's/.* //')" = "$BDS_SHA256" ] || return 1
    kv bds_base open-connect
}
# Its network on the built-in radio is not used now: off, as Mazda does it too.
# It asks for it again when it is back. Not a condition for ours, which has an
# interface of its own.
oc_ap_off() {
    local n=0
    first_pid hostapd >/dev/null || { kv open_connect_ap none; return 0; }
    ! oc_carplay || { kv open_connect_ap carplay; return 0; }
    DBUS_SESSION_BUS_ADDRESS="$SERVICE_BUS" timeout -s KILL -t 5 dbus-send --session --type=method_call \
        --dest=com.jci.blm_nms /com/jci/blm_nms com.jci.blm_nms.WIFI_SetMode int32:100 int32:0 >/dev/null 2>&1
    while first_pid hostapd >/dev/null; do
        [ "$n" -lt "$OC_AP_SECS" ] || { kv open_connect_ap on; return 0; }
        sleep 1
        n=$((n + 1))
    done
    kv open_connect_ap off
}
OC_AP_SECS=${WAA_OC_AP_SECS:-6}
# The dongle came in, or was too late for the early start, while Open Connect's
# wireless was already running: jciAAPA has to start once more without it, before
# Bluetooth is touched. Otherwise both would answer the phone.
oc_take() {
    [ -e "$OC_FLAG" ] || return 0
    services_settled
    # Needed for the way back, whatever happens from here on.
    [ "$SHIM_MOUNTED" = 1 ] || STOCK_INO=$(inode_of "$LIB")
    mark oc-take
    mv "$OC_FLAG" "$OC_HELD" || fail open-connect "Could not pause Open Connect's wireless."
    OC_TAKEN=1
    AAPA_RESTARTED=1
    restart_aapa || kv open_connect_restart late
    AAPA_PID=$(wait_aapa "$AAPA_PID") || fail aapa-not-ready "Android Auto did not come back without Open Connect's wireless."
    kv open_connect taken-over
    mark oc-taken
}
oc_give() {
    [ -e "$OC_HELD" ] || return 0
    [ -d "$OC_RAM" ] && mv "$OC_HELD" "$OC_FLAG" && { kv open_connect_back yes; return 0; }
    kv open_connect_back no
}
# Process name to PID via /proc/N/comm, using the shell's read (no fork per PID).
proc_pid() {
    local d name
    for d in "$WAA_ROOT"/proc/[0-9]*; do
        [ -r "$d/comm" ] || continue
        read -r name < "$d/comm" 2>/dev/null || continue
        [ "$name" = "$1" ] && { printf '%s\n' "${d##*/}"; return 0; }
    done
    return 1
}
first_pid() {
    local ids
    ids=$(pidof "$1" 2>/dev/null) || return 1
    case "$ids" in ''|*[!0-9' ']*) return 1 ;; esac
    printf '%s\n' "${ids%% *}"
}
# Inode of the /usr/lib/libaap_interface.so a process has mapped (maps column 5).
mapped_ino() {
    awk '$6 ~ /\/libaap_interface\.so$/ { print $5; exit }' "$WAA_ROOT/proc/$1/maps" 2>/dev/null
}
# Inode of the stock copy the shim dlopen()ed, if mapped.
mapped_real_ino() {
    awk -v p="$AAWL_PATH/libaap_interface.real.so" '$6 == p { print $5; exit }' \
        "$WAA_ROOT/proc/$1/maps" 2>/dev/null
}
uid_of() { awk '$1 == "Uid:" { print $2; exit }' "$WAA_ROOT/proc/$1/status" 2>/dev/null; }
on_bus() {
    DBUS_SESSION_BUS_ADDRESS="$SERVICE_BUS" timeout -s KILL -t 5 dbus-send \
        --session --print-reply --reply-timeout=3000 --dest=org.freedesktop.DBus \
        /org/freedesktop/DBus org.freedesktop.DBus.ListNames 2>/dev/null |
        grep -q "string \"$1\""
}
# The projection request is made inside jciAAPA by the shim (video_proj).
# RUN46 delivered MDSettingModeData and the screen stayed blank, so this
# stick no longer sends that message. hmi_mode and hmi_dbus stay none.
session_trail() {
    local trail
    trail=$(grep -E '^trans=[0-9]+-[0-9]+$' "$STATUS" 2>/dev/null | sed 's/^trans=//' | tr '\n' '-' 2>/dev/null)
    trail=${trail%-}
    case "$trail" in ''|*[!0-9-]*) trail=none ;; esac
    printf '%s' "$trail"
}
# Disconnect reasons in arrival order: the shim logs drop=<from>:<code> for
# each DISCONNECTED after a known state (code is the AAP_SessionInfo +4
# word, -99..999 or "other"). Strict format only.
drop_trail() {
    local t
    t=$(grep -E '^drop=(0|76[89]|77[01]):(-?[0-9]{1,3}|other)$' "$STATUS" 2>/dev/null |
        sed 's/^drop=//' | tr '\n' ',' 2>/dev/null)
    t=${t%,}
    case "$t" in ''|*[!0-9a-z:,-]*) t=none ;; esac
    printf '%s' "$t"
}
# Reason names from the SDK test tool's get_reason table (aapsdk_interface_test).
drop_name() {
    case "$1" in
        0) printf success ;;
        -1) printf failure ;;
        1) printf bye-user-exit ;;
        3) printf bye-unsupported ;;
        5) printf bye-supported ;;
        271) printf md-stopped ;;
        274) printf ssl-auth ;;
        275) printf framing ;;
        276) printf unknown-error ;;
        280) printf transport-rw ;;
        289) printf switch-ok ;;
        290) printf switch-failed ;;
        291) printf cert-not-yet-valid ;;
        292) printf cert-expired ;;
        *) printf unmapped ;;
    esac
}
drop_reason() {
    local t p out=
    t=$(drop_trail)
    [ "$t" != none ] || { printf none; return 0; }
    for p in $(printf '%s' "$t" | tr ',' ' '); do
        out="$out${out:+,}$(drop_name "${p#*:}")"
    done
    printf '%s' "$out"
}
# jciAAPA video-sink state the shim sampled in process after CONNECTED
# (findings/aa-video-sink.md): vsink=recv:timer:dialog:connected. The last
# line is the final state; dialog=3 anywhere means the No-Video-Sink dialog
# came up (the sink was never confirmed), recv=1 anywhere means it was.
# Fields are 1-3 digits (the shim clamps to 999), so a stray 4-digit field
# can never reach the report.
vsink_last() {
    local v
    v=$(grep -E '^vsink=[0-9]{1,3}:[0-9]{1,3}:[0-9]{1,3}:[0-9]{1,3}$' "$STATUS" 2>/dev/null | tail -n 1 | sed 's/^vsink=//')
    [ -n "$v" ] && printf '%s' "$v" || printf none
}
VSINK_RE='[0-9]{1,3}:[0-9]{1,3}:[0-9]{1,3}:[0-9]{1,3}'
vsink_trail() { status_trail vsink "$VSINK_RE" ,; }
vsink_samples() {
    local n
    n=$(grep -Ec "^vsink=($VSINK_RE)\$" "$STATUS" 2>/dev/null || true)
    case "$n" in ''|*[!0-9]*) n=0 ;; esac
    cap999 "$n"
}
vsink_dialog3() {
    grep -Eq '^vsink=[0-9]{1,3}:[0-9]{1,3}:3:[0-9]{1,3}$' "$STATUS" 2>/dev/null && printf yes || printf no
}
vsink_recv1() {
    grep -Eq '^vsink=1:[0-9]{1,3}:[0-9]{1,3}:[0-9]{1,3}$' "$STATUS" 2>/dev/null && printf yes || printf no
}
# Allowlisted shim lines of one key, values joined in arrival order with
# separator $3; none when absent. $2 is the strict value ERE, so a line in
# any other shape never reaches the report.
status_trail() {
    local t
    t=$(grep -E "^$1=($2)\$" "$STATUS" 2>/dev/null | sed "s/^$1=//" | tr '\n' "$3" 2>/dev/null)
    t=${t%"$3"}
    [ -n "$t" ] || t=none
    printf '%s' "$t"
}
# Stream-focus grants the car sent the phone, from the shim's wrapper on
# aap_send_stream_focus_state: sfs=<type>:<state>:<rc>. Type 0 is video,
# 1-7 audio, 8 navigation; state is the offset from 0x900 (video 7
# PROJECTION, 8 NATIVE, 9 NATIVE_TRANSIENT); rc -99..999 or other.
SFS_RE='([0-8]|x):([0-9]{1,2}|x):(-?[0-9]{1,3}|other)'
sfs_type_re() { case "$1" in video) printf 0 ;; audio) printf '[1-7]' ;; *) printf '[0-8x]' ;; esac; }
sfs_count() {
    local n
    n=$(grep -E "^sfs=($SFS_RE)\$" "$STATUS" 2>/dev/null | grep -c -E "^sfs=$(sfs_type_re "$1"):")
    case "$n" in ''|*[!0-9]*) n=0 ;; esac
    cap999 "$n"
}
sfs_seen() {
    grep -E "^sfs=($SFS_RE)\$" "$STATUS" 2>/dev/null | grep -q -E "^sfs=$(sfs_type_re "$1"):" &&
        printf yes || printf no
}
# Whether the phone was ever granted video PROJECTION (state 7) with rc 0.
sfs_video_proj() {
    grep -q '^sfs=0:7:0$' "$STATUS" 2>/dev/null && printf yes || printf no
}
sfs_trail() { status_trail sfs "$SFS_RE" ,; }
# Phone-to-car events, each call (capped in the shim): stream requests
# sreq=<type>:<req-0x800> (0:4 video focus gain), projection events
# proj=<event-0x400> (1 ON, 2 OFF, 3 SETUP, 4 CONFIG) and audio states
# astate=<type>:<state-0x900>.
sreq_trail() { status_trail sreq '([0-8]|x):([0-8]|x)' ,; }
proj_trail() { status_trail proj '[0-9]{1,2}|x' ,; }
astate_trail() { status_trail astate '([0-8]|x):([0-9]{1,2}|x)' ,; }
# Error callbacks: err=<code>:<enum name|-|other>; the shim keeps only
# AAP_/E_AAP_ names made of capitals and underscores, never free text.
# A run of identical errors is logged twice by the shim and the rest are
# counted as err_skip=<n>, shown here as +<n>.
err_trail() {
    local t
    t=$(grep -E '^(err=(-?[0-9]{1,3}|[0-9]{1,3}/[0-9]{1,3}|other):(E_AAP_[A-Z_]{1,40}|AAP_[A-Z_]{1,40}|-|other)|err_skip=[0-9]{1,3})$' \
        "$STATUS" 2>/dev/null | sed 's/^err=//; s/^err_skip=/+/' | tr '\n' , 2>/dev/null)
    t=${t%,}
    [ -n "$t" ] || t=none
    printf '%s' "$t"
}
# jciAAPA's own session starts (a wired run): return codes in order, and the
# accepted StartInfo as type:+0x10:+0x11:table (table "same" when the
# stream/channel words match the shim's wireless template, else the first
# differing offset). cmflag is AapConnectionManager+0xd8 on each change,
# set only by SelectConnectMode's USB block.
jstart_trail() { status_trail jstart '-?[0-9]{1,3}|other' ,; }
jstart_info() { status_trail jstart_info '(-?[0-9]{1,3}|other):[0-9]{1,3}:[0-9]{1,3}:([0-9]{1,3}|same)' ,; }
cmflag_trail() { status_trail cmflag '[0-9]{1,3}' -; }
conn_trail() { status_trail conn '[0-9]{1,3}' -; }
# jciAAPA's video state machine (VideoManager+0x4) on each change: 0
# Native, 1/2 NativeToAA phase 1, 3 phase 2, 4 AA, 5/6 AAToNative.
vstate_trail() { status_trail vstate '[0-9]{1,3}' -; }
vfocus_state() {
    local v
    v=$(status_value vfocus 'proj' | tail -n 1)
    [ -n "$v" ] && printf '%s' "$v" || printf none
}
# Receive-queue bytes on the ESTABLISHED TCP :5288 socket, in KiB (so the
# value stays <=3 digits and no phone IP is read). A climbing backlog is
# the phone's video piling up unread. /proc/net/tcp: $2 local addr (port
# 0x14A8=5288), $4 state (01=ESTABLISHED), $5 tx:rx queue (hex). KiB-only
# keeps it an integer like every other report value.
recvq_kb() {
    [ -r "$WAA_ROOT/proc/net/tcp" ] || { printf none; return 0; }
    awk 'function h2d(s,  n,i,c){n=0;s=tolower(s);for(i=1;i<=length(s);i++){c=index("0123456789abcdef",substr(s,i,1))-1;if(c<0)return -1;n=n*16+c}return n}
         { split($2,a,":"); if (a[2]=="14A8" && $4=="01") { split($5,q,":"); d=h2d(q[2]); if (d>=0) { printf "%d", int(d/1024); found=1; exit } } }
         END { if (!found) print "none" }' "$WAA_ROOT/proc/net/tcp" 2>/dev/null
}
# Playback diagnostics use uptime minute:second timestamps, matching the shim.
# All values are allowlisted; no MACs, socket addresses or PCM owner PIDs.
audio_events_export() {
    [ -n "$OUT" ] && [ -r "$AAWL/audio-events" ] || return 0
        grep -E '^[0-9]{1,3}:[0-9]{1,2} (request|audio|grant_begin|grant|grant_rc|sink_setup|sink_setup_skip|projection|projection_replay|projection_replay_begin|projection_replay_skip|session|focus_path|focus_origin|focus_session|callback|gate|pending|start) ([0-9]{1,3}/[0-9]{1,3}|other) ([0-9]{1,3}/[0-9]{1,3}|other)$' \
        "$AAWL/audio-events" | head -n 512 > "$OUT/audio-events.tmp"
    mv "$OUT/audio-events.tmp" "$OUT/audio-events.txt"
}
# --- Wi-Fi link diagnostics (1.0.35, after RUN92-93) ---
# hostapd counted a station the wl12xx driver did not list, AP TX starved,
# and the phone retried, then could not see the AP. These record which layer
# fails. All read-only; fixed tokens and capped integers only, never MACs,
# SSIDs or raw log text.
#
# Kernel-log token counts: wl12xx errors, warnings, hardware recoveries,
# firmware boots, TX stuck, watchdog, HLID allocation, ELP wakeup, and
# the TI shared-transport/BT tty driver. Counted from the dmesg ring;
# nothing when dmesg printed nothing (unreadable), so the delta says none.
kmsg_counts() {
    dmesg 2>/dev/null | awk '
        /wl12xx: ERROR/ { e++ }
        /wl12xx: WARNING/ { w++ }
        /wl12xx: Hardware recovery/ { r++ }
        /wl12xx: firmware booted/ { b++ }
        /wl12xx: ERROR Tx stuck/ { s++ }
        /wl12xx: .*[Ww]atchdog/ { d++ }
        /wl12xx: WARNING could not allocate HLID/ { h++ }
        /wl12xx: ERROR .*ELP wakeup/ { p++ }
        /\((hci_tty|stc|stk)\)/ { t++ }
        END { if (NR) printf "%d %d %d %d %d %d %d %d %d\n", e, w, r, b, s, d, h, p, t }'
}
# Per-token growth since the sampler baseline as err:N,...; "wrap" when the
# ring dropped lines (a count fell), "none" when dmesg is unreadable.
kmsg_delta() {
    local now
    now=$(kmsg_counts)
    [ -n "$now" ] && [ -r "$WORK/kmsg_base" ] || { printf none; return 0; }
    printf '%s\n' "$now" | awk -v base="$(cat "$WORK/kmsg_base" 2>/dev/null)" '
        BEGIN { split("err warn recov boot stuck wdog hlid elp bt", k, " ") }
        { n = split(base, b, " "); if (n != 9 || NF != 9) { printf "none"; exit }
          out = ""; sep = ""
          for (i = 1; i <= 9; i++) {
              d = $i - b[i]
              v = (d < 0) ? "wrap" : (d > 999 ? 999 : d)
              out = out sep k[i] ":" v
              sep = ","
          }
          printf "%s", out }'
}
# Interface mode and channel from `iw dev wlan0 info`: ap, managed, other,
# or unknown when the driver did not answer within 2 s.
if_info() {
    local info t c
    info=$(timeout -s KILL -t 2 iw dev "$IF" info 2>/dev/null) || { printf 'if=unknown ch=none'; return 0; }
    t=$(printf '%s\n' "$info" | sed -n 's/^[[:space:]]*type[[:space:]][[:space:]]*\([A-Za-z]*\).*/\1/p' | head -n 1)
    case "$t" in AP) t=ap ;; managed) t=managed ;; '') t=unknown ;; *) t=other ;; esac
    c=$(printf '%s\n' "$info" | sed -n 's/^[[:space:]]*channel[[:space:]][[:space:]]*\([0-9][0-9]*\)[^0-9].*/\1/p' | head -n 1)
    printf 'if=%s ch=%s' "$t" "$(cap999 "$c")"
}
# hostapd's own view of the first station (all_sta): auth, assoc and
# authorized (WPA 4-way handshake done) flags, inactivity and connected
# time. sta=auth+assoc without authorized means the handshake never
# completed. sta_n counts station blocks; unknown when hostapd did not answer.
hapd_sta() {
    local out n flags fl in ct
    out=$(timeout -s KILL -t 2 hostapd_cli -p "$WORK/hostapd.ctrl" all_sta 2>/dev/null) ||
        { printf 'sta_n=unknown sta=unknown inactive_s=none conn_s=none'; return 0; }
    n=$(printf '%s\n' "$out" | grep -Ec '^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$')
    flags=$(printf '%s\n' "$out" | sed -n 's/^flags=//p' | head -n 1)
    fl=
    case "$flags" in *'[AUTH]'*) fl=auth ;; esac
    case "$flags" in *'[ASSOC]'*) fl="${fl:+$fl+}assoc" ;; esac
    case "$flags" in *'[AUTHORIZED]'*) fl="${fl:+$fl+}authorized" ;; esac
    [ -n "$fl" ] || fl=none
    in=$(printf '%s\n' "$out" | sed -n 's/^inactive_msec=\([0-9][0-9]*\)$/\1/p' | head -n 1)
    [ -z "$in" ] || in=$((in / 1000))
    ct=$(printf '%s\n' "$out" | sed -n 's/^connected_time=\([0-9][0-9]*\)$/\1/p' | head -n 1)
    printf 'sta_n=%s sta=%s inactive_s=%s conn_s=%s' "$(cap999 "$n")" "$fl" "$(cap999 "$in")" "$(cap999 "$ct")"
}
wifi_diag_sample() {
    local stamp="$1" st sta
    st=$(val_of "$WORK/audio_iw_now" st)
    sta=$(hapd_sta)
    printf '%s iw=%s %s %s kmsg=%s\n' "$stamp" "${st:-none}" \
        "$(if_info)" "$sta" "$(kmsg_delta)" >> "$OUT/wifi-samples.txt"
}
# hostapd control-interface events through `hostapd_cli -a`. The action
# script is fixed text; its paths arrive in the environment. It keeps only
# allowlisted event names with an uptime stamp, never the station MAC that
# follows them. The monitor exits when hostapd does (PING fails), so the
# watch loop restarts it after a channel retry, at most 10 times.
hapd_action_write() {
    cat > "$WORK/hapd-action" <<'ACTION'
#!/bin/sh
# hostapd_cli -a: $1 interface, $2 event, then the station MAC (ignored).
case "$2" in
    AP-STA-CONNECTED|AP-STA-DISCONNECTED|AP-ENABLED|AP-DISABLED|AP-STA-POSSIBLE-PSK-MISMATCH|AP-STA-POLL-OK) ;;
    *) exit 0 ;;
esac
read -r up rest < "$HAPD_UPTIME" 2>/dev/null || exit 0
up=${up%%.*}
case "$up" in ''|*[!0-9]*) exit 0 ;; esac
printf '%s:%s %s\n' "$((up / 60))" "$((up % 60))" "$2" >> "$HAPD_EVENTS"
ACTION
    chmod 0700 "$WORK/hapd-action"
}
hapd_mon_ensure() {
    if [ -n "$HAPD_MON_PID" ] && kill -0 "$HAPD_MON_PID" 2>/dev/null; then return 0; fi
    HAPD_MON_PID=
    [ "$HAPD_MON_STARTS" -lt 10 ] && [ -x "$WORK/hapd-action" ] && [ -S "$WORK/hostapd.ctrl/$IF" ] || return 0
    HAPD_UPTIME="$WAA_ROOT/proc/uptime" HAPD_EVENTS="$WORK/hapd-events" \
        hostapd_cli -p "$WORK/hostapd.ctrl" -i "$IF" -a "$WORK/hapd-action" >/dev/null 2>&1 &
    HAPD_MON_PID=$!
    HAPD_MON_STARTS=$((HAPD_MON_STARTS + 1))
}
# 1.0.64: stop a child without an unbounded wait. RUN206's cleanup ended
# after ssh-stopped with no ap-stopped mark and the CMU restarted; a plain
# kill+wait on a stuck child can block forever. TERM, poll up to 10 s
# (a zombie counts as gone), then KILL and log stop_<name>=killed.
pid_live() { [ -r "/proc/$1/stat" ] && [ "$(sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | cut -c1)" != Z ]; }
stop_pid() {
    local p="$1" n=0
    [ -n "$p" ] || return 0
    kill "$p" 2>/dev/null
    while pid_live "$p" && [ "$n" -lt 10 ]; do sleep 1; n=$((n + 1)); done
    if pid_live "$p"; then kv "stop_$2" killed; kill -9 "$p" 2>/dev/null; sleep 1; fi
    pid_live "$p" || wait "$p" 2>/dev/null
    return 0
}
hapd_mon_stop() {
    [ -z "$HAPD_MON_PID" ] || { stop_pid "$HAPD_MON_PID" hapd_mon; HAPD_MON_PID=; }
}
hapd_events_export() {
    [ -n "$OUT" ] && [ -r "$WORK/hapd-events" ] || return 0
    grep -E '^[0-9]{1,3}:[0-9]{1,2} (AP-STA-CONNECTED|AP-STA-DISCONNECTED|AP-ENABLED|AP-DISABLED|AP-STA-POSSIBLE-PSK-MISMATCH|AP-STA-POLL-OK)$' \
        "$WORK/hapd-events" | head -n 512 > "$OUT/hostapd-events.tmp"
    mv "$OUT/hostapd-events.tmp" "$OUT/hostapd-events.txt"
}
# 1.0.57: hostapd's own -d log (car tmpfs only) filtered to its station
# decisions: auth/assoc/deauth/disassoc lines with their status and reason
# codes, MLME indications, driver add/remove results and WPA handshake
# outcomes. RUN141's phone saw ~100 association rejections (status 1) that
# the car recorded nowhere. Every MAC becomes an alias (ap, bcast, s1, s2...
# in order of appearance); lines with quotes, SSID/key/passphrase words,
# hexdumps or any leftover address-like run are dropped, never cleaned.
# Times are uptime m:ss.mmm like the other files. First 1500 and last 1500
# kept lines. With "periodic" (the connection sampler) at most once a
# minute: on the car -d also logs every probe request heard.
HAPD_DEBUG_LAST=0
hapd_debug_export() {
    local ap n now
    [ -n "$OUT" ] && [ -r "$WORK/hostapd.log" ] || return 0
    if [ "$1" = periodic ]; then
        now=$(date +%s)
        [ $((now - HAPD_DEBUG_LAST)) -ge 60 ] || return 0
        HAPD_DEBUG_LAST=$now
    fi
    ap=$(cat "$WAA_ROOT/sys/class/net/$IF/address" 2>/dev/null)
    awk -v ap="$ap" '
        function alias(m,    k) {
            k = tolower(m)
            if (k == tolower(ap)) return "ap"
            if (k == "ff:ff:ff:ff:ff:ff") return "bcast"
            if (k == "00:00:00:00:00:00") return "zero"
            if (!(k in names)) { n++; names[k] = "s" n }
            return names[k]
        }
        {
            p = index($0, ": ")
            if (p < 2) next
            t = substr($0, 1, p - 1)
            if (t !~ /^[0-9]+[.][0-9]+$/) next
            msg = substr($0, p + 2)
            if (msg ~ /["\047\\]/) next
            low = tolower(msg)
            if (low ~ /hexdump|ssid|passphrase|psk|pmk|ptk|gtk|kck|kek|nonce|key_data|password|secret/) next
            if (msg !~ /MLME-|IEEE 802[.]11: |WPA: |authentication: STA=|association request: STA=|deauthentication: STA=|disassocation: STA=|disassociation: STA=|AP-STA-|Could not|no more room|tried to associate|not associated STA|inactiv|[Pp]oll|did not ACK|[Rr]emov|NEW_STATION|SET_STATION|DEL_STATION|handshake completed|EAPOL-Key timeout|[Hh]andshake failed|status_code|reason_code|assoc_resp|ap_sta_|ap_free_sta|[Dd]isconnect/) next
            out = ""
            while (match(msg, /[0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]/)) {
                out = out substr(msg, 1, RSTART - 1) alias(substr(msg, RSTART, RLENGTH))
                msg = substr(msg, RSTART + RLENGTH)
            }
            out = out msg
            if (out ~ /[0-9a-fA-F][0-9a-fA-F][:.-][0-9a-fA-F][0-9a-fA-F][:.-][0-9a-fA-F][0-9a-fA-F]/) next
            if (out ~ /[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]/) next
            s = t + 0; m = int(s / 60)
            printf "%d:%06.3f %s\n", m, s - m * 60, substr(out, 1, 200)
        }' "$WORK/hostapd.log" > "$WORK/hostapd-debug.all" 2>/dev/null
    n=$(wc -l < "$WORK/hostapd-debug.all" 2>/dev/null)
    case "$n" in ''|*[!0-9]*) n=0 ;; esac
    if [ "$n" -le 3000 ]; then
        cp "$WORK/hostapd-debug.all" "$OUT/hostapd-debug.tmp"
    else
        { head -n 1500 "$WORK/hostapd-debug.all"
          printf 'skipped %s lines\n' "$((n - 3000))"
          tail -n 1500 "$WORK/hostapd-debug.all"; } > "$OUT/hostapd-debug.tmp"
    fi
    mv "$OUT/hostapd-debug.tmp" "$OUT/hostapd-debug.txt"
}
# 1.0.57: a station the car has not heard from for STA_KICK_SECS is gone
# or deaf. RUN141: the phone dropped the network 10.6 s after joining
# without an IP, its deauth never reached the car, and the stale entry
# stayed while the car refused the phone's ~100 later attempts (status 1,
# phone dumpsys) for 4 minutes. Deauthenticate such a station so the next
# attempt starts clean. Checked once per watch-loop pass (about 1 s) and
# post-watch refresh; at most STA_KICK_MAX kicks; an empty WAA-NO-STA-KICK
# disables it. The address stays in shell variables.
STA_KICKS=0
STA_KICK_TRAIL=
# 1.0.57: the phone's status frames as the responder reports them (message
# id, size, numeric fields only), tagged with the handshake ($2) and its
# end in seconds after the watch started. Strict pattern; at most 2 each.
phone_frames_keep() {
    grep -E '^frame id=[0-9]{1,5} size=[0-9]{1,3}( f[0-9]{1,2}=-?[0-9]{1,10}){0,6}$' "$1" 2>/dev/null |
        head -n 2 | sed "s/^frame /$2 $(($(date +%s) - ${watch_start:-0}))s /" >> "$WORK/phone-frames"
}
sta_kick_check() {
    local now out list mac secs
    [ "$MODE" = wireless ] || return 0
    ! flag WAA-NO-STA-KICK || return 0
    [ "$STA_KICKS" -lt "$STA_KICK_MAX" ] || return 0
    now=$(date +%s)
    out=$(timeout -s KILL -t 2 hostapd_cli -p "$WORK/hostapd.ctrl" all_sta 2>/dev/null) || return 0
    list=$(printf '%s\n' "$out" | awk -v lim="$((STA_KICK_SECS * 1000))" '
        function flush() {
            if (mac != "" && ms != "" && ms + 0 >= lim && (ct == "" || ct * 1000 >= lim)) print mac
            mac = ""; ms = ""; ct = ""
        }
        length($0) == 17 && $0 ~ /^[0-9a-fA-F:]+$/ { flush(); mac = $0; next }
        /^inactive_msec=[0-9]+$/ { ms = substr($0, 15); next }
        /^connected_time=[0-9]+$/ { ct = substr($0, 16); next }
        END { flush() }')
    for mac in $list; do
        [ "$STA_KICKS" -lt "$STA_KICK_MAX" ] || break
        timeout -s KILL -t 2 hostapd_cli -p "$WORK/hostapd.ctrl" deauthenticate "$mac" >/dev/null 2>&1
        STA_KICKS=$((STA_KICKS + 1))
        secs=$((now - watch_start))
        STA_KICK_TRAIL="${STA_KICK_TRAIL:+$STA_KICK_TRAIL,}$secs"
        mark sta-kick
    done
}
join_start() {
    local idx i=0
    idx=$(cat "$WAA_ROOT/sys/class/net/$IF/ifindex" 2>/dev/null)
    allnum "$idx" || { kv join_monitor unavailable; return; }
    "$USB/join-watch" "$idx" > "$WORK/join-events" 2>/dev/null &
    JOIN_PID=$!
    while [ "$i" -lt 2 ] && kill -0 "$JOIN_PID" 2>/dev/null; do
        grep -q ' ready ' "$WORK/join-events" && break
        sleep 1; i=$((i + 1))
    done
    if grep -q ' ready ' "$WORK/join-events"; then kv join_monitor ready
    else kv join_monitor unavailable; join_stop
    fi
}
join_export() {
    [ -n "$WORK" ] && [ -n "$OUT" ] && [ -r "$WORK/join-events" ] || return 0
    grep -E '^[0-9]{1,3}:[0-9]{1,2} (ready|overrun|station-add|station-del|auth|assoc|deauth|disassoc|connect|roam|disconnect) status=(none|[0-9]{1,3}) reason=(none|[0-9]{1,3}) timeout=[01] by_ap=[01]$' \
        "$WORK/join-events" | head -n 512 > "$OUT/join-events.tmp"
    mv "$OUT/join-events.tmp" "$OUT/join-events.txt"
}
join_stop() {
    [ -z "$JOIN_PID" ] || { kill "$JOIN_PID" 2>/dev/null; wait "$JOIN_PID" 2>/dev/null; JOIN_PID=; }
    join_export
}
# --- Transmit-path diagnostics (1.0.36, after RUN94) ---
# RUN86/92/94 dropped in CONNECTING (769:280) while the car's station TX
# counter stayed near zero and the phone kept sending. Once a second this
# records whether the car had data to send (the AA socket's send queue,
# retransmit timer, TCP segment counters) and where it stopped: the wlan0
# qdisc (tc), the wl12xx driver queue and firmware TX blocks (debugfs), and
# how busy Bluetooth was on the shared radio (ttymxc3, BdsConfiguration's
# serPort). Fixed tokens and capped integers only: driver_state also
# prints the SSID, so only named numeric fields are kept from it.
DBG_DIR="$WAA_ROOT/sys/kernel/debug"
DBG_MOUNTED=0
DBG_STATE=none
LINK_DIAG_PID=
# 1.0.48: slow the expensive link collector and its USB export/flush
# cadence. The AA/AP path is unchanged; report both intervals with the run.
LINK_SAMPLE_SECS=5
DIAG_SAMPLE_SECS=10
# debugfs is compiled in (wl12xx.ko imports debugfs_create_*) but not
# mounted by the stock system. Runtime-only; cleanup unmounts what we mount.
dbg_mount() {
    [ "$DBG_STATE" = none ] || return 0
    if grep -q '^[^ ]* /sys/kernel/debug debugfs ' "$WAA_ROOT/proc/mounts" 2>/dev/null; then
        DBG_STATE=present
    elif mount -t debugfs none "$DBG_DIR" >/dev/null 2>&1; then
        DBG_MOUNTED=1
        DBG_STATE=mounted
    else
        DBG_STATE=failed
    fi
}
dbg_umount() {
    [ "$DBG_MOUNTED" = 1 ] || return 0
    umount "$DBG_DIR" >/dev/null 2>&1 || umount -l "$DBG_DIR" >/dev/null 2>&1
    DBG_MOUNTED=0
}
# Bluetooth coexistence (1.0.38). In RUN95-96 the firmware held 16 frames
# in flight while BT was idle and the radio link was clean, so 1.0.38
# switched Soft Gemini's BT/WLAN airtime split off for the run. RUN98 with
# it off never got the Bluetooth credential handoff (pty_attempts=0) and
# still logged three firmware Tx-stuck recoveries, so from 1.0.39 it stays
# on unless an empty WAA-COEX-OFF file is on the USB (A/B run). The switch
# is wl12xx's sysfs bt_coex_state on wlan0's parent device; it sets the
# driver flag that driver_state's sg_enabled (drv_sg) reports. The driver
# applies it to the running firmware and again after each AP firmware
# boot. A power cycle resets it. Show and store both take the wl12xx
# mutex, so each access runs in the background and one still stuck after
# ~5 s is abandoned.
COEX_FILE="$WAA_ROOT/sys/class/net/$IF/device/bt_coex_state"
COEX_ORIG=
COEX_VAL=none
# $1 is read, 0 or 1. Sets COEX_VAL to the value read back (0/1/none).
coex_io() {
    local d="$WORK/coex.$1" i=0
    COEX_VAL=none
    mkdir "$d" 2>/dev/null || return 1
    (
        [ "$1" = read ] || printf '%s\n' "$1" > "$COEX_FILE"
        awk 'NR == 1 { if ($0 ~ /^[01]$/) print; exit }' "$COEX_FILE" > "$d/value"
        : > "$d/done"
    ) >/dev/null 2>&1 &
    while [ ! -f "$d/done" ] && [ "$i" -lt 5 ]; do sleep 1; i=$((i + 1)); done
    [ -f "$d/done" ] || return 1
    wait $! 2>/dev/null
    read -r COEX_VAL < "$d/value" 2>/dev/null
    case "$COEX_VAL" in 0|1) ;; *) COEX_VAL=none; return 1 ;; esac
}
coex_off() {
    [ -e "$COEX_FILE" ] || { kv bt_coex unavailable; return 0; }
    coex_io read
    kv bt_coex_before "$COEX_VAL"
    if ! flag WAA-COEX-OFF; then kv bt_coex kept; return 0; fi
    case "$COEX_VAL" in
        0) kv bt_coex off; return 0 ;;
        1) ;;
        *) kv bt_coex unreadable; return 0 ;;
    esac
    # Set before the write: a store that times out may still land later.
    COEX_ORIG=1
    coex_io 0
    if [ "$COEX_VAL" = 0 ]; then
        kv bt_coex off
        mark coex-off
    else
        kv bt_coex failed
    fi
}
# 1.0.56: an empty WAA-COEX-LATE-OFF switches coexistence off only once
# the phone's AA connection has reached the car over Wi-Fi (the shim's
# tcp_conn). Off from the start broke the Bluetooth handoff (RUN98,
# RUN108/109); in client mode, off removed the TX blackouts (RUN138). Not
# at the first credential handoff: phones redo the Bluetooth handshake
# 2-5 times before TCP (RUN101, 125, 127, 134), and those retries need
# Bluetooth. Sets COEX_LATE (off|already-off|failed|unavailable|
# unreadable, kept without the file). Runs once.
COEX_LATE=none
coex_late_off() {
    # 1.1.0: TI wl12xx only; the dongle runs the AP.
    [ "$USBWIFI" = 1 ] && { kv bt_coex_late usb-wifi; return 0; }
    [ "$COEX_LATE" = none ] || return 0
    flag WAA-COEX-LATE-OFF || { COEX_LATE=kept; return 0; }
    kv bt_coex_late_secs "$(($(date +%s) - watch_start))"
    if [ ! -e "$COEX_FILE" ]; then
        COEX_LATE=unavailable
    else
        # coex_io keeps one scratch directory per operation; coex_off used
        # coex.read already.
        rm -rf "$WORK/coex.read" "$WORK/coex.0"
        coex_io read
        case "$COEX_VAL" in
            0) COEX_LATE=already-off ;;
            1)
                # Set before the write: a store that times out may still land.
                COEX_ORIG=1
                coex_io 0
                if [ "$COEX_VAL" = 0 ]; then
                    COEX_LATE=off
                    mark coex-late-off
                else
                    COEX_LATE=failed
                fi
                ;;
            *) COEX_LATE=unreadable ;;
        esac
    fi
    kv bt_coex_late "$COEX_LATE"
}
# Back on before the stock recovery restarts BDS: with coexistence off,
# the BDS reload lost Bluetooth (RUN108/109). A failure here leaves
# COEX_ORIG set, so coex_restore tries again and reports it.
coex_late_restore() {
    case "$COEX_LATE" in off|failed) ;; *) return 0 ;; esac
    [ -n "$COEX_ORIG" ] || return 0
    rm -rf "$WORK/coex.$COEX_ORIG"
    coex_io "$COEX_ORIG"
    rm -rf "$WORK/coex.$COEX_ORIG"
    [ "$COEX_VAL" = "$COEX_ORIG" ] || return 0
    COEX_ORIG=
    kv bt_coex_restore ok
    mark coex-restored
}
coex_restore() {
    [ -n "$COEX_ORIG" ] || return 0
    coex_io "$COEX_ORIG"
    if [ "$COEX_VAL" = "$COEX_ORIG" ]; then
        COEX_ORIG=
        kv bt_coex_restore ok
        mark coex-restored
    else
        kv bt_coex_restore failed
        MESSAGE="$MESSAGE\nBluetooth setting not restored. Turn the car off and on."
    fi
}
# Reads that can block in the kernel run in one background collector: tc
# (rtnl), driver_state (the wl12xx mutex) and the serial counters (the port
# mutex). An uninterruptible wait cannot be killed, so a collector still
# out after ~3 s is abandoned, never waited on, and no second one starts
# until it finishes. Returns 1 when no fresh collection is available.
link_collect() {
    local d="$WORK/link-c" i=0
    if [ -n "$LINK_COLLECT_PID" ]; then
        [ -f "$d/done" ] || return 1
        wait "$LINK_COLLECT_PID" 2>/dev/null
        LINK_COLLECT_PID=
    fi
    rm -rf "$d"
    mkdir "$d" 2>/dev/null || return 1
    (
        tc -s qdisc show dev "$IF" > "$d/tc" 2>/dev/null
        for f in "$DBG_DIR"/ieee80211/phy*/wl12xx/driver_state; do
            [ -r "$f" ] || continue
            grep -E '^(tx_blocks_available|tx_allocated_blocks|tx_frames_cnt|tx_queue_count\[[0-3]\]|tx_allocated_pkts\[[0-3]\]|tx_packets_count|tx_results_count|tx_blocks_freed|rx_counter|noise|sg_enabled|channel|power_level|sched_scanning|ba_support|ba_allowed) = -?[0-9]+$' \
                "$f" > "$d/drv" 2>/dev/null
            # Link power-save bitmaps (1.0.39): which links the AP firmware
            # reports dozing (ap_fw_ps_map, from the firmware status) and
            # which the driver is regulating (ap_ps_map). Only the bit
            # count is exported, never the hex. 1.0.43 adds the driver's
            # flags word (exported as its set bit numbers), its interrupt
            # number (to find the line in /proc/interrupts) and
            # platform_quirks (bit 0 = edge-triggered interrupt).
            grep -E '^(ap_fw_ps_map|ap_ps_map|flags|irq|platform_quirks) = 0x[0-9a-f]{1,8}$' "$f" >> "$d/drv" 2>/dev/null
            cat "${f%/driver_state}/tx_queue_len" > "$d/txq" 2>/dev/null
            # This driver keeps per-interface BA policy in vifs_state.
            # Neither raw dump is exported (both may contain identifiers).
            grep -E '^(ba_support|ba_allowed) = [0-9]+$' \
                "${f%/driver_state}/vifs_state" >> "$d/drv" 2>/dev/null
            for k in retry_count excessive_retries; do
                awk -v k="drv_$k" 'NR == 1 && NF == 1 && $1 ~ /^[0-9]+$/ { print k, $1 }' \
                    "${f%/driver_state}/$k" >> "$d/radio" 2>/dev/null
            done
            break
        done
        # Only read named, read-only station files. Never export the MAC
        # directory name. With multiple stations, attribution is ambiguous.
        ns=0
        for f in "$DBG_DIR"/ieee80211/phy*/netdev:"$IF"/stations/*; do
            [ -d "$f" ] || continue
            ns=$((ns + 1)); sta="$f"
        done
        printf 'sta_n %s\n' "$ns" >> "$d/radio"
        if [ "$ns" = 1 ]; then
            awk 'BEGIN { ps=0; drv=0 }
                $0 == "PS_STA" { ps=1 } $0 == "PS_DRIVER" { drv=1 }
                END { if (NR) { print "sta_ps", ps; print "sta_ps_drv", drv } }' \
                "$sta/flags" >> "$d/radio" 2>/dev/null
            awk '/^AC[0-3]: [0-9]+$/ { sum += $2; n++ }
                END { if (n == 4) print "sta_buf", sum }' \
                "$sta/num_ps_buf_frames" >> "$d/radio" 2>/dev/null
            for k in tx_retry_count tx_retry_failed tx_filtered listen_interval; do
                awk -v k="sta_$k" 'NR == 1 && NF == 1 && $1 ~ /^[0-9]+$/ { print k, $1 }' \
                    "$sta/$k" >> "$d/radio" 2>/dev/null
            done
            awk '$0 == "ht supported" { print "sta_ht", 1 }
                $0 == "ht not supported" { print "sta_ht", 0 }' \
                "$sta/ht_capa" >> "$d/radio" 2>/dev/null
            awk 'NF == 7 && $1 ~ /^[0-9][0-9]$/ && $2 ~ /^[01]$/ && $5 ~ /^[01]$/ {
                    rx += $2; tx += $5; n++
                } END { if (n == 16) { print "sta_ba_rx", rx; print "sta_ba_tx", tx } }' \
                "$sta/agg_status" >> "$d/radio" 2>/dev/null
        fi
        grep -h '^3: uart:IMX ' "$WAA_ROOT"/proc/tty/driver/* > "$d/tty" 2>/dev/null
        cat "$WAA_ROOT/proc/interrupts" > "$d/irq" 2>/dev/null
        : > "$d/done"
    ) &
    LINK_COLLECT_PID=$!
    while [ ! -f "$d/done" ]; do
        [ "$i" -lt 30 ] || return 1
        usleep 100000
        i=$((i + 1))
    done
    wait "$LINK_COLLECT_PID" 2>/dev/null
    LINK_COLLECT_PID=
}
# One link sample: parse the sources into $WORK/link_now (raw counters,
# never exported) and append the formatted line to $WORK/link-samples.
# Counters are deltas against the previous sample (none on the first);
# queue depths and states are absolute. /proc/net/tcp: $2 local addr (port
# 0x14A8=5288), $4 state, $5 tx:rx queue, $6 timer:when, $7 retransmits.
link_diag_sample() {
    local up rest stamp st=ok c="$WORK/link-c" s="$WAA_ROOT/sys/class/net/$IF/statistics"
    local f_tcp f_snmp f_dtx f_drx f_ddrop f_derr f_tc f_drv f_txq f_tty f_prev f_radio f_irq
    read -r up rest < "$WAA_ROOT/proc/uptime" 2>/dev/null || up=
    up=${up%%.*}
    if allnum "$up"; then stamp="$(cap999 "$((up / 60))"):$((up % 60))"; else stamp=none; fi
    link_collect || st=busy
    link_src() { if [ -r "$1" ]; then printf '%s' "$1"; else printf /dev/null; fi; }
    f_prev=$(link_src "$WORK/link_prev")
    f_tcp=$(link_src "$WAA_ROOT/proc/net/tcp")
    f_snmp=$(link_src "$WAA_ROOT/proc/net/snmp")
    f_dtx=$(link_src "$s/tx_packets"); f_drx=$(link_src "$s/rx_packets")
    f_ddrop=$(link_src "$s/tx_dropped"); f_derr=$(link_src "$s/tx_errors")
    if [ "$st" = ok ]; then
        f_tc=$(link_src "$c/tc"); f_drv=$(link_src "$c/drv")
        f_txq=$(link_src "$c/txq"); f_tty=$(link_src "$c/tty")
        f_radio=$(link_src "$c/radio"); f_irq=$(link_src "$c/irq")
    else
        f_tc=/dev/null f_drv=/dev/null f_txq=/dev/null f_tty=/dev/null f_radio=/dev/null f_irq=/dev/null
    fi
    awk -v stamp="$stamp" -v st="$st" -v nowf="$WORK/link_now" \
        -v f_prev="$f_prev" -v f_tcp="$f_tcp" -v f_snmp="$f_snmp" \
        -v f_dtx="$f_dtx" -v f_drx="$f_drx" -v f_ddrop="$f_ddrop" -v f_derr="$f_derr" \
        -v f_tc="$f_tc" -v f_drv="$f_drv" -v f_txq="$f_txq" -v f_tty="$f_tty" -v f_radio="$f_radio" \
        -v f_irq="$f_irq" -v sdio="$WL_SDIO_HOST" '
        function h2d(s,  n, i, c) {
            n = 0; s = tolower(s)
            if (s == "") return -1
            for (i = 1; i <= length(s); i++) {
                c = index("0123456789abcdef", substr(s, i, 1)) - 1
                if (c < 0) return -1
                n = n * 16 + c
            }
            return n
        }
        function num(v) { return (v ~ /^[0-9]+$/) ? v : "" }
        function bits(s,  n, i, c) {
            n = 0
            for (i = 1; i <= length(s); i++) {
                c = index("0123456789abcdef", substr(s, i, 1))
                if (!c) return ""
                n += substr("0112122312232334", c, 1)
            }
            return n
        }
        # 1.0.43: a hex word as its set bit numbers, ascending ("b9b12";
        # "0" when none), so neither the hex nor a long digit run is
        # exported.
        function hbits(s,  r, i, c, k, b) {
            r = ""
            for (i = length(s); i >= 1; i--) {
                c = index("0123456789abcdef", substr(s, i, 1)) - 1
                if (c < 0) return "none"
                for (k = 0; k < 4; k++) {
                    if (c % 2) { b = (length(s) - i) * 4 + k; r = r "b" b }
                    c = int(c / 2)
                }
            }
            if (r == "") r = "0"
            return r
        }
        function cap(v, m) {
            if (v !~ /^-?[0-9]+$/) return "none"
            v = v + 0
            if (v > m) return m
            if (v < -m) return -m
            return v
        }
        function dl(k, div,  a, b) {
            a = P[k]; b = N[k]
            if (a !~ /^[0-9]+$/ || b !~ /^[0-9]+$/) return "none"
            if (b + 0 < a + 0) return 0
            return cap(int((b - a) / div), 999)
        }
        BEGIN {
            S["01"] = "est"; S["02"] = "synsent"; S["03"] = "synrecv"; S["04"] = "finwait1"
            S["05"] = "finwait2"; S["06"] = "timewait"; S["07"] = "close"; S["08"] = "closewait"
            S["09"] = "lastack"; S["0B"] = "closing"
        }
        FILENAME == f_prev { i = index($0, "="); if (i > 1) P[substr($0, 1, i - 1)] = substr($0, i + 1); next }
        FILENAME == f_tcp {
            if (FNR == 1) next
            split($2, a, ":")
            if (a[2] != "14A8" || $4 == "0A") next
            nsock++
            if (have && !($4 == "01" && sst != "01")) next
            sst = $4; split($5, q, ":"); stx = h2d(q[1]); srx = h2d(q[2])
            split($6, t, ":"); stm = h2d(t[1]); sre = h2d($7); have = 1
            next
        }
        FILENAME == f_snmp {
            if ($1 != "Tcp:") next
            if (!th) { for (i = 2; i <= NF; i++) col[$i] = i; th = 1; next }
            if (col["InSegs"]) N["seg_in"] = num($col["InSegs"])
            if (col["OutSegs"]) N["seg_out"] = num($col["OutSegs"])
            if (col["RetransSegs"]) N["seg_retx"] = num($col["RetransSegs"])
            next
        }
        FILENAME == f_dtx { N["dev_tx"] = num($1); next }
        FILENAME == f_drx { N["dev_rx"] = num($1); next }
        FILENAME == f_ddrop { N["dev_txdrop"] = num($1); next }
        FILENAME == f_derr { N["dev_txerr"] = num($1); next }
        FILENAME == f_tc {
            if ($1 == "Sent" && !qs) {
                for (i = 1; i < NF; i++) {
                    if ($i == "(dropped") { v = $(i + 1); sub(/,$/, "", v); N["q_drop"] = num(v) }
                    if ($i == "requeues") { v = $(i + 1); sub(/\)$/, "", v); N["q_requeue"] = num(v) }
                }
                qs = 1
            }
            if ($1 == "backlog" && !qb) { v = $3; sub(/p$/, "", v); qback = num(v); qb = 1 }
            next
        }
        FILENAME == f_drv {
            if ($2 != "=") next
            if ($1 ~ /^ap_(fw_)?ps_map$/) {
                if ($3 ~ /^0x[0-9a-f]+$/) { D[$1] = bits(substr($3, 3)); dn = 1 }
                next
            }
            if ($1 == "flags" || $1 == "irq" || $1 == "platform_quirks") {
                if ($3 ~ /^0x[0-9a-f]+$/) { H[$1] = substr($3, 3); dn = 1 }
                next
            }
            if ($3 !~ /^-?[0-9]+$/) next
            if ($1 ~ /^tx_queue_count\[[0-3]\]$/) { queued += $3; QA[substr($1, 16, 1)] = $3 }
            else if ($1 ~ /^tx_allocated_pkts\[[0-3]\]$/) { pkts += $3; pk = 1; PA[substr($1, 19, 1)] = $3 }
            else D[$1] = $3
            dn = 1
            next
        }
        # 1.0.43: /proc/interrupts, summed over CPUs. The chip line is the
        # driver_state irq number (else the name wl12xx); the SDIO host
        # line carries the host name (mmcN).
        FILENAME == f_irq {
            if ($1 !~ /^[0-9]+:$/) next
            if (!wset) { wset = 1; wirq = ("irq" in H) ? h2d(H["irq"]) : -1 }
            # BusyBox awk prints numbers as %.6g (4e+09), so the sum is
            # kept as an exact integer string for the next delta.
            ic = 0
            for (i = 2; i <= NF && $i ~ /^[0-9]+$/; i++) ic += $i
            ic = sprintf("%.0f", ic)
            iv = substr($1, 1, length($1) - 1) + 0
            if ((wirq >= 0 && iv == wirq) || (wirq < 0 && $NF == "wl12xx")) { N["irq_wl"] = ic; wfound = 1 }
            if (sdio != "" && $NF == sdio) N["irq_sdio"] = ic
            next
        }
        FILENAME == f_txq { if (FNR == 1) dtq = num($1); next }
        FILENAME == f_radio { if (NF == 2 && $2 ~ /^[0-9]+$/) N[$1] = $2; next }
        FILENAME == f_tty {
            if (FNR != 1) next
            for (i = 1; i <= NF; i++) {
                if ($i ~ /^tx:[0-9]+$/) N["bt_tx"] = substr($i, 4)
                else if ($i ~ /^rx:[0-9]+$/) N["bt_rx"] = substr($i, 4)
                else if ($i ~ /^oe:[0-9]+$/) N["bt_oe"] = substr($i, 4)
            }
            if (N["bt_tx"] != "" && N["bt_oe"] == "") N["bt_oe"] = 0
            bt = (N["bt_tx"] != "")
            next
        }
        END {
            if (have) tcp = (sst in S) ? S[sst] : "other"; else tcp = "none"
            q = (st == "busy") ? "busy" : (qs ? "ok" : "none")
            drv = (st == "busy") ? "busy" : (dn ? "ok" : "none")
            bts = (st == "busy") ? "busy" : (bt ? "ok" : "none")
            N["drv_sent"] = num(D["tx_packets_count"]); N["drv_done"] = num(D["tx_results_count"])
            N["drv_rx_counter"] = num(D["rx_counter"]); N["drv_blocks_freed"] = num(D["tx_blocks_freed"])
            n = split("seg_in seg_out seg_retx dev_tx dev_rx dev_txdrop dev_txerr q_drop q_requeue drv_sent drv_done bt_tx bt_rx bt_oe drv_retry_count drv_excessive_retries sta_tx_retry_count sta_tx_retry_failed sta_tx_filtered irq_wl irq_sdio drv_rx_counter drv_blocks_freed", K, " ")
            for (i = 1; i <= n; i++) printf "%s=%s\n", K[i], N[K[i]] > nowf
            # One-time interrupt setup for the report, carried over busy
            # samples: platform_quirks bit 0 (edge, else level/oneshot)
            # and whether the chip line was found.
            trig = P["wl_irq_trigger"]
            if ("platform_quirks" in H) trig = (h2d(substr(H["platform_quirks"], length(H["platform_quirks"]))) % 2) ? "edge" : "level"
            iline = P["wl_irq_line"]
            if (wfound) iline = "found"
            else if (wset && wirq >= 0) iline = "missing"
            printf "wl_irq_trigger=%s\nwl_irq_line=%s\n", trig, iline > nowf
            close(nowf)
            printf "%s tcp=%s tcp_n=%s txq_b=%s txq_kb=%s rxq_kb=%s tmr=%s rto=%s", stamp, tcp, cap(nsock + 0, 999),
                have ? cap(stx, 999) : "none", have ? cap(int(stx / 1024), 999) : "none",
                have ? cap(int(srx / 1024), 999) : "none", have ? cap(stm, 9) : "none", have ? cap(sre, 999) : "none"
            printf " seg_in=%s seg_out=%s seg_retx=%s dev_tx=%s dev_rx=%s dev_txdrop=%s dev_txerr=%s",
                dl("seg_in", 1), dl("seg_out", 1), dl("seg_retx", 1), dl("dev_tx", 1), dl("dev_rx", 1),
                dl("dev_txdrop", 1), dl("dev_txerr", 1)
            printf " q=%s q_backlog=%s q_drop=%s q_requeue=%s", q, qb ? cap(qback, 999) : "none",
                dl("q_drop", 1), dl("q_requeue", 1)
            printf " drv=%s drv_txq=%s drv_blocks=%s drv_alloc=%s drv_frames=%s drv_queued=%s drv_sent=%s drv_done=%s drv_sg=%s drv_ch=%s",
                drv, cap(dtq, 999), dn ? cap(D["tx_blocks_available"], 999) : "none",
                dn ? cap(D["tx_allocated_blocks"], 999) : "none", dn ? cap(D["tx_frames_cnt"], 999) : "none",
                dn ? cap(queued + 0, 999) : "none", dl("drv_sent", 1), dl("drv_done", 1),
                dn ? cap(D["sg_enabled"], 9) : "none", dn ? cap(D["channel"], 999) : "none"
            printf " drv_power=%s drv_ba_support=%s drv_ba_allowed=%s drv_retry=%s drv_failed=%s",
                cap(D["power_level"], 999), cap(D["ba_support"], 9), cap(D["ba_allowed"], 9),
                dl("drv_retry_count", 1), dl("drv_excessive_retries", 1)
            printf " drv_fw_ps=%s drv_ps=%s drv_pkts=%s drv_sched=%s",
                cap(D["ap_fw_ps_map"], 32), cap(D["ap_ps_map"], 32), pk ? cap(pkts, 999) : "none",
                cap(D["sched_scanning"], 9)
            # 1.0.42: the same two counters per access category, in
            # driver_state index order BE/BK/VI/VO (wl1271_op_tx maps the
            # mac80211 queues VO,VI,BE,BK through the table 3,2,0,1).
            pac = "none"; qac = "none"
            if ((0 in PA) && (1 in PA) && (2 in PA) && (3 in PA))
                pac = cap(PA[0], 999) "/" cap(PA[1], 999) "/" cap(PA[2], 999) "/" cap(PA[3], 999)
            if ((0 in QA) && (1 in QA) && (2 in QA) && (3 in QA))
                qac = cap(QA[0], 999) "/" cap(QA[1], 999) "/" cap(QA[2], 999) "/" cap(QA[3], 999)
            printf " drv_pkts_ac=%s drv_queued_ac=%s", pac, qac
            # 1.0.43: interrupts per sample for the chip and its SDIO host,
            # packets the driver read from the firmware (rx_counter),
            # TX blocks the firmware released, and the driver flag bits.
            fl = "none"
            if ("flags" in H) fl = hbits(H["flags"])
            printf " irq_wl=%s irq_sdio=%s drv_rx=%s drv_freed=%s drv_flags=%s",
                dl("irq_wl", 1), dl("irq_sdio", 1), dl("drv_rx_counter", 1), dl("drv_blocks_freed", 1), fl
            # 1.0.44: the driver noise estimate in dBm (wl12xx_rx stores
            # rssi - snr/2 of the last received frame; 0 until one arrives).
            printf " drv_noise=%s", dn ? cap(D["noise"], 999) : "none"
            printf " sta_n=%s sta_ps=%s sta_ps_drv=%s sta_buf=%s sta_listen=%s sta_retry=%s sta_failed=%s sta_filtered=%s sta_ht=%s sta_ba_rx=%s sta_ba_tx=%s",
                cap(N["sta_n"], 999), cap(N["sta_ps"], 1), cap(N["sta_ps_drv"], 1), cap(N["sta_buf"], 999),
                cap(N["sta_listen_interval"], 999), dl("sta_tx_retry_count", 1), dl("sta_tx_retry_failed", 1),
                dl("sta_tx_filtered", 1), cap(N["sta_ht"], 1), cap(N["sta_ba_rx"], 16), cap(N["sta_ba_tx"], 16)
            printf " bt=%s bt_tx_kb=%s bt_rx_kb=%s bt_oe=%s\n", bts, dl("bt_tx", 1024), dl("bt_rx", 1024), dl("bt_oe", 1)
        }' "$f_prev" "$f_tcp" "$f_snmp" "$f_dtx" "$f_drx" "$f_ddrop" "$f_derr" \
        "$f_tc" "$f_drv" "$f_irq" "$f_txq" "$f_tty" "$f_radio" >> "$WORK/link-samples" 2>/dev/null
    [ -f "$WORK/link_now" ] && mv "$WORK/link_now" "$WORK/link_prev"
}
# Samples land in the workspace every second and reach the USB with the
# 5 s sampler's flush, so the stick is not written once a second. Only
# lines of key=token/short-integer pairs pass.
link_samples_export() {
    [ -n "$OUT" ] && [ -r "$WORK/link-samples" ] || return 0
    grep -E '^[0-9]{1,3}:[0-9]{1,2}( [a-z_]+=(-?[0-9]{1,3}|[a-z0-9]+|-?[0-9]{1,3}(/-?[0-9]{1,3}){3}))+$' "$WORK/link-samples" |
        head -n 1200 > "$OUT/link-samples.tmp"
    mv "$OUT/link-samples.tmp" "$OUT/link-samples.txt"
}
# 1.0.43: the SDIO host the wl12xx card sits on (TI vendor id), so its
# interrupt line can be counted next to the chip's own.
WL_SDIO_HOST=
wl_sdio_find() {
    local f v h
    WL_SDIO_HOST=
    for f in "$WAA_ROOT"/sys/bus/sdio/devices/mmc*; do
        [ -r "$f/vendor" ] || continue
        v=
        read -r v < "$f/vendor" 2>/dev/null
        [ "$v" = 0x0097 ] || continue
        h=${f##*/}
        h=${h%%:*}
        case "$h" in mmc[0-9]) WL_SDIO_HOST=$h; return 0 ;; esac
    done
}
# The last sample's interrupt setup (see link_diag_sample), once per run.
wl_irq_report() {
    local t l
    t=$(grep -E '^wl_irq_trigger=(edge|level)$' "$WORK/link_prev" 2>/dev/null | head -n 1)
    l=$(grep -E '^wl_irq_line=(found|missing)$' "$WORK/link_prev" 2>/dev/null | head -n 1)
    t=${t#*=}; l=${l#*=}
    kv wl_irq_trigger "${t:-none}"
    kv wl_irq_line "${l:-none}"
}
# 1.0.44: the range of the driver noise estimate over the samples. Only
# negative values count: the field is 0 before the first received frame.
wl_noise_report() {
    local r
    r=$(awk '{ for (i = 2; i <= NF; i++) {
              if (substr($i, 1, 10) != "drv_noise=") continue
              v = substr($i, 11)
              if (v !~ /^-[0-9]+$/) continue
              v = v + 0
              if (!n || v < lo) lo = v
              if (!n || v > hi) hi = v
              n++
          } }
        END { if (n > 999) n = 999; if (n) print lo, hi, n; else print "none none 0" }' \
        "$WORK/link-samples" 2>/dev/null)
    set -- $r
    kv wl_noise_min "${1:-none}"
    kv wl_noise_max "${2:-none}"
    kv wl_noise_n "${3:-0}"
}
link_diag_start() {
    [ -z "$LINK_DIAG_PID" ] || return 0
    dbg_mount
    wl_sdio_find
    kv wl_sdio_host "${WL_SDIO_HOST:-none}"
    kv link_sample_secs "$LINK_SAMPLE_SECS"
    : > "$WORK/link-diag-active"
    (
        trap - 0 HUP INT TERM
        LINK_COLLECT_PID=
        n=0
        while [ -f "$WORK/link-diag-active" ] && [ "$n" -lt 900 ]; do
            link_diag_sample
            fw_stats_drop_check
            n=$((n + 1))
            sleep "$LINK_SAMPLE_SECS"
        done
    ) &
    LINK_DIAG_PID=$!
}
link_diag_stop() {
    if [ -n "$LINK_DIAG_PID" ]; then
        rm -f "$WORK/link-diag-active"
        wait "$LINK_DIAG_PID" 2>/dev/null
        LINK_DIAG_PID=
        wl_irq_report
        wl_noise_report
    fi
    link_samples_export
}
# Firmware statistics (1.0.42). wl12xx's fw-statistics/ directory holds the
# firmware's own counters: power-save polls (ps_pspoll_*), U-APSD, Tx-stuck
# and PHY transmit-error events, descriptor overflow, interrupts, DMA,
# crypto. In RUN101 the firmware held 16 frames from the first AA data on,
# without a counted retry or failure, so what it waits on was never seen.
# Reading any of these files takes the wl12xx mutex and, at most once per
# second, sends the firmware one ACX_STATISTICS interrogate
# (wl1271_debugfs_update_stats keeps the result for 1000 ms), so one pass
# over the directory costs one command. Unlike every other sampled read,
# this one reaches the firmware, so only two passes run: pre, just after
# the AP is up and before any phone can join; then drop, at the first link
# sample after the shim logs a disconnect, or, without one, end, after the
# final report keys and before the restore. Each pass is one line in
# fw-stats.txt: label, uptime, st=ok|busy|absent|skipped, the station count
# and drv_frames at that moment, then every allowlisted counter in name
# order. Counters are scaled to keep the no-4-digit-run rule: under 1000
# as is, then whole thousands (k), millions (m) or billions (g). A pass
# still blocked after 8 s is abandoned (busy) and later passes are skipped.
# Each pass is marked first: if the board resets during the command, the
# mark is on the USB and the line is not.
FWSTAT_ST=none
fw_stats_snap() {
    local label=$1 d="$WORK/fwstat-c" i=0 pid up rest stamp fs=/dev/null fd=/dev/null fn=/dev/null
    FWSTAT_ST=ok
    [ -n "$OUT" ] || return 0
    mark "fw-stats-$label"
    read -r up rest < "$WAA_ROOT/proc/uptime" 2>/dev/null || up=
    up=${up%%.*}
    if allnum "$up"; then stamp="$(cap999 "$((up / 60))"):$((up % 60))"; else stamp=none; fi
    if [ -d "$d" ] && [ ! -f "$d/done" ]; then
        FWSTAT_ST=skipped
    else
        rm -rf "$d"
        mkdir "$d" 2>/dev/null || { FWSTAT_ST=none; return 0; }
        (
            for f in "$DBG_DIR"/ieee80211/phy*/wl12xx/fw-statistics; do
                [ -d "$f" ] || continue
                : > "$d/found"
                awk -v re='^(tx|rx|dma|isr|wep|pwr|mic|aes|event|ps|rxpipe)_[a-z0-9_]+$' 'FNR == 1 {
                        n = FILENAME; sub(/.*\//, "", n)
                        if (n ~ re && NF == 1 && $1 ~ /^[0-9]+$/) print n, $1
                    }' "$f"/* > "$d/stats"
                grep -E '^tx_frames_cnt = [0-9]+$' "${f%/fw-statistics}/driver_state" > "$d/drv"
                break
            done
            ns=0
            for s in "$DBG_DIR"/ieee80211/phy*/netdev:"$IF"/stations/*; do
                [ -d "$s" ] && ns=$((ns + 1))
            done
            printf '%s\n' "$ns" > "$d/sta"
            : > "$d/done"
        ) >/dev/null 2>&1 &
        pid=$!
        while [ ! -f "$d/done" ] && [ "$i" -lt 80 ]; do
            usleep 100000
            i=$((i + 1))
        done
        if [ -f "$d/done" ]; then
            wait "$pid" 2>/dev/null
            if [ -f "$d/found" ]; then fs="$d/stats" fd="$d/drv" fn="$d/sta"; else FWSTAT_ST=absent; fi
        else
            FWSTAT_ST=busy
        fi
    fi
    awk -v label="$label" -v stamp="$stamp" -v st="$FWSTAT_ST" -v fs="$fs" -v fd="$fd" -v fn="$fn" '
        function sc(v) {
            if (v !~ /^[0-9]+$/) return "none"
            v = v + 0
            if (v < 1000) return v
            if (v < 1000000) return int(v / 1000) "k"
            if (v < 1000000000) return int(v / 1000000) "m"
            v = int(v / 1000000000)
            return (v > 999 ? 999 : v) "g"
        }
        FILENAME == fn { if (FNR == 1) sta = $1; next }
        FILENAME == fd { frames = $3; next }
        FILENAME == fs { if (NF == 2) { n++; K[n] = $1; V[n] = $2 } next }
        END {
            line = label " " stamp " st=" st " sta_n=" sc(sta) " drv_frames=" sc(frames)
            for (i = 1; i <= n; i++) line = line " " K[i] "=" sc(V[i])
            print line
        }' "$fn" "$fd" "$fs" 2>/dev/null |
        grep -E '^[a-z]+ ([0-9]{1,3}:[0-9]{1,2}|none) st=[a-z]+( [a-z0-9_]+=([0-9]{1,3}[kmg]?|none))+$' \
        >> "$OUT/fw-stats.txt"
    flush
}
# Runs in the link sampler after each sample: one drop pass, armed by pre.
fw_stats_drop_check() {
    [ -f "$WORK/fwstat-armed" ] || return 0
    grep -Eq '^drop=(0|76[89]|77[01]):(-?[0-9]{1,3}|other)$' "$STATUS" 2>/dev/null || return 0
    rm -f "$WORK/fwstat-armed"
    fw_stats_snap drop
}
# The state of one pass in fw-stats.txt (none when it never ran).
fw_stats_state() {
    local s
    s=$(sed -n "s/^$1 [0-9:a-z]* st=\([a-z]*\) .*/\1/p" "$OUT/fw-stats.txt" 2>/dev/null | head -n 1)
    printf '%s' "${s:-none}"
}
# The closing pass and its keys: end only when no drop pass ran.
fw_stats_finish() {
    rm -f "$WORK/fwstat-armed"
    [ "$(fw_stats_state pre)" = none ] && return 0
    [ "$(fw_stats_state drop)" != none ] || fw_stats_snap end
    kv fw_stats_drop "$(fw_stats_state drop)"
    kv fw_stats_end "$(fw_stats_state end)"
}
# The firmware's CCA settings (1.0.45), once per speed run, before the
# phone takes part. RUN115-118 showed the car's contention-based frames
# blocked on a channel every other radio found usable while its ACKs
# (sent without CCA) went out, so the setting that decides "channel busy"
# is the one left to see. The driver sends the stock 0/0
# (wl1271_acx_cca_threshold, conf rx.rx_cca_threshold and
# tx.tx_energy_detection), but what the firmware makes of that is not
# visible to any counter. wl-cca asks the driver over nl80211 testmode for
# one ACX_CCA_THRESHOLD interrogate: the driver takes its mutex and wakes
# the chip itself, and nothing is configured. If the firmware rejects the
# interrogate, the driver restarts it once (the recovery seen in RUN98:
# no reset), so a recovery is looked for in the kernel log afterwards.
# Report: cca (ok|failed|none|setup|send|error|busy|unavailable), the reply's status,
# ie and len, rx_cca_threshold as two bytes (cca_rx_hi/cca_rx_lo, so no
# 4-digit run), tx_energy_detection (cca_ed), cca_err (errno) and
# cca_recovery. Marked first, like the statistics passes.
# wl-cca with the given arguments, in the background for at most 8 s (the
# driver's mutex may be held); its output lands in $1/out. Fails when the
# helper did not finish.
cca_helper() {
    local d=$1 i=0 pid
    shift
    (
        "$USB/wl-cca" "$@" > "$d/out" 2>/dev/null
        : > "$d/done"
    ) >/dev/null 2>&1 &
    pid=$!
    while [ ! -f "$d/done" ] && [ "$i" -lt 80 ]; do
        usleep 100000
        i=$((i + 1))
    done
    [ -f "$d/done" ] || return 1
    wait "$pid" 2>/dev/null
}
cca_read() {
    local d="$WORK/cca" idx line r0 r1 a f
    idx=$(cat "$WAA_ROOT/sys/class/net/$IF/ifindex" 2>/dev/null)
    if ! allnum "$idx" || [ ! -x "$USB/wl-cca" ] || ! mkdir "$d" 2>/dev/null; then
        kv cca unavailable
        return 0
    fi
    r0=$(kmsg_counts)
    mark cca-read
    if ! cca_helper "$d" "$idx"; then
        kv cca busy
        return 0
    fi
    line=$(grep -E '^st=(ok( [a-z_]+=[0-9]{1,3}){6}|err code=[0-9]{1,3}|none|send|setup code=[0-9]{1,3})$' \
        "$d/out" 2>/dev/null | head -n 1)
    # setup: the helper's own netlink setup failed at step cca_step;
    # send: the request write failed; error: nothing valid came back.
    case "$line" in
        'st=ok '*) kv cca ok ;;
        'st=err '*) kv cca failed ;;
        st=none) kv cca none ;;
        'st=setup '*) kv cca setup ;;
        st=send) kv cca send ;;
        *) kv cca error ;;
    esac
    set -- $line
    [ "$#" -gt 0 ] && shift
    for f in "$@"; do
        case "${f%%=*}" in
            status|ie|len|rx_hi|rx_lo|ed) kv "cca_${f%%=*}" "${f#*=}" ;;
            code) case "$line" in 'st=setup '*) kv cca_step "${f#*=}" ;; *) kv cca_err "${f#*=}" ;; esac ;;
        esac
    done
    sleep "$CCA_SETTLE_SECS"
    r1=$(kmsg_counts)
    if [ -n "$r0" ] && [ -n "$r1" ]; then
        set -- $r0; a=$3
        set -- $r1
        if [ "$3" -gt "$a" ] 2>/dev/null; then kv cca_recovery yes; else kv cca_recovery no; fi
    else
        kv cca_recovery none
    fi
    mark cca-done
}
# 1.0.46 (after RUN117-121): the car's contention-based frames stay off the
# air while its ACKs go out, and the driver sends the stock
# rx_cca_threshold 0, whose meaning to this firmware is not documented.
# The 1.0.45 read came back with length 0, so the setting cannot be read
# back. With WAA-CCA-<hhhh>, wl-cca writes 0xhhhh over nl80211 testmode
# (WL1271_TM_CMD_CONFIGURE of ACX_CCA_THRESHOLD, tx_energy_detection 0)
# once the AP is up, before any phone joins. The configure path does not
# wake the chip, which an AP interface keeps awake. A rejected write
# queues one recovery, like a rejected read, and any firmware reboot (AP
# restart, recovery) restores the driver's 0: cca_kept says whether one
# came. Report: ap_cca_set (ok|failed|none|setup|send|error|busy|
# unavailable), ap_cca_set_err (errno), ap_cca_set_step,
# ap_cca_set_recovery. Marked first, like the read.
cca_set() {
    # 1.1.0: TI wl12xx only; the dongle runs the AP.
    [ "$USBWIFI" = 1 ] && { kv ap_cca_set usb-wifi; return 0; }
    local d="$WORK/cca-set" idx line r0 r1 a b
    [ -n "$CCA_FORCE" ] || return 0
    idx=$(cat "$WAA_ROOT/sys/class/net/$IF/ifindex" 2>/dev/null)
    if ! allnum "$idx" || [ ! -x "$USB/wl-cca" ] || ! mkdir "$d" 2>/dev/null; then
        kv ap_cca_set unavailable
        return 0
    fi
    r0=$(kmsg_counts)
    mark cca-set
    if ! cca_helper "$d" "$idx" "$CCA_FORCE"; then
        kv ap_cca_set busy
        return 0
    fi
    line=$(grep -E '^st=(ok|err code=[0-9]{1,3}|none|send|setup code=[0-9]{1,3})$' \
        "$d/out" 2>/dev/null | head -n 1)
    case "$line" in
        st=ok) kv ap_cca_set ok ;;
        'st=err '*) kv ap_cca_set failed; kv ap_cca_set_err "${line##*=}" ;;
        st=none) kv ap_cca_set none ;;
        'st=setup '*) kv ap_cca_set setup; kv ap_cca_set_step "${line##*=}" ;;
        st=send) kv ap_cca_set send ;;
        *) kv ap_cca_set error ;;
    esac
    sleep "$CCA_SETTLE_SECS"
    r1=$(kmsg_counts)
    if [ -n "$r0" ] && [ -n "$r1" ]; then
        set -- $r0; a=$3; b=$4
        set -- $r1
        if [ "$3" -gt "$a" ] 2>/dev/null; then kv ap_cca_set_recovery yes; else kv ap_cca_set_recovery no; fi
        [ "$line" = st=ok ] && CCA_SET_BOOTS=$b
    else
        kv ap_cca_set_recovery none
    fi
    mark cca-set-done
}
# At cleanup, before the AP teardown: ap_cca_kept=yes when the kernel log
# shows no firmware boot since just before the write, no when one came (the
# written value was lost from then on), none when the log is unreadable or
# wrapped. Nothing without a successful write.
cca_kept() {
    [ -n "$CCA_SET_BOOTS" ] || return 0
    set -- $(kmsg_counts)
    if [ "$#" != 9 ] || [ "$4" -lt "$CCA_SET_BOOTS" ] 2>/dev/null; then kv ap_cca_kept none
    elif [ "$4" = "$CCA_SET_BOOTS" ]; then kv ap_cca_kept yes
    else kv ap_cca_kept no
    fi
}
audio_diag_sample() {
    local up rest stamp pcm state ap bss=unknown associated=unknown available=0 running=0 xrun=0
    read -r up rest < "$WAA_ROOT/proc/uptime" 2>/dev/null || up=
    up=${up%%.*}
    if allnum "$up"; then stamp="$(cap999 "$((up / 60))"):$((up % 60))"; else stamp=none; fi
    iw_snapshot "$WORK/audio_iw_now"
    for pcm in "$WAA_ROOT"/proc/asound/card*/pcm*p/sub*/status; do
        [ -r "$pcm" ] || continue
        available=$((available + 1))
        state=$(sed -n 's/^state: *//p' "$pcm" | head -n 1)
        case "$state" in RUNNING) running=$((running + 1)) ;; XRUN) xrun=$((xrun + 1)) ;; esac
    done
    printf '%s recvq_kb=%s signal=%s rx_packets=%s tx_packets=%s retries=%s failed=%s pcm_statuses=%s pcm_running=%s pcm_xrun=%s\n' \
        "$stamp" "$(cap999 "$(recvq_kb)")" "$(cap999 "$(val_of "$WORK/audio_iw_now" sig)")" \
        "$(cap999 "$(delta_of "$WORK/audio_iw_prev" "$WORK/audio_iw_now" rx)")" \
        "$(cap999 "$(delta_of "$WORK/audio_iw_prev" "$WORK/audio_iw_now" tx)")" \
        "$(cap999 "$(delta_of "$WORK/audio_iw_prev" "$WORK/audio_iw_now" retries)")" \
        "$(cap999 "$(delta_of "$WORK/audio_iw_prev" "$WORK/audio_iw_now" failed)")" \
        "$(cap999 "$available")" "$(cap999 "$running")" "$(cap999 "$xrun")" >> "$OUT/audio-samples.txt"
    cp "$WORK/audio_iw_now" "$WORK/audio_iw_prev"
    # Read-only, bounded AP snapshot. Missing responses are unknown, not
    # evidence that the phone left. Export fixed tokens, never raw CLI output.
    ap=$(timeout -s KILL -t 2 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null || true)
    case "$ap" in *state=ENABLED*) bss=enabled ;; *state=DISABLED*) bss=disabled ;; esac
    if printf '%s\n' "$ap" | grep -q '^num_sta\[0\]=[1-9][0-9]*$'; then associated=yes
    elif printf '%s\n' "$ap" | grep -q '^num_sta\[0\]=0$'; then associated=no
    fi
    printf '%s ap=%s associated=%s session_trail=%s drops=%s video_trail=%s\n' \
        "$stamp" "$bss" "$associated" "$(session_trail)" "$(drop_trail)" "$(vstate_trail)" \
        >> "$OUT/connection-samples.txt"
    wifi_diag_sample "$stamp"
    audio_events_export
    hapd_events_export
    hapd_debug_export periodic
    link_samples_export
    throughput_export
    join_export
    # Flush while the session is alive, not only at cleanup: a deliberate
    # reboot/pull can still lose the current interval, but not all late data.
    flush
}
# Observe existing samples rather than reading driver_state again: it takes
# the radio mutex. RUN131 stalled before DHCP/TCP, with only VO packets in
# flight. Capture that work too; a full 16-packet window is not required.
tx_trace_trigger() {
    if grep -Eq ' drv_frames=[1-9][0-9]*([[:space:]]|$)' "$WORK/link-samples" 2>/dev/null; then
        printf 'driver-pending'
    elif grep -Eq ' (auth|assoc|station-add) ' "$WORK/join-events" 2>/dev/null ||
         grep -q ' AP-STA-CONNECTED$' "$WORK/hapd-events" 2>/dev/null; then
        printf 'station'
    elif grep -q '^tcp_conn$' "$STATUS" 2>/dev/null; then
        printf 'tcp'
    else
        return 1
    fi
}
# One bounded DEBUG_TX window at the first observed radio traffic. The
# waiting/stop records also explain runs that never reach the trigger.
# The worker execs the helper so
# TERM reaches its debug_level restoration trap directly. Never clear the
# kernel log or export raw dmesg. The normal snapshot sync persists output.
tx_trace_start() {
    # 1.1.0: TI wl12xx only; the dongle runs the AP.
    [ "$USBWIFI" = 1 ] && { kv tx_trace usb-wifi; return 0; }
    [ "$MODE" = wireless ] || [ "$MODE" = throughput ] || return 0
    [ "$TX_TRACE_STARTED" = 0 ] || return 0
    TX_TRACE_STARTED=1
    # Keep the link and audio samples for a comparison without per-frame printk.
    if flag WAA-TX-TRACE-OFF; then kv tx_trace off; return 0; fi
    [ -r "$USB/tx-trace.sh" ] && [ -r "$USB/tx-trace.awk" ] || { kv tx_trace unavailable; return 0; }
    printf 'trace st=waiting trigger=radio-traffic\n' > "$OUT/tx-trace.txt"
    sync
    (
        trap - 0
        trap 'printf "trace st=not-started reason=stopped-before-trigger\n"; exit 0' HUP INT TERM
        n=0
        while [ -f "$WORK/audio-diag-active" ] && [ "$n" -lt 900 ]; do
            if trigger=$(tx_trace_trigger); then
                printf 'trace st=triggered reason=%s\n' "$trigger"
                # 1.0.57: wireless mode also logs the driver's station
                # join steps (add/remove sta, sta state, set key, peer
                # add/remove/state) for 60 s: RUN141's phone joined twice
                # in 2 s and the car never heard it after the second.
                if [ "$MODE" = wireless ]; then
                    exec sh "$USB/tx-trace.sh" "$USB/tx-trace.awk" 60 6208
                fi
                exec sh "$USB/tx-trace.sh" "$USB/tx-trace.awk" 20
            fi
            sleep 1
            n=$((n + 1))
        done
        printf 'trace st=not-started reason=trigger-timeout\n'
    ) >> "$OUT/tx-trace.txt" 2>/dev/null &
    TX_TRACE_PID=$!
    kv tx_trace armed
}
tx_trace_stop() {
    [ -n "$TX_TRACE_PID" ] || return 0
    kill "$TX_TRACE_PID" 2>/dev/null
    wait "$TX_TRACE_PID" 2>/dev/null
    TX_TRACE_PID=
}
audio_diag_start() {
    [ -z "$AUDIO_DIAG_PID" ] || return 0
    iw_snapshot "$WORK/audio_iw_prev"
    kmsg_counts > "$WORK/kmsg_base"
    kv diag_sample_secs "$DIAG_SAMPLE_SECS"
    : > "$WORK/audio-diag-active"
    export WAA_ROOT
    tx_trace_start
    mark audio-diag-start
    link_diag_start
    # 1.5.1: the first sample takes seconds while the car is starting. Installed,
    # it no longer holds up the restart of jciAAPA.
    [ "$FAST" = 1 ] || audio_diag_sample
    (
        trap - 0 HUP INT TERM
        n=0
        [ "$FAST" = 0 ] || audio_diag_sample
        while [ -f "$WORK/audio-diag-active" ] && [ "$n" -lt 360 ]; do
            sleep "$DIAG_SAMPLE_SECS"
            [ -f "$WORK/audio-diag-active" ] || break
            audio_diag_sample
            n=$((n + 1))
        done
    ) &
    AUDIO_DIAG_PID=$!
}
audio_diag_stop() {
    tx_trace_stop
    link_diag_stop
    if [ -n "$AUDIO_DIAG_PID" ]; then
        rm -f "$WORK/audio-diag-active"
        wait "$AUDIO_DIAG_PID" 2>/dev/null
        AUDIO_DIAG_PID=
    fi
    audio_events_export
    hapd_events_export
    hapd_debug_export
}
# Written and flushed before any DONE or SSH dialog. RUN44 and RUN48 were
# pulled at ssh-ready, so the end-of-run keys never reached the stick.
flush_diag() {
    local st now
    for st in 769 770; do
        if grep -q "^session=$st\$" "$STATUS" 2>/dev/null; then kv "pre_saw_$st" yes
        else kv "pre_saw_$st" no
        fi
    done
    kv pre_trail "$(session_trail)"
    kv pre_drops "$(drop_trail)"
    kv pre_drop_reason "$(drop_reason)"
    now=$(dumpleases -f "$WORK/udhcpd.leases" 2>/dev/null | grep -c ':')
    case "$now" in ''|*[!0-9]*) now=0 ;; esac
    kv pre_dhcp "$now"
    # Handshake rounds and AP timeline so far (RUN48 needed 7 rounds over
    # 142 s, connected runs 1-5), and whether the phone is still on the AP.
    kv pre_info_responses "$(cap999 "$info_responses")"
    kv pre_joined_secs "$(cap999 "$joined_secs")"
    kv pre_lease_first "$(cap999 "$lease_first")"
    if timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null |
        grep -q '^num_sta\[0\]=[1-9]'; then kv pre_associated yes
    else kv pre_associated no
    fi
    kv hmi_mode "$hmi_mode"
    kv hmi_dbus "$hmi_dbus"
    kv video_proj "$video_proj"
    kv pre_vsink "$(vsink_last)"
    kv pre_vsink_samples "$(vsink_samples)"
    kv pre_vsink_trail "$(vsink_trail)"
    kv pre_vsink_dialog3 "$(vsink_dialog3)"
    kv pre_vsink_recv1 "$(vsink_recv1)"
    kv pre_recvq_kb "$(recvq_kb)"
    kv pre_sfs_video "$(sfs_seen video)"
    kv pre_sfs_audio "$(sfs_seen audio)"
    kv pre_vfocus "$(vfocus_state)"
    kv pre_sfs_trail "$(sfs_trail)"
    kv pre_sreq_trail "$(sreq_trail)"
    kv pre_err_trail "$(err_trail)"
    kv pre_vstate_trail "$(vstate_trail)"
    mark diag-flushed
}
# Restarts must not run while the service manager is still finishing boot: an
# smctl issued then can stall until the timeout (step 5b run 4). Wait for the
# uptime gate with a "waiting" popup instead of failing.
# 1.3.0, installed: the dongle and its network start at 60 s, because they do
# not touch the car's services. Those are restarted from 80 s on, if all three
# have kept their process since the first look (services_settled). In 5b run 4 a
# restart at 49 s hung, and one at 109 s worked. boot.sh sets WAA_SLOW_START after
# any start that went wrong: then the 120 s wait applies again.
# 1.4.1: 45 instead of 60: only the dongle and its network start this early. The
# restarts still wait for services_settled below.
FAST_MIN=${WAA_FAST_MIN:-45}
FAST_RESTART=${WAA_FAST_RESTART:-80}
FAST_FLOOR=${WAA_FAST_FLOOR:-55}
# 1.4.1: seconds jciAAPA must be stable before the BDS restart. aapa_still_up
# checks it again after BDS had its own STABLE_SECS, so it is watched no shorter.
FAST_STABLE=${WAA_FAST_STABLE:-3}
[ "$FAST_STABLE" -le "$STABLE_SECS" ] || FAST_STABLE=$STABLE_SECS
aapa_still_up() {
    [ "$FAST" = 1 ] || return 0
    [ "$(proc_pid "$AAPA")" = "$NEW_PID" ] && on_bus com.jci.aapa
}
[ "$RESIDENT" = 1 ] && [ "${WAA_SLOW_START:-0}" = 0 ] && FAST=1 || FAST=0
# 1.4.0: the service manager (sm -e) writes each of its commands to this file at
# once. This one appears only when no service of the car is still starting, which
# is what the restart at 49 s ran into. Seen in Mazda's binary, not yet in a run:
# so never before FAST_FLOOR, and without the signal at FAST_RESTART as in 1.3.2.
SM_EVENTS="$WAA_ROOT/tmp/smevents.txt"
sm_running() { grep -q SM_SERVER_CMD_RUNNING "$SM_EVENTS" 2>/dev/null; }
# 1.4.2: about 20 s after our BDS restart Mazda's Bluetooth connection manager
# (jciBCA, which depends on BDS) exits and is started again. A phone answered
# at that moment had to try twice. $1 = uptime of the BDS restart. The wait ends
# BCA_SECS after that restart at the latest: then it goes on as in 1.4.1.
BCA_SECS=${WAA_BCA_SECS:-30}
BCA_SETTLE=${WAA_BCA_SETTLE:-2}
FIRST_EVENT=1
# $1 = service, $2 = STARTED or STOPPED, $3 = uptime: has it been since then?
sm_event() {
    awk -F, -v s="$1" -v e="SM_SVC_CMD_$2" -v t="$3" '$2 == s && $3 == e && $NF + 0 >= t + 0 { f = 1 } END { exit !f }' "$SM_EVENTS" 2>/dev/null
}
bca_back() { sm_event jciBCA STARTED "$1"; }
bca_wait() {
    local n limit=$BCA_SECS
    grep -q ',jciBCA,' "$SM_EVENTS" 2>/dev/null || { kv bca_wait no-file; return 0; }
    until bca_back "$1"; do
        # 1.5.0: gone and not back yet: the phone would meet the same trouble.
        [ "$limit" != "$BCA_SECS" ] || ! sm_event jciBCA STOPPED "$1" || limit=$((BCA_SECS + 15))
        if [ $(($(up_now) - $1)) -ge "$limit" ]; then
            kv bca_wait timeout
            mark bca-timeout
            return 0
        fi
        sleep 1
    done
    mark bca-back
    sleep "$BCA_SETTLE"
    kv bca_wait ok
    # The phone may have called more than once meanwhile: only the last call counts.
    n=$(wc -l < "$WORK/pty.events")
    [ "$n" -le 1 ] || FIRST_EVENT=$n
}
# 1.6.6: uptime at which process $1 started, from the kernel (field 22 of its
# stat, in 1/100 s). Anything that cannot be right counts as "just now".
proc_since() {
    local now s
    now=$(up_now)
    s=$(sed 's/^.*) //' "$WAA_ROOT/proc/$1/stat" 2>/dev/null | awk '{ printf "%d", $20 / 100; exit }')
    case "$s" in ''|*[!0-9]*) s=$now ;; esac
    [ "$s" -gt 0 ] && [ "$s" -le "$now" ] || s=$now
    echo "$s"
}
up_now() { local u rest; read -r u rest < "$WAA_ROOT/proc/uptime"; echo "${u%%.*}"; }
services_up() {
    proc_pid "$AAPA" >/dev/null && proc_pid aap_service >/dev/null && first_pid bds >/dev/null &&
        on_bus com.jci.aapa && on_bus com.jci.bds
}
services_same() {
    [ "$(proc_pid "$AAPA")" = "$AAPA_PID" ] && [ "$(proc_pid aap_service)" = "$SVC_PID" ] && [ "$(first_pid bds)" = "$BDS_PID" ]
}
# 1.5.1: called at every step of the Wi-Fi start: the BDS restart no longer waits
# for the network. Only on the service manager's own signal; without it, or if a
# service was replaced, services_settled decides later as before.
bds_early() {
    [ "$FAST" = 1 ] && [ "$BDS_RESTARTED" = 0 ] || return 0
    [ "$(up_now)" -ge "$FAST_FLOOR" ] && sm_running && services_same || return 0
    kv start_signal sm-running
    kv fast_start yes
    kv restart_at_s "$(cap999 "$(up_now)")"
    bds_begin
}
services_settled() {
    [ "$FAST" = 1 ] || return 0
    while :; do
        if [ "$(up_now)" -ge "$FAST_FLOOR" ] && sm_running; then kv start_signal sm-running; break; fi
        if [ "$(up_now)" -ge "$FAST_RESTART" ]; then
            [ -f "$SM_EVENTS" ] && kv start_signal none || kv start_signal no-file
            break
        fi
        sleep 1
    done
    if ! services_same; then
        kv fast_start unsettled
        while [ "$(up_now)" -lt "$UPTIME_MIN" ]; do sleep 1; done
        AAPA_PID=$(proc_pid "$AAPA") && SVC_PID=$(proc_pid aap_service) && BDS_PID=$(first_pid bds) ||
            fail services-not-ready "The car's Android Auto services are not ready."
    else kv fast_start yes
    fi
    kv restart_at_s "$(cap999 "$(up_now)")"
}
wait_boot() {
    local deadline now
    if [ "$FAST" = 1 ]; then
        while [ "$(up_now)" -lt "$UPTIME_MIN" ]; do
            { [ "$(up_now)" -ge "$FAST_MIN" ] || sm_running; } && services_up && return 0
            sleep 1
        done
    fi
    deadline=$(($(date +%s) + UPTIME_TIMEOUT))
    popup "Waiting for the car to finish starting up.\nWireless Android Auto continues by itself..."
    while [ "$(date +%s)" -lt "$deadline" ]; do
        now=$(cut -d. -f1 "$WAA_ROOT/proc/uptime" 2>/dev/null)
        case "$now" in ''|*[!0-9]*) ;; *)
            [ "$now" -ge "$UPTIME_MIN" ] && return 0 ;;
        esac
        sleep 2
    done
    return 1
}
restart_aapa() {
    LD_LIBRARY_PATH="$WAA_ROOT/jci/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
        timeout -s KILL -t 60 "$WAA_ROOT/jci/sm/smctl" -r -n jciAAPA >/dev/null 2>&1
}
restart_bds() {
    LD_LIBRARY_PATH="$WAA_ROOT/jci/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
        timeout -s KILL -t 20 "$WAA_ROOT/jci/sm/smctl" -r -n bds >/dev/null 2>&1
}
# READY_SECS from "from" on, by the time since power-on: the car's clock jumps
# when GPS sets it. "n" counts the rounds, should that time not be readable.
wait_more() { n=$((n + 1)); [ "$n" -le "$READY_SECS" ] && [ $(($(up_now) - from)) -lt "$READY_SECS" ]; }
# Prints the new jciAAPA PID once it differs from $1, owns com.jci.aapa and
# stays the same PID for STABLE_SECS.
wait_aapa() {
    local previous=$1 pid n=0 from
    from=$(up_now)
    while wait_more; do
        pid=$(proc_pid "$AAPA")
        if [ -n "$pid" ] && [ "$pid" != "$previous" ] && on_bus com.jci.aapa; then
            sleep "${2:-$STABLE_SECS}"
            [ "$(proc_pid "$AAPA")" = "$pid" ] || return 1
            # One question that gets no answer in time ends nothing: asked again.
            if on_bus com.jci.aapa; then
                printf '%s\n' "$pid"
                return 0
            fi
        fi
        sleep 1
    done
    return 1
}
# Prints the PID of the new BDS once it has read the wanted configuration and
# is on the bus.
wait_bds_new() {
    local previous=$1 expected=$2 pid n=0 from
    from=$(up_now)
    while wait_more; do
        pid=$(first_pid bds)
        if [ -n "$pid" ] && [ "$pid" != "$previous" ] && bds_same "$pid" "$expected"; then
            printf '%s\n' "$pid"
            return 0
        fi
        sleep 1
    done
    return 1
}
bds_same() {
    [ "$(first_pid bds)" = "$1" ] &&
        [ "$(sha256_of "$WAA_ROOT/tmp/BdsConfiguration.xml")" = "$2" ] && on_bus com.jci.bds
}
wait_bds_ready() {
    local pid
    pid=$(wait_bds_new "$1" "$2") || return 1
    sleep "$STABLE_SECS"
    bds_same "$pid" "$2"
}
rand_hex() {
    od -An -tx1 -N "$1" "$WAA_ROOT/dev/urandom" 2>/dev/null | tr -d ' \n'
}
ensure_credentials() {
    local ssid psk stripped
    if [ -f "$CRED" ] && [ ! -L "$CRED" ]; then
        ssid=$(sed -n 's/^ssid=//p' "$CRED" | head -n 1 | tr -d '\r')
        psk=$(sed -n 's/^psk=//p' "$CRED" | head -n 1 | tr -d '\r')
        # Printable ASCII only (space to ~ under LC_ALL=C, first line only
        # so a doubled key cannot smuggle a newline into hostapd.conf).
        stripped=$(printf '%s' "$ssid:$psk" | tr -d ' -~')
        if [ -z "$stripped" ]; then
            [ "${#ssid}" -ge 1 ] && [ "${#ssid}" -le 32 ] &&
                [ "${#psk}" -ge 8 ] && [ "${#psk}" -le 63 ] && return 0
        fi
    fi
    ssid="AA-$(rand_hex 3)"
    psk=$(rand_hex 12)
    [ "${#ssid}" = 9 ] && [ "${#psk}" = 24 ] || return 1
    ( umask 077; printf 'ssid=%s\npsk=%s\n' "$ssid" "$psk" > "$CRED" ) || return 1
}
# Opt-in live inspection: a user-supplied SSH public key on the stick
# (WAA-SSH.pub) enables the SSH hold after the session starts. Validated
# here, before anything is mutated: exactly one LF-terminated line,
# ssh-rsa/ecdsa/ed25519, base64 body, short optional comment.
ensure_sshkey() {
    local line algo body comment stripped
    SSH=0
    [ -f "$SSH_PUB" ] || return 0
    [ ! -L "$SSH_PUB" ] || return 1
    [ "$(wc -l < "$SSH_PUB" 2>/dev/null)" = 1 ] || return 1
    line=$(head -n 1 "$SSH_PUB" 2>/dev/null | tr -d '\r') || return 1
    algo=${line%% *}
    case "$algo" in
        ssh-rsa|ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521) ;;
        *) return 1 ;;
    esac
    body=${line#* }; body=${body%% *}
    [ -n "$body" ] && [ "${#body}" -ge 20 ] && [ "${#body}" -le 736 ] || return 1
    stripped=$(printf '%s' "$body" | tr -d 'A-Za-z0-9+/=')
    [ -z "$stripped" ] || return 1
    comment=${line#* }; comment=${comment#* }
    # Printable-ASCII check via tr (same idiom as ensure_credentials): a
    # literal space inside a case class breaks this shell's parser, and
    # quoting it there breaks matching instead.
    stripped_comment=$(printf '%s' "$comment" | tr -d ' -~')
    [ -z "$stripped_comment" ] || return 1
    [ "${#line}" -le 1024 ] || return 1
    SSH=1
    return 0
}
# Only allowlisted shim status lines are read; anything else is ignored.
status_value() {
    sed -n "s/^$1=\\($2\\)\$/\\1/p" "$STATUS" 2>/dev/null
}
# Refresh the shim-owned session facts at a single observation point.  The
# watch loop used to retain stale values while callbacks arrived during its
# final handshake/read interval, which made the report disagree with the
# periodic samples.
refresh_session_status() {
    local v
    grep -q '^tcp_conn$' "$STATUS" 2>/dev/null && tcp=yes
    [ "$tcp" = yes ] && coex_late_off
    sta_kick_check
    v=$(status_value start_session '-\{0,1\}[0-9][0-9]*' | tail -n 1)
    [ -n "$v" ] && start_last=$v
    grep -q '^session=769$' "$STATUS" 2>/dev/null && sess_connecting=yes
    grep -q '^session=770$' "$STATUS" 2>/dev/null && sess_connected=yes
}
# Whether the phone has opened the AA TCP connection, even half-open: any
# :5288 (0x14A8) socket other than the LISTEN entry in /proc/net/tcp now,
# or in a link sample so far. RUN99's watch ended while it sat in SYN_RECV
# (7:04-7:28, absent in the 7:17 and 7:19 samples), before any shim line;
# tcp_conn came at 7:31 and the 769:280 drop at 7:40.
aa_socket_seen() {
    awk 'FNR > 1 { split($2, a, ":"); if (a[2] == "14A8" && $4 != "0A") { f = 1; exit } }
         END { exit !f }' "$WAA_ROOT/proc/net/tcp" 2>/dev/null && return 0
    grep -q ' tcp_n=[1-9]' "$WORK/link-samples" 2>/dev/null
}
# After a restart timeout the workspace still holds the shim's status, so
# record the allowlisted lines plus whether a new process exists, is on the
# bus and maps the shim, before cleanup removes everything.
capture_shim_state() {
    local pid shim_version shim_load creates
    pid=$(proc_pid "$AAPA") || pid=""
    if [ -n "$pid" ]; then kv capture_aapa present; else kv capture_aapa absent; fi
    if [ -n "$pid" ] && on_bus com.jci.aapa; then kv capture_bus yes; else kv capture_bus no; fi
    if [ -n "$pid" ] && [ -n "$SHIM_INO" ] && [ "$(mapped_ino "$pid")" = "$SHIM_INO" ]; then
        kv capture_maps_shim yes
    else
        kv capture_maps_shim no
    fi
    shim_version=$(status_value shim '[0-9][0-9.]*' | head -n 1)
    shim_load=$(status_value load 'ok\|dlopen-failed\|missing-[0-9]*' | head -n 1)
    creates=$(status_value create_session '-\{0,1\}[0-9][0-9]*')
    kv capture_shim_version "${shim_version:-none}"
    kv capture_shim_load "${shim_load:-none}"
    kv capture_create_calls "$(printf '%s' "$creates" | grep -c .)"
}

# The server's samples (phone sends) and, from 1.0.45, the car client's
# (car sends), in that order.
throughput_export() {
    [ -n "$WORK" ] && [ -n "$OUT" ] || return 0
    [ -r "$WORK/throughput-samples" ] || [ -r "$WORK/throughput-samples.send" ] || return 0
    cat "$WORK/throughput-samples" "$WORK/throughput-samples.send" 2>/dev/null |
        grep -E '^[0-9]{1,3}:[0-9]{1,2} dir=(up|down) start_ds=[0-9]{1,3} end_ds=[0-9]{1,3} kib=[0-9]{1,3} mbps_x10=[0-9]{1,3}$' |
        head -n 512 > "$OUT/throughput-samples.tmp"
    mv "$OUT/throughput-samples.tmp" "$OUT/throughput-samples.txt"
}
throughput_stop() {
    local i=0
    if [ -n "$IPERF_PID" ]; then
        kill "$IPERF_PID" 2>/dev/null
        while kill -0 "$IPERF_PID" 2>/dev/null && [ "$i" -lt 5 ]; do sleep 1; i=$((i + 1)); done
        kill -s KILL "$IPERF_PID" 2>/dev/null
        wait "$IPERF_PID" 2>/dev/null
        IPERF_PID=
    fi
    if [ -n "$IPERF_FILTER_PID" ]; then
        # The writer has exited, so give the filter a bounded chance to
        # drain the FIFO before stopping it. No raw CSV file is created.
        i=0
        while kill -0 "$IPERF_FILTER_PID" 2>/dev/null && [ "$i" -lt 2 ]; do sleep 1; i=$((i + 1)); done
        kill "$IPERF_FILTER_PID" 2>/dev/null
        wait "$IPERF_FILTER_PID" 2>/dev/null
        IPERF_FILTER_PID=
    fi
    throughput_export
}
# 1.0.43: an empty WAA-CHANNEL-<n> file on the USB (n = 1-11) fixes the AP
# channel for the wireless and speed modes, so channels can be compared at
# one parking spot (RUN106: the car's beacons barely reached the phone on
# channel 6). It also turns off the no-station channel retry. Two or more
# such files are a conflict and keep the default.
channel_override() {
    local n found= list="1 2 3 4 5 6 7 8 9 10 11"
    if [ "$USBWIFI" = 1 ]; then
        list="$list 36 40 44 48"
        if flag WAA-USB-WIFI-24; then UW_BAND=24; CH=11; else UW_BAND=5; CH=36; fi
    fi
    for n in $list; do
        flag "WAA-CHANNEL-$n" || continue
        [ -z "$found" ] || { kv ap_channel_force conflict; return 0; }
        found=$n
    done
    [ -n "$found" ] || { kv ap_channel_force none; kv ap_band "$UW_BAND"; return 0; }
    CH=$found
    CH_FORCED=$found
    if [ "$found" -gt 14 ]; then UW_BAND=5; else UW_BAND=24; fi
    kv ap_band "$UW_BAND"
    kv ap_channel_force "$found"
}
# 1.0.44 (after RUN107): on channel 11 the car still sent only about 14
# frames/s while the phone sent 100+ in the same air, and the driver's
# FW_TX_BUSY flag (bit 7) was set whenever BE pinned at 16. An empty
# WAA-EDCA-FAST sets the AP's own BE transmit queue (hostapd
# tx_queue_data2) to AIFSN 1, CWmin 3, CWmax 7 and a 1.5 ms burst, which is
# hostapd's default for the AP's VO queue. The parameters advertised to
# the phone (wmm_ac_*) are unchanged. hostapd hands them to mac80211, and
# wl1271_op_conf_tx sends them to the firmware (wl1271_acx_ac_cfg).
edca_override() {
    if flag WAA-EDCA-FAST; then EDCA=fast; else EDCA=default; fi
    kv ap_edca "$EDCA"
}
# 1.0.58b (after RUN157): in the AA runs with a tx-trace (RUN132, RUN134,
# RUN141, RUN156) 75-90 % of the frames the phone ACKed went at 1 Mbit/s
# (rate index 21), while RUN152's speed run sent at MCS7. hostapd's default
# rate set for hw_mode=g has CCK basic rates (1, 2, 5.5, 11 Mbit/s), so the
# 324A driver's unicast policies keep CCK and the beacon template uses 1
# Mbit/s. An empty WAA-AP-OFDM sets basic_rates 6/12/24 and supported_rates
# 6-54 Mbit/s: wl1271_init_ap_rates then limits the unicast policies to
# OFDM plus MCS rates, and beacons go at 6 Mbit/s.
rates_override() {
    if flag WAA-AP-OFDM; then RATES=ofdm; else RATES=default; fi
    kv ap_rates "$RATES"
}
# 1.0.60 (sweep net.md): mac80211 maps an IPv4 packet's DSCP>>5 to its
# 802.1d priority and wl12xx dequeues VO first, so CS6 lifts aap_service's
# SYN-ACKs, pushed and >100-byte segments out from behind the queued
# best-effort frames (pure ACKs and stale retransmissions) during a radio
# hold. Only the car's own TCP 5288 output on wlan0 is marked. The three
# netfilter modules are stock 324A files jci-fw.sh does not load; they stay
# loaded after the run (a reboot unloads them), the chain is removed.
dscp_up() {
    local m sub
    if flag WAA-DSCP-OFF; then kv ap_dscp off; return 0; fi
    for m in iptable_mangle xt_DSCP xt_length; do
        grep -q "^$m " "$WAA_ROOT/proc/modules" 2>/dev/null && continue
        case "$m" in iptable_mangle) sub=ipv4/netfilter ;; *) sub=netfilter ;; esac
        insmod "$DSCP_MODS/$sub/$m.ko" >/dev/null 2>&1 || { kv ap_dscp "insmod-fail"; return 0; }
    done
    iptables -t mangle -N waa_prio >/dev/null 2>&1 || { kv ap_dscp chain-fail; return 0; }
    DSCP_CHAIN=1
    if iptables -t mangle -A waa_prio -p tcp --tcp-flags SYN SYN -j DSCP --set-dscp-class CS6 >/dev/null 2>&1 &&
        iptables -t mangle -A waa_prio -p tcp --tcp-flags PSH PSH -j DSCP --set-dscp-class CS6 >/dev/null 2>&1 &&
        iptables -t mangle -A waa_prio -m length --length 101:65535 -j DSCP --set-dscp-class CS6 >/dev/null 2>&1 &&
        iptables -t mangle -A OUTPUT -o "$IF" -p tcp --sport "$PORT" -j waa_prio >/dev/null 2>&1; then
        DSCP_CHAIN=2
        kv ap_dscp cs6
    else
        dscp_down
        kv ap_dscp rule-fail
    fi
}
dscp_down() {
    [ "$DSCP_CHAIN" = 2 ] && iptables -t mangle -D OUTPUT -o "$IF" -p tcp --sport "$PORT" -j waa_prio 2>/dev/null
    if [ "$DSCP_CHAIN" != 0 ]; then
        iptables -t mangle -F waa_prio 2>/dev/null
        iptables -t mangle -X waa_prio 2>/dev/null
        DSCP_CHAIN=0
    fi
}
# 1.0.60 (sweep aap.md F2-F4): aap_service gives up on a phone after 5 s of
# silence on the session socket (SO_RCVTIMEO, drop 280), 3 s without a ping
# answer (271) and 18 s from start to service discovery (ByeBye 3), all
# shorter than this radio's 8-13 s holds. An empty WAA-AAP-TIMEOUTS raises
# them to 30 s, 15 s and 60 s by writing three literal-pool words in the
# RUNNING aap_service (/proc/PID/mem, as the user-approved RUN186 write did);
# no restart, no bind mount, nothing on disk. Each word has one reader that
# loads it per session (prepare_device, the ping thread's start, the
# CONNECTING timer's run), so the next session sees the new values. All
# three are read back as stock first (the stick already hash-checked the
# file; the maps line confirms the text mapping), any mismatch writes
# nothing, and cleanup writes the stock words back. Sites: VA (file+0x8000),
# stock word, new word, little-endian.
AAP_TMO_SITES="0x32660:88130000:30750000 0x3c7e8:b80b0000:983a0000 0x190b8:50460000:60ea0000"
svc_word() {
    dd if="$WAA_ROOT/proc/$1/mem" bs=4 skip=$(($2 / 4)) count=1 2>/dev/null | od -An -tx1 | tr -d ' \n'
}
svc_put() {
    local h=$3 b1 b2 b3 b4
    b1=${h%??????}; h=${h#??}; b2=${h%????}; h=${h#??}; b3=${h%??}; b4=${h#??}
    printf "$(printf '\\%03o\\%03o\\%03o\\%03o' $((0x$b1)) $((0x$b2)) $((0x$b3)) $((0x$b4)))" |
        dd of="$WAA_ROOT/proc/$1/mem" bs=4 seek=$(($2 / 4)) count=1 conv=notrunc 2>/dev/null
}
# $1 = which column to compare against (2 stock, 3 new); prints the count of
# sites whose live word matches it.
# 1.0.61: an empty WAA-AAP-PING (without WAA-AAP-TIMEOUTS) patches only the
# ping word, 3 s -> 15 s: RUN199 reached CONNECTED twice and both sessions
# died 271 while car frames sat 3-4.5 s in the chip; the 30 s / 60 s words
# made dead CONNECTING attempts last a minute (RUN198).
AAP_TMO_N=3
AAP_TMO_MS=30000:15000:60000
aap_tmo_count() {
    local site a w n=0
    for site in $AAP_TMO_SITES; do
        a=${site%%:*}; w=${site#*:}
        [ "$1" = 3 ] && w=${w#*:} || w=${w%:*}
        [ "$(svc_word "$SVC_PID" "$a")" = "$w" ] && n=$((n + 1))
    done
    printf '%s' "$n"
}
aap_tmo_write() {
    local site a w
    for site in $AAP_TMO_SITES; do
        a=${site%%:*}; w=${site#*:}
        [ "$1" = 3 ] && w=${w#*:} || w=${w%:*}
        svc_put "$SVC_PID" "$a" "$w"
    done
}
# 1.4.0: Mazda gives the audio channel back 200 ms (guidance) or 500 ms (voice)
# after the phone's stop message, while the end of the sentence may still be
# playing. In AudioManager::StartDelayStreamStopTimer (blmjciaapa.so) the guidance
# case is pointed at the voice constant, and that becomes 999 ms. Music keeps its
# 200 ms. Memory of the running jciAAPA only: its next restart is stock again.
VT_LDR=0xade50 VT_NS=0xae01c
vt_read() { dd if="$WAA_ROOT/proc/$1/mem" bs=4 skip=$(($2 * 1024 + $3 / 4)) count=1 2>/dev/null | od -An -tx1 | tr -d ' \n'; }
vt_write() { printf "$4" | dd of="$WAA_ROOT/proc/$1/mem" bs=4 seek=$(($2 * 1024 + $3 / 4)) count=1 conv=notrunc 2>/dev/null; }
voice_tail_apply() {
    local pid base
    [ "$SET_TAIL" = on ] || { kv voice_tail off; return 0; }
    pid=$(proc_pid "$AAPA") || { kv voice_tail no-process; return 0; }
    base=$(awk '$2 == "r-xp" && $3 == "00000000" && $NF ~ /\/blmjciaapa\.so$/ { sub(/-.*/, "", $1); print $1; exit }' "$WAA_ROOT/proc/$pid/maps" 2>/dev/null)
    case "$base" in *[!0-9a-f]*|????|???|??|?|'') kv voice_tail no-map; return 0 ;; esac
    # In pages: the shell counts in 32 bits with a sign.
    base=0x${base%???}
    [ "$(vt_read "$pid" "$base" "$VT_LDR"):$(vt_read "$pid" "$base" "$VT_NS")" = c0319fe5:0065cd1d ] ||
        { kv voice_tail mismatch; return 0; }
    # The constant first: each step alone leaves working code.
    vt_write "$pid" "$base" "$VT_NS" '\300\207\213\073'
    [ "$(vt_read "$pid" "$base" "$VT_NS")" = c0878b3b ] && vt_write "$pid" "$base" "$VT_LDR" '\304\061\237\345'
    if [ "$(vt_read "$pid" "$base" "$VT_LDR"):$(vt_read "$pid" "$base" "$VT_NS")" = c4319fe5:c0878b3b ]; then
        kv voice_tail 999ms
    else
        vt_write "$pid" "$base" "$VT_LDR" '\300\061\237\345'
        vt_write "$pid" "$base" "$VT_NS" '\000\145\315\035'
        kv voice_tail write-fail
    fi
}
aap_timeouts_apply() {
    [ "$AAP_TMO_DONE" = 0 ] || return 0
    AAP_TMO_DONE=1
    if ! flag WAA-AAP-TIMEOUTS; then
        flag WAA-AAP-PING || { kv aap_timeouts off; return 0; }
        # 1.0.62: RUN201 stayed CONNECTED 25 s with the ping at 15 s, then
        # died 280 (5 s receive timeout) during a 6-8 s chip hold, so the
        # receive timeout goes to 15 s too; CONNECTING stays 18 s.
        AAP_TMO_SITES="0x3c7e8:b80b0000:983a0000 0x32660:88130000:983a0000"
        AAP_TMO_N=2
        AAP_TMO_MS=ping:15000,recv:15000
    fi
    grep -q '^00008000-[0-9a-f]* r-xp 00000000 .* /usr/bin/aap_service$' "$WAA_ROOT/proc/$SVC_PID/maps" 2>/dev/null ||
        { AAP_TMO=no-map; kv aap_timeouts no-map; return 0; }
    [ "$(aap_tmo_count 2)" = "$AAP_TMO_N" ] || { AAP_TMO=mismatch; kv aap_timeouts mismatch; return 0; }
    aap_tmo_write 3
    if [ "$(aap_tmo_count 3)" = "$AAP_TMO_N" ]; then
        AAP_TMO=patched
        kv aap_timeouts patched
        kv aap_timeouts_ms "$AAP_TMO_MS"
        mark aap-timeouts-patched
    else
        aap_tmo_write 2
        AAP_TMO=write-fail
        kv aap_timeouts write-fail
        [ "$(aap_tmo_count 2)" = "$AAP_TMO_N" ] && kv aap_timeouts_restore ok || kv aap_timeouts_restore failed
    fi
}
aap_timeouts_restore() {
    [ "$AAP_TMO" = patched ] || return 0
    AAP_TMO=restored
    if [ "$(proc_pid aap_service)" != "$SVC_PID" ]; then kv aap_timeouts_restore restarted; return 0; fi
    aap_tmo_write 2
    if [ "$(aap_tmo_count 2)" = "$AAP_TMO_N" ]; then kv aap_timeouts_restore ok
    else kv aap_timeouts_restore failed
    fi
}
# 1.0.68: raw AAC-LC media plays. RUN217 (WAA-AA-AAC) had the least lag
# but was silent: the phone sends raw AAC-LC frames and libaap_adplayer's
# codec-1 pipeline (appsrc ! aacparse ! beepdec, no caps) cannot frame
# them. An empty WAA-AAC-HOOK (with WAA-AA-AAC) writes aac-hook.bin (from
# aac-hook.S) into the slack of the RUNNING aap_service's last text page
# (0x1eb800; the R E LOAD ends at 0x1eb668) and points the bl at 0x4ca14
# (aap_audioplayer_push_buffer -> aap_plat_aplayer_process_data@plt) at
# it. For the media stream (0xa03) on player codec 1 it drops the 2-byte
# AudioSpecificConfig and copies each frame behind a 7-byte ADTS header
# (one push of len + 7); everything else is a tail call. Counters sit in
# the zeroed slack after .bss (0x1f9f00). Same /proc/PID/mem route as the
# timers: every stock byte is checked first, any mismatch writes nothing.
# Cleanup reports the counters and writes the stock bl back. The cave
# stays in RAM, unreachable: a thread blocked in a push could still return
# into it. A crash resets the board (sm.conf reset_board=yes), which also
# drops the patch.
AAC_HOOK_FLAG="$USB/WAA-AAC-HOOK"
AAC_HOOK_BIN="$USB/aac-hook.bin"
AAC_HOOK_SHA256=e263b2d815fb40235f82cd9e99e574fc539cbc6f4776434c555d63e1fbc7dd74
AAC_HOOK_CAVE=0x1eb800
AAC_HOOK_WORDS=117
AAC_HOOK_CAVE_SHA256=ac4ea525037f51dc0c8c3451c9c5de35f171efa0a64aa2ff348c9faa7c79ac2a
AAC_HOOK_SITE=0x4ca14
AAC_HOOK_STOCK=5527ffeb
AAC_HOOK_BL=797b06eb
AAC_HOOK_STATS=0x1f9f00
AAC_HOOK_ZERO_SHA256=66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925
AAC_HOOK=off
# sha256 of $2 words of aap_service memory from address $1.
svc_range_sha() {
    local t="$WAA_ROOT/tmp/waa-aac-hook.chk" s
    rm -f "$t"
    dd if="$WAA_ROOT/proc/$SVC_PID/mem" of="$t" bs=4 skip=$(($1 / 4)) count="$2" 2>/dev/null
    s=$(sha256_of "$t")
    rm -f "$t"
    printf '%s' "$s"
}
aac_hook_apply() {
    [ -e "$AAC_HOOK_FLAG" ] || { kv aac_hook off; return 0; }
    [ "$AA_MEDIA" = aac ] || { AAC_HOOK=no-aac; kv aac_hook no-aac; return 0; }
    grep -q '^00008000-001ec000 r-xp 00000000 .* /usr/bin/aap_service$' "$WAA_ROOT/proc/$SVC_PID/maps" 2>/dev/null &&
        grep -q '^001f3000-001fa000 rw-p ' "$WAA_ROOT/proc/$SVC_PID/maps" 2>/dev/null ||
        { AAC_HOOK=no-map; kv aac_hook no-map; return 0; }
    [ "$(sha256_of "$AAC_HOOK_BIN")" = "$AAC_HOOK_SHA256" ] || { AAC_HOOK=bad-blob; kv aac_hook bad-blob; return 0; }
    if [ "$(svc_word "$SVC_PID" "$AAC_HOOK_SITE")" != "$AAC_HOOK_STOCK" ] ||
        [ "$(svc_range_sha "$AAC_HOOK_CAVE" "$AAC_HOOK_WORDS")" != "$AAC_HOOK_CAVE_SHA256" ] ||
        [ "$(svc_range_sha "$AAC_HOOK_STATS" 8)" != "$AAC_HOOK_ZERO_SHA256" ]; then
        AAC_HOOK=mismatch; kv aac_hook mismatch; return 0
    fi
    dd if="$AAC_HOOK_BIN" of="$WAA_ROOT/proc/$SVC_PID/mem" bs=4 seek=$((AAC_HOOK_CAVE / 4)) conv=notrunc 2>/dev/null
    if [ "$(svc_range_sha "$AAC_HOOK_CAVE" "$AAC_HOOK_WORDS")" != "$AAC_HOOK_SHA256" ]; then
        AAC_HOOK=write-fail; kv aac_hook write-fail; return 0
    fi
    svc_put "$SVC_PID" "$AAC_HOOK_SITE" "$AAC_HOOK_BL"
    if [ "$(svc_word "$SVC_PID" "$AAC_HOOK_SITE")" = "$AAC_HOOK_BL" ]; then
        AAC_HOOK=patched
        kv aac_hook patched
        mark aac-hook-patched
    else
        svc_put "$SVC_PID" "$AAC_HOOK_SITE" "$AAC_HOOK_STOCK"
        AAC_HOOK=write-fail
        kv aac_hook write-fail
        [ "$(svc_word "$SVC_PID" "$AAC_HOOK_SITE")" = "$AAC_HOOK_STOCK" ] && kv aac_hook_restore ok || kv aac_hook_restore failed
    fi
}
# Counters: frames, configs, oversize, last config, header word, largest frame.
aac_hook_counts() {
    local w
    w=$(dd if="$WAA_ROOT/proc/$SVC_PID/mem" bs=4 skip=$((AAC_HOOK_STATS / 4)) count=6 2>/dev/null | od -An -tu4)
    set -- $w
    [ $# = 6 ] || { kv aac_hook_counts unreadable; return 0; }
    kv aac_hook_counts "frames:$1,configs:$2,oversize:$3,max:$6"
    kv aac_hook_config "$(printf '%04x' "$4")"
    kv aac_hook_header "$(printf '%x' "$5")"
}
aac_hook_restore() {
    [ "$AAC_HOOK" = patched ] || return 0
    AAC_HOOK=restored
    if [ "$(proc_pid aap_service)" != "$SVC_PID" ]; then kv aac_hook_restore restarted; return 0; fi
    aac_hook_counts
    svc_put "$SVC_PID" "$AAC_HOOK_SITE" "$AAC_HOOK_STOCK"
    if [ "$(svc_word "$SVC_PID" "$AAC_HOOK_SITE")" = "$AAC_HOOK_STOCK" ]; then kv aac_hook_restore ok
    else kv aac_hook_restore failed
    fi
}
# 1.0.58c, after RUN161/162: the lag is AA flow control, not Wi-Fi (12.7
# Mbit/s phone->car, 30-50 ms ping). The phone runs out of its 24 unacked
# MEDIA frames and drops video frames on ack timeouts. aap_service reads
# fps from video/resolution/fps, but the stock XML puts <fps> under
# <video>, so the phone gets the 60 fps default. Media audio is
# PCM_48KHZ_2 (1.5 Mbit/s); aap_service and libaap_adplayer (aacparse +
# beepdec) also support AAC_LC_48KHZ_2. WAA-AA-30FPS adds <fps>30</fps>
# inside <resolution>; WAA-AA-AAC switches stream_media to AAC_LC_48KHZ_2.
# Copies live in $AAWL and are bound over the stock files before the
# jciAAPA restart; cleanup unbinds them before the restore restart.
# 1.0.67: WAA-AA-ADTS switches stream_media to AAC_LC_ADTS_48KHZ_2 instead
# (see ATTR_FPS_ADTS_SHA256); it wins over WAA-AA-AAC.
aa_media_flag() {
    if flag WAA-AA-ADTS; then printf adts
    elif flag WAA-AA-AAC; then printf aac
    else printf pcm
    fi
}
aa_media_type() {
    case "$1" in
        adts) printf AAC_LC_ADTS_48KHZ_2 ;;
        aac) printf AAC_LC_48KHZ_2 ;;
    esac
}
attr_mount() {
    local media mtype
    AA_FPS=default
    AA_MEDIA=pcm
    media=$(aa_media_flag)
    # The legacy file names take precedence in the shim. Never create
    # them over a combined profile, even if its hash checks failed.
    if [ "$FPS30" != off ] && [ "$media" != pcm ]; then
        if [ "$FPS30" = on ]; then
            AA_FPS=30
            AA_MEDIA=$media
            kv attr_mount combined
        else
            kv attr_mount none
        fi
        kv aa_fps "$AA_FPS"
        kv aa_media "$AA_MEDIA"
        kv aa_attr_copy no
        return 0
    fi
    flag WAA-AA-30FPS && AA_FPS=30
    AA_MEDIA=$media
    mtype=$(aa_media_type "$AA_MEDIA")
    AA_ATTR_COPY=no
    flag WAA-AA-ATTR-COPY && AA_ATTR_COPY=yes
    kv aa_fps "$AA_FPS"
    kv aa_media "$AA_MEDIA"
    kv aa_attr_copy "$AA_ATTR_COPY"
    if [ "$AA_FPS" = default ] && [ "$AA_MEDIA" = pcm ] && [ "$AA_ATTR_COPY" = no ]; then
        kv attr_mount none
        return 0
    fi
    for name in aap_system_attributes.xml aap_system_attributes_UCP.xml; do
        src="$WAA_ROOT/etc/$name"
        dst="$AAWL/$name"
        [ -f "$src" ] || continue
        # -p keeps the stock owner, mode and mtime, so an unedited copy
        # differs from stock only by being a bind mount.
        cp -p "$src" "$dst" || { kv attr_mount copy-failed; return 1; }
        if [ "$AA_FPS" = 30 ]; then
            sed -i 's#<density>\([0-9]*\)</density>#<density>\1</density><fps>30</fps>#' "$dst"
            grep -q '</density><fps>30</fps>' "$dst" || { kv attr_mount edit-failed; return 1; }
        fi
        if [ -n "$mtype" ]; then
            sed -i "/<stream_media>/,/<\/stream_media>/s#<type>PCM_48KHZ_2</type>#<type>$mtype</type>#" "$dst"
            grep -q "<type>$mtype</type>" "$dst" || { kv attr_mount edit-failed; return 1; }
        fi
        if [ "$AA_FPS" = default ] && [ "$AA_MEDIA" = pcm ]; then
            [ "$(sha256_of "$dst")" = "$(sha256_of "$src")" ] || { kv attr_mount copy-differs; return 1; }
        fi
        # 1.0.58f: no bind mount. The shim passes this copy's path to
        # aap_create_session in place of /etc/<same name> (attr_path=override).
        chmod 0644 "$dst" || { kv attr_mount chmod-failed; return 1; }
    done
    kv attr_mount staged
    mark attr-staged
}
attr_umount() {
    [ -n "$ATTR_MOUNTED" ] || return 0
    left=""
    for t in $ATTR_MOUNTED; do
        umount "$t" >/dev/null 2>&1 || umount -l "$t" >/dev/null 2>&1 || left="$left $t"
    done
    ATTR_MOUNTED="$left"
    [ -z "$left" ] && mark attr-unmounted
    [ -z "$left" ]
}
# 1.0.46: an empty WAA-CCA-<hhhh> file (four hex digits) asks cca_set to
# write rx_cca_threshold = 0xhhhh in the wireless and speed modes. Report
# ap_cca_force: none, invalid (only malformed names), conflict (two or
# more valid ones: nothing is written), or the value as two decimal bytes
# hi:lo, like cca_rx_hi/lo.
cca_override() {
    # 1.1.0: TI wl12xx only; the dongle runs the AP.
    [ "$USBWIFI" = 1 ] && { kv ap_cca_force usb-wifi; return 0; }
    local f v found= bad=
    for f in "$USB"/WAA-CCA-*; do
        [ -e "$f" ] || continue
        v=${f##*/WAA-CCA-}
        case "$v" in
            [0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]) ;;
            *) bad=1; continue ;;
        esac
        [ -z "$found" ] || { kv ap_cca_force conflict; return 0; }
        found=$v
    done
    if [ -z "$found" ]; then
        if [ -n "$bad" ]; then kv ap_cca_force invalid; else kv ap_cca_force none; fi
        return 0
    fi
    CCA_FORCE=$found
    kv ap_cca_force "$((0x${found%??})):$((0x${found#??}))"
}
# 1.0.52: the car has two wl128x firmware images. The 324A wl12xx.ko picks
# by the number of started interfaces (wl12xx_chip_wakeup .text+0x3f8c..
# 0x4014: wl12xx_open_count <= 1 loads wl128x-fw-4-sr.bin, more loads
# wl128x-fw-4-mr.bin), so every AP run so far used the single-role image
# (Rev 7.3.10.0.142 in the step-3 kernel logs). An empty WAA-FW-MR file
# asks fw_mr_start to move the AP to the multi-role image (Rev 7.5.7.0.50)
# in the wireless and speed modes. Report ap_fw_force: mr or none.
# 1.0.63: WAA-FW-BCN (see FW_BCN_BOUND). Run with wlan0 down. Report:
# ap_fw_bcn (off|no-calibrator|mismatch|copy-failed|write-failed|
# bind-failed|plt-failed|patched).
fw_word() { od -An -tx1 -j "$((0x19444))" -N 4 "$1" 2>/dev/null | tr -d ' \n'; }
fw_plt_cycle() {
    mark fw-plt-on
    timeout -s KILL -t 30 calibrator dev "$IF" plt power_mode on >/dev/null 2>&1 || return 1
    sleep 1
    mark fw-plt-off
    timeout -s KILL -t 30 calibrator dev "$IF" plt power_mode off >/dev/null 2>&1 || return 1
    sleep 1
}
fw_bcn_apply() {
    # 1.1.0: TI wl12xx only; the dongle runs the AP.
    [ "$USBWIFI" = 1 ] && { kv ap_fw_bcn usb-wifi; return 0; }
    local fw="$WAA_ROOT$FW_BCN_PATH" p="$WORK/fw-sr-bcn.bin"
    if ! flag WAA-FW-BCN; then kv ap_fw_bcn off; return 0; fi
    command -v calibrator >/dev/null 2>&1 || { kv ap_fw_bcn no-calibrator; return 0; }
    [ "$(fw_word "$fw")" = 40f2ff11 ] || { kv ap_fw_bcn mismatch; return 0; }
    cp "$fw" "$p" 2>/dev/null || { kv ap_fw_bcn copy-failed; return 0; }
    printf '\376' | dd of="$p" bs=1 seek="$((0x19446))" count=1 conv=notrunc 2>/dev/null
    if [ "$(fw_word "$p")" != 40f2fe11 ]; then rm -f "$p"; kv ap_fw_bcn write-failed; return 0; fi
    mount -o bind "$p" "$fw" >/dev/null 2>&1 || { rm -f "$p"; kv ap_fw_bcn bind-failed; return 0; }
    FW_BCN_BOUND=1
    mark fw-bcn-bound
    if fw_plt_cycle; then kv ap_fw_bcn patched; mark fw-bcn-plt
    else kv ap_fw_bcn plt-failed
    fi
}
# From recover_stock, after the AP is down: unbind and reload the stock
# image. Report: ap_fw_bcn_restore (ok|umount-failed|plt-failed).
fw_bcn_restore() {
    [ "$FW_BCN_BOUND" = 1 ] || return 0
    mark fw-bcn-restore-begin
    timeout -s KILL -t 5 ifconfig "$IF" down >/dev/null 2>&1
    sleep 1
    mark fw-bcn-restore-down
    if ! umount "$WAA_ROOT$FW_BCN_PATH" >/dev/null 2>&1; then
        kv ap_fw_bcn_restore umount-failed
        return 1
    fi
    FW_BCN_BOUND=0
    rm -f "$WORK/fw-sr-bcn.bin"
    mark fw-bcn-restore-umounted
    if fw_plt_cycle; then kv ap_fw_bcn_restore ok; mark fw-bcn-restored; return 0; fi
    kv ap_fw_bcn_restore plt-failed
    return 1
}
fw_override() {
    # 1.1.0: TI wl12xx only; the dongle runs the AP.
    [ "$USBWIFI" = 1 ] && { kv ap_fw_force usb-wifi; return 0; }
    if flag WAA-FW-MR; then FW_MR=1; kv ap_fw_force mr; else kv ap_fw_force none; fi
}
# The revision in the kernel log's last "firmware booted" line (digits and
# dots only), or nothing when the log has none or cannot be read.
fw_rev() {
    local r
    r=$(dmesg 2>/dev/null | sed -n 's/.*wl12xx: firmware booted (Rev \([0-9][0-9.]*\)).*/\1/p' | tail -n 1)
    case "$r" in ''|*[!0-9.]*) return 0 ;; esac
    [ "${#r}" -le 20 ] && printf '%s' "$r"
}
fw_vif_remove() {
    [ "$FW_VIF_MADE" = 1 ] || return 0
    FW_VIF_MADE=0
    timeout -s KILL -t 5 ifconfig "$FW_VIF" down >/dev/null 2>&1
    if timeout -s KILL -t 5 iw dev "$FW_VIF" del >/dev/null 2>&1; then kv ap_fw_vif_removed yes
    else kv ap_fw_vif_removed no
    fi
}
# With WAA-FW-MR, once hostapd reports the AP enabled and before any phone
# joins: add an idle station interface next to the AP and bring it up. Two
# started interfaces make wl12xx_change_fw_if_needed (.text+0x6484..0x64d0)
# queue its firmware change with no delay; the driver restarts the chip on
# the multi-role image and mac80211 restores the AP. The interface is never
# configured or scanned and fw_vif_remove deletes it after hostapd stops.
# A refused interface leaves the run on the single-role image and says so.
# Report: ap_fw_rev_before, ap_fw_vif (up|add-failed|up-failed),
# ap_fw_rev, ap_fw_switch (yes|no|none: the log gave no revision),
# ap_fw_vif_removed.
fw_mr_start() {
    # 1.1.0: TI wl12xx only; the dongle runs the AP.
    [ "$USBWIFI" = 1 ] && { kv ap_fw_mr usb-wifi; return 0; }
    local before now i=0
    [ "$FW_MR" = 1 ] || return 0
    before=$(fw_rev)
    kv ap_fw_rev_before "${before:-none}"
    mark fw-vif-add
    if [ -e "$WAA_ROOT/sys/class/net/$FW_VIF" ]; then
        FW_VIF_MADE=1
    elif timeout -s KILL -t 5 iw dev "$IF" interface add "$FW_VIF" type managed >/dev/null 2>&1; then
        FW_VIF_MADE=1
    else
        kv ap_fw_vif add-failed
        return 0
    fi
    if ! timeout -s KILL -t 10 ifconfig "$FW_VIF" up >/dev/null 2>&1; then
        kv ap_fw_vif up-failed
        fw_vif_remove
        return 0
    fi
    kv ap_fw_vif up
    now=$before
    while [ "$i" -lt "$FW_WAIT_SECS" ]; do
        now=$(fw_rev)
        [ -n "$now" ] && [ "$now" != "$before" ] && break
        sleep 1
        i=$((i + 1))
    done
    kv ap_fw_rev "${now:-none}"
    if [ -z "$now" ] || [ -z "$before" ]; then kv ap_fw_switch none
    elif [ "$now" != "$before" ]; then kv ap_fw_switch yes; mark fw-switched
    else kv ap_fw_switch no
    fi
    # The restart is invisible to hostapd; still require the AP to answer.
    i=0
    while [ "$i" -lt 15 ]; do
        timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null |
            grep -q '^state=ENABLED' && return 0
        sleep 1
        i=$((i + 1))
    done
    fail fw-mr-ap "The Wi-Fi AP did not come back after the firmware change."
}
run_throughput() {
    local up down lead
    [ -x "$WAA_ROOT/usr/bin/iperf" ] || fail throughput-missing "The car's iperf2 tool is missing."
    cca_read
    mkfifo "$WORK/iperf.fifo" || fail throughput-start "Could not start the Wi-Fi test."
    awk -v car="$IPERF_IP" -v port="$PORT" -v uptime="$WAA_ROOT/proc/uptime" \
        -f "$USB/throughput-watch.awk" < "$WORK/iperf.fifo" > "$WORK/throughput-samples" &
    IPERF_FILTER_PID=$!
    "$WAA_ROOT/usr/bin/iperf" -s -B "$IPERF_IP" -p "$PORT" -i 1 -y C \
        > "$WORK/iperf.fifo" 2>/dev/null &
    IPERF_PID=$!
    sleep 1
    kill -0 "$IPERF_PID" 2>/dev/null && kill -0 "$IPERF_FILTER_PID" 2>/dev/null ||
        fail throughput-start "The Wi-Fi test server did not start."
    kv throughput_server ready
    kv ap_channel "$CH"
    mark throughput-ready
    lead="Join the saved test Wi-Fi on your phone.\nKeep the network even without Internet."
    # 1.0.45: two phases. The phone's tradeoff (-r) reverse connection
    # never arrived in any speed run (RUN105-118: "expected reverse
    # connect did not occur"), so car -> phone was never measured. The
    # phone now sends on its own, then the car sends (throughput_send).
    if ask_for "$SSH_HOLD_SECS" NEXT RESTORE "$lead\nPhone sends first. Run iperf2 (not iperf3):\niperf -c $IPERF_IP -p $PORT -t 15 -i 1\nPress NEXT when it finishes."; then
        throughput_send
    else
        kv throughput_send skipped
    fi
    throughput_stop
    join_stop
    fw_stats_finish
    up=$(grep -c ' dir=up ' "$OUT/throughput-samples.txt" 2>/dev/null)
    down=$(grep -c ' dir=down ' "$OUT/throughput-samples.txt" 2>/dev/null)
    kv throughput_up_samples "$(cap999 "$up")"
    kv throughput_down_samples "$(cap999 "$down")"
    if [ "${up:-0}" -gt 0 ] && [ "${down:-0}" -gt 0 ]; then
        RESULT=complete
        MESSAGE="Wi-Fi test recorded both directions."
    else
        RESULT=throughput-incomplete
        MESSAGE="Wi-Fi test incomplete: one or both directions\nwere not recorded. Check the phone's iperf2 output."
    fi
    mark throughput-end
    exit 0
}
# The phone's address for the car's send: the AP's first lease. Workspace only,
# never reported.
phone_ip() {
    local ip
    ip=$(dumpleases -f "$WORK/udhcpd.leases" 2>/dev/null | awk '$1 ~ /:/ { print $2; exit }')
    printf '%s\n' "$ip" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' || return 1
    printf '%s' "$ip"
}
# 1.0.45: the car sends. The car's iperf2 client connects to an iperf2
# server the user starts on the phone and sends for 15 s; its CSV goes
# through the same filter (peer port 5001 = dir=down). The stock firewall
# accepts the replies (ESTABLISHED,RELATED; OUTPUT is open). Report:
# throughput_send (ok|no-data|timeout|no-peer|skipped|failed).
throughput_send() {
    local peer pid rc i=0
    if ! ask_for "$SSH_HOLD_SECS" SEND SKIP "Now the car sends.\nOn the phone, start an iperf2 server:\niperf -s -p $PORT -i 1\nThen press SEND. The car sends for 15 s."; then
        kv throughput_send skipped
        return 0
    fi
    peer=$(phone_ip) || { kv throughput_send no-peer; return 0; }
    mkfifo "$WORK/iperf-c.fifo" || { kv throughput_send failed; return 0; }
    awk -v car="$IPERF_IP" -v port="$PORT" -v uptime="$WAA_ROOT/proc/uptime" \
        -f "$USB/throughput-watch.awk" < "$WORK/iperf-c.fifo" > "$WORK/throughput-samples.send" &
    pid=$!
    popup "The car is sending to the phone for 15 s..."
    mark throughput-send
    timeout -s KILL -t "$SEND_SECS" "$WAA_ROOT/usr/bin/iperf" -c "$peer" -p "$PORT" -t 15 -i 1 -y C \
        > "$WORK/iperf-c.fifo" 2>/dev/null
    rc=$?
    while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 2 ]; do sleep 1; i=$((i + 1)); done
    kill "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
    mark throughput-send-end
    if grep -q ' dir=down ' "$WORK/throughput-samples.send" 2>/dev/null; then kv throughput_send ok
    elif [ "$rc" = 137 ]; then kv throughput_send timeout
    else kv throughput_send no-data
    fi
    throughput_export
}

# 1.0.45: after the watch loop, keep answering the phone's Bluetooth
# retries. In RUN112, after a GAL failure, the phone reopened the WPP
# channel every 12-13 s, eight times, and nothing answered: the responder
# runs inside the watch loop only, which had ended. From pty event $1 on,
# each new validated pty gets one responder, as in the loop, until the
# report or cleanup stops it. Counts reach the report as late_*; a late
# WifiInfoResponse is marked info-response-late. The shim already starts
# a new session for a second TCP connection once the first has dropped.
resp_loop_start() {
    [ -z "$RESP_LOOP_PID" ] || return 0
    : > "$WORK/resp-loop-active"
    (
        trap - 0 HUP INT TERM
        ev=$1
        while [ -f "$WORK/resp-loop-active" ]; do
            pty=$(sed -n "${ev}p" "$WORK/pty.events")
            if [ -z "$pty" ]; then
                sleep 1
                continue
            fi
            ev=$((ev + 1))
            # The phone is coming back: its video must find the player unlocked.
            video_unlock_soon
            printf 'attempt\n' >> "$WORK/resp-late"
            timeout -s KILL -t "$RESP_SECS" "$USB/waa-handshake" "$WAA_ROOT$pty" \
                "$WORK/responder.conf" > "$WORK/resp-late.status" 2>/dev/null &
            printf '%s\n' "$!" > "$WORK/resp-late.pid"
            wait "$!" 2>/dev/null
            rm -f "$WORK/resp-late.pid"
            grep -E '^status=(start_sent|info_response_sent)$' "$WORK/resp-late.status" >> "$WORK/resp-late"
            phone_frames_keep "$WORK/resp-late.status" "late$ev"
            grep -q '^status=info_response_sent$' "$WORK/resp-late.status" && mark info-response-late
        done
    ) &
    RESP_LOOP_PID=$!
}
resp_loop_stop() {
    local pid
    [ -n "$RESP_LOOP_PID" ] || return 0
    rm -f "$WORK/resp-loop-active"
    read -r pid < "$WORK/resp-late.pid" 2>/dev/null && kill "$pid" 2>/dev/null
    kill "$RESP_LOOP_PID" 2>/dev/null
    wait "$RESP_LOOP_PID" 2>/dev/null
    RESP_LOOP_PID=
}
stop_responder() {
    resp_loop_stop
    [ -z "$RESP_PID" ] || { kill "$RESP_PID" 2>/dev/null; wait "$RESP_PID" 2>/dev/null; RESP_PID=; }
    [ -z "$MON_PID" ] || { kill "$MON_PID" 2>/dev/null; wait "$MON_PID" 2>/dev/null; MON_PID=; }
    [ -z "$RED_PID" ] || { kill "$RED_PID" 2>/dev/null; wait "$RED_PID" 2>/dev/null; RED_PID=; }
}
stop_ap() {
    mark stop-ap-begin
    hapd_mon_stop
    [ -z "$DHCP_PID" ] || { stop_pid "$DHCP_PID" udhcpd; DHCP_PID=; }
    mark stop-ap-dhcp
    [ -z "$HOSTAPD_PID" ] || { stop_pid "$HOSTAPD_PID" hostapd; HOSTAPD_PID=; }
    mark stop-ap-hostapd
    fw_vif_remove
    dscp_down
    if [ "$FW_RULE" = 1 ]; then
        iptables -D INPUT -i "$IF" -p tcp --dport "$PORT" -j ACCEPT 2>/dev/null
        FW_RULE=0
    fi
    if [ "$DHCP_FW_RULE" = 1 ]; then
        iptables -D INPUT -i "$IF" -p udp --dport 67 -j ACCEPT 2>/dev/null
        DHCP_FW_RULE=0
    fi
    if [ "$CLOSE_RULE" = 1 ]; then
        iptables -D INPUT -i "$IF" -j DROP 2>/dev/null
        CLOSE_RULE=0
    fi
    if [ "$IP_SET" = 1 ]; then
        ifconfig "$IF" 0.0.0.0 2>/dev/null
        IP_SET=0
    fi
}
# Classify an sshd startup death ($1 = its stderr file) into fixed tokens
# only; the log is never copied out (a live sshd logs client addresses).
# The token set mirrors OpenSSH 5.9p1's own vocabulary, checked against the
# stock binary: a new failure mode must land on a telling token, not the
# opaque sshd-exit (car RUN28 taught us prohibit-password; RUN30-RUN35 died
# on the re-exec guard, now rexec).
sshd_err_token() {
    local err
    err=$(head -c 2000 "$1" 2>/dev/null)
    case "$err" in
        *'re-exec requires'*) printf 'rexec' ;;
        *'Address already in use'*) printf 'port-busy' ;;
        *'Cannot bind any address'*) printf 'bind-fail' ;;
        *'host key'*|*'hostkey'*) printf 'hostkey' ;;
        *'not found'*) printf 'notfound' ;;
        *'No such file'*) printf 'missing' ;;
        *'privilege separation'*|*'setgroups'*) printf 'privsep' ;;
        *'Permission denied'*|*'permission denied'*|*'Bad file modes'*) printf 'perm' ;;
        *'daemon() failed'*) printf 'daemon' ;;
        *'Bad configuration option'*|*'unsupported option'*|*'Bad port'*|*'bad port'*| \
        *'Bad address'*|*'bad address'*|*'Bad '*|*'bad '*|*'Invalid '*|*'invalid '*| \
        *'Too many '*|*'too many '*|*'Missing '*|*'missing '*) printf 'config' ;;
        *) printf 'sshd-exit' ;;
    esac
}
# Live-inspection sshd on the AP (opt-in via WAA-SSH.pub only). Runtime-only:
# fresh host key in the workspace, the user's key as the sole authorized
# key (mode 0600), one narrow firewall ACCEPT above the stock wlan0 DROP.
# Pubkey auth only; no password can ever work.
start_ssh() {
    local dir="$WORK/sshd"
    ssh_fail=dir
    ( umask 077 && mkdir "$dir" ) || return 1
    ssh_fail=key
    cp "$SSH_PUB" "$dir/authorized_keys" && chmod 0600 "$dir/authorized_keys" || return 1
    ssh_fail=keygen
    ssh-keygen -t ecdsa -f "$dir/hostkey" -N '' -C 'waa' >/dev/null 2>&1 || return 1
    [ -s "$dir/hostkey" ] || return 1
    umask 077
    cat > "$dir/sshd_config" <<EOF
Port $SSHD_PORT
ListenAddress $AP_IP
# Without this sshd serves the firmware's built-in /etc/ssh host keys,
# which are identical on every car.
HostKey $dir/hostkey
# without-password, not prohibit-password: the CMU's OpenSSH 5.9p1 predates
# that keyword and refuses to start on it (unsupported option). Same
# pubkey-only effect on 5.9.
PermitRootLogin without-password
PasswordAuthentication no
ChallengeResponseAuthentication no
PubkeyAuthentication yes
AuthorizedKeysFile $dir/authorized_keys
PidFile $dir/sshd.pid
UsePrivilegeSeparation no
StrictModes no
EOF
    ssh_fail=firewall
    iptables -I INPUT 1 -i "$IF" -p tcp --dport "$SSHD_PORT" -j ACCEPT >/dev/null 2>&1 || return 1
    SSH_FW=1
    # -D keeps sshd in the foreground so SSH_PID is the listener itself
    # (without it sshd forks and the parent exits, which read as a failure
    # and would orphan the daemon past cleanup). -e sends its errors to a
    # workspace file that is only ever classified into fixed tokens below,
    # never copied: once up it also logs client addresses there.
    "$SSHD" -D -e -f "$dir/sshd_config" >/dev/null 2>"$dir/sshd.err" &
    SSH_PID=$!
    sleep 1
    if ! kill -0 "$SSH_PID" 2>/dev/null; then
        wait "$SSH_PID" 2>/dev/null
        ssh_exit=$?
        SSH_PID=
        # Daemon log size: 0 means it died silent (signal), anything bigger
        # carries the fatal line (classified above, never copied out).
        ssh_err_bytes=$(stat -c %s "$dir/sshd.err" 2>/dev/null)
        case "$ssh_err_bytes" in ''|*[!0-9]*) ssh_err_bytes=none ;; esac
        ssh_fail=$(sshd_err_token "$dir/sshd.err")
        return 1
    fi
    ssh_fail=none
    SSH_UP=1
    return 0
}
stop_ssh() {
    [ -z "$SSH_PID" ] || { kill "$SSH_PID" 2>/dev/null; wait "$SSH_PID" 2>/dev/null; SSH_PID=; }
    if [ "$SSH_FW" = 1 ]; then
        iptables -D INPUT -i "$IF" -p tcp --dport "$SSHD_PORT" -j ACCEPT 2>/dev/null
        SSH_FW=0
    fi
    SSH_UP=0
}
# --- SSH over USB Ethernet (1.0.58; opt-in: empty WAA-ETH-SSH + WAA-SSH.pub) ---
# Brought up once after the start checks, before the first question, and
# kept through every mode until cleanup. A failure here is reported and
# never stops or changes the run (same rule as the AP ssh hold).
# eth_modules: module:have (already loaded) / ok / fail / missing (no .ko).
eth_load() {
    local m st
    for m in "$@"; do
        if grep -q "^$m " "$WAA_ROOT/proc/modules" 2>/dev/null; then st=have
        elif [ ! -f "$ETH_MODS/$m.ko" ]; then st=missing
        elif insmod "$ETH_MODS/$m.ko" >/dev/null 2>&1; then st=ok
        else st=fail
        fi
        if [ "$eth_modules" = none ]; then eth_modules="$m:$st"; else eth_modules="$eth_modules,$m:$st"; fi
    done
}
# The interface bound to a USB-Ethernet driver, asix first, then cdc_ether,
# then cdc_ncm. Found by driver, never by name: fec may own eth0.
eth_pick() {
    local want d n drv
    for want in asix cdc_ether cdc_ncm; do
        for d in "$WAA_ROOT"/sys/class/net/*; do
            [ -e "$d/device/driver" ] || continue
            drv=$(readlink "$d/device/driver" 2>/dev/null) || continue
            [ "${drv##*/}" = "$want" ] || continue
            n=${d##*/}
            # The alias label <n>:waa must fit IFNAMSIZ.
            case "$n" in ''|*[!A-Za-z0-9_-]*) continue ;; esac
            [ "${#n}" -le 11 ] || continue
            ETH_IF=$n
            eth_driver=$want
            return 0
        done
    done
    return 1
}
# Waits count passes, not wall-clock time: the car's clock can be set (a
# jump of years) while this runs.
eth_wait() {
    local i=0
    while :; do
        eth_pick && return 0
        [ "$i" -lt "$1" ] || return 1
        sleep 1
        i=$((i + 1))
    done
}
# IFF_UP from the interface's sysfs flags (hex, e.g. 0x1003).
eth_is_up() {
    local f
    read -r f < "$WAA_ROOT/sys/class/net/$1/flags" 2>/dev/null || return 1
    case "$f" in 0x*) ;; *) return 1 ;; esac
    case "${f#0x}" in ''|*[!0-9a-fA-F]*) return 1 ;; esac
    [ "$((f & 1))" = 1 ]
}
eth_start() {
    local dir="$ETH_DIR"
    eth_state=fail
    eth_fail=flag
    [ -f "$ETH_FLAG" ] && [ ! -L "$ETH_FLAG" ] &&
        { [ "$ETH_FLAG" = "$SETTINGS" ] || [ ! -s "$ETH_FLAG" ]; } || return 1
    eth_fail=no-key
    [ "$SSH" = 1 ] || return 1
    # Another run owns it: one started over SSH from the hold, or a killed
    # run earlier in this boot. Never touched.
    eth_fail=in-use
    [ ! -e "$dir" ] && [ ! -L "$dir" ] || return 1
    mark eth-start
    popup "Starting SSH over Ethernet.\nPlease wait..."
    eth_load usbnet asix cdc_ether
    # cdc_ncm only when nothing else bound: the stock MirrorLink udev rule
    # starts its own DHCP setup on every cdc_ncm interface.
    if ! eth_wait "$ETH_WAIT_SECS"; then
        eth_load cdc_ncm
        if ! eth_wait "$ETH_NCM_WAIT_SECS"; then
            eth_state=no-adapter
            eth_fail=no-interface
            return 1
        fi
    fi
    case "$ETH_IF" in eth[0-9]|usb[0-9]) eth_if=$ETH_IF ;; *) eth_if=other ;; esac
    eth_fail=link
    if ! eth_is_up "$ETH_IF"; then
        ifconfig "$ETH_IF" up >/dev/null 2>&1 || return 1
        ETH_LINK_UP=1
    fi
    eth_fail=address
    ifconfig "$ETH_IF:waa" "$ETH_IP" netmask 255.255.255.0 >/dev/null 2>&1 || return 1
    ETH_ALIAS=1
    eth_state=up
    eth_fail=dir
    ( umask 077 && mkdir "$dir" ) || return 1
    MADE_ETH_DIR=1
    eth_fail=key
    cp "$SSH_PUB" "$dir/authorized_keys" && chmod 0600 "$dir/authorized_keys" || return 1
    eth_ak_src=stick
    eth_ak_fp=$(ssh-keygen -lf "$dir/authorized_keys" 2>/dev/null | cut -d' ' -f2)
    [ -n "$eth_ak_fp" ] || eth_ak_fp=unreadable
    eth_fail=keygen
    ssh-keygen -t ecdsa -f "$dir/hostkey" -N '' -C 'waa' >/dev/null 2>&1 || return 1
    [ -s "$dir/hostkey" ] || return 1
    # Same pubkey-only setup as start_ssh, bound to the Ethernet address
    # only. ClientAlive ends a session within about a minute once the link
    # is gone, since cleanup stops only the listener.
    eth_fail=config
    ( umask 077 && cat > "$dir/sshd_config" ) <<EOF || return 1
Port $SSHD_PORT
ListenAddress $ETH_IP
HostKey $dir/hostkey
PermitRootLogin without-password
PasswordAuthentication no
ChallengeResponseAuthentication no
PubkeyAuthentication yes
AuthorizedKeysFile $dir/authorized_keys
PidFile $dir/sshd.pid
UsePrivilegeSeparation no
StrictModes no
ClientAliveInterval 15
ClientAliveCountMax 4
EOF
    # The stock INPUT policy is DROP: one ACCEPT for this interface,
    # address and port only.
    eth_fail=firewall
    iptables -I INPUT 1 -i "$ETH_IF" -d "$ETH_IP" -p tcp --dport "$SSHD_PORT" -j ACCEPT >/dev/null 2>&1 || return 1
    ETH_FW=1
    "$SSHD" -D -e -f "$dir/sshd_config" >/dev/null 2>"$dir/sshd.err" &
    ETH_SSH_PID=$!
    sleep 1
    if ! kill -0 "$ETH_SSH_PID" 2>/dev/null; then
        wait "$ETH_SSH_PID" 2>/dev/null
        ETH_SSH_PID=
        eth_fail=$(sshd_err_token "$dir/sshd.err")
        return 1
    fi
    eth_akf=$("$SSHD" -T -f "$dir/sshd_config" 2>/dev/null | sed -n 's/^authorizedkeysfile //p' | head -1)
    [ -n "$eth_akf" ] || eth_akf=unknown
    eth_fail=none
    eth_ssh=ready
    ETH_READY=1
    return 0
}
# Report keys on every run (eth=off without the flag); a failed start is
# undone at once.
eth_begin() {
    local t0
    eth_ak_src=none; eth_ak_fp=none; eth_akf=none
    if [ -e "$ETH_FLAG" ] || [ -L "$ETH_FLAG" ]; then
        t0=$(date +%s)
        if eth_start; then
            mark eth-ssh-ready
        else
            [ "$eth_state" != up ] || eth_ssh=fail
            eth_stop
        fi
        eth_secs=$(($(date +%s) - t0))
    fi
    kv eth "$eth_state"
    kv eth_driver "$eth_driver"
    kv eth_if "$eth_if"
    kv eth_modules "$eth_modules"
    kv eth_fail "$eth_fail"
    kv eth_ssh "$eth_ssh"
    kv eth_ak_src "$eth_ak_src"
    kv eth_ak_fp "$eth_ak_fp"
    kv eth_akf "$eth_akf"
    kv eth_secs "$(cap999 "$eth_secs")"
}
# Undo exactly what eth_start did. The link goes down only if it was down
# before (the stock eth1 loop may own it). Modules stay loaded.
eth_stop() {
    [ -n "$ETH_SSH_PID" ] || [ "$ETH_FW" = 1 ] || [ "$ETH_ALIAS" = 1 ] ||
        [ "$ETH_LINK_UP" = 1 ] || [ "$MADE_ETH_DIR" = 1 ] || return 0
    [ -z "$ETH_SSH_PID" ] || { kill "$ETH_SSH_PID" 2>/dev/null; wait "$ETH_SSH_PID" 2>/dev/null; ETH_SSH_PID=; }
    if [ "$ETH_FW" = 1 ]; then
        iptables -D INPUT -i "$ETH_IF" -d "$ETH_IP" -p tcp --dport "$SSHD_PORT" -j ACCEPT 2>/dev/null
        ETH_FW=0
    fi
    if [ "$ETH_ALIAS" = 1 ]; then
        ifconfig "$ETH_IF:waa" down 2>/dev/null
        ETH_ALIAS=0
    fi
    if [ "$ETH_LINK_UP" = 1 ]; then
        ifconfig "$ETH_IF" down 2>/dev/null
        ETH_LINK_UP=0
    fi
    if [ "$MADE_ETH_DIR" = 1 ]; then
        rm -rf "$ETH_DIR"
        MADE_ETH_DIR=0
    fi
    ETH_READY=0
    mark eth-stopped
}
# OTHER -> SSH (1.0.58): Ethernet SSH only, no AP or Android Auto test.
# Ends on DONE/RESTORE, /tmp/waa-eth/stop (touch it over SSH), the stick
# pulled, the sshd dying, or ETH_HOLD_SECS. The run lock is released for
# the hold, so a build staged over SSH can be started from the shell.
run_eth_hold() {
    local i=0 why=timer self mnt=no blk= a b rest
    self="$USB/${0##*/}"
    if [ -r "$WAA_ROOT/proc/mounts" ]; then
        while read -r a b rest; do
            [ "$b" = "$USB" ] || continue
            mnt=yes
            case "$a" in /dev/*) blk=${a#/dev/} ;; esac
            break
        done < "$WAA_ROOT/proc/mounts"
    fi
    case "$blk" in ''|*[!A-Za-z0-9]*) blk= ;; esac
    [ -z "$blk" ] || [ -e "$WAA_ROOT/sys/class/block/$blk" ] || blk=
    close_popup
    if [ -x "$DIALOG" ]; then
        "$DIALOG" --confirm --title="$UI_TITLE" \
            --text="SSH over Ethernet is up.\nNo test is running.\nPress DONE when you are finished.\nIt ends by itself after 60 minutes." \
            --ok-label=DONE --cancel-label=RESTORE >/dev/null 2>&1 &
        DIALOG_PID=$!
    fi
    if [ "$LOCKED" = 1 ] && rmdir "$LOCK" 2>/dev/null; then
        LOCKED=0
        mark lock-released
    fi
    mark eth-hold-start
    # Counted like quiet_hold: a clock set during the hour must not end it.
    while [ "$i" -lt "$ETH_HOLD_SECS" ]; do
        sleep 1
        i=$((i + 1))
        if [ -e "$ETH_DIR/stop" ]; then why=stop-file; break; fi
        if [ ! -e "$self" ]; then why=pulled; break; fi
        if [ "$mnt" = yes ] && ! grep -q -F " $USB " "$WAA_ROOT/proc/mounts" 2>/dev/null; then why=pulled; break; fi
        if [ -n "$blk" ] && [ ! -e "$WAA_ROOT/sys/class/block/$blk" ]; then why=pulled; break; fi
        if [ -n "$DIALOG_PID" ] && ! kill -0 "$DIALOG_PID" 2>/dev/null; then why=done; break; fi
        if ! kill -0 "$ETH_SSH_PID" 2>/dev/null; then why=sshd-exit; break; fi
    done
    close_popup
    kv eth_hold "$why"
    kv eth_hold_min "$(cap999 "$((i / 60))")"
    mark eth-hold-end
    RESULT=eth-hold
    MESSAGE="SSH over Ethernet ended."
    exit 0
}
# Where the old jciAAPA is when the restore restart never produced a new
# one: its scheduler state letter and kernel wait channel (a symbol name),
# or gone. Fixed tokens only; anything else is other.
note_old_aapa() {
    local st wc
    if [ -z "$1" ] || [ ! -r "$WAA_ROOT/proc/$1/stat" ]; then
        kv restore_old_aapa gone
        return 0
    fi
    st=$(awk '{ s = $0; sub(/^.*\) /, "", s); print substr(s, 1, 1); exit }' "$WAA_ROOT/proc/$1/stat" 2>/dev/null)
    case "$st" in R|S|D|Z|T|W) ;; *) st=other ;; esac
    wc=
    read -r wc 2>/dev/null < "$WAA_ROOT/proc/$1/wchan"
    case "$wc" in ''|*[!a-z0-9_]*) wc=other ;; esac
    [ "${#wc}" -le 40 ] || wc=other
    kv restore_old_aapa "$st"
    kv restore_old_wchan "$wc"
}
recover_stock() {
    local previous pid rc=0
    # Never two service commands at once: let the early jciBCA restart end first.
    bca_kick_done
    bca_kick_check
    # Stage 1: stop our own responder and monitor first; they are safe to kill.
    stop_responder
    # Stage 1b: stop the opt-in inspection sshd before anything else, so no
    # new logins can start during the restore.
    if [ "$SSH_UP" = 1 ] || [ "$SSH_FW" = 1 ] || [ -n "$SSH_PID" ]; then
        stop_ssh
        mark ssh-stopped
    fi
    [ "$AAPA_RESTARTED" = 1 ] || [ "$BDS_RESTARTED" = 1 ] || [ "$IP_SET" = 1 ] || [ "$FW_RULE" = 1 ] || [ "$FW_BCN_BOUND" = 1 ] ||
        return 0
    RECOVERY=failed
    # Stage 2: take the AP down FIRST (deauth), before touching jciAAPA.
    # Three car runs (1.0.0 RUN1, RUN3-freeze, 1.0.1 RUN6) stalled in the
    # restore restart while the phone was still on the AP; letting the
    # phone disconnect first tests the attached-phone theory. Every stage
    # is attempted even if an earlier one failed, so a failed AP teardown
    # still attempts the restores before reporting recovery-failed.
    if [ "$IP_SET" = 1 ] || [ "$FW_RULE" = 1 ] || [ -n "$HOSTAPD_PID" ] || [ -n "$DHCP_PID" ] || [ -n "$HAPD_MON_PID" ] ||
       [ "$FW_VIF_MADE" = 1 ]; then
        stop_ap
        mark ap-stopped
        # Give the phone a moment to notice the deauth and disconnect
        # before the jciAAPA restore restart below.
        sleep "$SETTLE_SECS"
    fi
    fw_bcn_restore || rc=1
    # 1.6.0: an early start can fail while Mazda is still starting; a restart
    # sent then has hung once (5b run 4).
    [ "$EARLY" = 0 ] || while ! sm_running && [ "$(up_now)" -lt "$FAST_RESTART" ]; do sleep 1; done
    # Stage 3: restore jciAAPA onto the stock library. The session is
    # already over (the AP is down), so this only ends the shim's view.
    if [ "$SHIM_MOUNTED" = 1 ]; then
        if umount -l "$LIB" >/dev/null 2>&1; then
            SHIM_MOUNTED=0
            mark unmounted
        else
            rc=1
        fi
    fi
    # 1.0.58c: unbind the edited AA attributes before the restore restart.
    attr_umount || rc=1
    # jciAAPA then starts with Open Connect's wireless again, if that was on.
    oc_give
    if [ "$AAPA_RESTARTED" = 1 ]; then
        # Lazy: the running jciAAPA keeps the shim mapped, so a plain umount is busy.
        if [ "$(inode_of "$LIB")" = "$STOCK_INO" ] &&
           [ "$(sha256_of "$LIB")" = "$LIB_SHA256" ]; then
            previous=$(proc_pid "$AAPA")
            mark restore-restart-sent
            # In all six stock-recovery failures (RUN55/66/67/91/92/94) the
            # next mark came exactly 60 s later: smctl hit its timeout and
            # the restore gave up without looking. jciAAPA may still have
            # restarted, so wait for it either way.
            if restart_aapa; then
                kv restore_restart ok
            else
                kv restore_restart late
                mark restore-restart-late
            fi
            if pid=$(wait_aapa "$previous"); then
                mark restore-ready
                if [ "$(mapped_ino "$pid")" = "$STOCK_INO" ] &&
                   [ -z "$(mapped_real_ino "$pid")" ]; then
                    sleep "$SETTLE_SECS"
                    mark session-settled
                else
                    rc=1
                fi
            else
                note_old_aapa "$previous"
                rc=1
            fi
        else
            rc=1
        fi
    fi
    # Stage 4: restore the stock BDS configuration last.
    if [ "$BDS_MOUNTED" = 1 ]; then
        if umount "$TARGET" >/dev/null 2>&1; then
            BDS_MOUNTED=0
        else
            rc=1
        fi
    fi
    # Open Connect calls the phone when Bluetooth reports it as new.
    if [ "$BDS_RESTARTED" = 1 ] || [ "$OC_TAKEN" = 1 ]; then
        if [ "$(sha256_of "$TARGET")" = "$BDS_BASE" ]; then
            previous=$(first_pid bds)
            mark bds-restore-sent
            if restart_bds; then
                if wait_bds_ready "$previous" "$BDS_BASE"; then
                    mark bds-restored
                else
                    rc=1
                fi
            else
                rc=1
            fi
        else
            rc=1
        fi
    fi
    [ "$rc" = 0 ] && RECOVERY=restored
    return "$rc"
}
# --- 30 fps attribute copies (1.0.59, WAA-FPS-30) ---
fps_count() {
    local c
    c=$(grep -c -F "$1" "$FPS_LOG" 2>/dev/null)
    case "$c" in ''|*[!0-9]*) c=0 ;; esac
    printf '%s' "$c"
}
# Count of a fixed aap_service log line since fps_prepare's baseline;
# "reset" when the log shrank (rotated) in between.
fps_delta() {
    local now
    now=$(fps_count "$1")
    if [ "$now" -ge "$2" ]; then printf '%s' "$((now - $2))"; else printf reset; fi
}
# Replaces the first <video>...</video> block of $1, keeping its indent.
# A stream_media type in $3 (1.0.67: AAC_LC_48KHZ_2 or AAC_LC_ADTS_48KHZ_2)
# replaces that block's PCM_48KHZ_2.
fps_xml() {
    awk -v mt="${3:-}" '
mt != "" && /<stream_media>/ { media = 1 }
media { sub(/<type>PCM_48KHZ_2<\/type>/, "<type>" mt "</type>") }
media && /<\/stream_media>/ { media = 0 }
!done && /<video>/ { ind = $0; sub(/<video>.*/, "", ind); i2 = ind "    "; i3 = i2 "    "
    print ind "<video>"; print i2 "<resolution>"; print i3 "<value>800x480</value>"
    print i3 "<density>160</density>"; print i3 "<real_density>160</real_density>"
    print i3 "<par>10000</par>"; print i3 "<fps>30</fps>"
    print i3 "<decoder_additional_depth>3</decoder_additional_depth>"
    print i2 "</resolution>"; print i2 "<codec_profile>"; print i3 "<value>H.264_BP_L3.1</value>"
    print i2 "</codec_profile>"; print ind "</video>"; skip = 1; next }
skip { if (/<\/video>/) { skip = 0; done = 1 }; next }
{ print }' "$1" > "$2"
}
# Inside shim_up (wireless), after $AAWL exists and before the jciAAPA
# restart whose create parses the XML. attributes.xml is the shim's
# trigger, so it is moved into place last. Any failure leaves no copy and
# the run continues as a normal 60 fps run.
fps_prepare() {
    [ -e "$FPS_FLAG" ] || return 0
    local media mtype expected="$ATTR_FPS_SHA256" expected_ucp="$ATTR_UCP_FPS_SHA256"
    media=$(aa_media_flag)
    mtype=$(aa_media_type "$media")
    case "$media" in
        aac) expected="$ATTR_FPS_AAC_SHA256" expected_ucp="$ATTR_UCP_FPS_AAC_SHA256" ;;
        adts) expected="$ATTR_FPS_ADTS_SHA256" expected_ucp="$ATTR_UCP_FPS_ADTS_SHA256" ;;
    esac
    fps_b_res=$(fps_count 'Mandatory 800x480 resolution was missing')
    fps_b_sensor=$(fps_count 'Mandatory AAP_SENSOR_DRIVING_STATUS_DATA was missing')
    fps_b_add=$(fps_count 'ADDING Resolution:480p')
    fps_b_fps=$(fps_count 'Invalid Video FPS')
    fps_b_par=$(fps_count 'Invalid Video PAR')
    if [ "$(sha256_of "$WAA_ROOT/etc/aap_system_attributes.xml")" != "$ATTR_SHA256" ] ||
       [ "$(sha256_of "$WAA_ROOT/etc/aap_system_attributes_UCP.xml")" != "$ATTR_UCP_SHA256" ]; then
        FPS30=hash-mismatch
    elif ( umask 022
           fps_xml "$WAA_ROOT/etc/aap_system_attributes_UCP.xml" "$AAWL/attributes_ucp.xml" "$mtype" &&
           fps_xml "$WAA_ROOT/etc/aap_system_attributes.xml" "$AAWL/attributes.xml.new" "$mtype" ) &&
         [ "$(sha256_of "$AAWL/attributes_ucp.xml")" = "$expected_ucp" ] &&
         [ "$(sha256_of "$AAWL/attributes.xml.new")" = "$expected" ] &&
         mv "$AAWL/attributes.xml.new" "$AAWL/attributes.xml"; then
        FPS30=on
    else
        FPS30=write-fail
        rm -f "$AAWL/attributes.xml.new" "$AAWL/attributes.xml" "$AAWL/attributes_ucp.xml"
    fi
    kv fps30 "$FPS30"
    mark "fps30-$FPS30"
}
# Once, from cleanup (before the restore): what aap_service did with the
# copy. Fixed tokens and small integers only.
fps_report() {
    local attr setattrs first v
    [ "$FPS_REPORTED" = 0 ] || return 0
    FPS_REPORTED=1
    [ -e "$FPS_FLAG" ] || return 0
    if [ "$FPS30" = off ]; then
        kv fps30 not-used
        return 0
    fi
    attr=$(status_value attr 'fps30\|fps30-ucp\|fps30-oc\|open-connect\|stock\|missing' | head -n 1)
    kv fps30_attr "${attr:-none}"
    setattrs=$(status_value setattr 'before-create\|before-start\|after-start')
    first=$(printf '%s\n' "$setattrs" | head -n 1)
    kv setattr_calls "$(printf '%s' "$setattrs" | grep -c .)"
    kv setattr_first "${first:-none}"
    if printf '%s\n' "$setattrs" | grep -q '^before-start$'; then kv setattr_before_start yes
    else kv setattr_before_start no; fi
    kv fps30_res_fallback "$(fps_delta 'Mandatory 800x480 resolution was missing' "$fps_b_res")"
    kv fps30_sensor_fallback "$(fps_delta 'Mandatory AAP_SENSOR_DRIVING_STATUS_DATA was missing' "$fps_b_sensor")"
    kv fps30_invalid_fps "$(fps_delta 'Invalid Video FPS' "$fps_b_fps")"
    kv fps30_invalid_par "$(fps_delta 'Invalid Video PAR' "$fps_b_par")"
    v=$(fps_delta 'ADDING Resolution:480p' "$fps_b_add")
    kv fps30_offers "$v"
    case "$v" in
        0|reset) v= ;;
        *) v=$(grep -F 'ADDING Resolution:480p' "$FPS_LOG" 2>/dev/null | tail -n 1 |
               sed -n 's/.*Fps=\([0-9]\{1,3\}\),.*/\1/p') ;;
    esac
    kv fps30_offered "${v:-none}"
}

# --- 1.1.0: USB Wi-Fi dongle (WAA-USB-WIFI) ---
# The netdev the 8821au driver created, if any (its USB interface's driver).
usbwifi_iface() {
    local n drv
    for n in "$WAA_ROOT"/sys/class/net/*; do
        [ -e "$n/device/driver" ] || continue
        drv=$(readlink "$n/device/driver" 2>/dev/null)
        [ "${drv##*/}" = "$UW_DRV" ] || continue
        printf '%s' "${n##*/}"
        return 0
    done
    return 1
}
# A mounted stick carrying this same build: our flag and an identical
# PAYLOAD.SHA256. Prints its mount point.
usbwifi_find_stick() {
    local dev mnt rest
    while read -r dev mnt rest; do
        case "$mnt" in "$UW_DIR_PATH"|/|/proc*|/sys*|/dev*) continue ;; esac
        [ -f "$WAA_ROOT$mnt/WAA-USB-WIFI" ] || [ -f "$WAA_ROOT$mnt/settings.txt" ] || continue
        [ -f "$WAA_ROOT$mnt/PAYLOAD.SHA256" ] || continue
        cmp -s "$WAA_ROOT$mnt/PAYLOAD.SHA256" "$UW_DIR/PAYLOAD.SHA256" || continue
        printf '%s' "$WAA_ROOT$mnt"
        return 0
    done < "$WAA_ROOT/proc/mounts"
    return 1
}
usbwifi_stick_present() {
    [ -n "$UW_STICK" ] && grep -q -F " ${UW_STICK#$WAA_ROOT} " "$WAA_ROOT/proc/mounts" 2>/dev/null
}
# Copy finished run folders from /tmp/waa-usb to the stick at $1. A folder
# is removed from /tmp only after its copy is complete and synced.
usbwifi_save_to() {
    local d name
    UW_SAVED=0 UW_SAVE_FAILS=0
    mount -o rw,remount "$1" 2>/dev/null
    for d in "$UW_DIR"/WAA-STEP5C-RUN*; do
        [ -d "$d" ] || continue
        name=${d##*/}
        [ ! -e "$1/$name" ] || name="$name-$(date +%s)"
        rm -rf "$1/$name.part" 2>/dev/null
        if cp -r "$d" "$1/$name.part" 2>/dev/null && mv "$1/$name.part" "$1/$name" 2>/dev/null && sync; then
            rm -rf "$d"
            UW_SAVED=$((UW_SAVED + 1))
        else
            rm -rf "$1/$name.part" 2>/dev/null
            UW_SAVE_FAILS=$((UW_SAVE_FAILS + 1))
        fi
    done
    sync
}
usbwifi_pending() {
    local d
    for d in "$UW_DIR"/WAA-STEP5C-RUN*; do [ -d "$d" ] && return 0; done
    return 1
}
# Phase A, on the stick: save a finished dongle run, else stage this build in
# /tmp and start it detached. Always exits; never takes the run lock.
usbwifi_wanted() {
    case "$1" in
        *.zip|*.ZIP|*.sha256) return 1 ;;
        PAYLOAD.SHA256|WAA-*|[Ss][Ee][Tt][Tt][Ii][Nn][Gg][Ss].[Tt][Xx][Tt]) return 0 ;;
    esac
    awk -v n="$1" '{ sub(/^[0-9a-f]+  /, "") } $0 == n { f = 1 } END { exit !f }' "$USB/PAYLOAD.SHA256"
}
# Menu question: returns the answer; no answer in time closes the menu.
menu_ask() {
    local rc
    ask "$@"
    rc=$?
    [ "$rc" -lt 128 ] || exit 0
    return "$rc"
}
menu_done() { popup "$1"; sleep "$MENU_SECS"; close_popup; exit "${2:-0}"; }
resident_do() { WAA_ROOT="$WAA_ROOT" sh "$USB/resident.sh" "$@" 2>/dev/null | tail -n 1; }
resident_install() {
    local out
    popup "Installing. Do not turn the car off\nand leave the stick plugged in..."
    verify_payload || menu_done "USB integrity check failed.\nExtract a fresh copy of the ZIP to the stick.\nNothing was changed on the car." 1
    mount -o rw,remount "$USB" 2>/dev/null || menu_done "Cannot make this USB writable.\nNothing was changed on the car." 1
    ensure_credentials || menu_done "Could not prepare the Wi-Fi credentials." 1
    out=$(resident_do install "$USB")
    [ "$out" = installed ] || menu_done "Not installed.\n$out" 1
    menu_done "Installed. Unplug the stick, plug in the Wi-Fi dongle\nand restart the car. Leave the dongle plugged in.\nTo undo it, choose UNINSTALL from this stick."
}
# 1.3.0: what this stick should do. Returns only for RUN ONCE.
resident_menu() {
    local st out n=0
    st=$(resident_do status)
    case "$st" in
        "hook=stock payload=no "*)
            menu_ask INSTALL "RUN ONCE" "Install Wireless Android Auto on this car?\nIt then starts by itself when the Wi-Fi dongle is plugged in.\nIt changes two startup files. UNINSTALL puts them back.\nPark first, and keep the car on until it is done." || return 0
            resident_install ;;
        # Another mod's line in a startup file, or no such file.
        "hook=unknown payload=no "*|"hook=missing payload=no "*)
            menu_ask "RUN ONCE" CLOSE "Another change was found in the car's startup files,\nso the mod cannot be installed permanently.\nIt can run once from this stick." && return 0
            exit 0 ;;
    esac
    # Installed. A session may still be ending after the dongle came out.
    while [ -d "$LOCK" ] || { [ -e "$UW_DIR/RESIDENT" ] && [ "$n" -lt 30 ]; }; do
        [ "$n" != 0 ] || popup "Wireless Android Auto is stopping.\nUnplug the Wi-Fi dongle if it is still plugged in.\nPlease wait..."
        n=$((n + 2))
        [ "$n" -le "$MENU_WAIT_SECS" ] || menu_done "Wireless Android Auto is still running.\nUnplug the Wi-Fi dongle, wait a minute\nand insert the stick again." 1
        sleep 2
    done
    case "$st" in *disabled=yes) n="Wireless Android Auto turned itself off after failed starts.\nChoose INSTALL to turn it on again." ;;
        *) n="Wireless Android Auto is installed.\nINSTALL again to use this stick's version and settings.txt?" ;; esac
    if menu_ask INSTALL OTHER "$n"; then resident_install; fi
    if menu_ask UNINSTALL OTHER "Remove Wireless Android Auto from this car?\nThe original startup files are put back.\nPark first, and keep the car on until it is done."; then
        popup "Uninstalling. Do not turn the car off..."
        out=$(resident_do uninstall)
        [ "$out" != uninstalled-kept ] ||
            menu_done "Removed. A startup file that another mod has changed\nwas left as it is.\nRestart the car."
        [ "$out" = uninstalled ] || menu_done "Not removed.\n$out" 1
        menu_done "Removed. The original startup files are back.\nRestart the car."
    fi
    if menu_ask "SAVE LOGS" CLOSE "Copy the logs from the car to this stick?"; then
        mount -o rw,remount "$USB" 2>/dev/null
        out=$(resident_do logs "$USB")
        case "$out" in WAA-LOGS-*) menu_done "Logs saved in $out." ;; *) menu_done "Logs not saved.\n$out" 1 ;; esac
    fi
    exit 0
}
usbwifi_stage() {
    local f n d
    [ -d "$WAA_ROOT/jci" ] || exit 1
    # A dongle run is active (it waits for this stick itself at its end).
    [ -d "$LOCK" ] && [ ! -e "$UW_DIR/RESIDENT" ] && exit 0
    if [ -d "$UW_DIR" ] && [ ! -e "$UW_DIR/RESIDENT" ] && usbwifi_pending; then
        usbwifi_save_to "$USB"
        if [ "$UW_SAVE_FAILS" != 0 ]; then
            popup "Could not save $UW_SAVE_FAILS USB Wi-Fi result folder(s).\nThey stay on the car until it is turned off.\nTry another stick insertion."
            sleep 10
            close_popup
            exit 1
        fi
        rm -rf "$UW_DIR"
        ask RUN DONE "Saved $UW_SAVED USB Wi-Fi result folder(s) to this stick.\nStart another USB Wi-Fi run now?" || exit 0
    fi
    [ -f "$USB/resident.sh" ] && [ "$SETTINGS_ON" = 1 ] && resident_menu
    rm -rf "$UW_DIR"
    verify_payload ||
        { popup "USB integrity check failed.\nExtract a fresh copy of the ZIP (with 8821au.ko)."; sleep 10; close_popup; exit 1; }
    mount -o rw,remount "$USB" 2>/dev/null ||
        { popup "Cannot make this USB writable.\nNothing was changed on the car."; sleep 10; close_popup; exit 1; }
    # Credentials live on the stick so the phone sees the same network
    # every run; made here because phase B cannot write the stick.
    ensure_credentials ||
        { popup "Could not prepare the Wi-Fi credentials."; sleep 10; close_popup; exit 1; }
    ( umask 077 && mkdir "$UW_DIR" ) ||
        { popup "Could not create $UW_DIR_PATH."; sleep 10; close_popup; exit 1; }
    # /tmp is the car's RAM: copy only the payload, settings.txt and WAA-*
    # files (flags, keys, credentials), never anything else on the stick.
    for f in "$USB"/*; do
        [ -f "$f" ] && [ ! -L "$f" ] || continue
        usbwifi_wanted "${f##*/}" || continue
        cp -p "$f" "$UW_DIR/" 2>/dev/null ||
            { rm -rf "$UW_DIR"; popup "Could not copy ${f##*/} to the car."; sleep 10; close_popup; exit 1; }
    done
    # The stick is FAT: "Settings.txt" is settings.txt there, but not in /tmp,
    # and phase B would then run on the internal radio without the settings.
    if [ "$SETTINGS_ON" = 1 ] && [ ! -f "$UW_DIR/settings.txt" ]; then
        cat "$SETTINGS" > "$UW_DIR/settings.txt" ||
            { rm -rf "$UW_DIR"; popup "Could not copy settings.txt to the car."; sleep 10; close_popup; exit 1; }
    fi
    chmod 0755 "$UW_DIR/install-patches.sh" "$UW_DIR/waa-handshake" "$UW_DIR/join-watch" "$UW_DIR/wl-cca" 2>/dev/null
    ( USB=$UW_DIR; verify_payload ) ||
        { rm -rf "$UW_DIR"; popup "The copy on the car failed its integrity check."; sleep 10; close_popup; exit 1; }
    # Run numbering continues from the stick's folders.
    n=0
    for d in "$USB"/WAA-STEP5C-RUN*; do
        d=${d##*/WAA-STEP5C-RUN}
        case "$d" in ''|0*|*[!0-9]*) continue ;; esac
        [ "${#d}" -le 6 ] || continue
        [ "$d" -le "$n" ] || n=$d
    done
    printf '%s\n' "$n" > "$UW_DIR/RUN-BASE"
    sync
    cd "$UW_DIR" || exit 1
    WAA_USBWIFI_STAGED=1 WAA_STICK_MNT="$USB" setsid sh "$UW_DIR/install-patches.sh" </dev/null >/dev/null 2>&1 &
    exit 0
}
# From here a fault could crash the car: boot.sh must know of this start.
usbwifi_attempt() {
    local rc
    [ "$RESIDENT" = 1 ] || return 0
    rc=$(cat "$WAA_ROOT"/sys/class/rtc/rtc*/since_epoch 2>/dev/null | head -n 1)
    echo "${rc:-0}" > "$RESIDENT_DIR/attempt" && sync && [ -s "$RESIDENT_DIR/attempt" ] ||
        fail attempt-write "The car's storage is not writable."
}
# 1.6.5, early start only: the driver is loaded as soon as Mazda's firewall is
# up, about 10 s before Mazda's own Wi-Fi. The two modules it needs are Mazda's
# own files; Mazda's script goes on when they are already there. UW_PRE: 1 =
# loaded, 2 = did not work, then everything waits for Mazda's Wi-Fi as before.
usbwifi_pre() {
    local m
    UW_PRE=2
    [ -f "$USB/$UW_KO" ] && [ ! -d "$WAA_ROOT/sys/module/$UW_MOD" ] || return 0
    usbwifi_attempt
    for m in compat/compat net/wireless/cfg80211; do
        [ -d "$WAA_ROOT/sys/module/${m##*/}" ] ||
            insmod "$WAA_ROOT/lib/modules/3.0.35/kernel/$m.ko" >/dev/null 2>&1
    done
    [ -d "$WAA_ROOT/sys/module/cfg80211" ] || return 0
    # shellcheck disable=SC2086
    insmod "$USB/$UW_KO" $UW_PARAMS $UW_OWN_NAME >/dev/null 2>&1
    [ -d "$WAA_ROOT/sys/module/$UW_MOD" ] || return 0
    UW_PRE=1
    mark usbwifi-early-loaded
}
# The dongle itself, whether its driver has made an interface of it or not.
usb_dongle() {
    local d v p ids
    [ -s "$USB/usb-ids.txt" ] || return 0
    ids=" $(tr '\r\n' '  ' < "$USB/usb-ids.txt") "
    for d in "$WAA_ROOT"/sys/bus/usb/devices/*; do
        [ -r "$d/idVendor" ] && [ -r "$d/idProduct" ] || continue
        read -r v < "$d/idVendor"
        read -r p < "$d/idProduct"
        case "$ids" in *" $v:$p "*) return 0 ;; esac
    done
    return 1
}
# Installed, before the session runs: the interface that was found is gone, or the
# dongle has come back as another one. What failed then is not the network.
dongle_left() {
    [ "$RESIDENT:$USBWIFI:$UW_FLOW:$UW_UP:$done_ack" = 1:1:1:1:none ] || return 1
    if_index
    [ ! -e "$WAA_ROOT/sys/class/net/$IF" ] || [ "$IF_NOW" != "$IF_INDEX" ]
}
# Phase B: load the driver, swap the stick for the dongle, adopt its netdev.
usbwifi_up() {
    local i=0 rc stick_left=none found_at=none name settle=3 gone=0
    mark usbwifi-start
    [ "$UW_PRE" = 1 ] || usbwifi_attempt
    [ -f "$USB/$UW_KO" ] || fail usbwifi-module "The Wi-Fi dongle driver (8821au.ko) is missing."
    if [ "$UW_PRE" = 1 ]; then
        kv usbwifi_module early
        kv usbwifi_params set
    elif [ -d "$WAA_ROOT/sys/module/$UW_MOD" ]; then
        kv usbwifi_module already-loaded
    else
        # shellcheck disable=SC2086
        insmod "$USB/$UW_KO" $UW_PARAMS >/dev/null 2>&1
        rc=$?
        if [ ! -d "$WAA_ROOT/sys/module/$UW_MOD" ]; then
            # A rejected parameter fails the whole load: retry with none.
            insmod "$USB/$UW_KO" >/dev/null 2>&1
            [ -d "$WAA_ROOT/sys/module/$UW_MOD" ] && kv usbwifi_params rejected
        else
            kv usbwifi_params set
        fi
        if [ ! -d "$WAA_ROOT/sys/module/$UW_MOD" ]; then
            kv usbwifi_module "fail:$rc"
            # Kernel's reason only (symbol or format), never addresses.
            dmesg 2>/dev/null | grep -E '8821au|Unknown symbol|disagrees|invalid module|vermagic' |
                sed -e 's/[0-9a-fA-F][0-9a-fA-F]\(:[0-9a-fA-F][0-9a-fA-F]\)\{5\}/<mac>/g' |
                tail -n 20 > "$OUT/usbwifi-kmsg.txt"
            fail usbwifi-module "The Wi-Fi dongle driver did not load.\nSee usbwifi-kmsg.txt."
        fi
        kv usbwifi_module loaded
    fi
    mark usbwifi-module-loaded
    name=$(usbwifi_iface) && found_at=0
    if [ -z "$name" ]; then
        popup "Unplug the USB stick now.\nThen plug the Wi-Fi dongle into that port.\nThe test continues by itself."
        while [ "$i" -lt "$UW_IF_WAIT_SECS" ]; do
            if [ "$stick_left" = none ] && ! usbwifi_stick_present; then
                stick_left=$i
                mark usbwifi-stick-removed
                popup "Stick removed.\nPlug in the Wi-Fi dongle now."
            fi
            name=$(usbwifi_iface) && { found_at=$i; break; }
            # Installed, there is no stick to swap: out again means that the car
            # gets its own state back now, not when the wait is over.
            if [ "$RESIDENT" = 1 ]; then
                if usb_dongle; then gone=0; else gone=$((gone + 1)); fi
                [ "$gone" -le "$GONE_SECS" ] || { no_crash; done_ack=dongle-out; break; }
            fi
            sleep 1
            i=$((i + 1))
        done
    fi
    kv usbwifi_stick_left_s "$stick_left"
    kv usbwifi_found_s "$found_at"
    if [ -z "$name" ]; then
        [ "$done_ack" = none ] || kv done_ack "$done_ack"
        fail usbwifi-no-dongle "No Wi-Fi dongle appeared.\nPlug the stick back in to save the results."
    fi
    IF=$name
    UW_UP=1
    if_index
    IF_INDEX=$IF_NOW
    IGN_ON=$(ign_read)
    kv ignition_start "${IGN_ON:-none}"
    kv usbwifi_if "$IF"
    mark usbwifi-dongle
    popup "Wi-Fi dongle found. Leave it plugged in.\nStarting the Wi-Fi network..."
    # The driver brings the chip up in the background; give it a moment
    # before hostapd opens it. 1.5.2: BDS does not need the dongle, so its
    # restart uses that time; hostapd still waits the full three seconds.
    # 1.6.5: time since it was first seen counts (whole seconds: one spare).
    if [ -n "$UW_SEEN" ]; then
        settle=$((UW_SEEN + 4 - $(up_now)))
        [ "$settle" -le 3 ] || settle=3
        [ "$settle" -ge 0 ] || settle=0
    fi
    sleep "$settle" &
    i=$!
    bds_early
    # 1.6.6: nothing is restarted in the early start, so this pause is free.
    [ "$EARLY_AAPA$EARLY_BDS" != 11 ] || aap_timeouts_apply
    wait "$i"
}
usbwifi_down() {
    [ "$UW_UP" = 1 ] || return 0
    ifconfig "$IF" down >/dev/null 2>&1
    # The module stays loaded (a reboot unloads it): unloading a vendor
    # driver under a live USB device is the riskier step.
    kv usbwifi_down ok
}
# Phase B, end of run: wait for the stick and save the results to it.
usbwifi_finish() {
    local i=0 mnt=
    [ "$RESIDENT" = 0 ] || return 0
    [ "$UW_STAGED" = 1 ] && [ "$UW_FLOW" = 1 ] || return 0
    usbwifi_pending || return 0
    popup "Unplug the Wi-Fi dongle, then plug the USB stick back in\nto save the results before turning the car off.\n$MESSAGE"
    while [ "$i" -lt "$UW_SAVE_WAIT_SECS" ]; do
        mnt=$(usbwifi_find_stick) && break
        sleep 2
        i=$((i + 2))
    done
    if [ -z "$mnt" ]; then
        MESSAGE="$MESSAGE\nResults not saved: insert the stick before power-off."
        return 0
    fi
    sleep 3
    usbwifi_save_to "$mnt"
    if [ "$UW_SAVE_FAILS" = 0 ]; then
        MESSAGE="$MESSAGE\nSaved to the stick. You can pull it now."
        rm -rf "$UW_DIR"
    else
        MESSAGE="$MESSAGE\nSaving failed. Reinsert the stick before turning the car off."
    fi
}

cleanup() {
    local status_code=$?
    trap - 0
    trap ':' HUP INT TERM
    mark cleanup-start
    ! dongle_left || { no_crash; done_ack=dongle-out; kv done_ack "$done_ack"; }
    video_unlock_stop
    touch_lockout_restore
    # First of all, and whatever happens next: Mazda's own screens.
    [ "${sess_connected:-no}" != yes ] || aa_screen_leave
    fps_report
    cca_kept
    throughput_stop
    join_stop
    audio_diag_stop
    dbg_umount
    coex_late_restore
    aap_timeouts_restore
    aac_hook_restore
    ignition_wait
    if ! recover_stock; then
        status_code=1
        RESULT=recovery-failed
        MESSAGE="$MESSAGE\nStock state not confirmed. Turn the car off and on."
    elif [ "$RECOVERY" = restored ]; then
        MESSAGE="$MESSAGE\nStock state restored."
    fi
    # After the AP teardown; runs whatever the stock recovery's outcome.
    coex_restore
    usbwifi_down
    # 1.0.58: last, so the restore itself can be watched over SSH.
    eth_stop
    kv recovery "$RECOVERY"
    crash_log_stop
    session_watch_stop
    [ -z "$OUT" ] || service_events > "$OUT/services.txt"
    # Only after the stock restarts: until then the services map files here.
    if [ "$MADE_WORK" = 1 ] && [ "$SHIM_MOUNTED" = 0 ] && [ "$BDS_MOUNTED" = 0 ]; then
        rm -rf "$WORK"
        MADE_WORK=0
    fi
    [ "$MADE_AAWL" = 0 ] || [ "$SHIM_MOUNTED" = 1 ] || [ "$RECOVERY" = failed ] || rm -rf "$AAWL"
    kv result "$RESULT"
    mark finish
    # 1.1.0: before the lock goes, so a stick inserted now is left to us.
    usbwifi_finish
    if [ "$RESIDENT" = 1 ]; then [ "$RECOVERY" = failed ] || crash_log_clear
    else usbwifi_pending || crash_log_clear
    fi
    [ "$LOCKED" = 0 ] || rmdir "$LOCK" 2>/dev/null
    [ -z "$OUT" ] || MESSAGE="$MESSAGE\nResults: ${OUT##*/}"
    if [ "$RESIDENT" = 1 ]; then
        # One short notice, only for a fault with the dongle still plugged in.
        case "$RESULT:$done_ack" in complete:*|*:dongle-out|interrupted:*) ;; *)
            if [ -e "$WAA_ROOT/sys/class/net/$IF" ]; then
                popup "$MESSAGE" always
                sleep "$MENU_SECS"
                close_popup
            fi ;;
        esac
        exit "$status_code"
    fi
    popup "$MESSAGE"
    exit "$status_code"
}
# --- 1.6.0: early start ---
# early.sh has put our library and the BDS settings in place before Mazda first
# started jciAAPA and BDS. EARLY_AAPA / EARLY_BDS: 1 = in place, nothing to
# restart; 0 = the restart way. Taken over before any check, so that whatever
# fails from here on, cleanup puts the car's own files back.
EARLY=0 EARLY_AAPA=0 EARLY_BDS=0
EARLY_DIR="$WAA_ROOT/tmp/waa-early"
early_get() { sed -n "s/^$1=\([a-z0-9-]*\)\$/\1/p" "$EARLY_DIR/state" 2>/dev/null | tail -n 1; }
early_adopt() {
    [ "$RESIDENT" = 1 ] && [ "${WAA_EARLY:-0}" = 1 ] && [ -s "$EARLY_DIR/state" ] || return 0
    EARLY=1
    MADE_AAWL=1
    STOCK_INO=$(early_get stock_ino)
    RED_PID=$(early_get red)
    MON_PID=$(early_get mon)
    if [ "$(early_get aapa)" = in-place ]; then EARLY_AAPA=1 SHIM_MOUNTED=1 AAPA_RESTARTED=1; fi
    # Open Connect's wireless was put aside before jciAAPA started. BDS runs on its
    # settings, which have our service too; the restart is for the way back.
    if [ "$(early_get oc)" = taken ]; then OC_TAKEN=1 AAPA_RESTARTED=1; bds_base; fi
    if [ "$(early_get bds)" = in-place ]; then EARLY_BDS=1 BDS_MOUNTED=1 BDS_RESTARTED=1
    elif [ "$(early_get bds):$OC_TAKEN" = open-connect:1 ] && [ "$BDS_BASE" != "$BDS_SHA256" ]; then EARLY_BDS=1 BDS_RESTARTED=1
    else
        # Too late for BDS, or no service 15 in its settings: the session starts its
        # own listener.
        kill $MON_PID $RED_PID 2>/dev/null
        MON_PID= RED_PID=
    fi
}
# Nothing is restarted, so there is no need to wait for the rest of Mazda's
# start. 1.6.5: the driver goes in once Mazda's firewall is up (32 s); its rules
# would remove ours. Without that, Mazda's own Wi-Fi (43 s) comes first: our
# driver needs its modules, and wlan0 must be taken before the dongle is named.
early_wait() {
    local now
    # 1.6.2: the service manager deletes a ready flag once it has seen it, so its
    # own event is asked. From FAST_MIN on the rule of a normal start is enough.
    while :; do
        now=$(up_now)
        if [ "$UW_PRE" = 0 ] && sm_event start_network STARTED 0; then usbwifi_pre; fi
        if [ "$UW_PRE" = 1 ] && [ -z "$UW_SEEN" ] && usbwifi_iface >/dev/null; then
            UW_SEEN=$(up_now)
        fi
        if services_up; then
            [ "$UW_PRE" != 1 ] || break
            [ "$now" -lt "$FAST_MIN" ] || break
            sm_event start_wifi STARTED 0 && [ -e "$WAA_ROOT/sys/class/net/$IF" ] && break
        fi
        [ "$now" -lt "$UPTIME_MIN" ] || return 1
        sleep 1
    done
    renice -n -10 -p $$ >/dev/null 2>&1 || busybox renice -n -10 -p $$ >/dev/null 2>&1
    return 0
}
# What early.sh reported is checked against the running services. Anything that
# does not fit goes the restart way; its files are then mounted again there.
early_check() {
    if [ "$EARLY_AAPA" = 1 ]; then
        if [ "$(mapped_ino "$AAPA_PID")" = "$(inode_of "$SHIM")" ] && [ "$(sha256_of "$SHIM")" = "$SHIM_SHA256" ] &&
            [ "$(sha256_of "$REAL")" = "$LIB_SHA256" ]; then :
        else
            umount -l "$LIB" >/dev/null 2>&1
            EARLY_AAPA=0 SHIM_MOUNTED=0
        fi
    fi
    kv early_aapa "$EARLY_AAPA"
    kv early_bds "$EARLY_BDS"
}
# BDS copies the settings it was started with to /tmp.
early_check_bds() {
    [ "$EARLY_BDS" = 1 ] || return 0
    [ "$(sha256_of "$TARGET")" = "$TEST_SHA256" ] && bds_same "$BDS_PID" "$TEST_SHA256" && kill -0 "$MON_PID" 2>/dev/null && return 0
    kv early_bds_check restart
    # Only what we have put there: Open Connect's own mount stays.
    [ "$BDS_MOUNTED" = 0 ] || umount "$TARGET" >/dev/null 2>&1 || umount -l "$TARGET" >/dev/null 2>&1
    EARLY_BDS=0 BDS_MOUNTED=0 BDS_RESTARTED=0
    kill "$MON_PID" "$RED_PID" 2>/dev/null
    MON_PID= RED_PID=
}
# The kit for the next early start: exactly the files this session ran on.
kit_save() {
    local n="$RESIDENT_DIR/kit.new" f
    [ "$RESIDENT" = 1 ] && [ ! -e "$RESIDENT_DIR/kit" ] && [ ! -e "$RESIDENT_DIR/no-early" ] && [ -f "$USB/early.sh" ] || return 0
    rm -rf "$n"
    ( umask 077; mkdir "$n" ) || return 0
    for f in libaap_interface.real.so libaap_interface.so attributes.xml attributes_ucp.xml touch touch-driving; do
        [ ! -f "$AAWL/$f" ] || cp -p "$AAWL/$f" "$n/$f" || { rm -rf "$n"; return 0; }
    done
    # Bind mounts hide the car's own settings: rebuild them from ours.
    bds_plain "$CONFIG" > "$n/bds.stock.xml" && cat "$CONFIG" > "$n/BdsConfiguration.xml" &&
        [ "$(sha256_of "$n/bds.stock.xml")" = "$BDS_SHA256" ] && [ "$(sha256_of "$n/libaap_interface.so")" = "$SHIM_SHA256" ] &&
        [ "$(sha256_of "$n/libaap_interface.real.so")" = "$LIB_SHA256" ] &&
        ( cd "$n" && for f in *; do printf '%s  %s\n' "$(sha256_of "$f")" "$f"; done > "../kit.sum" && mv ../kit.sum KIT.SHA256 ) &&
        sync && mv "$n" "$RESIDENT_DIR/kit" && sync && { kv kit saved; return 0; }
    rm -rf "$n" "$RESIDENT_DIR/kit.sum"
    kv kit failed
}
# 1.1.0: from the stick, a USB Wi-Fi run only stages itself in /tmp (or saves
# a finished one) and exits before any trap, lock or result folder.
if [ "$USBWIFI" = 1 ] && [ "$UW_STAGED" != 1 ] && [ "$UW_FLOW" = 1 ]; then
    # Not during a live session: that log is still being written.
    [ -d "$LOCK" ] || crash_recover "$USB"
    usbwifi_stage
    exit 0
fi
trap cleanup 0
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

early_adopt
[ -d "$WAA_ROOT/jci" ] || fail no-cmu "This stick must run on a Mazda CMU."
verify_payload || fail payload-integrity "USB integrity check failed.\nExtract a fresh copy of the ZIP to the stick."
FW=$(firmware) || FW=unknown
case "$FW" in 74.00.324|74.00.324A) ;; *)
    fail firmware "Requires firmware 74.00.324 or 324A.\nThis car reports $FW." ;;
esac
if [ "$TEST" != 1 ] && [ "$UW_STAGED" != 1 ]; then
    mount -o rw,remount "$USB" 2>/dev/null ||
        fail usb-read-only "Cannot make this USB writable.\nNothing was changed on the car."
fi
mkdir "$LOCK" 2>/dev/null ||
    fail locked "Already running, or a previous run did not finish.\nTurn the car off and on before trying again."
LOCKED=1
# 1.0.44: one above the highest existing run, not the first gap. On the
# RUN107 stick six folders lost their long names (8.3 extensions rewritten
# to --0/--1, long-name checksums no longer matching), so the first-gap
# search reused RUN67. Names that are not plain numbers are ignored.
n=0
for d in "$USB"/WAA-STEP5C-RUN*; do
    d=${d##*/WAA-STEP5C-RUN}
    case "$d" in ''|0*|*[!0-9]*) continue ;; esac
    [ "${#d}" -le 6 ] || continue
    [ "$d" -le "$n" ] || n=$d
done
if [ "$UW_STAGED" = 1 ] && [ -f "$USB/RUN-BASE" ]; then
    d=$(head -n 1 "$USB/RUN-BASE")
    case "$d" in ''|*[!0-9]*) ;; *) [ "$d" -le "$n" ] || n=$d ;; esac
fi
n=$((n + 1))
while [ -e "$USB/WAA-STEP5C-RUN$n" ]; do n=$((n + 1)); done
OUT="$USB/WAA-STEP5C-RUN$n"
mkdir "$OUT" || fail output-create "Cannot write results to this USB."
kv step5c_version "$WAA_STEP5C_VERSION"
[ "$SETTINGS_ON" = 0 ] || kv video_fps "$SET_FPS"
kv firmware "$FW"
[ "$EARLY" = 0 ] || kv early "$(grep -Ev '^(mon|red|stock_ino)=' "$EARLY_DIR/state" | tr '\n' ',' | sed 's/,$//')"
if [ "$USBWIFI" = 1 ]; then kv usb_wifi on; [ "$UW_STAGED" = 1 ] && kv usb_wifi_staged yes; fi

if oc_wireless || oc_carplay; then
    kv open_connect wireless
    [ "$USBWIFI" = 1 ] || fail open-connect "Open Connect uses the car's built-in Wi-Fi.\nUse the Wi-Fi dongle, or turn its wireless off."
fi
is_wcp && { kv board WCP; fail wcp-board "Wireless-CarPlay board detected; this test is UCP-only."; }
kv board UCP
stock_files() {
    # A missing file leaves its hash out, so nothing after it matches either.
    # shellcheck disable=SC2046
    # Early start: ours are mounted; the stock library is its checked copy.
    set -- $(sha256_list "$([ "$SHIM_MOUNTED" = 1 ] && echo "$REAL" || echo "$LIB")" "$WAA_ROOT/jci/aapa/blmjciaapa.so" "$WAA_ROOT/usr/bin/aap_service" "$TARGET")
    [ "${1:-}:${2:-}:${3:-}" = "$LIB_SHA256:$AAPA_SHA256:$SVC_SHA256" ] ||
        fail nonstock-aa "Android Auto files are not the verified 324A versions."
    kv aa_files stock
    [ "$BDS_MOUNTED" = 0 ] && [ "${4:-}" != "$BDS_SHA256" ] || return 0
    ! oc_wireless || ! bds_base || return 0
    fail nonstock-config "Stock BDS configuration is not present."
}
stock_files
verify_layout || fail unsupported-layout "BDS binaries do not match the verified 324A layout."
# Before the wlan check: on an early boot the interface may simply not be
# enumerated yet (car run 4 failed no-wlan 38 s after boot), and the boot
# gate below waits instead of failing.
# RUN97 stopped after aa_files with no mark: these place a power-off
# before, during or after the boot gate.
mark boot-wait-start
{ [ "$EARLY" = 1 ] && early_wait; } || wait_boot || fail boot-wait "Start-up has not finished.\nTry again in a few minutes."
mark boot-ready
[ "$UW_PRE" = 1 ] || [ -e "$WAA_ROOT/sys/class/net/$IF" ] || fail no-wlan "No wlan0 is available."
first_pid hostapd >/dev/null && ! oc_wireless && ! oc_carplay && fail hostapd-running "hostapd is already running."
[ "$SHIM_MOUNTED" = 0 ] && grep -q ' /usr/lib/libaap_interface\.so ' "$WAA_ROOT/proc/mounts" 2>/dev/null &&
    fail already-mounted "libaap_interface.so is already mounted over.\nReboot before trying again."
[ "$EARLY" = 0 ] && [ -e "$AAWL" ] && fail stale-workspace "A previous step-5c workspace exists.\nReboot before trying again."
ensure_credentials || fail credentials "Could not prepare the Wi-Fi credentials."
ensure_sshkey || fail ssh-key "WAA-SSH.pub is not a valid single-line SSH public key."

AAPA_PID=$(proc_pid "$AAPA") || fail aapa-not-running "jciAAPA is not running."
SVC_PID=$(proc_pid aap_service) || fail aap-service-not-running "aap_service is not running."
BDS_PID=$(first_pid bds) || fail bds-unavailable "BDS is not ready."
on_bus com.jci.aapa || fail aapa-not-on-bus "jciAAPA is not on the service bus."
on_bus com.jci.bds || fail bds-not-on-bus "BDS is not on the service bus."
[ "$EARLY" = 0 ] || early_check
oc_take
! oc_wireless || oc_ap_off
if [ "$EARLY_AAPA" = 0 ]; then
    STOCK_INO=$(inode_of "$LIB")
    # After an early start that came too late the service may run on either file.
    [ -n "$STOCK_INO" ] && { [ "$EARLY" = 1 ] || [ "$(mapped_ino "$AAPA_PID")" = "$STOCK_INO" ]; } ||
        fail maps-check "Cannot confirm which library jciAAPA has loaded."
fi
kv maps_check ok
if [ "$(uid_of "$AAPA_PID")" = 0 ]; then kv aapa_root yes; else kv aapa_root no; fi

# --- Shim bind (proven by step 5b) ---
# $1 is wireless (wireless.conf with the AP details) or wired (the observe
# flag only: the shim records a normal wired session and drives nothing).
shim_up() {
    # World-readable on purpose: jciAAPA opens these directly, and they hold no
    # secrets (stock library bytes, the shim, and integer-only status lines).
    # wireless.conf is mode 0600 instead: it holds the AP credentials, and
    # jciAAPA runs as root so it can read it.
    # Early start: the files are there, and a running jciAAPA may have them
    # mapped, so they are checked but never written again.
    if [ "$EARLY" = 0 ]; then
        ( umask 022 && mkdir "$AAWL" ) || fail workspace "Could not create $AAWL_PATH."
        MADE_AAWL=1
        cp "$LIB" "$REAL" && chmod 0644 "$REAL"
        cp "$USB/aawl-shim.so" "$SHIM" && chmod 0644 "$SHIM"
    fi
    [ "$(sha256_of "$REAL")" = "$LIB_SHA256" ] || fail copy "Could not make the stock library copy."
    [ "$(sha256_of "$SHIM")" = "$SHIM_SHA256" ] || fail copy "Could not copy the shim library."
    [ "$EARLY_AAPA" = 1 ] || { : > "$STATUS" && chmod 0666 "$STATUS"; } || fail copy "Could not create the shim status file."
    if [ "$1" = wired ]; then
        # Observe mode: the flag's presence is all the shim reads.
        printf 'observe\n' > "$OBSERVE" && chmod 0644 "$OBSERVE" ||
            fail config-write "Could not write the shim observe flag."
    else
        ( umask 077
          printf 'ssid=%s\npsk=%s\nbssid=%s\nif=%s\nip=%s\nchannel=%s\n' "$SSID" "$PSK" "$BSSID" "$IF" "$AP_IP" "$CH" > "$WCONF.new" ) && mv "$WCONF.new" "$WCONF" ||
            fail config-write "Could not write the shim wireless configuration."
        [ -r "$WCONF" ] || fail config-write "Could not write the shim wireless configuration."
        [ "$EARLY_AAPA" = 1 ] || fps_prepare
        # WAA-AA-TOUCH (off by default): the shim declares a touch screen and
        # forwards touches while parked (touch.h). WAA-AA-TOUCH-DRIVING does
        # so in motion too; touch_lockout_lift then lets the panel through.
        if flag WAA-AA-TOUCH-DRIVING; then
            if printf 'driving\n' > "$AAWL/touch-driving" && chmod 0644 "$AAWL/touch-driving"; then
                AA_TOUCH_DRIVING=1
                kv aa_touch_driving on
            else kv aa_touch_driving write-fail
            fi
        fi
        if flag WAA-AA-TOUCH || [ "$AA_TOUCH_DRIVING" = 1 ]; then
            if printf 'touch\n' > "$AAWL/touch" && chmod 0644 "$AAWL/touch"; then kv aa_touch on
            else kv aa_touch write-fail
            fi
        fi
    fi
    SHIM_INO=$(inode_of "$SHIM")
    REAL_INO=$(inode_of "$REAL")
    [ -n "$SHIM_INO" ] && [ -n "$REAL_INO" ] && [ "$SHIM_INO" != "$STOCK_INO" ] ||
        fail copy "Library copies are not distinguishable from the stock file."
    mark copy-ready
    if [ "$EARLY_AAPA" = 1 ]; then
        # Started once, on our library; it sees the network details within a second.
        AA_FPS=default AA_MEDIA=pcm
        if [ -f "$AAWL/attributes.xml" ]; then kv fps30_early on; else kv fps30_early off; fi
        NEW_PID=$AAPA_PID
        [ "$(mapped_real_ino "$NEW_PID")" = "$REAL_INO" ] && real_loaded=yes || real_loaded=no
        shim_loaded=yes
        kv restart1 not-needed
        kv shim_loaded "$shim_loaded"
        kv real_loaded "$real_loaded"
        mark early-aapa-ready
        return 0
    fi
    attr_mount || kv attr_mount_note "continuing with stock attributes"
    popup "Restarting Android Auto.\nPlease wait..."
    mount -o bind "$SHIM" "$LIB" || fail bind-failed "Temporary library bind mount failed."
    SHIM_MOUNTED=1
    [ "$(inode_of "$LIB")" = "$SHIM_INO" ] && [ "$(sha256_of "$LIB")" = "$SHIM_SHA256" ] ||
        fail bind-check "Temporary library bind mount is not in effect."
    mark bind-mounted

    AAPA_RESTARTED=1
    mark restart1-sent
    if ! restart_aapa; then
        capture_shim_state
        fail restart-command "jciAAPA restart command failed."
    fi
    [ "$FAST" = 1 ] && stable1=$FAST_STABLE || stable1=$STABLE_SECS
    NEW_PID=$(wait_aapa "$AAPA_PID" "$stable1") || {
        kv restart1 not-ready
        capture_shim_state
        fail aapa-not-ready "jciAAPA did not come back on the shim."
    }
    mark restart1-ready
    kv restart1 ok
    if [ "$(mapped_ino "$NEW_PID")" = "$SHIM_INO" ]; then shim_loaded=yes; else shim_loaded=no; fi
    if [ "$(mapped_real_ino "$NEW_PID")" = "$REAL_INO" ]; then real_loaded=yes; else real_loaded=no; fi
    kv shim_loaded "$shim_loaded"
    kv real_loaded "$real_loaded"
}

# --- Wired observe mode (1.0.33) ---
# A reference recording of a normal wired Android Auto session on the same
# shim, to compare with the wireless runs: no AP, no BDS change, no session
# start, no projection request or focus answer. The shim only logs (the
# observe flag instead of wireless.conf). The phone goes into the other USB
# port after the restart, and is unplugged again before the restore so
# jciAAPA is never restarted under a live session.
wired_unplugged_now() {
    grep -Eq '^trans=770-(768|0)$' "$STATUS" 2>/dev/null
}
run_wired() {
    local deadline tries shim_version shim_load creates create_calls create_last
    local mode_line observe certs cert_first stream_req projection audio_state
    local connected=no unplugged=no stable=yes
    WORK=$(mktemp -d "$WAA_ROOT/tmp/waa-step5c.XXXXXX") ||
        fail temp-directory "Could not create the runtime workspace."
    MADE_WORK=1
    shim_up wired
    mark wired-ready
    popup "Recording a wired Android Auto session.\nPlug the phone into the other USB port now."
    deadline=$(($(date +%s) + WIRED_CONNECT_SECS))
    while [ "$(date +%s)" -lt "$deadline" ]; do
        [ "$(proc_pid "$AAPA")" = "$NEW_PID" ] || { stable=no; break; }
        if grep -q '^session=770$' "$STATUS" 2>/dev/null; then
            connected=yes
            break
        fi
        sleep 1
    done
    kv wired_connected "$connected"
    if [ "$connected" = yes ]; then
        mark session-connected
        if ask_for "$WIRED_HOLD_SECS" DONE RESTORE "Wired Android Auto is being recorded.\nUse it for a minute: open Maps, play audio.\nThen unplug the phone and press DONE."; then
            done_ack=done
        else
            done_ack=restore
        fi
        # The unplug must land before the restore restarts jciAAPA.
        tries=0
        while [ "$tries" -lt 3 ]; do
            deadline=$(($(date +%s) + WIRED_UNPLUG_SECS))
            while [ "$(date +%s)" -lt "$deadline" ]; do
                wired_unplugged_now && { unplugged=yes; break; }
                sleep 1
            done
            [ "$unplugged" = yes ] && break
            tries=$((tries + 1))
            [ "$tries" -lt 3 ] || break
            ask_for "$WAIT_SECS" DONE RESTORE "The phone still looks connected.\nUnplug it from USB, then press DONE." || true
        done
        mark wired-unplug
    else
        done_ack=none
        popup "No wired Android Auto session was seen.\nRestoring stock..."
    fi
    kv done_ack "$done_ack"
    kv wired_unplugged "$unplugged"
    [ "$(proc_pid "$AAPA")" = "$NEW_PID" ] || stable=no
    [ "$stable" = no ] || on_bus com.jci.aapa || stable=no
    for st in 0 768 769 770 771; do
        if grep -q "^session=$st\$" "$STATUS" 2>/dev/null; then kv "saw_$st" yes; else kv "saw_$st" no; fi
    done
    kv state_trail "$(session_trail)"
    kv drops "$(drop_trail)"
    kv drop_reason "$(drop_reason)"
    kv jstart "$(jstart_trail)"
    kv jstart_info "$(jstart_info)"
    observe=$(status_value observe 'on\|no-map\|no-proc\|no-cm\|no-vm\|wait' | tail -n 1)
    kv observe "${observe:-none}"
    kv cmflag_trail "$(cmflag_trail)"
    kv conn_trail "$(conn_trail)"
    kv vstate_trail "$(vstate_trail)"
    kv vsink "$(vsink_last)"
    kv vsink_dialog3 "$(vsink_dialog3)"
    kv vsink_recv1 "$(vsink_recv1)"
    kv sfs_video "$(sfs_seen video)"
    kv sfs_audio "$(sfs_seen audio)"
    kv sfs_video_calls "$(sfs_count video)"
    kv sfs_audio_calls "$(sfs_count audio)"
    kv sfs_video_proj "$(sfs_video_proj)"
    kv sfs_trail "$(sfs_trail)"
    kv sreq_trail "$(sreq_trail)"
    kv proj_trail "$(proj_trail)"
    kv astate_trail "$(astate_trail)"
    kv err_trail "$(err_trail)"
    if grep -q '^stream_req$' "$STATUS" 2>/dev/null; then stream_req=yes; else stream_req=no; fi
    if grep -q '^projection$' "$STATUS" 2>/dev/null; then projection=yes; else projection=no; fi
    if grep -q '^audio_state$' "$STATUS" 2>/dev/null; then audio_state=yes; else audio_state=no; fi
    kv stream_req "$stream_req"
    kv projection "$projection"
    kv audio_state "$audio_state"
    certs=$(status_value cert_time 'before-start\|after-start')
    cert_first=$(printf '%s\n' "$certs" | head -n 1)
    kv cert_time_calls "$(printf '%s' "$certs" | grep -c .)"
    kv cert_time_first "${cert_first:-none}"
    shim_version=$(status_value shim '[0-9][0-9.]*' | head -n 1)
    shim_load=$(status_value load 'ok\|dlopen-failed\|missing-[0-9]*' | head -n 1)
    creates=$(status_value create_session '-\{0,1\}[0-9][0-9]*')
    create_calls=$(printf '%s' "$creates" | grep -c .)
    create_last=$(printf '%s\n' "$creates" | tail -n 1)
    mode_line=$(status_value wireless 'enabled\|disabled\|observe\|thread-fail' | head -n 1)
    kv shim_version "${shim_version:-none}"
    kv shim_load "${shim_load:-none}"
    kv create_session_calls "$create_calls"
    kv create_session_last "${create_last:-none}"
    kv wireless "${mode_line:-none}"
    if [ "$(proc_pid aap_service)" = "$SVC_PID" ]; then kv aap_service_unchanged yes
    else kv aap_service_unchanged no
    fi
    kv shim_stable "$stable"
    mark hold-done
    if [ "$shim_loaded" != yes ]; then
        RESULT=shim-not-loaded
        MESSAGE="jciAAPA restarted but did not load the shim."
    elif [ "$real_loaded" != yes ] || [ "$shim_load" != ok ]; then
        RESULT=stock-not-loaded
        MESSAGE="The shim loaded but could not load the stock library."
    elif [ "$stable" != yes ]; then
        RESULT=unstable
        MESSAGE="jciAAPA did not stay up on the shim."
    elif [ "$mode_line" != observe ]; then
        RESULT=not-observing
        MESSAGE="The shim did not enter observe mode."
    elif [ "$connected" != yes ]; then
        RESULT=wired-no-connect
        MESSAGE="No wired Android Auto session was seen."
    else
        RESULT=complete
        MESSAGE="Wired Android Auto session recorded."
    fi
    exit 0
}
MODE=wireless
eth_begin
RUN_TEXT="Start the wireless Android Auto test?\nPark first and unplug USB phones.\nKeep phone Bluetooth and Wi-Fi ON.\nAbout 8 minutes."
[ "$USBWIFI" = 1 ] && RUN_TEXT="Start wireless Android Auto on the USB Wi-Fi dongle?\nPark first and unplug USB phones.\nKeep phone Bluetooth and Wi-Fi ON.\nYou will be asked to swap the stick for the dongle."
if [ "$SETTINGS_ON" = 1 ]; then
    kv settings "band:$SET_BAND,touch:$SET_TOUCH,eth:$SET_ETH,crash:$SET_CRASH"
    [ -z "$SET_BAD" ] || { kv settings_bad_lines "$SET_BAD"
        RUN_TEXT="$RUN_TEXT\nsettings.txt line $SET_BAD not understood. Default used."; }
fi
if [ "$RESIDENT" = 0 ] && ! ask RUN OTHER "$RUN_TEXT"; then
    # 1.0.58: offered only while SSH over Ethernet is up.
    if [ "$ETH_READY" = 1 ] && ask SSH OTHER "Hold SSH over Ethernet without a test?\nNo Wi-Fi network, no Android Auto.\nUp to 60 minutes."; then
        MODE=eth-ssh
    elif ask WIFI OTHER "Test Wi-Fi speed without Android Auto?\nRequires iperf2 on the phone.\nKeep Bluetooth ON; unplug USB phones."; then
        MODE=throughput
        PORT=5001
    elif ask WIRED CANCEL "Record a wired Android Auto session instead?\nUnplug the phone now. After a restart\nyou will plug it into the other USB port."; then
        MODE=wired
    else
        RESULT=cancelled
        MESSAGE="Cancelled. Nothing was changed on the car."
        exit 0
    fi
fi
kv mode "$MODE"
if [ "$USBWIFI" = 1 ]; then
    case "$MODE" in wireless|throughput|eth-ssh) ;;
        *) fail usbwifi-mode "This mode is not available with WAA-USB-WIFI." ;; esac
fi
[ "$MODE" = eth-ssh ] && run_eth_hold
[ "$MODE" = wired ] && run_wired
# --- BDS service 15 + handshake responder (step-4 service, no TCP listener:
# aap_service owns TCP 5288 once the shim passes it the Wi-Fi info) ---
bds_begin() {
    mkfifo "$WORK/dbus.fifo" || fail monitor-start "Could not start the private BDS monitor."
    : > "$WORK/pty.events"
    awk -f "$USB/pty-watch.awk" < "$WORK/dbus.fifo" > "$WORK/pty.events" 2>/dev/null &
    RED_PID=$!
    dbus-monitor --address "$SERVICE_BUS" \
        "type='signal',sender='com.jci.bds',path='/com/jci/bds',interface='com.jci.bds',member='SignalConnected_cb'" \
        > "$WORK/dbus.fifo" 2>/dev/null &
    MON_PID=$!
    sleep 1
    kill -0 "$MON_PID" 2>/dev/null && kill -0 "$RED_PID" 2>/dev/null ||
        fail monitor-start "Could not start the private BDS monitor."
    # RUN89's last saved mark was restart1-ready: flushed marks bracket each
    # step up to bds-ready so a repeat crash is placed within this stage.
    mark bds-monitor-ready
    BEFORE_BDS=$(first_pid bds)
    [ -n "$BEFORE_BDS" ] && on_bus com.jci.bds || fail bds-unavailable "BDS is not ready."
    mount -o bind "$CONFIG" "$TARGET" || fail bind-failed "Temporary BDS bind mount failed."
    BDS_MOUNTED=1
    mark bds-bind-mounted
    BDS_RESTARTED=1
    BDS_AT=$(up_now)
    mark bds-restart-sent
    if ! restart_bds; then
        capture_shim_state
        fail restart-command "BDS restart command failed."
    fi
    mark bds-restart-returned
    if [ "$FAST" = 1 ] && [ ! -e "$RESIDENT_DIR/no-bca-kick" ] && grep -q ',jciBCA,' "$SM_EVENTS" 2>/dev/null; then
        bca_kick "$BDS_AT" </dev/null >/dev/null 2>&1 &
        BCA_KICK=$!
    fi
}
# 1.5.2: jciBCA needs about 16 s to notice that BDS was replaced; then it exits
# and Mazda starts it again. Asking for that restart as soon as the service
# manager reports BDS STARTED keeps Mazda's own order (BDS, then jciBCA) and
# saves the wait. If it has gone by itself already, nothing is sent. Both at the
# same moment leave one jciBCA (33 of 33 with the real service manager, bench).
# In the background, but jciAAPA is not touched before this has ended.
BCA_KICK=
BCA_KICK_SECS=${WAA_BCA_KICK_SECS:-15}
bca_kick() {
    local n=0 r
    until sm_event bds STARTED "$1"; do
        [ "$n" -lt "$SM_WAIT" ] || { echo no-bds > "$WORK/bca-kick"; return 0; }
        sleep 1
        n=$((n + 1))
    done
    if sm_event jciBCA STOPPED "$1"; then r=own
    else
        r=ok
        echo sent > "$WORK/bca-kick"
        LD_LIBRARY_PATH="$WAA_ROOT/jci/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
            timeout -s KILL -t "$BCA_KICK_SECS" "$WAA_ROOT/jci/sm/smctl" -r -n jciBCA
    fi
    # Whoever restarted it: jciAAPA has to wait until it is back.
    n=0
    until bca_back "$1"; do
        [ "$n" -lt "$BCA_KICK_SECS" ] || { echo late > "$WORK/bca-kick"; return 0; }
        sleep 1
        n=$((n + 1))
    done
    echo "$r" > "$WORK/bca-kick"
}
bca_kick_done() {
    [ -n "${BCA_KICK:-}" ] || return 0
    wait "$BCA_KICK" 2>/dev/null
    BCA_KICK=
    kv bca_kick "$(cat "$WORK/bca-kick" 2>/dev/null)"
    mark bca-kick-done
}
# If the fresh jciBCA exits once more, the early restart does not help in this
# car: the next starts wait for Mazda's own restart again, as before 1.5.2.
bca_kick_check() {
    [ -n "$WORK" ] && [ -s "$WORK/bca-kick" ] && [ "$(cat "$WORK/bca-kick")" != own ] && [ -n "${BDS_AT:-}" ] || return 0
    local n
    # Only a stop after it was back counts: a collision can log two for one exit.
    n=$(awk -F, -v t="$BDS_AT" '$2 != "jciBCA" || $NF + 0 < t + 0 || $NF + 0 > t + 60 { next }
        $3 == "SM_SVC_CMD_STARTED" { s = 1 } $3 == "SM_SVC_CMD_STOPPED" && s { n++ } END { print n + 0 }' "$SM_EVENTS" 2>/dev/null)
    kv bca_left_again "$(cap999 "${n:-0}")"
    [ "${n:-0}" = 0 ] || : > "$RESIDENT_DIR/no-bca-kick"
}
# 1.5.0, installed: BDS goes first, because jciBCA needs about 20 s after it and
# jciAAPA can be restarted meanwhile. Not both at once: smctl returns before BDS
# is up, and a restart sent while a service was still starting has hung (5b run
# 4). So jciAAPA waits for the service manager's STARTED event, SM_WAIT seconds
# after the restart at the latest, and for BDS itself.
SM_WAIT=${WAA_SM_WAIT:-20}
bds_first() {
    [ "$BDS_RESTARTED" = 1 ] || bds_begin
    BDS_NEW=$(wait_bds_new "$BEFORE_BDS" "$TEST_SHA256") ||
        fail bds-not-ready "Temporary BDS service did not come back."
    BDS_SEEN=$(up_now)
    if grep -q ',bds,' "$SM_EVENTS" 2>/dev/null; then
        until sm_event bds STARTED "$BDS_AT"; do
            if [ $(($(up_now) - BDS_AT)) -ge "$SM_WAIT" ]; then kv bds_started timeout; break; fi
            sleep 1
        done
    fi
    mark bds-back
    bca_kick_done
}
# The second half: BDS has now been watched for STABLE_SECS as before.
bds_first_done() {
    local left=$((BDS_SEEN + STABLE_SECS - $(up_now)))
    [ "$left" -le 0 ] || sleep "$left"
    bds_same "$BDS_NEW" "$TEST_SHA256" ||
        fail bds-not-ready "Temporary BDS service did not become stable."
}

# The same line for every car and dongle: made before the dongle is set up.
WORK=$(mktemp -d "$WAA_ROOT/tmp/waa-step5c.XXXXXX") ||
    fail temp-directory "Could not create the runtime workspace."
MADE_WORK=1
( umask 077; bds_plain "$TARGET" | awk '/<\/serviceConfiguration>/ && !done {
    print "       <serialPort id=\"15\" name=\"AA\" noOfInstances=\"1\" critical=\"false\" enabled=\"true\" uuidServer=\"4DE17A0052CB11E6BDF40800200C9A66\" writeDelay=\"3\"/>"
    done=1
} { print } END { if (!done) exit 1 }' > "$WORK/BdsConfiguration.xml" ) ||
    fail config-generation "Could not generate the runtime BDS configuration."
CONFIG="$WORK/BdsConfiguration.xml"
TEST_SHA256=$(sha256_of "$CONFIG")
[ -n "$TEST_SHA256" ] && [ "$TEST_SHA256" != "$BDS_SHA256" ] ||
    fail config-generation "Runtime BDS configuration digest invalid."
OUR_SHA256=$TEST_SHA256
[ "$EARLY_BDS:$BDS_MOUNTED" != 1:0 ] || TEST_SHA256=$BDS_BASE
early_check_bds
[ "$EARLY_BDS" = 1 ] || TEST_SHA256=$OUR_SHA256
if [ "$EARLY_BDS" = 1 ]; then
    BDS_NEW=$BDS_PID BEFORE_BDS=$BDS_PID BDS_AT=0
    # 1.6.6: watched since Mazda started it, not since this script looked.
    BDS_SEEN=$(proc_since "$BDS_PID")
    kv early_bds_since "$BDS_SEEN"
    # The calls of the phone since BDS started; the monitor keeps adding to it.
    ln "$EARLY_DIR/pty.events" "$WORK/pty.events" 2>/dev/null || ln -s "$EARLY_DIR/pty.events" "$WORK/pty.events" ||
        fail monitor-start "Could not take over the private BDS monitor."
fi
[ "$USBWIFI" = 1 ] && usbwifi_up
channel_override
edca_override
rates_override
cca_override
fw_override

# --- Access point (tested step-3 recipe; aap_service owns TCP 5288) ---
SSID=$(sed -n 's/^ssid=//p' "$CRED" | head -n 1 | tr -d '\r')
PSK=$(sed -n 's/^psk=//p' "$CRED" | head -n 1 | tr -d '\r')
BSSID=$(cat "$WAA_ROOT/sys/class/net/$IF/address" 2>/dev/null)
case "$BSSID" in
    [0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]:[0-9a-fA-F][0-9a-fA-F]) ;;
    *) fail bssid "wlan0 did not report a valid BSSID." ;;
esac
umask 077
printf 'ssid=%s\nkey=%s\nbssid=%s\n' "$SSID" "$PSK" "$BSSID" > "$WORK/responder.conf" ||
    fail config-write "Could not prepare responder input."

bds_early

popup "Starting the car's Wi-Fi network.\nBluetooth comes next. Please wait..."
# Only where the built-in radio is used: nothing starts it again, and the dongle
# is an interface of its own.
if [ "$USBWIFI" = 0 ] && first_pid wpa_supplicant >/dev/null; then
    killall wpa_supplicant 2>/dev/null
    sleep 1
fi
ifconfig "$IF" down >/dev/null 2>&1
ipv6_off
kv ap_ipv6 "$IPV6"
sleep 1
fw_bcn_apply
iw reg set US >/dev/null 2>&1
# Credentials reach hostapd.conf only through printf: the template below is a
# quoted heredoc so the shell never expands credential bytes ($, `, \).
{
printf 'interface=%s\ndriver=nl80211\nctrl_interface=%s/hostapd.ctrl\n' "$IF" "$WORK"
printf 'ssid=%s\n' "$SSID"
if [ "$USBWIFI" = 1 ] && [ "$UW_BAND" = 5 ]; then
    # 1.1.0: 802.11n HT40 on 5 GHz (hostapd 2.6 here has no 802.11ac). Only
    # capabilities every 8811AU/8821AU reports, so hostapd never refuses.
    printf 'hw_mode=a\nchannel=%s\nieee80211n=1\n' "$CH"
    case "$CH" in 36|44) printf 'ht_capab=[HT40+][SHORT-GI-20][SHORT-GI-40]\n' ;;
        *) printf 'ht_capab=[HT40-][SHORT-GI-20][SHORT-GI-40]\n' ;; esac
elif [ "$USBWIFI" = 1 ]; then
    printf 'hw_mode=g\nchannel=%s\nieee80211n=1\nht_capab=[SHORT-GI-20]\n' "$CH"
else
    printf 'hw_mode=g\nchannel=%s\nieee80211n=1\nht_capab=[SMPS-STATIC][GF][SHORT-GI-20][RX-STBC1]\n' "$CH"
fi
cat <<'EOF'
wmm_enabled=1
auth_algs=1
wpa=2
wpa_key_mgmt=WPA-PSK
rsn_pairwise=CCMP
EOF
printf 'wpa_passphrase=%s\n' "$PSK"
printf 'max_num_sta=2\n'
# 1.0.60 (sweep net.md): no GTK rekey (its 4 tries fail inside a radio hold
# and disconnect the phone) and no low-ACK disassociation during a hold.
printf 'wpa_group_rekey=0\ndisassoc_low_ack=0\n'
if [ "$RATES" = ofdm ]; then
    printf 'basic_rates=60 120 240\nsupported_rates=60 90 120 180 240 360 480 540\n'
fi
if [ "$EDCA" = fast ]; then
    printf 'tx_queue_data2_aifs=1\ntx_queue_data2_cwmin=3\ntx_queue_data2_cwmax=7\ntx_queue_data2_burst=1.5\n'
fi
} > "$WORK/hostapd.conf"
hostapd -d -t "$WORK/hostapd.conf" >> "$WORK/hostapd.log" 2>&1 &
HOSTAPD_PID=$!
mark hostapd-start
i=0
while [ "$i" -lt "$READY_SECS" ]; do
    kill -0 "$HOSTAPD_PID" 2>/dev/null || break
    bds_early
    timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null |
        grep -q '^state=ENABLED' && break
    sleep 1
    i=$((i + 1))
done
hostapd_reasons() {
    grep -E 'not allowed|not found|Could not|Failed|failed|HT capab|invalid|disabled|NO-IR|no IR|Channel|channel|flag=|state' "$WORK/hostapd.log" 2>/dev/null |
        grep -v -i -E 'ssid|passphrase|psk|[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}' | tail -n 40
}
# 1.1.0: if the dongle refuses an AP on 5 GHz (regulatory flags), fall back
# once to 2.4 GHz channel 11, unless a channel was forced.
if [ "$USBWIFI" = 1 ] && [ "$UW_BAND" = 5 ] && [ -z "$CH_FORCED" ] &&
    ! timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null | grep -q '^state=ENABLED'; then
    stop_pid "$HOSTAPD_PID" hostapd
    kv ap_5g_fallback "yes"
    hostapd_reasons > "$OUT/hostapd-5g.txt"
    UW_BAND=24
    CH=11
    sed -e 's/^hw_mode=a$/hw_mode=g/' -e "s/^channel=[0-9]*$/channel=$CH/" \
        -e 's/^ht_capab=.*$/ht_capab=[SHORT-GI-20]/' "$WORK/hostapd.conf" > "$WORK/hostapd.next" &&
        mv "$WORK/hostapd.next" "$WORK/hostapd.conf"
    mark ap-5g-fallback
    hostapd -d -t "$WORK/hostapd.conf" >> "$WORK/hostapd.log" 2>&1 &
    HOSTAPD_PID=$!
    i=0
    while [ "$i" -lt "$READY_SECS" ]; do
        kill -0 "$HOSTAPD_PID" 2>/dev/null || break
        timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null |
            grep -q '^state=ENABLED' && break
        sleep 1
        i=$((i + 1))
    done
fi
if ! timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null | grep -q '^state=ENABLED'; then
    # 1.1.0: hostapd's own refusal reason (no addresses or keys in these lines).
    [ "$USBWIFI" = 1 ] && hostapd_reasons > "$OUT/hostapd-fail.txt"
    fail hostapd-bss "The Wi-Fi AP did not start."
fi
mark hostapd-enabled
kv ap_bss enabled
kv ap_mode n
[ "$USBWIFI" = 1 ] && kv ap_channel "$CH"
fw_mr_start
coex_off
hapd_action_write
hapd_mon_ensure
ifconfig "$IF" "$AP_IP" netmask 255.255.255.0 up >/dev/null 2>&1 ||
    fail ifconfig "Could not configure wlan0."
IP_SET=1
cat > "$WORK/udhcpd.conf" <<EOF
interface $IF
start 192.168.53.20
end 192.168.53.29
max_leases 10
lease_file $WORK/udhcpd.leases
option subnet 255.255.255.0
option router $AP_IP
option dns $AP_IP
option lease 86400
EOF
: > "$WORK/udhcpd.leases"
# Nothing but DHCP and Android Auto is wanted on the dongle: this rule is put in
# first, so it stays below the two that follow.
if [ "$USBWIFI" = 1 ]; then
    iptables -I INPUT 1 -i "$IF" -j DROP >/dev/null 2>&1 && CLOSE_RULE=1
    kv ap_closed "$CLOSE_RULE"
fi
# The stock firewall normally permits DHCP, but UCP units can retain a stale
# policy after another Wi-Fi mode. Make the required request path explicit;
# this rule is removed by stop_ap and does not open any other service.
iptables -I INPUT 1 -i "$IF" -p udp --dport 67 -j ACCEPT >/dev/null 2>&1 &&
    DHCP_FW_RULE=1
[ "$DHCP_FW_RULE" = 1 ] || fail firewall-dhcp "Could not open DHCP on wlan0."
udhcpd "$WORK/udhcpd.conf" >/dev/null 2>&1
DHCP_PID=$(dhcp_pid || echo "")
[ -n "$DHCP_PID" ] || fail dhcp "DHCP server did not start."

# A phone can remain associated while a one-shot udhcpd instance has lost its
# socket or lease state. Give that narrow failure one recovery attempt; do not
# loop indefinitely or disturb an already-issued lease.
dhcp_watchdog() {
    if [ "$joined" = yes ] && [ "$lease_now" = 0 ]; then
        DHCP_NO_LEASE_SECS=$((DHCP_NO_LEASE_SECS + 1))
        if [ "$DHCP_NO_LEASE_SECS" -ge 5 ] && [ "$DHCP_RESTARTS" = 0 ]; then
            [ -z "$DHCP_PID" ] || { kill "$DHCP_PID" 2>/dev/null; wait "$DHCP_PID" 2>/dev/null; DHCP_PID=; }
            sleep 1
            udhcpd "$WORK/udhcpd.conf" >/dev/null 2>&1
            DHCP_PID=$(dhcp_pid || echo "")
            DHCP_RESTARTS=1
            DHCP_NO_LEASE_SECS=0
            mark dhcp-restart
        fi
    else
        DHCP_NO_LEASE_SECS=0
    fi
}
dhcp_packets() {
    local n
    n=$(iptables -L INPUT -v -n 2>/dev/null |
        awk -v ifn="$IF" '$3 == "ACCEPT" && $4 == "udp" && $6 == ifn && $0 ~ /dpt:67/ { print $1; exit }')
    case "$n" in ''|*[!0-9]*) n=none ;; esac
    printf '%s' "$n"
}
iptables -I INPUT 1 -i "$IF" -p tcp --dport "$PORT" -j ACCEPT >/dev/null 2>&1 &&
    FW_RULE=1
[ "$FW_RULE" = 1 ] || fail firewall "Could not open TCP 5288 on wlan0."
dscp_up
mark ap-ready

join_start
if [ "$EARLY_BDS" = 1 ]; then
    kv restart_order "$([ "$EARLY_AAPA" = 1 ] && echo none || echo aapa-only)"
    [ "$EARLY_AAPA" = 1 ] || services_settled
elif [ "$FAST" = 1 ]; then
    [ "$BDS_RESTARTED" = 1 ] || services_settled
    kv restart_order bds-first
    bds_first
fi
audio_diag_start
# Firmware counters before any phone can join; arms the drop pass.
fw_stats_snap pre
kv fw_stats_pre "$FWSTAT_ST"
: > "$WORK/fwstat-armed"
cca_set
[ "$MODE" = throughput ] && run_throughput
aap_timeouts_apply
shim_up wireless
# After shim_up: its attr_mount sets AA_MEDIA. aap_service keeps its PID
# across the jciAAPA restart, and no session can start before the BDS
# responder below.
aac_hook_apply
voice_tail_apply
if [ "$FAST" = 1 ]; then
    bds_first_done
else
    bds_begin
    wait_bds_ready "$BEFORE_BDS" "$TEST_SHA256" ||
        fail bds-not-ready "Temporary BDS service did not become stable."
fi
mark bds-ready
aapa_still_up || {
    kv restart1 not-stable
    capture_shim_state
    fail aapa-not-ready "jciAAPA did not stay up on the shim."
}
video_unlock_start
session_watch_start
# Early start: jciBCA came up once, together with BDS; no settling needed.
[ "$EARLY_BDS" = 0 ] || BCA_SETTLE=0
bca_wait "$BDS_AT"
NUDGE_FROM=$(up_now)
# 1.1.2: name the band, so a silent 5 GHz fallback is visible in the car.
case "$CH" in ??[0-9]|3[6-9]|4[0-9]) AP_BAND_TEXT="5 GHz" ;; *) AP_BAND_TEXT="2.4 GHz" ;; esac
popup "Ready for your phone ($AP_BAND_TEXT Wi-Fi).\nKeep phone Bluetooth and Wi-Fi ON..."

# aap_service log baseline (/tmp/ALLGO_LOG.txt). Counts of fixed tokens
# only, never raw lines: the deltas at the end prove the lines appeared
# during this run. Missing file or no match counts as 0.
LOG="$WAA_ROOT/tmp/ALLGO_LOG.txt"
logcount() {
    local c
    if [ -n "${2:-}" ]; then
        c=$(grep -F "$1" "$LOG" 2>/dev/null | grep -c -F "$2" 2>/dev/null)
    else
        c=$(grep -c -F "$1" "$LOG" 2>/dev/null)
    fi
    case "$c" in ''|*[!0-9]*) c=0 ;; esac
    printf '%s' "$c"
}
b_wifi_start=$(logcount 'Starting session with WiFi')
b_tcp_cb=$(logcount 'Got TCP connection callback from Wifi transport')
b_tcp_fwd=$(logcount 'Forwarded TCP connection callback to event work queue')
b_r301=$(logcount 'new status=' '301')
b_r302=$(logcount 'new status=' '302')
b_wrong=$(logcount 'Session in wrong state')
b_invstart=$(logcount 'Invalid start session req')
b_transerr=$(logcount 'Got Transport communication error')
b_senderr=$(logcount 'Sending error callback to application')
b_videoink=$(logcount 'Failed to setup videoink')
b_wifirestart=$(logcount 'Restarting session with WiFi device')
b_tcpserver=$(logcount 'Starting TCP Server')

deadline=$(($(date +%s) + WATCH_SECS))
event=$FIRST_EVENT
attempts=0
start_sent=0
info_requests=0
info_responses=0
phone_status=0
joined=no
ap_enabled=0
ap_down=0
ap_retry=0
ap_no_sta_secs=0
joined_secs=0
lease_max=0
lease_first=none
lease_now=0
watch_start=$(date +%s)
stable=yes
update_info=none
tcp=no
start_last=none
sess_connecting=no
sess_connected=no
started=no
done_ack=none
hmi_mode=none
hmi_dbus=none
video_proj=none
post_watch_secs=0
post_watch_reason=none
post_watch_trigger=none
# Installed: the phone may come hours later. After the first WATCH_SECS look
# for it every second, but do the full (costlier) pass only every fifth.
# Returns 1 when the dongle is gone or jciAAPA was restarted.
resident_idle() {
    local i=0
    while :; do
        if dongle_lost && ! dongle_wait; then
            done_ack=dongle-out
            mark dongle-removed
            return 1
        fi
        [ "$stable" = yes ] || return 1
        [ "$(date +%s)" -ge "$deadline" ] || return 0
        [ "$(wc -l < "$WORK/pty.events")" -lt "$event" ] || return 0
        i=$((i + 1))
        [ "$i" -lt 5 ] || { hold_trim_logs; return 0; }
        sleep 1
    done
}
# 1.6.0: the phone may have called before the network was up and hung up since.
# It calls again every 12 to 13 s; a newer call replaces one that got nowhere.
newest_call() {
    while kill -0 "$RESP_PID" 2>/dev/null; do
        if [ "$(wc -l < "$WORK/pty.events")" -ge "$event" ] && ! grep -q '^status=info_response_sent$' "$WORK/responder.status"; then
            kill "$RESP_PID" 2>/dev/null
            mark call-replaced
            return 0
        fi
        usleep 300000
    done
}
# The phone has called but takes no answer (it may have given up while it had to
# wait): restart BDS once, as every start did before 1.6.0, so that it connects
# anew. boot.sh counts such starts and gives up on the early way after two.
# Only while the car is starting: later it could cut off a call or the music.
NUDGED=0
NUDGE_SECS=${WAA_NUDGE_SECS:-25} NUDGE_END=90
early_nudge() {
    local n
    [ "$EARLY_BDS" = 1 ] && [ "$NUDGED" = 0 ] && [ "$info_responses" = 0 ] && [ "$attempts" -gt 0 ] || return 0
    n=$(($(up_now) - NUDGE_FROM))
    [ "$n" -le "$NUDGE_END" ] || { NUDGED=late; return 0; }
    [ "$n" -ge "$NUDGE_SECS" ] && sm_running || return 0
    NUDGED=1
    mark early-nudge
    : > "$RESIDENT_DIR/early-bad"
    n=$(wc -l < "$WORK/pty.events")
    BDS_AT=$(up_now)
    restart_bds || fail restart-command "BDS restart command failed."
    if [ ! -e "$RESIDENT_DIR/no-bca-kick" ] && grep -q ',jciBCA,' "$SM_EVENTS" 2>/dev/null; then
        bca_kick "$BDS_AT" </dev/null >/dev/null 2>&1 &
        BCA_KICK=$!
    fi
    BDS_NEW=$(wait_bds_new "$BDS_NEW" "$TEST_SHA256") ||
        fail bds-not-ready "Temporary BDS service did not come back."
    bca_kick_done
    BCA_SETTLE=${WAA_BCA_SETTLE:-2}
    bca_wait "$BDS_AT"
    # Only a call from after the restart counts.
    event=$(wc -l < "$WORK/pty.events")
    [ "$event" -gt "$n" ] || event=$((n + 1))
    deadline=$(($(date +%s) + WATCH_SECS))
}
while [ "$RESIDENT" = 1 ] || [ "$(date +%s)" -lt "$deadline" ]; do
    [ "$(proc_pid "$AAPA")" = "$NEW_PID" ] || stable=no
    [ "$RESIDENT" = 0 ] || resident_idle || break
    PTY=$(sed -n "${event}p" "$WORK/pty.events")
    if [ -n "$PTY" ]; then
        event=$((event + 1))
        attempts=$((attempts + 1))
        [ "$RESIDENT" = 0 ] || deadline=$(($(date +%s) + WATCH_SECS))
        : > "$WORK/responder.status"
        timeout -s KILL -t "$RESP_SECS" "$USB/waa-handshake" "$WAA_ROOT$PTY" \
            "$WORK/responder.conf" > "$WORK/responder.status" 2>/dev/null &
        RESP_PID=$!
        [ "$EARLY" = 0 ] || newest_call
        wait "$RESP_PID" 2>/dev/null
        RESP_PID=
        n=$(grep -c '^status=start_sent$' "$WORK/responder.status"); start_sent=$((start_sent + n))
        n=$(grep -c '^status=info_request_received$' "$WORK/responder.status"); info_requests=$((info_requests + n))
        n=$(grep -c '^status=info_response_sent$' "$WORK/responder.status"); info_responses=$((info_responses + n))
        n=$(grep -c '^status=phone_status_received$' "$WORK/responder.status"); phone_status=$((phone_status + n))
        phone_frames_keep "$WORK/responder.status" "$attempts"
        : > "$WORK/responder.status"
        [ "$info_responses" -gt 0 ] && mark info-response-sent
    fi
    state=$(timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null || true)
    if printf '%s\n' "$state" | grep -q '^state=ENABLED'; then
        ap_enabled=$((ap_enabled + 1))
    else
        ap_down=$((ap_down + 1))
    fi
    if printf '%s\n' "$state" | grep -q '^num_sta\[0\]=[1-9]'; then
        joined=yes
        joined_secs=$((joined_secs + 1))
        ap_no_sta_secs=0
    elif [ "$info_responses" -gt 0 ]; then
        ap_no_sta_secs=$((ap_no_sta_secs + 1))
        if [ -z "$CH_FORCED" ] && [ "$USBWIFI" = 0 ] && [ "$ap_no_sta_secs" -ge 15 ] && [ "$ap_retry" -lt 2 ]; then
            [ -z "$HOSTAPD_PID" ] || { kill "$HOSTAPD_PID" 2>/dev/null; wait "$HOSTAPD_PID" 2>/dev/null; HOSTAPD_PID=; }
            ap_retry=$((ap_retry + 1))
            if [ "$ap_retry" = 1 ]; then CH=1; else CH=11; fi
            sed "s/^channel=[0-9][0-9]*/channel=$CH/" "$WORK/hostapd.conf" > "$WORK/hostapd.next" &&
                mv "$WORK/hostapd.next" "$WORK/hostapd.conf"
            hostapd -d -t "$WORK/hostapd.conf" >> "$WORK/hostapd.log" 2>&1 &
            HOSTAPD_PID=$!
            sed "s/^channel=[0-9][0-9]*/channel=$CH/" "$WCONF" > "$WORK/wireless.next" &&
                mv "$WORK/wireless.next" "$WCONF"
            ap_no_sta_secs=0
            mark "ap-channel-$CH"
        fi
    fi
    # Lease timeline, sampled every iteration: only the count is kept
    # (same privacy rule as the final dhcp_leases). lease_first is seconds
    # after the watch started, so it stays a small number in the report.
    lease_now=$(dumpleases -f "$WORK/udhcpd.leases" 2>/dev/null | grep -c ':')
    case "$lease_now" in ''|*[!0-9]*) lease_now=0 ;; esac
    if [ "$lease_now" -gt "$lease_max" ]; then lease_max=$lease_now; fi
    if [ "$lease_first" = none ] && [ "$lease_now" -gt 0 ]; then
        lease_first=$(($(date +%s) - watch_start))
    fi
    dhcp_watchdog
    early_nudge
    sta_kick_check
    hapd_mon_ensure
    update_info=$(status_value update_info '-\{0,1\}[0-9][0-9]*\|no-ap' | tail -n 1)
    [ -n "$update_info" ] || update_info=none
    grep -q '^tcp_conn$' "$STATUS" 2>/dev/null && tcp=yes
    # 1.0.56: the phone is on the car's Wi-Fi; Bluetooth's part is done.
    [ "$tcp" = yes ] && coex_late_off
    start_last=$(status_value start_session '-\{0,1\}[0-9][0-9]*' | tail -n 1)
    [ -n "$start_last" ] || start_last=none
    grep -q '^session=769$' "$STATUS" 2>/dev/null && sess_connecting=yes
    grep -q '^session=770$' "$STATUS" 2>/dev/null && sess_connected=yes
    if [ "$info_responses" -gt 0 ] && [ "$update_info" = 0 ] && [ "$tcp" = yes ] &&
       [ "$start_last" = 0 ]; then
        mark wireless-complete
        started=yes
        break
    fi
    sleep 1
done

# Late callbacks can arrive while the final responder attempt or the last
# hostapd read is unwinding.  Give an active/starting wireless session one
# bounded diagnostic window, then classify the ending explicitly.  This is
# deliberately not an unbounded retry loop.
refresh_session_status
if [ "$started" != yes ] && [ "$done_ack" != dongle-out ] && [ "$joined" = yes ] && [ "$info_responses" -gt 0 ]; then
    if [ "$tcp" = yes ] || grep -Eq '^session=(769|771)$' "$STATUS" 2>/dev/null; then
        post_watch_trigger=shim
    elif aa_socket_seen; then
        post_watch_trigger=socket
    fi
    if [ "$post_watch_trigger" != none ]; then
        post_watch_reason=active
        post_deadline=$(($(date +%s) + POST_WATCH_SECS))
        mark post-watch-start
        while [ "$(date +%s)" -lt "$post_deadline" ]; do
            refresh_session_status
            post_watch_secs=$((post_watch_secs + 1))
            if [ "$started" != yes ] && [ "$tcp" = yes ] && [ "$start_last" = 0 ]; then
                started=yes
                mark wireless-complete
            fi
            if [ "$sess_connected" = yes ]; then
                post_watch_reason=connected
                break
            fi
            sleep 1
        done
        refresh_session_status
        # The status file can grow between refresh's separate reads: a
        # CONNECTED line may be visible after its start_session read missed
        # the preceding success. Reconcile once more before leaving the
        # late-connection window so that connection gets its viewing hold.
        if [ "$started" != yes ] && [ "$tcp" = yes ] && [ "$start_last" = 0 ]; then
            started=yes
            mark wireless-complete
        fi
        [ "$sess_connected" = yes ] || [ "$tcp" = yes ] || post_watch_reason=ended
        mark post-watch-end
    fi
fi

# 1.0.45: the phone's later WPP retries get an answer from here on.
resp_loop_start "$event"

# The session just started: wait up to CONNECT_SECS for the connected state
# so a good run reports session_connected=yes and there is a window to look
# at the screen. Connected sessions get a popup-free timed hold before
# restore; failed connections retain the explicit DONE/RESTORE prompt.
if [ "$started" = yes ]; then
    conn_deadline=$(($(date +%s) + CONNECT_SECS))
    while [ "$(date +%s)" -lt "$conn_deadline" ]; do
        [ "$(proc_pid "$AAPA")" = "$NEW_PID" ] || stable=no
        [ "$stable" = no ] && break
        grep -q '^session=769$' "$STATUS" 2>/dev/null && sess_connecting=yes
        if grep -q '^session=770$' "$STATUS" 2>/dev/null; then
            sess_connected=yes
            break
        fi
        # Keep sampling through the connecting wait (RUN16 went quiet here
        # for 99 s): the counters stay totals, so the report shows whether
        # the phone held the AP while 0x301 waited for 0x302.
        state=$(timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null || true)
        if printf '%s\n' "$state" | grep -q '^state=ENABLED'; then
            ap_enabled=$((ap_enabled + 1))
        else
            ap_down=$((ap_down + 1))
        fi
        if printf '%s\n' "$state" | grep -q '^num_sta\[0\]=[1-9]'; then
            joined=yes
            joined_secs=$((joined_secs + 1))
        fi
        lease_now=$(dumpleases -f "$WORK/udhcpd.leases" 2>/dev/null | grep -c ':')
        case "$lease_now" in ''|*[!0-9]*) lease_now=0 ;; esac
        if [ "$lease_now" -gt "$lease_max" ]; then lease_max=$lease_now; fi
        if [ "$lease_first" = none ] && [ "$lease_now" -gt 0 ]; then
            lease_first=$(($(date +%s) - watch_start))
        fi
        dhcp_watchdog
        hapd_mon_ensure
        sleep 1
    done
    if [ "$stable" = yes ] && [ "$sess_connected" = yes ]; then
        mark session-connected
        # Drop any "waiting" popup so the AA overlay can paint. The shim
        # asks for the surface itself once jciAAPA has stored connected;
        # that lands a second or two after session=770.
        close_popup
        proj_deadline=$(($(date +%s) + 5))
        while [ "$(date +%s)" -lt "$proj_deadline" ]; do
            video_proj=$(status_value video_proj 'on\|no-map\|no-proc\|no-cm\|no-vm\|wait' | tail -n 1)
            [ -n "$video_proj" ] && break
            sleep 1
        done
        video_proj=${video_proj:-none}
        mark video-proj
    fi
    # Stall record first (RUN44 died in the dialog, before any of this
    # existed on the stick). Then the clear window, then the dialog.
    flush_diag
    if [ "$stable" = yes ]; then
        if [ "$sess_connected" = yes ] && [ "$VIEW_SECS" -gt 0 ]; then
            mark settle-start
            sleep "$VIEW_SECS"
            mark settle-end
        fi
        if [ "$SSH" = 1 ]; then
            # Opt-in live inspection: hold everything up with an sshd on
            # the AP so the stall can be inspected over SSH, then restore.
            if start_ssh; then
                ssh_state=hold
                mark ssh-ready
                if [ "$sess_connected" = yes ]; then
                    quiet_hold
                else
                    hold_text="$STALL_TEXT\nSSH is up if you want it."
                    if ask_hold DONE RESTORE "$hold_text"; then
                        done_ack=done
                    else
                        done_ack=restore
                    fi
                fi
            else
                ssh_state=failed
                ask_done_hold
            fi
        else
            ask_done_hold
        fi
    fi
fi
# Freeze asynchronous diagnostics before deriving the final report.  The
# cleanup trap may still run later, but the report and exported sample files
# now describe one identical observation interval.
audio_diag_stop
resp_loop_stop
refresh_session_status
kv done_ack "$done_ack"
kv post_watch_secs "$post_watch_secs"
kv post_watch_reason "$post_watch_reason"
kv post_watch_trigger "$post_watch_trigger"
# One last sample after the viewing hold: the association endpoint, one more lease count
# folded into the timeline max, and the shim's negotiation tripwires.
state=$(timeout -s KILL -t 5 hostapd_cli -p "$WORK/hostapd.ctrl" status 2>/dev/null || true)
if printf '%s\n' "$state" | grep -q '^num_sta\[0\]=[1-9]'; then
    final_associated=yes
    joined=yes
else
    final_associated=no
fi
lease_now=$(dumpleases -f "$WORK/udhcpd.leases" 2>/dev/null | grep -c ':')
case "$lease_now" in ''|*[!0-9]*) lease_now=0 ;; esac
if [ "$lease_now" -gt "$lease_max" ]; then lease_max=$lease_now; fi
if [ "$lease_first" = none ] && [ "$lease_now" -gt 0 ]; then
    lease_first=$(($(date +%s) - watch_start))
fi
if grep -q '^stream_req$' "$STATUS" 2>/dev/null; then stream_req=yes; else stream_req=no; fi
if grep -q '^projection$' "$STATUS" 2>/dev/null; then projection=yes; else projection=no; fi
if grep -q '^audio_state$' "$STATUS" 2>/dev/null; then audio_state=yes; else audio_state=no; fi
# Session-state trail: the shim logs each known state once (0 INVALID,
# 768/0x300 DISCONNECTED, 769/0x301 CONNECTING, 770/0x302 CONNECTED,
# 771/0x303 TCP_CONN_RECEIVED), so a post-hold snapshot shows how far the
# phone got and whether it later dropped back to idle. Unknown states
# collapse to saw_other; values never reach the report.
for st in 0 768 769 770 771; do
    if grep -q "^session=$st\$" "$STATUS" 2>/dev/null; then kv "saw_$st" yes; else kv "saw_$st" no; fi
done
if grep -E '^session=[0-9]+$' "$STATUS" 2>/dev/null | grep -v -E '^session=(0|768|769|770|771)$' | grep -q .; then
    kv saw_other yes
else
    kv saw_other no
fi
# Transition trail in arrival order (trans= lines come only from the shim,
# capped there): shows whether a DISCONNECTED preceded the first
# CONNECTING or followed the CONNECTED. Strict format only; values are
# small known states, so no 4-digit run can pass the guard below anyway.
kv state_trail "$(session_trail)"
# Who ended each session: from-state:reason pairs and their names.
kv drops "$(drop_trail)"
kv drop_reason "$(drop_reason)"
# Video-sink state (the in-process probe, findings/aa-video-sink.md):
# vsink final recv:timer:dialog:connected, whether the No-Video-Sink dialog
# ever showed (sink never confirmed) or the sink was ever marked ready, and
# the final :5288 receive backlog in KiB (phone video unread).
kv vsink "$(vsink_last)"
kv vsink_setup "$(status_value vsink_setup 'called\|stock\|skipped' | tail -n 1)"
kv vprojection_replay "$(status_value vprojection_replay 'called\|skipped' | tail -n 1)"
kv picture "$(status_value picture 'ok\|missing\|again\|failed\|hidden' | tail -n 12 | tr '\n' ',' | sed 's/,$//')"
kv front_again "$(status_value front_again 'called\|reverse' | tail -n 1)"
kv vsink_samples "$(vsink_samples)"
kv vsink_trail "$(vsink_trail)"
kv conn_trail "$(conn_trail)"
kv vsink_dialog3 "$(vsink_dialog3)"
kv vsink_recv1 "$(vsink_recv1)"
kv recvq_kb "$(recvq_kb)"
# Stream-focus grants to the phone (type:state:rc in order), whether video
# PROJECTION was ever granted, the shim's projection-focus answer (vfocus),
# jciAAPA's video state trail, what the phone asked for and reported, and
# any error callbacks.
kv sfs_video "$(sfs_seen video)"
kv sfs_audio "$(sfs_seen audio)"
kv sfs_video_calls "$(sfs_count video)"
kv sfs_audio_calls "$(sfs_count audio)"
kv sfs_video_proj "$(sfs_video_proj)"
kv sfs_trail "$(sfs_trail)"
kv vfocus "$(vfocus_state)"
kv vstate_trail "$(vstate_trail)"
kv sreq_trail "$(sreq_trail)"
kv proj_trail "$(proj_trail)"
kv astate_trail "$(astate_trail)"
kv err_trail "$(err_trail)"
# aap_service log deltas since the baseline above (counts only). A negative
# (rotated/truncated log) is reported as 0.
logdelta() {
    local e d
    if [ -n "${2:-}" ]; then
        e=$(grep -F "$1" "$LOG" 2>/dev/null | grep -c -F "$2" 2>/dev/null)
    else
        e=$(grep -c -F "$1" "$LOG" 2>/dev/null)
    fi
    case "$e" in ''|*[!0-9]*) e=0 ;; esac
    d=$((e - $3))
    [ "$d" -ge 0 ] 2>/dev/null || d=0
    printf '%s' "$d"
}
if [ -f "$LOG" ]; then log_present=yes; else log_present=no; fi
log_wifi_start=$(logdelta 'Starting session with WiFi' '' "$b_wifi_start")
log_tcp_cb=$(logdelta 'Got TCP connection callback from Wifi transport' '' "$b_tcp_cb")
log_tcp_fwd=$(logdelta 'Forwarded TCP connection callback to event work queue' '' "$b_tcp_fwd")
log_r301=$(logdelta 'new status=' '301' "$b_r301")
log_r302=$(logdelta 'new status=' '302' "$b_r302")
log_wrong=$(logdelta 'Session in wrong state' '' "$b_wrong")
log_invstart=$(logdelta 'Invalid start session req' '' "$b_invstart")
log_transerr=$(logdelta 'Got Transport communication error' '' "$b_transerr")
log_senderr=$(logdelta 'Sending error callback to application' '' "$b_senderr")
log_videoink=$(logdelta 'Failed to setup videoink' '' "$b_videoink")
log_wifirestart=$(logdelta 'Restarting session with WiFi device' '' "$b_wifirestart")
log_tcpserver=$(logdelta 'Starting TCP Server' '' "$b_tcpserver")

kv pty_attempts "$attempts"
kv start_requests_sent "$start_sent"
kv info_requests_received "$info_requests"
kv info_responses_sent "$info_responses"
kv phone_status_frames "$phone_status"
# 1.0.57: handshake-frames.txt keeps every kept frame; the report a trail of
# the first 12 as id:fK=V:... (numbers only; 4+ digits, e.g. a port, as big).
if [ -s "$WORK/phone-frames" ]; then
    head -n 200 "$WORK/phone-frames" > "$OUT/handshake-frames.txt"
    kv phone_frame_trail "$(head -n 12 "$WORK/phone-frames" | awk '{ t = substr($3, 4); for (i = 5; i <= NF; i++) { v = $i; if (v ~ /=-?[0-9][0-9][0-9][0-9]/) sub(/=.*/, "=big", v); t = t ":" v }; sep = ","; if (s == "") sep = ""; s = s sep t } END { print s }')"
else
    kv phone_frame_trail none
fi
# 1.0.56: asked for, but the phone's AA connection never reached the car.
[ "$COEX_LATE" != none ] || ! flag WAA-COEX-LATE-OFF || kv bt_coex_late not-reached
# 1.0.45: every validated service-15 pty the BDS monitor saw, and what the
# responder loop did with those after the watch loop.
n=$(grep -c . "$WORK/pty.events" 2>/dev/null)
kv pty_events "$(cap999 "${n:-0}")"
n=$(grep -c '^attempt$' "$WORK/resp-late" 2>/dev/null)
kv late_pty_attempts "$(cap999 "${n:-0}")"
n=$(grep -c '^status=start_sent$' "$WORK/resp-late" 2>/dev/null)
kv late_start_sent "$(cap999 "${n:-0}")"
n=$(grep -c '^status=info_response_sent$' "$WORK/resp-late" 2>/dev/null)
kv late_info_responses "$(cap999 "${n:-0}")"
kv phone_joined "$joined"
kv ap_enabled_samples "$ap_enabled"
kv ap_down_samples "$ap_down"
kv ap_channel "$CH"
kv ap_channel_retries "$ap_retry"
kv joined_secs "$joined_secs"
kv lease_max "$lease_max"
kv lease_first "$lease_first"
kv dhcp_restarts "$DHCP_RESTARTS"
kv dhcp_packets "$(dhcp_packets)"
# 1.0.57: stale-station kicks (sta_kick_check). off = WAA-NO-STA-KICK.
if flag WAA-NO-STA-KICK; then kv sta_kick off; else kv sta_kick on; fi
kv sta_kicks "$STA_KICKS"
kv sta_kick_trail "${STA_KICK_TRAIL:-none}"
kv final_associated "$final_associated"
# Wi-Fi link diagnostics summary (details in wifi-samples.txt and
# hostapd-events.txt). Counts of samples or events; capped.
wifi_count() { cap999 "$(grep -Ec "$1" "$OUT/wifi-samples.txt" 2>/dev/null)"; }
hapd_count() { cap999 "$(grep -c " $1\$" "$OUT/hostapd-events.txt" 2>/dev/null)"; }
hapd_events_export
hapd_debug_export
kv wifi_samples "$(wifi_count '^[0-9]')"
kv wifi_iw_timeouts "$(wifi_count ' iw=timeout ')"
kv wifi_iw_empty_hapd_sta "$(wifi_count ' iw=empty .* sta_n=[1-9]')"
kv wifi_unauthorized "$(wifi_count ' sta=auth\+assoc ')"
kv wifi_if_not_ap "$(wifi_count ' if=(managed|other|unknown) ')"
kv wifi_kmsg_last "$(sed -n 's/.* kmsg=\([a-z]*:[0-9a-z]*\(,[a-z]*:[0-9a-z]*\)*\)$/\1/p' "$OUT/wifi-samples.txt" 2>/dev/null | tail -n 1)"
kv hapd_mon_starts "$HAPD_MON_STARTS"
kv hapd_connected "$(hapd_count AP-STA-CONNECTED)"
kv hapd_disconnected "$(hapd_count AP-STA-DISCONNECTED)"
kv hapd_psk_mismatch "$(hapd_count AP-STA-POSSIBLE-PSK-MISMATCH)"
kv hapd_disabled "$(hapd_count AP-DISABLED)"
# Transmit-path summary (details in link-samples.txt): sample counts, and
# max/min/sum of one numeric field over the samples so far; capped.
link_count() { cap999 "$(grep -Ec "$1" "$OUT/link-samples.txt" 2>/dev/null)"; }
link_stat() {
    awk -v k="$1" -v m="$2" '
        { for (i = 2; i <= NF; i++) {
              j = index($i, "=")
              if (substr($i, 1, j - 1) != k) continue
              v = substr($i, j + 1)
              if (v !~ /^-?[0-9]+$/) continue
              v = v + 0
              if (m == "sum") r += v
              else if (!n || (m == "max" && v > r) || (m == "min" && v < r)) r = v
              n++
          } }
        END { if (!n) print "none"; else if (r > 999) print 999; else print r }' \
        "$OUT/link-samples.txt" 2>/dev/null
}
link_samples_export
kv link_dbg "$DBG_STATE"
kv link_samples "$(link_count '^[0-9]')"
kv link_busy "$(link_count ' q=busy ')"
kv link_drv_ok "$(link_count ' drv=ok ')"
kv link_bt_ok "$(link_count ' bt=ok ')"
kv link_txq_b_max "$(link_stat txq_b max)"
kv link_rto_max "$(link_stat rto max)"
kv link_seg_retx_sum "$(link_stat seg_retx sum)"
kv link_dev_txdrop_sum "$(link_stat dev_txdrop sum)"
kv link_q_backlog_max "$(link_stat q_backlog max)"
kv link_q_drop_sum "$(link_stat q_drop sum)"
kv link_drv_txq_max "$(link_stat drv_txq max)"
kv link_drv_frames_max "$(link_stat drv_frames max)"
kv link_drv_blocks_min "$(link_stat drv_blocks min)"
kv link_drv_ch "$(link_stat drv_ch max)"
kv link_drv_sg_max "$(link_stat drv_sg max)"
# 1.0.39: is the AP firmware holding frames for a dozing phone whenever
# all 16 TX descriptors are in flight (RUN96)? at16 counts samples with
# drv_frames=16; at16_fw_ps those that also have a dozing link.
kv link_at16 "$(link_count ' drv_frames=16 ')"
kv link_at16_fw_ps "$(link_count ' drv_frames=16 .* drv_fw_ps=[1-9]')"
kv link_fw_ps_samples "$(link_count ' drv_fw_ps=[1-9]')"
# 1.0.42: per access category (BE/BK/VI/VO), the largest firmware-held and
# driver-queued counts, and how many 16-frame samples had each category
# holding firmware packets.
link_ac() {
    awk -v k="$1" -v m="$2" '
        { at16 = ($0 ~ / drv_frames=16 /)
          for (i = 2; i <= NF; i++) {
              j = index($i, "=")
              if (substr($i, 1, j - 1) != k) continue
              if (split(substr($i, j + 1), v, "/") != 4) continue
              n++
              for (a = 1; a <= 4; a++) {
                  if (v[a] !~ /^-?[0-9]+$/) continue
                  if (m == "max") { if (!(a in r) || v[a] + 0 > r[a]) r[a] = v[a] + 0 }
                  else if (at16 && v[a] + 0 > 0) r[a]++
              }
          } }
        END {
            if (!n) { print "none"; exit }
            # Never "s (": BusyBox awk parses a name before "(" as a call.
            for (a = 1; a <= 4; a++) { x = r[a] + 0; if (x > 999) x = 999; if (a > 1) s = s "/"; s = s x }
            print s
        }' "$OUT/link-samples.txt" 2>/dev/null
}
kv link_pkts_ac_max "$(link_ac drv_pkts_ac max)"
kv link_queued_ac_max "$(link_ac drv_queued_ac max)"
kv link_at16_pkts_ac "$(link_ac drv_pkts_ac at16)"
for k in drv_power drv_ba_support drv_ba_allowed drv_fw_ps drv_ps drv_pkts drv_sched sta_ps sta_ps_drv sta_buf sta_ht sta_ba_rx sta_ba_tx; do
    kv "link_${k}_max" "$(link_stat "$k" max)"
done
for k in drv_retry drv_failed sta_retry sta_failed sta_filtered; do
    kv "link_${k}_sum" "$(link_stat "$k" sum)"
done
kv link_bt_rx_kb_max "$(link_stat bt_rx_kb max)"
kv link_bt_tx_kb_max "$(link_stat bt_tx_kb max)"
kv link_bt_oe_sum "$(link_stat bt_oe sum)"
kv stream_req "$stream_req"
kv projection "$projection"
kv audio_state "$audio_state"
kv ssh "$ssh_state"
kv ssh_fail "$ssh_fail"
kv ssh_exit "$ssh_exit"
kv ssh_err_bytes "$(cap999 "$ssh_err_bytes")"
kv log_present "$log_present"
kv log_wifi_start "$log_wifi_start"
kv log_tcp_cb "$log_tcp_cb"
kv log_tcp_fwd "$log_tcp_fwd"
kv log_reached_301 "$log_r301"
kv log_reached_302 "$log_r302"
kv log_wrong_state "$log_wrong"
kv log_invalid_start "$log_invstart"
kv log_transport_err "$log_transerr"
kv log_send_err "$log_senderr"
kv log_videoink "$log_videoink"
kv log_wifi_restart "$log_wifirestart"
kv log_tcp_server "$log_tcpserver"
if dhcp_pid >/dev/null 2>&1; then kv udhcpd_alive yes
else kv udhcpd_alive no
fi
# Count leases only. The raw dumpleases output carries the phone's MAC and
# hostname, so only the count is kept (same privacy rule as step 3).
dhcp_leases=$(dumpleases -f "$WORK/udhcpd.leases" 2>/dev/null | grep -c ':')
case "$dhcp_leases" in ''|*[!0-9]*) dhcp_leases=0 ;; esac
kv dhcp_leases "$dhcp_leases"
if [ "$(proc_pid aap_service)" = "$SVC_PID" ]; then kv aap_service_unchanged yes
else kv aap_service_unchanged no
fi
[ "$stable" = no ] || on_bus com.jci.aapa || stable=no
kv shim_stable "$stable"
mark hold-done

shim_version=$(status_value shim '[0-9][0-9.]*' | head -n 1)
shim_load=$(status_value load 'ok\|dlopen-failed\|missing-[0-9]*' | head -n 1)
creates=$(status_value create_session '-\{0,1\}[0-9][0-9]*')
create_calls=$(printf '%s' "$creates" | grep -c .)
create_last=$(printf '%s\n' "$creates" | tail -n 1)
wireless=$(status_value wireless 'enabled\|disabled\|observe\|thread-fail' | head -n 1)
kv shim_version "${shim_version:-none}"
kv shim_load "${shim_load:-none}"
kv create_session_calls "$create_calls"
kv create_session_last "${create_last:-none}"
kv wireless "${wireless:-none}"
attr_path=$(status_value attr_path 'override\|stock' | tail -n 1)
kv attr_path "${attr_path:-none}"
kv update_info "$update_info"
kv tcp_conn "$tcp"
kv start_session "$start_last"
kv session_connecting "$sess_connecting"
kv session_connected "$sess_connected"
kv hmi_mode "$hmi_mode"
kv hmi_dbus "$hmi_dbus"
kv video_proj "$video_proj"
# Whether jciAAPA ever set the TLS cert verification time, and whether that
# came before the shim's first start_session; plus whether the system clock
# was still unset (before the year 2000) at that start. Fixed tokens only,
# never the time value.
certs=$(status_value cert_time 'before-start\|after-start')
cert_first=$(printf '%s\n' "$certs" | head -n 1)
clock=$(status_value clock 'unset\|set' | head -n 1)
cert_self=$(status_value cert_time 'self' | head -n 1)
kv cert_time_calls "$(printf '%s' "$certs" | grep -c .)"
kv cert_time_first "${cert_first:-none}"
kv clock_at_start "${clock:-none}"
if [ -n "$cert_self" ]; then kv cert_time_self yes; else kv cert_time_self no; fi

if [ "$shim_loaded" != yes ]; then
    RESULT=shim-not-loaded
    MESSAGE="jciAAPA restarted but did not load the shim."
elif [ "$real_loaded" != yes ] || [ "$shim_load" != ok ]; then
    RESULT=stock-not-loaded
    MESSAGE="The shim loaded but could not load the stock library."
elif [ "$stable" != yes ]; then
    RESULT=unstable
    MESSAGE="jciAAPA did not stay up on the shim."
elif [ "$create_calls" = 0 ]; then
    RESULT=no-create
    MESSAGE="jciAAPA ran on the shim but never created a session."
elif [ "$create_last" != 0 ]; then
    RESULT=create-failed
    MESSAGE="jciAAPA ran on the shim, but session creation failed."
elif [ "$info_responses" = 0 ]; then
    RESULT=no-handshake
    MESSAGE="No complete Bluetooth handshake was observed."
elif [ "$update_info" != 0 ]; then
    RESULT=no-update
    MESSAGE="The handshake completed but the Wi-Fi info update failed."
elif [ "$tcp" != yes ]; then
    RESULT=no-tcp
    MESSAGE="The phone did not reach the car over Wi-Fi."
elif [ "$start_last" != 0 ]; then
    RESULT=start-failed
    MESSAGE="The phone connected, but the Wi-Fi session did not start."
else
    RESULT=complete
    MESSAGE="Wireless test complete: the phone connected over Wi-Fi\nand the car started the Android Auto session."
fi
# Last, after every other key: the one firmware command that could still
# run here comes after everything else is on the USB.
fw_stats_finish
popup "Restoring the car to stock.\nPlease wait and leave the car on..."
exit 0
