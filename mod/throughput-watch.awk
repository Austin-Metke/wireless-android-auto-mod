# iperf2 CSV -> bounded anonymous samples. Raw CSV stays in a pipe only.
# Server receive: local port 5001 (phone->car). Tradeoff sender: peer port
# 5001 (car->phone). Only the car's bound address is admitted, never emitted.
BEGIN { FS = "," }
function cap(n) { return n > 999 ? 999 : int(n) }
NF == 9 && $2 == car && $3 ~ /^[0-9]+$/ && $5 ~ /^[0-9]+$/ &&
    $7 ~ /^[0-9]+\.[0-9]+-[0-9]+\.[0-9]+$/ && $8 ~ /^[0-9]+$/ && $9 ~ /^[0-9]+$/ {
    if ($3 == port) dir = "up"
    else if ($5 == port) dir = "down"
    else next
    split($7, span, "-")
    if (span[2] + 0 <= span[1] + 0 || ++count > 512) next
    if ((getline up < uptime) <= 0) { close(uptime); next }
    close(uptime)
    split(up, clock, " "); secs = int(clock[1])
    # Preserve tenths of Mbps (999 = at least 99.9 Mbps). Both one-second
    # intervals and whole-test totals are retained, distinguished by span.
    printf "%d:%d dir=%s start_ds=%d end_ds=%d kib=%d mbps_x10=%d\n",
        cap(int(secs / 60)), secs % 60, dir, cap(span[1] * 10),
        cap(span[2] * 10), cap($8 / 1024), cap($9 / 100000)
    fflush()
}
