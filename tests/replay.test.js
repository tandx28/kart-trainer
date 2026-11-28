import { describe, it, expect } from 'vitest';
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import { ReplayRecorder, ReplayPlayer, buildTvCams, selectTvCam } from '../src/game/replay.js';
import { TRACKS } from '../src/tracks/index.js';

describe('replay', () => {
  const w = new World(TRACKS[0], { damage: true });
  for (let i = 0; i < 3; i++) { const k = w.addKart(KART_SPECS.stage2, { ai: AI_TIERS.pro, seed: i + 1 }); w.placeOnGrid(k, i); }
  const rec = new ReplayRecorder(w.karts);
  const snaps = [];
  for (let t = 0; t < 20; t += PHYS_DT) {
    w.step();
    rec.sample(w.time, PHYS_DT);
    if (Math.abs(w.time - 10) < PHYS_DT / 2) snaps.push(w.karts.map((k) => [k.x, k.z]));
  }

  it('records at ~30 Hz', () => {
    expect(rec.frames.length).toBeGreaterThan(590);
    expect(rec.frames.length).toBeLessThan(615);
  });

  it('plays back recorded positions and restores live state afterwards', () => {
    const live = w.karts.map((k) => [k.x, k.z, k.h]);
    const p = new ReplayPlayer(rec, w.karts);
    p.seek(10); p.playing = false; p.update(0);
    w.karts.forEach((k, i) => {
      expect(Math.hypot(k.x - snaps[0][i][0], k.z - snaps[0][i][1])).toBeLessThan(0.6);
    });
    p.restore();
    w.karts.forEach((k, i) => { expect(k.x).toBe(live[i][0]); expect(k.h).toBe(live[i][2]); });
  });

  it('covers every track with TV cameras near the action', () => {
    for (const def of TRACKS) {
      const ww = new World(def, {});
      const cams = buildTvCams(ww.track);
      expect(cams.length).toBeGreaterThan(8);
      for (let s = 0; s < ww.track.length; s += 37) {
        const p = ww.track.pointAt(s, 0);
        const sel = selectTvCam(cams, p, null);
        expect(sel.dist).toBeLessThan(60);
        expect(sel.fov).toBeGreaterThanOrEqual(10);
      }
    }
  });
});
