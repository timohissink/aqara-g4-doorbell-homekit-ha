# Home Assistant: 16:9 live camera for the G4

The `homekit_controller` camera entity of the G4 gives snapshots only (and in
our dashboards it showed a squashed 4:3 picture). Add a **Generic Camera** that
reads the go2rtc stream instead:

**Settings > Devices & services > Add integration > Generic Camera**

| Field | Value |
|---|---|
| Still image URL | `http://127.0.0.1:1984/api/frame.jpeg?src=doorbell_src` |
| Stream source | `rtsp://127.0.0.1:8554/doorbell_src?video` |
| RTSP transport | TCP |
| Authentication | basic (no login needed on loopback) |
| Frame rate (still) | 2 |
| Verify SSL | off |

Then open the new entity (e.g. `camera.doorbell_live`) > **Settings** (cog) >
enable **Preload stream**. This keeps the stream warm, which matters most for
remote viewing: without a TURN relay WebRTC usually fails from outside your
network and the frontend falls back to HLS, which is slow to start unless the
stream is preloaded.

In picture cards set the aspect ratio to 16:9 (`aspect_ratio: 16:9` or CSS
`aspect-ratio: 16/9`).

Keep the original `homekit_controller` device: it provides the doorbell
`event` entity (ring) and the motion `binary_sensor`.

Measured (our setup): snapshot 640x360, WebRTC live view shown as 16:9, local
first frame ~9 s (the raw G4 stream has a keyframe only every ~5 s; we did not
add a short-GOP live transcode for the G4), remote HLS playlist ready in
~0.5 s and first segment in ~1.1 s with Preload stream.
