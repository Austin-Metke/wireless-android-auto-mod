# Wireless Android Auto Mod for Mazda Connect

Wireless Android Auto for the Mazda Connect head unit (CMU). Install it once from a USB
stick, leave a small USB Wi-Fi dongle plugged in, and Android Auto connects by
itself every time you start the car. No wireless Android Auto adapter box needed.
You can uninstall it at any time.

It is for Mazda cars with the first-generation Mazda Connect infotainment system, such
as the CX-5, Mazda3, Mazda6, CX-3, CX-9 and MX-5 Miata, if they run firmware 74.00.324A.
So far it has only been run on a 2016 Mazda CX-5. See [FAQ](#faq).

- Installs once. No USB stick needed afterwards.
- Wireless video and sound over 5 GHz Wi-Fi, with 2.4 GHz as the fallback
- Touchscreen control in Android Auto, parked or driving
- Uninstalling puts the two original system files back

**Compatibility:** firmware 74.00.324A. It has only been run on a 2016 Mazda CX-5.

**This is a beta.** It works day to day in my car, but short stutters and an
occasional dropped connection still happen. See [Problems](#problems).

Independent project. Not affiliated with Mazda, Google or TouchTune.

## What you need

| Item | Details |
|---|---|
| Car | Mazda Connect, firmware 74.00.324A (**Settings > System > About**). The mod stops on other versions, or if the system files it uses are not stock. |
| Phone | Android with Android Auto, already paired with the car |
| Dongle | USB Wi-Fi with a Realtek RTL8811AU or RTL8821AU chip. No other chip works. |
| USB stick | FAT32, MBR. Only for installing, changing settings and uninstalling. |

The dongle stays in the car's USB port. It uses US Wi-Fi channels, so the mod is for
use in the United States.

## Install

1. Download the mod's ZIP from the
   [Releases page](https://github.com/Austin-Metke/wireless-android-auto-mod/releases)
   and extract it straight onto the stick, not into a folder. **Use a computer, not a
   phone:** some phone apps cut off the long name of the `.up` file, and the mod then
   does not start. The full name ends in `sh $I).up`. Never type it into a terminal.
2. If you like, change `settings.txt`:

| Setting | Values | Default |
|---|---|---|
| `wifi_band` | `5` or `2.4` | `5` |
| `touch` | `off`, `parked`, `driving` (see [Safety](#safety)) | `driving` |
| `ethernet_ssh` | `off`, `on` (troubleshooting, see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#rescue-over-ssh)) | `off` |
| `logs` | `off`, `on` (last three sessions, at most 6 MB) | `off` |
| `voice_tail` | `off`, `on` (let voice replies finish; experimental) | `off` |
| `video_fps` | `30`, `60` (smoother, more Wi-Fi traffic; experimental) | `30` |
| `crash_log` | `off`, `on` (see [Problems](#problems)) | `off` |

3. Park, start the car and wait two minutes. Keep the car on until the install is done.
4. Insert the stick and choose **INSTALL**. (**RUN ONCE** starts the mod for one
   drive without installing anything.)
5. When the screen says it is installed, swap the stick for the dongle and restart
   the headunit.

## Use

Start the car with the dongle plugged in and the phone's Bluetooth and Wi-Fi on.
On the first drive after INSTALL, Android Auto appears about two to two and a half
minutes later. After that it takes a little over a minute (1:08 when I last timed it), and
about 20 seconds after a short stop. Bluetooth may drop for a moment while the mod starts,
so leave the phone alone until the picture is there. See
[Why it takes this long](#why-it-takes-this-long).

- **To skip it for a drive:** unplug the dongle before you start the car.
- **To stop it during a drive:** unplug the dongle. Plug it back in to start again.
- **To change settings:** edit `settings.txt` on the stick and choose **INSTALL** again.
- **To update:** put the new version on the stick, unplug the dongle, wait a few minutes
  for the mod to stop and choose **INSTALL**. You do not need to uninstall first.

### Why it takes this long

Most of it is the car's own computer starting up. Roughly:

1. **Mazda Connect starts: about 40 seconds.** Before that, the USB port, the firewall and
   Bluetooth are not ready.
2. **The dongle's Wi-Fi network starts: about 10 seconds.** Meanwhile the mod hands Mazda's
   Android Auto and Bluetooth services what they need for a wireless connection.
3. **The phone connects: about 15 seconds.** It gets the Wi-Fi details over Bluetooth,
   joins the car's network and starts Android Auto.

The first drive after INSTALL takes longer, because the mod still has to restart both Mazda
services. After one good drive it can prepare them before Mazda starts them.

I'm still working on making this faster.

## Uninstall

1. Park, start the car, wait two minutes and unplug the dongle.
2. Insert the stick and choose **UNINSTALL**.
3. When the screen says it is removed, restart the headunit.

This restores the two original startup files, checks them, and deletes the mod and its Wi-Fi
password from the car. The stick keeps its own copy of the password in the `.cred` file. If
another mod has added lines to one of the two startup files, that file is left as it is, and
the screen says so. Uninstall before a Mazda software update, a dealer visit or
selling the car. A factory reset may not remove the mod.

## Safety

- Install and uninstall while parked. Do not turn the car off during either.
- The mod changes two system files that run at startup. As with any such change, a fault
  could stop the head unit from starting normally. There is no proven way to recover
  one that no longer starts.
- It starts only if the firmware, its own files and the dongle all check out. After
  repeated failed starts it turns itself off.
- `touch = driving` lifts Mazda's touch lockout for **the whole screen**, menus
  included, while Android Auto is connected. **This is the default.** To keep the
  lockout, set `touch = parked` or `off` before you install. Local law may restrict
  using a touchscreen while driving. That is your responsibility.
- Wired Android Auto and USB media are unavailable while the dongle uses the port.
- If anything looks wrong, park, unplug the dongle and restart the car. Without the
  dongle the mod does nothing.
- No warranty. You use it at your own risk.

## Problems

| You see | Try |
|---|---|
| No dialog | Files must be at the top of the stick, `.up` file included, and its name must end in `sh $I).up`. If not, extract the ZIP again on a computer. Remove other USB storage. |
| "Requires firmware..." | Your version is not supported. |
| "settings.txt line N not understood" | Fix that line. The default was used, except for `touch`, which stays off. |
| Android Auto does not appear | Wait three minutes: after a failed start the mod waits longer. Check that the dongle is pushed in and has a supported chip, and that the phone's Bluetooth and Wi-Fi are on. |
| It still does not appear | The mod may have turned itself off. Choose **INSTALL** again. |
| Android Auto appears, then disconnects | Give it a minute to reconnect. If it does not, turn the phone's Bluetooth off and on. |
| The connection is unstable | Set `wifi_band = 2.4`. |
| The session ended after the dongle came loose | Push the dongle in firmly and give it two or three minutes. If nothing happens, restart the car. |
| Sound but a black screen | Wait 30 seconds, then turn the phone's Bluetooth off and on. If that does not help, restart the car. Please report it in an issue. |
| Sound lags behind a video or lyrics on the phone | Known issue, cause not found yet. |
| Music stays silent after a Gemini question | Restart the car. |
| The head unit restarts during a session | Set `crash_log = on`. If it happens again, choose **SAVE LOGS** and attach the newest file in `logs` to an issue. |

The mod keeps logs small and writes none when the car has less than 50 MB free.
To copy the logs to the stick, insert it and choose **SAVE LOGS**. Read them before you
share them.
**Never share the `.cred` files:** they hold your Wi-Fi names and passwords.

## FAQ

### Can I get wireless Android Auto in my Mazda?

Yes, if your car has Mazda Connect with firmware 74.00.324A (**Settings > System >
About**). This mod adds it with a USB Wi-Fi dongle and Mazda's own Android Auto
service. See [What you need](#what-you-need).

### Which Mazda models work?

Any Mazda with first-generation Mazda Connect on firmware 74.00.324A should work, for
example the CX-5, Mazda3, Mazda6, CX-3, CX-9 and MX-5 Miata. It has only been run on a
2016 CX-5. If you try it in another car, please open an issue and say how it went.
The newer Mazda Connect in the 2019 Mazda3 and later models is a different system and
does not work.

### Do I need a wireless Android Auto adapter?

No. Adapters such as AAWireless or the Motorola MA1 sit between the phone and the car.
This mod needs only a plain USB Wi-Fi dongle with a Realtek RTL8811AU or RTL8821AU chip.
The car itself runs the Wi-Fi network.

### Does it do Apple CarPlay?

No. Only Android Auto.

### Can I undo it?

Yes. **UNINSTALL** puts the two original system files back and deletes the mod. See
[Uninstall](#uninstall).

### Does it work outside the United States?

The dongle uses US Wi-Fi channels, so the mod is for use in the United States.

### How is it different from Mazda Open Connect?

[Mazda Open Connect](https://github.com/aeharding/open-connect) is a separate project
by aeharding. It needs no dongle, but it was archived on 12 December 2026 and is no
longer updated. This mod is still maintained, runs day to day in my car and gets
regular [releases](https://github.com/Austin-Metke/wireless-android-auto-mod/releases).

### Can I use it together with Mazda Open Connect?

Yes. Open Connect does wireless Android Auto on the car's built-in Wi-Fi, this mod on the
dongle, and the dongle decides:

- **Dongle plugged in:** this mod runs, on the dongle's 5 GHz Wi-Fi.
- **No dongle:** Open Connect runs, on the built-in Wi-Fi, if its **Wireless Android Auto**
  is on. This mod does nothing.

Best plug it in or leave it out before you start the car. You can also change during a
drive: Android Auto stops and then comes back the other way. After you pull the dongle that
takes about three minutes, because the mod first waits two minutes in case it comes back. The
first drive after INSTALL starts on the built-in Wi-Fi and then changes to the dongle.

This was tested on a simulated car with Open Connect 0.3.0-dev.40, not in a real one yet.
With Open Connect's **Wireless CarPlay** on it should work too, but that is the least tested.

- **Touch:** when Open Connect's **Android Auto touchscreen** is on (its default), it
  handles touch, and its settings decide when touch works. `touch` in `settings.txt` then
  does nothing. Turn it off there to use this mod's setting.
- **Unplug the dongle, wait a few minutes and only then** install, update or change the
  settings of Open Connect. It checks car files that this mod covers while it runs, and
  refuses if it finds the mod's version.
- **Use two USB sticks.** Both mods start from files at the top of the stick.
- You can install and remove them in any order.

## How it works

Mazda's own Android Auto service already supports Wi-Fi sessions. The mod loads a
driver for the dongle, starts a private WPA2 network on it, tells the phone about
that network over Bluetooth, and starts a session through a small wrapper library.

The installer copies the mod to the car's data partition and adds a short starter to two
startup scripts that are empty from the factory, `/jci/scripts/stage_gap2.sh` and
`/jci/scripts/stage_2.sh`. No other system file is changed. The driver, network and
wrapper run from memory.

The dongle's network accepts only what Android Auto needs: a network address request and
the Android Auto connection itself. Everything else from it is refused.

To build it, see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Credits and licence

- [TouchTune](https://github.com/Miatafy/TouchTune) by Miatafy: the USB launcher, unmodified (GPL-3.0-or-later)
- [WirelessAndroidAutoDongle](https://github.com/nisargjhaveri/WirelessAndroidAutoDongle) by nisargjhaveri: the handshake protocol (GPL-3.0-or-later)
- [8821au-20210708](https://github.com/morrownr/8821au-20210708): the dongle driver (GPL-2.0)

The mod is GPL-3.0-or-later ([LICENSE](LICENSE)). The driver is a separate GPL-2.0
module ([driver/GPL-2.0.txt](driver/GPL-2.0.txt)). See [NOTICE](NOTICE). No Mazda
software is included.
