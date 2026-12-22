# BusyBox/POSIX awk parser for tx-trace.sh. Raw dmesg text is never retained.
# state contains only canonical numeric records, allowing overlapping dmesg
# snapshots to be deduplicated and allocation IDs to be paired across polls.
function hex(s,    n, i, c) {
    sub(/^0x/, "", s); n = 0
    for (i = 1; i <= length(s); i++) {
        c = index("0123456789abcdef", tolower(substr(s, i, 1))) - 1
        if (c < 0) return -1
        n = n * 16 + c
    }
    return n
}
function stamp(t,    m, s, us) {
    m = int(t / 60); s = int(t - m * 60)
    us = int((t - int(t)) * 1000000 + 0.5)
    if (us >= 1000000) { us = 0; s++ }
    if (s >= 60) { s = 0; m++ }
    return sprintf("%d:%02d.%06d", m, s, us)
}
function take(record, fresh,    a, n, t, k, id, dwell, line) {
    if (seen[record]++) return
    n = split(record, a, " "); t = a[1] + 0; k = a[2]; id = a[3] + 0
    if (fresh) { print record >> state; fflush(state) }
    line = "tx " stamp(t)
    if (k == "A") {
        allocated++
        if (id in pending) reused++
        pending[id] = t
        line = line " event=alloc id=" id " bytes=" a[4] " blocks=" a[5]
    } else if (k == "D") {
        completed++
        if (a[6] + 0 == 0) success++
        else if (a[6] + 0 == 3) retry_exceeded++
        else other++
        dwell = "none"
        if (id in pending) {
            dwell = int((t - pending[id]) * 1000 + 0.5)
            if (dwell < 0) { negative++; dwell = "none" }
            else { paired++; if (dwell > maximum) maximum = dwell; total += dwell }
            delete pending[id]
        } else orphan++
        line = line " event=done id=" id " failures=" a[4] " rate=" a[5] " status=" a[6] " dwell_ms=" dwell
    } else if (k == "B") {
        batches++; batch_packets += id
        line = line " event=batch packets=" id
    } else if (k == "O") {
        overflow++; line = line " event=overflow packets=" id
    } else if (k == "I") {
        illegal++; line = line " event=illegal id=" id
    } else if (k == "J") {
        # 1.0.57 join records: a[3] event code, a[4..5] numbers.
        joins++
        line = "join " stamp(t) " event=" jname[id]
        if (id == 1 || id == 2) line = line " aid=" a[4]
        else if (id == 3) line = line " aid=" a[4] " state=" a[5]
        else if (id == 5 || id == 6 || id == 7) line = line " hlid=" a[4]
        else if (id == 8) line = line " rates=" a[4] " queues=" a[5]
        else if (id == 9) line = line " cmd=" a[4]
    }
    if (fresh) { print line; fflush() }
}
BEGIN {
    split("add_sta remove_sta sta_state set_key add_peer remove_peer peer_state peer_rates peer_error ap_keys_warning", jname, " ")
    if (mode == "collect" || mode == "finish") {
        while ((getline r < state) > 0) take(r, 0)
        close(state)
    }
}
{
    s = $0
    sub(/^<[0-9]+>/, "", s)
    if (s !~ /^\[[[:space:]]*[0-9]+[.][0-9]+\][[:space:]]*/) next
    p = index(s, "]"); t = substr(s, 2, p - 2) + 0
    if (mode == "probe") { timestamp_seen = 1; next }
    if (mode != "collect" || t < start + 0) next
    s = substr(s, p + 1); sub(/^[[:space:]]*/, "", s)
    if (s !~ /^wl12xx: /) next
    sub(/^wl12xx: /, "", s)
    record = ""
    if (s ~ /^tx_allocate: size: [0-9]+, blocks: [0-9]+, id: [0-9]+$/) {
        split(s, a, "[ ,:]+"); id = a[7] + 0
        if (id < 16) record = sprintf("%.6f A %d %.0f %.0f", t, id, a[3], a[5])
    } else if (s ~ /^tx status id [0-9]+ skb 0x[0-9a-fA-F]+ failures [0-9]+ rate 0x[0-9a-fA-F]+ status 0x[0-9a-fA-F]+$/) {
        split(s, a, " "); id = a[4] + 0
        rate = hex(a[10]); status = hex(a[12])
        if (id < 16 && a[8] + 0 <= 255 && rate <= 255 && status <= 255)
            record = sprintf("%.6f D %d %.0f %d %d", t, id, a[8], rate, status)
    } else if (s ~ /^tx_complete received, packets: [0-9]+$/) {
        split(s, a, " "); record = sprintf("%.6f B %.0f", t, a[4])
    } else if (s ~ /^WARNING TX result overflow from chipset: [0-9]+$/) {
        split(s, a, " "); record = sprintf("%.6f O %.0f", t, a[7])
    } else if (s ~ /^WARNING TX result illegal id: [0-9]+$/) {
        split(s, a, " "); record = sprintf("%.6f I %.0f", t, a[6])
    # 1.0.57: station join steps (debug_level 2048 MAC80211, 4096 CMD in
    # this 324A module). Numbers only: aid, state, hlid, rate/queue masks.
    } else if (s ~ /^mac80211 add sta [0-9]+$/) {
        split(s, a, " "); record = sprintf("%.6f J 1 %.0f", t, a[4])
    } else if (s ~ /^mac80211 remove sta [0-9]+$/) {
        split(s, a, " "); record = sprintf("%.6f J 2 %.0f", t, a[4])
    } else if (s ~ /^mac80211 sta [0-9]+ state=[0-9]+$/) {
        split(s, a, "[ =]"); record = sprintf("%.6f J 3 %.0f %.0f", t, a[3], a[5])
    } else if (s ~ /^mac80211 set key$/) {
        record = sprintf("%.6f J 4", t)
    } else if (s ~ /^cmd add peer [0-9]+$/) {
        split(s, a, " "); record = sprintf("%.6f J 5 %.0f", t, a[4])
    } else if (s ~ /^cmd remove peer [0-9]+$/) {
        split(s, a, " "); record = sprintf("%.6f J 6 %.0f", t, a[4])
    } else if (s ~ /^cmd set peer state [(]hlid=[0-9]+[)]$/) {
        split(s, a, "[=)]"); record = sprintf("%.6f J 7 %.0f", t, a[2])
    } else if (s ~ /^new peer rates=0x[0-9a-fA-F]+ queues=0x[0-9a-fA-F]+$/) {
        split(s, a, "[ =]")
        record = sprintf("%.6f J 8 %.0f %.0f", t, hex(a[4]), hex(a[6]))
    } else if (s ~ /^ERROR failed to send set peer state command$/) {
        record = sprintf("%.6f J 9 1", t)
    } else if (s ~ /^ERROR failed to initiate cmd add peer$/) {
        record = sprintf("%.6f J 9 2", t)
    } else if (s ~ /^ERROR failed to initiate cmd remove peer$/) {
        record = sprintf("%.6f J 9 3", t)
    } else if (s ~ /^WARNING could not set ap keys$/) {
        record = sprintf("%.6f J 10", t)
    }
    if (record != "") take(record, 1)
}
END {
    if (mode == "probe") { if (timestamp_seen) print "ok"; exit }
    if (mode != "finish") exit
    outstanding = 0
    for (id in pending) outstanding++
    printf "summary allocated=%d completed=%d paired=%d orphan=%d reused=%d negative=%d success=%d retry_exceeded=%d other=%d outstanding=%d dwell_ms_max=%d dwell_ms_mean=%d batches=%d batch_packets=%d overflow=%d illegal=%d joins=%d\n", \
        allocated, completed, paired, orphan, reused, negative, success, retry_exceeded, other, outstanding, maximum, (paired ? int(total / paired) : 0), batches, batch_packets, overflow, illegal, joins
    for (id = 0; id < 16; id++) {
        if (!(id in pending)) continue
        age = int((end - pending[id]) * 1000 + 0.5)
        printf "pending id=%d age_ms=%s\n", id, (age >= 0 ? age : "none")
    }
}
