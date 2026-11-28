// Ghost-lap helpers (pure functions, unit tested).

// Interpolate a ghost frame at lap time t.
export function sampleFrames(frames, t) {
  let lo = 0, hi = frames.length - 1;
  if (t <= frames[0][0]) return frames[0];
  if (t >= frames[hi][0]) return frames[hi];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (frames[m][0] <= t) lo = m; else hi = m; }
  const a = frames[lo], b = frames[hi], w = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
  let dh = b[3] - a[3]; if (dh > Math.PI) dh -= 2 * Math.PI; if (dh < -Math.PI) dh += 2 * Math.PI;
  return [t, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w, a[3] + dh * w, a[4] + (b[4] - a[4]) * w];
}

// Reference lap time at track position s (frames carry s in column 4).
export function timeAtS(frames, s) {
  if (!frames || frames.length < 2) return 0;
  let lo = 0, hi = frames.length - 1;
  // Frames near the start may carry s close to the track length from the out-lap; skip them.
  while (lo < hi && frames[lo][4] > s + 200) lo++;
  if (s <= frames[lo][4]) return frames[lo][0];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (frames[m][4] <= s) lo = m; else hi = m; }
  const a = frames[lo], b = frames[hi];
  const w = (s - a[4]) / Math.max(1e-6, b[4] - a[4]);
  return a[0] + (b[0] - a[0]) * Math.max(0, Math.min(1, w));
}
