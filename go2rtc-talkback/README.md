# go2rtc-talkback

Upstream [go2rtc](https://github.com/AlexxIT/go2rtc) **v1.9.15** plus a patch
that adds **two-way audio** to go2rtc's HomeKit client:

- AAC-ELD **backchannel** (16 kHz mono, via libfdk-aac) over the existing
  HomeKit streaming session;
- `POST /api/stream?dst=<stream>&backchannel=1` with a WAV body (PCM s16le,
  16 kHz, mono, chunked) to push talk audio;
- latency cap (audio > 120 ms ahead of real time is dropped), correct AAC-ELD
  packet time (30 ms at 16 kHz), 10 s no-RTP deadline (the G4 pauses video
  briefly on a ring), clean session end on shutdown, diagnostics
  (`GET /api/talkback/log?msg=…`);
- `cmd/wavpush`: a test client (tone or silence).

The same patch is used in the
[E1 repo](https://github.com/timohissink/aqara-e1-homekit-to-onvif-rtsp/tree/main/go2rtc-talkback).

## Build

```bash
# Debian/Ubuntu (non-free enabled): apt install git golang build-essential libfdk-aac-dev
./build.sh
# custom libfdk-aac prefix:
CGO_CFLAGS="-I/opt/fdk/include" CGO_LDFLAGS="-L/opt/fdk/lib" ./build.sh
```

Output: `out/go2rtc-talkback`, `out/wavpush`. The script clones go2rtc
v1.9.15, applies the patch, builds and runs the AAC-ELD encoder test.

## Install (systemd)

```bash
useradd --system --home /var/lib/go2rtc-talkback --create-home --shell /usr/sbin/nologin go2rtc
install -d -m 755 /opt/go2rtc-talkback
install -m 755 out/go2rtc-talkback out/wavpush /opt/go2rtc-talkback/
install -d -m 750 -o root -g go2rtc /etc/go2rtc-talkback
install -m 640 -o root -g go2rtc go2rtc.yaml.example /etc/go2rtc-talkback/go2rtc.yaml
$EDITOR /etc/go2rtc-talkback/go2rtc.yaml          # credentials + homekit:// URL
install -m 644 go2rtc-talkback.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now go2rtc-talkback
journalctl -u go2rtc-talkback -f
```

## Test without making noise

```bash
printf 'api_username=%s\napi_password=%s\n' '<TALKBACK_API_USER>' '<TALKBACK_API_PASSWORD>' > ~/.tb && chmod 600 ~/.tb
/opt/go2rtc-talkback/wavpush -url http://<TALKBACK_HOST>:11984 -dst g4 -amp 0 -cred-file ~/.tb   # silence
journalctl -u go2rtc-talkback | grep backchannel
```

## License

The patch modifies go2rtc (MIT, © Alexey Khit). libfdk-aac is **not**
included; it is under the Fraunhofer FDK AAC license. Check that license
before redistributing a binary that links it.
