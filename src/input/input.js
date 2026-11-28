// Unified input: Gamepad API (8BitDo Ultimate 2 in XInput / "standard" mapping, with a
// fallback for non-standard layouts) plus keyboard. Exposes analog driving axes, edge-
// triggered actions and menu navigation with key repeat. Also drives rumble.

// Standard mapping button indices.
const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, SELECT: 8, START: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15, HOME: 16 };

export const ACTIONS = [
  'confirm', 'back', 'pause', 'camera', 'reset', 'lookBack', 'dayNight', 'toggleLine', 'toggleGhost', 'drs',
  'up', 'down', 'left', 'right', 'tvCam',
];

const KEYMAP = {
  confirm: ['Enter', 'NumpadEnter'],
  back: ['Escape', 'Backspace'],
  pause: ['KeyP', 'Escape'],
  camera: ['KeyC'],
  reset: ['KeyR'],
  lookBack: ['KeyQ'],
  dayNight: ['KeyN'],
  toggleLine: ['KeyL'],
  toggleGhost: ['KeyG'],
  drs: ['KeyE', 'ShiftLeft', 'ShiftRight'],
  tvCam: ['KeyT'],
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
};

const PAD_ACTIONS = {
  confirm: [B.A], back: [B.B], pause: [B.START], camera: [B.Y], reset: [B.X], lookBack: [B.B],
  dayNight: [B.SELECT], toggleLine: [B.LB], toggleGhost: [B.RB], drs: [B.A], tvCam: [B.RS],
  up: [B.UP], down: [B.DOWN], left: [B.LEFT], right: [B.RIGHT],
};

export class Input {
  constructor() {
    this.keys = new Set();
    this.tapped = new Set(); // keys pressed since the last update, so short taps are never lost
    this.prevActions = new Set();
    this.actions = new Set();
    this.pressedQ = new Set();
    this.padIndex = -1;
    this.padInfo = null;
    this.settings = { deadzone: 0.08, sensitivity: 1.0, rumble: 0.8 };
    this.kbSteer = 0;
    this.repeat = {};
    this.lastDevice = 'keyboard';
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      // Typing in a text field (name / race code) must not drive the kart or the menus.
      const tag = e.target?.tagName;
      if ((tag === 'INPUT' || tag === 'TEXTAREA') && e.code !== 'Escape' && e.code !== 'Enter') return;
      this.keys.add(e.code);
      this.tapped.add(e.code);
      this.lastDevice = 'keyboard';
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('gamepadconnected', (e) => { this.padIndex = e.gamepad.index; this._describe(e.gamepad); });
    window.addEventListener('gamepaddisconnected', (e) => { if (e.gamepad.index === this.padIndex) { this.padIndex = -1; this.padInfo = null; } });
  }

  _describe(gp) {
    this.padInfo = { id: gp.id.slice(0, 80), mapping: gp.mapping || 'non-standard', rumble: !!gp.vibrationActuator };
  }

  pad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    if (this.padIndex >= 0 && pads[this.padIndex]) return pads[this.padIndex];
    for (const p of pads) if (p && p.connected) { this.padIndex = p.index; this._describe(p); return p; }
    return null;
  }

  // Read trigger value in 0..1 for both standard and common non-standard layouts.
  _trigger(gp, which) {
    if (gp.mapping === 'standard') return gp.buttons[which === 'R' ? B.RT : B.LT]?.value ?? 0;
    // Non-standard: triggers often appear as axes in -1..1 (rest = -1) at 4/5 or 2/5.
    const cand = which === 'R' ? [5, 4] : [2, 3];
    for (const ax of cand) {
      const v = gp.axes[ax];
      if (v !== undefined && v !== 0) return Math.max(0, Math.min(1, (v + 1) / 2));
    }
    return gp.buttons[which === 'R' ? 7 : 6]?.value ?? 0;
  }

  update(dt) {
    this.prevActions = this.actions;
    const now = new Set();
    for (const [a, codes] of Object.entries(KEYMAP)) if (codes.some((c) => this.keys.has(c) || this.tapped.has(c))) now.add(a);
    this.tapped.clear();
    const gp = this.pad();
    let padSteer = 0, padThrottle = 0, padBrake = 0;
    if (gp) {
      for (const [a, idx] of Object.entries(PAD_ACTIONS)) if (idx.some((i) => gp.buttons[i]?.pressed)) now.add(a);
      const lx = gp.axes[0] ?? 0, ly = gp.axes[1] ?? 0;
      padSteer = this._shape(lx);
      const tdz = (v) => (v < 0.04 ? 0 : (v - 0.04) / 0.96);
      padThrottle = tdz(this._trigger(gp, 'R'));
      padBrake = tdz(this._trigger(gp, 'L'));
      // Stick acts as menu d-pad.
      if (ly < -0.6) now.add('up'); if (ly > 0.6) now.add('down');
      if (lx < -0.6) now.add('stickLeft'); if (lx > 0.6) now.add('stickRight');
      if (padThrottle > 0.05 || padBrake > 0.05 || Math.abs(padSteer) > 0.05 || gp.buttons.some((b) => b.pressed)) this.lastDevice = 'gamepad';
    }
    this.actions = now;
    // Keyboard steering ramps so tapping arrows is drivable.
    const kl = this.keys.has('ArrowLeft') || this.keys.has('KeyA'), kr = this.keys.has('ArrowRight') || this.keys.has('KeyD');
    const target = (kr ? 1 : 0) - (kl ? 1 : 0);
    const rate = target === 0 ? 6 : Math.sign(target) !== Math.sign(this.kbSteer) ? 8 : 3.2;
    this.kbSteer += Math.max(-rate * dt, Math.min(rate * dt, target - this.kbSteer));
    const kThrottle = this.keys.has('ArrowUp') || this.keys.has('KeyW') ? 1 : 0;
    const kBrake = this.keys.has('ArrowDown') || this.keys.has('KeyS') || this.keys.has('Space') ? 1 : 0;
    const useKb = this.lastDevice === 'keyboard';
    this.steer = useKb && Math.abs(this.kbSteer) > Math.abs(padSteer) ? this.kbSteer * this.settings.sensitivity : padSteer;
    this.throttle = Math.max(kThrottle, padThrottle);
    this.brake = Math.max(kBrake, padBrake);
    this.steer = Math.max(-1, Math.min(1, this.steer));
    if (this._swallow) { this._swallow = false; this.prevActions = new Set([...ACTIONS, 'stickLeft', 'stickRight']); }
  }

  // Ignore any presses in the next update (e.g. the key that dismissed the splash screen).
  swallow() { this._swallow = true; }

  _shape(x) {
    const dz = this.settings.deadzone;
    const a = Math.abs(x);
    if (a < dz) return 0;
    const t = (a - dz) / (1 - dz);
    return Math.sign(x) * Math.min(1, Math.pow(t, 1.25) * this.settings.sensitivity);
  }

  held(a) { return this.actions.has(a); }
  pressed(a) { return this.actions.has(a) && !this.prevActions.has(a); }

  // Menu navigation with auto-repeat while held.
  nav(a, dt) {
    const held = this.actions.has(a) || (a === 'left' && this.actions.has('stickLeft')) || (a === 'right' && this.actions.has('stickRight'));
    const r = (this.repeat[a] ||= { t: 0, active: false });
    if (!held) { r.active = false; r.t = 0; return false; }
    if (!r.active) { r.active = true; r.t = 0.4; return true; }
    r.t -= dt;
    if (r.t <= 0) { r.t = 0.09; return true; }
    return false;
  }

  rumble(strong, weak, ms = 90) {
    const s = this.settings.rumble;
    if (s <= 0) return;
    const gp = this.pad();
    const act = gp?.vibrationActuator;
    if (!act || typeof act.playEffect !== 'function') return;
    act.playEffect('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong * s), weakMagnitude: Math.min(1, weak * s) }).catch(() => {});
  }
}
