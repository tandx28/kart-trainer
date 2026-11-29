// Headless 8-kart race: counts overtakes, divebombs, defences, DRS use and contacts.
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import medini from '../src/tracks/medini.js';
const tier = process.argv[2] || 'pro';
const w = new World(medini, { laps: 5, drs: true });
for (let i = 0; i < 8; i++) { const k = w.addKart(KART_SPECS.stage2, { ai: AI_TIERS[tier], seed: 100 + i * 17 }); w.placeOnGrid(k, i); }
w.phase = 'running';
const stats = { overtakes: 0, divebomb: 0, pullout: 0, defend: 0, drsSteps: 0, draftSteps: 0, contacts: 0, walls: 0 };
let prevOrder = w.standings().map((k) => k.id);
const modes = new Map();
for (let t = 0; t < 600 && w.phase !== 'finished'; t += PHYS_DT) {
  w.step();
  for (const ai of w.ais) {
    const m = ai.mode || '';
    if (m && modes.get(ai) !== m) stats[m]++;
    modes.set(ai, m);
    if (ai.kart.drsActive) stats.drsSteps++;
    if ((ai.kart.draft ?? 1) < 0.95) stats.draftSteps++;
  }
  // Count distinct contact incidents (>1.5 m/s impact), not every physics step of contact.
  for (const e of w.events) { if (e.kind === 'kart' && e.speed > 1.5) stats.contacts++; if (e.kind === 'barrier' && e.speed > 1.5) stats.walls++; }
  w.events.length = 0;
  if (Math.round(t * 240) % 240 === 0) {
    const order = w.standings().map((k) => k.id);
    for (let p = 0; p < order.length; p++) if (prevOrder.indexOf(order[p]) > p) stats.overtakes++;
    prevOrder = order;
  }
}
stats.drsSec = (stats.drsSteps * PHYS_DT).toFixed(0); stats.draftSec = (stats.draftSteps * PHYS_DT).toFixed(0);
delete stats.drsSteps; delete stats.draftSteps;
console.log(tier, 'finished', w.phase === 'finished', 'time', w.time.toFixed(0), JSON.stringify(stats), 'styles', w.ais.map((a) => (a.style || '-')[0]).join(''));
