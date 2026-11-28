import medini from './medini.js';
import sepang from './sepang.js';
import kl from './kl.js';

export const TRACKS = [medini, sepang, kl];
export const TRACK_BY_ID = Object.fromEntries(TRACKS.map((t) => [t.id, t]));
