// Pro-AI lap time of every kart on every track that offers it: node tools/karttargets.mjs
// Also reports off-track time and wall hits, so an undriveable kart shows up.
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import { TRACKS } from '../src/tracks/index.js';
for (const def of TRACKS) for (const id of def.karts) {
  const spec = KART_SPECS[id], row = [];
  for (const tier of ['rookie', 'club', 'pro', 'alien']) {
    const w = new World(def, { spec }), k = w.addKart(spec, { ai: AI_TIERS[tier] });
    w.placeAt(k, 5, 0);
    let off = 0, n = 0, top = 0, walls = 0, spin = 0;
    for (let t = 0; t < 700 && k.state.lap < 4; t += PHYS_DT) { w.step(); n++; if (Math.abs(k.state.proj.d) > w.track.halfWidth) off++; top = Math.max(top, k.u); walls += w.events.filter((e) => e.kind === 'barrier').length; w.events.length = 0; if (k.u > 3 && Math.abs(k.v) > k.u) spin++; }
    const laps = k.state.lapTimes.slice(1).map((l) => l.time);
    row.push(`${tier} ${Math.min(...laps).toFixed(2)} (off ${(100 * off / n).toFixed(1)}% walls ${walls} spin ${spin} top ${(top * 3.6).toFixed(0)})`);
  }
  const wi = new World(def, { spec });
  console.log(def.id, id, 'ideal', wi.idealProfile(spec).lapTime.toFixed(1), '|', row.join(' | '));
}
