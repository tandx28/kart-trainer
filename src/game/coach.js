// Driving coach: at most one short cue at a time, and each cue at most once per corner.
//
//   approach  BRAKE (or LIFT for a small speed drop)
//   entry     TURN IN, with the direction
//   exit      ACCELERATE, if the driver is still off the throttle
//   straight  FULL THROTTLE / FOLLOW THE LINE, only when that has been true for a while
//
// Braking is judged against what the corners ahead allow (profile.vCorner), never against
// the profile's top speed or its acceleration limit, so DRS, a slipstream or a fast exit on
// a straight can't trigger a braking cue.

const LOOK_M = 110;      // how far ahead corners are checked (m)
const REACT = 0.3;       // time for the driver to react and the brakes to build up (s)
const MIN_SHOW = 0.7;    // a cue stays up at least this long (s)
const GAP = 0.3;         // pause between two non-urgent cues (s)

const cache = new WeakMap();

// Corners of a guide: the local speed minima, each with its turn-in point.
export function findCorners(line, profile) {
  let c = cache.get(profile);
  if (c) return c;
  const { v } = profile, n = line.n, lo = [];
  // Walk from the fastest point; a minimum counts once speed has dropped and risen by 6 %.
  let s0 = 0; for (let i = 1; i < n; i++) if (v[i] > v[s0]) s0 = i;
  let max = v[s0], min = Infinity, at = -1;
  for (let k = 1; k <= n; k++) {
    const i = (s0 + k) % n;
    if (at < 0) { if (v[i] > max) max = v[i]; else if (v[i] < max * 0.94) { min = v[i]; at = i; } }
    else if (v[i] < min) { min = v[i]; at = i; }
    else if (v[i] > min * 1.06) { lo.push(at); max = v[i]; at = -1; }
  }
  c = lo.map((apex) => {
    let peak = apex;
    for (let o = -16; o <= 16; o++) { const i = (apex + o + n) % n; if (Math.abs(line.curv[i]) > Math.abs(line.curv[peak])) peak = i; }
    const k = line.curv[peak], dir = Math.sign(k);
    let turn = apex;
    for (let o = 0; o < 80; o++) { const i = (peak - o + n) % n; if (line.curv[i] * dir < Math.abs(k) * 0.3) break; turn = i; }
    return { apex, turn, dir };
  });
  cache.set(profile, c);
  return c;
}

export class Coach {
  constructor() { this.reset(); }

  reset() {
    this.cue = null; this.shown = 0; this.gap = 0; this.changed = false;
    this.corner = -1; this.done = {}; this.exit = null;
    this.lazy = 0; this.off = 0; this.cool = 0; this.lastI = -1; this.profile = null;
  }

  // Deceleration needed (m/s2) to meet every corner limit ahead if braking starts `lead`
  // seconds from now, and the share of speed that has to go.
  _need(track, profile, i0, u, lead) {
    const n = track.n, ds = track.ds, vc = profile.vCorner;
    let need = 0, drop = 0;
    for (let j = 2; j * ds < LOOK_M; j++) {
      const lim = vc[(i0 + j) % n] * 1.02;
      if (u <= lim) continue;
      const a = (u * u - lim * lim) / (2 * Math.max(1.5, j * ds - u * lead));
      if (a > need) need = a;
      drop = Math.max(drop, 1 - lim / u);
    }
    return { need, drop };
  }

  _set(cue) {
    if (cue?.key === this.cue?.key) return;
    this.changed = !!cue;
    if (!cue) this.gap = GAP;
    this.cue = cue; this.shown = 0;
  }

  // Returns { text, kind: 'brake' | 'lift' | 'go' | 'line' | 'turn', key } or null.
  // `changed` is true only on the frame a new cue appears.
  update(dt, track, line, profile, kart) {
    this.changed = false;
    const st = kart.state, n = track.n, i = st.proj.i, u = kart.u;
    // Reset after a teleport, or when the guide itself was replaced.
    const jump = Math.min((i - this.lastI + n) % n, (this.lastI - i + n) % n) * track.ds;
    if (this.profile !== profile || (this.lastI >= 0 && jump > 12)) this.reset();
    this.profile = profile; this.lastI = i;
    this.shown += dt; this.gap -= dt; this.cool -= dt;

    // No coaching off the track, in the pits, sideways, backwards or nearly stopped.
    const facing = Math.cos(kart.h) * track.tx[i] + Math.sin(kart.h) * track.tz[i];
    if (Math.abs(st.proj.d) > track.halfWidth + 0.6 || facing < 0.6 || u < 2) {
      this.lazy = this.off = 0;
      this._set(null);
      return null;
    }

    const thr = kart.throttle ?? 0, brk = kart.brake ?? 0, dec = profile.decel * 0.85;
    const corners = findCorners(line, profile);
    const ahead = (k) => ((k - i + n) % n) * track.ds;
    let next = -1, best = Infinity;
    corners.forEach((c, k) => { const d = ahead(c.apex); if (d < best) { best = d; next = k; } });
    if (next !== this.corner) {
      this.exit = this.corner >= 0 ? { k: this.corner, t: 0 } : null; // just passed an apex
      this.corner = next; this.done = {};
    }
    const c = corners[next];
    const now = this._need(track, profile, i, u, REACT);
    const soon = this._need(track, profile, i, u, 1.1);
    const inCorner = Math.abs(line.curv[i]) > 0.03;
    const dev = st.proj.d - line.offset[i];
    if (this.exit) this.exit.t += dt;
    this.lazy = thr < 0.6 && brk < 0.1 && !inCorner && soon.need < dec * 0.3 ? this.lazy + dt : 0;
    this.off = Math.abs(dev) > 1.7 && !inCorner && soon.need < dec * 0.5 ? this.off + dt : 0;

    // Slowing down comes first and may replace any other cue. Once per corner, unless the
    // driver ignored it and is now well past the braking point.
    const slowing = this.cue?.kind === 'brake' || this.cue?.kind === 'lift';
    const late = this.done.slow && this.done.slowT > 1.2 && brk < 0.2 && now.need > dec * 1.5 && !this.done.again;
    if (this.done.slow) this.done.slowT += dt;
    if (!slowing && brk < 0.3 && ((!this.done.slow && now.need > dec * 0.85) || late)) {
      if (this.done.slow) this.done.again = true;
      this.done.slow = true; this.done.slowT = 0;
      if (now.drop > 0.1) this._set({ text: 'BRAKE', kind: 'brake', key: 'brake' + next });
      else if (thr > 0.3) this._set({ text: 'LIFT', kind: 'lift', key: 'lift' + next });
      return this.cue;
    }

    // Keep the current cue for its minimum time, then drop it as soon as it no longer applies.
    if (this.cue) {
      const k = this.cue.kind;
      const obeyed = k === 'brake' ? brk > 0.3 || now.need < dec * 0.3
        : k === 'lift' ? thr < 0.3 || now.need < dec * 0.3
          : k === 'go' ? thr > 0.75 || soon.need > dec * 0.6
            : k === 'line' ? Math.abs(dev) < 1.1 || inCorner : true;
      if (this.shown >= MIN_SHOW && (obeyed || this.shown > 1.8)) this._set(null);
      return this.cue;
    }
    if (this.gap > 0) return null;

    // A slow kart may be flat out everywhere and have no corners at all.
    const toTurn = c ? ahead(c.turn) : Infinity, lead = Math.max(1, u * 0.25);
    if (!this.done.turn && toTurn < lead && best < 60) {
      this.done.turn = true;
      this._set({ text: c.dir > 0 ? 'TURN IN ▶' : '◀ TURN IN', kind: 'turn', key: 'turn' + next });
    } else if (this.exit && this.exit.t < 1.5 && thr < 0.5 && brk < 0.2 && soon.need < dec * 0.3) {
      this.exit = null;
      this._set({ text: 'ACCELERATE', kind: 'go', key: 'exit' + next });
    } else if (this.cool <= 0 && this.lazy > 0.6) {
      this.cool = 4;
      this._set({ text: 'FULL THROTTLE', kind: 'go', key: 'full' });
    } else if (this.cool <= 0 && this.off > 0.9) {
      this.cool = 4;
      this._set({ text: dev > 0 ? '◀ FOLLOW THE LINE' : 'FOLLOW THE LINE ▶', kind: 'line', key: 'line' });
    }
    return this.cue;
  }
}
