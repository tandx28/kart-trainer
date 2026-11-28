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
      rpm: q('#hud-rpm-fill'), sectors: [q('#hud-s1'), q('#hud-s2'), q('#hud-s3')], msg: q('#hud-msg'),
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

  drawMap(karts, focus) {
    const g = this.mapCtx, c = this.e.map, p = this.mapPath;
    if (!p) return;
    const W = c.width, H = c.height, pad = 10, sc = Math.min(W, H) - pad * 2;
    g.clearRect(0, 0, W, H);
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 5;
    g.beginPath();
    p.pts.forEach(([x, z], i) => (i ? g.lineTo(pad + x * sc, pad + z * sc) : g.moveTo(pad + x * sc, pad + z * sc)));
    g.closePath(); g.stroke();
    g.strokeStyle = 'rgba(20,24,30,0.9)'; g.lineWidth = 2.5; g.stroke();
    for (const k of karts) {
      if (k.hidden) continue;
      const x = pad + ((k.x - p.minX) / p.span) * sc, y = pad + ((k.z - p.minZ) / p.span) * sc;
      g.fillStyle = k === focus ? '#2bd46b' : k.isGhost ? 'rgba(255,255,255,0.5)' : '#' + (k.color >>> 0).toString(16).padStart(6, '0');
      g.beginPath(); g.arc(x, y, k === focus ? 5 : 3.5, 0, Math.PI * 2); g.fill();
      if (k === focus) { g.strokeStyle = '#000'; g.lineWidth = 1.5; g.stroke(); }
    }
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
