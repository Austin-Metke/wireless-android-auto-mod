# wpa_cli scan_results -> fixed/numeric report fields only. The selected
# BSSID/frequency are written solely to the caller's private workspace file.
# target is the credential SSID as hex; printf_encode escapes are decoded
# directly to hex so spaces, quotes and backslashes never become shell input.
function nibble(c) { return index("0123456789abcdef", tolower(c)) - 1 }
function ssid_hex(s,    i,c,d,h,r,k) {
    r = ""
    for (i = 1; i <= length(s); i++) {
        c = substr(s, i, 1)
        if (c == "\\") {
            if (++i > length(s)) return "invalid"
            d = substr(s, i, 1)
            if (d == "x") {
                h = substr(s, i + 1, 2)
                if (length(h) != 2 || nibble(substr(h,1,1)) < 0 || nibble(substr(h,2,1)) < 0) return "invalid"
                r = r tolower(h); i += 2; continue
            }
            if (d == "n") { r = r "0a"; continue }
            if (d == "r") { r = r "0d"; continue }
            if (d == "t") { r = r "09"; continue }
            if (d == "e") { r = r "1b"; continue }
            if (d != "\\" && d != "\"") return "invalid"
            c = d
        }
        k = index(ascii, c)
        if (!k) return "invalid"
        r = r sprintf("%02x", k + 31)
    }
    return r
}
function channel(f) {
    if (f == 2484) return 14
    if (f >= 2412 && f <= 2472 && (f - 2407) % 5 == 0) return (f - 2407) / 5
    return 0
}
function compatible(s,    n,a,i,g) {
    # PSK+SAE transition networks offer the WPA2-PSK path; SAE-only does not.
    n = split(s, a, "[][]")
    for (i = 1; i <= n; i++) {
        g = a[i]
        if (g ~ /^WPA2-PSK([+]SAE)?-(CCMP([+]TKIP)?|TKIP[+]CCMP)$/) return 1
    }
    return 0
}
BEGIN {
    FS = "\t"
    ascii = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~"
    target = tolower(target)
    if (selected != "") { printf "" > selected; close(selected) }
}
/^bssid \/ frequency \/ signal level \/ flags \/ ssid$/ { header = 1; next }
{
    if ($0 ~ /^FAIL/ || $0 ~ /Could not connect to wpa_supplicant/) command_error = 1
    if (!header || NF != 5) next
    mac = tolower($1); f = $2; signal = $3; flags = $4
    if (mac !~ /^[0-9a-f][0-9a-f]:[0-9a-f][0-9a-f]:[0-9a-f][0-9a-f]:[0-9a-f][0-9a-f]:[0-9a-f][0-9a-f]:[0-9a-f][0-9a-f]$/ || f !~ /^[0-9]+$/ || signal !~ /^-?[0-9]+$/) next
    if (ssid_hex($5) != target) next
    if (seen[mac]++) next
    matching++
    ch = channel(f + 0)
    if (ch < 1 || ch > 11) { band++; next }
    inband++
    if (!compatible(flags)) { security++; next }
    good++; chosen_mac = mac; chosen_freq = f; chosen_ch = ch; chosen_signal = signal
}
END {
    result = "missing"; reason = "none"
    if (command_error) { result = "error"; reason = "command" }
    else if (!header) { result = "error"; reason = "malformed" }
    else if (inband > 1) { result = "ambiguous" }
    else if (good == 1) { result = "compatible" }
    else if (matching) { result = "unsupported"; reason = inband ? "security" : "band" }
    printf "auto_scan=%s\nauto_scan_reason=%s\nauto_scan_n=%d\nauto_scan_compatible=%d\n", result, reason, (matching > 999 ? 999 : matching), (good > 999 ? 999 : good)
    if (result == "compatible") {
        printf "auto_channel=%d\nauto_signal=%d\n", chosen_ch, (chosen_signal < -999 ? -999 : (chosen_signal > 999 ? 999 : chosen_signal))
        if (selected != "") { print chosen_mac, chosen_freq > selected; close(selected) }
    } else print "auto_channel=none\nauto_signal=none"
}
