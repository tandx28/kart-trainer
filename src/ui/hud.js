// In-race HUD: timing, delta, sectors, position, speed/RPM, minimap, start lights,
// corner callouts and transient messages. Writes only when values change.
import { el } from './menu.js';

export function fmtTime(t) {
  if (t == null || !Number.isFinite(t) || t < 0) return '--:--.---';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export function fmtDelta(d) {
  if (d == null || !Number.isFinite(d)) return '';
  return (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(2);
}

export class Hud {
  constructor(root) {
    this.root = root;
    this.cache = new Map();
    const q = (sel) => root.querySelector(sel);
    this.e = {
      pos: q('#hud-pos'), lap: q('#hud-lap'), time: q('#hud-time'), delta: q('#hud-delta'),
      best: q('#hud-best'), last: q('#hud-last'), target: q('#hud-target'), speed: q('#hud-speed'), unit: q('#hud-unit'),
      rpm: q('#hud-rpm-fill'), thr: q('#hud-thr'), brk: q('#hud-brk'), g: q('#hud-g'), gtxt: q('#hud-gtxt'), sectors: [q('#hud-s1'), q('#hud-s2'), q('#hud-s3')], msg: q('#hud-msg'),
      callout: q('#hud-callout'), calloutName: q('#hud-callout-name'), calloutTip: q('#hud-callout-tip'),
      lights: q('#hud-lights'), drs: q('#hud-drs'), fps: q('#hud-fps'), timer: q('#hud-timer'),
      map: q('#hud-map'), aids: q('#hud-aids'), board: q('#hud-board'), dmg: q('#hud-dmg'),
    };
    this.mapCtx = this.e.map.getContext('2d');
    this.msgT = 0;
    this.lightEls = [];
    for (let i = 0; i < 5; i++) { const l = el('span', 'light'); this.e.lights.append(l); this.lightEls.push(l); }
  }

  set(key, node, text) {
    if (this.cache.get(key) === text) return;
    this.cache.set(key, text);
    node.textContent = text;
  }

  cls(key, node, name, on) {
    const k = key + ':' + name;
    if (this.cache.get(k) === on) return;
    this.cache.set(k, on);
    node.classList.toggle(name, on);
  }

  show(on) { this.root.classList.toggle('active', on); }

  message(text, kind = '', secs = 2.2) {
    this.e.msg.textContent = text;
    this.e.msg.className = 'show ' + kind;
    this.msgT = secs;
  }

  lights(n, go) {
    this.e.lights.classList.toggle('show', n > 0 || go);
    this.lightEls.forEach((l, i) => { l.classList.toggle('on', !go && i < n); l.classList.toggle('go', go); });
  }

  callout(c) {
    const on = !!c;
    this.cls('co', this.e.callout, 'show', on);
    if (c) { this.set('con', this.e.calloutName, c.name); this.set('cot', this.e.calloutTip, c.tip || ''); }
  }

  setMap(path) { this.mapPath = path; }

  // Minimap: track drawn to scale with its real width, start/finish line, corner numbers,
  // and every kart as an arrow pointing where it is heading (you in green, outlined).
  drawMap(karts, focus) {
    const g = this.mapCtx, c = this.e.map, p = this.mapPath;
    if (!p) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = c.clientWidth || 190, cssH = c.clientHeight || 190;
    if (c.width !== Math.round(cssW * dpr)) { c.width = Math.round(cssW * dpr); c.height = Math.round(cssH * dpr); }
    const W = c.width, H = c.height, pad = 16 * dpr, sc = Math.min(W, H) - pad * 2;
    const X = (u) => pad + u * sc;
    g.clearRect(0, 0, W, H);
    g.lineJoin = 'round'; g.lineCap = 'round';
    const path = () => { g.beginPath(); p.pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), X(z)) : g.moveTo(X(x), X(z)))); g.closePath(); };
    const tw = Math.max(4 * dpr, p.width * sc);
    path(); g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = tw + 3 * dpr; g.stroke();
    path(); g.strokeStyle = '#2a2f36'; g.lineWidth = tw; g.stroke();
    // Start / finish.
    g.strokeStyle = '#fff'; g.lineWidth = 2.5 * dpr; g.beginPath(); g.moveTo(X(p.start[0][0]), X(p.start[0][1])); g.lineTo(X(p.start[1][0]), X(p.start[1][1])); g.stroke();
    // Corner numbers.
    g.font = `600 ${9 * dpr}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,194,26,0.9)';
    for (const cn of p.corners || []) g.fillText(String(cn.n), X(cn.p[0]), X(cn.p[1]));
    // Karts as heading arrows; the focus kart last (on top).
    const order = [...karts].sort((a, b) => (a === focus) - (b === focus));
    for (const k of order) {
      if (k.hidden) continue;
      const x = X((k.x - p.minX) / p.span), y = X((k.z - p.minZ) / p.span);
      const me = k === focus, r = (me ? 6.5 : 4.5) * dpr;
      g.save(); g.translate(x, y); g.rotate(k.h);
      g.beginPath(); g.moveTo(r * 1.4, 0); g.lineTo(-r, r * 0.85); g.lineTo(-r * 0.5, 0); g.lineTo(-r, -r * 0.85); g.closePath();
      g.fillStyle = me ? '#2bd46b' : k.isGhost ? 'rgba(255,255,255,0.55)' : '#' + (k.color >>> 0).toString(16).padStart(6, '0');
      g.fill();
      g.lineWidth = (me ? 2 : 1) * dpr; g.strokeStyle = '#000'; g.stroke();
      g.restore();
    }
  }

  // Friction-circle style g meter: a dot for the current longitudinal (braking up) and
  // lateral g, a fading trail, and rings at 1 g and 2 g.
  _drawG(gx, gy) {
    const c = this.e.g;
    if (!c) return;
    const g = (this._gctx ||= c.getContext('2d'));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== 96 * dpr) { c.width = 96 * dpr; c.height = 96 * dpr; }
    const W = c.width, R = W / 2 - 4 * dpr, sc = R / 2; // 2 g at the edge
    g.clearRect(0, 0, W, W);
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.arc(W / 2, W / 2, R + 3 * dpr, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 1 * dpr;
    for (const ring of [1, 2]) { g.beginPath(); g.arc(W / 2, W / 2, sc * ring, 0, 7); g.stroke(); }
    g.beginPath(); g.moveTo(W / 2, 4 * dpr); g.lineTo(W / 2, W - 4 * dpr); g.moveTo(4 * dpr, W / 2); g.lineTo(W - 4 * dpr, W / 2); g.stroke();
    const tr = (this._gtrail ||= []);
    tr.push([gx, gy]); if (tr.length > 24) tr.shift();
    tr.forEach(([x, y], i) => { g.fillStyle = `rgba(43,212,107,${(i / tr.length) * 0.35})`; g.beginPath(); g.arc(W / 2 + x * sc, W / 2 - y * sc, 2 * dpr, 0, 7); g.fill(); });
    g.fillStyle = gy < -0.15 ? '#ff4d4f' : gy > 0.15 ? '#2bd46b' : '#ffc21a';
    g.beginPath(); g.arc(W / 2 + gx * sc, W / 2 - gy * sc, 4.5 * dpr, 0, 7); g.fill();
    const txt = `${Math.hypot(gx, gy).toFixed(2)} g`;
    if (this.cache.get('gtxt') !== txt) { this.cache.set('gtxt', txt); this.e.gtxt.textContent = txt; }
  }

  update(dt, d) {
    const e = this.e;
    this.set('pos', e.pos, d.pos || '');
    this.set('lap', e.lap, d.lap || '');
    this.set('time', e.time, fmtTime(d.time));
    this.set('delta', e.delta, fmtDelta(d.delta));
    this.cls('delta', e.delta, 'neg', d.delta != null && d.delta < 0);
    this.cls('delta', e.delta, 'pos', d.delta != null && d.delta >= 0);
    this.set('best', e.best, fmtTime(d.best));
    this.set('last', e.last, fmtTime(d.last));
    this.set('target', e.target, d.target ? fmtTime(d.target) : '—');
    this.set('speed', e.speed, String(Math.round(d.speed)));
    this.set('unit', e.unit, d.unit);
    // Pedal meters (actual applied throttle / brake pressure) and the g-force circle.
    if (d.pedals) {
      const t = Math.round(d.pedals.thr * 100), b = Math.round(d.pedals.brk * 100);
      if (this.cache.get('thr') !== t) { this.cache.set('thr', t); e.thr.style.height = t + '%'; }
      if (this.cache.get('brk') !== b) { this.cache.set('brk', b); e.brk.style.height = b + '%'; }
      this._drawG(d.pedals.gx, d.pedals.gy);
    }
    const rp = Math.round(Math.min(1, d.rpm / 8500) * 100);
    if (this.cache.get('rpm') !== rp) { this.cache.set('rpm', rp); e.rpm.style.width = rp + '%'; }
    d.sectors.forEach((s, i) => {
      this.set('s' + i, e.sectors[i], s.text);
      this.set('sc' + i, e.sectors[i], s.text);
      e.sectors[i].dataset.state = s.state;
    });
    this.cls('drs', e.drs, 'avail', d.drs === 'avail');
    this.cls('drs', e.drs, 'on', d.drs === 'on');
    this.cls('drs', e.drs, 'hidden', !d.drs);
    this.set('fps', e.fps, d.fps || '');
    this.set('timer', e.timer, d.timer || '');
    this.set('aids', e.aids, d.aids || '');
    this.set('dmg', e.dmg, d.damage || '');
    if (d.board) {
      const txt = d.board.map((r) => `${r.p}. ${r.name}  ${r.gap}`).join('\n');
      this.set('board', e.board, txt);
    } else this.set('board', e.board, '');
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) e.msg.className = ''; }
  }
}
