import { describe, it, expect, beforeEach } from 'vitest';
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import medini from '../src/tracks/medini.js';
import { LapSampler, buildLearnedGuide, saveLap, loadLaps, clearLearned, BIN } from '../src/game/learn.js';
import { TRACKS } from '../src/tracks/index.js';
import { lineFromOffset, speedProfile } from '../src/track/racingLine.js';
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
function sampleLaps(tier, laps = 2, def = medini) {
  const spec = KART_SPECS[def.karts[0]], w = new World(def, { spec });
  const k = w.addKart(spec, { ai: AI_TIERS[tier] });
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

  it('never makes the guide slower, on any track', () => {
    for (const def of TRACKS) {
      const { w, laps } = sampleLaps('alien', 1, def);
      const spec = KART_SPECS[def.karts[0]], base = w.idealProfile(spec);
      const g = buildLearnedGuide(w.track, w.line, spec, laps);
      if (!g) continue;
      expect(g.profile.lapTime).toBeLessThan(base.lapTime);
      const edge = Math.max(w.track.halfWidth - 0.75, ...w.line.offset.map(Math.abs)); // no wider than the computed line
      for (let i = 0; i < w.track.n; i++) expect(Math.abs(g.line.offset[i])).toBeLessThanOrEqual(edge + 1e-9);
    }
  });

  it('learns a better line when a lap shows one', () => {
    const { w, laps } = sampleLaps('pro', 1);
    // Start from a poor guide (the centreline): a driven lap must improve it.
    const poor = lineFromOffset(w.track, new Float64Array(w.track.n));
    const t0 = speedProfile(poor, KART_SPECS.stage2).lapTime;
    const g = buildLearnedGuide(w.track, poor, KART_SPECS.stage2, laps);
    expect(g.profile.lapTime).toBeLessThan(t0 - 0.5);
  });
});

describe('driving coach', () => {
  // A driver who steers like the AI but drives flat out and brakes only when told to.
  function obedient(def, id) {
    const spec = KART_SPECS[id], w = new World(def, { spec }), k = w.addKart(spec, { ai: AI_TIERS.pro });
    w.placeAt(k, w.track.length - 25, 0);
    const prof = w.idealProfile(spec), c = new Coach(), set = k.setInputs.bind(k);
    let told = -1, brake = 0, off = 0, frames = 0, t = 0;
    k.setInputs = (_t, _b, steer, rev) => set(brake ? 0 : 1, brake, steer, rev);
    for (let n = 0; t < 100; t += PHYS_DT, n++) {
      w.step();
      if (n % 4 || !k.state.started) continue;
      const cue = c.update(PHYS_DT * 4, w.track, w.line, prof, k);
      if (c.changed && (cue.kind === 'brake' || cue.kind === 'lift')) told = t;
      if (told >= 0 && t - told > 0.2) brake = 1;
      // Off the brakes once the speed suits the corner being approached.
      if (brake && c._need(w.track, prof, k.state.proj.i, Math.max(0, k.u), 0).need < 2) { brake = 0; told = -1; }
      frames++; if (Math.abs(k.state.proj.d) > w.track.halfWidth) off++;
    }
    return { off: off / frames, laps: k.state.lapTimes.map((l) => l.time) };
  }

  it('gets a driver round who brakes only on its cues', () => {
    for (const def of TRACKS) {
      const id = def.karts[0], r = obedient(def, id);
      console.log(def.id, 'obedient', r.off.toFixed(3), r.laps.map((x) => x.toFixed(1)).join());
      expect(r.laps.length).toBeGreaterThan(0);
      expect(r.off).toBeLessThan(0.05);
      expect(r.laps[0]).toBeLessThan(def.targets[id] * 1.12);
    }
  });

  it('never asks to slow down on a straight, even above top speed, and beeps once', () => {
    const w = new World(medini, {}), k = w.addKart(KART_SPECS.stage2, {});
    const prof = w.idealProfile(KART_SPECS.stage2), tr = w.track;
    let i = 0; while (![...Array(170).keys()].every((j) => prof.vCorner[(i + j) % tr.n] > prof.vTop * 1.3)) i++;
    w.placeAt(k, tr.s[i], w.line.offset[i]);
    k.u = prof.vTop * 1.12; k.throttle = 1; k.brake = 0;
    const c = new Coach();
    for (let f = 0; f < 120; f++) expect(c.update(1 / 60, tr, w.line, prof, k)).toBeNull();
    // Far too fast into a braking zone: one change, not one per frame.
    let b = 0; while (!prof.braking[b]) b++;
    w.placeAt(k, tr.s[b], w.line.offset[b]); k.u = prof.v[b] * 1.3; k.throttle = 1;
    const c2 = new Coach(); let changes = 0, first = null;
    for (let f = 0; f < 40; f++) { const q = c2.update(1 / 60, tr, w.line, prof, k); first ??= q; if (c2.changed) changes++; }
    expect(first.kind).toBe('brake');
    expect(changes).toBe(1);
  });

  it('stays calm over a real lap', () => {
    for (const def of TRACKS) {
      const spec = KART_SPECS[def.karts[0]], w = new World(def, { spec }), k = w.addKart(spec, { ai: AI_TIERS.pro });
      w.placeAt(k, w.track.length - 25, 0);
      const prof = w.idealProfile(spec), c = new Coach(); let cues = 0, n = 0;
      for (let t = 0; t < 60; t += PHYS_DT) { w.step(); if (n++ % 4 === 0) { c.update(PHYS_DT * 4, w.track, w.line, prof, k); if (c.changed) cues++; } }
      expect(cues).toBeLessThan(36);
    }
  });
});
