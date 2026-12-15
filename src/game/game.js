// Game orchestration: menus, sessions (Tour, Practice, Real Session, Time Trial, Race),
// the fixed-step simulation loop, player input, ghosts, records, HUD, audio and rumble.
import { World, PHYS_DT, AI_TIERS, isTrackCached } from './world.js';
import { AIDriver } from '../ai/aiDriver.js';
import { KART_SPECS, kartFor, powerText } from '../physics/kartSpecs.js';
import { TRACKS, TRACK_BY_ID } from '../tracks/index.js';
import { GameRenderer } from '../render/renderer.js';
import { loadBlenderBodies } from '../render/kartMesh.js';
import { loadBlenderTextures } from '../render/textures.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { Input } from '../input/input.js';
import { AudioEngine } from '../audio/audio.js';
import { Menu, el, button, cycler, slider } from '../ui/menu.js';
import { Hud, fmtTime, fmtDelta } from '../ui/hud.js';
import * as Store from './storage.js';
import { LapSampler, loadLaps, saveLap, clearLearned, learnedCount, buildLearnedGuide, learnSteps, BIN } from './learn.js';
import { Coach } from './coach.js';
import { LEGAL_SECTIONS, LEGAL_VERSION, LEGAL_UPDATED } from '../ui/legal.js';
const now = () => performance.now();
import { Net, cleanName, validCode } from '../net/net.js';
import { sampleFrames, timeAtS } from './ghost.js';
import { ReplayRecorder, ReplayPlayer, buildTvCams, selectTvCam } from './replay.js';

const LOADING_TIPS = [
  'Tip: brake in a straight line, then ease off the brake as you turn in.',
  'Tip: a late apex lets you get on the throttle earlier on the exit.',
  'Tip: rental karts brake on the rear axle only. Brake too hard and the rear locks.',
  'Tip: smooth steering is faster. Every scrub of the front tyres costs speed.',
  'Tip: turn on the Driving coach in Settings for brake and throttle cues.',
  'Tip: hold B / Q to look behind you before you defend.',
  'Tip: the guide learns from your fastest laps. Beat it and the line updates.',
  'Tip: use the whole track on exit: let the kart run out to the kerb.',
]

const MODES = {
  tour: { name: 'Track Tour', desc: 'A guided lap at reduced speed. Each corner is explained as you approach it.' },
  practice: { name: 'Practice', desc: 'Free laps with every learning aid. No time limit.' },
  session: { name: 'Real Session', desc: 'A 10-minute practice, like a paid session at the track. Beat your best before the flag.' },
  timetrial: { name: 'Time Trial', desc: 'Hot laps against your best-lap ghost and the reference time. DRS off.' },
  race: { name: 'Race', desc: 'Standing start against AI opponents. Full contact.' },
};
const MODE_IDS = Object.keys(MODES);
const TIER_IDS = ['rookie', 'club', 'pro', 'alien'];
const AI_COLORS = [0x1f6fd6, 0xf2a516, 0x27a845, 0x8e44ad, 0x00a6a6, 0xe056a0, 0x6b6b6b, 0xff6f00];
const AI_NAMES = ['Aiman', 'Wei Jie', 'Priya', 'Hafiz', 'Mei Ling', 'Arjun', 'Nadia', 'Kenji'];
const CAMS = ['chase', 'helmet', 'bumper', 'tv'];
const REPLAY_CAMS = ['tv', 'chase', 'helmet', 'bumper'];
const REPLAY_SPEEDS = [0.25, 0.5, 1, 2];

export class Game {
  constructor(canvas, ui) {
    this.ui = ui;
    this.settings = Store.loadSettings();
    this.input = new Input();
    this.applyInputSettings();
    this.audio = new AudioEngine();
    this.gfx = new GameRenderer(canvas);
    this.gfx.applySettings(this.settings);
    this.hud = new Hud(ui.querySelector('#hud'));
    this.menu = new Menu(ui, this.input, this.audio);
    this.cfg = { mode: 'practice', track: TRACKS[0].id, kart: 'stage2', opponents: 5, tier: 'pro', laps: 5 };
    this.state = 'splash';
    this.acc = 0;
    this.last = performance.now();
    this.lastRender = 0;
    this.fps = { frames: 0, t: 0, value: 0 };
    this.aids = { ghost: true };
    this.lineMode = this.settings.lineMode;
    this.screens = {};
    this._buildScreens();
    this._loadPreview(this.cfg.track);
    // Warm every shader (day and night) while the splash screen is up, so the first
    // Day/Night switch and the first session don't stall.
    this.gfx.precompile();
    // Blender-modelled body panels: karts built after they load use them.
    // Blender assets (kart bodies, textures, track maps, trees): once all have loaded, the
    // circuit behind the menu is rebuilt with them. Missing files fall back to built-ins.
    Promise.all([loadBlenderBodies(this._asset('models/kart-bodies.glb')), this._loadWorldAssets()]).then(([bodies, world]) => {
      if (world) this.gfx.setWorldAssets(world);
      if ((bodies || world) && this.preview && this.state !== 'playing') { const id = this.preview.track.def.id; this.preview = null; this._loadPreview(id); }
    });
    this._splash();
    requestAnimationFrame((t) => this._frame(t));
  }

  applyInputSettings() {
    Object.assign(this.input.settings, { deadzone: this.settings.deadzone, sensitivity: this.settings.sensitivity, rumble: this.settings.rumble });
  }

  saveSettings() {
    Store.saveSettings(this.settings);
    this.applyInputSettings();
    this.audio.applyVolumes({ master: this.settings.master, engine: this.settings.engine, sfx: this.settings.sfx, music: this.settings.music });
  }

  // ---------- Screens ----------
  _screen(id) {
    const s = this.ui.querySelector('#' + id);
    return s;
  }

  _splash() {
    const sp = this._screen('splash');
    sp.classList.add('active');
    const go = () => {
      if (this.state !== 'splash') return;
      this.audio.unlock();
      this.audio.applyVolumes({ master: this.settings.master, engine: this.settings.engine, sfx: this.settings.sfx, music: this.settings.music });
      this.audio.setNight(this.settings.night);
      sp.classList.remove('active');
      this.input.swallow();
      this.state = 'menu';
      this.menu.push(this.screens.main);
      if (!this.settings.tutorialSeen) this.menu.push(this.screens.welcome);
      if (this._needConsent()) this._openLegal(true);
    };
    sp.addEventListener('click', go);
    window.addEventListener('keydown', go, { once: false });
    this._splashGo = go;
  }

  _buildScreens() {
    const S = this.screens;
    // Main menu.
    const main = this._screen('menu-main');
    const list = main.querySelector('.list');
    list.append(button('Start Race', () => this.menu.push(S.start), 'primary'));
    list.append(button('Online Multiplayer', () => this.menu.push(S.online), 'nav'));
    list.append(button('Tutorial', () => this.loadThen('Loading the tutorial…', () => this.startTutorial()), 'nav'));
    const tod = cycler('Time of day', [false, true], () => this.settings.night, (v) => this._setNight(v), (v) => (v ? 'Night' : 'Day'));
    tod.classList.add('tod');
    list.append(tod);
    list.append(button('Settings', () => this.menu.push(S.settings), 'nav'));
    list.append(button('Controls', () => this.menu.push(S.controls), 'nav'));
    list.append(button('Records', () => { this._fillRecords(); this.menu.push(S.records); }, 'nav'));
    list.append(button('Legal & Privacy', () => this._openLegal(false), 'nav'));
    S.main = { el: main, onShow: () => this._updateMainInfo() };

    // Start Race: choose the race type.
    const start = this._screen('menu-start');
    const stList = start.querySelector('.list');
    MODE_IDS.forEach((m) => {
      const b = button(MODES[m].name, () => { this.cfg.mode = m; this._openSetup(); }, 'nav');
      b.addEventListener('mouseenter', () => this._modeInfo(m));
      b._focus = () => this._modeInfo(m);
      stList.append(b);
    });
    stList.append(button('Back', () => this.menu.pop(), 'back'));
    S.start = { el: start, onBack: () => this.menu.pop(), onShow: () => this._modeInfo(MODE_IDS[0]), onFocus: (b) => b?._focus?.() };

    // First launch: offer the tutorial.
    const wel = this._screen('menu-welcome');
    const wl = wel.querySelector('.list');
    wl.append(button('Play the tutorial', () => { this._tutorialSeen(); this.loadThen('Loading the tutorial…', () => this.startTutorial()); }, 'primary'));
    wl.append(button('Skip for now', () => { this._tutorialSeen(); this.menu.pop(); }, 'back'));
    S.welcome = { el: wel, onBack: () => { this._tutorialSeen(); this.menu.pop(); } };

    this._buildLegalScreen();

    // Online (host / join) and lobby.
    this._buildOnlineScreens();

    // Setup.
    const setup = this._screen('menu-setup');
    const sl = setup.querySelector('.list');
    const rows = {
      track: cycler('Track', () => TRACKS.map((t) => t.id), () => this.cfg.track, (v) => { this.cfg.track = v; this._fitKart(); this._previewTrack(v); this._updateSetupInfo(); }, (v) => TRACK_BY_ID[v].fullName),
      kart: cycler('Kart', () => TRACK_BY_ID[this.cfg.track].karts, () => this.cfg.kart, (v) => { this.cfg.kart = v; this._updateSetupInfo(); }, (v) => `${KART_SPECS[v].name} · ${powerText(KART_SPECS[v])}`),
      opponents: cycler('Opponents', [1, 2, 3, 4, 5, 6, 7], () => this.cfg.opponents, (v) => { this.cfg.opponents = v; }),
      tier: cycler('AI difficulty', TIER_IDS, () => this.cfg.tier, (v) => { this.cfg.tier = v; }, (v) => AI_TIERS[v].name),
      laps: cycler('Laps', [3, 4, 5, 6, 8, 10, 12, 15], () => this.cfg.laps, (v) => { this.cfg.laps = v; }),
      drs: cycler('DRS (push-to-pass)', [true, false], () => this.settings.drs, (v) => { this.settings.drs = v; this.saveSettings(); }, (v) => (v ? 'On' : 'Off')),
      damage: cycler('Damage', [false, true], () => this.settings.damage, (v) => { this.settings.damage = v; this.saveSettings(); }, (v) => (v ? 'On' : 'Off')),
      coach: cycler('Driving coach', [false, true], () => this.settings.coach, (v) => { this.settings.coach = v; this.saveSettings(); }, (v) => (v ? 'On (one cue per corner phase)' : 'Off')),
    };
    Object.values(rows).forEach((r) => sl.append(r));
    sl.append(button('Start', () => this.loadThen('Loading track…', () => this.startSession()), 'primary'));
    sl.append(button('Back', () => this.menu.pop(), 'back'));
    this.setupRows = rows;
    S.setup = { el: setup, onBack: () => this.menu.pop(), onShow: () => this._updateSetupInfo() };

    // Pause.
    const pause = this._screen('menu-pause');
    const pl = pause.querySelector('.list');
    pl.append(button('Resume', () => this.resume(), 'primary'));
    pl.append(button('Replay', () => this.startReplay('pause')));
    const pauseRestart = button('Restart', () => this.loadThen('Restarting…', () => { this.menu.clear(); this.startSession(); }));
    pl.append(pauseRestart);
    pl.append(button('Settings', () => this.menu.push(S.settings)));
    pl.append(button('Controls', () => this.menu.push(S.controls)));
    const skipTut = button('Skip tutorial', () => { this._tutorialSeen(); this.toMainMenu(); }, 'back');
    pl.append(skipTut);
    pl.append(button('Main Menu', () => this.toMainMenu(), 'danger'));
    S.pause = { el: pause, onBack: () => this.resume(), onShow: () => { skipTut.style.display = this.session?.mode === 'tutorial' ? '' : 'none'; pauseRestart.style.display = this.online ? 'none' : ''; } };

    // Settings.
    const set = this._screen('menu-settings');
    const stl = set.querySelector('.list');
    const st = this.settings;
    const upd = (k) => (v) => { st[k] = v; this.saveSettings(); };
    const gfxUpd = (k) => (v) => { st[k] = v; this.saveSettings(); this.loadThen('Applying graphics settings…', () => this.gfx.applySettings(st), { tip: false }); };
    stl.append(
      cycler('Graphics preset', ['low', 'medium', 'high', 'ultra'], () => st.quality, gfxUpd('quality'), (v) => v[0].toUpperCase() + v.slice(1)),
      cycler('FPS cap', [0, 60, 120, 144, 165, 240], () => st.fpsCap, upd('fpsCap'), (v) => (v ? `${v}` : 'Unlimited (display rate)')),
      cycler('Dynamic resolution', [true, false], () => st.dynRes, upd('dynRes'), (v) => (v ? 'On (hold frame rate)' : 'Off')),
      slider('Render scale', 0.5, 1, 0.05, () => st.renderScale, gfxUpd('renderScale')),
      cycler('Shadows', [true, false], () => st.shadows, gfxUpd('shadows'), (v) => (v ? 'On' : 'Off')),
      cycler('Motion blur', [true, false], () => st.motionBlur, gfxUpd('motionBlur'), (v) => (v ? 'On' : 'Off')),
      cycler('Optimal line (practice)', ['dynamic', 'full', 'off'], () => st.lineMode, (v) => { st.lineMode = v; this.saveSettings(); }, (v) => ({ dynamic: 'Dynamic (brake assist)', full: 'Full lap', off: 'Off' }[v])),
      cycler('Driving coach', [false, true], () => st.coach, upd('coach'), (v) => (v ? 'On' : 'Off')),
      cycler('Coach beep on brake cues', [true, false], () => st.coachSound, upd('coachSound'), (v) => (v ? 'On' : 'Off')),
      cycler('Learn from my driving', [true, false], () => st.learnFromMe, upd('learnFromMe'), (v) => (v ? 'On (improves the guide, stays on this device)' : 'Off')),
      slider('Master volume', 0, 1, 0.05, () => st.master, upd('master')),
      slider('Engine volume', 0, 1, 0.05, () => st.engine, upd('engine')),
      slider('Effects volume', 0, 1, 0.05, () => st.sfx, upd('sfx')),
      slider('Music volume', 0, 1, 0.05, () => st.music, upd('music')),
      cycler('Music (menus)', [true, false], () => st.menuMusic, (v) => { st.menuMusic = v; this.saveSettings(); this._music(); }, (v) => (v ? 'On' : 'Off')),
      cycler('Music while driving', [false, true], () => st.raceMusic, (v) => { st.raceMusic = v; this.saveSettings(); this._music(); }, (v) => (v ? 'On (quieter)' : 'Off')),
      slider('Rumble strength', 0, 1, 0.1, () => st.rumble, upd('rumble')),
      slider('Steering sensitivity', 0.5, 1.5, 0.05, () => st.sensitivity, upd('sensitivity')),
      slider('Stick deadzone', 0, 0.3, 0.01, () => st.deadzone, upd('deadzone')),
      cycler('Speed units', ['kmh', 'mph'], () => st.units, upd('units'), (v) => (v === 'kmh' ? 'km/h' : 'mph')),
      cycler('FPS counter', [false, true], () => st.showFps, upd('showFps'), (v) => (v ? 'On' : 'Off')),
    );
    const delLearn = button('Delete my lap data', () => {
      if (this._confirmLearn) { clearLearned(); this._confirmLearn = false; delLearn.textContent = 'Lap data deleted'; }
      else { this._confirmLearn = true; delLearn.textContent = `Press again to delete ${learnedCount()} stored lap profile(s)`; }
    }, 'danger');
    stl.append(delLearn, button('Save & Back', () => { this.saveSettings(); this.menu.pop(); }, 'save'));
    S.settings = { el: set, onBack: () => this.menu.pop(), onShow: () => { this._confirmLearn = false; delLearn.textContent = 'Delete my lap data'; } };

    // Controls.
    const ctl = this._screen('menu-controls');
    ctl.querySelector('.list').append(button('Back', () => this.menu.pop(), 'back'));
    S.controls = { el: ctl, onBack: () => this.menu.pop(), onShow: () => this._padStatus() };

    // Records.
    const rec = this._screen('menu-records');
    const rl = rec.querySelector('.list');
    const clr = button('Clear all records', () => {
      if (this._confirmClear) { Store.clearRecords(); this._fillRecords(); this._confirmClear = false; clr.textContent = 'Records cleared'; }
      else { this._confirmClear = true; clr.textContent = 'Press again to delete all records'; }
    });
    clr.classList.add('danger');
    rl.append(clr);
    rl.append(button('Back', () => this.menu.pop(), 'back'));
    S.records = { el: rec, onBack: () => this.menu.pop(), onShow: () => { this._confirmClear = false; clr.textContent = 'Clear all records'; } };

    // Results.
    const res = this._screen('menu-results');
    const rsl = res.querySelector('.list');
    rsl.append(button('Watch replay', () => this.startReplay('results'), 'primary'));
    this.restartBtn = button('Restart', () => {
      if (this.online) { this.online = null; this.net?.endRace(); this.menu.clear(); this.state = 'menu'; this.hud.show(false); this._loadPreview(this.cfg.track); this.menu.push(this.screens.main); this.menu.push(this.screens.online); this.menu.push(this.screens.lobby); return; }
      this.loadThen('Restarting…', () => { this.menu.clear(); this.startSession(); });
    });
    rsl.append(this.restartBtn);
    rsl.append(button('Main Menu', () => this.toMainMenu(), 'danger'));
    S.results = { el: res, onBack: () => this.toMainMenu() };
  }

  // ---------- Online multiplayer ----------
  _buildOnlineScreens() {
    const S = this.screens;
    const on = this._screen('menu-online');
    const nameIn = on.querySelector('#mp-name'), codeIn = on.querySelector('#mp-code');
    nameIn.value = this.settings.playerName || 'Driver-' + String(1000 + Math.floor(Math.random() * 9000));
    codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); });
    nameIn.addEventListener('change', () => { this.settings.playerName = cleanName(nameIn.value); nameIn.value = this.settings.playerName; this.saveSettings(); });
    const ol = on.querySelector('.list');
    ol.append(button('Host a race', () => this._mpHost(), 'primary'));
    ol.append(button('Join race with code', () => this._mpJoin(), 'nav'));
    ol.append(button('Back', () => this.menu.pop(), 'back'));
    S.online = { el: on, onBack: () => this.menu.pop(), onShow: () => this._mpStatus('') };

    const lb = this._screen('menu-lobby');
    const ll = lb.querySelector('.list');
    const lo = (this.lobbyCfg = { track: this.cfg.track, kart: this.cfg.kart, laps: 5 });
    const push = () => this.net?.setLobbySettings({ ...lo });
    this.lobbyRows = {
      track: cycler('Track', () => TRACKS.map((t) => t.id), () => lo.track, (v) => { lo.track = v; lo.kart = kartFor(TRACK_BY_ID[v], lo.kart); this.lobbyRows.kart._render(); push(); }, (v) => TRACK_BY_ID[v].fullName),
      kart: cycler('Kart', () => TRACK_BY_ID[lo.track].karts, () => lo.kart, (v) => { lo.kart = v; push(); }, (v) => `${KART_SPECS[v].name} · ${powerText(KART_SPECS[v])}`),
      laps: cycler('Laps', [3, 4, 5, 6, 8, 10], () => lo.laps, (v) => { lo.laps = v; push(); }),
      start: button('Start race', () => this._mpStartRace(), 'primary'),
    };
    Object.values(this.lobbyRows).forEach((r) => ll.append(r));
    ll.append(button('Leave', () => this._mpLeave(), 'danger'));
    S.lobby = { el: lb, onBack: () => this._mpLeave(), onShow: () => this._mpLobbyUi() };
  }

  _mpStatus(t) { for (const id of ['menu-online', 'menu-lobby']) this._screen(id).querySelector('.mp-status').textContent = t; }

  _mpNet() {
    if (this.net) return this.net;
    const net = (this.net = new Net());
    net.on.status = (t) => this._mpStatus(t);
    net.on.lobby = () => { if (this.menu.current === this.screens.lobby) this._mpLobbyUi(); };
    net.on.start = (info) => this.loadThen('Starting online race…', () => this._startOnline(info));
    net.on.closed = (t) => { if (this.online || this.menu.current === this.screens.lobby) { this.toMainMenu(); this._mpStatus(t); this.hud.message(t, 'warn', 3); } };
    net.on.left = (id) => { const k = this.online?.remotes.get(id); if (k) { k.hidden = true; k.x = 1e5; } };
    return net;
  }

  async _mpHost() {
    const name = this._mpName();
    this._mpStatus('Creating race...');
    try {
      const net = this._mpNet();
      await net.host(name);
      net.setLobbySettings({ ...this.lobbyCfg });
      this._mpStatus('Share the code with your friends.');
      this.menu.push(this.screens.lobby);
    } catch { /* status already shown */ }
  }

  async _mpJoin() {
    const code = this._screen('menu-online').querySelector('#mp-code').value.trim().toUpperCase();
    if (!validCode(code)) { this._mpStatus('Enter the 6-character race code from the host.'); return; }
    this._mpStatus('Connecting...');
    try {
      await this._mpNet().join(code, this._mpName());
      this._mpStatus('Connected. Waiting for the host to start.');
      this.menu.push(this.screens.lobby);
    } catch { /* status already shown */ }
  }

  _mpName() {
    const n = cleanName(this._screen('menu-online').querySelector('#mp-name').value);
    this.settings.playerName = n; this.saveSettings();
    return n;
  }

  _mpLobbyUi() {
    const net = this.net, lb = this._screen('menu-lobby');
    if (!net) return;
    lb.querySelector('#lobby-code').textContent = net.code || '------';
    const ol = lb.querySelector('#lobby-players');
    ol.replaceChildren(...net.players.map((p, i) => el('li', p.id === net.myId ? 'me' : '', p.name + (i === 0 ? ' (host)' : '') + (p.id === net.myId ? ' (you)' : ''))));
    const host = net.isHost;
    for (const [k, r] of Object.entries(this.lobbyRows)) r.style.display = host ? '' : 'none';
    if (!host && net.settings?.track && TRACK_BY_ID[net.settings.track]) {
      this._mpStatus(`Waiting for the host · ${TRACK_BY_ID[net.settings.track].fullName} · ${KART_SPECS[net.settings.kart]?.name ?? ''} · ${net.settings.laps} laps`);
    }
    this.lobbyRows.start.textContent = net.players.length > 1 ? `Start race (${net.players.length} drivers)` : 'Start race (waiting for friends)';
    this.menu._apply?.();
  }

  _mpStartRace() {
    const net = this.net;
    if (!net?.isHost) return;
    const msg = net.startRace();
    this.loadThen('Starting online race…', () => this._startOnline(msg));
  }

  _mpLeave() {
    this.net?.close();
    this.online = null;
    this.menu.pop();
  }

  // Start (or restart) an online race from the host's start message.
  _startOnline(info) {
    if (!Object.hasOwn(TRACK_BY_ID, info.track) || !TRACK_BY_ID[info.track].karts.includes(info.kart)) return;
    const net = this.net;
    this.cfg.track = info.track; this.cfg.kart = info.kart; this.cfg.laps = info.laps;
    this.cfg.mode = 'race';
    const prevOpp = this.cfg.opponents;
    this.cfg.opponents = 0;
    this.online = { grid: info.grid, remotes: new Map() };
    this.startSession();
    this.cfg.opponents = prevOpp;
    const w = this.world, spec = KART_SPECS[info.kart];
    const mySlot = Math.max(0, info.grid.indexOf(net.myId));
    w.placeOnGrid(this.player, mySlot);
    this.player.name = net.name;
    info.grid.forEach((id, slot) => {
      if (id === net.myId) return;
      const p = net.players.find((q) => q.id === id);
      const k = w.addKart(spec, { name: p ? p.name : 'Driver', color: AI_COLORS[slot % AI_COLORS.length] });
      k.remote = true; k.netId = id;
      w.placeOnGrid(k, slot);
      this.gfx.addKart(k, { helmet: AI_COLORS[(slot + 3) % 8] });
      this.online.remotes.set(id, k);
    });
    this.session.goT = 6; // same light sequence on every client
    this.recorder = new ReplayRecorder(w.karts);
    this.hud.message(`Online race · ${info.laps} laps · ${info.grid.length} drivers`, '', 3);
  }

  // Apply interpolated network states to remote karts and send ours.
  _onlineSync(dt) {
    const net = this.net, on = this.online;
    if (!net || !on) return;
    const now = performance.now();
    for (const [id, k] of on.remotes) {
      const s = net.sample(id, now);
      if (!s || k.hidden) continue;
      k.x = s.x; k.z = s.z; k.h = s.h; k.px = s.x; k.pz = s.z; k.ph = s.h;
      k.u = s.u; k.v = s.v; k.r = s.r; k.delta = s.delta; k.steer = s.steer; k.throttle = s.throttle; k.rpm = s.rpm;
      k.wheelRot += (s.u / 0.13) * dt;
      const st = k.state;
      st.lap = s.lap; st.progress = s.progress; st.bestLap = s.bestLap || null;
      if (s.finished && !st.finished) { st.finished = true; st.finishTime = s.finishTime; }
      this.world.track.project(k.x, k.z, st.proj.i, st.proj);
    }
    const st = this.player.state, go = this.session?.goAt ?? 0;
    net.sendState(this.player, { ...st, finishTime: st.finished ? st.finishTime - go : 0 });
  }

  _modeInfo(m) {
    const info = this.screens.start.el.querySelector('.info');
    info.replaceChildren(el('div', 'kicker', 'Mode'), el('h2', '', MODES[m].name), el('p', '', MODES[m].desc));
  }

  // ---------- Disclaimer, terms & privacy ----------
  _needConsent() {
    const st = this.settings;
    if (this._consentThisRun) return false;
    return !(st.consentRemember && st.consentVersion >= LEGAL_VERSION);
  }

  _buildLegalScreen() {
    const sc = this._screen('menu-legal');
    sc.querySelector('.legal-updated').textContent = `Version ${LEGAL_VERSION} · last updated ${LEGAL_UPDATED}`;
    const doc = sc.querySelector('.legal-doc');
    for (const sec of LEGAL_SECTIONS) {
      doc.append(el('h3', null, sec.title));
      for (const para of sec.body) doc.append(el('p', null, para));
    }
    const list = sc.querySelector('.list');
    const check = (label, get, set) => {
      const b = el('button', 'item check');
      b.type = 'button'; b.dataset.nav = '';
      const t = el('span', 'vtext', label); b.append(t);
      const render = () => b.classList.toggle('on', !!get());
      b._action = () => { set(!get()); render(); };
      b._render = render; render();
      return b;
    };
    this._legalRemember = true;
    const remember = check("Don't show this again", () => this._legalRemember, (v) => { this._legalRemember = v; });
    const learn = check('Let the game learn from my driving (stays on this device)', () => this.settings.learnFromMe, (v) => { this.settings.learnFromMe = v; this.saveSettings(); });
    const agree = button('I agree – continue', () => {
      const st = this.settings;
      this._consentThisRun = true;
      st.consentVersion = LEGAL_VERSION; st.consentRemember = this._legalRemember;
      this.saveSettings();
      this.menu.pop();
    }, 'primary');
    const decline = button('Decline', () => { decline.textContent = 'You need to agree to play. You can close this tab to leave.'; }, 'danger');
    const back = button('Back', () => this.menu.pop(), 'back');
    list.append(remember, learn, agree, decline, back);
    this._legalEls = { remember, learn, agree, decline, back, doc };
    this.screens.legal = {
      el: sc,
      onBack: () => { if (!this._legalConsentMode) this.menu.pop(); },
      onShow: () => {
        const cm = this._legalConsentMode, E = this._legalEls;
        for (const k of ['remember', 'agree', 'decline']) E[k].style.display = cm ? '' : 'none';
        E.back.style.display = cm ? 'none' : '';
        E.decline.textContent = 'Decline';
        E.remember._render(); E.learn._render();
      },
    };
  }

  _openLegal(consent) {
    this._legalConsentMode = consent;
    this._legalEls.doc.scrollTop = 0;
    this.menu.push(this.screens.legal);
  }

  // Right stick / page keys scroll the legal text.
  _scrollLegal(dt) {
    if (this.menu.current !== this.screens.legal) return;
    const pad = this.input.pad?.();
    const y = pad ? pad.axes[3] || 0 : 0;
    if (Math.abs(y) > 0.2) this._legalEls.doc.scrollTop += y * 900 * dt;
  }

  // ---------- Learned guide & coach ----------
  _buildGuide(w, spec) {
    const base = { line: w.line, profile: w.idealProfile(spec), learned: null };
    try {
      const nb = Math.ceil(w.track.length / BIN);
      const laps = loadLaps(w.track.def.id, spec.id, nb);
      const g = buildLearnedGuide(w.track, base.line, spec, laps);
      if (g) return { line: g.line, profile: g.profile, learned: g };
    } catch { /* fall back to the computed line */ }
    return base;
  }

  _sampleLearn() {
    const s = this.session, p = this.player, st = p?.state;
    if (!s || !s.sampler || !st.started) return;
    if (s.sampLap !== st.lap) { s.sampDone = s.sampLap != null ? s.sampler : null; s.sampler = new LapSampler(this.world.track.length); s.sampLap = st.lap; }
    s.sampler.sample(st.proj.s, st.proj.d, Math.max(0, p.u), this.world.time - st.lapStart);
  }

  _learnFromLap(e) {
    const s = this.session, done = s.sampDone; s.sampDone = null;
    if (!done || !e.valid || !this.settings.learnFromMe) return;
    const lap = done.finish(e.lapTime);
    if (!lap) return;
    const w = this.world, nb = done.nb;
    if (!saveLap(w.track.def.id, s.spec.id, lap, nb)) return;
    // Rebuild a little each frame so the lap doesn't hitch (see _stepLearn).
    this._learning = { session: s, it: learnSteps(w.track, w.line, s.spec, loadLaps(w.track.def.id, s.spec.id, nb)) };
  }

  _stepLearn() {
    const L = this._learning;
    if (!L) return;
    const s = this.session, w = this.world;
    if (L.session !== s) { this._learning = null; return; }
    const t0 = performance.now();
    let r;
    do { r = L.it.next(); } while (!r.done && performance.now() - t0 < 2);
    if (!r.done) return;
    this._learning = null;
    const g = r.value, old = this.guide?.learned?.profile.lapTime ?? w.idealProfile(s.spec).lapTime;
    if (!g || g.profile.lapTime > old - 0.002) return;
    this.guide = { line: g.line, profile: g.profile, learned: g };
    this.gfx.buildOverlays(w, s.spec, this.guide);
    this._applyLine();
    this._learnMsg = { text: `Guide updated from your lap: ${g.gain.toFixed(2)} s faster than the computed line`, t: 0.5 };
  }

  _updateCoach(dt) {
    this._stepLearn();
    // The lap message shows first; the guide update follows it.
    if (this._learnMsg && this.state === 'playing' && (this._learnMsg.t -= dt) <= 0) { this.hud.message(this._learnMsg.text, 'good', 3); this._learnMsg = null; }
    const s = this.session, box = this._coachEl ||= this.ui.querySelector('#hud-coach');
    const on = this.state === 'playing' && s && s.mode !== 'tour' && (this.settings.coach || s.mode === 'tutorial') && this.player && this.world.phase === 'running' && !this.player.state.finished;
    if (!on) { this.coach?.reset(); if (this._coachShown) { box.className = 'coach'; this._coachShown = false; } return; }
    const g = this.guide;
    const cue = this.coach.update(dt, this.world.track, g.line, g.profile, this.player);
    if (cue) {
      if (this.hud.cache.get('coach') !== cue.text) { box.textContent = cue.text; this.hud.cache.set('coach', cue.text); }
      const cls = 'coach show ' + cue.kind;
      if (box.className !== cls) box.className = cls;
      this._coachShown = true;
      if (this.coach.changed && cue.kind === 'brake' && this.settings.coachSound) this.audio.beep(true);
    } else if (this._coachShown) { box.className = 'coach'; this._coachShown = false; }
  }

  _tutorialSeen() {
    if (!this.settings.tutorialSeen) { this.settings.tutorialSeen = true; this.saveSettings(); }
  }

  // ---------- Tutorial ----------
  // A guided practice session: each step shows an instruction and advances when the
  // player has done it (or presses A / Enter on information steps). Skippable any time
  // from the pause menu.
  startTutorial() {
    this.cfg.mode = 'tutorial';
    this.cfg.kart = 'stage2';
    this.cfg.track = 'medini';
    this.startSession();
    const t = (this.tut = { step: 0, t: 0, dist: 0, peak: 0, cam0: this.camMode, revDone: false });
    void t;
    this._tutShow();
  }

  _tutSteps() {
    const pad = this.input.lastDevice === 'gamepad';
    const k = (padTxt, kbTxt) => (pad ? padTxt : kbTxt);
    return [
      { text: `Welcome! This tutorial teaches the controls in about two minutes. ${k('Press A', 'Press Enter')} to continue. Skip it any time from the pause menu (${k('Start', 'P / Esc')}).`, done: (t, i) => i.pressed('confirm') },
      { text: `Accelerate: hold ${k('RT', 'W or ↑')}. Get up to 35 km/h.`, done: (t) => t.speed > 35 },
      { text: `Brake: squeeze ${k('LT', 'S or ↓')}. The brake is progressive: press harder to stop sooner. Slow below 15 km/h.`, done: (t) => t.peak > 30 && t.speed < 15 },
      { text: `Steer with ${k('the left stick', 'A / D or ← / →')} and drive 150 m along the track.`, done: (t) => t.dist > 150 },
      { text: 'Follow the optimal line on the road. Green: accelerate. Yellow: lift off. Red: brake now. BRAKE boards and the white bars mark the braking points; orange cones mark where to turn in.', done: (t, i) => i.pressed('confirm') || t.t > 14, info: true },
      { text: `Change the camera with ${k('Y', 'C')}: chase, first person, bumper and TV.`, done: (t) => this.camMode !== t.cam0 },
      { text: `Stuck? Stop, then keep holding ${k('LT', 'S / ↓')} to reverse. ${k('X', 'R')} puts you back on track. Try reversing now.`, done: (t) => t.revDone },
      { text: `${k('LB', 'L')} switches the optimal line mode, ${k('RB', 'G')} the ghost of your best lap. Now finish this lap and watch the live delta at the top.`, done: () => (this.player?.state.lap ?? 0) >= 1 },
      { text: 'Tutorial complete! Use Practice to learn each corner, Time Trial to chase the reference time, and Race to take on the AI.', done: (t, i) => i.pressed('confirm') || t.t > 8, info: true, last: true },
    ];
  }

  _tutShow() {
    const box = this.ui.querySelector('#tut');
    const steps = this._tutSteps(), st = steps[this.tut.step];
    box.classList.add('show');
    box.querySelector('.tut-step').textContent = `Tutorial · step ${this.tut.step + 1} of ${steps.length}`;
    box.querySelector('.tut-text').textContent = st.text;
  }

  _tutorialLogic(dt) {
    const t = this.tut, p = this.player;
    if (!t || !p) return;
    t.t += dt;
    t.speed = Math.abs(p.u) * 3.6;
    t.peak = Math.max(t.peak, t.speed);
    if (p.u > 0) t.dist += p.u * dt;
    if (this.session.reversing && p.u < -0.5) t.revDone = true;
    const steps = this._tutSteps();
    if (steps[t.step].done(t, this.input)) {
      if (steps[t.step].last) { this._tutorialSeen(); this.ui.querySelector('#tut').classList.remove('show'); this.tut = null; this.toMainMenu(); return; }
      t.step++; t.t = 0; t.peak = t.step === 2 ? t.peak : 0; t.dist = 0; t.cam0 = this.camMode;
      this.audio.click();
      this._tutShow();
    }
  }

  _updateMainInfo() {
    const t = TRACK_BY_ID[this.cfg.track];
    const info = this.screens.main.el.querySelector('.info');
    info.replaceChildren(
      el('div', 'kicker', 'Circuit'),
      el('h2', '', t.fullName),
      el('p', '', `${t.location} · ${t.lengthM} m · ${this.world?.track.def === t ? this.world.track.corners.length : t.corners?.length ?? '—'} corners · ${t.direction}`),
    );
  }

  // Keep the chosen kart if this track offers it, else take the track's first.
  _fitKart() {
    this.cfg.kart = kartFor(TRACK_BY_ID[this.cfg.track], this.cfg.kart);
    this.setupRows?.kart._render();
  }

  _updateSetupInfo() {
    this._fitKart();
    const s = this.screens.setup.el;
    const m = this.cfg.mode;
    s.querySelector('h1').textContent = MODES[m].name;
    s.querySelector('.desc').textContent = MODES[m].desc;
    const race = m === 'race';
    this.setupRows.opponents.style.display = race ? '' : 'none';
    this.setupRows.tier.style.display = race ? '' : 'none';
    this.setupRows.laps.style.display = race ? '' : 'none';
    this.setupRows.drs.style.display = race ? '' : 'none';
    this.setupRows.kart.style.display = m === 'tour' ? 'none' : '';
    this.setupRows.damage.style.display = m === 'tour' ? 'none' : '';
    this.setupRows.coach.style.display = m === 'tour' ? 'none' : '';
    const spec = KART_SPECS[this.cfg.kart], t = TRACK_BY_ID[this.cfg.track];
    const rec = Store.loadRecord(t.id, spec.id);
    const info = s.querySelector('.info');
    info.replaceChildren(
      el('div', 'kicker', 'Kart'),
      el('h2', '', spec.name),
      el('p', '', spec.blurb),
      ...(t.soon?.includes(spec.id) ? [el('p', 'stat', 'Listed as coming soon at this circuit')] : []),
      el('p', 'stat', `${t.targetsAreAI ? 'Pro AI reference' : 'Reference lap'}: ${fmtTime(t.targets[spec.id])}`),
      el('p', 'stat', `Your best: ${rec ? fmtTime(rec.time) : '—'}`),
    );
  }

  _fillRecords() {
    const box = this.screens.records?.el.querySelector('.info') || this._screen('menu-records').querySelector('.info');
    const tbl = el('table', 'records');
    const hd = el('tr');
    ['Track', 'Kart', 'Best', 'Reference', 'Gap'].forEach((h) => hd.append(el('th', '', h)));
    tbl.append(hd);
    for (const t of TRACKS) for (const k of t.karts) {
      const r = Store.loadRecord(t.id, k);
      const tr = el('tr');
      const ref = t.targets[k];
      [t.name, KART_SPECS[k].name, r ? fmtTime(r.time) : '—', fmtTime(ref), r ? fmtDelta(r.time - ref) : ''].forEach((c) => tr.append(el('td', '', c)));
      tbl.append(tr);
    }
    box.replaceChildren(el('div', 'kicker', 'Personal bests'), tbl);
  }

  _padStatus() {
    const box = this._screen('menu-controls').querySelector('.pad-status');
    const p = this.input.padInfo;
    box.textContent = p ? `Controller connected: ${p.id} (${p.mapping} mapping${p.rumble ? ', rumble supported' : ''})` : 'No controller detected. Connect the 8BitDo Ultimate 2 in XInput mode, then press any button.';
  }

  _openSetup() {
    this.menu.push(this.screens.setup);
  }

  _setNight(v) {
    this.settings.night = v;
    this.saveSettings();
    this.gfx.setNight(v);
    this.audio.setNight(v && !TRACK_BY_ID[this.cfg.track].indoor);
  }

  // ---------- Preview (attract mode behind menus) ----------
  _loadPreview(trackId) {
    const def = TRACK_BY_ID[trackId];
    if (this.preview && this.preview.track.def.id === trackId && this.state !== 'playing') return;
    const w = new World(def, { drs: true });
    this.gfx.removeKarts();
    this.gfx.setTrack(w);
    this.gfx.setNight(this.settings.night);
    if (this.overlayFor !== w) this.gfx.buildOverlays(w, KART_SPECS[def.karts[0]]);
    this.gfx.setAids({ line: false, markers: false });
    for (let i = 0; i < 4; i++) {
      const k = w.addKart(KART_SPECS[def.karts[i % Math.min(3, def.karts.length)]], { ai: AI_TIERS[TIER_IDS[i % 4]], color: AI_COLORS[i] });
      w.placeAt(k, i * 30, (i % 2 ? 1 : -1) * 1.2);
      this.gfx.addKart(k, { helmet: AI_COLORS[(i + 3) % 8] });
    }
    this.preview = w;
    this.world = w;
    let cx = 0, cz = 0;
    for (let i = 0; i < w.track.n; i++) { cx += w.track.x[i]; cz += w.track.z[i]; }
    this.orbit = { center: { x: cx / w.track.n, z: cz / w.track.n }, radius: w.track.length * 0.16, height: w.track.length * 0.07 };
    this.hud.setMap(this.gfx.minimapPath());
  }

  _asset(p) { return new URL('./' + p, document.baseURI).href; }

  async _loadWorldAssets() {
    try {
      const tex = loadBlenderTextures(this._asset('textures/'));
      const trees = new GLTFLoader().loadAsync(this._asset('models/trees.glb')).then((gl) => {
        const out = {};
        gl.scene.traverse((o) => {
          if (!o.isMesh) return;
          const [id, part] = o.name.split('__');
          if (!part) return;
          o.updateWorldMatrix(true, false);
          const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
          const mat = o.material;
          if (part === 'leaf') mat.side = THREE.DoubleSide;
          (out[id] ||= {})[part] = { geometry: geo, material: mat };
        });
        return out.palmA && out.palmB && out.bush ? out : null;
      }).catch(() => null);
      const detail = {};
      const maps = Promise.all(TRACKS.map((t) => Promise.all([
        fetch(this._asset(`tracks/${t.id}-detail.json`)).then((r) => (r.ok ? r.json() : null)),
        new THREE.TextureLoader().loadAsync(this._asset(`tracks/${t.id}-detail.webp`)),
      ]).then(([rect, texture]) => { if (rect) { texture.colorSpace = THREE.NoColorSpace; detail[t.id] = { rect, texture }; } }).catch(() => {})));
      const [nTex, tr] = await Promise.all([tex, trees, maps]);
      return nTex || tr || Object.keys(detail).length ? { trees: tr, detail } : null;
    } catch { return null; }
  }

  // ---------- Loading screen ----------
  // Shows the loading screen, lets it paint, runs the (synchronous, possibly heavy) work,
  // compiles any new shaders in the background, renders one frame behind the screen and
  // only then fades it out, so the game never sits frozen on a half-drawn frame.
  loadThen(text, work, { tip = true } = {}) {
    if (this.loading) return;
    const L = (this._loader ||= {
      el: this.ui.querySelector('#loader'), text: this.ui.querySelector('.loader-text'), tip: this.ui.querySelector('.loader-tip'),
    });
    L.text.textContent = text;
    L.tip.textContent = tip ? LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)] : '';
    L.el.classList.add('show');
    this.loading = true;
    const t0 = performance.now();
    const done = () => {
      this.loading = false;
      this.input.swallow();
      // Let one real frame render under the screen (post-processing warms up), keep the
      // screen up long enough not to flash, then fade it.
      const wait = Math.max(0, 350 - (performance.now() - t0));
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => L.el.classList.remove('show'), wait)));
    };
    // Two frames so the screen is on the display before the main thread gets busy.
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(async () => {
      try { work(); await this.gfx.precompile(); } catch (e) { console.error(e); }
      done();
    }, 0)));
  }

  // Track changes in menus: building a track the first time takes about a second.
  _previewTrack(id) {
    if (isTrackCached(id)) this._loadPreview(id);
    else this.loadThen(`Building ${TRACK_BY_ID[id].fullName}…`, () => this._loadPreview(id));
  }

  // ---------- Sessions ----------
  startSession() {
    const c = this.cfg, def = TRACK_BY_ID[c.track];
    c.kart = kartFor(def, c.kart);
    const spec = KART_SPECS[c.mode === 'tour' ? def.karts[0] : c.kart];
    const race = c.mode === 'race';
    const w = new World(def, { spec, drs: race && this.settings.drs, damage: this.settings.damage && c.mode !== 'tour', laps: race ? c.laps : 0 });
    this.world = w; this.preview = null;
    this.gfx.removeKarts();
    this.gfx.setTrack(w);
    this.gfx.setNight(this.settings.night);
    this.guide = this._buildGuide(w, spec);
    this.gfx.buildOverlays(w, spec, this.guide.learned ? this.guide : null);
    this.coach = new Coach();
    this.lineMode = c.mode === 'race' ? 'off' : c.mode === 'tour' ? 'full' : c.mode === 'tutorial' ? 'dynamic' : this.settings.lineMode;
    if (c.mode !== 'tutorial') { this.tut = null; this.ui.querySelector('#tut').classList.remove('show'); }
    this._applyLine();
    this.hud.setMap(this.gfx.minimapPath());
    this.session = {
      mode: c.mode, spec, def, startT: 0, ended: false, endT: null, resultsShown: false,
      record: Store.loadRecord(def.id, spec.id), frames: [], recAcc: 0, sessionBest: null, bestFrames: null,
      lightsT: race ? 0 : null, goT: race ? 5 + 0.5 + Math.random() : null, lastLight: 0,
      timeLimit: c.mode === 'session' ? 600 : null, tourCorner: null, lookBack: false,
      sampler: c.mode !== 'tour' && this.settings.learnFromMe ? new LapSampler(w.track.length) : null, sampLap: null, sampDone: null,
    };
    const player = w.addKart(spec, { isPlayer: true, name: 'You', color: spec.color, ai: c.mode === 'tour' ? AI_TIERS.tour : null });
    this.player = player;
    if (race) {
      const nAI = c.opponents;
      for (let i = 0; i < nAI; i++) {
        const k = w.addKart(spec, { ai: AI_TIERS[c.tier], name: AI_NAMES[i], color: AI_COLORS[i % AI_COLORS.length], seed: 1000 + i * 37 + Math.floor(Math.random() * 1e6) });
        w.placeOnGrid(k, i);
        this.gfx.addKart(k, { helmet: AI_COLORS[(i + 4) % 8] });
      }
      w.placeOnGrid(player, nAI);
      w.phase = 'grid';
    } else {
      w.placeAt(player, w.track.length - 25, 0);
    }
    this.gfx.addKart(player, { helmet: 0xf5f5f5, suit: 0x1b1f27 });
    // Ghost of the stored best lap.
    this.ghost = null;
    if (c.mode === 'practice' || c.mode === 'timetrial' || c.mode === 'session') {
      const g = { spec, x: 0, z: 0, h: 0, px: 0, pz: 0, ph: 0, u: 0, v: 0, r: 0, delta: 0, steer: 0, wheelRot: 0, ax: 0, ay: 0, damage: null, isGhost: true, hidden: true, color: 0xffffff, rpm: 0, throttle: 0, slide: 0, surface: 'asphalt', kerb: 0, worldVelocity: () => ({ x: 0, z: 0 }) };
      this.ghost = g;
      this.gfx.addKart(g, { ghost: true });
    }
    this.camMode = this.settings.camera;
    this.recorder = new ReplayRecorder(w.karts);
    this.tvCams = buildTvCams(w.track);
    this.tvSel = null;
    this.replay = null;
    this.acc = 0;
    this.state = 'playing';
    this.menu.clear();
    this.hud.show(true);
    this.audio.setNight(this.settings.night && !def.indoor);
    this.audio.setIndoor(!!def.indoor);
    this.hud.lights(0, false);
    if (c.mode === 'tour') this.hud.message('Track Tour: watch the line and read each corner. B / Esc for menu.', '', 4);
    else if (race) this.hud.message(`${c.laps} laps · ${AI_TIERS[c.tier].name} AI`, '', 3);
    else if (c.mode !== 'tutorial') this.hud.message('Cross the line to start timing', '', 3);
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.menu.push(this.screens.pause);
  }

  resume() {
    this.menu.clear();
    this.input.swallow(); // the key that closed the menu must not re-pause
    this._resumedThisFrame = true;
    this.state = 'playing';
    this.last = performance.now();
  }

  toMainMenu() {
    if (this.online || this.net) { this.net?.close(); this.online = null; }
    this.menu.clear();
    this.tut = null;
    this.ui.querySelector('#tut').classList.remove('show');
    this.input.swallow();
    if (this.replay) { this.replay.restore(); this.replay = null; this._screen('replay-bar').classList.remove('active'); }
    this.hud.show(false);
    this.state = 'menu';
    this.session = null; this.player = null; this.ghost = null;
    this._loadPreview(this.cfg.track);
    this.menu.push(this.screens.main);
  }

  _showResults() {
    const s = this.session, w = this.world;
    this.restartBtn.textContent = this.online ? 'Back to lobby' : 'Restart';
    s.resultsShown = true;
    const box = this.screens.results.el.querySelector('.info');
    const title = this.screens.results.el.querySelector('h1');
    const tbl = el('table', 'records');
    if (s.mode === 'race') {
      title.textContent = 'Race result';
      const hd = el('tr'); ['Pos', 'Driver', 'Total', 'Best lap'].forEach((h) => hd.append(el('th', '', h))); tbl.append(hd);
      w.standings().forEach((k, i) => {
        const tr = el('tr', k === this.player ? 'me' : '');
        const total = k.state.finished ? fmtTime(k.remote ? k.state.finishTime : k.state.finishTime - (s.goAt ?? 0)) : `${gapText(w.standings()[0], k, w.track.length / s.def.targets[s.spec.id], w.track.length)} (running)`;
        [String(i + 1), k.name, total, fmtTime(k.state.bestLap)].forEach((c) => tr.append(el('td', '', c)));
        tbl.append(tr);
      });
    } else {
      title.textContent = s.mode === 'tour' ? 'Tour complete' : 'Session summary';
      const hd = el('tr'); ['Lap', 'Time', 'S1', 'S2', 'S3'].forEach((h) => hd.append(el('th', '', h))); tbl.append(hd);
      this.player.state.lapTimes.forEach((l, i) => {
        const tr = el('tr', l.time === this.player.state.bestLap ? 'me' : '');
        [String(i + 1), fmtTime(l.time) + (l.valid ? '' : ' (invalid)'), ...l.sectors.map((x) => (x ? x.toFixed(2) : '—'))].forEach((c) => tr.append(el('td', '', c)));
        tbl.append(tr);
      });
    }
    const target = s.def.targets[s.spec.id];
    const best = this.player.state.bestLap;
    box.replaceChildren(tbl, el('p', 'stat', `Best: ${fmtTime(best)} · Reference: ${fmtTime(target)}${best ? ' · Gap ' + fmtDelta(best - target) : ''}`));
    this.state = 'results';
    this.menu.push(this.screens.results);
  }

  // ---------- Loop ----------
  _frame(ts) {
    requestAnimationFrame((t) => this._frame(t));
    if (this.loading) { this.last = ts; return; } // the loading screen is up: no sim, no render
    const cap = this.settings.fpsCap;
    if (cap && ts - this.lastRender < 1000 / cap - 1) return;
    let dt = (ts - this.last) / 1000;
    this.last = ts;
    this.lastRender = ts;
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    this.fps.frames++; this.fps.t += dt;
    if (this.fps.t >= 0.5) { this.fps.value = Math.round(this.fps.frames / this.fps.t); this.fps.frames = 0; this.fps.t = 0; }
    this._dynamicResolution(dt);
    try { this.update(dt); } catch (err) { console.error(err); }
  }

  // Hold the display's refresh rate (e.g. 120 Hz) by trimming render resolution when
  // frames run long, and restoring it when there is headroom.
  _dynamicResolution(dt) {
    const d = (this._dyn ||= { samples: [], refresh: 0, ema: 0, t: 0, scale: 1 });
    if (d.samples.length < 90) { d.samples.push(dt); if (d.samples.length === 90) { const s = [...d.samples].sort((a, b) => a - b); d.refresh = s[20]; } return; }
    const target = this.settings.fpsCap ? Math.max(d.refresh, 1 / this.settings.fpsCap) : d.refresh;
    d.ema = d.ema ? d.ema * 0.95 + dt * 0.05 : dt;
    d.t += dt;
    if (!this.settings.dynRes || document.hidden) { if (d.scale !== 1) { d.scale = 1; this.gfx.dynScale = 1; this.gfx.resize(); } return; }
    if (d.t < 1) return;
    let next = d.scale;
    if (d.ema > target * 1.12) next = Math.max(0.6, d.scale - 0.07);
    else if (d.ema < target * 1.03 && d.t > 3) next = Math.min(1, d.scale + 0.04);
    if (next !== d.scale) { d.scale = next; d.t = 0; this.gfx.dynScale = next; this.gfx.resize(); }
  }

  // Music follows the game state: full volume in menus, optional and ducked while driving.
  _music() {
    const driving = this.state === 'playing' || this.state === 'paused';
    const want = driving ? this.settings.raceMusic : this.settings.menuMusic && this.state !== 'splash';
    const level = driving ? (this.state === 'paused' ? 0.8 : 0.35) : 1;
    const key = want + ':' + level;
    if (!this.audio.ready || key === this._musicKey) return;
    this._musicKey = key;
    this.audio.music(want, level);
  }

  update(dt) {
    const inp = this.input;
    inp.update(dt);
    this._music();
    if (this.state === 'splash') {
      if (inp.pad() && inp.pad().buttons.some((b) => b.pressed)) {
        const sp = this._screen('splash');
        sp.querySelector('.hint').textContent = 'Controller detected. Click once or press Enter to enable sound and start.';
      }
    }
    // P / Start / Esc on the pause screen resumes (pause is a toggle).
    if (this.state === 'paused' && this.menu.current === this.screens.pause && inp.pressed('pause')) this.resume();
    else if (this.state === 'menu' || this.state === 'paused' || this.state === 'results') this.menu.update(dt);

    const w = this.world;
    let alpha = 1;
    if (this.online && (this.state === 'playing' || this.state === 'paused' || this.state === 'results')) this._onlineSync(dt);
    if (this.state === 'paused' && this.online) {
      // Online races can't be frozen: keep simulating with the kart braking.
      this.player.setInputs(0, 1, 0);
      alpha = this._simulate(dt);
    } else if (this.state === 'playing') {
      this._playerControls(dt);
      alpha = this._simulate(dt);
      this._sessionLogic(dt);
      if (this.session?.mode === 'tutorial') this._tutorialLogic(dt);
    } else if (this.state === 'menu' || this.state === 'splash') {
      this.acc += dt;
      while (this.acc >= PHYS_DT) { w.step(); this.acc -= PHYS_DT; }
      alpha = this.acc / PHYS_DT;
      w.events.length = 0;
    } else if (this.state === 'results') {
      alpha = this._simulate(dt);
    } else if (this.state === 'replay') {
      this._replayControls(dt);
      this.replay.update(dt);
      alpha = 1;
    }

    const menuView = this.state === 'menu' || this.state === 'splash';
    const replaying = this.state === 'replay';
    const focus = menuView ? null : replaying ? this.replayFocus : this.player;
    const mode = replaying ? this.replayCam : this.camMode;
    this.gfx.render(replaying && !this.replay.playing ? 0 : dt, alpha, {
      focus,
      mode,
      lookBack: !replaying && this.session?.lookBack,
      menuOrbit: menuView ? this.orbit : null,
      tvCam: !menuView && mode === 'tv' && focus ? this._tvView(focus) : null,
    });
    this.audio.update(menuView ? null : focus, w.karts.filter((k) => k !== focus), this.gfx.camera, this.state === 'paused' || menuView || (replaying && !this.replay.playing));
    if (this.state === 'playing' || this.state === 'results') this._updateHud(dt);
    if (replaying) this._updateReplayHud();
    if (this.state === 'playing' && this.lineMode === 'dynamic' && this.player) {
      this.gfx.updateDynamicLine({ track: this.world.track, line: this.guide.line }, this.player, this.guide.profile);
    }
    this._updateCoach(dt);
    if (this.state === 'menu') this._scrollLegal(dt);
  }

  _applyLine() {
    this.gfx.setAids({ line: this.lineMode === 'full', dynamic: this.lineMode === 'dynamic', markers: this.lineMode !== 'off' });
  }

  // ---------- TV cameras & replays ----------
  _tvView(k) {
    const sel = selectTvCam(this.tvCams, k, this.tvSel);
    this.tvSel = sel.cam;
    const tv = (this._tv ||= { pos: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 }, fov: 30 });
    tv.pos.x = sel.cam.x; tv.pos.y = sel.cam.y; tv.pos.z = sel.cam.z;
    const v = k.worldVelocity({});
    tv.target.x = k.x + v.x * 0.15; tv.target.y = 0.4; tv.target.z = k.z + v.z * 0.15;
    tv.fov = sel.fov;
    return tv;
  }

  startReplay(from) {
    if (!this.recorder || this.recorder.frames.length < 30) {
      const btn = [...this.screens.pause.el.querySelectorAll('button')].find((b) => b.textContent.startsWith('Replay'));
      if (btn) { btn.textContent = 'Replay (nothing recorded yet)'; setTimeout(() => { btn.textContent = 'Replay'; }, 1500); }
      return;
    }
    this.menu.clear();
    this.replayFrom = from;
    this.replay = new ReplayPlayer(this.recorder, this.world.karts);
    // From the pause menu show the last minute; after a session show everything.
    if (from === 'pause') this.replay.seek(this.replay.end - 60);
    this.replayFocus = this.player;
    this.replayCam = 'tv';
    this.tvSel = null;
    this.gfx.camState.init = false;
    if (this.ghost) this.ghost.hidden = true;
    this.state = 'replay';
    this.hud.show(false);
    this.input.swallow();
    this._screen('replay-bar').classList.add('active');
  }

  stopReplay() {
    if (!this.replay) return;
    this.replay.restore();
    this._screen('replay-bar').classList.remove('active');
    this.replay = null;
    this.gfx.camState.init = false;
    this.input.swallow();
    if (this.replayFrom === 'results') { this.state = 'results'; this.hud.show(true); this.menu.push(this.screens.results); }
    else { this.state = 'paused'; this.hud.show(true); this.menu.push(this.screens.pause); }
  }

  _replayControls(dt) {
    const inp = this.input, r = this.replay;
    if (inp.pressed('back')) { this.stopReplay(); return; }
    if (inp.pressed('confirm') || inp.pressed('drs')) { if (r.t >= r.end) r.seek(r.start); r.playing = !r.playing; }
    const scrub = (inp.held('right') || inp.held('stickRight') ? 1 : 0) - (inp.held('left') || inp.held('stickLeft') ? 1 : 0) + inp.throttle - inp.brake;
    if (Math.abs(scrub) > 0.05) r.seek(r.t + scrub * dt * 6);
    if (inp.pressed('toggleLine') || inp.pressed('toggleGhost')) {
      const i = REPLAY_SPEEDS.indexOf(r.speed) + (inp.pressed('toggleGhost') ? 1 : -1);
      r.speed = REPLAY_SPEEDS[Math.max(0, Math.min(REPLAY_SPEEDS.length - 1, i))];
    }
    if (inp.pressed('camera')) { this.replayCam = REPLAY_CAMS[(REPLAY_CAMS.indexOf(this.replayCam) + 1) % REPLAY_CAMS.length]; this.gfx.camState.init = false; }
    const ks = this.world.karts;
    if (inp.pressed('up') || inp.pressed('down')) {
      const i = ks.indexOf(this.replayFocus) + (inp.pressed('down') ? 1 : -1);
      this.replayFocus = ks[(i + ks.length) % ks.length];
      this.tvSel = null; this.gfx.camState.init = false;
    }
  }

  _updateReplayHud() {
    const r = this.replay, bar = this._screen('replay-bar');
    const t = r.t - r.start, total = r.end - r.start;
    const q = (sel) => bar.querySelector(sel);
    q('.r-time').textContent = `${fmtTime(t)} / ${fmtTime(total)}`;
    q('.r-fill').style.width = `${(t / Math.max(0.001, total)) * 100}%`;
    q('.r-state').textContent = r.playing ? `▶ ${r.speed}×` : '❚❚ paused';
    q('.r-cam').textContent = `Camera: ${this.replayCam.toUpperCase()}`;
    q('.r-kart').textContent = this.replayFocus === this.player ? 'Following: You' : `Following: ${this.replayFocus.name}`;
  }

  _playerControls(dt) {
    const inp = this.input, p = this.player, s = this.session;
    const justResumed = this._resumedThisFrame; this._resumedThisFrame = false;
    if (inp.pressed('pause') && !justResumed) { this.pause(); return; }
    if (s.mode === 'tour' && inp.pressed('back') && !inp.held('pause')) { this.toMainMenu(); return; }
    if (inp.pressed('camera')) {
      this.camMode = CAMS[(CAMS.indexOf(this.camMode) + 1) % CAMS.length];
      this.settings.camera = this.camMode; Store.saveSettings(this.settings);
      this.hud.message({ chase: 'Chase camera', helmet: 'First person', bumper: 'Bumper camera', tv: 'TV camera' }[this.camMode], '', 1.2);
      this.gfx.camState.init = false;
    }
    if (inp.pressed('toggleLine')) {
      const order = ['dynamic', 'full', 'off'];
      this.lineMode = order[(order.indexOf(this.lineMode) + 1) % order.length];
      if (this.session.mode !== 'race' && this.session.mode !== 'tour') { this.settings.lineMode = this.lineMode; Store.saveSettings(this.settings); }
      this._applyLine();
      this.hud.message({ dynamic: 'Optimal line: dynamic (green go · yellow lift · red brake)', full: 'Optimal line: full lap, coloured by speed zone', off: 'Optimal line and markers off' }[this.lineMode], '', 2.4);
    }
    if (inp.pressed('toggleGhost') && this.ghost) {
      this.aids.ghost = !this.aids.ghost;
      this.hud.message(this.aids.ghost ? 'Ghost on' : 'Ghost off');
    }
    s.lookBack = inp.held('lookBack') && s.mode !== 'tour';
    if (inp.pressed('reset') && s.mode !== 'tour' && this.world.phase !== 'grid') {
      this.world.resetKartToTrack(p);
      this.hud.message('Reset to track · lap invalidated', 'warn');
    }
    const aiControlled = s.mode === 'tour' || p.state.finished;
    if (!aiControlled) {
      // Reverse: hold the brake once stopped (about 0.35 s) to back up; throttle cancels.
      // Engages after the brake is held ~0.3 s at a standstill (also when pinned against a
      // wall); stays engaged while the brake is held, so you can back out of trouble.
      if (inp.throttle > 0.08) s.revT = 0;
      else if (inp.brake > 0.25 && (Math.abs(p.u) < 0.6 || s.revT > 0.3)) s.revT = (s.revT || 0) + dt;
      else if (inp.brake < 0.1) s.revT = 0;
      const rev = s.revT > 0.3 ? Math.max(0.5, inp.brake) : 0;
      p.setInputs(inp.throttle, rev > 0 ? 0 : inp.brake, inp.steer, rev);
      s.reversing = rev > 0 || p.u < -0.3;
      const w = this.world;
      const ahead = w.kartAhead(p, 25);
      const avail = w.drsEnabled && w.track.inDRS(p.state.proj.s) && ahead && ahead.gap / Math.max(1, p.u) < 1.0;
      p.drsActive = !!avail && inp.held('drs');
      s.drsAvail = !!avail;
    }
  }

  _simulate(dt) {
    const w = this.world, s = this.session;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= PHYS_DT && steps < 60) {
      w.step();
      this.acc -= PHYS_DT; steps++;
      if (s) { this._recordGhost(PHYS_DT); this._sampleLearn(); }
    }
    if (steps >= 60) this.acc = 0;
    if (s) this._processEvents();
    if (s && this.recorder && w.phase !== 'grid') this.recorder.sample(w.time, dt);
    return Math.min(1, this.acc / PHYS_DT);
  }

  _recordGhost(dt) {
    const s = this.session, p = this.player, st = p.state;
    if (!st.started || s.mode === 'race' || s.mode === 'tour') return;
    // A new lap started inside this frame: park the finished lap's frames for the lap event.
    if (s.recLap !== st.lap) { if (s.recLap != null) s.lapFrames = s.frames; s.frames = []; s.recLap = st.lap; s.recAcc = 1; }
    s.recAcc += dt;
    if (s.recAcc >= 1 / 30) {
      s.recAcc = 0;
      const t = this.world.time - st.lapStart;
      if (s.frames.length < 30 * 600) s.frames.push([t, p.x, p.z, p.h, st.proj.s]);
    }
  }

  _processEvents() {
    const w = this.world, s = this.session, p = this.player;
    for (const e of w.events) {
      if (e.kind === 'lap' && e.kart === p.id) {
        const st = p.state;
        if (s.mode !== 'tour') this._learnFromLap(e);
        const frames = s.lapFrames || []; s.lapFrames = null;
        if (s.mode === 'tour') { if (!s.ended) { s.ended = true; s.endT = w.time; } continue; }
        if (!e.valid) { this.hud.message(`Lap ${fmtTime(e.lapTime)} · invalid (track limits / reset)`, 'warn'); continue; }
        const rec = s.record;
        let msg = `Lap ${fmtTime(e.lapTime)}`;
        if ((!s.sessionBest || e.lapTime < s.sessionBest) && frames.length > 30) { s.sessionBest = e.lapTime; s.bestFrames = frames; }
        if (s.mode !== 'race' && (!rec || e.lapTime < rec.time) && frames.length > 30) {
          Store.saveRecord(s.def.id, s.spec.id, e.lapTime, frames, st.lastLap.sectors);
          s.record = { time: e.lapTime, ghost: frames, sectors: st.lastLap.sectors };
          msg = `NEW PERSONAL BEST ${fmtTime(e.lapTime)}`;
          this.hud.message(msg, 'good', 3);
        } else this.hud.message(msg + (rec ? `  (${fmtDelta(e.lapTime - rec.time)})` : ''), '', 2.5);
      } else if (e.kind === 'barrier' || e.kind === 'kart') {
        if (e.kind === 'barrier') this.gfx.barrierHit(e.cx, e.cz, e.nx, e.nz, e.speed, e.kart === p.id);
        else if (e.kart === p.id && e.speed > 1.5) this.gfx.shakeCamera(Math.min(0.06, e.speed * 0.008));
        if (e.kart === p.id) {
          this.audio.impact(e.speed);
          this.input.rumble(Math.min(1, e.speed / 8), Math.min(1, e.speed / 5), 160);
        } else if (Math.hypot(e.x - p.x, e.z - p.z) < 25 && e.speed > 2) this.audio.impact(e.speed * 0.4);
      }
    }
    w.events.length = 0;
    // Continuous rumble: kerbs, slides, engine buzz.
    if (this.state === 'playing') {
      const kerb = p.kerb ? 0.35 * Math.min(1, Math.abs(p.u) / 8) : 0;
      const slide = p.slide > 0.4 ? (p.slide - 0.4) * 0.6 : 0;
      const grass = p.surface === 'grass' ? 0.3 * Math.min(1, Math.abs(p.u) / 6) : 0;
      const buzz = 0.04 + p.throttle * 0.04;
      this._rumbleT = (this._rumbleT || 0) - 1;
      if (this._rumbleT <= 0) { this._rumbleT = 4; this.input.rumble(kerb + grass + slide * 0.5, buzz + kerb * 0.5 + slide, 80); }
    }
  }

  _sessionLogic(dt) {
    const w = this.world, s = this.session, p = this.player;
    // Race start lights.
    if (w.phase === 'grid') {
      s.lightsT += dt;
      const n = Math.min(5, Math.floor(s.lightsT));
      if (n > s.lastLight) { s.lastLight = n; this.audio.beep(false); }
      this.hud.lights(n, false);
      if (s.lightsT >= s.goT) {
        w.phase = 'running'; s.goAt = w.time; w.goTime = w.time;
        for (const k of w.karts) { k.state.lapStart = w.time; }
        this.hud.lights(0, true); this.audio.beep(true);
        setTimeout(() => this.hud.lights(0, false), 1200);
      }
    }
    // Tour: corner callouts ahead.
    if (s.mode === 'tour' || this.lineMode !== 'off') {
      const sNow = p.state.proj.s, L = w.track.length;
      let callout = null;
      for (const c of w.track.corners) {
        let d = c.s - sNow; if (d < -L / 2) d += L; if (d > L / 2) d -= L;
        if (d < (s.mode === 'tour' ? 40 : 22) && d > -8) { callout = c; break; }
      }
      this.hud.callout(s.mode === 'tour' ? callout : callout ? { name: callout.name, tip: '' } : null);
    } else this.hud.callout(null);
    // Ghost playback (stored record, else session best).
    if (this.ghost) {
      const frames = s.record?.ghost || s.bestFrames;
      const g = this.ghost;
      if (frames && frames.length > 30 && p.state.started && this.aids.ghost) {
        const t = w.time - p.state.lapStart;
        const f = sampleFrames(frames, t);
        g.px = g.x; g.pz = g.z; g.ph = g.h;
        g.x = f[1]; g.z = f[2]; g.h = f[3]; g.hidden = t > frames[frames.length - 1][0];
        if (Math.abs(g.x - g.px) > 5) { g.px = g.x; g.pz = g.z; g.ph = g.h; }
      } else g.hidden = true;
    }
    // Real Session timer.
    if (s.timeLimit && !s.ended && w.time >= s.timeLimit) {
      s.ended = true; s.endT = w.time;
      this.hud.message('Chequered flag! Session over.', 'good', 3);
    }
    // Race finish: player crossed the line on the final lap.
    if (s.mode === 'race' && p.state.finished && !s.ended) {
      s.ended = true; s.endT = w.time;
      const pos = w.finishOrder.indexOf(p.id) + 1;
      this.hud.message(`Finished P${pos}`, 'good', 4);
      w.ais.push(new AIDriver(p, w, AI_TIERS.club, 4242));
    }
    if (s.ended && !s.resultsShown && w.time - s.endT > (s.mode === 'tour' ? 0.5 : 3)) this._showResults();
  }

  _updateHud(dt) {
    const w = this.world, s = this.session, p = this.player, st = p.state;
    if (!s) return;
    const units = this.settings.units;
    const speed = Math.abs(p.u) * (units === 'mph' ? 2.23694 : 3.6);
    const lapT = st.started && w.phase !== 'grid' ? w.time - st.lapStart : null;
    // Live delta against the reference lap (record ghost, else session best).
    let delta = null;
    const ref = s.record?.ghost || s.bestFrames;
    if (ref && ref.length > 30 && lapT != null && st.proj.s < w.track.length - 5) delta = lapT - timeAtS(ref, st.proj.s);
    const bestRef = s.record ? s.record.sectors : null;
    const sectors = [0, 1, 2].map((i) => {
      const cur = st.sectors[i];
      const last = st.lastLap?.sectors?.[i];
      const show = cur ?? (st.checkpoint <= i ? null : null);
      let state = 'idle', text = `S${i + 1}`;
      if (cur != null) {
        text = cur.toFixed(2);
        state = bestRef && cur < bestRef[i] ? 'best' : 'done';
      } else if (last != null && st.checkpoint === 0) { text = last.toFixed(2); state = 'last'; }
      return { text, state, show };
    });
    let pos = '', board = null;
    const stand = w.standings();
    if (s.mode === 'race') {
      pos = `P${stand.indexOf(p) + 1}/${stand.length}`;
      // Call out passes on you and by you (with the AI's move: divebomb, DRS pass...).
      const myPos = stand.indexOf(p);
      if (s.lastPos != null && w.phase === 'running' && !p.state.finished && now() - (s.lastPosMsg || 0) > 2500) {
        if (myPos > s.lastPos) {
          const by = stand[myPos - 1];
          const ai = w.ais.find((a) => a.kart === by);
          const how = ai?.attack?.mode === 'divebomb' ? 'divebombs you' : by.drsActive ? 'passes you with DRS' : (by.draft ?? 1) < 0.95 ? 'slipstreams past' : 'gets past';
          this.hud.message(`${by.name} ${how}`, 'warn', 1.8); s.lastPosMsg = now();
        } else if (myPos < s.lastPos) { this.hud.message(`Up to P${myPos + 1}`, 'good', 1.5); s.lastPosMsg = now(); }
      }
      s.lastPos = myPos;
      const avgV = w.track.length / s.def.targets[s.spec.id];
      board = stand.slice(0, 8).map((k, i) => ({ p: i + 1, name: k === p ? 'YOU' : k.name, gap: i === 0 ? 'Leader' : gapText(stand[0], k, avgV, w.track.length) }));
    }
    const lap = s.mode === 'race' ? `LAP ${Math.min(w.lapsTarget, st.lap + 1)}/${w.lapsTarget}` : `LAP ${st.lap + 1}`;
    let timer = '';
    if (s.timeLimit) { const r = Math.max(0, s.timeLimit - w.time); timer = `${Math.floor(r / 60)}:${String(Math.floor(r % 60)).padStart(2, '0')}`; }
    const dm = p.damage;
    let damage = '';
    if (w.damageEnabled && dm.total > 0.02) {
      const notes = [];
      if (dm.left - dm.right > 0.15) notes.push('pulls left');
      else if (dm.right - dm.left > 0.15) notes.push('pulls right');
      if (dm.rear > 0.3) notes.push('power loss');
      if (dm.front > 0.3) notes.push('less front grip');
      damage = `Damage ${Math.round(dm.total * 100)}%${notes.length ? ' · ' + notes.join(', ') : ''}`;
    }
    this.hud.update(dt, {
      pos, lap, time: lapT, delta, best: st.bestLap ?? s.record?.time, last: st.lastLap?.time, target: s.def.targets[s.spec.id],
      speed, unit: (units === 'mph' ? 'mph' : 'km/h') + (s.reversing ? ' · R' : '') + (p.pitLimiter ? ' · PIT' : ''), rpm: p.rpm, sectors,
      // g: lateral (right +) and longitudinal (accelerating +, braking -), smoothed.
      pedals: (() => {
        const sm = (this._gsm ||= { x: 0, y: 0 });
        sm.x += (p.u * p.r / 9.81 - sm.x) * Math.min(1, dt * 10);
        sm.y += (p.ax / 9.81 - sm.y) * Math.min(1, dt * 10);
        return { thr: p.reverse > 0 ? p.reverse : p.throttle, brk: p.brakeP ?? p.brake, gx: sm.x, gy: Math.max(-2, Math.min(2, sm.y)) };
      })(),
      drs: w.drsEnabled ? (p.drsActive ? 'on' : s.drsAvail ? 'avail' : 'idle') : null,
      fps: this.settings.showFps ? `${this.fps.value} FPS` : '', timer,
      aids: `LB line: ${{ dynamic: 'dynamic', full: 'full', off: 'off' }[this.lineMode]}${this.ghost ? (this.aids.ghost ? '  ·  RB ghost ✓' : '  ·  RB ghost ✗') : ''}`,
      board, damage,
    });
    this.hud.drawMap(this.ghost && !this.ghost.hidden ? [...w.karts, this.ghost] : w.karts, p);
  }
}

// Gap behind the leader: whole laps when lapped, otherwise an estimate in seconds.
function gapText(leader, k, avgV, L) {
  const d = Math.max(0, leader.state.progress - k.state.progress);
  if (d >= L) return `+${Math.floor(d / L)} lap${d >= 2 * L ? 's' : ''}`;
  return `+${(d / avgV).toFixed(1)}`;
}

