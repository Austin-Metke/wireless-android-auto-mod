# Changelog

## Unreleased

Not run in a car yet.

- Works next to Mazda Open Connect. With its wireless Android Auto on, the dongle decides:
  plugged in, this mod runs on the dongle; without it, Open Connect runs on the car's
  built-in Wi-Fi. It can change during a drive. Before, every start ended in an error.
- With touch on in both mods every tap reached the phone twice, and Open Connect's
  directions for the head-up display were lost. Now there is one tap, and the directions stay.
- The dongle's network accepts only DHCP and Android Auto, and IPv6 is off on it, as it
  is on the car's own Wi-Fi.
- The car's own Wi-Fi connection is no longer ended when the mod starts.
- The mod stops only its own DHCP server, never another one that is running.
- A startup file with lines of another mod is never overwritten. INSTALL says why it
  stops, and UNINSTALL removes the mod and leaves that file as it is. Before, INSTALL and
  UNINSTALL could remove the other mod's lines.
- An early start that cannot go on now puts Mazda's files back at once.
- The dongle pulled out while the mod is still starting: the car gets its own state back after
  a few seconds instead of up to five minutes, and the next start is not the careful, slow one.
- Pulling the dongle just before the car is switched off no longer counts as a crash. Twice in
  a row could turn the mod off.
- One question that the car's services do not answer in time no longer ends the start, and the
  waiting is no longer cut short when GPS sets the car's clock.
- README: names both startup files that are changed.

## 1.6.6

- Faster start: the check that the car's Bluetooth service has been stable for 15
  seconds now counts from the start of that service. Before, it counted from the
  moment the mod first looked, which cost about 5 seconds.
- One preparation step now runs while the mod waits for the dongle anyway.

## 1.6.5

- Faster start: from the second start after INSTALL on, the dongle no longer waits
  for the car's own Wi-Fi. It gets a network name of its own, so the two cannot get
  in each other's way.
- The logs now show when a hidden picture was brought back.

## 1.6.4

- New: `video_fps = 60` in settings.txt uses the car's own 60 pictures per second
  instead of 30. 30 stays the default. Choose INSTALL again after changing it.

## 1.6.3

- Sound but no picture after switching the car off and on: the phone could start
  its video before Mazda's screen had asked for it. Mazda then never opened
  Android Auto, and selecting it did nothing. The video is now restarted once.
- While that is so, taps on Mazda's own screen no longer reach the phone.

## 1.6.2

- A restart soon after Android Auto had connected was taken for a crash, so the
  next start was the careful, slow one (over three minutes). A start now counts
  as good ten seconds after the phone has connected.
- The early start waited until 120 s for a file that Mazda's service manager had
  already deleted. It now asks for the service manager's own event.
- Bluetooth is prepared before the car shows its USB devices (about 30 s), so it
  no longer has to be restarted. Without a dongle this is taken back.

## 1.6.1
- Fixes sound without a picture after the car was switched off and on again. The mod now
  watches the car's video decoder. If Android Auto is on the screen and no frame arrives
  for 6 seconds, it unlocks the car's player and makes the phone start its video again,
  up to three times. If that does not help, the phone is made to reconnect, twice at most.
  Never in reverse, and never after you left Android Auto.
- The saved report shows whether the picture arrived.

## 1.6.0
- Installed: from the second drive on, the mod's Android Auto library and Bluetooth
  settings are in place before Mazda starts the services that use them. Nothing is
  restarted any more, and the dongle's network starts as soon as Mazda's own Wi-Fi is up.
  Android Auto should appear well before the car has finished starting.
- The first drive after INSTALL starts as in 1.5.2. It saves checked copies of the files
  the early start needs, and only a drive on which the phone connected does so.
- No order is assumed: each file is put in place first, and only then the mod looks
  whether its service already runs. If it does, that service is restarted later, as before.
- Each early start uses up a flag, which only a good start sets again. After a crash or a
  power cut the next start is Mazda's own order, and after two crashes or two starts
  without a connection the early start turns itself off. The mod itself stays on. INSTALL
  gives it another try.
- INSTALL now changes two startup files, `stage_gap2.sh` and `stage_2.sh`. UNINSTALL puts
  both back.
- After a failed start only the next start is slow, not all later ones. After the third
  failure they stay slow.

## 1.5.2
- Installed: the Bluetooth restart now uses the pause the dongle needs anyway, and
  Mazda's Bluetooth connection service is restarted right after it instead of about
  16 seconds later. Each step still waits for the one before it. If that service leaves
  once more in your car, the mod goes back to the longer wait by itself.
- The log shows when the car's storage became available.

## 1.5.1
- When Mazda's interface takes the screen back within seconds of the first picture, the
  mod asks for it again, once. Never in reverse, and never if you leave Android Auto later.
- Installed: the Bluetooth data service is restarted while the dongle's network is still
  coming up, which should save about 10 more seconds.
- The saved session keeps the first picture events.

## 1.5.0
- Installed: Android Auto comes up sooner, by about 30 seconds in the test car. The car's
  Bluetooth data service is restarted first, as soon as the car's service manager reports
  that everything is running, and Android Auto is restarted while Mazda's Bluetooth
  connection manager is still coming back. Before, one waited for the other.
- The checks of the mod's and the car's files take one pass each, and the records kept in
  memory no longer flush the car's storage about 90 times during the start.
- After a start that went wrong, the next one still uses the old order and the 120 s wait.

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
