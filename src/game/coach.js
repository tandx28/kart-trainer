// Driving coach: short spoken-style cues ("BRAKE NOW", "LIFT", "TURN IN", "APEX –
// ACCELERATE", "FOLLOW THE LINE") worked out from the guide line and its speed profile.
//
// The target speed allowed at each point ahead comes from a backward pass with the
// kart's real braking (the same rule that colours the dynamic line). Comparing it with the
// current speed tells the driver whether to brake, lift or push. Cues hold for a moment so
// they don't flicker.

const LOOK = 240; // points ahead (0.5 m each = 120 m)

export class Coach {
  constructor() { this.cue = null; this.hold = 0; this._va = new Float32Array(LOOK); }

  // track, line, profile: the guide. kart: the player's kart (u, throttle, brake, state.proj).
  // Returns { text, kind: 'brake' | 'lift' | 'go' | 'line' | 'turn', key } or null.
  update(dt, track, line, profile, kart) {
    const st = kart.state, n = track.n, i0 = st.proj.i, u = Math.max(0, kart.u);
    const dec = profile.decel * 0.95, va = this._va;
    let next = Infinity;
    for (let j = LOOK - 1; j >= 0; j--) {
      const idx = (i0 + j) % n;
      next = Math.min(profile.v[idx], Math.sqrt(next * next + 2 * dec * track.ds));
      va[j] = next;
    }
    let cue = null;
    const allowNow = va[4];
    const thr = kart.throttle ?? 0, brk = kart.brake ?? 0;
    // Distance to where the kart, at today's speed, must start braking.
    let brakeIn = -1;
    for (let j = 0; j < LOOK; j++) if (u > va[j] * 1.02) { brakeIn = j * track.ds; break; }
    const dev = st.proj.d - line.offset[i0];
    // Upcoming corner: line curvature well above the current curvature.
    const curvNow = Math.abs(line.curv[i0]);
    let turnIn = -1;
    for (let j = 2; j < 30; j++) { if (Math.abs(line.curv[(i0 + j) % n]) > 0.06 && curvNow < 0.03) { turnIn = j * track.ds; break; } }
    // Apex: near the local speed minimum of the corner.
    const vHere = profile.v[i0], vPrev = profile.v[(i0 - 6 + n) % n], vNext = profile.v[(i0 + 6) % n];
    const atApex = vHere < profile.vTop * 0.8 && vHere <= vPrev && vHere <= vNext + 0.05;

    if (u < 2 && thr < 0.1) cue = { text: 'ACCELERATE', kind: 'go', key: 'go0' };
    else if (u > allowNow * 1.03) cue = brk > 0.4 ? { text: 'KEEP BRAKING', kind: 'brake', key: 'brk2' } : { text: 'BRAKE NOW', kind: 'brake', key: 'brk' };
    else if (u > allowNow * 0.99 && thr > 0.5) cue = { text: 'LIFT', kind: 'lift', key: 'lift' };
    else if (brakeIn >= 0 && brakeIn < 10 && u > 6) cue = { text: `BRAKE IN ${Math.max(1, Math.round(brakeIn))} m`, kind: 'lift', key: 'brkIn' };
    else if (Math.abs(dev) > 1.3) cue = { text: dev > 0 ? '◀ FOLLOW THE LINE' : 'FOLLOW THE LINE ▶', kind: 'line', key: dev > 0 ? 'l' : 'r' };
    else if (turnIn >= 0 && turnIn < 6 && brk < 0.2) cue = { text: 'TURN IN', kind: 'turn', key: 'turn' };
    else if (atApex && thr < 0.8 && brakeIn < 0) cue = { text: 'APEX – ACCELERATE', kind: 'go', key: 'apex' };
    else if (thr < 0.7 && brakeIn < 0 && u < allowNow * 0.9) cue = { text: 'FULL THROTTLE', kind: 'go', key: 'full' };

    // Hold a cue for at least 0.45 s unless a braking cue overrides it.
    this.hold -= dt;
    const urgent = cue && cue.kind === 'brake' && this.cue?.kind !== 'brake';
    if (this.hold > 0 && !urgent && this.cue && (!cue || cue.key !== this.cue.key)) return this.cue;
    const changed = (cue?.key || null) !== (this.cue?.key || null);
    if (changed) this.hold = 0.45;
    this.cue = cue;
    this.changed = changed;
    return cue;
  }
}
