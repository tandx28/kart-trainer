// Sim-lite kart dynamics: single-track (bicycle) model with a saturating tyre curve,
// longitudinal weight transfer, rear-axle drive and rear-only brakes (as on rental
// karts), a friction circle on the rear axle and solid-axle scrub. Units: SI, 2D in the
// XZ plane. Heading h: forward = (cos h, sin h); right = (-sin h, cos h).

const G = 9.81;

function tyreForce(alpha, fz, mu, B, C) {
  // Simplified Pacejka "magic formula" with a gentle fall-off past the peak.
  return -mu * fz * Math.sin(C * Math.atan(B * alpha));
}

// Rear tyres are wider and the solid rear axle resists yaw, so rear cornering stiffness is
// well above the front: B_r * b > B_f * a gives the stable understeer karts have.
const B_FRONT = 7.5, B_REAR = 15;
const C_FRONT = 1.45, C_REAR = 1.2; // rear keeps more grip past its peak (less snap)
// Narrow front tyres: less grip per unit load than the wide rears, so the front reaches
// its limit first and the kart understeers at the limit instead of spinning.
const MU_FRONT = 0.86, MU_REAR = 1.0;

export class Kart {
  constructor(spec, opts = {}) {
    this.spec = spec;
    this.id = opts.id ?? 0;
    this.isPlayer = !!opts.isPlayer;
    this.L = spec.wheelbase;
    // cgFront: CG distance from the front axle as a fraction of wheelbase (>0.5 = rear-biased).
    this.a = spec.wheelbase * spec.cgFront;
    this.b = spec.wheelbase - this.a;
    this.Iz = spec.mass * (spec.length * spec.length + spec.width * spec.width) / 14;
    this.reset(0, 0, 0);
    this.damage = { front: 0, rear: 0, left: 0, right: 0, total: 0 };
    this.drsActive = false;
  }

  reset(x, z, h) {
    this.x = x; this.z = z; this.h = h;
    this.u = 0; this.v = 0; this.r = 0;
    this.delta = 0; this.ax = 0; this.ay = 0; this.axF = 0;
    this.throttle = 0; this.brake = 0; this.steer = 0;
    this.rpm = 1800; this.wheelSpin = 0; this.slide = 0; this.lockup = 0;
    this.wheelRot = 0; this.surface = 'asphalt'; this.kerb = 0;
    this.px = x; this.pz = z; this.ph = h; // previous state for render interpolation
  }

  get speed() { return Math.hypot(this.u, this.v); }

  setInputs(throttle, brake, steer) {
    this.throttle = Math.min(1, Math.max(0, throttle));
    this.brake = Math.min(1, Math.max(0, brake));
    this.steer = Math.min(1, Math.max(-1, steer));
  }

  step(dt, surf) {
    const s = this.spec, m = s.mass, a = this.a, b = this.b, L = this.L;
    this.px = this.x; this.pz = this.z; this.ph = this.h;

    const dmg = this.damage;
    const powerMul = 1 - 0.35 * Math.min(1, dmg.rear + dmg.total * 0.3);
    const gripMul = (surf?.grip ?? 1) * (1 - 0.12 * Math.min(1, dmg.front));
    const steerBias = 0.05 * (dmg.left - dmg.right); // bent steering pulls to one side
    const mu = s.mu * gripMul;

    // Steering: speed-sensitive lock, rate limited.
    const u = this.u;
    const lockScale = 1 / (1 + Math.abs(u) / 26);
    const target = (this.steer * s.maxSteerDeg * Math.PI / 180) * lockScale + steerBias;
    const rate = 5.5 * dt;
    this.delta += Math.max(-rate, Math.min(rate, target - this.delta));
    const delta = this.delta;

    // Normal loads with longitudinal transfer.
    // Karts have no suspension; chassis flex softens and delays load transfer, so use a
    // reduced effective CG height on a low-passed acceleration (avoids feedback spins).
    const h = s.cgHeight * 0.5;
    this.axF += (this.ax - this.axF) * Math.min(1, dt * 6);
    const fzF = Math.max(0.15 * m * G, m * G * b / L - m * this.axF * h / L);
    const fzR = Math.max(0.15 * m * G, m * G * a / L + m * this.axF * h / L);

    // Drive force: power-limited with a governor near top speed (DRS raises it).
    const drsMul = this.drsActive ? 1.08 : 1;
    const vTop = s.topSpeed * drsMul * (1 - 0.12 * Math.min(1, dmg.rear));
    const power = s.hp * 745.7 * 0.95 * powerMul * drsMul;
    const absU = Math.abs(u);
    let drive = 0;
    if (this.throttle > 0) {
      const fPow = power / Math.max(absU, 3.2);
      const governor = Math.max(0, Math.min(1, (vTop - u) / (vTop * 0.06)));
      drive = this.throttle * Math.min(fPow, mu * fzR * 1.05) * governor;
    }
    let brakeF = 0;
    if (this.brake > 0 && absU > 0.05) brakeF = -Math.sign(u) * this.brake * s.brakeG * m * G;
    let fxR = drive + brakeF;
    const fxMax = mu * fzR;
    this.wheelSpin = 0; this.lockup = 0;
    if (Math.abs(fxR) > fxMax) {
      if (drive > 0) this.wheelSpin = Math.min(1, (Math.abs(fxR) - fxMax) / fxMax);
      else this.lockup = Math.min(1, (Math.abs(fxR) - fxMax) / fxMax + 0.3);
      fxR = Math.sign(fxR) * fxMax;
    }

    // Slip angles; minimum speed in the denominator keeps low-speed maths stable.
    const uDen = Math.max(absU, 2.5);
    const af = Math.atan2(this.v + a * this.r, uDen) - delta * Math.sign(u || 1);
    const ar = Math.atan2(this.v - b * this.r, uDen);
    let fyF = tyreForce(af, fzF, mu * MU_FRONT, B_FRONT, C_FRONT);
    // Rear friction circle: lateral capacity shrinks with longitudinal use (locked rear
    // brakes or wheelspin make the rear step out).
    const rearLatCap = Math.sqrt(Math.max(0, (mu * fzR) ** 2 - fxR * fxR)) * (1 - 0.6 * this.lockup);
    let fyR = tyreForce(ar, fzR, mu * MU_REAR, B_REAR, C_REAR);
    if (Math.abs(fyR) > rearLatCap) fyR = Math.sign(fyR) * rearLatCap;

    // Resistances: rolling, aero, solid-axle scrub, surface drag.
    const sgnU = Math.sign(u);
    const roll = -sgnU * (s.crr + (surf?.drag ?? 0)) * m * G;
    const aero = -0.5 * 1.2 * s.cdA * u * absU;
    const scrub = -sgnU * 0.07 * Math.abs(fyR);

    const cosD = Math.cos(delta), sinD = Math.sin(delta);
    const fx = fxR - fyF * sinD + roll + aero + scrub;
    const fy = fyF * cosD + fyR;
    const mz = a * fyF * cosD - b * fyR;

    const du = fx / m + this.v * this.r;
    const dv = fy / m - this.u * this.r;
    const dr = mz / this.Iz;
    this.ax = fx / m; this.ay = fy / m;

    this.u += du * dt;
    this.v += dv * dt;
    this.r += dr * dt;

    // Prevent rolling/brake creep from flipping direction.
    if (this.throttle === 0 && Math.sign(this.u) !== sgnU && sgnU !== 0) this.u = 0;
    if (this.u < -3) this.u = -3;

    // Low speed: blend towards kinematic steering so the kart can manoeuvre when slow.
    if (absU < 3) {
      const w = 1 - absU / 3;
      const rKin = this.u * Math.tan(delta) / L;
      this.r += (rKin - this.r) * Math.min(1, w * 12 * dt);
      this.v *= 1 - Math.min(1, w * 10 * dt);
    }

    this.h += this.r * dt;
    if (this.h > Math.PI) this.h -= 2 * Math.PI; else if (this.h < -Math.PI) this.h += 2 * Math.PI;
    const ch = Math.cos(this.h), sh = Math.sin(this.h);
    this.x += (this.u * ch - this.v * sh) * dt;
    this.z += (this.u * sh + this.v * ch) * dt;

    // Telemetry for audio, rumble, visuals.
    const slipR = Math.abs(ar), slipF = Math.abs(af);
    this.slide = Math.min(1, Math.max(0, (Math.max(slipR, slipF * 0.8) - 0.09) * 6) + this.lockup * 0.8 + this.wheelSpin * 0.6);
    const gearRatio = 8600 / Math.max(1, s.topSpeed * drsMul);
    const wheelRpm = Math.abs(this.u) * gearRatio;
    const clutchRpm = 2400 + this.throttle * 2600;
    this.rpm += ((Math.max(wheelRpm, this.throttle > 0 ? clutchRpm : 1800)) - this.rpm) * Math.min(1, 14 * dt);
    this.wheelRot += (this.u / 0.13) * dt;
  }

  // Apply an impulse (world frame) at world-space point (cx, cz).
  applyImpulse(jx, jz, cx, cz) {
    const m = this.spec.mass;
    const ch = Math.cos(this.h), sh = Math.sin(this.h);
    // World -> body
    const ju = jx * ch + jz * sh, jv = -jx * sh + jz * ch;
    this.u += ju / m; this.v += jv / m;
    const rx = cx - this.x, rz = cz - this.z;
    // Yaw (positive = clockwise viewed from above in this frame): torque = r × J (z-down 2D)
    this.r += (rx * jz - rz * jx) / this.Iz;
  }

  worldVelocity(out = {}) {
    const ch = Math.cos(this.h), sh = Math.sin(this.h);
    out.x = this.u * ch - this.v * sh;
    out.z = this.u * sh + this.v * ch;
    return out;
  }

  setWorldVelocity(vx, vz) {
    const ch = Math.cos(this.h), sh = Math.sin(this.h);
    this.u = vx * ch + vz * sh;
    this.v = -vx * sh + vz * ch;
  }
}
