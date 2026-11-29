import { World } from '../src/game/world.js';
import medini from '../src/tracks/medini.js';
const w = new World(medini, {});
const tr = w.track, L = w.line;
for (let s = 30; s <= 130; s += 6) {
  const i = tr.indexAt(s);
  console.log('s', s, 'curv', tr.curv[i].toFixed(3), 'line', L.offset[i].toFixed(2), 'clearL', tr.clearL[i].toFixed(2), 'clearR', tr.clearR[i].toFixed(2));
}
const near = tr.stacks.filter((st) => { const p = tr.project(st.x, st.z, -1, {}); return p.s > 30 && p.s < 130 && Math.abs(p.d) < tr.halfWidth + 2.5; });
console.log('stacks within edge+2.5m between s30-130:', near.length, near.slice(0, 8).map((st) => { const p = tr.project(st.x, st.z, -1, {}); return `s${p.s.toFixed(0)} d${p.d.toFixed(2)}`; }).join(' '));
