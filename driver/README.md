# Dongle driver (`8821au.ko`)

Realtek's RTL8811AU/RTL8821AU driver, GPL-2.0, built for the car's kernel: Linux
3.0.35, `SMP preempt mod_unload ARMv7`, no modversions. The exact source commits
are in [NOTICE](../NOTICE).

1. **Toolchain:** Bootlin `armv5-eabi--glibc--stable-2017.05`.
2. **Kernel:** the `linux-imx` commit with the car's own configuration (from
   `kernel/configs.ko` in the root filesystem), a stand-in `MACH_MX6Q_CMU` Kconfig
   entry and `include/linux/compiler-gcc5.h`. Then `make modules_prepare`.
3. **Wireless headers:** in the compat-wireless tree run `GIT_TREE=ti-wl12xx
   GIT_COMPAT_TREE=ti-compat scripts/admin-update.sh`, `scripts/driver-select
   wl12xx`, then `scripts/gen-compat-autoconf.sh config.mk` into
   `include/linux/compat_autoconf.h`.
4. **Driver:** `build-8821au.sh TOOLCHAIN_BIN KERNEL_TREE COMPAT_TREE DRIVER_SRC OUT`

The driver embeds its source paths. Build it under a neutral path such as `/mnt`,
or your home folder's name ends up in the file.

The driver-source archive published with each release holds these trees' changes,
the kernel configuration and the driver source.
