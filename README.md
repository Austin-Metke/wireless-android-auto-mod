# Wireless Android Auto Mod for Mazda Connect

Android Auto over Wi-Fi on a Mazda Connect head unit with firmware 74.00.324A.
A USB stick starts it and a small USB Wi-Fi dongle carries the connection.
Restarting the car undoes everything.

Independent project. Not affiliated with Mazda, Google or TouchTune.

## Status

**Version 1.2.0. Test version, tried in one car.** 1.2.0 itself has not been
driven yet; see [CHANGELOG.md](CHANGELOG.md) for what has.

- Works in the car: wireless video and sound, and touch while parked (1.1.3).
- Not confirmed yet: 5 GHz, touch while driving, and drives over an hour.
- You start it from the stick each time you start the car.
- **United States only for now.** The dongle uses US Wi-Fi channels.

## What you need

| Item | Details |
|---|---|
| Car | Mazda Connect, firmware 74.00.324A (**Settings > System > About**). The mod stops on other versions, or if the system files it uses are not stock. |
| Phone | Android with Android Auto, already paired with the car |
| Dongle | USB Wi-Fi with a Realtek RTL8811AU or RTL8821AU chip. No other chip works. |
| USB stick | FAT32, MBR |

The stick and the dongle take turns in the same USB port.

## Set up

1. Extract the ZIP straight onto the stick, not into a folder. Include the oddly
   named `.up` file: it starts the mod. Never type its name into a terminal.
2. On the phone, open Android Auto's developer settings and set the audio codec
   to **PCM**.
3. If you like, change `settings.txt`:

| Setting | Values | Default |
|---|---|---|
| `wifi_band` | `5` or `2.4` | `5` |
| `touch` | `off`, `parked`, `driving` | `off` |
| `ethernet_ssh` | `off`, `on` (troubleshooting) | `off` |
| `crash_log` | `off`, `on` (see below) | `off` |

## Use

1. Park, start the car and wait two minutes. Turn on the phone's Bluetooth and
   Wi-Fi, and unplug USB phones.
2. Insert the stick and choose **RUN**.
3. When asked, swap the stick for the dongle. Android Auto then connects by itself.
4. **To stop:** park, unplug the dongle, wait for the message, then plug the stick
   back in. Turn the car off once the screen says the results are saved.

You can also just turn the car off. You only lose that session's logs.

## Safety

- Set it up while parked.
- `touch = driving` lifts Mazda's touch lockout for **the whole screen**, menus
  included, while a session runs. It is off by default. Local law may restrict
  using a touchscreen while driving. That is your responsibility.
- Wired Android Auto is unavailable during a session.
- If anything looks wrong, park and turn the car off and on.
- No warranty. You use it at your own risk.

## Known issues

- **The head unit restarted once**, after a question to Gemini. The cause is
  unknown. If it happens to you, set `crash_log = on`: a small log then survives on
  the car and is moved to the stick as `CRASH-1.txt` at the next start.
- **Music may stay silent after a Gemini question.** Not explained yet.
- If the dongle loses contact for a moment, the session ends after about five
  minutes. Push it in firmly.
- Taps in Android Auto might also reach the Mazda menu behind it.

## Problems

| You see | Try |
|---|---|
| No dialog | Files must be at the top of the stick, `.up` file included. Remove other USB storage. |
| "Requires firmware..." | Your version is not supported. |
| "settings.txt line N not understood" | Fix that line. The default was used. |
| "The Wi-Fi dongle driver did not load" | Turn the car off and on, and try again. |
| "No Wi-Fi dongle appeared" | Check the dongle's chip. |
| "The phone did not reach the car over Wi-Fi" | Check the phone's Wi-Fi, then try `wifi_band = 2.4`. |

Logs are in `WAA-STEP5C-RUN<n>` on the stick. Read them before you share them.
**Never share the `.cred` files:** they hold your Wi-Fi names and passwords.

## How it works

Mazda's own Android Auto service already supports Wi-Fi sessions. The mod loads a
driver for the dongle, starts a private WPA2 network on it, tells the phone about
that network over Bluetooth, and starts a session through a small wrapper library.
All of it lives in memory. The only thing it can store on the car is the optional
crash log.

To build it, see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Credits and licence

- [TouchTune](https://github.com/Miatafy/TouchTune) by Miatafy: the USB launcher, unmodified (GPL-3.0-or-later)
- [WirelessAndroidAutoDongle](https://github.com/nisargjhaveri/WirelessAndroidAutoDongle) by nisargjhaveri: the handshake protocol (GPL-3.0-or-later)
- [8821au-20210708](https://github.com/morrownr/8821au-20210708): the dongle driver (GPL-2.0)

The mod is GPL-3.0-or-later ([LICENSE](LICENSE)). The driver is a separate GPL-2.0
module ([driver/GPL-2.0.txt](driver/GPL-2.0.txt)). See [NOTICE](NOTICE). No Mazda
software is included.
