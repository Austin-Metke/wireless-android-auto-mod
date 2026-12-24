# Changelog

## 1.4.3
- Fixes INSTALL over an older version sometimes saying "Installed" although nothing
  started afterwards. INSTALL now moves the old version aside first and checks that every
  file is in its place before it says "Installed". If you were affected, choose INSTALL again.

## 1.4.2
- Installed: the phone is answered only once the car's Bluetooth connection manager has
  restarted, which happens about 20 seconds after the mod's own Bluetooth restart. A phone
  that connected at that moment had to try twice.
- The saved logs now show every session drop and which of the car's services restarted.

## 1.4.1
- The picture fix of 1.3.3.
- Installed: Android Auto comes up sooner. The dongle's network is set up while the car
  is still starting, and the car's Bluetooth data service is restarted as soon as Android
  Auto is back instead of 15 seconds later. Both are still checked for 15 seconds.

## 1.4.0

- Installed: starts as soon as the car's service manager reports that everything
  is running, between 55 and 80 seconds after power-on, instead of always at 80.
- New, off by default: `voice_tail = on` keeps the audio channel open for about a second after a voice
  reply or a direction, so that its last word is not cut off.

## 1.3.3
- Fixes the picture still missing after some quick reconnects: the message that clears
  Mazda's empty screen can lock the video player again. The player is now unlocked
  right after that message and as soon as the phone starts to connect.

## 1.3.2
- Fixes the missing picture after the phone reconnects, for example after switching
  the car off and quickly on. Mazda's video player stayed locked, so only the music
  came back. The mod now unlocks it while no phone is connected, except in reverse.

## 1.3.1
- Fixes the black screen after switching the car off and quickly on again. When a
  session ends, the mod now tells Mazda's interface that the phone is gone, so it
  leaves the empty Android Auto screen.
- When the dongle comes back, only the Wi-Fi network is started again and the phone
  can reconnect. The car's services are no longer restarted for that.
- The crash log is kept until the car's services have been restored, so a forced
  reboot of the head unit no longer erases it.
- `settings.txt` now comes with `touch = driving`. Set `parked` or `off` to keep
  Mazda's touch lockout.
- `ethernet_ssh = on` now also works with **INSTALL**: SSH over a USB Ethernet
  adapter, started separately from the mod so it can be used to remove it.
- Removed the developer test that connected the car to the phone's hotspot.

## 1.3.0
- Permanent install: **INSTALL** once from the stick, then only the dongle is
  needed. **UNINSTALL** puts the original startup file back.
- Runs unattended: waits for the phone without a time limit, and starts again when
  the dongle is plugged back in.
- Turns itself off after repeated failed starts. Short trips are not counted as
  crashes.
- **SAVE LOGS** copies the logs from the car to the stick. **RUN ONCE** starts the
  mod without installing it.
- Switching the car off no longer counts as unplugging the dongle. The mod then
  leaves the car's services alone, and reconnects if the car comes back on.
- Starts sooner: from about 80 seconds after the car, instead of 120.
- `logs = on` keeps detailed logs of the last three sessions. No log is written when
  the car has less than 50 MB free.
- With `touch = driving`, Mazda's touch lockout is only lifted while Android Auto is
  connected.

## 1.2.0
- Only the mod's own files are copied into the car's memory.
- Ethernet SSH accepts only the key on your own stick. Older test builds replaced
  it with the developer's key.
- Driver rebuilt from a neutral path. Full licence texts in the download.

## 1.1.4
- 5 GHz: the dongle now uses its own US channel plan. The car's kernel rules
  forbid a 5 GHz access point.
- Optional crash log that survives a restart of the head unit.

## 1.1.3
- Touch in Android Auto, parked or driving. Off by default.
- `settings.txt` replaces the empty flag files.

## 1.1.2
- A session lasts for the drive instead of five minutes.

## 1.1.1
- Repeats the video request when a reconnected session has no picture.

## 1.1.0
- Wi-Fi moved from the car's internal radio to a USB dongle.
