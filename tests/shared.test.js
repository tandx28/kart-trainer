import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildShared, sameData } from '../tools/export-shared.mjs';

// shared/*.json is what the Unreal version loads. It must match the web game, so a change to
// a track, kart or AI tier also needs: node tools/export-shared.mjs
describe('shared data for the Unreal version', () => {
  it('is up to date with the web game', () => {
    for (const [name, obj] of Object.entries(buildShared())) {
      const diff = sameData(obj, JSON.parse(readFileSync(`shared/${name}`, 'utf8')));
      expect(diff, `shared/${name} is stale (${diff}): run node tools/export-shared.mjs`).toBeNull();
    }
  });
});
