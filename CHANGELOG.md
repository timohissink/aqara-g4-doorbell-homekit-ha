# Changelog

## 2026-11-22 - first public version

- Aqara G4 -> go2rtc-talkback (single HomeKit session) -> Home Assistant go2rtc
  (`doorbell_src` raw live stream, `doorbell` HKSV stream with 4 s keyframes)
  -> Scrypted HomeKit Video Doorbell.
- Ring + motion from Home Assistant into Scrypted (`scrypted/ha-doorbell-sync.js`,
  with watchdog).
- Two-way talk from Apple Home (`go2rtc-talkback/` patch +
  `scrypted/intercom-go2rtc.ts`).
- Home Assistant 16:9 Generic Camera with Preload stream (fast local and
  remote/HLS live view).
- Troubleshooting and lessons learned (squashed 4:3 picture, HKSV flicker,
  slow live start, missed rings, Wi-Fi).
