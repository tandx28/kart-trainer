import { Kart } from '../src/physics/kart.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
const dt=1/240;
for (const id of ['stage2','ultra','twin']) for (const steer of [0.3,0.6,1.0]) for (const [thr,brk] of [[1,0],[0,0],[0,1]]) {
  const k=new Kart(KART_SPECS[id]); k.u=16;
  let maxBeta=0, maxR=0;
  for(let i=0;i<240*2;i++){k.setInputs(thr,brk,steer);k.step(dt,{grip:1,drag:0}); maxBeta=Math.max(maxBeta,Math.abs(Math.atan2(k.v,Math.max(0.5,Math.abs(k.u))))); maxR=Math.max(maxR,Math.abs(k.r));}
  console.log(id,'steer',steer,'thr',thr,'brk',brk,'final u',k.u.toFixed(1),'slip deg',(maxBeta*57.3).toFixed(1),'yaw',maxR.toFixed(2),'latG',(k.u*k.r/9.81).toFixed(2));
}
