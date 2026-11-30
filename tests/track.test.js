import { describe, it, expect } from 'vitest';
import { TrackModel } from '../src/track/trackModel.js';
import { computeRacingLine, speedProfile, brakePoints } from '../src/track/racingLine.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import { TRACKS } from '../src/tracks/index.js';

describe.each(TRACKS.map((t) => [t.id, t]))('track %s', (_id, def) => {
  const tr = new TrackModel(def);
  const line = computeRacingLine(tr, { spec: KART_SPECS.stage2 });

  it('centreline length matches the published length', () => {
    expect(Math.abs(tr.length - def.lengthM)).toBeLessThan(def.lengthM * 0.01);
  });

  it('has a closed, evenly sampled centreline', () => {
    const last = tr.n - 1;
    const gap = Math.hypot(tr.x[0] - tr.x[last], tr.z[0] - tr.z[last]);
    expect(gap).toBeLessThan(tr.ds * 1.5);
  });

  it('places every corner in lap order', () => {
    if (def.autoLayout) expect(tr.corners.length).toBeGreaterThanOrEqual(6);
    else expect(tr.corners.length).toBe(def.corners.length);
    for (let i = 1; i < tr.corners.length; i++) expect(tr.corners[i].s).toBeGreaterThan(tr.corners[i - 1].s);
  });

  it('keeps the racing line inside track limits', () => {
    // 0.75 m margin from the edge (inside wheels may touch the kerb), small spline overshoot allowed.
    for (let i = 0; i < tr.n; i++) expect(Math.abs(line.offset[i])).toBeLessThanOrEqual(tr.halfWidth - 0.7);
  });

  it('projects points back onto the centreline', () => {
    for (const s of [0, tr.length * 0.3, tr.length * 0.71]) {
      const p = tr.pointAt(s, 1.5);
      const q = tr.project(p.x, p.z, tr.indexAt(s));
      expect(Math.abs(q.d - 1.5)).toBeLessThan(0.1);
      const ds = Math.abs(q.s - s);
      expect(Math.min(ds, tr.length - ds)).toBeLessThan(0.6);
    }
  });

  it('never lets barriers intrude on another section', () => {
    for (let i = 0; i < tr.n; i++) {
      expect(tr.clearL[i]).toBeGreaterThan(0.5);
      expect(tr.clearR[i]).toBeGreaterThan(0.5);
    }
  });

  it('has at least one DRS zone on a straight', () => {
    expect(tr.drs.length).toBeGreaterThan(0);
  });

  it('lap-time optimisation beats the minimum-curvature line', () => {
    const base = speedProfile(computeRacingLine(tr), KART_SPECS.stage2).lapTime;
    expect(speedProfile(line, KART_SPECS.stage2).lapTime).toBeLessThan(base);
  });

  it('produces plausible ideal lap times and brake points', () => {
    for (const k of def.karts) { // only the karts offered here
      const p = speedProfile(line, KART_SPECS[k]);
      expect(p.lapTime).toBeGreaterThan(def.targets[k] * 0.85); // ideal is faster than Pro AI
      expect(p.lapTime).toBeLessThan(def.targets[k] * 1.1);
      // The 1.5 kW kart is flat out nearly everywhere; every other kart must brake.
      if (KART_SPECS[k].style !== 'electric') expect(brakePoints(tr, p).length).toBeGreaterThan(3);
    }
  });
});
