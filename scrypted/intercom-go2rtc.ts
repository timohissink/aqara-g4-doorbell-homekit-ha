// go2rtc Intercom - Scrypted script (MixinProvider)
// Adds the Intercom interface to RTSP cameras/doorbells in Scrypted, so the HomeKit
// plugin exposes a talk button (Speaker + Microphone) in Apple Home.
// Talk audio from the Home app is decoded by Scrypted's ffmpeg to 16 kHz mono PCM (WAV)
// and pushed to the patched go2rtc ("go2rtc-talkback"):
//   POST <url>/api/stream?dst=<stream>&backchannel=1
// go2rtc-talkback encodes AAC-ELD and sends it over its existing HomeKit session to the
// camera speaker. Configure url / username / password / dstMap in the script's settings.
// License: MIT (see LICENSE in the repository).
const http = require('http');
const child_process = require('child_process');

let sessionCounter = 0;
function rlog(cfg: any, msg: string) {
    // diagnostics into the go2rtc-talkback log (GET /api/talkback/log); never includes secrets
    try {
        const u = new URL('/api/talkback/log?msg=' + encodeURIComponent(msg), cfg.url);
        const r = http.request(u, { method: 'GET', auth: `${cfg.username}:${cfg.password}`, timeout: 3000 }, (res: any) => res.resume());
        r.on('error', () => { });
        r.on('timeout', () => r.destroy());
        r.end();
    } catch (e) { }
}

class GoIntercomMixin extends MixinDeviceBase<any> {
    lastStop = 0;
    cp: any;
    req: any;
    tm: any;
    constructor(options: any, public provider: any) {
        super(options);
    }

    // Hot-update: dispatch through the newest loaded script version (globalThis), so re-running
    // this script takes effect without re-creating the mixin chain (and the HomeKit mixin).
    async startIntercom(media: any) {
        const p = (globalThis as any).__goIntercomProto || GoIntercomMixin.prototype;
        return p._start.call(this, media);
    }

    async stopIntercom(reason?: any) {
        const p = (globalThis as any).__goIntercomProto || GoIntercomMixin.prototype;
        return p._stop.call(this, reason);
    }

    async _start(media: any) {
        const t0 = Date.now();
        const tm: any = { at: new Date().toTimeString().slice(0, 8) };
        this.provider.lastTimings = tm;
        this.tm = tm;
        const save = () => { try { this.storage.setItem('lastTimings', JSON.stringify(tm)); } catch (e) { } try { localStorage.setItem('lastTimings', JSON.stringify(tm)); } catch (e) { } };
        const sid = ++sessionCounter;
        const sinceStop = this.lastStop ? Date.now() - this.lastStop : -1;
        await this.stopIntercom('restart');
        const cfg = this.provider.cfg();
        // per-device go2rtc-talkback stream (dstMap setting, JSON {"<scrypted id>": "<stream>"}); fallback cfg.dst
        let dst = cfg.dst;
        try { dst = (JSON.parse(cfg.dstMap || '{}') as any)[this.id] || cfg.dst; } catch (e) { }
        rlog(cfg, `s${sid} startIntercom dev ${this.id} -> ${dst} (ms since last stop: ${sinceStop})`);
        if (!cfg.url || !cfg.password) {
            this.console.error('intercom: go2rtc url/password not configured');
            return;
        }
        const buf = await mediaManager.convertMediaObjectToBuffer(media, ScryptedMimeTypes.FFmpegInput);
        const ffInput = JSON.parse(buf.toString());
        const inArgs: string[] = (ffInput.inputArguments || []).map((a: string) => a === 'libfdk_aac' ? 'aac' : a);
        const ffmpeg = await mediaManager.getFFmpegPath();
        const args = [
            '-hide_banner', '-loglevel', 'warning', '-nostdin',
            '-fflags', 'nobuffer', '-flags', 'low_delay', '-analyzeduration', '0', '-probesize', '32', '-max_delay', '0',
            ...inArgs,
            '-vn', '-af', `volume=${cfg.gain}dB`,
            '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-flush_packets', '1', '-bitexact', '-f', 'wav', 'pipe:1',
        ];
        this.console.log('intercom: start, ffmpeg input', inArgs.filter(a => !/^\w+:\/\//.test(a)).join(' '), 'gain', cfg.gain, 'dB ->', cfg.url, 'dst', dst);
        const cp = child_process.spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        this.cp = cp;
        tm.spawnMs = Date.now() - t0;
        // latency diagnostics: first PCM byte time and max burst ("lead" = audio produced minus wall time)
        let bytes = 0, first = 0, lastData = 0, stalled = false;
        let wavHeader: any = Buffer.alloc(0), curReq: any = undefined, repush = 0, outEnded = false;
        cp.stdout.on('end', () => { outEnded = true; const r = curReq; if (r && !r.destroyed) { try { r.end(); } catch (e) { } } });
        const stallTimer = setInterval(() => {
            if (lastData && !stalled && Date.now() - lastData > 1000) { stalled = true; rlog(cfg, `s${sid} no PCM from ffmpeg for >1 s (at ${tm.audioS}s audio)`); }
        }, 250);
        tm.maxLeadMs = 0;
        cp.stdout.on('data', (d: any) => {
            const now = Date.now();
            if (stalled) { stalled = false; rlog(cfg, `s${sid} PCM resumed after ${now - lastData} ms gap`); }
            lastData = now;
            if (!first) { first = now; tm.firstPcmMs = now - t0; rlog(cfg, `s${sid} first PCM after ${tm.firstPcmMs} ms`); }
            if (bytes < 44) wavHeader = Buffer.concat([wavHeader, d]).subarray(0, 44);
            bytes += d.length;
            const r = this.req;
            if (r && r === curReq && !r.destroyed) { try { r.write(d); } catch (e) { } }
            tm.audioS = +((bytes - 44) / 32000).toFixed(2);
            tm.wallS = +((now - first) / 1000).toFixed(2);
            if (!tm.savedFirst) { tm.savedFirst = true; save(); }
            const lead = Math.round(((bytes - 44) / 32000) * 1000 - (now - first));
            if (lead > tm.maxLeadMs) tm.maxLeadMs = lead;
        });
        let errLines = 0;
        cp.stderr.on('data', (d: any) => {
            const t = d.toString().trim();
            this.console.error('intercom ffmpeg:', t);
            if (errLines++ < 15) rlog(cfg, `s${sid} ffmpeg: ${t.replace(/[a-z]+:\/\/\S+/gi, '<url>').slice(0, 300)}`);
        });
        cp.on('exit', (code: any, sig: any) => { tm.ffmpegExit = code; tm.exitMs = Date.now() - t0; save(); clearInterval(stallTimer); this.console.log('intercom: ffmpeg exit', code); rlog(cfg, `s${sid} ffmpeg exit code=${code} sig=${sig} after ${tm.exitMs} ms, pcm ${tm.audioS}s, maxLead ${tm.maxLeadMs}ms, firstPcm ${tm.firstPcmMs}ms`); });

        // push to go2rtc; if go2rtc ends the push while the intercom is still active (e.g. the
        // HomeKit session to the camera was re-established after a ring), re-open it automatically.
        const openPush = () => {
            const u = new URL(`/api/stream?dst=${encodeURIComponent(dst)}&backchannel=1`, cfg.url);
            const req = http.request(u, {
                method: 'POST',
                auth: `${cfg.username}:${cfg.password}`,
                headers: { 'Content-Type': 'audio/wav', 'Transfer-Encoding': 'chunked' },
            }, (res: any) => {
                let body = '';
                res.on('data', (d: any) => body += d);
                res.on('end', () => {
                    rlog(cfg, `s${sid} go2rtc response ${res.statusCode} after ${Date.now() - t0} ms`); tm.response = res.statusCode; tm.endMs = Date.now() - t0; localStorage.setItem('lastTimings', JSON.stringify(tm)); this.console.log('intercom: go2rtc response', res.statusCode, body.trim().slice(0, 200), JSON.stringify(tm));
                    retry(req, 'ended by go2rtc');
                });
            });
            req.on('error', (e: any) => { this.console.error('intercom: go2rtc request error', e.message); retry(req, 'error ' + e.message); });
            req.on('socket', (sock: any) => {
                sock.setNoDelay(true);
                sock.on('connect', () => { tm.connectMs = tm.connectMs || Date.now() - t0; });
            });
            curReq = req;
            this.req = req;
            if (wavHeader.length === 44) req.write(wavHeader);
        };
        const retry = (req: any, why: string) => {
            if (outEnded || this.cp !== cp || this.req !== req || cp.exitCode !== null) return; // normal stop / replaced
            if (++repush > 10) { rlog(cfg, `s${sid} push ${why}; giving up after 10 re-pushes`); return; }
            rlog(cfg, `s${sid} push ${why} while talking; re-push #${repush} in 700 ms`);
            this.req = undefined; curReq = undefined;
            setTimeout(() => { if (this.cp === cp && cp.exitCode === null) openPush(); }, 700);
        };
        openPush();
    }

    async _stop(reason?: any) {
        const cp = this.cp, req = this.req;
        this.cp = undefined; this.req = undefined;
        if (cp) {
            this.lastStop = Date.now();
            this.console.log('intercom: stop');
            rlog(this.provider.cfg(), `stopIntercom (${typeof reason === 'string' ? reason : 'homekit'})`);
            if (reason === 'restart') {
                // quick mic off/on: drop the previous pipeline immediately
                try { cp.kill('SIGKILL'); } catch (e) { }
            } else {
                try { cp.kill('SIGTERM'); } catch (e) { }
                setTimeout(() => { try { cp.kill('SIGKILL'); } catch (e) { } }, 1000);
            }
        }
        if (req) {
            if (reason === 'restart') { try { req.destroy(); } catch (e) { } }
            else setTimeout(() => { try { req.destroy(); } catch (e) { } }, 300);
        }
    }

    async release() {
        await this.stopIntercom();
    }
}

class GoIntercomProvider {
    lastTimings: any;
    cfg() {
        return {
            url: localStorage.getItem('url') || '',                 // e.g. http://<TALKBACK_HOST>:11984
            dst: localStorage.getItem('dst') || '',                 // fallback stream name
            dstMap: localStorage.getItem('dstMap') || '{}',          // e.g. {"<scrypted device id>":"e1_camera1"}
            username: localStorage.getItem('username') || '',
            password: localStorage.getItem('password') || '',
            gain: parseFloat(localStorage.getItem('gain') || '0') || 0,
        };
    }

    async getSettings() {
        const c = this.cfg();
        return [
            { key: 'url', title: 'go2rtc-talkback URL', value: c.url },
            { key: 'dst', title: 'go2rtc stream (dst)', value: c.dst },
            { key: 'dstMap', title: 'Per-device go2rtc stream (JSON {"id":"stream"})', value: c.dstMap },
            { key: 'username', title: 'go2rtc API username', value: c.username },
            { key: 'password', title: 'go2rtc API password', type: 'password', value: c.password ? '********' : '' },
            { key: 'gain', title: 'Talk volume gain (dB)', type: 'number', value: c.gain },
            { key: 'lastTimings', title: 'Last talk session timings (diagnostics)', readonly: true, value: localStorage.getItem('lastTimings') || '{}' },
        ];
    }

    async putSetting(key: string, value: any) {
        if (key === 'lastTimings') return;
        if (key === 'password' && value === '********') return;
        localStorage.setItem(key, String(value ?? ''));
    }

    async canMixin(type: string, interfaces: string[]) {
        if ((type === 'Doorbell' || type === 'Camera') && interfaces.includes('VideoCamera'))
            return ['Intercom'];
        return undefined;
    }

    async getMixin(mixinDevice: any, mixinDeviceInterfaces: string[], mixinDeviceState: any) {
        return new GoIntercomMixin({
            mixinDevice,
            mixinDeviceInterfaces,
            mixinDeviceState,
            mixinProviderNativeId: device.nativeId,
        }, this);
    }

    async releaseMixin(id: string, mixinDevice: any) {
        await mixinDevice.release();
    }
}

const hadPrev = !!(globalThis as any).__goIntercomProto;
(globalThis as any).__goIntercomProto = GoIntercomMixin.prototype;
rlog(GoIntercomProvider.prototype.cfg(), `go2rtc intercom script loaded (hot-update ${hadPrev ? 'replaced previous' : 'first load'}) pid ${process.pid}`);

export default GoIntercomProvider;
