// Simulation world: track, racing line, karts, AI, surfaces, barriers, kart-to-kart
// collisions and timing. Runs at a fixed step and has no rendering dependency, so the
// same code runs in the browser and in headless tests.
import { TrackModel, STACK_R } from '../track/trackModel.js';
import { computeRacingLine, speedProfile, brakePoints } from '../track/racingLine.js';
import { Kart } from '../physics/kart.js';
import { KART_SPECS } from '../physics/kartSpecs.js';
import { AIDriver, AI_TIERS } from '../ai/aiDriver.js';

export const PHYS_DT = 1 / 240;

const SURF = {
  asphalt: { grip: 1, drag: 0 },
  pit: { grip: 0.98, drag: 0 },
  kerb: { grip: 0.94, drag: 0.01 },
  grass: { grip: 0.55, drag: 0.24 },
};

// Track geometry, racing line and speed profiles depend only on the track (and kart/tier),
// so they are computed once per track and shared by every World built on it. This makes
// restarting a session or returning to the menu instant.
const TRACK_CACHE = new Map();
export const isTrackCached = (id) => TRACK_CACHE.has(id);
// The racing line is optimised per kart family (spec.line): a 32 HP kart needs a different
// line from a 10 HP one.
function trackData(def, spec) {
  let d = TRACK_CACHE.get(def.id);
  if (!d) TRACK_CACHE.set(def.id, (d = { track: new TrackModel(def), lines: new Map() }));
  const ref = (spec || KART_SPECS[def.karts[0]]).line;
  let l = d.lines.get(ref);
  if (!l) d.lines.set(ref, (l = { track: d.track, line: computeRacingLine(d.track, { spec: KART_SPECS[ref] }), profiles: new Map() }));
  return l;
}

export class World {
  constructor(trackDef, opts = {}) {
    const td = trackData(trackDef, opts.spec);
    this.track = td.track;
    this.line = td.line;
    this.karts = [];
    this.ais = [];
    this.time = 0;
    this.drsEnabled = !!opts.drs;
    this.damageEnabled = !!opts.damage;
    this.events = []; // collision / kerb events consumed by audio, rumble, replay
    this._profiles = td.profiles;
    this.lapsTarget = opts.laps ?? 0;
    this.phase = 'running'; // 'grid' | 'running' | 'finished'
    this.finishOrder = [];
  }

  profileFor(spec, tier) {
    const key = spec.id + ':' + (tier ? tier.id : 'ideal');
    let p = this._profiles.get(key);
    if (!p) {
      p = speedProfile(this.line, spec, { gripScale: tier ? tier.grip : 1, topScale: tier ? tier.top ?? 1 : 1 });
      this._profiles.set(key, p);
    }
    return p;
  }

  idealProfile(spec) { return this.profileFor(spec, null); }
  brakeMarkers(spec) { return brakePoints(this.track, this.idealProfile(spec)); }

  addKart(spec, opts = {}) {
    const k = new Kart(spec, { id: this.karts.length, isPlayer: opts.isPlayer });
    k.name = opts.name ?? `Kart ${k.id + 1}`;
    k.color = opts.color ?? spec.color;
    k.state = {
      proj: { i: 0, s: 0, d: 0 }, lap: 0, lapStart: 0, lastLap: null, bestLap: null,
      sector: 0, sectorStart: 0, sectors: [null, null, null], lastSectors: [null, null, null],
      valid: true, progress: 0, finished: false, finishTime: null, lapTimes: [], offTrack: false,
      checkpoint: 0, surface: 'asphalt',
    };
    this.karts.push(k);
    if (opts.ai) this.ais.push(new AIDriver(k, this, opts.ai, opts.seed ?? k.id * 7919 + 13));
    return k;
  }

  // Grid slots behind the start line, two abreast and staggered.
  gridSlot(slot) {
    const row = Math.floor(slot / 2), side = slot % 2 === 0 ? -1 : 1;
    const s = -6 - row * 4.2 - (side > 0 ? 2.1 : 0);
    return this.track.pointAt(s, side * 1.6);
  }

  placeOnGrid(k, slot) {
    const p = this.gridSlot(slot);
    k.reset(p.x, p.z, p.heading);
    this._initProgress(k);
  }

  placeAt(k, s, d = 0) {
    const p = this.track.pointAt(s, d);
    k.reset(p.x, p.z, p.heading);
    this._initProgress(k);
  }

  _initProgress(k) {
    const st = k.state;
    this.track.project(k.x, k.z, -1, st.proj);
    // Karts behind the line start on lap 0 and complete lap 1 on crossing it.
    st.lap = 0; st.checkpoint = st.proj.s > this.track.length / 2 ? 2 : 0;
    st.lapStart = this.time; st.sectorStart = this.time; st.valid = true;
    st.finished = false; st.finishTime = null; st.lapTimes = [];
    st.prevS = st.proj.s;
    st.started = st.proj.s < this.track.length / 2; // already past the line (practice starts)
    st.progress = this._progressOf(k);
  }

  _progressOf(k) {
    const st = k.state, L = this.track.length;
    const s = st.proj.s;
    // Before the first crossing the kart is behind the line: s near L counts as negative.
    const rel = st.started ? s : s - L;
    return st.lap * L + rel;
  }

  surfaceAt(k) {
    const st = k.state, tr = this.track;
    const d = st.proj.d, ad = Math.abs(d), hw = tr.halfWidth;
    if (ad <= hw) return 'asphalt';
    if (tr.inPit(st.proj.s, d)) return 'pit';
    const sides = tr.kerbSides(st.proj.i);
    if (ad <= hw + 1.0 && (d > 0 ? sides.right : sides.left)) return 'kerb';
    return 'grass';
  }

  // Kart directly ahead (same direction, within `range` metres along the track).
  kartAhead(k, range) {
    let best = null;
    const L = this.track.length;
    for (const o of this.karts) {
      if (o === k) continue;
      let gap = o.state.proj.s - k.state.proj.s;
      if (gap < -L / 2) gap += L; else if (gap > L / 2) gap -= L;
      if (gap > 0.5 && gap < range && (!best || gap < best.gap)) best = { kart: o, gap };
    }
    return best;
  }

  // Kart directly behind (within `range` metres along the track).
  kartBehind(k, range) {
    let best = null;
    const L = this.track.length;
    for (const o of this.karts) {
      if (o === k) continue;
      let gap = k.state.proj.s - o.state.proj.s;
      if (gap < -L / 2) gap += L; else if (gap > L / 2) gap -= L;
      if (gap > 0.5 && gap < range && (!best || gap < best.gap)) best = { kart: o, gap };
    }
    return best;
  }

  // Slipstream: a kart running close behind another in its wake gets less aero drag.
  _drafting() {
    for (const k of this.karts) {
      k.draft = 1;
      if (k.remote || k.u < 8) continue;
      const a = this.kartAhead(k, 9);
      if (!a) continue;
      if (Math.abs(a.kart.state.proj.d - k.state.proj.d) < 1.1) k.draft = 1 - 0.38 * (1 - a.gap / 9);
    }
  }

  step(dt = PHYS_DT) {
    this.time += dt;
    if (((this._draftN = (this._draftN || 0) + 1) & 7) === 0) this._drafting();
    for (const ai of this.ais) if (!ai.kart.state.finished || ai.kart.state.coolDown) ai.update(dt);
    const tr = this.track;
    for (const k of this.karts) {
      const st = k.state;
      if (k.remote) continue; // online opponents are driven by network state
      if (this.phase === 'grid') { k.setInputs(0, 1, k.steer); }
      const surf = this.surfaceAt(k);
      st.surface = surf;
      k.surface = surf;
      k.kerb = surf === 'kerb' ? 1 : 0;
      k.pitLimiter = surf === 'pit';
      k.step(dt, SURF[surf]);
      tr.project(k.x, k.z, st.proj.i, st.proj);
      this._barrier(k);
    }
    this._kartCollisions();
    for (const k of this.karts) {
      if (!k.remote) { this._timing(k); continue; }
      // Remote karts report their own laps and finish; mirror them into the classification.
      if (k.state.finished && !this.finishOrder.includes(k.id)) {
        this.finishOrder.push(k.id);
        if (this.finishOrder.length === this.karts.length) this.phase = 'finished';
      }
    }
  }

  // Kart hitbox = the tubular bumper rim: a rounded rectangle covered by six circles.
  _kartCircles(k, out) {
    const ch = Math.cos(k.h), sh = Math.sin(k.h), pts = k.hitPts;
    for (let c = 0; c < pts.length; c++) {
      const [lx, lz] = pts[c];
      out[c * 2] = k.x + lx * ch - lz * sh;
      out[c * 2 + 1] = k.z + lx * sh + lz * ch;
    }
    return out;
  }

  // Resolve a circle (world cx, cz, radius r) of kart k against a contact normal.
  _resolve(k, cx, cz, r, nx, nz, pen, e, scrub) {
    k.x += nx * pen; k.z += nz * pen;
    const vel = k.worldVelocity((this._tmpV ||= {}));
    const rx = cx - k.x, rz = cz - k.z;
    const pvx = vel.x - k.r * rz, pvz = vel.z + k.r * rx;
    const vn = pvx * nx + pvz * nz;
    if (vn >= 0) return 0;
    const rn = rx * nz - rz * nx;
    const j = (-(1 + e) * vn) / (1 / k.spec.mass + (rn * rn) / k.Iz);
    k.applyImpulse(nx * j, nz * j, cx, cz);
    const v2 = k.worldVelocity(vel);
    const tx = -nz, tz = nx, vt = v2.x * tx + v2.z * tz;
    k.setWorldVelocity(v2.x - tx * vt * scrub, v2.z - tz * vt * scrub);
    return -vn;
  }

  _barrier(k) {
    const tr = this.track, st = k.state, R = STACK_R;
    const c = this._kartCircles(k, (this._tmpC ||= new Float64Array(12)));
    const r = k.hitR, stacks = tr.stacks, grid = tr.stackGrid;
    let hit = null;
    for (let e = 0; e < 6; e++) {
      const cx = c[e * 2], cz = c[e * 2 + 1];
      const gx = Math.floor(cx / 2), gz = Math.floor(cz / 2);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const cell = grid.get((gx + a) + ',' + (gz + b));
        if (!cell) continue;
        for (const si of cell) {
          const s = stacks[si];
          let dx = cx - s.x, dz = cz - s.z;
          const d2 = dx * dx + dz * dz, minD = r + R;
          if (d2 >= minD * minD || d2 < 1e-9) continue;
          const d = Math.sqrt(d2);
          dx /= d; dz /= d;
          // The tyre walls absorb most of the energy (low restitution) and scrub speed.
          const vn = this._resolve(k, cx, cz, r, dx, dz, minD - d, 0.25, 0.1);
          if (vn > 0 && (!hit || vn > hit.vn)) hit = { vn, nx: dx, nz: dz, x: s.x + dx * R, z: s.z + dz * R, zone: e < 2 ? 'rear' : e > 3 ? 'front' : dz * Math.cos(k.h) - dx * Math.sin(k.h) > 0 ? 'left' : 'right' };
        }
      }
    }
    // Safety net behind the tyres (never visible): stops a kart escaping through a gap.
    const tmp = (this._tmpP ||= {});
    tr.project(k.x, k.z, st.proj.i, tmp);
    const i = tmp.i, limR = tr.halfWidth + tr.clearR[i] + 1.4, limL = -(tr.halfWidth + tr.clearL[i] + 1.4);
    if (tr.inPit(tmp.s, tmp.d) || (tr.pit && Math.sign(tmp.d) === tr.pit.out && tr.pitCentre(tr.relS(tmp.s)) !== null)) {
      // In the pit area: collide with paddock obstacles (parked karts, booth, racks) only.
      for (const ob of tr.obstacles || []) {
        for (let e = 0; e < 6; e++) {
          const cx = c[e * 2], cz = c[e * 2 + 1];
          let dx = cx - ob.x, dz = cz - ob.z;
          const d2 = dx * dx + dz * dz, minD = r + ob.r;
          if (d2 >= minD * minD || d2 < 1e-9) continue;
          const dd = Math.sqrt(d2); dx /= dd; dz /= dd;
          const vn = this._resolve(k, cx, cz, r, dx, dz, minD - dd, 0.2, 0.15);
          if (vn > 0 && (!hit || vn > hit.vn)) hit = { vn, nx: dx, nz: dz, x: ob.x + dx * ob.r, z: ob.z + dz * ob.r, zone: 'front' };
        }
      }
    } else if (tmp.d > limR) this._resolve(k, k.x, k.z, 0, -tr.nx[i], -tr.nz[i], tmp.d - limR, 0.2, 0.2);
    else if (tmp.d < limL) this._resolve(k, k.x, k.z, 0, tr.nx[i], tr.nz[i], limL - tmp.d, 0.2, 0.2);
    if (hit) this._impact(k, hit.vn, hit.nx, hit.nz, 'barrier', hit.zone, null, hit.x, hit.z);
  }

  _kartCollisions() {
    const ks = this.karts, nK = ks.length;
    const a = (this._ca ||= new Float64Array(12)), b = (this._cb ||= new Float64Array(12));
    for (let p = 0; p < nK; p++) {
      for (let q = p + 1; q < nK; q++) {
        const A = ks[p], B = ks[q];
        if (A.ghostOnly || B.ghostOnly) continue;
        if ((A.x - B.x) ** 2 + (A.z - B.z) ** 2 > 12) continue;
        this._kartCircles(A, a); this._kartCircles(B, b);
        let best = null;
        for (let ea = 0; ea < 6; ea++) for (let eb = 0; eb < 6; eb++) {
          const ax = a[ea * 2], az = a[ea * 2 + 1], bx = b[eb * 2], bz = b[eb * 2 + 1];
          const dx = bx - ax, dz = bz - az, minD = A.hitR + B.hitR;
          const d2 = dx * dx + dz * dz;
          if (d2 >= minD * minD || d2 < 1e-9) continue;
          const pen = minD - Math.sqrt(d2);
          if (!best || pen > best.pen) best = { pen, ax, az, bx, bz, dx, dz };
        }
        if (!best) continue;
        // Resolve the deepest contact pair (avoids multi-impulse jitter between rims).
        const dist = Math.hypot(best.dx, best.dz), dx = best.dx / dist, dz = best.dz / dist;
        if (A.remote && B.remote) continue;
        const ima = A.remote ? 0 : 1 / A.spec.mass, imb = B.remote ? 0 : 1 / B.spec.mass;
        const wa = ima / (ima + imb), wb = imb / (ima + imb);
        A.x -= dx * best.pen * wa; A.z -= dz * best.pen * wa;
        B.x += dx * best.pen * wb; B.z += dz * best.pen * wb;
        const cx = (best.ax + best.bx) / 2, cz = (best.az + best.bz) / 2;
        const va = A.worldVelocity({}), vb = B.worldVelocity({});
        const rax = cx - A.x, raz = cz - A.z, rbx = cx - B.x, rbz = cz - B.z;
        const vrel = ((vb.x - B.r * rbz) - (va.x - A.r * raz)) * dx + ((vb.z + B.r * rbx) - (va.z + A.r * rax)) * dz;
        if (vrel >= 0) continue;
        const e = 0.35;
        const rna = rax * dz - raz * dx, rnb = rbx * dz - rbz * dx;
        const j = (-(1 + e) * vrel) / (ima + imb + (A.remote ? 0 : (rna * rna) / A.Iz) + (B.remote ? 0 : (rnb * rnb) / B.Iz));
        if (!A.remote) A.applyImpulse(-dx * j, -dz * j, cx, cz);
        if (!B.remote) B.applyImpulse(dx * j, dz * j, cx, cz);
        const zone = (k, px, pz) => {
          const ch = Math.cos(k.h), sh = Math.sin(k.h);
          const lx = (px - k.x) * ch + (pz - k.z) * sh, ly = -(px - k.x) * sh + (pz - k.z) * ch;
          return Math.abs(lx) > Math.abs(ly) * 1.2 ? (lx > 0 ? 'front' : 'rear') : ly > 0 ? 'right' : 'left';
        };
        this._impact(A, -vrel, -dx, -dz, 'kart', zone(A, cx, cz), B, cx, cz);
        this._impact(B, -vrel, dx, dz, 'kart', zone(B, cx, cz), A, cx, cz);
      }
    }
  }

  _impact(k, speed, nx, nz, kind, zone, other = null, cx = k.x, cz = k.z) {
    if (speed < 0.4) return;
    this.events.push({ t: this.time, kart: k.id, kind, speed, zone, other: other ? other.id : -1, x: k.x, z: k.z, nx, nz, cx, cz });
    if (this.damageEnabled && speed > 2.5) {
      const amt = Math.min(0.5, (speed - 2.5) * 0.04);
      const d = k.damage;
      d[zone] = Math.min(1, d[zone] + amt);
      d.total = Math.min(1, d.total + amt * 0.5);
    }
  }

  _timing(k) {
    const st = k.state, tr = this.track, L = tr.length;
    const s = st.proj.s, prev = st.prevS ?? s;
    st.prevS = s;
    const off = Math.abs(st.proj.d) > tr.halfWidth + 1.3 && st.surface !== 'pit';
    st.offTrack = off;
    if (off) st.valid = false;
    // Sector checkpoints at thirds; a lap only counts after both are passed in order.
    if (st.checkpoint === 0 && s > L / 3 && s < L / 2 && prev <= L / 3) { st.checkpoint = 1; this._sector(k, 0); }
    else if (st.checkpoint === 1 && s > (2 * L) / 3 && prev <= (2 * L) / 3) { st.checkpoint = 2; this._sector(k, 1); }
    const crossed = prev > L - 40 && s < 40;
    if (crossed) {
      if (!st.started) {
        st.started = true; st.lapStart = this.time; st.sectorStart = this.time; st.checkpoint = 0; st.valid = true;
      } else if (st.checkpoint === 2) {
        this._sector(k, 2);
        const lapTime = this.time - st.lapStart;
        st.lap++;
        st.lastLap = { time: lapTime, valid: st.valid, sectors: [...st.sectors] };
        st.lapTimes.push(st.lastLap);
        if (st.valid && (st.bestLap == null || lapTime < st.bestLap)) st.bestLap = lapTime;
        st.lapStart = this.time; st.sectorStart = this.time; st.checkpoint = 0; st.valid = true;
        st.sectors = [null, null, null];
        this.events.push({ t: this.time, kart: k.id, kind: 'lap', lapTime, valid: st.lastLap.valid });
        if (this.lapsTarget > 0 && !st.finished && (st.lap >= this.lapsTarget || this.finishOrder.length > 0)) {
          st.finished = true; st.finishTime = this.time; st.coolDown = true;
          this.finishOrder.push(k.id);
          if (this.finishOrder.length === this.karts.length) this.phase = 'finished';
        }
      }
    }
    st.progress = this._progressOf(k);
  }

  _sector(k, idx) {
    const st = k.state;
    st.sectors[idx] = this.time - st.sectorStart;
    st.sectorStart = this.time;
  }

  standings() {
    return [...this.karts].sort((a, b) => {
      const fa = a.state.finished, fb = b.state.finished;
      if (fa && fb) return this.finishOrder.indexOf(a.id) - this.finishOrder.indexOf(b.id);
      if (fa) return -1; if (fb) return 1;
      return b.state.progress - a.state.progress;
    });
  }

  resetKartToTrack(k) {
    const st = k.state;
    const s = st.proj.s;
    const p = this.track.pointAt(s, Math.max(-1.5, Math.min(1.5, st.proj.d * 0.3)));
    const keepLap = st.lap, started = st.started, cp = st.checkpoint, ls = st.lapStart, ss = st.sectorStart, secs = st.sectors;
    k.reset(p.x, p.z, p.heading);
    this.track.project(k.x, k.z, st.proj.i, st.proj);
    Object.assign(st, { lap: keepLap, started, checkpoint: cp, lapStart: ls, sectorStart: ss, sectors: secs, prevS: st.proj.s, valid: false });
  }
}

export { AI_TIERS };
