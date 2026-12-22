# Changelog

## 1.2.0 (not driven yet)
- Only the mod's own files are copied into the car's memory.
- Ethernet SSH accepts only the key on your own stick. Older test builds replaced
  it with the developer's key.
- Driver rebuilt from a neutral path. Full licence texts in the download.

## 1.1.4 (not driven yet)
- 5 GHz: the dongle now uses its own US channel plan. The car's kernel rules
  forbid a 5 GHz access point.
- Optional crash log that survives a restart of the head unit.

## 1.1.3 (driven 2026-12-22, two runs)
- Touch in Android Auto, parked or driving. Off by default.
- `settings.txt` replaces the empty flag files.
- Result: worked well, touch worked while parked, Wi-Fi fell back to 2.4 GHz, and
  the head unit restarted once.

## 1.1.2
- A session lasts for the drive instead of five minutes.

## 1.1.1
- Repeats the video request when a reconnected session has no picture.

## 1.1.0 (driven 2026-12-21)
- Wi-Fi moved from the car's internal radio to a USB dongle.
