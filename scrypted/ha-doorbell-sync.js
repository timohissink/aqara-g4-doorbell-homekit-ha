// HA doorbell sync - Scrypted script (runs inside the Scrypted Home Assistant add-on)
//
// Mirrors Home Assistant entities of the Aqara G4 onto Scrypted Dummy Switches, which the
// Scrypted camera uses as its doorbell button and motion sensor (Custom Doorbell Button /
// Custom Motion Sensor extensions). The HomeKit plugin then sends ring notifications and
// motion (HKSV triggers) to Apple Home.
//
//   HA binary_sensor.<g4>_motion_sensor   -> motion dummy switch  (on/off follows HA)
//   HA event.<g4>_video_doorbell (ring)   -> doorbell dummy switch (turnOn per new event;
//                                            the dummy resets itself after 3 s)
//
// Source: HA websocket via the Supervisor proxy (SUPERVISOR_TOKEN of the add-on), so no
// HA token is stored anywhere. Read-only towards HA except for one status entity
// (sensor.scrypted_ha_sync, state machine only, no HA config).
//
// Robustness (learned the hard way): websocket ping every 30 s, reconnect if no message
// for 75 s or the socket closed; every 2 min a REST resync of the motion dummies; the ring
// dummy is only ever switched OFF by the resync (never ON), and a ring that was missed on
// the websocket is only logged (no late ring).
//
// Configure: fill in MAP / RING below with your entity ids and Scrypted device ids
// (Scrypted device id = the number in the device URL).
// License: MIT (see LICENSE in the repository).

const MAP = {
  // 'binary_sensor.<g4>_motion_sensor': '<SCRYPTED_ID_OF_MOTION_DUMMY>',
  // 'self' instead of an id makes this script device itself the MotionSensor.
};
// event entities: state = ISO timestamp of the last press; every new timestamp = a ring
const RING = {
  // 'event.<g4>_video_doorbell': '<SCRYPTED_ID_OF_DOORBELL_DUMMY>',
};
const BAD = new Set(['unavailable', 'unknown', '', undefined, null]);

device.handleTypes('MotionSensor');
const VERSION = 'v4';
const g = globalThis;
if (g.__haDoorbellSync) { try { g.__haDoorbellSync.stop(); } catch (e) {} }
let ws = null, stopped = false, retry = null, pingT = null, wdT = null, firstWd = null;
let lastMsg = 0, nextId = 1;
g.__haSyncLast = g.__haSyncLast || {};
g.__haRingSeen = g.__haRingSeen || {};
const st = g.__haSyncStatus = { version: VERSION, started: Date.now(), connected: 0, reconnects: 0, lastReconnectReason: '', resyncs: 0, missedRings: 0, lastWatchdog: 0, lastRing: '' };
const tok = () => process.env.SUPERVISOR_TOKEN;
const now = () => new Date().toISOString();

async function ring(ent, from, to, initial) {
  const target = RING[ent]; if (!target) return;
  if (initial || BAD.has(to)) { if (!BAD.has(to)) g.__haRingSeen[ent] = to; return; }
  if (from === 'unavailable') { g.__haRingSeen[ent] = to; console.log('ring ignored (from unavailable)', ent, to); return; }
  if (g.__haRingSeen[ent] === to) return;
  g.__haRingSeen[ent] = to;
  const age = Date.now() - Date.parse(to);
  if (!(age < 120000)) { console.log('ring ignored (old/invalid)', ent, to); return; }
  try { await systemManager.getDeviceById(target).turnOn(); console.log(now(), 'RING', ent, to); st.lastRing = to; g.__haSyncLast[ent] = { state: to, t: Date.now() }; }
  catch (e) { console.error('ring error', ent, e); }
}
async function apply(ent, state) {
  const target = MAP[ent]; if (!target) return;
  if (BAD.has(state)) return;
  const on = state === 'on';
  try {
    if (target === 'self') device.motionDetected = on;
    else { const sw = systemManager.getDeviceById(target); if (on) await sw.turnOn(); else await sw.turnOff(); }
    g.__haSyncLast[ent] = { state, t: Date.now() };
  } catch (e) { console.error('motion error', ent, e); }
}
function closeWs() {
  const old = ws; ws = null;
  if (old) { old.onopen = old.onmessage = old.onclose = old.onerror = null; try { old.close(); } catch (e) {} }
}
function reconnect(reason, delay) {
  if (stopped) return;
  closeWs(); clearTimeout(retry);
  st.reconnects++; st.lastReconnectReason = now() + ' ' + reason;
  console.log(now(), 'HA ws reconnect:', reason, '(#' + st.reconnects + ')');
  retry = setTimeout(connect, delay ?? 2000);
}
function connect() {
  if (stopped) return;
  const t = tok();
  if (!t) { console.error('no SUPERVISOR_TOKEN (run Scrypted as the Home Assistant add-on)'); return; }
  closeWs();
  const sock = new WebSocket('ws://supervisor/core/websocket');
  ws = sock; lastMsg = Date.now();
  sock.onmessage = (ev) => {
    if (ws !== sock) return;
    lastMsg = Date.now();
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.type === 'auth_required') sock.send(JSON.stringify({ type: 'auth', access_token: t }));
    else if (m.type === 'auth_invalid') reconnect('auth_invalid', 30000);
    else if (m.type === 'auth_ok') {
      sock.send(JSON.stringify({ id: nextId++, type: 'get_states' }));
      sock.send(JSON.stringify({ id: nextId++, type: 'subscribe_trigger', trigger: { platform: 'state', entity_id: [...Object.keys(MAP), ...Object.keys(RING)] } }));
      console.log(now(), 'connected to HA'); st.connected = Date.now();
    }
    else if (m.type === 'pong') { /* lastMsg already updated */ }
    else if (m.type === 'result' && m.success === false) console.error('HA result error', JSON.stringify(m.error || {}));
    else if (m.type === 'result' && Array.isArray(m.result)) { for (const s of m.result) { if (MAP[s.entity_id]) apply(s.entity_id, s.state); if (RING[s.entity_id]) ring(s.entity_id, null, s.state, true); } }
    else if (m.type === 'event' && m.event?.variables?.trigger?.to_state) { const tr = m.event.variables.trigger; const e = tr.entity_id || tr.to_state.entity_id; if (RING[e]) ring(e, tr.from_state?.state, tr.to_state.state, false); else apply(e, tr.to_state.state); }
  };
  sock.onclose = () => { if (ws === sock) reconnect('ws closed', 10000); };
  sock.onerror = (e) => console.error('HA ws error', e?.message || e);
}
function ping() {
  if (stopped) return;
  if (!ws) return;
  if (Date.now() - lastMsg > 75000) return reconnect('silent ' + Math.round((Date.now() - lastMsg) / 1000) + 's (no pong)');
  if (ws.readyState === 1 && st.connected) { try { ws.send(JSON.stringify({ id: nextId++, type: 'ping' })); } catch (e) { reconnect('ping send error'); } }
  else if (ws.readyState > 1) reconnect('ws readyState ' + ws.readyState);
}
async function getState(ent) {
  const r = await fetch('http://supervisor/core/api/states/' + ent, { headers: { Authorization: 'Bearer ' + tok() } });
  if (!r.ok) throw new Error('REST ' + r.status + ' ' + ent);
  return r.json();
}
let ringOnSeen = {};
async function watchdog() {
  if (stopped) return;
  if (typeof fetch !== 'function') { console.error('watchdog: no fetch'); return; }
  st.lastWatchdog = Date.now();
  let needReconnect = '';
  try {
    for (const ent of Object.keys(MAP)) {
      const s = await getState(ent); if (stopped) return;
      if (BAD.has(s.state)) continue;
      const want = s.state === 'on';
      const tgt = MAP[ent];
      const have = tgt === 'self' ? !!device.motionDetected : !!systemManager.getDeviceById(tgt).on;
      const settled = Date.now() - Date.parse(s.last_changed) > 10000;
      if (want !== have && settled) {
        st.resyncs++; console.log(now(), 'resync', ent, '->', s.state, '(dummy had', have, ')');
        await apply(ent, s.state); needReconnect = needReconnect || ('mismatch ' + ent);
      }
    }
    for (const ent of Object.keys(RING)) {
      const s = await getState(ent); if (stopped) return;
      const tgt = RING[ent]; const sw = systemManager.getDeviceById(tgt);
      // doorbell dummy stuck ON (normally resets after 3 s) -> OFF after 2 rounds. Never ON from resync.
      if (sw.on) { if (ringOnSeen[tgt]) { console.log(now(), 'resync', tgt, 'stayed on -> off'); st.resyncs++; await sw.turnOff(); ringOnSeen[tgt] = false; } else ringOnSeen[tgt] = true; }
      else ringOnSeen[tgt] = false;
      if (!BAD.has(s.state) && g.__haRingSeen[ent] !== undefined && g.__haRingSeen[ent] !== s.state && Date.now() - Date.parse(s.last_changed) > 10000) {
        st.missedRings++; console.log(now(), 'MISSED ring (not received via ws, not rung late)', ent, s.state);
        g.__haRingSeen[ent] = s.state; needReconnect = needReconnect || 'missed ring';
      }
    }
  } catch (e) { console.error('watchdog error', e?.message || e); }
  if (needReconnect) reconnect('watchdog: ' + needReconnect);
  // status to HA (state machine only; disappears after an HA restart until the next round)
  try {
    await fetch('http://supervisor/core/api/states/sensor.scrypted_ha_sync', {
      method: 'POST', headers: { Authorization: 'Bearer ' + tok(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: (ws && ws.readyState === 1 && Date.now() - lastMsg < 75000) ? 'ok' : 'down', attributes: {
        friendly_name: 'Scrypted HA sync', version: VERSION, last_msg: new Date(lastMsg).toISOString(), connected_since: st.connected ? new Date(st.connected).toISOString() : null,
        reconnects: st.reconnects, last_reconnect: st.lastReconnectReason, resyncs: st.resyncs, missed_rings: st.missedRings, last_ring: st.lastRing, watchdog: new Date().toISOString() } }),
    });
  } catch (e) { console.error('status post error', e?.message || e); }
}
g.__haDoorbellSync = { stop() { stopped = true; clearTimeout(retry); clearInterval(pingT); clearInterval(wdT); clearTimeout(firstWd); closeWs(); } };
connect();
pingT = setInterval(ping, 30000);
firstWd = setTimeout(watchdog, 20000);
wdT = setInterval(watchdog, 120000);
console.log(now(), 'ha-doorbell-sync', VERSION, 'started');
