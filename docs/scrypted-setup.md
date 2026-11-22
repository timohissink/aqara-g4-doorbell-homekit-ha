# Scrypted setup for the G4 (Apple Home: live, ring, motion, HKSV, talk)

Scrypted runs as the Home Assistant add-on (host networking), so it reaches the
HA go2rtc on `127.0.0.1` without RTSP credentials, and the sync script can use
the Supervisor API.

Plugins: **RTSP Camera**, **Rebroadcast** (prebuffer), **Snapshot**,
**HomeKit**, **Dummy Switch**. (WebRTC is optional.)

## 1. Dummy switches (ring + motion from Home Assistant)

Dummy Switch plugin > add two devices:

| Name (example) | Sensor type | Auto-reset |
|---|---|---|
| Doorbell button (HA) | Binary Sensor | **3 s** |
| Doorbell motion (HA) | Motion Sensor | 0 (off) |

Note their Scrypted device ids (the number in the device URL).

## 2. The camera

RTSP Camera plugin > add device, **type: Doorbell**.

| Setting | Value |
|---|---|
| RTSP Stream URL 1 (Stream 1) | `rtsp://127.0.0.1:8554/doorbell_src?video&audio` |
| RTSP Stream URL 2 (Stream 2) | `rtsp://127.0.0.1:8554/doorbell?video&audio` |
| Rebroadcast > Prebuffer streams | **Stream 1, Stream 2** |
| Rebroadcast > Local / Remote / Low resolution stream | Stream 1 |
| Rebroadcast > Local / Remote **recording** stream | **Stream 2** |
| Snapshot > Snapshot URL | `http://127.0.0.1:1984/api/frame.jpeg?src=doorbell_src` |
| Snapshot > Snapshots from Prebuffer | Enabled |
| HomeKit > Standalone accessory | on |
| HomeKit > debug / transcoding options | defaults (no transcoding) |

Why: Stream 1 is the raw G4 stream (fast live view, little CPU); Stream 2 has
a keyframe exactly every 4 s for HKSV. With both in the prebuffer, live view
opens in ~0.4 s, snapshots take ~1 s, and recordings get pre-roll.

Check **Streams > Detected Keyframe Interval**: ~5 s for Stream 1 (the G4
itself), ~4 s for Stream 2.

## 3. Extensions on the camera (order matters)

Enable, in this order (HomeKit last):

1. Rebroadcast, (WebRTC), Snapshot
2. **Custom Motion Sensor** -> select the motion dummy
3. **go2rtc Intercom** (the script from step 5)
4. **Custom Doorbell Button** -> select the button dummy
5. **HomeKit**

The Custom Doorbell Button registers its listener when the extension is
created. If you change its dummy later, disable and re-enable the extension.

## 4. Pair with Apple Home

The HomeKit settings of the camera show a QR code / setup code for the
standalone accessory. Add it in the Home app (Add Accessory). **Never share or
commit that code.** Then, in the Home app, camera settings > **Recording
Options** to turn on HKSV (needs a home hub and iCloud storage).

## 5. Scripts

Scrypted > **Scripts** > new script, paste, save, run:

- [`scrypted/ha-doorbell-sync.js`](../scrypted/ha-doorbell-sync.js): fill in
  `MAP` (motion entity -> motion dummy id) and `RING` (doorbell event entity ->
  button dummy id). It creates `sensor.scrypted_ha_sync` in HA (state `ok`,
  attributes `missed_rings`, `reconnects`, `last_ring`).
- [`scrypted/intercom-go2rtc.ts`](../scrypted/intercom-go2rtc.ts): settings
  `go2rtc-talkback URL` = `http://<TALKBACK_HOST>:11984`, API user/password,
  `Per-device go2rtc stream` = `{"<scrypted id of the doorbell>":"g4"}`,
  optional gain. Then enable it on the camera (step 3).

**Reload the HomeKit plugin** (Plugins > HomeKit > Reload) after adding the
Intercom extension: the plugin only builds accessories at start. The pairing
stays; the accessory just gets Speaker + Microphone.

Scripts share one process. After re-running one script, check that the other
is still healthy (`sensor.scrypted_ha_sync` = `ok`); restart it if not.
