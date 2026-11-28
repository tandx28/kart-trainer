// Menu system navigable by gamepad, keyboard and mouse. All dynamic text is set with
// textContent (never innerHTML) so no data can inject markup.

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export class Menu {
  constructor(root, input, audio) {
    this.root = root;
    this.input = input;
    this.audio = audio;
    this.stack = [];
    this.focus = 0;
  }

  get current() { return this.stack[this.stack.length - 1] || null; }

  // A screen is { el, onBack?, onShow? }. Focusable items carry [data-nav].
  push(screen) {
    if (this.current) this.current.el.classList.remove('active');
    this.stack.push(screen);
    this._show(screen);
  }

  replace(screen) {
    const cur = this.stack.pop();
    if (cur) cur.el.classList.remove('active');
    this.stack.push(screen);
    this._show(screen);
  }

  pop() {
    const cur = this.stack.pop();
    if (cur) cur.el.classList.remove('active');
    if (this.current) this._show(this.current);
  }

  clear() {
    for (const s of this.stack) s.el.classList.remove('active');
    this.stack = [];
  }

  _show(screen) {
    screen.el.classList.add('active');
    screen.onShow?.();
    this.focus = screen.focus ?? 0;
    this._wire(screen);
    this._apply();
  }

  items() {
    return this.current ? [...this.current.el.querySelectorAll('[data-nav]')].filter((e) => e.offsetParent !== null && !e.disabled) : [];
  }

  _wire(screen) {
    if (screen._wired) return;
    screen._wired = true;
    screen.el.addEventListener('mousemove', (e) => {
      const t = e.target.closest('[data-nav]');
      if (!t) return;
      const i = this.items().indexOf(t);
      if (i >= 0 && i !== this.focus) { this.focus = i; this._apply(); }
    });
    screen.el.addEventListener('click', (e) => {
      const arrow = e.target.closest('[data-dir]');
      const t = e.target.closest('[data-nav]');
      if (!t) return;
      this.focus = Math.max(0, this.items().indexOf(t));
      if (arrow && t._cycle) { t._cycle(Number(arrow.dataset.dir)); this.audio?.click(); }
      else this._activate(t);
      this._apply();
    });
  }

  _apply() {
    const it = this.items();
    if (!it.length) return;
    this.focus = ((this.focus % it.length) + it.length) % it.length;
    it.forEach((e, i) => e.classList.toggle('focused', i === this.focus));
    if (this.current) { this.current.focus = this.focus; this.current.onFocus?.(it[this.focus]); }
  }

  _activate(t) {
    this.audio?.click();
    if (t._cycle) t._cycle(1);
    else t._action?.();
  }

  update(dt) {
    const s = this.current;
    if (!s) return;
    const inp = this.input;
    const it = this.items();
    if (inp.nav('down', dt)) { this.focus++; this._apply(); this.audio?.click(); }
    if (inp.nav('up', dt)) { this.focus--; this._apply(); this.audio?.click(); }
    const f = it[this.focus];
    if (f && f._cycle) {
      if (inp.nav('left', dt)) { f._cycle(-1); this.audio?.click(); }
      if (inp.nav('right', dt)) { f._cycle(1); this.audio?.click(); }
    }
    if (inp.pressed('confirm') && f) this._activate(f);
    else if (inp.pressed('back') && s.onBack) { this.audio?.click(); s.onBack(); }
  }
}

export function button(label, action, cls = '') {
  const b = el('button', 'item ' + cls, label);
  b.type = 'button';
  b.dataset.nav = '';
  b._action = action;
  return b;
}

// A left/right option cycler row bound to get/set callbacks.
export function cycler(label, options, get, set, fmt = (v) => String(v)) {
  const row = el('div', 'item row');
  row.dataset.nav = '';
  row.append(el('span', 'label', label));
  const val = el('span', 'value');
  const l = el('span', 'arrow', '◀'); l.dataset.dir = '-1';
  const txt = el('span', 'vtext');
  const r = el('span', 'arrow', '▶'); r.dataset.dir = '1';
  val.append(l, txt, r);
  row.append(val);
  const render = () => { txt.textContent = fmt(get()); };
  row._cycle = (dir) => {
    const opts = typeof options === 'function' ? options() : options;
    const i = opts.indexOf(get());
    const n = opts[(i + dir + opts.length) % opts.length];
    set(n);
    render();
  };
  row._render = render;
  render();
  return row;
}

// Numeric slider-style cycler in fixed steps.
export function slider(label, min, max, step, get, set, fmt = (v) => `${Math.round(v * 100)}%`) {
  const row = cycler(label, [], get, set, fmt);
  row._cycle = (dir) => {
    const v = Math.min(max, Math.max(min, Math.round((get() + dir * step) / step) * step));
    set(Number(v.toFixed(3)));
    row._render();
  };
  const bar = el('span', 'bar');
  const fill = el('span', 'fill');
  bar.append(fill);
  row.querySelector('.value').prepend(bar);
  const r0 = row._render;
  row._render = () => { r0(); fill.style.width = `${((get() - min) / (max - min)) * 100}%`; };
  row._render();
  return row;
}
