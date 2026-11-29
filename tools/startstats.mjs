import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import medini from '../src/tracks/medini.js';
for (const tier of ['club', 'pro', 'alien']) {
  let walls = 0, spins = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const w = new World(medini, { laps: 5, drs: true });
    for (let i = 0; i < 8; i++) { const k = w.addKart(KART_SPECS.stage2, { ai: AI_TIERS[tier], seed: seed * 1000 + i * 37 }); w.placeOnGrid(k, i); }
    w.phase = 'running'; w.goTime = 0;
    for (let t = 0; t < 25; t += PHYS_DT) { w.step(); for (const e of w.events) if (e.kind === 'barrier' && e.speed > 2) walls++; w.events.length = 0; }
    spins += w.karts.filter((k) => k.state.lap < 1 && k.state.proj.s < 150 && k.state.proj.s > 0).length;
  }
  console.log(tier, 'first-25s wall hits over 6 starts:', walls, ' karts stuck before T4:', spins);
}
