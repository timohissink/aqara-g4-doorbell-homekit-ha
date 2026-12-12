# Aqara G4 video doorbell in Home Assistant **and** Apple Home (HKSV, ring, motion, two-way talk)

Run an **Aqara Video Doorbell G4** through Home Assistant and still have the
full Apple Home experience: live view, **ring notifications**, **motion**,
**HomeKit Secure Video recordings** and **two-way talk**, all from **one**
HomeKit session to the doorbell. Home Assistant gets a proper **16:9 live
camera** that starts fast, also remotely.

> Companion of [aqara-e1-homekit-to-onvif-rtsp](https://github.com/timohissink/aqara-e1-homekit-to-onvif-rtsp)
> (Aqara E1 cameras -> UniFi Protect / Apple Home, with the same two-way audio).

## Status

Only what is marked *verified* runs on our own setup and has been checked in
practice. Nothing here is affiliated with Aqara or Apple.

| Feature | Status |
|---|---|
| Live view in Apple Home (640x360, 16:9, not squashed) | **verified** |
| Ring notification in Apple Home (doorbell press) | **verified** |
| Motion -> Apple Home (motion notifications / HKSV trigger) | **verified** |
| Two-way talk from the Home app (you are heard on the G4) | **verified** |
| HKSV clips with audio in sync at normal speed (AAC-LC 16 kHz) | **verified** on the stream level (2026-12-12): ~10 s capture, video 9.85 s / audio 9.79 s, AAC-LC 16 kHz |
| HKSV clips without black flicker (4 s keyframes) | **verified** on the stream/fragment level (5 clean ~4 s fragments per 20 s clip); everyday use since 2026-11-21 |
| Fast Apple Home live start (continuous prebuffer) | **verified**, running since 2026-11-21; long-term stability not yet proven |
| Home Assistant 16:9 live camera + Preload stream (local and remote/HLS) | **verified** |
| Talk from the Home Assistant UI | not implemented |
| Aqara app / cloud features, chime settings | not covered, not tested |
| UniFi Protect for the G4 | not part of this setup |

## Architecture

```mermaid
flowchart LR
  G4["Aqara G4<br/>doorbell (Wi-Fi)"]
  subgraph LXC["LXC / small Linux host"]
    TB["go2rtc-talkback<br/>(patched go2rtc 1.9.15)<br/>stream g4: 640x360 @ 500k<br/>RTSP :18554 · API :11984 · SRTP udp :18443"]
  end
  subgraph HA["Home Assistant OS"]
    HKC["homekit_controller<br/>ring event + motion sensor"]
    G2R["go2rtc add-on<br/>doorbell_src (raw, live)<br/>doorbell (h264hksv, 4 s keyframes)"]
    GEN["Generic Camera<br/>camera.doorbell_live (16:9,<br/>Preload stream)"]
    subgraph SCR["Scrypted add-on"]
      CAM["RTSP camera, type Doorbell<br/>Stream 1 = doorbell_src (live)<br/>Stream 2 = doorbell (HKSV)<br/>prebuffer both"]
      SYNC["ha-doorbell-sync script"]
      DUM["dummy switches<br/>button (reset 3 s) / motion"]
      IC["Intercom script"]
    end
  end
  AH["Apple Home<br/>live · ring · motion · HKSV · talk"]

  G4 -- "HomeKit (HAP) events" --> HKC
  G4 -- "HomeKit video+audio (SRTP), ONE session" --> TB
  TB -- "talk audio (AAC-ELD), same session" --> G4
  TB -- "RTSP g4" --> G2R
  G2R --> CAM
  G2R --> GEN
  HKC -- "websocket (Supervisor)" --> SYNC --> DUM --> CAM
  CAM -- "HomeKit Video Doorbell<br/>(standalone accessory)" --> AH
  AH -- "talk (Opus)" --> IC
  IC -- "WAV 16 kHz → POST /api/stream?dst=g4&backchannel=1" --> TB
```

Why it is built like this:

- **One HomeKit video session to the G4.** Every extra session is extra load
  on a small Wi-Fi device, and talk must use the session that is already
  streaming. go2rtc-talkback is the only video client; everyone else
  (Scrypted, HA, the HKSV transcode) reads from go2rtc.
- **Home Assistant stays paired** (`homekit_controller`) and delivers the
  **ring** and **motion** events. go2rtc-talkback reuses that same pairing, so
  the doorbell is paired only once.
- **Scrypted** turns the RTSP stream back into a HomeKit **Video Doorbell**
  for Apple Home, with ring/motion from Home Assistant via a small script and
  talk via the go2rtc-talkback patch.
- **Two streams**: raw for live view (fast, low CPU) and a 4 s-keyframe
  transcode for HKSV recording (HomeKit wants ~4 s fragments).

## Tested with

| Component | Version |
|---|---|
| Aqara Video Doorbell G4 | HomeKit firmware, paired to Home Assistant (`homekit_controller`) |
| Home Assistant OS | 2026.11 |
| go2rtc add-on | 1.9.15 |
| go2rtc-talkback | go2rtc v1.9.15 + [`go2rtc-talkback/`](go2rtc-talkback/) patch, libfdk-aac 2.0.3 |
| Scrypted add-on | plugins RTSP Camera, Rebroadcast, Snapshot, HomeKit, Dummy Switch (WebRTC optional) |
| Host for go2rtc-talkback | Proxmox VE 9 LXC, Debian 13 (any Linux works) |
| Apple Home | with a home hub (Apple TV / HomePod) for HKSV, notifications and remote |

## Requirements

- Home Assistant OS (or Supervised) with the **go2rtc** and **Scrypted** add-ons.
  The sync script uses the Supervisor API, so Scrypted must run as the add-on.
- A small Linux host or container for go2rtc-talkback on the same network as
  the G4 (it needs mDNS from the doorbell's network).
- To build go2rtc-talkback: Go, a C compiler, **libfdk-aac** (Debian: non-free
  `libfdk-aac-dev`).
- An Apple **home hub** for HKSV, notifications and remote access.
- Recommended: a **fixed IP** for the G4 and decent 2.4 GHz Wi-Fi.

## Step-by-step

Replace every `<PLACEHOLDER>`. Never commit files with real values (see
[`.gitignore`](.gitignore)).

### 1. Pair the G4 with Home Assistant

1. If the G4 is in Apple Home, remove it there first (one HomeKit owner).
2. HA > **Settings > Devices & services**: the G4 is discovered as a
   **HomeKit Device**. Pair it with the 8-digit code from the doorbell or its
   box. Keep that code private.
3. Note the **config entry title** (e.g. `Doorbell Repeater-XXXX`) and the
   entities: `event.<g4>_video_doorbell` (ring), `binary_sensor.<g4>_motion_sensor`.

### 2. Get the doorbell's homekit:// URL

Temporarily add to HA's go2rtc (`/config/go2rtc.yaml`):

```yaml
streams:
  doorbell_src:
    - hass:<G4_CONFIG_ENTRY_TITLE>#maxwidth=640#maxheight=360#bitrate=500K
```

Open the go2rtc web UI (or `GET /api/streams` with the API login), start the
stream once, and copy the producer URL `homekit://<ip>:<port>?client_id=…&client_private=…&device_id=…&device_public=…`.
It contains the pairing keys: **treat it like a password**.

### 3. Build and run go2rtc-talkback

See [`go2rtc-talkback/README.md`](go2rtc-talkback/README.md): `./build.sh`,
install the binary and the systemd unit, and put the URL from step 2 into
`/etc/go2rtc-talkback/go2rtc.yaml` as stream `g4`
([template](go2rtc-talkback/go2rtc.yaml.example)):

```yaml
streams:
  g4: "homekit://<G4_URL_FROM_HA_GO2RTC>#maxwidth=640#maxheight=360#bitrate=500K"
```

Firewall on that host: G4 -> udp 18443 (SRTP), HA -> tcp 18554 (RTSP) and
tcp 11984 (talk API), mDNS (udp 5353) from your LAN/reflector.

### 4. Home Assistant go2rtc: raw + HKSV stream

Replace the temporary `hass:` stream ([full example](home-assistant/go2rtc.yaml.example)):

```yaml
ffmpeg:
  h264hksv: "-c:v libx264 -g 80 -keyint_min 80 -sc_threshold 0 -force_key_frames expr:gte(t,n_forced*4) -bf 0 -profile:v main -level:v 4.0 -preset:v superfast -tune:v zerolatency -threads:v 1 -pix_fmt:v yuv420p -b:v 1000k -maxrate 1500k -bufsize 3000k"
streams:
  doorbell_src:
    - rtsp://<TALKBACK_RTSP_USER>:<TALKBACK_RTSP_PASSWORD>@<TALKBACK_HOST>:18554/g4
  doorbell:
    - ffmpeg:doorbell_src#video=h264hksv
    - ffmpeg:doorbell_src#audio=aac/16000
```

The audio is re-encoded to AAC-LC 16 kHz on purpose. Passing the G4's AAC-ELD
audio through unchanged makes the sound in HKSV recordings play too fast and
too high (see [Recorded audio sounds sped up / high-pitched](#recorded-audio-sounds-sped-up--high-pitched)).

Restart the add-on and check: `doorbell_src` = 640x360, `doorbell` = keyframe
exactly every 4 s (`ffprobe -show_frames … | grep key_frame=1`).

### 5. Home Assistant: 16:9 live camera

Add a **Generic Camera** on `doorbell_src` and enable **Preload stream**:
[`home-assistant/generic-camera.md`](home-assistant/generic-camera.md).

### 6. Scrypted: doorbell for Apple Home

Full walkthrough: [`docs/scrypted-setup.md`](docs/scrypted-setup.md). In short:

1. Two **Dummy Switches**: doorbell button (sensor type *Binary Sensor*,
   auto-reset **3 s**) and motion (sensor type *Motion Sensor*, no reset).
2. **RTSP Camera**, type **Doorbell**, two URLs:
   `rtsp://127.0.0.1:8554/doorbell_src?video&audio` (Stream 1) and
   `rtsp://127.0.0.1:8554/doorbell?video&audio` (Stream 2).
3. Rebroadcast: prebuffer **Stream 1 + Stream 2**; live/remote/low-res =
   Stream 1; local + remote **recording = Stream 2**.
4. Snapshot URL `http://127.0.0.1:1984/api/frame.jpeg?src=doorbell_src`.
5. Extensions: Custom Motion Sensor (-> motion dummy), Custom Doorbell Button
   (-> button dummy), the Intercom script, **HomeKit last**.
6. HomeKit: **standalone accessory**, pair it in the Home app with the code
   Scrypted shows (keep it private). Enable recording in the Home app.
7. Scripts: [`scrypted/ha-doorbell-sync.js`](scrypted/ha-doorbell-sync.js)
   (ring + motion from HA) and
   [`scrypted/intercom-go2rtc.ts`](scrypted/intercom-go2rtc.ts) (talk).
   Reload the HomeKit plugin after adding the Intercom extension.

### 7. Verify

- Press the doorbell: HA `event.<g4>_video_doorbell` changes, the Scrypted
  button dummy turns on for 3 s, the Home app notifies.
- `sensor.scrypted_ha_sync` in HA is `ok` with `missed_rings: 0`.
- Walk in front of the door: motion in HA and in the Home app; an HKSV clip
  appears and plays without black flicker.
- Talk in the Home app: you are heard at the door; go2rtc-talkback logs
  `backchannel push dst=g4`.
- HA: `camera.doorbell_live` opens as 16:9, locally and remotely.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Picture **squashed / stretched** in Apple Home or HA | The G4 was asked for 640x480 (4:3); Apple Home requests 16:9 (1280x720 / 640x360) and stretches; the HA homekit camera entity is 4:3 too | `#maxwidth=640#maxheight=360` on the `g4` stream; in HA use the Generic Camera on `doorbell_src` (16:9) |
| **HKSV clips flicker** black/picture | Recording from a stream with ~0.4 s keyframes: Scrypted makes a fragment per keyframe, HomeKit expects ~4 s | Recording stream with `h264hksv` (keyframe exactly every 4 s); Scrypted recording = Stream 2; check *Detected Keyframe Interval* ≈ 4 |
| Apple Home live view **slow (6–8 s)**, "No response", old snapshot, empty ring clips | Live view on a libx264 transcode that waits a full source GOP (G4 keyframe ~5 s), no prebuffer | Live view from the raw `doorbell_src` (Stream 1), **prebuffer both streams**, snapshot from go2rtc. Measured: Scrypted snapshot 7.9 s -> 0.9–1.3 s, stream open 2.0 s -> 0.35–0.43 s |
| HA live view slow to start | Raw G4 GOP ~5 s; no preload | **Preload stream** on the Generic Camera (remote HLS then ~1 s). A smaller ffmpeg probe (`-analyzeduration/-probesize`) made **no** difference for us |
| No ring notification in Apple Home, HA shows the ring | The sync script's HA websocket died silently (we saw it after redeploying another Scrypted script) | Use the watchdog version ([`ha-doorbell-sync.js`](scrypted/ha-doorbell-sync.js)); check `sensor.scrypted_ha_sync`; restart the script |
| Ring dummy changes but the camera never rings | Custom Doorbell Button registers its listener only when the extension is created | Disable and re-enable the extension on the camera after changing the dummy |
| No talk button | Intercom extension missing, or HomeKit plugin not reloaded | Enable the Intercom script on the camera, reload the HomeKit plugin |
| Talk stops when someone rings | The G4 pauses video for a moment on a ring; upstream go2rtc ends the session after 5 s without RTP | Patched go2rtc-talkback uses 10 s; the Intercom script re-pushes automatically |
| **Privacy Mode** / no picture in the Home app, `no RTP for 10s` in go2rtc-talkback | The G4 stopped sending video over HAP (we saw it after heavy 2.4 GHz interference), sometimes it hangs | Power-cycle the G4. Fix Wi-Fi (fixed, quiet channel). If it keeps hanging, temporarily turn the Scrypted prebuffer off (on-demand only) so the G4 is not reconnected every ~12 s |
| No picture after the G4 rebooted | New HAP port; go2rtc-talkback gets no mDNS | Allow mDNS (udp 5353) to the talkback host |
| go2rtc-talkback `active` after boot but ports closed | Bind race when `listen` uses a specific IP | Restart the service, or listen on all interfaces (as in the template) |

### Recorded audio sounds sped up / high-pitched

**Symptom.** In HomeKit Secure Video recordings of the doorbell the audio is
out of sync with the picture, and voices sound high-pitched, as if everything
is played back about **1.5x too fast**.

**Cause.** Over HomeKit the G4 (and the Aqara E1) send **AAC-ELD at 16 kHz**,
but go2rtc's HomeKit source writes the AudioSpecificConfig as **24 kHz**
(hardcoded). On top of that, AAC-ELD frames are **480 samples** (30 ms), while
the timing in the mp4/HKSV recording assumes **1024-sample** frames. When the
HKSV stream passes that audio through unchanged
(`- rtsp://127.0.0.1:8554/doorbell_src?audio`), the recording gets audio that
runs too fast.

**Fix.** In the HKSV-facing stream (`doorbell`), replace the audio passthrough
with an ffmpeg transcode to **AAC-LC at 16 kHz**:

```yaml
  doorbell:
    - ffmpeg:doorbell_src#video=h264hksv
    - ffmpeg:doorbell_src#audio=aac/16000
```

Restart the go2rtc add-on. **Verified** on our setup (2026-12-12): a ~10 s
capture of `doorbell` had video 9.85 s and audio 9.79 s, AAC-LC 16 kHz, in
sync, and Scrypted's prebuffer still detects h264/aac. Only clips recorded
**after** the change are fixed; older clips stay as they were.

More background: [`docs/lessons-learned.md`](docs/lessons-learned.md).

## Known limitations

- Talk works from **Apple Home only**, one talker at a time.
- HA local live start for the G4 is ~9 s (raw stream, 5 s source GOP; no
  short-GOP live transcode for the G4). Remote with preload is fast.
- The HKSV transcode runs continuously (prebuffer), so it costs some CPU on
  the HA host (640x360 libx264 superfast).
- Ring/motion to Apple Home go via HA -> Scrypted script; the added latency
  was not measured.
- Occasional `no RTP` session drops in go2rtc-talkback (a few per day across
  our cameras) recover on their own.
- Only tested with go2rtc 1.9.15 and the versions above.

## Security notes

- The `homekit://` URL (pairing keys), HomeKit setup codes and all
  credentials stay out of git. The go2rtc-talkback config is `root:go2rtc 640`.
- Use separate credentials for HA go2rtc API, HA go2rtc RTSP and
  go2rtc-talkback; never expose the go2rtc APIs to the internet.
- The sync script uses the Supervisor token of the Scrypted add-on; no HA
  long-lived token is stored.
- If you view cameras remotely, put HA behind strong authentication (e.g.
  client certificates or a VPN).

## Repository layout

```
.
├── README.md
├── CHANGELOG.md
├── LICENSE
├── go2rtc-talkback/
│   ├── README.md                             # build + install
│   ├── build.sh                              # clone go2rtc v1.9.15, apply patch, build, test
│   ├── go2rtc-v1.9.15-homekit-talkback.patch # HomeKit AAC-ELD backchannel (two-way audio)
│   ├── go2rtc-talkback.service               # systemd unit
│   └── go2rtc.yaml.example                   # stream g4
├── home-assistant/
│   ├── go2rtc.yaml.example                   # doorbell_src + doorbell (h264hksv)
│   └── generic-camera.md                     # 16:9 live camera + Preload stream
├── scrypted/
│   ├── ha-doorbell-sync.js                   # ring + motion from HA (watchdog)
│   └── intercom-go2rtc.ts                    # talk via go2rtc-talkback
└── docs/
    ├── scrypted-setup.md
    └── lessons-learned.md
```

## Credits

- [AlexxIT/go2rtc](https://github.com/AlexxIT/go2rtc) (MIT): HomeKit client,
  RTSP, transcoding. The patch here modifies it.
- [Scrypted](https://github.com/koush/scrypted): HomeKit re-export, HKSV.
- [Home Assistant `homekit_controller`](https://www.home-assistant.io/integrations/homekit_controller/).
- [Fraunhofer FDK AAC](https://github.com/mstorsjo/fdk-aac) (libfdk-aac):
  AAC-ELD encoder, not included here, own license.

## License

MIT © 2026 Timo Hissink. See [LICENSE](LICENSE).

The patch in `go2rtc-talkback/` modifies go2rtc (MIT, © Alexey Khit). Building it
links libfdk-aac (Fraunhofer FDK AAC license); check that license before you
redistribute a binary.
