import medini from './medini.js';

export const TRACKS = [medini];
export const TRACK_BY_ID = Object.fromEntries(TRACKS.map((t) => [t.id, t]));
