import { TRACKS } from '../src/tracks/index.js';
import { TrackModel } from '../src/track/trackModel.js';
import { computeRacingLine, speedProfile } from '../src/track/racingLine.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
for (const def of TRACKS) {
  const tr = new TrackModel(def);
  const a = computeRacingLine(tr);
  let t0 = performance.now();
  const b = computeRacingLine(tr, { spec: KART_SPECS.stage2 });
  const ms = performance.now() - t0;
  const la = speedProfile(a, KART_SPECS.stage2).lapTime, lb = speedProfile(b, KART_SPECS.stage2).lapTime;
  let maxOff = 0; for (let i = 0; i < tr.n; i++) maxOff = Math.max(maxOff, Math.abs(b.offset[i]));
  console.log(def.id, 'minCurv', la.toFixed(2), 'optimised', lb.toFixed(2), 'ms', ms.toFixed(0), 'maxOff', maxOff.toFixed(2), 'hw', tr.halfWidth);
}
