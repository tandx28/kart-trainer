import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import medini from '../src/tracks/medini.js';
const w = new World(medini, { laps: 5, drs: true });
for (let i = 0; i < 8; i++) { const k = w.addKart(KART_SPECS.stage2, { ai: AI_TIERS.pro, seed: 1000 + i * 37 }); w.placeOnGrid(k, i); }
w.phase = 'running'; w.goTime = 0;
const K = Number(process.argv[2] || 2);
const k = w.karts[K], ai = w.ais[K], prof = w.profileFor(k.spec, AI_TIERS.pro);
let n = 0;
for (let t = 0; t < 9; t += PHYS_DT) {
  w.step();
  const contacts = w.events.filter((e) => e.kart === K).map((e) => e.kind[0] + e.speed.toFixed(1)).join(',');
  w.events.length = 0;
  if (t > 5 && (n++ % 24 === 0 || contacts)) console.log(t.toFixed(2), 's', k.state.proj.s.toFixed(1), 'd', k.state.proj.d.toFixed(2), 'u', (k.u * 3.6).toFixed(0), 'vT', (prof.v[k.state.proj.i] * 3.6).toFixed(0), 'off', ai.offset.toFixed(2), 'steer', k.steer.toFixed(2), 'slip', k.slide.toFixed(2), 'thr', k.throttle.toFixed(2), 'brk', k.brake.toFixed(2), contacts);
}
