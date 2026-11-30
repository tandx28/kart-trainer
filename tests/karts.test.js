import { describe, it, expect } from 'vitest';
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS, kartFor } from '../src/physics/kartSpecs.js';
import { Coach } from '../src/game/coach.js';
import { TRACKS } from '../src/tracks/index.js';

describe('kart line-ups', () => {
  it('follow the price lists', () => {
    expect(Object.fromEntries(TRACKS.map((t) => [t.id, t.karts]))).toEqual({
      medini: ['stage2', 'ultra', 'twin'],
      sepang: ['ultra', 'twin', 'sk4t', 'sk4tplus', 'gp125', 'senior125', 'dd125'],
      kl: ['stage2', 'super', 'stage3', 'basice'],
    });
  });

  it('every offered kart has a spec, a line family and a reference time, and no stray ones', () => {
    for (const t of TRACKS) {
      for (const id of t.karts) { expect(KART_SPECS[id].id).toBe(id); expect(KART_SPECS[KART_SPECS[id].line]).toBeTruthy(); }
      expect(Object.keys(t.targets).sort()).toEqual([...t.karts].sort());
    }
  });

  it('switching track keeps the kart only if it is offered there', () => {
    const [medini, sepang, kl] = TRACKS;
    expect(kartFor(sepang, 'stage2')).toBe('ultra');
    expect(kartFor(sepang, 'twin')).toBe('twin');
    expect(kartFor(kl, 'gp125')).toBe('stage2');
    expect(kartFor(medini, 'nonsense')).toBe('stage2');
  });

  it.each(TRACKS.flatMap((t) => t.karts.map((id) => [t.id, id, t])))('%s / %s is driveable and near its reference', (_t, id, def) => {
    const spec = KART_SPECS[id], w = new World(def, { spec }), k = w.addKart(spec, { ai: AI_TIERS.pro });
    w.placeAt(k, 5, 0);
    const c = new Coach(), prof = w.idealProfile(spec); // the coach must cope with every kart
    let off = 0, n = 0;
    for (let t = 0; t < 400 && k.state.lap < 3; t += PHYS_DT) { w.step(); if (n++ % 4 === 0) c.update(PHYS_DT * 4, w.track, w.line, prof, k); if (Math.abs(k.state.proj.d) > w.track.halfWidth) off++; }
    const best = Math.min(...k.state.lapTimes.slice(1).map((l) => l.time));
    expect(Math.abs(best / def.targets[id] - 1)).toBeLessThan(0.03);
    expect(off / n).toBeLessThan(0.01);
    expect(w.events.filter((e) => e.kind === 'barrier').length).toBe(0);
  });

  it('a full grid of the fastest kart races cleanly', () => {
    const def = TRACKS[1], spec = KART_SPECS.gp125, w = new World(def, { spec, laps: 3 });
    for (let i = 0; i < 8; i++) { const k = w.addKart(spec, { ai: AI_TIERS.pro, seed: 50 + i * 31 }); w.placeOnGrid(k, i); }
    w.phase = 'running'; w.goTime = w.time;
    for (let t = 0; t < 230 && w.finishOrder.length < 8; t += PHYS_DT) w.step();
    expect(w.finishOrder.length).toBe(8);
  });
});
