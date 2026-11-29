// Race start: log barrier hits and spins by position for the first 20 s.
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import medini from '../src/tracks/medini.js';
const tier = process.argv[2] || 'pro', seed = Number(process.argv[3] || 1);
const w = new World(medini, { laps: 5, drs: true });
for (let i = 0; i < 8; i++) { const k = w.addKart(KART_SPECS.stage2, { ai: AI_TIERS[tier], seed: seed * 1000 + i * 37 }); w.placeOnGrid(k, i); }
w.phase = 'running'; w.goTime = 0;
const log = [];
for (let t = 0; t < 20; t += PHYS_DT) {
  w.step();
  for (const e of w.events) if (e.kind === 'barrier' && e.speed > 2) {
    const k = w.karts[e.kart];
    log.push(`${t.toFixed(1)}s kart${e.kart} ${e.kind} v=${e.speed.toFixed(1)} s=${k.state.proj.s.toFixed(0)} d=${k.state.proj.d.toFixed(1)} mode=${w.ais[e.kart].mode || '-'}${e.other >= 0 ? ' with ' + e.other : ''}`);
  }
  w.events.length = 0;
}
const corner = (s) => { const c = w.track.corners.filter((c) => c.s <= s + 5).pop(); return c ? c.name : 'start'; };
console.log(log.slice(0, 40).map((l) => l + ' ' + corner(Number(l.match(/s=(-?\d+)/)[1]))).join('\n'));
console.log('speeds at 20s', w.karts.map((k) => (k.u * 3.6).toFixed(0)).join(' '), 'positions s', w.karts.map((k) => k.state.proj.s.toFixed(0)).join(' '));
