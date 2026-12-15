// Pure track geometry: builds a dense, arc-length-parameterised centreline from a
// track definition and answers spatial queries. No DOM or Three.js dependency so it
// can be unit tested and used by the headless simulator.

const DS = 0.5; // sample spacing along the centreline, metres
export const STACK_R = 0.29; // tyre-stack radius (a stack of car tyres)

function catmullRomClosed(pts, samplesPerSeg = 24) {
  // Centripetal Catmull-Rom through a closed list of 2D points.
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const d = (a, b) => Math.max(1e-6, Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5);
    const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    for (let k = 0; k < samplesPerSeg; k++) {
      const t = t1 + ((t2 - t1) * k) / samplesPerSeg;
      const lerp = (a, b, ta, tb) => {
        const w = (t - ta) / (tb - ta);
        return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
      };
      const A1 = lerp(p0, p1, t0, t1), A2 = lerp(p1, p2, t1, t2), A3 = lerp(p2, p3, t2, t3);
      const B1 = lerp(A1, A2, t0, t2), B2 = lerp(A2, A3, t1, t3);
      out.push(lerp(B1, B2, t1, t2));
    }
  }
  return out;
}

function polylineLength(pts) {
  let L = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    L += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return L;
}

function resampleClosed(pts, step) {
  const n = pts.length;
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const total = cum[n];
  const count = Math.max(8, Math.round(total / step));
  const out = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const s = (k * total) / count;
    while (cum[seg + 1] < s) seg++;
    const a = pts[seg], b = pts[(seg + 1) % n];
    const w = (s - cum[seg]) / Math.max(1e-9, cum[seg + 1] - cum[seg]);
    out.push([a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w]);
  }
  return { pts: out, total };
}

function smoothClosed(arr, passes) {
  const n = arr.length;
  let a = Float64Array.from(arr);
  for (let p = 0; p < passes; p++) {
    const b = new Float64Array(n);
    for (let i = 0; i < n; i++) b[i] = (a[(i - 1 + n) % n] + 2 * a[i] + a[(i + 1) % n]) / 4;
    a = b;
  }
  return a;
}

function circumRadius(a, b, c) {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const cross = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  return cross < 1e-9 ? Infinity : (ab * bc * ca) / (2 * cross);
}

// Locally smooth points whose radius (measured over a ~3 m chord) is below minR.
function enforceMinRadius(pts, minR) {
  const n = pts.length;
  let p = pts.map((q) => [q[0], q[1]]);
  const span = 6;
  for (let it = 0; it < 400; it++) {
    const tight = new Uint8Array(n);
    let any = false;
    for (let i = 0; i < n; i++) {
      const r = circumRadius(p[(i - span + n) % n], p[i], p[(i + span) % n]);
      if (r < minR) {
        any = true;
        for (let o = -span * 2; o <= span * 2; o++) tight[(i + o + n) % n] = 1;
      }
    }
    if (!any) break;
    const q = p.map((v) => [v[0], v[1]]);
    for (let i = 0; i < n; i++) {
      if (!tight[i]) continue;
      const a = p[(i - 1 + n) % n], b = p[(i + 1) % n];
      q[i][0] = p[i][0] * 0.5 + (a[0] + b[0]) * 0.25;
      q[i][1] = p[i][1] * 0.5 + (a[1] + b[1]) * 0.25;
    }
    p = q;
  }
  return p;
}

function rotateToStraight(pts) {
  const n = pts.length;
  const head = (i) => { const a = pts[(i - 3 + n) % n], b = pts[(i + 3) % n]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  const straight = new Uint8Array(n);
  for (let i = 0; i < n; i++) { let d = head((i + 4) % n) - head(i); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; straight[i] = Math.abs(d) < 0.03 ? 1 : 0; }
  let best = [0, 0], st = -1;
  for (let c = 0; c < n * 2; c++) {
    const i = c % n;
    if (straight[i] && st < 0) st = c;
    if (!straight[i] && st >= 0) { if (c - st > best[1] - best[0]) best = [st, c]; st = -1; }
  }
  const startIdx = Math.floor(best[0] + (best[1] - best[0]) * 0.66) % n;
  return pts.slice(startIdx).concat(pts.slice(0, startIdx));
}

export class TrackModel {
  constructor(def) {
    this.def = def;
    this.halfWidth = def.widthM / 2;
    const raw = def.points;
    // Optional pre-scaled metres (OSM-derived tracks); otherwise map pixels scaled to lengthM.
    const dense = catmullRomClosed(raw, 24);
    const scale = def.lengthM / polylineLength(dense);
    let cx = 0, cy = 0;
    for (const p of raw) { cx += p[0]; cy += p[1]; }
    cx /= raw.length; cy /= raw.length;
    this.mapToWorld = (p) => [(p[0] - cx) * scale, (p[1] - cy) * scale];
    let world = dense.map((p) => this.mapToWorld(p));
    // Round off corners tighter than a kart can physically take (maps are stylised),
    // then rescale so the centreline still measures the published length.
    world = enforceMinRadius(resampleClosed(world, DS).pts, def.minRadiusM ?? 5.5);
    {
      const k = def.lengthM / polylineLength(world);
      world = world.map((p) => [p[0] * k, p[1] * k]);
      const base = this.mapToWorld;
      this.mapToWorld = (p) => { const w = base(p); return [w[0] * k, w[1] * k]; };
    }
    let { pts, total } = resampleClosed(world, DS);
    // Layouts from survey data have an arbitrary first point: start the lap two thirds of
    // the way down the longest straight so the grid sits on the straight.
    if (def.autoLayout) pts = rotateToStraight(pts);
    this.length = total;
    const n = (this.n = pts.length);
    this.ds = total / n;
    this.x = new Float64Array(n); this.z = new Float64Array(n);
    this.tx = new Float64Array(n); this.tz = new Float64Array(n);
    this.nx = new Float64Array(n); this.nz = new Float64Array(n); // right-hand normal
    this.s = new Float64Array(n);
    for (let i = 0; i < n; i++) { this.x[i] = pts[i][0]; this.z[i] = pts[i][1]; this.s[i] = i * this.ds; }
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      let dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      this.tx[i] = dx; this.tz[i] = dz;
      // Right-hand side of travel. With Y up, forward × up = (-tz, 0, tx).
      this.nx[i] = -dz; this.nz[i] = dx;
    }
    // Signed curvature (positive = turning right in world frame).
    const k = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 2 + n) % n, b = (i + 2) % n;
      const h1 = Math.atan2(this.tz[a], this.tx[a]), h2 = Math.atan2(this.tz[b], this.tx[b]);
      let dh = h2 - h1;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      k[i] = dh / (4 * this.ds);
    }
    this.curv = smoothClosed(k, 6);

    // Clearance to other parts of the track on each side, used to place barriers so they
    // never intrude onto a neighbouring section of the circuit.
    this.clearL = new Float64Array(n).fill(def.runoffM ?? 9);
    this.clearR = new Float64Array(n).fill(def.runoffM ?? 9);
    this._computeClearance();

    if (def.autoLayout) {
      this.corners = this._detectCorners();
      this.drs = this._detectDRS();
    } else {
      this.corners = (def.corners || []).map((c) => ({ ...c, i: this.nearestIndex(...this.mapToWorld(c.at)) }));
      this.corners.forEach((c) => { c.s = this.s[c.i]; });
      this.drs = (def.drs || []).map((z) => ({
        from: this.s[this.nearestIndex(...this.mapToWorld(z.from))],
        to: this.s[this.nearestIndex(...this.mapToWorld(z.to))],
      }));
    }
    // Signed lateral offset convention: positive = right side of travel.
    this.signConv = 1;
  }

  // Corners = peaks of |curvature| above a threshold, merged when closer than 15 m. Each
  // gets a generic coaching tip from its radius, direction and total angle.
  _detectCorners() {
    const n = this.n, k = this.curv, out = [];
    const thr = 0.035;
    let i = 0;
    // Start scanning on a straight so a corner is never split across the wrap.
    let start = 0;
    for (let j = 0; j < n; j++) if (Math.abs(k[j]) < 0.005) { start = j; break; }
    const seen = new Uint8Array(n);
    for (let c = 0; c < n; c++) {
      i = (start + c) % n;
      if (seen[i] || Math.abs(k[i]) < thr) continue;
      // Grow the corner region while curvature stays above a lower threshold, same sign.
      const sign = Math.sign(k[i]);
      let a = i, b = i, peak = i, angle = 0;
      while (Math.abs(k[(b + 1) % n]) > thr * 0.5 && Math.sign(k[(b + 1) % n]) === sign && b - i < n) { b++; }
      for (let m = a; m <= b; m++) { const q = m % n; seen[q] = 1; angle += k[q] * this.ds; if (Math.abs(k[q]) > Math.abs(k[peak % n])) peak = q; }
      const last = out[out.length - 1];
      const ps = this.s[peak % n];
      if (last && Math.sign(last.angle) === sign && ((ps - last.s + this.length) % this.length) < 15) {
        last.angle += angle; continue;
      }
      out.push({ i: peak % n, s: ps, angle, radius: 1 / Math.abs(k[peak % n]) });
    }
    out.sort((p, q) => p.s - q.s);
    return out.filter((c) => Math.abs(c.angle) > 0.35).map((c, idx) => {
      const dir = c.angle > 0 ? 'Right' : 'Left';
      const deg = Math.round(Math.abs(c.angle) * 180 / Math.PI);
      let kind, tip;
      if (deg > 135) { kind = 'hairpin'; tip = 'Brake in a straight line, turn in late, get the kart rotated before the throttle.'; }
      else if (c.radius < 9) { kind = 'tight'; tip = 'Slow in, fast out. Late apex and keep the exit clean.'; }
      else if (c.radius < 20) { kind = 'medium'; tip = 'Brush the brakes, carry speed to the apex, then flat.'; }
      else { kind = 'fast'; tip = 'Flat or a light lift. Smooth hands: do not scrub speed.'; }
      return { n: idx + 1, name: `T${idx + 1}`, i: c.i, s: c.s, tip: `${dir} ${kind}, ${deg}°. ${tip}` };
    });
  }

  // DRS zones: the two longest straights, starting 15 m after the corner exit.
  _detectDRS() {
    const n = this.n, k = this.curv, runs = [];
    let st = -1;
    for (let c = 0; c <= n * 2 && runs.length < 64; c++) {
      const i = c % n, straight = Math.abs(k[i]) < 0.012;
      if (straight && st < 0) st = c;
      if ((!straight || c === n * 2) && st >= 0) { if (st < n) runs.push([st, c - 1]); st = -1; }
    }
    return runs.map(([a, b]) => ({ a, b, len: (b - a) * this.ds }))
      .filter((r) => r.len > 100).sort((p, q) => q.len - p.len).slice(0, 2)
      .map((r) => ({ from: this.s[(r.a + 30) % n], to: this.s[(r.b - 40 + n) % n] }));
  }

  _computeClearance() {
    const n = this.n, hw = this.halfWidth;
    const maxRun = this.def.runoffM ?? 9;
    // Barrier placement on the "Voronoi" boundary: for each side, the largest runoff c
    // such that the barrier point (edge + c) is no closer to any other part of the
    // circuit than to its own section. Barriers between close sections then meet on the
    // midline instead of hugging the track or crossing each other in the infield.
    const stride = 2;
    const others = (i) => {
      const out = [];
      for (let j = 0; j < n; j += stride) {
        let ds = Math.abs(this.s[j] - this.s[i]);
        ds = Math.min(ds, this.length - ds);
        if (ds > 18) out.push(j);
      }
      return out;
    };
    const near = (px, pz, idx, lim) => {
      let m = Infinity;
      for (const j of idx) {
        const d = (this.x[j] - px) ** 2 + (this.z[j] - pz) ** 2;
        if (d < m) { m = d; if (m < lim) return Math.sqrt(m); }
      }
      return Math.sqrt(m);
    };
    for (let i = 0; i < n; i++) {
      // Only sections within reach matter; prefilter by distance for speed.
      const cand = others(i).filter((j) => (this.x[j] - this.x[i]) ** 2 + (this.z[j] - this.z[i]) ** 2 < (2 * (hw + maxRun) + 2) ** 2);
      for (const side of [-1, 1]) {
        let lo = 0, hi = maxRun;
        if (!cand.length) { lo = maxRun; } else {
          for (let it = 0; it < 9; it++) {
            const c = (lo + hi) / 2, d = hw + c;
            const px = this.x[i] + this.nx[i] * d * side, pz = this.z[i] + this.nz[i] * d * side;
            // Distance from the barrier point to the other section's centreline, minus its
            // half width, must be at least our own runoff c (point nearer to us than to it).
            if (near(px, pz, cand, 0) - hw >= c) lo = c; else hi = c;
          }
        }
        if (side < 0) this.clearL[i] = Math.max(0.6, lo); else this.clearR[i] = Math.max(0.6, lo);
      }
    }
    // On the inside of a corner the barrier must stay inside the turning radius, or the
    // offset curve folds over itself (barriers criss-crossing the infield at hairpins).
    const W = 14;
    for (let i = 0; i < n; i++) {
      let limL = Infinity, limR = Infinity;
      for (let o = -W; o <= W; o++) {
        const k = this.curv[(i + o + n) % n];
        if (Math.abs(k) < 1e-3) continue;
        const room = Math.max(0.6, 1 / Math.abs(k) - hw - 0.65);
        if (k > 0) limR = Math.min(limR, room); else limL = Math.min(limL, room);
      }
      this.clearL[i] = Math.min(this.clearL[i], limL);
      this.clearR[i] = Math.min(this.clearR[i], limR);
    }
    // Smooth so barriers do not zig-zag.
    const sl = smoothClosed(this.clearL, 8), sr = smoothClosed(this.clearR, 8);
    for (let i = 0; i < n; i++) {
      this.clearL[i] = Math.min(this.clearL[i], sl[i]);
      this.clearR[i] = Math.min(this.clearR[i], sr[i]);
    }
  }

  wrapS(s) { s %= this.length; return s < 0 ? s + this.length : s; }
  indexAt(s) { return Math.floor(this.wrapS(s) / this.ds) % this.n; }

  nearestIndex(x, z) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < this.n; i++) {
      const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  // Project a world point onto the centreline. `hint` is the previous index; searching a
  // window around it keeps projection stable where sections of the track run close by.
  project(x, z, hint = -1, out = {}) {
    const n = this.n;
    let best = 0;
    if (hint < 0) best = this.nearestIndex(x, z);
    else {
      let bd = Infinity;
      for (let o = -30; o <= 30; o++) {
        const i = (hint + o + n) % n;
        const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      if (bd > 15 * 15) best = this.nearestIndex(x, z);
    }
    const dx = x - this.x[best], dz = z - this.z[best];
    const along = dx * this.tx[best] + dz * this.tz[best];
    out.i = best;
    out.s = this.wrapS(this.s[best] + along);
    out.d = dx * this.nx[best] + dz * this.nz[best];
    return out;
  }

  // World position at arc length s with lateral offset d (positive = right).
  pointAt(s, d = 0, out = {}) {
    const f = this.wrapS(s) / this.ds;
    const i = Math.floor(f) % this.n, j = (i + 1) % this.n, w = f - Math.floor(f);
    const x = this.x[i] + (this.x[j] - this.x[i]) * w, z = this.z[i] + (this.z[j] - this.z[i]) * w;
    const nx = this.nx[i] + (this.nx[j] - this.nx[i]) * w, nz = this.nz[i] + (this.nz[j] - this.nz[i]) * w;
    out.x = x + nx * d; out.z = z + nz * d;
    out.heading = Math.atan2(this.tz[i], this.tx[i]);
    return out;
  }

  inDRS(s) {
    for (const z of this.drs) {
      if (z.from <= z.to ? s >= z.from && s <= z.to : s >= z.from || s <= z.to) return true;
    }
    return false;
  }

  // Tyre-barrier stacks (shared by rendering and physics so the visible tyres are exactly
  // the collision shapes). Placed along each side at the barrier clearance, de-duplicated
  // where sides meet, and dropped wherever a stack would sit on or right next to the
  // driving surface of any section of the circuit.
  get stacks() { return (this._stacks ||= this._buildStacks()); }

  // ---- Pit lane (drivable) ----
  // Laid out on the outside of the straight before the start line, in track (s, d)
  // coordinates: an entry ramp from the track edge to the pit lane, the lane through the
  // paddock apron, and an exit ramp back to the track. Shared by physics (surface, tyre
  // gaps, speed limiter) and rendering (venue.js) so they always match.
  get pit() {
    if (this._pit !== undefined) return this._pit;
    if (this.def.indoor || this.def.pit === false) return (this._pit = null);
    const i0 = this.indexAt(0);
    const out = this.clearL[i0] >= this.clearR[i0] ? -1 : 1;
    const clr0 = out < 0 ? this.clearL[i0] : this.clearR[i0];
    const hw = this.halfWidth;
    const wallOff = hw + clr0 + 1.4; // paddock pit wall line (|d|)
    const p = {
      out, clr0, wallOff,
      laneOff: wallOff + 4.7, laneHalf: 2.2,
      sEntry0: -128, sEntry1: -110, sLane1: -66, sExit1: -50, // relative to the start line
      apron: { s0: -111, s1: -65, d0: wallOff + 0.3, d1: wallOff + 16 },
      paddockS: -88,
    };
    return (this._pit = p);
  }

  // Solid paddock furniture (parked karts, booth, racks): circles in world coordinates.
  // The paddock sits beside the pit lane, 88 m before the line; venue.js draws it from the
  // same layout, and physics collides with these, in the browser, in tests and in Unreal.
  get obstacles() {
    if (this._obstacles !== undefined) return this._obstacles;
    const pit = this.pit;
    if (!pit) return (this._obstacles = []);
    const L = 46, local = [
      ...Array.from({ length: 8 }, (_, k) => ({ x: -L / 2 + 3 + k * 4.2, z: 9.2, r: 1.0 })),
      { x: 7, z: 1.2, r: 1.3 }, { x: -18, z: 14.7, r: 1.4 }, { x: 21, z: 13.5, r: 1.0 }, { x: 20, z: 14.6, r: 0.9 },
    ];
    const out = pit.out, p = this.pointAt(-88, out * (this.halfWidth + pit.clr0 + 1.4));
    const ry = -p.heading + (out < 0 ? Math.PI : 0), c = Math.cos(ry), s = Math.sin(ry);
    // Same as a three.js Object3D at p with rotation.y = ry: x' = x c + z s, z' = -x s + z c.
    return (this._obstacles = local.map((o) => ({ x: p.x + o.x * c + o.z * s, z: p.z - o.x * s + o.z * c, r: o.r })));
  }
  set obstacles(v) { this._obstacles = v; }

  // Signed distance along the lap from the start line, wrapped to (-L/2, L/2].
  relS(s) { let r = this.wrapS(s); if (r > this.length / 2) r -= this.length; return r; }

  // Pit-lane centre |d| at relative s (smooth ramps), or null outside the lane's range.
  pitCentre(rs) {
    const p = this.pit;
    if (!p || rs < p.sEntry0 || rs > p.sExit1) return null;
    const sm = (t) => t * t * (3 - 2 * t);
    const edge = this.halfWidth - 1.2;
    if (rs < p.sEntry1) return edge + (p.laneOff - edge) * sm((rs - p.sEntry0) / (p.sEntry1 - p.sEntry0));
    if (rs > p.sLane1) return p.laneOff + (edge - p.laneOff) * sm((rs - p.sLane1) / (p.sExit1 - p.sLane1));
    return p.laneOff;
  }

  // Is the point (s, d) on the pit lane or the paddock apron?
  inPit(s, d) {
    const p = this.pit;
    if (!p || Math.sign(d) !== p.out) return false;
    const rs = this.relS(s), ad = Math.abs(d);
    const c = this.pitCentre(rs);
    if (c !== null && Math.abs(ad - c) < p.laneHalf + 0.3 && ad > this.halfWidth - 0.2) return true;
    const a = p.apron;
    return rs > a.s0 && rs < a.s1 && ad > a.d0 && ad < a.d1;
  }

  _buildStacks() {
    const hw = this.halfWidth, R = STACK_R, n = this.n;
    const cg = new Map(), cell = 4;
    for (let i = 0; i < n; i += 2) {
      const key = Math.floor(this.x[i] / cell) + ',' + Math.floor(this.z[i] / cell);
      if (!cg.has(key)) cg.set(key, []);
      cg.get(key).push(i);
    }
    const centreDist = (x, z) => {
      const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
      let m = Infinity;
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
        for (const i of cg.get((cx + a) + ',' + (cz + b)) || []) m = Math.min(m, (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2);
      }
      return Math.sqrt(m);
    };
    const occ = new Map(); // 0.5 m occupancy grid for de-duplication
    const occKey = (x, z) => Math.floor(x / 0.5) + ',' + Math.floor(z / 0.5);
    const tooClose = (x, z) => {
      const cx = Math.floor(x / 0.5), cz = Math.floor(z / 0.5);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        for (const p of occ.get((cx + a) + ',' + (cz + b)) || []) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < 0.5 * 0.5) return true;
      }
      return false;
    };
    const list = [];
    for (let i = 0; i < n; i++) {
      for (const side of [-1, 1]) {
        const clear = side > 0 ? this.clearR[i] : this.clearL[i];
        const d = side * (hw + clear + R + 0.01);
        const x = this.x[i] + this.nx[i] * d, z = this.z[i] + this.nz[i] * d;
        if (tooClose(x, z)) continue;
        // Leave openings in the tyre wall where the pit ramps cross it.
        if (this.pit && side === this.pit.out) {
          const c = this.pitCentre(this.relS(this.s[i]));
          const rs = this.relS(this.s[i]);
          if (c !== null && (rs < this.pit.sEntry1 + 3 || rs > this.pit.sLane1 - 3)) continue;
        }
        if (centreDist(x, z) < hw + R + 0.3) continue; // would intrude on a track surface
        const k = occKey(x, z);
        if (!occ.has(k)) occ.set(k, []);
        occ.get(k).push([x, z]);
        list.push({ x, z, i, side, clear });
      }
    }
    // 2 m collision grid.
    this.stackGrid = new Map();
    list.forEach((st, k) => {
      const key = Math.floor(st.x / 2) + ',' + Math.floor(st.z / 2);
      if (!this.stackGrid.has(key)) this.stackGrid.set(key, []);
      this.stackGrid.get(key).push(k);
    });
    return list;
  }

  // Kerbs are placed where curvature is high: inside of the corner gets a kerb,
  // and the outside on tighter corners.
  kerbSides(i) {
    const k = this.curv[i];
    const a = Math.abs(k);
    if (a < 0.025) return { left: false, right: false };
    const inside = k > 0 ? 'right' : 'left';
    const outside = a > 0.045;
    return { left: inside === 'left' || outside, right: inside === 'right' || outside };
  }
}
