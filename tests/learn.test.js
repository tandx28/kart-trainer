import { describe, it, expect, beforeEach } from 'vitest';
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import medini from '../src/tracks/medini.js';
import { LapSampler, buildLearnedGuide, saveLap, loadLaps, clearLearned, BIN } from '../src/game/learn.js';
import { Coach } from '../src/game/coach.js';

// Minimal localStorage for node.
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  key: (i) => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
};

// Drive laps with an AI kart and sample them like the game samples the player.
function sampleLaps(tier, laps = 2) {
  const w = new World(medini, {});
  const k = w.addKart(KART_SPECS.stage2, { ai: AI_TIERS[tier] });
  w.placeAt(k, w.track.length - 25, 0);
  const out = [];
  let sampler = new LapSampler(w.track.length), lap = k.state.lap;
  for (let t = 0; t < laps * 120 && out.length < laps; t += PHYS_DT) {
    w.step();
    const st = k.state;
    if (st.lap !== lap) {
      if (st.lastLap) { const l = sampler.finish(st.lastLap.time); if (l) out.push(l); }
      sampler = new LapSampler(w.track.length); lap = st.lap;
    }
    if (st.started) sampler.sample(st.proj.s, st.proj.d, Math.max(0, k.u), w.time - st.lapStart);
  }
  return { w, laps: out };
}

describe('learning from driving', () => {
  beforeEach(() => mem.clear());

  it('samples a full lap and stores it with validation', () => {
    const { w, laps } = sampleLaps('pro', 1);
    expect(laps.length).toBe(1);
    const nb = Math.ceil(w.track.length / BIN);
    expect(laps[0].d.length).toBe(nb);
    expect(saveLap('medini', 'stage2', laps[0], nb)).toBe(true);
    expect(loadLaps('medini', 'stage2', nb).length).toBe(1);
    // Tampered data is rejected.
    localStorage.setItem('kartTrainer.v1.learn.medini.stage2', JSON.stringify({ v: 1, laps: [{ ...laps[0], d: [1, 2] }] }));
    expect(loadLaps('medini', 'stage2', nb).length).toBe(0);
    clearLearned();
    expect(localStorage.length).toBe(0);
  });

  it('takes sections from laps faster than the computed line, and only those', () => {
    const { w, laps } = sampleLaps('alien', 1); // the alien tier drives above the model's grip
    const prof = w.idealProfile(KART_SPECS.stage2);
    const ref = medini.targets.stage2;
    const g = buildLearnedGuide(w.track, w.line, prof, laps, ref);
    expect(g).not.toBeNull();
    expect(g.windows).toBeGreaterThan(0);
    expect(g.windows).toBeLessThan(g.total);
    // The learned line stays on the track.
    for (let i = 0; i < w.track.n; i++) expect(Math.abs(g.line.offset[i])).toBeLessThanOrEqual(w.track.halfWidth);
    // A slow lap teaches nothing.
    const slow = sampleLaps('rookie', 1).laps;
    expect(buildLearnedGuide(w.track, w.line, prof, slow, ref)).toBeNull();
  }, 60000);
});

describe('driving coach', () => {
  it('calls for braking when too fast for the next corner and for throttle on a straight', () => {
    const w = new World(medini, {});
    const k = w.addKart(KART_SPECS.stage2, {});
    const prof = w.idealProfile(KART_SPECS.stage2);
    const c = new Coach();
    // Find the first braking zone and put the kart just before it, far too fast.
    let i = 0; while (!prof.braking[i]) i++;
    w.placeAt(k, w.track.s[i] + 2, w.line.offset[i]);
    k.u = prof.v[i] * 1.4; k.throttle = 1; k.brake = 0;
    w.step();
    expect(c.update(0.5, w.track, w.line, prof, k)?.kind).toBe('brake');
    // Slow on the line at the start of a straight, off the throttle.
    const c2 = new Coach();
    let j = i; while (prof.v[j] < prof.vTop * 0.85 || prof.braking[j]) j = (j + 1) % w.track.n;
    w.placeAt(k, w.track.s[j], w.line.offset[j]);
    k.u = prof.v[j] * 0.5; k.throttle = 0; k.brake = 0;
    w.step();
    expect(c2.update(0.5, w.track, w.line, prof, k)?.kind).toBe('go');
  });
});
