import { describe, it, expect, beforeEach } from 'vitest';
import { sanitizeSettings, DEFAULT_SETTINGS, encodeGhost, decodeGhost, saveRecord, loadRecord, loadSettings } from '../src/game/storage.js';
import { sampleFrames, timeAtS } from '../src/game/ghost.js';

// Minimal in-memory localStorage for node.
beforeEach(() => {
  const m = new Map();
  globalThis.localStorage = {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; },
  };
});

describe('settings sanitisation', () => {
  it('falls back to defaults for junk', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('x')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([1, 2])).toEqual(DEFAULT_SETTINGS);
  });
  it('rejects out-of-range, wrong-type and unknown keys', () => {
    const s = sanitizeSettings({ quality: '<img onerror=alert(1)>', master: 7, fpsCap: 99, shadows: 'yes', __proto__: { polluted: 1 }, evil: 1, renderScale: 0.75 });
    expect(s.quality).toBe(DEFAULT_SETTINGS.quality);
    expect(s.master).toBe(DEFAULT_SETTINGS.master);
    expect(s.fpsCap).toBe(DEFAULT_SETTINGS.fpsCap);
    expect(s.shadows).toBe(DEFAULT_SETTINGS.shadows);
    expect(s.renderScale).toBe(0.75);
    expect('evil' in s).toBe(false);
    expect({}.polluted).toBeUndefined();
  });
  it('survives corrupted JSON in storage', () => {
    localStorage.setItem('kartTrainer.v1.settings', '{not json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('ghost encoding', () => {
  const frames = Array.from({ length: 200 }, (_, i) => [i / 30, Math.sin(i) * 50, Math.cos(i) * 40, (i % 60) / 10 - 3, i * 0.4]);
  it('round-trips within quantisation error', () => {
    const back = decodeGhost(encodeGhost(frames));
    expect(back.length).toBe(frames.length);
    back.forEach((f, i) => f.forEach((v, k) => expect(Math.abs(v - frames[i][k])).toBeLessThan(0.006)));
  });
  it('rejects tampered or malformed data', () => {
    expect(decodeGhost('<script>')).toBeNull();
    expect(decodeGhost(12)).toBeNull();
    expect(decodeGhost('AAAA')).toBeNull();
    const reversed = encodeGhost([...frames].reverse());
    expect(decodeGhost(reversed)).toBeNull();
  });
  it('stores and loads records, rejecting invalid ids and times', () => {
    saveRecord('medini', 'stage2', 59.9, frames, [20, 20, 19.9]);
    const r = loadRecord('medini', 'stage2');
    expect(r.time).toBe(59.9);
    expect(r.ghost.length).toBe(200);
    expect(() => saveRecord('../x', 'stage2', 1, null, null)).toThrow();
    localStorage.setItem('kartTrainer.v1.best.medini.ultra', JSON.stringify({ time: -5 }));
    expect(loadRecord('medini', 'ultra')).toBeNull();
  });
});

describe('ghost playback helpers', () => {
  const frames = [[0, 0, 0, 0, 0], [1, 10, 0, 0, 10], [2, 20, 0, 0, 20]];
  it('interpolates position by time', () => {
    expect(sampleFrames(frames, 1.5)[1]).toBeCloseTo(15);
    expect(sampleFrames(frames, 5)[1]).toBe(20);
  });
  it('finds reference time at a track position', () => {
    expect(timeAtS(frames, 15)).toBeCloseTo(1.5);
    expect(timeAtS([], 5)).toBe(0);
  });
});

describe('camera default', () => {
  it('starts in first person and moves older saves to it once', async () => {
    const mem = new Map();
    globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    const S = await import('../src/game/storage.js');
    expect(S.loadSettings().camera).toBe('helmet');
    mem.set('kartTrainer.v1.settings', JSON.stringify({ camera: 'chase' }));
    expect(S.loadSettings().camera).toBe('helmet');
    mem.set('kartTrainer.v1.settings', JSON.stringify({ camera: 'chase', camV: 2 }));
    expect(S.loadSettings().camera).toBe('chase');
  });
});
