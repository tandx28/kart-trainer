// Copies the shared data into the Unreal project (Content/Shared), where the desktop version
// reads it at runtime: node tools/sync-unreal.mjs
// Run it after node tools/export-shared.mjs whenever tracks, karts or AI tiers change.
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
const dst = 'unreal/KartTrainerUE/Content/Shared';
mkdirSync(dst, { recursive: true });
for (const f of readdirSync('shared')) if (f.endsWith('.json')) cpSync(`shared/${f}`, `${dst}/${f}`);
console.log('copied shared data to', dst);
