# Development

| Folder | Contents |
|---|---|
| `mod/` | `stick.sh` (the script the car runs), `shim.c` and `touch.h` (wrapper library), `responder.c` (Bluetooth handshake), helpers, packager and tests |
| `mod/resident.sh`, `boot.sh`, `stage_gap2.hooked.sh` | Permanent install: installer and uninstaller, supervisor at boot, startup hook |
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
for t in hold settings touch touch-lockout crash-log dialog-text; do node mod/test-$t.mjs ROOTFS; done
```

The tests emulate the car's programs. They cannot show how the hardware behaves.

## Release

1. Set the version in `stick.sh`, `shim.c`, `README.txt`, the tests and the changelog.
2. Run every test, then drive with the exact ZIP you will publish.
3. Publish the ZIP, its SHA-256 and the driver-source archive **together**. The
   GPL-2.0 requires the driver's complete source.
4. Never publish Mazda firmware or files taken from it.
