// settings.txt and the flag lookup, in the car's busybox ash.
// Usage: node test-settings.mjs ROOTFS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const here = path.dirname(new URL(import.meta.url).pathname), rootfs = path.resolve(process.argv[2]);
const src = fs.readFileSync(path.join(here, 'stick.sh'), 'utf8');
const block = src.slice(src.indexOf('SETTINGS="$USB/settings.txt"'), src.indexOf('settings_read\n', src.indexOf('flag() {')) + 14);
const find = src.match(/^usbwifi_find_stick\(\) \{\n[\s\S]*?^\}\n/m)[0];
const names = ['USB-WIFI', 'USB-WIFI-24', 'CHANNEL-11', 'AA-TOUCH', 'AA-TOUCH-DRIVING', 'ETH-SSH', 'AAP-PING', 'FPS-30', 'DSCP-OFF', 'FW-BCN'];
function run(text, files = []) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-set-'));
  fs.mkdirSync(path.join(d, 'mnt')); fs.mkdirSync(path.join(d, 'proc'));
  if (text !== null) fs.writeFileSync(path.join(d, 'settings.txt'), text);
  for (const f of files) fs.writeFileSync(path.join(d, `WAA-${f}`), '');
  if (text !== null) fs.writeFileSync(path.join(d, 'mnt/settings.txt'), text);
  for (const p of ['PAYLOAD.SHA256', 'mnt/PAYLOAD.SHA256']) fs.writeFileSync(path.join(d, p), 'x');
  fs.writeFileSync(path.join(d, 'proc/mounts'), '/dev/sda1 /mnt vfat rw 0 0\n');
  fs.writeFileSync(path.join(d, 't.sh'), `USB=${d}\n${block}for f in ${names.join(' ')}; do flag WAA-$f && printf '%s ' $f; done
echo "| $SET_BAD"; WAA_ROOT=${d}; UW_DIR=${d}; UW_DIR_PATH=/none\n${find}usbwifi_find_stick >/dev/null && echo stick || echo nostick\n`);
  const o = execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', path.join(d, 't.sh')], { encoding: 'utf8', timeout: 20000 });
  fs.rmSync(d, { recursive: true, force: true });
  return o;
}
const on = 'AAP-PING FPS-30 DSCP-OFF', ok = (t, want, files) => assert.equal(run(t, files), `${want}\nstick\n`, JSON.stringify(t));
const shipped = fs.readFileSync(path.join(here, 'settings.txt'), 'utf8');
ok(shipped, `USB-WIFI AA-TOUCH-DRIVING ${on} | `);
ok(shipped.replace(/\n/g, '\r\n'), `USB-WIFI AA-TOUCH-DRIVING ${on} | `);
// Without a touch line, touch stays off.
ok(shipped.replace('touch = driving\n', ''), `USB-WIFI ${on} | `);
ok('\ufeffwifi_band = 2.4 GHz # home\r\n', `USB-WIFI USB-WIFI-24 ${on} | `);
ok('Touch = "Parked"', `USB-WIFI AA-TOUCH ${on} | `);
ok('touch=driving\nethernet_ssh=on\n', `USB-WIFI AA-TOUCH-DRIVING ETH-SSH ${on} | `);
// Mistakes: safe default, line named. A bad later line resets an earlier good one.
ok('touch = yes\n', `USB-WIFI ${on} | 1`);
ok('touch=driving\n\ntuch=parked\ntouch=drivng\n', `USB-WIFI ${on} | 3, 4`);
ok('a\nb\nc\nd\ne\nf\ng\n', `USB-WIFI ${on} | 1, 2, 3, ...`);
ok('touch=$(reboot)\nwifi_band=`id`\n', `USB-WIFI ${on} | 1, 2`);
// Stale empty files cannot override a setting; developer flags still work.
ok(shipped.replace('touch = driving', 'touch = off'), `USB-WIFI ${on} FW-BCN | `, ['CHANNEL-11', 'USB-WIFI-24', 'AA-TOUCH-DRIVING', 'ETH-SSH', 'FW-BCN']);
// Without settings.txt nothing changes.
assert.equal(run(null, ['USB-WIFI', 'CHANNEL-11']), 'USB-WIFI CHANNEL-11 | \nnostick\n');
assert.equal(run(null), '| \nnostick\n');
// Staging: FAT ignores case and the car's /tmp does not, so a stick file named
// Settings.txt must still arrive as settings.txt. A second name for the same
// file stands in for FAT here.
{
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waa-set-')), usb = path.join(d, 'usb'), tmp = path.join(d, 'tmp');
  fs.mkdirSync(usb); fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(usb, 'Settings.txt'), 'touch = parked\n');
  const a = src.indexOf('    for f in "$USB"/*; do\n', src.indexOf('usbwifi_stage() {')), b = src.indexOf('    chmod 0755 "$UW_DIR/install-patches.sh"', a);
  assert.ok(a > 0 && b > a);
  fs.writeFileSync(path.join(d, 't.sh'), `popup() { echo "$1"; }; close_popup() { :; }; USB=${usb}; UW_DIR=${tmp}
SETTINGS=$USB/Settings.txt; SETTINGS_ON=1\n${src.slice(a, b)}`);
  execFileSync('/usr/bin/qemu-arm-static', ['-L', rootfs, path.join(rootfs, 'bin/busybox'), 'sh', path.join(d, 't.sh')], { timeout: 20000 });
  assert.equal(fs.readFileSync(path.join(tmp, 'settings.txt'), 'utf8'), 'touch = parked\n', 'staged under the name phase B reads');
  fs.rmSync(d, { recursive: true, force: true });
}
console.log('Settings: defaults, CRLF, BOM, spelling, mistakes, stale files, old flag files, staging of Settings.txt passed.');
