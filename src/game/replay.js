// Replay recording and playback. Every kart's visible state is sampled at 30 Hz into
// a compact Float32Array per frame. Playback writes interpolated samples back onto the
// kart objects (after saving their live state) so the normal renderer, audio and HUD
// show the replay unchanged.

export const REPLAY_HZ = 30;
const FIELDS = ['x', 'z', 'h', 'delta', 'steer', 'wheelRot', 'u', 'v', 'rpm', 'throttle', 'slide', 'ax', 'ay', 'kerb'];
const DMG = ['front', 'rear', 'left', 'right', 'total'];
const STRIDE = FIELDS.length + DMG.length;
const MAX_SECONDS = 15 * 60;

export class ReplayRecorder {
  constructor(karts) {
    this.karts = karts;
    this.frames = []; // { t, data: Float32Array }
    this.acc = 0;
  }

  get duration() { return this.frames.length ? this.frames[this.frames.length - 1].t - this.frames[0].t : 0; }

  sample(t, dt) {
    this.acc += dt;
    if (this.acc < 1 / REPLAY_HZ && this.frames.length) return;
    this.acc = 0;
    const data = new Float32Array(this.karts.length * STRIDE);
    this.karts.forEach((k, i) => {
      const o = i * STRIDE;
      FIELDS.forEach((f, j) => { data[o + j] = k[f] || 0; });
      DMG.forEach((f, j) => { data[o + FIELDS.length + j] = k.damage?.[f] || 0; });
    });
    this.frames.push({ t, data });
    if (this.frames.length > MAX_SECONDS * REPLAY_HZ) this.frames.shift();
  }
}

function lerpAngle(a, b, w) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * w;
}

export class ReplayPlayer {
  constructor(rec, karts) {
    this.rec = rec;
    this.karts = karts;
    this.t0 = rec.frames[0]?.t ?? 0;
    this.t = this.t0;
    this.speed = 1;
    this.playing = true;
    this.idx = 0;
    // Save live state so a mid-session replay can be undone exactly.
    this.saved = karts.map((k) => ({ ...Object.fromEntries(FIELDS.map((f) => [f, k[f]])), px: k.px, pz: k.pz, ph: k.ph, damage: k.damage ? { ...k.damage } : null }));
  }

  get start() { return this.t0; }
  get end() { return this.rec.frames[this.rec.frames.length - 1]?.t ?? this.t0; }

  seek(t) { this.t = Math.max(this.start, Math.min(this.end, t)); }

  update(dt) {
    if (this.playing) this.t += dt * this.speed;
    if (this.t >= this.end) { this.t = this.end; this.playing = false; }
    if (this.t < this.start) this.t = this.start;
    const F = this.rec.frames;
    if (F.length < 2) return;
    // Find the frame pair around t (cursor search from the last position).
    let i = Math.min(this.idx, F.length - 2);
    while (i > 0 && F[i].t > this.t) i--;
    while (i < F.length - 2 && F[i + 1].t < this.t) i++;
    this.idx = i;
    const a = F[i], b = F[i + 1];
    const w = Math.max(0, Math.min(1, (this.t - a.t) / Math.max(1e-6, b.t - a.t)));
    this.karts.forEach((k, n) => {
      const o = n * STRIDE;
      if (o >= a.data.length) { k.hidden = true; return; }
      k.px = k.x; k.pz = k.z; k.ph = k.h;
      FIELDS.forEach((f, j) => {
        const va = a.data[o + j], vb = b.data[o + j];
        k[f] = f === 'h' ? lerpAngle(va, vb, w) : va + (vb - va) * w;
      });
      // Big jumps (seeking) should not interpolate from the old pose.
      if (Math.abs(k.x - k.px) + Math.abs(k.z - k.pz) > 3) { k.px = k.x; k.pz = k.z; k.ph = k.h; }
      if (k.damage) DMG.forEach((f, j) => { k.damage[f] = a.data[o + FIELDS.length + j]; });
    });
  }

  restore() {
    this.karts.forEach((k, n) => {
      const s = this.saved[n];
      FIELDS.forEach((f) => { k[f] = s[f]; });
      k.px = s.px; k.pz = s.pz; k.ph = s.ph;
      if (s.damage) Object.assign(k.damage, s.damage);
    });
  }
}

// Trackside TV camera positions: elevated, on the outside of the circuit every ~55 m.
export function buildTvCams(track) {
  const cams = [];
  const n = track.n, step = Math.round(55 / track.ds);
  for (let i = 0; i < n; i += step) {
    // Outside of the upcoming corner, or the side with more room.
    let kAhead = 0;
    for (let o = 0; o < 60; o++) kAhead += track.curv[(i + o) % n];
    let side = kAhead > 0 ? -1 : 1;
    if (Math.abs(kAhead) < 0.5) side = track.clearL[i] > track.clearR[i] ? -1 : 1;
    const clear = side > 0 ? track.clearR[i] : track.clearL[i];
    const p = track.pointAt(track.s[i], side * (track.halfWidth + clear + 2.5));
    cams.push({ x: p.x, y: 3.5 + (i % 3) * 1.2, z: p.z, s: track.s[i] });
  }
  return cams;
}

// Pick the TV camera covering a kart: nearest camera, with hysteresis so it doesn't flicker.
export function selectTvCam(cams, kart, current) {
  let best = current, bd = Infinity;
  for (const c of cams) {
    const d = (c.x - kart.x) ** 2 + (c.z - kart.z) ** 2;
    if (d < bd) { bd = d; best = c; }
  }
  if (current && current !== best) {
    const dc = (current.x - kart.x) ** 2 + (current.z - kart.z) ** 2;
    if (dc < bd * 1.6 && dc < 45 * 45) best = current;
  }
  const dist = Math.sqrt((best.x - kart.x) ** 2 + (best.z - kart.z) ** 2);
  const fov = Math.max(10, Math.min(55, (2 * Math.atan(4.5 / Math.max(1, dist)) * 180) / Math.PI));
  return { cam: best, fov, dist };
}
