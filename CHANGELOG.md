# Changelog

## 2026-12-12

### HA snapshot note

- `home-assistant/generic-camera.md`: short note "Snapshots slow or failing
  with HTTP 500": go2rtc `frame.jpeg` waits for a keyframe and HA aborts the
  snapshot fetch after 10 s. Use a short-GOP stream for the still if one is
  available. The G4 Generic Camera itself is unchanged (`doorbell_src`).

### HKSV audio fix

- HKSV recordings had audio out of sync with high-pitched, ~1.5x sped-up
  voices: the G4 sends AAC-ELD 16 kHz, go2rtc's HomeKit source labels it
  24 kHz, and ELD frames are 480 samples while mp4/HKSV timing assumes 1024.
- `doorbell` (HKSV stream): audio passthrough replaced by
  `ffmpeg:doorbell_src#audio=aac/16000` (AAC-LC 16 kHz). Updated in
  `home-assistant/go2rtc.yaml.example` and the README.
- New troubleshooting section "Recorded audio sounds sped up / high-pitched".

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
