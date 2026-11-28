// Pure track geometry: builds a dense, arc-length-parameterised centreline from a
// track definition and answers spatial queries. No DOM or Three.js dependency so it
// can be unit tested and used by the headless simulator.

const DS = 0.5; // sample spacing along the centreline, metres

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

export class TrackModel {
  constructor(def) {
    this.def = def;
    this.halfWidth = def.widthM / 2;
    const raw = def.points;
    // Optional pre-scaled metres (OSM-derived tracks); otherwise map pixels scaled to lengthM.
    const dense = catmullRomClosed(raw, 24);
    const scale = def.unitsAreMetres ? 1 : def.lengthM / polylineLength(dense);
    let cx = 0, cy = 0;
    for (const p of raw) { cx += p[0]; cy += p[1]; }
    cx /= raw.length; cy /= raw.length;
    this.mapToWorld = (p) => [(p[0] - cx) * scale, (p[1] - cy) * scale];
    let world = dense.map((p) => this.mapToWorld(p));
    // Round off corners tighter than a kart can physically take (maps are stylised),
    // then rescale so the centreline still measures the published length.
    world = enforceMinRadius(resampleClosed(world, DS).pts, def.minRadiusM ?? 5.5);
    if (!def.unitsAreMetres) {
      const k = def.lengthM / polylineLength(world);
      world = world.map((p) => [p[0] * k, p[1] * k]);
      const base = this.mapToWorld;
      this.mapToWorld = (p) => { const w = base(p); return [w[0] * k, w[1] * k]; };
    }
    const { pts, total } = resampleClosed(world, DS);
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

    this.corners = (def.corners || []).map((c) => ({ ...c, i: this.nearestIndex(...this.mapToWorld(c.at)) }));
    this.corners.forEach((c) => { c.s = this.s[c.i]; });
    this.drs = (def.drs || []).map((z) => ({
      from: this.s[this.nearestIndex(...this.mapToWorld(z.from))],
      to: this.s[this.nearestIndex(...this.mapToWorld(z.to))],
    }));
    // Signed lateral offset convention: positive = right side of travel.
    this.signConv = 1;
  }

  _computeClearance() {
    const n = this.n, hw = this.halfWidth;
    const maxRun = this.def.runoffM ?? 9;
    const stride = 2;
    for (let i = 0; i < n; i += 1) {
      let cl = maxRun, cr = maxRun;
      for (let j = 0; j < n; j += stride) {
        let ds = Math.abs(this.s[j] - this.s[i]);
        ds = Math.min(ds, this.length - ds);
        if (ds < 25) continue;
        const dx = this.x[j] - this.x[i], dz = this.z[j] - this.z[i];
        const fwd = dx * this.tx[i] + dz * this.tz[i];
        if (Math.abs(fwd) > 4) continue;
        const lat = dx * this.nx[i] + dz * this.nz[i];
        // Distance between edges of the two sections, split evenly between them.
        const gap = (Math.abs(lat) - 2 * hw) / 2;
        if (lat > 0) cr = Math.min(cr, gap); else cl = Math.min(cl, gap);
      }
      this.clearL[i] = Math.max(0.6, cl);
      this.clearR[i] = Math.max(0.6, cr);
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
