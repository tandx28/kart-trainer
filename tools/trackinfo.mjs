import { TRACKS } from '../src/tracks/index.js';
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
for (const def of TRACKS) {
  const w = new World(def, {});
  const tr = w.track;
  let mc = 99; for (let i = 0; i < tr.n; i++) mc = Math.min(mc, tr.clearL[i], tr.clearR[i]);
  console.log(def.id, 'len', tr.length.toFixed(0), 'corners', tr.corners.length, 'drs', JSON.stringify(tr.drs.map(z => [z.from.toFixed(0), z.to.toFixed(0)])), 'minClear', mc.toFixed(2));
  for (const kid of ['stage2', 'ultra', 'twin']) {
    const w2 = new World(def, {}); const k = w2.addKart(KART_SPECS[kid], { ai: AI_TIERS.pro }); w2.placeAt(k, 5, 0);
    for (let t = 0; t < 400 && k.state.lap < 3; t += PHYS_DT) w2.step();
    console.log('  ', kid, 'pro laps', k.state.lapTimes.map(l => l.time.toFixed(2) + (l.valid ? '' : '*')).join(' '), 'walls', w2.events.filter(e => e.kind === 'barrier').length, 'ideal', w2.idealProfile(KART_SPECS[kid]).lapTime.toFixed(1));
  }
}
