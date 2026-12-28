#!/bin/sh
# Installs, removes or shows the permanent mod.
#   resident.sh install DIR | uninstall | status | logs DIR
# The only files changed outside /data_persist are the boot scripts
# stage_gap2.sh and, since 1.6.0, stage_2.sh (the early start). Both are empty
# from the factory. Uninstall needs no backup: the stock file is the same fixed
# 11 bytes for both. Messages fit one dialog line.
R=${WAA_ROOT:-}
HERE=$(cd "$(dirname "$0")" && pwd)
D=$R/tmp/mnt/data_persist/waa
CRASH=$R/tmp/mnt/data_persist/waa-crash
GAP2=$R/jci/scripts/stage_gap2.sh
STAGE2=$R/jci/scripts/stage_2.sh
T=$GAP2
WD="$R/sys/class/gpio/Watchdog Disable/value"
STOCK=2ec71fc955d0107a6e90d1ab4e6f00c9438b56d3e621ef018d57c8ef07bfae7f
MARK='# Wireless Android Auto Mod: starts in the background and never blocks boot.'
sha() { openssl dgst -sha256 "$1" 2>/dev/null | sed 's/.* //'; }
free_kb() { local v=${WAA_FREE_KB:-}; [ -n "$v" ] || v=$(df -kP "$1" 2>/dev/null | awk 'NR > 1 { v = $4 } END { print v }'); case "$v" in ''|*[!0-9]*) v=0 ;; esac; echo "$v"; }
die() { echo "$1"; exit 1; }
# "ours" is a hook of this mod, this version's or an older one's, and nothing else:
# the mark, one background command and "exit 0". One that another mod has added
# lines to is "unknown", because writing over it would remove those lines.
# Works on $T.
hook_state() {
    [ -f "$T" ] && [ ! -L "$T" ] || { echo missing; return; }
    if [ "$(sha "$T")" = "$STOCK" ]; then echo stock
    elif awk -v mark="$MARK" -v q="'" '
        NR == 1 { ok = ($0 == "#!/bin/sh"); next }
        NR == 2 { ok = ok && $0 == mark; next }
        NR == 3 { ok = ok && $0 ~ ("^setsid /bin/sh -c " q "[FP]=/tmp/mnt/data_persist/waa/payload(/boot[.]sh)?; ") }
        !end { end = index($0, q " </dev/null >/dev/null 2>&1 &") && $0 ~ /&$/; next }
        !last { last = ($0 == "exit 0"); ok = ok && last; next }
        { ok = 0 }
        END { exit !(ok && last) }' "$T"; then echo ours
    else echo unknown; fi
}
known() { case "$(hook_state)" in stock|ours) return 0 ;; esac; return 1; }
both_known() { T=$GAP2; known && T=$STAGE2 && known; }
RW=0
root_ro() {
    [ "$RW" = 1 ] || return 0
    sync
    [ -n "$R" ] || mount -o ro,remount / || echo "The system partition is still writable: restart the car."
    [ ! -e "$WD" ] || echo 0 > "$WD"
    RW=0
}
trap root_ro 0
trap 'exit 1' HUP INT TERM
# Writes $1 over the boot script: same mode and owner, checked before and
# after an atomic rename, so the file is always wholly old or wholly new.
write_hook() {
    local want new="$T.waa-new"
    want=$(sha "$1")
    [ -n "$want" ] || die "Could not read the new boot script."
    RW=1
    if [ -z "$R" ]; then mount -o rw,remount / || die "The system partition is not writable."; fi
    [ ! -e "$WD" ] || echo 1 > "$WD"
    rm -f "$new"
    cp -p "$T" "$new" && cat "$1" > "$new" && sync && [ "$(sha "$new")" = "$want" ] ||
        { rm -f "$new"; die "Could not prepare the boot script."; }
    [ "${WAA_FAULT:-}" != before-rename ] || exit 9
    mv -f "$new" "$T" && sync || die "Could not replace the boot script."
    [ "$(sha "$T")" = "$want" ] || die "Boot script check failed. Run UNINSTALL before restarting."
    root_ro
}
# 1.4.3: the mod that is already running may add a last line to its log while
# its folder is being deleted. The folder then survived, the new one was moved
# INTO it, and nothing started any more. So the old folder is renamed first:
# from that moment the running copy cannot find it.
set_aside() {
    rm -rf "$D.old" && { [ ! -e "$D" ] || mv "$D" "$D.old"; } && [ ! -e "$D" ]
}
in_place() {
    [ ! -e "$D/${N##*/}" ] && cmp -s "$P/PAYLOAD.SHA256" "$D/payload/PAYLOAD.SHA256" || return 1
    while read -r h f; do [ "$(sha "$D/payload/$f")" = "$h" ] || return 1; done < "$P/PAYLOAD.SHA256"
}
version() {
    printf '%s%s' "$(sed -n 's/^JCI_SW_VER="*\([^"]*\).*/\1/p' "$R/jci/version.ini" | tr -d '\r')" \
        "$(sed -n 's/^JCI_SW_VER_PATCH="*\([^"]*\).*/\1/p' "$R/jci/version.ini" | tr -d '\r')"
}
case "${1:-status}" in
install)
    P=$2
    N=$D.new
    [ -f "$P/PAYLOAD.SHA256" ] || die "The files on the stick are incomplete."
    case "$(version)" in *_74.00.324A) ;; *) die "The permanent install needs firmware 74.00.324A." ;; esac
    both_known || die "Another change was found in the car's boot script."
    [ -d "$R/tmp/mnt/data_persist" ] || die "The car's data partition was not found."
    [ -s "$P/WAA-STEP3.cred" ] && [ -f "$P/settings.txt" ] || die "settings.txt or the Wi-Fi name file is missing."
    # "ethernet_ssh = on": the key for rescue.sh. Never installed half: without a
    # usable key there would be no way in when it is needed.
    k=
    if [ "$(tr 'A-Z' 'a-z' < "$P/settings.txt" | sed 's/#.*//' | tr -d ' \t\r"' | grep '^ethernet_ssh=' | tail -n 1)" = ethernet_ssh=on ]; then
        k=$(tr -d '\r' < "$P/WAA-SSH.pub" 2>/dev/null | grep -E '^(ssh-rsa|ssh-ed25519|ecdsa-sha2-nistp(256|384|521)) [A-Za-z0-9+/=]{20,}( |$)')
        [ -n "$k" ] && [ "$(echo "$k" | wc -l)" = 1 ] || die "ethernet_ssh is on, but WAA-SSH.pub is missing or not valid."
    fi
    rm -rf "$N" "$D.old"
    [ "$(free_kb "$R/tmp/mnt/data_persist")" -ge 61440 ] || die "The car needs 60 MB of free storage for this."
    ( umask 077; mkdir -p "$N/payload" ) || die "The car's data partition is full or read-only."
    # Only the mod's own files, the settings and the Wi-Fi name and password:
    # no developer switches or anything else from the stick.
    while read -r h f; do
        case "$f" in */*|'') false ;; *) cp "$P/$f" "$N/payload/$f" && [ "$(sha "$N/payload/$f")" = "$h" ] ;; esac ||
            { rm -rf "$N"; die "A file did not copy correctly."; }
    done < "$P/PAYLOAD.SHA256" || exit 1
    ( umask 077; cat "$P/PAYLOAD.SHA256" > "$N/payload/PAYLOAD.SHA256" &&
        cat "$P/settings.txt" > "$N/payload/settings.txt" &&
        cat "$P/WAA-STEP3.cred" > "$N/payload/WAA-STEP3.cred" ) &&
        cmp -s "$P/PAYLOAD.SHA256" "$N/payload/PAYLOAD.SHA256" && cmp -s "$P/settings.txt" "$N/payload/settings.txt" &&
        cmp -s "$P/WAA-STEP3.cred" "$N/payload/WAA-STEP3.cred" && [ -s "$N/payload/boot.sh" ] ||
        { rm -rf "$N"; die "A file did not copy correctly."; }
    if [ -n "$k" ]; then
        ( umask 077; echo "$k" > "$N/payload/rescue.pub" ) && [ "$(cat "$N/payload/rescue.pub")" = "$k" ] ||
            { rm -rf "$N"; die "A file did not copy correctly."; }
    fi
    chmod 0755 "$N/payload/install-patches.sh" "$N/payload/waa-handshake" "$N/payload/join-watch" "$N/payload/wl-cca"
    [ ! -f "$D/boot.log" ] || cp "$D/boot.log" "$N/"
    for d in logs runs; do [ ! -d "$D/$d" ] || cp -r "$D/$d" "$N/"; done
    sync
    # Files first, hook last: a power cut in between leaves a stock boot, or
    # an installed hook that finds no files and does nothing.
    set_aside && mv "$N" "$D" && sync && in_place || {
        rm -rf "$N"
        die "Could not place the files on the car. Try INSTALL again."
    }
    rm -rf "$D.old"
    # The early hook last: without the other one there is nothing to be early for.
    T=$GAP2
    [ "$(sha "$T")" = "$(sha "$HERE/stage_gap2.hooked.sh")" ] || write_hook "$HERE/stage_gap2.hooked.sh"
    T=$STAGE2
    [ "$(sha "$T")" = "$(sha "$HERE/stage_2.hooked.sh")" ] || write_hook "$HERE/stage_2.hooked.sh"
    echo installed ;;
uninstall)
    # A boot script that another mod has changed stays as it is. A hook of ours in
    # it finds no files any more and does nothing.
    kept=
    both_known || kept=-kept
    for T in "$STAGE2" "$GAP2"; do
        [ "$(hook_state)" = ours ] || continue
        ( umask 077; printf '#!/bin/sh\n\n' > "$R/tmp/waa-stock.sh" )
        [ "$(sha "$R/tmp/waa-stock.sh")" = "$STOCK" ] || die "The original boot script could not be rebuilt."
        write_hook "$R/tmp/waa-stock.sh"
        rm -f "$R/tmp/waa-stock.sh"
    done
    # Hook first, files last: a power cut in between is harmless.
    set_aside
    rm -rf "$D" "$D.old" "$D.new" "$CRASH"
    sync
    T=$GAP2
    [ "$(hook_state)" != ours ] && T=$STAGE2 && [ "$(hook_state)" != ours ] && [ ! -e "$D" ] || die "Uninstall is not complete. Try again."
    echo "uninstalled$kept" ;;
logs)
    [ -d "$D" ] || die "Nothing is installed, so there are no logs."
    n=1
    while [ -e "$2/WAA-LOGS-$n" ]; do n=$((n + 1)); done
    mkdir "$2/WAA-LOGS-$n" || die "Cannot write to the stick."
    for f in boot.log logs runs; do
        [ ! -e "$D/$f" ] || cp -r "$D/$f" "$2/WAA-LOGS-$n/" || die "The stick is full or was removed."
    done
    sync
    echo "WAA-LOGS-$n" ;;
status)
    a=$(hook_state)
    T=$STAGE2
    b=$(hook_state)
    # One word for the menu: anything unexpected in either file counts.
    case "$a:$b" in stock:stock) s=stock ;; ours:ours) s=ours ;; ours:stock|stock:ours) s=ours ;; *) s=unknown ;; esac
    echo "hook=$s payload=$([ -d "$D/payload" ] && echo yes || echo no) disabled=$([ -e "$D/disabled" ] && echo yes || echo no)" ;;
*) die "usage: resident.sh install DIR | uninstall | status | logs DIR" ;;
esac
