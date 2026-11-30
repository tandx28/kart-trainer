// Drives AI laps and checks the driving coach against them: node tools/coachcheck.mjs
//   hit:   share of the driver's real braking events that had a slow-down cue near them
//   false: slow-down cues after which the driver neither braked nor lifted
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import { TRACKS } from '../src/tracks/index.js';
import { Coach } from '../src/game/coach.js';
const DT = 1 / 60;
for (const def of TRACKS) for (const id of ['stage2', 'ultra', 'twin']) for (const tier of ['rookie', 'club', 'pro']) for (const boost of [false, true]) {
  if (boost && tier !== 'pro') continue;
  const w = new World(def, {}), spec = KART_SPECS[id];
  const k = w.addKart(spec, { ai: AI_TIERS[tier] }); w.placeAt(k, w.track.length - 25, 0);
  const prof = w.idealProfile(spec), c = new Coach(), T = 130;
  let acc = 0, last = null, lastT = 0, changes = 0, short = 0, beeps = 0, flatSlow = 0, on = -1, minOff = 0;
  const brakes = [], cues = [], easing = [], n = {};
  for (let t = 0; t < T; t += PHYS_DT) {
    if (boost) { k.drsActive = !!w.track.inDRS?.(k.state.proj.s); k.draft = 0.62; }
    w.step(); acc += PHYS_DT; if (acc < DT || !k.state.started) continue; acc -= DT;
    const cue = c.update(DT, w.track, w.line, prof, k), key = cue?.key ?? null, slow = cue && (cue.kind === 'brake' || cue.kind === 'lift');
    if (c.changed) { n[cue.text] = (n[cue.text] || 0) + 1; if (slow) cues.push(t); if (cue.kind === 'brake') beeps++; }
    if (key !== last) { changes++; if (last && key && t - lastT < 0.5) short++; last = key; lastT = t; }
    if (k.brake > 0.3) { if (on < 0) on = t; } else if (on >= 0) { if (t - on > 0.2) brakes.push(on); on = -1; }
    if (k.brake > 0.05 || k.throttle < 0.4) easing.push(t);
    let flat = true; for (let j = 0; j < 160; j++) if (prof.vCorner[(k.state.proj.i + j) % w.track.n] < k.u * 1.02) { flat = false; break; }
    if (flat && slow && c.changed) flatSlow++;
  }
  const hit = brakes.filter((b) => cues.some((q) => q > b - 1.5 && q < b + 0.5)).length;
  const bad = cues.filter((q) => !easing.some((e) => e > q - 0.6 && e < q + 1.2)).length;
  console.log(def.id, id, tier + (boost ? '+drs' : ''), `hit ${hit}/${brakes.length} false ${bad}/${cues.length} flatSlow ${flatSlow} short ${short} beeps ${beeps} cues/min ${(Object.values(n).reduce((a, b) => a + b, 0) / T * 60).toFixed(0)}`, JSON.stringify(n));
}
