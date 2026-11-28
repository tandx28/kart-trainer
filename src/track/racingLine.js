// Racing line: minimum-curvature line within track limits, then a quasi-steady-state
// speed profile (corner speed from lateral grip, forward pass for traction/power,
// backward pass for braking). The same line and profile drive the AI, the on-track
// overlay, brake markers and the speed-zone colouring.

const G = 9.81;

export function computeRacingLine(track, opts = {}) {
  const margin = opts.margin ?? 1.0; // kart half-width plus safety
  const step = opts.step ?? 4; // optimise every `step` samples (2 m)
  const n = track.n;
  const m = Math.floor(n / step);
  const lim = track.halfWidth - margin;
  const off = new Float64Array(m);
  const bx = new Float64Array(m), bz = new Float64Array(m), nx = new Float64Array(m), nz = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const i = k * step;
    bx[k] = track.x[i]; bz[k] = track.z[i]; nx[k] = track.nx[i]; nz[k] = track.nz[i];
  }
  // Iterative curvature minimisation: move each point along its normal towards the
  // midpoint of its neighbours (a discrete Laplacian), clamped to the track limits.
  const iters = opts.iters ?? 3000;
  for (let it = 0; it < iters; it++) {
    const relax = it < iters * 0.7 ? 0.9 : 0.5;
    for (let k = 0; k < m; k++) {
      const p = (k - 1 + m) % m, q = (k + 1) % m;
      const px = bx[p] + nx[p] * off[p], pz = bz[p] + nz[p] * off[p];
      const qx = bx[q] + nx[q] * off[q], qz = bz[q] + nz[q] * off[q];
      const mx = (px + qx) / 2 - bx[k], mz = (pz + qz) / 2 - bz[k];
      const target = mx * nx[k] + mz * nz[k];
      let o = off[k] + (target - off[k]) * relax;
      off[k] = Math.max(-lim, Math.min(lim, o));
    }
  }
  // Expand back to full resolution by linear interpolation.
  const offset = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const f = i / step, k = Math.floor(f) % m, k2 = (k + 1) % m, w = f - Math.floor(f);
    offset[i] = off[k] + (off[k2] - off[k]) * w;
  }
  const x = new Float64Array(n), z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = track.x[i] + track.nx[i] * offset[i];
    z[i] = track.z[i] + track.nz[i] * offset[i];
  }
  // Curvature of the line and the distance between consecutive line points.
  const curv = new Float64Array(n), segLen = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 6 + n) % n, b = (i + 6) % n;
    const ax = x[i] - x[a], az = z[i] - z[a], bx2 = x[b] - x[i], bz2 = z[b] - z[i];
    const cross = ax * bz2 - az * bx2;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx2, bz2), lc = Math.hypot(x[b] - x[a], z[b] - z[a]);
    curv[i] = (2 * cross) / Math.max(1e-6, la * lb * lc);
    const j = (i + 1) % n;
    segLen[i] = Math.hypot(x[j] - x[i], z[j] - z[i]);
  }
  // Light smoothing removes residual kinks from the 2 m optimisation grid.
  for (let pass = 0; pass < 4; pass++) {
    const c = Float64Array.from(curv);
    for (let i = 0; i < n; i++) curv[i] = (c[(i - 1 + n) % n] + 2 * c[i] + c[(i + 1) % n]) / 4;
  }
  return { offset, x, z, curv, segLen, n };
}

// Speed profile for a kart spec along a racing line. `gripScale` lets AI tiers drive
// below the limit. Returns speeds (m/s) and the ideal lap time.
export function speedProfile(line, spec, opts = {}) {
  const n = line.n;
  const gripScale = opts.gripScale ?? 1;
  const mu = spec.mu * gripScale * 0.92; // usable grip in steady cornering
  const vTop = spec.topSpeed * (opts.topScale ?? 1);
  const m = spec.mass;
  const power = spec.hp * 745.7 * 0.95;
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(line.curv[i]);
    v[i] = Math.min(vTop, k > 1e-5 ? Math.sqrt((mu * G) / k) : vTop);
  }
  const accel = (vi, i) => {
    const latUse = Math.min(1, (vi * vi * Math.abs(line.curv[i])) / (mu * G));
    const tract = mu * G * 0.6 * Math.sqrt(Math.max(0, 1 - latUse * latUse)); // rear-axle share
    const fPow = power / Math.max(vi, 3.2) / m;
    const res = spec.crr * G + (0.5 * 1.2 * spec.cdA * vi * vi) / m;
    return Math.min(tract, fPow) - res;
  };
  const decel = (vi, i) => {
    const latUse = Math.min(1, (vi * vi * Math.abs(line.curv[i])) / (mu * G));
    // Rental karts brake on the rear axle only; braking unloads the rear, so the usable
    // deceleration is limited by rear grip: d = mu g a/L / (1 + mu h/L).
    const L = spec.wheelbase, aF = spec.cgFront * L;
    const rearLimit = (spec.mu * gripScale * G * aF / L) / (1 + spec.mu * gripScale * spec.cgHeight * 0.5 / L);
    const dMax = Math.min(spec.brakeG * G * gripScale, rearLimit) * 0.95;
    return dMax * Math.sqrt(Math.max(0, 1 - latUse * latUse)) + spec.crr * G;
  };
  // Two laps of passes so the wrap-around converges.
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < n; k++) {
      const i = k, j = (k + 1) % n;
      const vMax = Math.sqrt(v[i] * v[i] + 2 * Math.max(0, accel(v[i], i)) * line.segLen[i]);
      if (v[j] > vMax) v[j] = vMax;
    }
    for (let k = n - 1; k >= 0; k--) {
      const i = k, j = (k + 1) % n;
      const vMax = Math.sqrt(v[j] * v[j] + 2 * decel(v[j], j) * line.segLen[i]);
      if (v[i] > vMax) v[i] = vMax;
    }
  }
  let t = 0;
  for (let i = 0; i < n; i++) t += line.segLen[i] / Math.max(0.5, (v[i] + v[(i + 1) % n]) / 2);
  // Braking zones: where the profile is decelerating strongly.
  const braking = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dv = (v[j] * v[j] - v[i] * v[i]) / (2 * Math.max(1e-6, line.segLen[i]));
    braking[i] = dv < -3 ? 1 : 0;
  }
  return { v, lapTime: t, braking, vTop, decel: decel(vTop * 0.6, 0) };
}

// Classify speed into the circuit map's three zones.
export function speedZone(vi, vTop) {
  const r = vi / vTop;
  return r > 0.85 ? 'max' : r > 0.62 ? 'mid' : 'min';
}

// Brake markers: the start of each braking zone longer than a few metres.
export function brakePoints(track, profile) {
  const pts = [];
  const n = track.n;
  for (let i = 0; i < n; i++) {
    const p = (i - 1 + n) % n;
    if (profile.braking[i] && !profile.braking[p]) {
      let len = 0;
      for (let k = i; profile.braking[k % n] && len < 200; k++) len++;
      if (len * track.ds > 3) pts.push({ i, s: track.s[i], vEntry: profile.v[i], vMin: profile.v[(i + len) % n] });
    }
  }
  return pts;
}
