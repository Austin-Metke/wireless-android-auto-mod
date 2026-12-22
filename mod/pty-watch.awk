# Consume dbus-monitor output in memory and emit only a strictly validated pty
# for successful service-15 serial connections. No raw phone/device bytes leave
# this process. Layout is firmware-pinned by install-patches.sh.
function u32(offset) {
    return data[offset]+256*data[offset+1]+65536*data[offset+2]+16777216*data[offset+3]
}
function finish(    i, v, ended, digits) {
    if (!active) return
    if (complete && !bad && binary && bytes == 2504 && arrays == 1 &&
        sealed && structure && outer == 130 &&
        u32(0) == 130 && u32(4) == 2504 &&
        u32(36) == 15 && u32(40) == 16384 && u32(44) == 100) {
        for (i=0; i<9; i++) if (data[48+i] != prefix[i+1]) { active=0; return }
        digits=""; ended=0
        for (i=57; i<=68; i++) {
            v=data[i]
            if (v == 0) ended=1
            else if (ended || v < 48 || v > 57) { active=0; return }
            else digits=digits sprintf("%d",v-48)
        }
        if (ended && digits != "") {
            printf "/dev/pts/%s\n", digits
            fflush()
        }
    }
    active=0
}
function hexrow(row,    n, fields, i, closed, value) {
    closed=(row ~ /\]/)
    if (closed && row !~ /\][ \t]*$/) bad=1
    sub(/\].*$/, "", row)
    n=split(row, fields, /[ \t]+/)
    for (i=1; i<=n; i++) {
        if (fields[i] == "") continue
        if (fields[i] ~ /^[[:xdigit:]][[:xdigit:]]$/) {
            if (bytes < 8 || (bytes >= 36 && bytes <= 68)) {
                value=tolower(fields[i])
                data[bytes]=16*(index("0123456789abcdef",substr(value,1,1))-1)+index("0123456789abcdef",substr(value,2,1))-1
            }
            bytes++
        } else bad=1
    }
    if (closed) { hex=0; complete=1 }
}
BEGIN { split("47 100 101 118 47 112 116 115 47",prefix," ") }
/^(signal|method call|method return|error) / {
    finish()
    if ($0 ~ /^signal / && $0 ~ /member=SignalConnected_cb([ ;]|$)/) {
        active=1; bytes=0; complete=0; bad=0; hex=0
        delete data
        arrays=0; binary=0; outer=0; sealed=0; structure=0
    }
    next
}
!active { next }
{
    line=$0
    sub(/^[ \t]+/, "", line)
    sub(/[ \t]+$/, "", line)
    if (hex) { hexrow(line); next }
    if (line ~ /^uint32 [0-9]+$/ && !arrays && !outer) {
        sub(/^uint32 /,"",line); outer=line+0
    } else if (line == "struct {") {
        if (structure || arrays) bad=1
        structure=1
    } else if (line ~ /^array of bytes \[/) {
        arrays++; binary=1
        sub(/^array of bytes \[/, "", line)
        hex=1
        hexrow(line)
    } else if (line ~ /^array of bytes "/) {
        arrays++; complete=1
    } else if (line ~ /^array \[/) {
        arrays++; binary=1
        sub(/^array \[/, "", line)
        hex=1
        hexrow(line)
    } else if (line == "}") {
        sealed=1
        finish()
    } else if (line != "") bad=1
}
END { finish() }
