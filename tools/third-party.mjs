// Writes public/third-party-licenses.txt (shipped with the game) from the installed packages.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const pk = ['three', 'peerjs', 'peerjs-js-binarypack', 'webrtc-adapter', 'eventemitter3', 'sdp', '@msgpack/msgpack'];
let out = 'Kart Trainer uses the following open-source software and data.\n\n';
for (const p of pk) {
  const d = `node_modules/${p}`, j = JSON.parse(readFileSync(`${d}/package.json`, 'utf8'));
  const f = readdirSync(d).find((x) => /^licen[cs]e/i.test(x));
  if (!f) throw new Error('no licence file: ' + p);
  out += `${'='.repeat(70)}\n${p} ${j.version} (${j.license})\n${'='.repeat(70)}\n${readFileSync(`${d}/${f}`, 'utf8').trim()}\n\n`;
}
out += `${'='.repeat(70)}\nMap data\n${'='.repeat(70)}\nThe Sepang and KL layouts are derived from OpenStreetMap data, (c) OpenStreetMap\ncontributors, available under the Open Database License (ODbL) 1.0:\nhttps://www.openstreetmap.org/copyright\nhttps://opendatacommons.org/licenses/odbl/1-0/\nThe derived coordinates are in src/tracks/sepang.js and src/tracks/kl.js of the source\nrepository and are offered under the same licence.\n\n`;
out += `${'='.repeat(70)}\nMusic\n${'='.repeat(70)}\n"Action Racing Car Speed Motorcycle Automobile Drift Music" by lnplusmusic, used under the\nPixabay Content License as part of this game. Not licensed for separate use.\n`;
writeFileSync('public/third-party-licenses.txt', out);
console.log('wrote third-party-licenses.txt', out.length);
