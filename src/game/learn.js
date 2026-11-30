// Learning from players' driving.
//
// While a player drives a clean lap, the lateral position, speed and elapsed time are
// sampled every BIN metres. The fastest laps per track and kart are kept, and their lines
// are offered to the guide as alternatives (see learnSteps).
//
// Everything stays on this device. Players can switch learning off in Settings. A shared
// "community" line needs a server; COMMUNITY_ENDPOINT is the hook for it and is empty
// (disabled), so no lap data ever leaves the browser.

import { lineFromOffset, speedProfile } from '../track/racingLine.js';

export const BIN = 2; // metres per sample
export const KEEP = 5; // fastest laps stored per track and kart
export const WINDOW = 12; // bins per comparison window (24 m)
export const COMMUNITY_ENDPOINT = ''; // e.g. 'https://example.com/api/laps' once a backend exists

const PREFIX = 'kartTrainer.v1.learn.';
const SAFE_ID = /^[a-z0-9_-]{1,32}$/;

// ---------- Recording ----------
export class LapSampler {
  constructor(trackLength) {
    this.nb = Math.ceil(trackLength / BIN);
    this.reset();
  }

  reset() {
    const nb = this.nb;
    this.d = new Float32Array(nb); this.v = new Float32Array(nb); this.t = new Float32Array(nb);
    this.cnt = new Uint16Array(nb);
    this.seen = 0;
  }

  // s: lap distance (m), d: lateral offset (m), v: speed (m/s), t: time since lap start (s)
  sample(s, d, v, t) {
    const b = Math.min(this.nb - 1, Math.max(0, Math.floor(s / BIN)));
    if (this.cnt[b] === 0) { this.t[b] = t; this.seen++; }
    const c = ++this.cnt[b];
    this.d[b] += (d - this.d[b]) / c; this.v[b] += (v - this.v[b]) / c;
  }

  // A finished lap, or null if too little of it was sampled.
  finish(lapTime) {
    const nb = this.nb;
    if (this.seen < nb * 0.9 || !(lapTime > 5)) return null;
    // Fill the few unsampled bins by linear interpolation between sampled neighbours.
    const d = Float32Array.from(this.d), v = Float32Array.from(this.v), t = Float32Array.from(this.t);
    for (let b = 0; b < nb; b++) {
      if (this.cnt[b]) continue;
      let a = b - 1; while (a >= 0 && !this.cnt[a]) a--;
      let c = b + 1; while (c < nb && !this.cnt[c]) c++;
      if (a < 0 || c >= nb) { const k = a < 0 ? c : a; if (k < 0 || k >= nb) return null; d[b] = this.d[k]; v[b] = this.v[k]; t[b] = this.t[k]; continue; }
      const f = (b - a) / (c - a);
      d[b] = this.d[a] + (this.d[c] - this.d[a]) * f; v[b] = this.v[a] + (this.v[c] - this.v[a]) * f; t[b] = this.t[a] + (this.t[c] - this.t[a]) * f;
    }
    for (let b = 1; b < nb; b++) if (t[b] < t[b - 1]) return null; // went backwards: not a clean lap
    return { time: lapTime, d: Array.from(d, (x) => Math.round(x * 100)), v: Array.from(v, (x) => Math.round(x * 100)), t: Array.from(t, (x) => Math.round(x * 1000)) };
  }
}

// ---------- Storage (validated like every other stored value) ----------
function key(track, kart) {
  if (!SAFE_ID.test(track) || !SAFE_ID.test(kart)) throw new Error('bad id');
  return PREFIX + track + '.' + kart;
}

function validLap(l, nb) {
  if (!l || typeof l !== 'object' || typeof l.time !== 'number' || !Number.isFinite(l.time) || l.time <= 5 || l.time > 3600) return false;
  for (const k of ['d', 'v', 't']) {
    const a = l[k];
    if (!Array.isArray(a) || a.length !== nb) return false;
    for (const x of a) if (!Number.isInteger(x) || Math.abs(x) > 4_000_000) return false;
  }
  for (let b = 0; b < nb; b++) if (Math.abs(l.d[b]) > 2000 || l.v[b] < 0 || l.v[b] > 5000) return false;
  return true;
}

export function loadLaps(track, kart, nb) {
  try {
    const raw = localStorage.getItem(key(track, kart));
    if (!raw || raw.length > 500_000) return [];
    const o = JSON.parse(raw);
    if (!o || o.v !== 1 || !Array.isArray(o.laps)) return [];
    return o.laps.filter((l) => validLap(l, nb)).slice(0, KEEP);
  } catch { return []; }
}

export function saveLap(track, kart, lap, nb) {
  if (!validLap(lap, nb)) return false;
  const laps = loadLaps(track, kart, nb);
  laps.push(lap);
  laps.sort((a, b) => a.time - b.time);
  try { localStorage.setItem(key(track, kart), JSON.stringify({ v: 1, laps: laps.slice(0, KEEP) })); return true; } catch { return false; }
}

export function clearLearned() {
  try {
    const ks = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PREFIX)) ks.push(k); }
    for (const k of ks) localStorage.removeItem(k);
  } catch { /* storage unavailable */ }
}

export function learnedCount() {
  let n = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX)) n += JSON.parse(localStorage.getItem(k))?.laps?.length || 0;
    }
  } catch { /* ignore */ }
  return n;
}

// ---------- Building the learned guide ----------
// The players' laps propose lines; the lap-time model judges them. For every window the
// guide line is pulled towards a stored lap's line, and the change is kept only if the whole
// lap gets faster on the same speed model that scored the computed line. The result can
// therefore never be slower than the computed line. Speeds always come from the model on
// the accepted line, not from the recorded lap.
//
// A generator (it yields after every trial) so the game can spread the work over frames.
// Returns null when nothing helped, else { line, profile, windows, total, gain }.
export function* learnSteps(track, line, spec, laps) {
  if (!laps.length) return null;
  const n = track.n, nb = laps[0].d.length, perBin = BIN / track.ds, hw = track.halfWidth - 0.75;
  let off = Float64Array.from(line.offset), cur = line, best = speedProfile(line, spec).lapTime;
  const start = best, nW = Math.ceil(nb / WINDOW), won = new Set();
  for (const l of laps) {
    const own = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const fb = i / perBin, a = Math.min(nb - 1, Math.floor(fb)), f = fb - Math.floor(fb);
      own[i] = (l.d[a] + (l.d[(a + 1) % nb] - l.d[a]) * f) / 100;
    }
    for (let p = 0; p < 3; p++) { // smooth out steering wobble
      const c = Float64Array.from(own);
      for (let i = 0; i < n; i++) { let t = 0; for (let o = -8; o <= 8; o++) t += c[(i + o + n) % n]; own[i] = t / 17; }
    }
    for (let w = 0; w < nW; w++) {
      const mid = Math.round((w + 0.5) * WINDOW * perBin), half = Math.round(WINDOW * perBin);
      for (const gain of [0.6, 0.25]) {
        const trial = Float64Array.from(off);
        for (let o = -half; o <= half; o++) {
          const i = (mid + o + n * 2) % n, k = gain * 0.5 * (1 + Math.cos((Math.PI * o) / half));
          trial[i] = Math.max(-hw, Math.min(hw, off[i] + (own[i] - off[i]) * k));
        }
        const tl = lineFromOffset(track, trial), t = speedProfile(tl, spec).lapTime;
        yield;
        if (t < best - 0.002) { best = t; off = trial; cur = tl; won.add(w); break; }
      }
    }
  }
  if (!won.size) return null;
  return { line: cur, profile: speedProfile(cur, spec), windows: won.size, total: nW, gain: start - best };
}

export function buildLearnedGuide(track, line, spec, laps) {
  const it = learnSteps(track, line, spec, laps);
  let r; do { r = it.next(); } while (!r.done);
  return r.value;
}
