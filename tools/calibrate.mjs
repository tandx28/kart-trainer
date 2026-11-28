// Binary-search each kart's grip so the Pro AI laps Medini at the reference time.
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { computeRacingLine } from '../src/track/racingLine.js';
import { TrackModel } from '../src/track/trackModel.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import medini from '../src/tracks/medini.js';
const tr = new TrackModel(medini);
function proLap(spec, line) {
  const w = new World(medini, {});
  w.line = line; w._profiles = new Map();
  const k = w.addKart(spec, { ai: AI_TIERS.pro }); w.placeAt(k, 5, 0);
  for (let t = 0; t < 300 && k.state.lap < 3; t += PHYS_DT) w.step();
  const laps = k.state.lapTimes.slice(1).map(l => l.time);
  return { t: Math.min(...laps), walls: w.events.filter(e => e.kind === 'barrier').length };
}
const out = {};
// The line is optimised for Stage 2; calibrate Stage 2 first, then the others on that line.
for (const id of ['stage2', 'ultra', 'twin']) {
  const base = KART_SPECS[id];
  let lo = base.mu * 0.7, hi = base.mu * 1.05, best = null;
  for (let it = 0; it < 9; it++) {
    const mu = (lo + hi) / 2;
    const spec = { ...base, mu };
    const s2 = id === 'stage2' ? spec : { ...KART_SPECS.stage2, mu: out.stage2 };
    const line = computeRacingLine(tr, { spec: s2 });
    const r = proLap(spec, line);
    best = { mu, ...r };
    if (r.t < medini.targets[id]) hi = mu; else lo = mu;
  }
  out[id] = +best.mu.toFixed(3);
  console.log(id, 'mu', best.mu.toFixed(3), 'pro lap', best.t.toFixed(2), 'target', medini.targets[id], 'walls', best.walls);
}
