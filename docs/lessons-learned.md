# Lessons learned (G4)

Short notes from getting this stable. Times are what we measured on our setup.

## Picture and aspect ratio

- The G4 offers (among others) 1920x1080, 1280x720, 640x360 and **640x480**.
  go2rtc's HomeKit client does not scale; it picks the largest native mode
  within `#maxwidth/#maxheight`. With 640x480 Apple Home (which asks for
  1280x720 / 640x360) shows a **squashed** picture. Use `#maxheight=360`.
- The HA `homekit_controller` camera entity is 4:3-ish in cards. Use a Generic
  Camera on the go2rtc stream for a 16:9 live view.

## Live start

- A live view on a libx264 transcode waits for the transcode's first keyframe,
  which only comes after the next **source** keyframe (G4: every ~5 s). We
  measured 7.8–8.0 s to the first frame on the transcode vs 2.6 s on the raw
  stream. Live view therefore uses the raw stream.
- With the Scrypted prebuffer on the raw stream, Apple Home live view opens
  in ~0.4 s and snapshots in ~1 s (was 2.8–7.9 s or timeouts).
- A smaller ffmpeg probe (`-analyzeduration 1000000 -probesize 100000`) did
  **not** help; the keyframe wait dominates.

## HKSV

- Scrypted cuts recordings at keyframes. ~0.4 s keyframes -> ~38 fragments of
  ~0.4 s per 15 s clip -> black flicker. Exactly 4 s keyframes
  (`-force_key_frames expr:gte(t,n_forced*4)`) -> 5 clean fragments per 20 s.
- Recording from a transcode that is **not** prebuffered starts ~8 s late
  (empty start of ring clips). Prebuffer the recording stream too.
- Audio: the G4 sends AAC-ELD 16 kHz, but go2rtc's HomeKit source signals
  24 kHz, and ELD frames are 480 samples instead of the 1024 the mp4/HKSV
  timing assumes. Passed through unchanged, HKSV clips sound ~1.5x too fast
  and high-pitched. Transcode the recording stream's audio to AAC-LC 16 kHz
  (`ffmpeg:doorbell_src#audio=aac/16000`).

## Ring and motion

- The ring comes to HA as an `event` entity whose state is the timestamp of the
  last press. Treat every new timestamp as one ring; ignore old timestamps and
  transitions from `unavailable` (otherwise an HA restart "rings").
- A websocket in a Scrypted script can die silently. Ping it, reconnect when
  silent, resync motion via REST, and publish a status entity so you notice.
  Never fire a ring from a resync (a late ring is worse than a missed one).

## Talk

- Talk must use the session that is already streaming. The patch adds the
  backchannel to that session; Scrypted pushes WAV to go2rtc-talkback.
- The G4 pauses video briefly when someone rings. Upstream go2rtc ends a
  HomeKit session after 5 s without RTP, which killed the talk session right
  when it was needed. 10 s fixed it; the Intercom script also re-pushes if the
  push ends while you are still talking.
- Ending the HomeKit stream session properly on shutdown makes the G4
  available again ~10 s after a restart of go2rtc-talkback (instead of ~2 min).

## Stability

- 2.4 GHz matters. An automatic channel change by the Wi-Fi controller put the
  doorbell on a channel with ~90–99 % utilisation; the G4 then stopped sending
  video over HAP (ring and motion events still arrived) and needed a power
  cycle. Use a fixed, quiet channel.
- While the G4 delivers no video, a prebuffer makes go2rtc reconnect every
  ~12 s. If the G4 hangs repeatedly, switch the prebuffer off (on-demand) until
  the Wi-Fi is fixed.
- After a G4 reboot its HAP port changes; go2rtc finds it via mDNS if the host
  receives mDNS.
