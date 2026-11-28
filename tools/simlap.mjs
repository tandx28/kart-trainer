import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import def from '../src/tracks/medini.js';
const kartId = process.argv[2] || 'stage2';
for (const tierId of ['rookie','club','pro','alien']) {
  const w = new World(def, {});
  const k = w.addKart(KART_SPECS[kartId], { ai: AI_TIERS[tierId] });
  w.placeAt(k, 5, 0);
  let maxOff=0, walls=0;
  for (let t = 0; t < 4 * 90; t += PHYS_DT) { w.step(); maxOff=Math.max(maxOff,Math.abs(k.state.proj.d)); if (k.state.lap >= 4) break; }
  walls = w.events.filter(e=>e.kind==='barrier').length;
  console.log(kartId, tierId, 'laps', k.state.lapTimes.map(l => l.time.toFixed(2)+(l.valid?'':'*')).join(' '), 'maxOff', maxOff.toFixed(2), 'walls', walls, 'ideal', w.idealProfile(KART_SPECS[kartId]).lapTime.toFixed(2));
}
