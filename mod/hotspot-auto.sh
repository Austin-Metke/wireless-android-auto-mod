# Sourced by stick.sh. One phone-hotspot sanity run; private connection data
# stays in WORK and root's existing cleanup owns WLAN/DHCP/trace restoration.
AUTO_PING_PIDS=
AUTO_HAS_DIAG=0
AUTO_TX_JOIN=unavailable
AUTO_TX_DATA=unavailable
AUTO_DATA_COMPLETED=0
AUTO_DATA_SUCCESS=0
AUTO_DATA_PAIRED=0
AUTO_DATA_LOW=0
AUTO_DATA_MAX=999
AUTO_PING_RECEIVED=0
AUTO_PING_SENT=0
AUTO_PING_MAX=999
AUTO_PING_AVG=999
AUTO_JOIN_CHANNEL=none
AUTO_END_CHANNEL=none
# 1.0.53 bench: after a join that only times out, the join is repeated with
# coexistence off, then on the multi-role firmware image, then both.
AUTO_TX_TIMEOUT_SEEN=0
AUTO_JOINED=0
AUTO_BENCH=none
AUTO_BENCH_FIX=none
AUTO_BENCH_N=0
AUTO_BENCH_SECS=25
AUTO_FW_BOUND=0
AUTO_FW_RELOADED=0
AUTO_FW_STEP=ok
AUTO_KO_DIR=/lib/modules/3.0.35/kernel/drivers/net/wireless/wl12xx
AUTO_FW_DIR=/lib/firmware/ti-connectivity
AUTO_TARGET_MAC=
AUTO_TARGET_FREQ=
AUTO_ST=timeout
AUTO_TRAIL=
# 1.0.54 levers: after a join that works, the same sustained ping is traced
# under each radio setting and scored by seconds spent stalled.
AUTO_LEVERS=none
AUTO_LEVER_SECS=45
AUTO_LEVER_TEXT=
AUTO_GATEWAY=
# 1.0.55: RUN138's driver reload failed at insmod wl12xx.ko and left the
# car without a Wi-Fi driver until a power cycle, so the reload (join
# bench stages B/C, firmware levers) only runs when asked for.
AUTO_FW_RELOAD=${WAA_AUTO_FW_RELOAD:-0}
# 1.0.55 load: the car's iperf2 client against an iperf2 server on the
# phone, coexistence off and then on, scored per one-second interval.
AUTO_LOAD=none
AUTO_LOAD_TEXT=
AUTO_LOAD_LIMIT=50

auto_status_channel() {
    awk -F= '$1=="freq" && $2 ~ /^[0-9]+$/ {
        f=$2+0
        if (f>=2412 && f<=2472 && (f-2407)%5==0) { print (f-2407)/5; found=1; exit }
        if (f==2484) { print 14; found=1; exit }
    } END { if (!found) print "none" }' "$1" 2>/dev/null
}

client_auto_stop() {
    local p
    for p in $AUTO_PING_PIDS; do kill "$p" 2>/dev/null; done
    for p in $AUTO_PING_PIDS; do wait "$p" 2>/dev/null; done
    AUTO_PING_PIDS=
}
auto_now() {
    local up rest
    read -r up rest < "$WAA_ROOT/proc/uptime" 2>/dev/null || return 1
    up=${up%%.*}
    case "$up" in ''|*[!0-9]*) return 1 ;; esac
    printf '%s' "$up"
}
auto_cli() {
    timeout -s KILL -t 3 wpa_cli -p "$WORK/wpa.ctrl" -i "$IF" "$@"
}
auto_cli_ok() {
    auto_cli "$@" > "$WORK/auto-cli.reply" 2>/dev/null &&
        grep -q '^OK$' "$WORK/auto-cli.reply"
}
auto_trace_begin() {
    local phase=$1 secs=${2:-20} n=0
    tx_trace_stop
    mark "auto-trace-$phase"
    export WAA_ROOT
    sh "$USB/tx-trace.sh" "$USB/tx-trace.awk" "$secs" > "$OUT/tx-trace-$phase.txt" 2>/dev/null &
    TX_TRACE_PID=$!
    # Give the observer a bounded opportunity to enable DEBUG_TX before traffic.
    while [ "$n" -lt 3 ]; do
        grep -Eq '^trace st=(running|unavailable)' "$OUT/tx-trace-$phase.txt" 2>/dev/null && break
        kill -0 "$TX_TRACE_PID" 2>/dev/null || break
        sleep 1
        n=$((n + 1))
    done
}
auto_trace_end() {
    local phase=$1 fields st completed timed success paired low maximum ledger
    tx_trace_stop
    fields=$(awk '
        /^trace st=running / { running=1 }
        /^trace restore=yes$/ { restore=1 }
        /^tx / && / event=(overflow|illegal) / { ledger=1 }
        /^summary / {
            for (i=2;i<=NF;i++) {
                split($i,a,"=")
                if (a[1] ~ /^(reused|negative|overflow|illegal)$/ && a[2] ~ /^[0-9]+$/ && a[2]+0>0) ledger=1
            }
        }
        /^tx / && / event=done / {
            status=""; dwell=""
            for (i=3;i<=NF;i++) {
                split($i,a,"=")
                if (a[1]=="status") status=a[2]
                if (a[1]=="dwell_ms") dwell=a[2]
            }
            if (status !~ /^[0-9]+$/) next
            completed++
            if (status+0==4) timed++
            if (status+0==0) success++
            else bad++
            if (dwell ~ /^[0-9]+$/) {
                paired++
                if (dwell+0>maximum) maximum=dwell+0
                if (status+0==0 && dwell+0<=100) low++
            }
        }
        END {
            st="clean"
            if (timed) st="timeouts"
            else if (bad) st="errors"
            else if (!running || !restore) st="unavailable"
            else if (ledger || !completed || !paired) st="no-coverage"
            print st,completed+0,timed+0,success+0,paired+0,low+0,maximum+0,(ledger?"bad":"ok")
        }' "$OUT/tx-trace-$phase.txt" 2>/dev/null)
    set -- $fields
    st=${1:-unavailable}; completed=${2:-0}; timed=${3:-0}; success=${4:-0}; paired=${5:-0}; low=${6:-0}; maximum=${7:-999}; ledger=${8:-bad}
    kv "auto_tx_$phase" "$st"
    kv "auto_tx_${phase}_completed" "$(cap999 "$completed")"
    kv "auto_tx_${phase}_timeouts" "$(cap999 "$timed")"
    kv "auto_tx_${phase}_success" "$(cap999 "$success")"
    kv "auto_tx_${phase}_paired" "$(cap999 "$paired")"
    kv "auto_tx_${phase}_low" "$(cap999 "$low")"
    kv "auto_tx_${phase}_max_ms" "$(cap999 "$maximum")"
    kv "auto_tx_${phase}_ledger" "$ledger"
    [ "$st" != timeouts ] || AUTO_TX_TIMEOUT_SEEN=1
    if [ "$phase" != data ]; then AUTO_TX_JOIN=$st
    else AUTO_TX_DATA=$st; AUTO_DATA_COMPLETED=$completed; AUTO_DATA_SUCCESS=$success; AUTO_DATA_PAIRED=$paired; AUTO_DATA_LOW=$low; AUTO_DATA_MAX=$maximum
    fi
}
auto_finish() {
    local result=$1 reason=$2 text=$3 basis=${4:-none} change=unknown
    client_auto_stop
    tx_trace_stop
    if [ "$AUTO_HAS_DIAG" = 1 ]; then join_stop; fw_stats_finish; fi
    # AUTO_TX_JOIN is the latest join attempt's verdict; a run that never
    # joined is a stall when any attempt recorded timeouts.
    if [ "$AUTO_TX_JOIN" = timeouts ] || [ "$AUTO_TX_DATA" = timeouts ] ||
        { [ "$AUTO_JOINED" = 0 ] && [ "$AUTO_TX_TIMEOUT_SEEN" = 1 ]; }; then
        result=client-tx-stall
        reason=tx-timeout
        basis=tx-trace
        text="The hotspot test recorded Wi-Fi transmit timeouts.\nThe run is saved. Restore will follow."
    fi
    kv auto_bench "$AUTO_BENCH"
    kv auto_bench_attempts "$AUTO_BENCH_N"
    kv auto_bench_fix "$AUTO_BENCH_FIX"
    case "$AUTO_BENCH_FIX" in
        none) [ "$AUTO_BENCH" = none ] || text="$text\nNo retry condition got the car connected." ;;
        coex) text="$text\nJoined with coexistence off." ;;
        mr) text="$text\nJoined on the multi-role firmware." ;;
        mrcoex) text="$text\nJoined on multi-role firmware, coexistence off." ;;
    esac
    kv auto_levers "$AUTO_LEVERS"
    [ -z "$AUTO_LEVER_TEXT" ] || text="$text\nStalled seconds:$AUTO_LEVER_TEXT"
    kv auto_load "$AUTO_LOAD"
    case "$AUTO_LOAD" in
        ran) text="$text\nCar sending to the phone:$AUTO_LOAD_TEXT" ;;
        skipped) text="$text\nSpeed test skipped." ;;
    esac
    kv auto_result "$result"
    kv auto_reason "$reason"
    kv auto_basis "$basis"
    kv auto_join_channel "$AUTO_JOIN_CHANNEL"
    kv auto_end_channel "$AUTO_END_CHANNEL"
    if [ "$AUTO_JOIN_CHANNEL" != none ] && [ "$AUTO_END_CHANNEL" != none ]; then
        if [ "$AUTO_JOIN_CHANNEL" = "$AUTO_END_CHANNEL" ]; then change=same; else change=changed; fi
    fi
    kv auto_channel_change "$change"
    RESULT=$result
    MESSAGE=$text
    mark auto-finished
    exit 0
}
auto_scan_report() {
    local k v
    AUTO_SCAN_RESULT=error
    AUTO_SCAN_REASON=command
    while IFS='=' read -r k v; do
        case "$k" in
            auto_scan) AUTO_SCAN_RESULT=$v ;;
            auto_scan_reason) AUTO_SCAN_REASON=$v ;;
        esac
        case "$k" in auto_scan|auto_scan_reason|auto_scan_n|auto_scan_compatible|auto_channel|auto_signal) kv "$k" "$v" ;; esac
    done < "$WORK/auto-scan.report"
}
auto_join_diagnostics() {
    local values
    values=$(awk '
        /CTRL-EVENT-ASSOC-REJECT/ {
            rejected++
            for (i=1;i<=NF;i++) if ($i ~ /^status_code=[0-9]+$/) { split($i,a,"="); code=a[2]+0 }
        }
        /CTRL-EVENT-SSID-TEMP-DISABLED/ { auth=1 }
        END { print (rejected>999?999:rejected+0), (code>999?999:(code==""?"none":code)), (auth?"failed":"none") }
        ' "$WORK/auto-wpa.log" 2>/dev/null)
    set -- $values
    AUTO_REJECTS=${1:-0}
    AUTO_AUTH_FAILED=${3:-none}
    kv auto_join_rejects "$AUTO_REJECTS"
    kv auto_join_status_code "${2:-none}"
    kv auto_join_auth "${3:-none}"
}
auto_ping_wave() {
    local phase=$1 streams=$2 count=${3:-5} n=0 p alive loops=0 values st sent received loss avg maximum shown_avg shown_max
    AUTO_PING_PIDS=
    mark "auto-ping-$phase"
    while [ "$n" -lt "$streams" ]; do
        # Exact CMU BusyBox 1.19 has no -i. Bounded parallel streams produce
        # one packet/second each without requiring an app on the phone.
        ping -q -I "$IF" -s 1024 -c "$count" -W 1 -w "$((count + 3))" "$AUTO_GATEWAY" \
            > "$WORK/auto-ping-$phase-$n" 2>/dev/null &
        AUTO_PING_PIDS="$AUTO_PING_PIDS $!"
        n=$((n + 1))
    done
    while [ "$loops" -lt "$((count + 7))" ]; do
        alive=0
        for p in $AUTO_PING_PIDS; do kill -0 "$p" 2>/dev/null && alive=1; done
        [ "$alive" = 1 ] || break
        sleep 1
        loops=$((loops + 1))
    done
    client_auto_stop
    values=$(awk '
        /packets transmitted/ {
            if ($1 ~ /^[0-9]+$/ && $4 ~ /^[0-9]+$/) { sent+=$1; received+=$4; reports++ }
        }
        /^(round-trip|rtt) / {
            for (i=1;i<=NF;i++) if ($i=="=") {
                split($(i+1),a,"/")
                if (a[2] ~ /^[0-9]+([.][0-9]+)?$/ && a[3] ~ /^[0-9]+([.][0-9]+)?$/) {
                    sum+=a[2]; nrtt++; if (a[3]+0>maximum) maximum=a[3]+0
                }
            }
        }
        END {
            st="error"; loss="none"; avg="none"; hi="none"
            if (reports && sent) {
                st=received==sent?"ok":(received?"partial":"no-reply")
                loss=int((sent-received)*100/sent)
            }
            if (nrtt) { avg=int(sum/nrtt+0.5); hi=int(maximum+0.5) }
            print st,sent+0,received+0,loss,avg,hi
        }' "$WORK"/auto-ping-"$phase"-* 2>/dev/null)
    set -- $values
    st=${1:-error}; sent=${2:-0}; received=${3:-0}; loss=${4:-none}; avg=${5:-none}; maximum=${6:-none}
    kv "auto_ping_$phase" "$st"
    kv "auto_ping_${phase}_sent" "$(cap999 "$sent")"
    kv "auto_ping_${phase}_received" "$(cap999 "$received")"
    kv "auto_ping_${phase}_loss" "$loss"
    shown_avg=$avg; shown_max=$maximum
    case "$avg" in none) ;; *) shown_avg=$(cap999 "$avg") ;; esac
    case "$maximum" in none) ;; *) shown_max=$(cap999 "$maximum") ;; esac
    kv "auto_ping_${phase}_rtt_avg_ms" "$shown_avg"
    kv "auto_ping_${phase}_rtt_max_ms" "$shown_max"
    AUTO_PING_SENT=$((AUTO_PING_SENT + sent))
    AUTO_PING_RECEIVED=$((AUTO_PING_RECEIVED + received))
    case "$avg:$maximum" in *none*) AUTO_PING_MAX=999; AUTO_PING_AVG=999 ;;
        *) [ "$maximum" -le "$AUTO_PING_MAX" ] || AUTO_PING_MAX=$maximum
           [ "$avg" -le "$AUTO_PING_AVG" ] || AUTO_PING_AVG=$avg ;;
    esac
}
auto_wpa_start() {
    local n=0
    # -f, not a stdout redirect: 2.6 line-buffers its debug file but never
    # flushes stdout, so short reject/wrong-key lines would stay unread.
    wpa_supplicant -i "$IF" -D nl80211 -c "$WORK/wpa.conf" -f "$WORK/auto-wpa.log" >/dev/null 2>&1 &
    WPA_PID=$!
    while [ "$n" -lt 8 ]; do
        if auto_cli ping > "$WORK/auto-cli.reply" 2>/dev/null && grep -q '^PONG$' "$WORK/auto-cli.reply"; then return 0; fi
        kill -0 "$WPA_PID" 2>/dev/null || break
        sleep 1; n=$((n + 1))
    done
    return 1
}
auto_wpa_stop() {
    [ -n "$WPA_PID" ] || return 0
    kill "$WPA_PID" 2>/dev/null
    wait "$WPA_PID" 2>/dev/null
    WPA_PID=
}
# One traced join attempt. $1 names the trace (join|coex|mr|mrcoex), $2 is
# the limit in seconds. Sets AUTO_ST (completed|timeout|wpa-exit|command)
# and AUTO_TRAIL; the final wpa_cli status stays in $WORK/auto-status.
auto_join_attempt() {
    local phase=$1 limit=$2 now start loops=0 last= st=disconnected
    AUTO_TRAIL=
    AUTO_ST=command
    auto_cli_ok set_network 0 bssid "$AUTO_TARGET_MAC" &&
        auto_cli_ok set_network 0 scan_freq "$AUTO_TARGET_FREQ" || return 1
    mark "auto-join-start-$phase"
    auto_trace_begin "$phase"
    auto_cli_ok enable_network 0 || { auto_trace_end "$phase"; return 1; }
    start=$(auto_now) || start=0
    while [ "$loops" -lt "$limit" ]; do
        if ! kill -0 "$WPA_PID" 2>/dev/null; then st=wpa-exit; break; fi
        auto_cli status > "$WORK/auto-status" 2>/dev/null
        st=$(sed -n 's/^wpa_state=//p' "$WORK/auto-status" | head -n 1)
        case "$st" in
            COMPLETED) st=completed ;; SCANNING) st=scanning ;; ASSOCIATING) st=associating ;;
            ASSOCIATED) st=associated ;; AUTHENTICATING) st=authenticating ;;
            4WAY_HANDSHAKE) st=fourway ;; GROUP_HANDSHAKE) st=group ;;
            DISCONNECTED) st=disconnected ;; INACTIVE) st=inactive ;; *) st=unknown ;;
        esac
        if [ "$st" != "$last" ]; then
            [ "${#AUTO_TRAIL}" -ge 180 ] || AUTO_TRAIL="${AUTO_TRAIL:+$AUTO_TRAIL-}$st"
            last=$st
        fi
        [ "$st" = completed ] && break
        sleep 1; loops=$((loops + 1))
        now=$(auto_now) || now=$start
        [ "$start" = 0 ] || [ "$((now - start))" -lt "$limit" ] || break
    done
    auto_trace_end "$phase"
    case "$st" in completed|wpa-exit) AUTO_ST=$st ;; *) AUTO_ST=timeout ;; esac
    return 0
}
auto_mod_loaded() { grep -q "^$1 " "$WAA_ROOT/proc/modules" 2>/dev/null; }
# Reloads the Wi-Fi driver so its next firmware fetch is unconditional.
# $1=mr binds the multi-role image over the single-role file name first
# (runtime only); $1=sr removes that bind. The 324A driver picks the image
# by interface count and has no switch (wl12xx_chip_wakeup), and RUN134's
# idle second interface did not count. Returns 0 with the interface up;
# AUTO_FW_STEP names the first step that failed.
auto_fw_swap() {
    local want=$1 ko="$WAA_ROOT$AUTO_KO_DIR" fw="$WAA_ROOT$AUTO_FW_DIR" n=0
    AUTO_FW_STEP=ok
    auto_wpa_stop
    if [ "$AUTO_HAS_DIAG" = 1 ]; then
        join_stop
        audio_diag_stop
    fi
    mark "auto-fw-reload-$want"
    timeout -s KILL -t 5 ifconfig "$IF" down >/dev/null 2>&1
    sleep 1
    if auto_mod_loaded wl12xx_sdio; then
        timeout -s KILL -t 15 rmmod wl12xx_sdio >/dev/null 2>&1
        if auto_mod_loaded wl12xx_sdio; then AUTO_FW_STEP=rmmod-sdio; else AUTO_FW_RELOADED=1; fi
    fi
    if [ "$AUTO_FW_STEP" = ok ] && auto_mod_loaded wl12xx; then
        timeout -s KILL -t 15 rmmod wl12xx >/dev/null 2>&1
        auto_mod_loaded wl12xx && AUTO_FW_STEP=rmmod-core
    fi
    if [ "$AUTO_FW_STEP" = ok ]; then
        # The reloaded driver starts from its own coexistence default.
        COEX_ORIG=
        if [ "$want" = mr ] && [ "$AUTO_FW_BOUND" = 0 ]; then
            if mount -o bind "$fw/wl128x-fw-4-mr.bin" "$fw/wl128x-fw-4-sr.bin" >/dev/null 2>&1; then
                AUTO_FW_BOUND=1
                mark auto-fw-bound
            else
                AUTO_FW_STEP=bind
            fi
        elif [ "$want" = sr ] && [ "$AUTO_FW_BOUND" = 1 ]; then
            if umount "$fw/wl128x-fw-4-sr.bin" >/dev/null 2>&1; then
                AUTO_FW_BOUND=0
                mark auto-fw-unbound
            else
                AUTO_FW_STEP=unbind
            fi
        fi
    fi
    # Always try to leave both modules loaded, whatever failed above.
    auto_mod_loaded wl12xx ||
        timeout -s KILL -t 15 insmod "$ko/wl12xx.ko" >/dev/null 2>&1 ||
        { [ "$AUTO_FW_STEP" != ok ] || AUTO_FW_STEP=insmod-core; }
    auto_mod_loaded wl12xx_sdio ||
        timeout -s KILL -t 15 insmod "$ko/wl12xx_sdio.ko" >/dev/null 2>&1 ||
        { [ "$AUTO_FW_STEP" != ok ] || AUTO_FW_STEP=insmod-sdio; }
    while [ "$n" -lt 10 ] && [ ! -e "$WAA_ROOT/sys/class/net/$IF" ]; do sleep 1; n=$((n + 1)); done
    if [ ! -e "$WAA_ROOT/sys/class/net/$IF" ]; then
        [ "$AUTO_FW_STEP" != ok ] || AUTO_FW_STEP=no-interface
        return 1
    fi
    # As the stock start_wifi.sh does after loading the modules.
    printf '1\n' > "$WAA_ROOT/proc/sys/net/ipv6/conf/$IF/disable_ipv6" 2>/dev/null
    timeout -s KILL -t 20 ifconfig "$IF" up >/dev/null 2>&1 ||
        { [ "$AUTO_FW_STEP" != ok ] || AUTO_FW_STEP=if-up; }
    [ "$AUTO_FW_STEP" = ok ]
}
# From root's cleanup, after the supplicant is gone: back to the stock
# image. A power cycle does the same.
client_auto_restore() {
    [ "$AUTO_FW_RELOADED" = 1 ] || [ "$AUTO_FW_BOUND" = 1 ] || return 0
    AUTO_HAS_DIAG=0
    if auto_fw_swap sr; then
        AUTO_FW_RELOADED=0
        kv auto_fw_restore reloaded
        kv auto_fw_rev_restored "$(fw_rev)"
        mark auto-fw-restored
    else
        kv auto_fw_restore "failed-$AUTO_FW_STEP"
        MESSAGE="$MESSAGE\nWi-Fi driver not restored.\nTurn the car off and on."
    fi
}
# Sets AUTO_COEX (off|already-off|failed|unavailable|unreadable). Not run
# in a subshell: COEX_ORIG must reach root's coex_restore.
auto_coex_set_off() {
    AUTO_COEX=unavailable
    [ -e "$COEX_FILE" ] || return 0
    # coex_io keeps one scratch directory per operation.
    rm -rf "$WORK/coex.read" "$WORK/coex.0"
    coex_io read
    case "$COEX_VAL" in
        0) AUTO_COEX=already-off; return 0 ;;
        1) ;;
        *) AUTO_COEX=unreadable; return 0 ;;
    esac
    COEX_ORIG=1
    coex_io 0
    if [ "$COEX_VAL" = 0 ]; then AUTO_COEX=off; else AUTO_COEX=failed; fi
}
# $1 = attempt name. Re-arms the same network on the running supplicant.
auto_bench_attempt() {
    local phase=$1
    AUTO_BENCH_N=$((AUTO_BENCH_N + 1))
    kv auto_stage "bench-$phase"
    auto_cli_ok disable_network 0
    sleep 1
    auto_join_attempt "$phase" "$AUTO_BENCH_SECS"
    kv "auto_join_$phase" "$AUTO_ST"
    kv "auto_join_${phase}_trail" "${AUTO_TRAIL:-none}"
    [ "$AUTO_ST" = completed ] || return 1
    AUTO_BENCH_FIX=$phase
    mark "auto-bench-joined-$phase"
    return 0
}
# Returns 0 as soon as one condition gets the car joined.
auto_bench() {
    local ko="$WAA_ROOT$AUTO_KO_DIR" fw="$WAA_ROOT$AUTO_FW_DIR" before after
    AUTO_BENCH=ran
    AUTO_BENCH_SECS=$(awk -v n="${WAA_AUTO_BENCH_SECS:-25}" 'BEGIN { print (n ~ /^[0-9]+$/ && n+0>=1 && n+0<=60 ? n+0 : 25) }')
    popup "First attempt did not connect.\nRetrying with other radio settings.\nKeep the hotspot on. About 2 minutes."
    # A: coexistence off, same firmware.
    auto_coex_set_off
    kv auto_coex "$AUTO_COEX"
    auto_bench_attempt coex && return 0
    [ "$AUTO_ST" != wpa-exit ] || return 1
    if [ "$AUTO_FW_RELOAD" != 1 ]; then kv auto_fw disabled; return 1; fi
    # B: multi-role image; the reload also returns coexistence to default.
    if ! { [ -r "$fw/wl128x-fw-4-mr.bin" ] && [ -r "$fw/wl128x-fw-4-sr.bin" ] &&
           [ -r "$ko/wl12xx.ko" ] && [ -r "$ko/wl12xx_sdio.ko" ] &&
           auto_mod_loaded wl12xx && auto_mod_loaded wl12xx_sdio; }; then
        kv auto_fw unavailable
        return 1
    fi
    before=$(fw_rev)
    kv auto_fw_rev_before "${before:-none}"
    if ! auto_fw_swap mr; then
        kv auto_fw "failed-$AUTO_FW_STEP"
        return 1
    fi
    after=$(fw_rev)
    kv auto_fw_rev "${after:-none}"
    if [ -n "$after" ] && [ "$after" != "$before" ]; then kv auto_fw switched
    else kv auto_fw same
    fi
    mark auto-fw-up
    if [ "$AUTO_HAS_DIAG" = 1 ]; then
        cp "$OUT/join-events.txt" "$OUT/join-events-first.txt" 2>/dev/null
        join_start
        audio_diag_start
    fi
    auto_wpa_start || { kv auto_fw_wpa failed; return 1; }
    auto_bench_attempt mr && return 0
    [ "$AUTO_ST" != wpa-exit ] || return 1
    # C: multi-role image with coexistence off.
    auto_coex_set_off
    kv auto_coex_mr "$AUTO_COEX"
    auto_bench_attempt mrcoex && return 0
    return 1
}
auto_gateway_read() {
    AUTO_GATEWAY=$(awk 'NR==1 && NF==1 && $1 ~ /^[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+$/ {
        split($1,a,"."); for(i=1;i<=4;i++) if(a[i]+0>255) exit
        if ($1!="0.0.0.0") print $1
        }' "$WORK/sta.router" 2>/dev/null)
    [ -n "$AUTO_GATEWAY" ]
}
# One scored condition: $1 names it (base|coex|mr|mrcoex). Four one-per-
# second ping streams run for AUTO_LEVER_SECS under the TX trace. A frame
# counts as stalled when the firmware held it 500 ms or longer or timed it
# out; stall_s is the union of those hold intervals.
auto_lever_phase() {
    local name=$1 file values st
    kv auto_stage "lever-$name"
    auto_trace_begin "lever-$name" "$((AUTO_LEVER_SECS + 8))"
    auto_ping_wave "lever_$name" 4 "$AUTO_LEVER_SECS"
    # Late completions and expiries still belong to this condition.
    sleep 3
    tx_trace_stop
    file="$OUT/tx-trace-lever-$name.txt"
    values=$(awk '
        /^trace st=running / { running=1 }
        /^trace restore=yes$/ { restore=1 }
        /^tx / && / event=done / {
            status=""; dwell=""
            for (i=3;i<=NF;i++) {
                split($i,a,"=")
                if (a[1]=="status") status=a[2]
                if (a[1]=="dwell_ms") dwell=a[2]
            }
            if (status !~ /^[0-9]+$/ || dwell !~ /^[0-9]+$/) next
            completed++
            if (status+0==4) timed++
            if (dwell+0>maximum) maximum=dwell+0
            if (dwell+0<500 && status+0!=4) next
            slow++
            n=split($2,p,":"); e=0
            for (i=1;i<=n;i++) e=e*60+p[i]
            s=e-dwell/1000
            if (!have) { cs=s; ce=e; have=1 }
            else if (s<=ce) { if (s<cs) cs=s; if (e>ce) ce=e }
            else { total+=ce-cs; cs=s; ce=e }
        }
        END {
            if (have) total+=ce-cs
            st="ok"
            if (!running || !restore) st="no-trace"
            else if (!completed) st="no-frames"
            print st,completed+0,timed+0,slow+0,int(maximum),int(total+0.5)
        }' "$file" 2>/dev/null)
    set -- $values
    st=${1:-no-trace}
    kv "auto_lever_$name" "$st"
    kv "auto_lever_${name}_completed" "$(cap999 "${2:-0}")"
    kv "auto_lever_${name}_timeouts" "$(cap999 "${3:-0}")"
    kv "auto_lever_${name}_slow" "$(cap999 "${4:-0}")"
    kv "auto_lever_${name}_max_ms" "$(cap999 "${5:-0}")"
    kv "auto_lever_${name}_stall_s" "$(cap999 "${6:-0}")"
    mark "auto-lever-done-$name"
    case "$name" in
        base) values=default ;; coex) values="coex off" ;;
        mr) values=multi-role ;; *) values="multi-role+coex off" ;;
    esac
    if [ "$st" = ok ]; then AUTO_LEVER_TEXT="$AUTO_LEVER_TEXT\n$values: $(cap999 "${6:-0}")"
    else AUTO_LEVER_TEXT="$AUTO_LEVER_TEXT\n$values: not measured"
    fi
}
# After the driver reload: join and lease again. One repeat, because the
# first authentication burst of a fresh join times out on this radio.
auto_lever_rejoin() {
    local try=0
    while [ "$try" -lt 2 ]; do
        [ "$try" = 0 ] || { auto_cli_ok disable_network 0; sleep 1; }
        auto_join_attempt mrjoin 30 || { kv auto_lever_rejoin command; return 1; }
        [ "$AUTO_ST" != completed ] || break
        [ "$AUTO_ST" != wpa-exit ] || break
        try=$((try + 1))
    done
    kv auto_lever_rejoin "$AUTO_ST"
    kv auto_lever_rejoin_trail "${AUTO_TRAIL:-none}"
    [ "$AUTO_ST" = completed ] || return 1
    rm -f "$WORK/sta.lease" "$WORK/sta.router"
    if ! sta_dhcp || ! auto_gateway_read; then kv auto_lever_dhcp failed; return 1; fi
    kv auto_lever_dhcp ok
    return 0
}
auto_levers_reloaded() {
    local ko="$WAA_ROOT$AUTO_KO_DIR" fw="$WAA_ROOT$AUTO_FW_DIR" before after
    if [ "$AUTO_FW_RELOAD" != 1 ]; then kv auto_fw disabled; return 1; fi
    if ! { [ -r "$fw/wl128x-fw-4-mr.bin" ] && [ -r "$fw/wl128x-fw-4-sr.bin" ] &&
           [ -r "$ko/wl12xx.ko" ] && [ -r "$ko/wl12xx_sdio.ko" ] &&
           auto_mod_loaded wl12xx && auto_mod_loaded wl12xx_sdio; }; then
        kv auto_fw unavailable
        return 1
    fi
    before=$(fw_rev)
    kv auto_fw_rev_before "${before:-none}"
    if ! auto_fw_swap mr; then
        kv auto_fw "failed-$AUTO_FW_STEP"
        return 1
    fi
    after=$(fw_rev)
    kv auto_fw_rev "${after:-none}"
    mark auto-fw-up
    if [ "$AUTO_HAS_DIAG" = 1 ]; then
        cp "$OUT/join-events.txt" "$OUT/join-events-first.txt" 2>/dev/null
        join_start
        audio_diag_start
    fi
    if [ -z "$after" ] || [ "$after" = "$before" ]; then
        kv auto_fw same
        return 1
    fi
    kv auto_fw switched
    auto_wpa_start || { kv auto_fw_wpa failed; return 1; }
    auto_lever_rejoin || return 1
    auto_lever_phase mr
    auto_coex_set_off
    kv auto_coex_mr "$AUTO_COEX"
    case "$AUTO_COEX" in
        off|already-off) auto_lever_phase mrcoex ;;
        *) kv auto_lever_mrcoex skipped ;;
    esac
    return 0
}
# Runs only after a baseline join that worked; the baseline verdict keeps
# its own inputs, so every accumulator it reads is put back afterwards.
auto_levers() {
    local k_join=$AUTO_TX_JOIN k_seen=$AUTO_TX_TIMEOUT_SEEN k_sent=$AUTO_PING_SENT
    local k_recv=$AUTO_PING_RECEIVED k_avg=$AUTO_PING_AVG k_max=$AUTO_PING_MAX
    # 1.0.55: off unless asked for; the load test replaces the ping levers.
    AUTO_LEVER_SECS=$(awk -v n="${WAA_AUTO_LEVER_SECS:-0}" 'BEGIN { print (n ~ /^[0-9]+$/ && n+0<=50 ? n+0 : 0) }')
    if [ "$AUTO_LEVER_SECS" = 0 ]; then AUTO_LEVERS=off; return 0; fi
    AUTO_LEVERS=ran
    popup "The car joined the hotspot.\nNow comparing radio settings.\nKeep the hotspot on. About 5 minutes."
    auto_lever_phase base
    auto_coex_set_off
    kv auto_coex "$AUTO_COEX"
    case "$AUTO_COEX" in
        off|already-off) auto_lever_phase coex ;;
        *) kv auto_lever_coex skipped ;;
    esac
    auto_levers_reloaded
    AUTO_TX_JOIN=$k_join; AUTO_TX_TIMEOUT_SEEN=$k_seen; AUTO_PING_SENT=$k_sent
    AUTO_PING_RECEIVED=$k_recv; AUTO_PING_AVG=$k_avg; AUTO_PING_MAX=$k_max
}
# One load condition: $1 names it (coex = coexistence off, base = on). The
# car's iperf2 client sends to the phone for 15 s; -r asks the phone's
# server to send back for 15 s afterwards (it may not; the score does not
# need it). No TX trace here: DEBUG_TX logs every frame and would throttle
# the transfer it is measuring. A stalled second is a one-second interval
# that moved under 8 KiB. down = car sends, up = phone sends.
auto_load_phase() {
    local name=$1 pid rc i=0 values st rate
    kv auto_stage "load-$name"
    rm -f "$WORK/load.fifo" "$WORK/load-samples"
    mkfifo "$WORK/load.fifo" || { kv "auto_load_$name" failed; return 0; }
    awk -v car="$IPERF_IP" -v port="$PORT" -v uptime="$WAA_ROOT/proc/uptime" \
        -f "$USB/throughput-watch.awk" < "$WORK/load.fifo" > "$WORK/load-samples" &
    pid=$!
    mark "auto-load-$name"
    timeout -s KILL -t "$AUTO_LOAD_LIMIT" "$WAA_ROOT/usr/bin/iperf" -c "$AUTO_GATEWAY" -p "$PORT" -t 15 -i 1 -y C -r \
        > "$WORK/load.fifo" 2>/dev/null
    rc=$?
    while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 2 ]; do sleep 1; i=$((i + 1)); done
    kill "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
    mark "auto-load-done-$name"
    grep -E '^[0-9]{1,3}:[0-9]{1,2} dir=(up|down) start_ds=[0-9]{1,3} end_ds=[0-9]{1,3} kib=[0-9]{1,3} mbps_x10=[0-9]{1,3}$' \
        "$WORK/load-samples" 2>/dev/null | head -n 80 > "$OUT/load-$name.txt"
    values=$(awk '
        {
            d=""; s=""; e=""; k=""; m=""
            for (i=2;i<=NF;i++) {
                split($i,a,"=")
                if (a[1]=="dir") d=a[2]
                if (a[1]=="start_ds") s=a[2]
                if (a[1]=="end_ds") e=a[2]
                if (a[1]=="kib") k=a[2]
                if (a[1]=="mbps_x10") m=a[2]
            }
            # Whole-test totals share the stream; keep one-second rows only.
            if (e-s<5 || e-s>15) next
            n[d]++; sum[d]+=m
            if (k+0<8) stall[d]++
            if (!(d in lo) || m+0<lo[d]) lo[d]=m+0
        }
        END {
            dn=n["down"]+0; un=n["up"]+0
            print dn, stall["down"]+0, int(dn ? sum["down"]/dn+0.5 : 0), lo["down"]+0, un, stall["up"]+0, int(un ? sum["up"]/un+0.5 : 0), lo["up"]+0
        }' "$OUT/load-$name.txt" 2>/dev/null)
    set -- $values
    if [ "${1:-0}" -gt 0 ]; then st=ok
    elif [ "$rc" = 137 ]; then st=timeout
    else st=no-data
    fi
    kv "auto_load_$name" "$st"
    kv "auto_load_${name}_down_n" "$(cap999 "${1:-0}")"
    kv "auto_load_${name}_down_stall_s" "$(cap999 "${2:-0}")"
    kv "auto_load_${name}_down_mbps_x10" "$(cap999 "${3:-0}")"
    kv "auto_load_${name}_down_min_x10" "$(cap999 "${4:-0}")"
    kv "auto_load_${name}_up_n" "$(cap999 "${5:-0}")"
    kv "auto_load_${name}_up_stall_s" "$(cap999 "${6:-0}")"
    kv "auto_load_${name}_up_mbps_x10" "$(cap999 "${7:-0}")"
    kv "auto_load_${name}_up_min_x10" "$(cap999 "${8:-0}")"
    if [ "$name" = coex ]; then values="coex off"; else values="coex on"; fi
    if [ "$st" = ok ]; then
        rate=$(cap999 "${3:-0}")
        AUTO_LOAD_TEXT="$AUTO_LOAD_TEXT\n$values: $((rate / 10)).$((rate % 10)) Mbit/s, $(cap999 "${2:-0}") stalled s"
    else
        AUTO_LOAD_TEXT="$AUTO_LOAD_TEXT\n$values: not measured"
    fi
}
# After the baseline data phase. Coexistence off runs first (RUN138 had it
# second), then it is written back on for the comparison; root's
# coex_restore still owns any write-back that did not land here.
auto_load() {
    AUTO_LOAD_LIMIT=$(awk -v n="${WAA_AUTO_LOAD_LIMIT:-50}" 'BEGIN { print (n ~ /^[0-9]+$/ && n+0>=1 && n+0<=90 ? n+0 : 50) }')
    if [ ! -x "$WAA_ROOT/usr/bin/iperf" ]; then AUTO_LOAD=no-iperf; return 0; fi
    if ! ask_for "$SSH_HOLD_SECS" SEND SKIP "The car joined the hotspot.\nNow a speed test. On the phone, start\nan iperf2 server (not iperf3):\niperf -s -p 5001 -i 1\nThen press SEND. About 2 minutes."; then
        AUTO_LOAD=skipped
        return 0
    fi
    AUTO_LOAD=ran
    # For the phone's send back (-r); stop_ap removes the rule.
    PORT=5001
    if iptables -I INPUT 1 -i "$IF" -p tcp --dport "$PORT" -j ACCEPT >/dev/null 2>&1; then
        FW_RULE=1
        kv auto_load_rule ok
    else
        kv auto_load_rule failed
    fi
    popup "The car is sending to the phone.\nKeep the hotspot and iperf running.\nAbout 2 minutes."
    auto_coex_set_off
    kv auto_load_coex_set "$AUTO_COEX"
    case "$AUTO_COEX" in
        off|already-off) mark auto-load-coex-off; auto_load_phase coex ;;
        *) kv auto_load_coex skipped ;;
    esac
    if [ "$COEX_ORIG" != 1 ]; then
        # Coexistence was not on to begin with: nothing to compare.
        kv auto_load_base skipped
        return 0
    fi
    rm -rf "$WORK/coex.1"
    coex_io 1
    rm -rf "$WORK/coex.1"
    if [ "$COEX_VAL" = 1 ]; then
        COEX_ORIG=
        kv auto_load_coex_on ok
        mark auto-load-coex-on
        auto_load_phase base
    else
        kv auto_load_coex_on failed
        kv auto_load_base skipped
    fi
}
run_client_auto() {
    local scan_limit=${WAA_AUTO_SCAN_SECS:-30} join_limit=${WAA_AUTO_JOIN_SECS:-30}
    local now start loops n ssid hex st
    umask 077
    kv auto_stage setup
    WORK=$(mktemp -d "$WAA_ROOT/tmp/waa-step5c.XXXXXX") ||
        auto_finish inconclusive workspace "The hotspot test could not prepare its workspace."
    MADE_WORK=1
    chmod 700 "$WORK"
    sta_conf_write || auto_finish inconclusive config "The saved hotspot settings could not be prepared."
    awk '
        /^ap_scan=1$/ { print; print "passive_scan=1"; print "freq_list=2412 2417 2422 2427 2432 2437 2442 2447 2452 2457 2462"; next }
        /^network=\{$/ { print; print "\tdisabled=1"; next }
        /^[ \t]*scan_ssid=1$/ { print "\tscan_ssid=0"; next }
        { print }
        ' "$WORK/wpa.conf" > "$WORK/auto-wpa.conf" || auto_finish inconclusive config "Could not prepare passive Wi-Fi discovery."
    mv "$WORK/auto-wpa.conf" "$WORK/wpa.conf"
    ssid=$(sed -n 's/^ssid=//p' "$HOTSPOT" | head -n 1 | tr -d '\r')
    hex=$(printf '%s' "$ssid" | od -An -tx1 | tr -d ' \n')
    unset ssid
    popup "Testing the phone's hotspot automatically.\nKeep its hotspot on and Bluetooth idle."
    if first_pid wpa_supplicant >/dev/null; then killall wpa_supplicant 2>/dev/null; sleep 1; fi
    ifconfig "$IF" down >/dev/null 2>&1
    sleep 1
    iw reg set US >/dev/null 2>&1
    ifconfig "$IF" up >/dev/null 2>&1 || auto_finish inconclusive interface "Could not bring up Wi-Fi."
    mark auto-sta-up
    join_start
    audio_diag_start
    AUTO_HAS_DIAG=1
    fw_stats_snap pre
    kv fw_stats_pre "$FWSTAT_ST"
    auto_wpa_start || auto_finish inconclusive supplicant "Wi-Fi discovery could not start."
    kv auto_stage discovery
    mark auto-scan-start
    scan_limit=$(awk -v n="$scan_limit" 'BEGIN { print (n ~ /^[0-9]+$/ && n+0>=1 && n+0<=60 ? n+0 : 30) }')
    start=$(auto_now) || start=0
    loops=0
    AUTO_SCAN_RESULT=missing
    while [ "$loops" -lt "$scan_limit" ]; do
        [ "$((loops % 5))" != 0 ] || auto_cli scan > "$WORK/auto-scan.request" 2>/dev/null
        sleep 1
        if ! auto_cli scan_results > "$WORK/auto-scan.raw" 2>/dev/null; then
            printf 'FAIL\n' > "$WORK/auto-scan.raw"
        fi
        awk -v target="$hex" -v selected="$WORK/auto-selected" -f "$USB/hotspot-scan.awk" \
            "$WORK/auto-scan.raw" > "$WORK/auto-scan.report"
        st=$(sed -n 's/^auto_scan=//p' "$WORK/auto-scan.report")
        case "$st" in compatible|unsupported|ambiguous) break ;; esac
        loops=$((loops + 1))
        now=$(auto_now) || now=$start
        [ "$start" = 0 ] || [ "$((now - start))" -lt "$scan_limit" ] || break
        kill -0 "$WPA_PID" 2>/dev/null || break
    done
    auto_scan_report
    [ "$AUTO_SCAN_RESULT" = compatible ] ||
        auto_finish inconclusive "scan-$AUTO_SCAN_RESULT" "The hotspot was not verified as a usable 2.4 GHz WPA2 network.\nDiscovery details are saved on the stick."
    read -r AUTO_TARGET_MAC AUTO_TARGET_FREQ < "$WORK/auto-selected"
    kv auto_stage join
    mark auto-join-start
    join_limit=$(awk -v n="$join_limit" 'BEGIN { print (n ~ /^[0-9]+$/ && n+0>=1 && n+0<=120 ? n+0 : 30) }')
    auto_join_attempt join "$join_limit" ||
        auto_finish inconclusive join-command "Could not start the hotspot connection."
    st=$AUTO_ST
    auto_join_diagnostics
    kv auto_join_trail "${AUTO_TRAIL:-none}"
    if [ "$st" != completed ]; then
        if [ "$st" = wpa-exit ]; then st=wpa-exit
        elif [ "$AUTO_REJECTS" -gt 0 ] || [ "$AUTO_AUTH_FAILED" = failed ]; then st=rejected
        else st=timeout
        fi
        kv auto_join "$st"
        # Only a join that simply timed out is worth repeating.
        if [ "$st" != timeout ] || ! auto_bench; then
            auto_finish inconclusive "join-$st" "The hotspot was visible, but the car did not finish connecting.\nThis does not by itself identify a password or radio fault."
        fi
    else
        kv auto_join completed
    fi
    AUTO_JOINED=1
    AUTO_JOIN_CHANNEL=$(auto_status_channel "$WORK/auto-status")
    kv auto_join_channel "$AUTO_JOIN_CHANNEL"
    mark auto-sta-joined
    kv auto_stage dhcp
    if ! sta_dhcp; then
        kv auto_dhcp failed
        auto_finish inconclusive no-dhcp "The car joined the hotspot but received no address."
    fi
    kv auto_dhcp ok
    auto_gateway_read || auto_finish inconclusive no-gateway "The hotspot supplied no usable gateway for the traffic test."
    kv auto_stage data
    mark auto-data-start
    AUTO_PING_SENT=0; AUTO_PING_RECEIVED=0; AUTO_PING_AVG=0; AUTO_PING_MAX=0
    auto_trace_begin data
    auto_ping_wave baseline 1
    auto_ping_wave burst 8
    # Keep the observer alive long enough to see delayed completions/expiry.
    sleep 10
    auto_trace_end data
    auto_cli status > "$WORK/auto-end.status" 2>/dev/null
    AUTO_END_CHANNEL=$(auto_status_channel "$WORK/auto-end.status")
    # Only after a first join that worked; the join bench covers the rest.
    [ "$AUTO_BENCH" != none ] || auto_levers
    auto_load
    if [ "$AUTO_TX_DATA" = clean ] && [ "$AUTO_DATA_SUCCESS" = "$AUTO_DATA_COMPLETED" ] &&
        [ "$AUTO_DATA_PAIRED" -ge 8 ] && [ "$AUTO_DATA_MAX" -lt 1000 ]; then
        auto_finish client-tx-ok data-low-latency "The car's Wi-Fi client transmitted the test traffic promptly.\nThis checks the client TX path; it does not measure Android Auto throughput." tx-trace
    fi
    if [ "$AUTO_TX_DATA" != errors ] &&
        { [ "$AUTO_TX_DATA" != clean ] || [ "$AUTO_DATA_MAX" -lt 1000 ]; } &&
        [ "$AUTO_PING_SENT" -ge 45 ] &&
        [ "$((AUTO_PING_RECEIVED * 100))" -ge "$((AUTO_PING_SENT * 90))" ] &&
        [ "$AUTO_PING_AVG" -le 100 ] && [ "$AUTO_PING_MAX" -le 500 ]; then
        auto_finish client-link-ok icmp-low-latency "The car exchanged hotspot test packets promptly.\nWi-Fi TX debug coverage was insufficient for a full TX verdict.\nThis is a basic link check, not an Android Auto throughput test." icmp-roundtrip
    fi
    case "$AUTO_TX_DATA" in
        no-coverage|unavailable) st=no-tx-coverage ;;
        *) if [ "$AUTO_PING_RECEIVED" = 0 ]; then st=icmp-no-reply; else st=data-delayed; fi ;;
    esac
    auto_finish inconclusive "$st" "The hotspot test is saved.\nIts traffic did not establish a healthy client TX path;\nmissing ping replies alone do not prove a radio fault."
}
