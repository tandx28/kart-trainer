// Online multiplayer over WebRTC (PeerJS). The host's browser is the hub of a star:
// clients send their own kart state ~30 times a second, the host relays everyone's
// states to everyone. Each player simulates only their own kart; other karts are
// interpolated proxies. The PeerJS public broker is only used to set up connections.
//
// All incoming data is untrusted: messages are size-limited, rate-limited, schema-checked
// and every number is clamped before use.
import { Peer } from 'peerjs';

const PREFIX = 'kart-trainer-v1-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
export const MAX_PLAYERS = 8;

export function randomCode() {
  const a = new Uint32Array(6);
  crypto.getRandomValues(a);
  return Array.from(a, (v) => CODE_CHARS[v % CODE_CHARS.length]).join('');
}

export function cleanName(n) {
  const s = String(n ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16);
  return s || 'Driver';
}

export function validCode(c) { return typeof c === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(c); }

const num = (v, lo, hi, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

// Kart state packet <-> compact array.
export function packState(k, st) {
  return [k.x, k.z, k.h, k.u, k.v, k.r, k.delta, k.steer, k.throttle, k.rpm, st.lap, st.progress, st.finished ? 1 : 0, st.finishTime ?? 0, st.bestLap ?? 0];
}

export function unpackState(a) {
  if (!Array.isArray(a) || a.length !== 15) return null;
  return {
    x: num(a[0], -5000, 5000), z: num(a[1], -5000, 5000), h: num(a[2], -10, 10), u: num(a[3], -10, 60), v: num(a[4], -30, 30),
    r: num(a[5], -20, 20), delta: num(a[6], -1, 1), steer: num(a[7], -1, 1), throttle: num(a[8], 0, 1), rpm: num(a[9], 0, 15000),
    lap: Math.round(num(a[10], 0, 999)), progress: num(a[11], -2000, 1e6), finished: a[12] === 1, finishTime: num(a[13], 0, 1e5), bestLap: num(a[14], 0, 3600),
  };
}

export class Net {
  constructor() {
    this.peer = null;
    this.conns = new Map(); // peerId -> { conn, name, last, count, windowStart }
    this.isHost = false;
    this.code = null;
    this.myId = null;
    this.name = 'Driver';
    this.players = []; // [{ id, name }] in lobby order (host first)
    this.states = new Map(); // id -> [{ t, s }] recent states for interpolation
    this.on = {}; // event handlers: status, lobby, start, results, closed
  }

  _emit(ev, ...args) { this.on[ev]?.(...args); }

  _peerOpts() { return { debug: 0 }; }

  host(name) {
    this.close();
    this.isHost = true;
    this.name = cleanName(name);
    this.code = randomCode();
    return new Promise((resolve, reject) => {
      const peer = (this.peer = new Peer(PREFIX + this.code, this._peerOpts()));
      peer.on('open', (id) => {
        this.myId = id;
        this.players = [{ id, name: this.name }];
        this._emit('lobby', this.lobbyInfo());
        resolve(this.code);
      });
      peer.on('connection', (conn) => this._acceptClient(conn));
      peer.on('error', (err) => {
        if (err.type === 'unavailable-id') { this.close(); this.host(name).then(resolve, reject); return; } // code clash: retry
        this._emit('status', friendlyError(err));
        reject(err);
      });
      peer.on('disconnected', () => { if (this.peer && !this.peer.destroyed) this.peer.reconnect(); });
    });
  }

  join(code, name) {
    this.close();
    this.isHost = false;
    this.name = cleanName(name);
    this.code = code;
    return new Promise((resolve, reject) => {
      const peer = (this.peer = new Peer(this._peerOpts()));
      peer.on('open', (id) => {
        this.myId = id;
        const conn = peer.connect(PREFIX + code, { serialization: 'json', reliable: true });
        const timer = setTimeout(() => { this._emit('status', 'No race found with that code (or the host is offline).'); reject(new Error('timeout')); }, 12000);
        conn.on('open', () => {
          clearTimeout(timer);
          this.conns.set(conn.peer, { conn, name: 'Host', count: 0, windowStart: performance.now() });
          conn.send({ type: 'hello', name: this.name, v: 1 });
          resolve();
        });
        conn.on('data', (d) => this._onData(conn, d));
        conn.on('close', () => { this._emit('closed', 'The host left the race.'); this.close(); });
      });
      peer.on('error', (err) => { this._emit('status', friendlyError(err)); reject(err); });
    });
  }

  _acceptClient(conn) {
    if (this.players.length >= MAX_PLAYERS || this.racing) { conn.on('open', () => { conn.send({ type: 'full' }); setTimeout(() => conn.close(), 300); }); return; }
    conn.on('open', () => this.conns.set(conn.peer, { conn, name: null, count: 0, windowStart: performance.now() }));
    conn.on('data', (d) => this._onData(conn, d));
    conn.on('close', () => {
      this.conns.delete(conn.peer);
      this.players = this.players.filter((p) => p.id !== conn.peer);
      this.states.delete(conn.peer);
      this._broadcast({ type: 'lobby', ...this.lobbyInfo() });
      this._emit('lobby', this.lobbyInfo());
      this._emit('left', conn.peer);
    });
  }

  // Rate limit + shape check, then dispatch.
  _onData(conn, d) {
    const c = this.conns.get(conn.peer);
    if (!c || !d || typeof d !== 'object' || typeof d.type !== 'string') return;
    const now = performance.now();
    if (now - c.windowStart > 1000) { c.windowStart = now; c.count = 0; }
    if (++c.count > 120) return; // >120 msgs/s from one peer: drop
    if (JSON.stringify(d).length > 8000) return;
    if (this.isHost) this._hostHandle(conn, c, d, now); else this._clientHandle(d, now);
  }

  _hostHandle(conn, c, d, now) {
    if (d.type === 'hello' && !c.name) {
      c.name = cleanName(d.name);
      this.players.push({ id: conn.peer, name: c.name });
      this._broadcast({ type: 'lobby', ...this.lobbyInfo() });
      this._emit('lobby', this.lobbyInfo());
    } else if (d.type === 'st' && c.name) {
      const s = unpackState(d.s);
      if (s) this._pushState(conn.peer, s, now);
    }
  }

  _clientHandle(d, now) {
    if (d.type === 'lobby' && Array.isArray(d.players)) {
      this.players = d.players.slice(0, MAX_PLAYERS).map((p) => ({ id: String(p.id).slice(0, 64), name: cleanName(p.name) }));
      this.settings = { track: String(d.track ?? '').slice(0, 32), kart: String(d.kart ?? '').slice(0, 32), laps: Math.round(num(d.laps, 1, 30, 5)) };
      this._emit('lobby', this.lobbyInfo());
    } else if (d.type === 'start') {
      const grid = Array.isArray(d.grid) ? d.grid.slice(0, MAX_PLAYERS).map((g) => String(g).slice(0, 64)) : [];
      this._emit('start', { track: String(d.track).slice(0, 32), kart: String(d.kart).slice(0, 32), laps: Math.round(num(d.laps, 1, 30, 5)), grid });
    } else if (d.type === 'sts' && Array.isArray(d.list)) {
      for (const item of d.list.slice(0, MAX_PLAYERS)) {
        if (!item || item.id === this.myId) continue;
        const s = unpackState(item.s);
        if (s) this._pushState(String(item.id).slice(0, 64), s, now);
      }
    } else if (d.type === 'full') {
      this._emit('status', 'That race is full or already running.');
    } else if (d.type === 'end') {
      this._emit('closed', 'The host closed the race.');
    }
  }

  _pushState(id, s, now) {
    let buf = this.states.get(id);
    if (!buf) { buf = []; this.states.set(id, buf); }
    buf.push({ t: now, s });
    if (buf.length > 30) buf.shift();
  }

  // Interpolated state of a remote player ~100 ms in the past (smooth despite jitter).
  sample(id, now = performance.now()) {
    const buf = this.states.get(id);
    if (!buf || !buf.length) return null;
    const t = now - 100;
    if (t <= buf[0].t) return buf[0].s;
    for (let i = buf.length - 1; i > 0; i--) {
      const a = buf[i - 1], b = buf[i];
      if (a.t <= t && t <= b.t) {
        const w = (t - a.t) / Math.max(1, b.t - a.t);
        const out = { ...b.s };
        for (const f of ['x', 'z', 'u', 'v', 'r', 'delta', 'steer', 'throttle', 'rpm', 'progress']) out[f] = a.s[f] + (b.s[f] - a.s[f]) * w;
        let dh = b.s.h - a.s.h; if (dh > Math.PI) dh -= 2 * Math.PI; if (dh < -Math.PI) dh += 2 * Math.PI;
        out.h = a.s.h + dh * w;
        return out;
      }
    }
    // Slightly ahead of the newest packet: extrapolate a little along the velocity.
    const last = buf[buf.length - 1].s, ahead = Math.min(0.15, (t - buf[buf.length - 1].t) / 1000);
    const ch = Math.cos(last.h), sh = Math.sin(last.h);
    return { ...last, x: last.x + (last.u * ch - last.v * sh) * ahead, z: last.z + (last.u * sh + last.v * ch) * ahead };
  }

  lobbyInfo() {
    return { players: this.players.map((p) => ({ id: p.id, name: p.name })), track: this.settings?.track, kart: this.settings?.kart, laps: this.settings?.laps, isHost: this.isHost, code: this.code };
  }

  setLobbySettings(set) {
    this.settings = { ...set };
    if (this.isHost) this._broadcast({ type: 'lobby', ...this.lobbyInfo() });
  }

  startRace() {
    if (!this.isHost) return null;
    this.racing = true;
    const msg = { type: 'start', track: this.settings.track, kart: this.settings.kart, laps: this.settings.laps, grid: this.players.map((p) => p.id) };
    this._broadcast(msg);
    return msg;
  }

  // Called every frame by the game with the local kart; throttled to ~30 Hz.
  sendState(kart, st) {
    const now = performance.now();
    if (now - (this._lastSend || 0) < 33) return;
    this._lastSend = now;
    const s = packState(kart, st);
    if (this.isHost) {
      const list = [{ id: this.myId, s }];
      for (const [id] of this.conns) {
        const buf = this.states.get(id);
        if (buf?.length) list.push({ id, s: packState(buf[buf.length - 1].s, buf[buf.length - 1].s) });
      }
      this._broadcast({ type: 'sts', list }, true);
    } else {
      for (const [, c] of this.conns) if (c.conn.open) c.conn.send({ type: 'st', s });
    }
  }

  _broadcast(msg) {
    for (const [, c] of this.conns) if (c.conn.open && (msg.type !== 'sts' || c.name)) c.conn.send(msg);
  }

  endRace() { this.racing = false; }

  close() {
    if (this.isHost) this._broadcast({ type: 'end' });
    for (const [, c] of this.conns) try { c.conn.close(); } catch { /* already closed */ }
    this.conns.clear();
    this.states.clear();
    if (this.peer && !this.peer.destroyed) this.peer.destroy();
    this.peer = null;
    this.players = [];
    this.racing = false;
  }
}

function friendlyError(err) {
  switch (err?.type) {
    case 'peer-unavailable': return 'No race found with that code.';
    case 'network': case 'server-error': case 'socket-error': case 'socket-closed': return 'Could not reach the matchmaking server. Check your connection.';
    case 'browser-incompatible': return 'This browser does not support WebRTC.';
    default: return 'Connection problem: ' + String(err?.type || 'unknown');
  }
}
