import { describe, it, expect } from 'vitest';
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import { Kart } from '../src/physics/kart.js';
import medini from '../src/tracks/medini.js';

function runLaps(spec, tier, laps = 3) {
  const w = new World(medini, {});
  const k = w.addKart(spec, { ai: AI_TIERS[tier] });
  w.placeAt(k, 5, 0);
  for (let t = 0; t < laps * 120 && k.state.lap < laps; t += PHYS_DT) w.step();
  return { k, w };
}

describe('kart physics', () => {
  it('reaches but does not exceed its top speed on a straight', () => {
    const spec = KART_SPECS.stage2;
    const k = new Kart(spec);
    for (let i = 0; i < 240 * 30; i++) { k.setInputs(1, 0, 0); k.step(PHYS_DT, { grip: 1, drag: 0 }); }
    expect(k.u).toBeGreaterThan(spec.topSpeed * 0.9);
    expect(k.u).toBeLessThan(spec.topSpeed * 1.01);
    expect(Math.abs(k.v)).toBeLessThan(0.01);
  });

  it('stops under braking and does not reverse', () => {
    const k = new Kart(KART_SPECS.ultra);
    k.u = 18;
    let t = 0;
    while (k.u > 0 && t < 10) { k.setInputs(0, 1, 0); k.step(PHYS_DT, { grip: 1, drag: 0 }); t += PHYS_DT; }
    for (let i = 0; i < 480; i++) { k.setInputs(0, 1, 0); k.step(PHYS_DT, { grip: 1, drag: 0 }); }
    expect(t).toBeLessThan(4);
    expect(k.u).toBeGreaterThanOrEqual(-0.01);
  });

  it('turns right with positive steer', () => {
    const k = new Kart(KART_SPECS.stage2);
    k.u = 10;
    for (let i = 0; i < 240; i++) { k.setInputs(0.5, 0, 0.5); k.step(PHYS_DT, { grip: 1, drag: 0 }); }
    expect(k.h).toBeGreaterThan(0.3);
  });

  it('loses speed on grass', () => {
    const a = new Kart(KART_SPECS.stage2), b = new Kart(KART_SPECS.stage2);
    for (let i = 0; i < 240 * 8; i++) {
      a.setInputs(1, 0, 0); a.step(PHYS_DT, { grip: 1, drag: 0 });
      b.setInputs(1, 0, 0); b.step(PHYS_DT, { grip: 0.55, drag: 0.24 });
    }
    expect(b.u).toBeLessThan(a.u * 0.9);
  });
});

describe('AI calibration (Medini)', () => {
  it.each([['stage2'], ['ultra'], ['twin']])('Pro AI in %s laps within 3%% of the reference time', (kart) => {
    const { k } = runLaps(KART_SPECS[kart], 'pro', 3);
    const best = Math.min(...k.state.lapTimes.slice(1).map((l) => l.time));
    expect(Math.abs(best - medini.targets[kart]) / medini.targets[kart]).toBeLessThan(0.03);
  });

  it('tiers are ordered rookie > club > pro > alien', () => {
    const times = ['rookie', 'club', 'pro', 'alien'].map((t) => runLaps(KART_SPECS.stage2, t, 2).k.state.lapTimes[1].time);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeLessThan(times[i - 1]);
  });

  it('AI completes laps without hitting barriers or leaving the track', () => {
    const { k, w } = runLaps(KART_SPECS.stage2, 'alien', 2);
    expect(k.state.lapTimes.every((l) => l.valid)).toBe(true);
    expect(w.events.filter((e) => e.kind === 'barrier').length).toBe(0);
  });
});

describe('race', () => {
  it('8-kart race finishes with every kart classified and collisions resolved', () => {
    const w = new World(medini, { laps: 2, drs: true, damage: true });
    for (let i = 0; i < 8; i++) { const k = w.addKart(KART_SPECS.stage2, { ai: AI_TIERS[['rookie', 'club', 'pro', 'alien'][i % 4]], seed: i + 1 }); w.placeOnGrid(k, i); }
    for (let t = 0; t < 400 && w.phase !== 'finished'; t += PHYS_DT) w.step();
    expect(w.phase).toBe('finished');
    expect(w.finishOrder.length).toBe(8);
    // No two karts end up overlapping.
    for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) {
      const A = w.karts[a], B = w.karts[b];
      expect(Math.hypot(A.x - B.x, A.z - B.z)).toBeGreaterThan(0.5);
    }
    // Everyone stays on the circuit (inside the barriers).
    for (const k of w.karts) {
      const i = k.state.proj.i;
      const lim = w.track.halfWidth + Math.max(w.track.clearL[i], w.track.clearR[i]) + 0.1;
      expect(Math.abs(k.state.proj.d)).toBeLessThan(lim);
    }
  });

  it('kart-to-kart impact transfers momentum', () => {
    const w = new World(medini, {});
    const a = w.addKart(KART_SPECS.stage2), b = w.addKart(KART_SPECS.stage2);
    w.placeAt(a, 100, 0); w.placeAt(b, 103, 0);
    a.u = 12; b.u = 2;
    for (let i = 0; i < 120; i++) { a.setInputs(0, 0, 0); b.setInputs(0, 0, 0); w.step(); }
    expect(b.u).toBeGreaterThan(4);
    expect(w.events.some((e) => e.kind === 'kart')).toBe(true);
  });
});

describe('reverse', () => {
  it('backs up slowly when reverse is held from a standstill', () => {
    const k = new Kart(KART_SPECS.stage2);
    for (let i = 0; i < 240 * 4; i++) { k.setInputs(0, 0, 0.6, 1); k.step(PHYS_DT, { grip: 1, drag: 0 }); }
    expect(k.u).toBeLessThan(-2);
    expect(k.u).toBeGreaterThan(-3.3);
    expect(Math.abs(k.h)).toBeGreaterThan(0.2); // steering still turns the kart in reverse
  });
});

describe('racecraft', () => {
  it('Pro AI race has overtakes and attacks without carnage', () => {
    const w = new World(medini, { laps: 3, drs: true });
    for (let i = 0; i < 8; i++) { const k = w.addKart(KART_SPECS.stage2, { ai: AI_TIERS.pro, seed: 100 + i * 17 }); w.placeOnGrid(k, i); }
    let modes = 0, walls = 0, drs = 0, overtakes = 0;
    let prev = w.standings().map((k) => k.id);
    for (let t = 0; t < 400 && w.phase !== 'finished'; t += PHYS_DT) {
      w.step();
      for (const ai of w.ais) { if (ai.mode === 'divebomb' || ai.mode === 'pullout') modes++; if (ai.kart.drsActive) drs++; }
      for (const e of w.events) if (e.kind === 'barrier' && e.speed > 1.5) walls++;
      w.events.length = 0;
      if (Math.round(t * 240) % 240 === 0) { const o = w.standings().map((k) => k.id); o.forEach((id, p) => { if (prev.indexOf(id) > p) overtakes++; }); prev = o; }
    }
    expect(w.phase).toBe('finished');
    expect(overtakes).toBeGreaterThanOrEqual(2);
    expect(modes).toBeGreaterThan(0);
    expect(drs).toBeGreaterThan(0);
    expect(walls).toBeLessThan(15);
  });
});
