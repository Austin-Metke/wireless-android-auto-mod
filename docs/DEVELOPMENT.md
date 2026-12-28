# Development

| Folder | Contents |
|---|---|
| `mod/` | `stick.sh` (the script the car runs), `shim.c` and `touch.h` (wrapper library), `responder.c` (Bluetooth handshake), helpers, packager and tests |
| `mod/resident.sh`, `boot.sh`, `early.sh`, `rescue.sh`, `stage_gap2.hooked.sh`, `stage_2.hooked.sh` | Permanent install: installer and uninstaller, supervisor at boot, early start, rescue SSH, the two startup hooks |
| `launcher/` | Unmodified TouchTune launcher files, checked by hash |
| `driver/` | Dongle driver build |

Files in `mod/` must keep LF line endings. The empty `WAA-*` files the script can
read are developer switches. With `settings.txt` present, those for the band,
channel, touch and Ethernet are ignored. Comments that cite `RUN<n>` refer to test
drives in a private archive.

## Build

You need Node.js, clang, lld, `llvm-objcopy`, `readelf`, `zip`, `unzip`, your own
extracted 74.00.324A root filesystem **with its file modes** (the tests fail
without the execute bits), and `8821au.ko` from [`driver/`](../driver/README.md).

```sh
export SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
WAA_USBWIFI_KO=/path/8821au.ko node mod/build.mjs launcher ROOTFS OUT
```

`OUT` must not exist. The same commit and `SOURCE_DATE_EPOCH` give the same ZIP.

## Test

Also needs `qemu-arm-static` and bubblewrap.

```sh
export WAA_USBWIFI_KO=/path/8821au.ko              # the tests need it too
node mod/test.mjs ROOTFS launcher --usbwifi-only   # dongle runs, start to finish
node mod/test.mjs ROOTFS launcher                  # everything; over an hour
for t in hold settings touch touch-lockout video-unlock fast-start crash-log dialog-text; do node mod/test-$t.mjs ROOTFS; done
node mod/test-resident.mjs ROOTFS OUT/usb          # install, update, uninstall
node mod/test-early.mjs ROOTFS OUT/usb             # early start
```

Without Mazda's files, `node mod/test-standin.mjs ARM_BUSYBOX [part ...]` runs the installer,
startup, dongle and Open Connect tests with stand-ins for them. It needs any static 32-bit ARM
BusyBox; an old one (1.19) is best, because the car's lacks options that newer ones have.
It does not replace the tests above. Part `n` is every awkward moment of the change between
the dongle and Open Connect (`n:WORDS` for some of its cases). `WAA_FULL=1` prints everything.

The tests emulate the car's programs. They cannot show how the hardware behaves.

## Release

1. Set the version in `stick.sh`, `shim.c`, `README.txt`, the tests and the changelog.
2. Run every test, then drive with the exact ZIP you will publish.
3. Publish the ZIP, its SHA-256 and the driver-source archive **together**. The
   GPL-2.0 requires the driver's complete source.
4. Never publish Mazda firmware or files taken from it.

## Rescue over SSH

With `ethernet_ssh = on` and your public key as `WAA-SSH.pub` on the stick, INSTALL
also sets up SSH over a USB Ethernet adapter (`asix`, `cdc_ether` or `cdc_ncm` driver). It is
started separately from the mod. Test it right after installing, before you need it.

1. Unplug the dongle, plug in the adapter and restart the car. Wait two minutes.
2. Give the computer's Ethernet port the address `192.168.77.2`, netmask
   `255.255.255.0`.
3. `ssh -p 36001 cmu@192.168.77.1` (the car's root account is named `cmu`)
4. To remove the mod: `sh /tmp/mnt/data_persist/waa/payload/resident.sh uninstall`,
   then restart the car.

It cannot help if the car stops before its startup scripts run, or if the data
partition is not mounted.
