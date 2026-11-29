// Learning from players' driving.
//
// While a player drives a clean lap, the lateral position, speed and elapsed time are
// sampled every BIN metres. The fastest laps per track and kart are kept. The guide (the
// optimal line, its speed colours and the brake markers) is rebuilt from them: the track is
// split into short windows, and in every window where a player went faster than the
// computed line predicts, the player's line and speeds replace the computed ones. So the
// guide improves as people find faster ways round.
//
// Everything stays on this device. Players can switch learning off in Settings. A shared
// "community" line needs a server; COMMUNITY_ENDPOINT is the hook for it and is empty
// (disabled), so no lap data ever leaves the browser.

import { lineFromOffset } from '../track/racingLine.js';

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
// track: TrackModel, line/profile: the computed line and its speed profile for this kart.
// refLap: the reference lap time actually achieved on the computed line (the calibrated Pro
// pace). The speed profile is a theoretical limit nobody reaches, so each window's model
// time is scaled by refLap / profile.lapTime: a player's section counts when it beats the
// reference pace there.
// Returns null when no stored lap beats the computed line anywhere, otherwise
// { line, profile, windows, total } where `windows` counts the windows taken from players.
export function buildLearnedGuide(track, line, profile, laps, refLap = profile.lapTime) {
  if (!laps.length) return null;
  const n = track.n, nb = laps[0].d.length, perBin = BIN / track.ds;
  // Model time to reach every bin.
  const tModel = new Float64Array(nb + 1);
  let acc = 0, b = 0;
  for (let i = 0; i < n; i++) {
    while (b < nb && i >= Math.round(b * perBin)) tModel[b++] = acc;
    acc += line.segLen[i] / Math.max(0.5, profile.v[i]);
  }
  while (b <= nb) tModel[b++] = acc;
  const scale = Math.max(1, refLap / Math.max(1, acc));
  const tLap = (l, bin) => (bin >= nb ? l.time : l.t[bin] / 1000);

  // For each window pick the fastest source: -1 = computed line, k = stored lap k.
  const nW = Math.ceil(nb / WINDOW), pick = new Int8Array(nW).fill(-1);
  let windows = 0;
  for (let w = 0; w < nW; w++) {
    const b0 = w * WINDOW, b1 = Math.min(nb, b0 + WINDOW);
    let best = (tModel[b1] - tModel[b0]) * scale * 0.995; // must beat the reference pace by 0.5 %
    laps.forEach((l, k) => { const dt = tLap(l, b1) - tLap(l, b0); if (dt > 0 && dt < best) { best = dt; pick[w] = k; } });
    if (pick[w] >= 0) windows++;
  }
  if (!windows) return null;

  // Offsets and speeds per track point, then smoothed across window joins.
  const hw = track.halfWidth - 0.75;
  const off = new Float64Array(n), v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const fb = i / perBin, bin = Math.min(nb - 1, Math.floor(fb)), w = Math.floor(bin / WINDOW), k = pick[w];
    if (k < 0) { off[i] = line.offset[i]; v[i] = profile.v[i]; continue; }
    const l = laps[k], nx = (bin + 1) % nb, f = fb - Math.floor(fb);
    off[i] = Math.max(-hw, Math.min(hw, (l.d[bin] + (l.d[nx] - l.d[bin]) * f) / 100));
    v[i] = (l.v[bin] + (l.v[nx] - l.v[bin]) * f) / 100;
  }
  const smooth = (a, r, passes) => {
    for (let p = 0; p < passes; p++) {
      const c = Float64Array.from(a);
      for (let i = 0; i < n; i++) { let s = 0; for (let o = -r; o <= r; o++) s += c[(i + o + n) % n]; a[i] = s / (2 * r + 1); }
    }
  };
  smooth(off, 6, 3);
  const learned = lineFromOffset(track, off);
  // Keep speeds reachable with the kart's real braking (backward pass, two laps round).
  const dec = profile.decel;
  for (let r = 0; r < 2; r++) for (let i = n - 1; i >= 0; i--) {
    const j = (i + 1) % n;
    v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * dec * learned.segLen[i]));
  }
  const braking = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; braking[i] = (v[j] * v[j] - v[i] * v[i]) / (2 * Math.max(1e-6, learned.segLen[i])) < -3 ? 1 : 0; }
  let lapTime = 0;
  for (let i = 0; i < n; i++) lapTime += learned.segLen[i] / Math.max(0.5, v[i]);
  return {
    line: learned,
    profile: { ...profile, v: Float64Array.from(v), braking, lapTime },
    windows, total: nW,
  };
}
