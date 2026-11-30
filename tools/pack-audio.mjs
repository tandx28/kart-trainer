// Packs the licensed theme into a game data file so it isn't offered as a standalone music
// file: node tools/pack-audio.mjs <theme.mp3>. The source MP3 is never committed.
import { readFileSync, writeFileSync } from 'node:fs';
const b = readFileSync(process.argv[2]);
for (let i = 0; i < b.length; i++) b[i] ^= 0x5a;
writeFileSync('public/audio/theme.dat', b);
