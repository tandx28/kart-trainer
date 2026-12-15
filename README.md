# Kart Trainer

A browser kart racing game for learning real karting circuits before you drive them. It
renders in WebGL2 at your display's refresh rate (120 Hz+ on ProMotion and high-refresh
monitors). It works with an 8BitDo Ultimate 2 or any XInput controller, and with a keyboard.

**Play:** https://tandexun.dev/kart-trainer/ (best in Chrome)

> Fan-made training tool. It is not affiliated with or endorsed by any circuit operator.
> Track layouts are traced from publicly published circuit maps.

## Circuits

| Circuit | Length | Corners | Source | Reference times |
|---|---|---|---|---|
| Medini Full Circuit (Iskandar Puteri, Johor) | 874 m | 16 | Published circuit map | 59.7 s from a video title, rest estimated |
| Sepang International Kart Track (Selangor) | 1,247 m | 12 (auto) | OpenStreetMap way 107364047 | Pro AI |
| KL International Kart Circuit (RUD lists 1,580 m) | 976 m | 18 (auto) | OpenStreetMap way 1553797207 | Pro AI |

All three run clockwise. Sepang's direction is confirmed by the OSM one-way tag. KL's
direction is assumed from the OSM node order. Corners and DRS zones on the OSM tracks are
detected automatically from curvature.

Gamuda Cove, Sutera Mall and Klang are not mapped publicly yet. Send a circuit map or a
satellite screenshot and a track file can be traced from it, the same way as Medini.

## Karts

Each circuit offers the karts on RUD's published price list for it (read 1 December 2026):

| Circuit | Karts (Pro AI / reference lap) |
|---|---|
| Medini | Stage 2 10 HP (59.7 s), Ultra Stage 13 HP (55.0 s), Super Twin 12 HP (63.0 s) |
| Sepang | Ultra Stage 13 HP (70.2 s), Super Twin 12 HP (82.4 s), 4T Superkart 15 HP (63.5 s), 4T Superkart Plus 17 HP (61.7 s), 125 GP Superkart 32 HP (52.8 s), 125 Senior 30 HP (53.3 s), 125 Direct Drive 34 HP (52.5 s) |
| KL | Stage 2 10 HP (65.3 s), Super Stage 11 HP (63.6 s), Stage 3 12 HP (61.9 s), Basic E 1.5 kW electric (120.7 s, listed as coming soon) |

- Power comes from the price lists (two-strokes: published engine data, shown under generic names). Grip, mass and top speed are
  estimates. The 59.7 s
  Medini lap comes from a video title (class assumed); the other Medini times are estimates and
  the rest are Pro AI laps in the simulator.
- Superkarts and two-strokes are open racing karts without a bumper cage. The Direct Drive's two-speed
  gearbox is not modelled.
- The optimal line is computed separately for rental karts, 4T superkarts and two-strokes.

## Modes

- **Track Tour**: a guided lap at reduced speed, with a callout for every corner.
- **Practice**: free laps with every learning aid.
- **Real Session**: a 10-minute practice, like a paid session at the track.
- **Time Trial**: race your best-lap ghost and the reference time. DRS is off.
- **Race**: 1 to 7 AI opponents (Rookie / Club / Pro / Alien), 3 to 15 laps, standing start, full contact.
- **Replays**: open from the pause menu (last minute) or the results screen (whole session).
  Play/pause, scrub, slow motion, follow any kart, and switch between TV and onboard cameras.
- **TV cameras**: elevated trackside cameras that zoom to follow the kart. Available live
  (it is the fourth camera on Y / C) and in replays.
- **Time of day** is set from the main menu (Day / Night).
- **Tutorial**: offered on first launch (skippable), and available from the main menu.
- **Damage (optional)**: impacts bend the steering (the kart pulls to one side), cost front
  grip and engine power, show on the kart, and make it smoke when damage is heavy.

## Online multiplayer

- From the main menu choose **Online Multiplayer**, enter your name and **Host a race**. Share
  the 6-character code; friends choose **Join race with code**.
- The host picks the track, kart class and laps, then starts.
- Every player drives their own kart; other players appear live (about 100 ms behind), you
  can bump into them, and the results show on every screen. **Back to lobby** for a rematch.
- Peer-to-peer over WebRTC. The public PeerJS server is used only to connect players, and
  players in a race can see each other's IP address. Some strict networks (for example
  certain corporate or campus Wi-Fi) block peer-to-peer connections.

## Pit lane

- On the back straight before the line, a pit-in ramp leads into the paddock. A 25 km/h
  limiter engages on the pit lane, and a pit-out ramp rejoins the track.
- Parked karts and paddock furniture are solid. Laps through the pit lane stay valid.

## Racecraft

- AI drivers have personalities: aggressive late brakers who divebomb up the inside into
  braking zones, balanced racers, and cautious early brakers.
- They pull out of the slipstream to pass on straights (using DRS in races where it's on),
  cover the inside line when you're close behind (once per corner, no weaving), and leave
  racing room when side by side.
- Slipstream: any kart running close behind another gets less drag.
- You get a call-out when someone passes you (divebomb, DRS or slipstream).

## Learning aids

- The optimal line is optimised for lap time: a minimum-curvature line refined by coordinate
  descent against the kart's braking and traction limits.
  - It takes late apexes and uses the full exit width.
  - The AI laps about 4 s faster on it than on a pure minimum-curvature line.

- Optimal line with three modes, cycled with LB / L (default set in Settings):
  - Dynamic: the next 90 m of the line, coloured by your speed (green accelerate, yellow lift, red brake).
  - Full lap: the whole line, coloured by speed zone (red flat out, blue mid-speed, yellow slow corner).
  - Off.
- BRAKE boards and painted brake bars at each braking point
- Orange turn-in cones
- Corner number boards and on-screen corner callouts
- Best-lap ghost and live delta, with sector times (purple marks a personal-best sector)
- Pedal meters (throttle and actual brake pressure) and a g-force circle with a trail
- The reference lap time on screen

### Driving coach

Turn it on in the race setup or in Settings (it is always on in the tutorial; changing it
mid-session applies at once). It shows one short cue at a time, at most once per corner:
**BRAKE** or **LIFT**, **TURN IN** (with the direction), **ACCELERATE**, and on straights
**FULL THROTTLE** or **FOLLOW THE LINE** if needed. Braking is judged against what the corners
ahead allow, so DRS and slipstream speed on a straight never trigger it. An optional beep
sounds once per BRAKE cue. `node tools/coachcheck.mjs` checks the cues against AI laps.

### The guide learns from your driving

On by default; switch it off in Settings (Learn from my driving), or on the first-run screen.

- While you drive clean laps, your position and speed are sampled every 2 m. The 5 fastest
  laps per track and kart are kept.
- Each lap's line is offered to the guide section by section. A change is kept only if it makes
  the whole lap faster on the lap-time model, so learning can never make the guide slower.
  The optimal line, brake boards, dynamic line and coach then update together.
- The data stays on your device. Settings → Delete my lap data removes it.
- A shared community line (everyone's laps) needs a server. `COMMUNITY_ENDPOINT` in
  `src/game/learn.js` is the hook for it and is empty, so nothing is uploaded.

## Disclaimer, terms and privacy

On first launch the game shows a disclaimer, terms of use and a privacy notice (also in
[TERMS.md](TERMS.md) and [PRIVACY.md](PRIVACY.md), generated by `node tools/legal-md.mjs`). Players
agree to continue, and can tick "Don't show this again". It is always available from the
main menu (Legal & Privacy). The text is in `src/ui/legal.js`. Raising `LEGAL_VERSION` asks
everyone to agree again.

## Controls

| Action | Controller | Keyboard |
|---|---|---|
| Throttle / Brake | RT / LT | W ↑ / S ↓ Space |
| Reverse (hold brake once stopped) | LT | S / ↓ |
| Steer | Left stick | A D / ← → |
| Push-to-pass (race, DRS zone) | A (hold) | E / Shift |
| Look back | B (hold) | Q |
| Camera (first person by default / chase / bumper / TV) | Y | C |
| Reset to track | X | R |
| Optimal line mode / Ghost | LB / RB | L / G |
| Pause / resume | Start | P / Esc |

Pair the 8BitDo Ultimate 2 in XInput mode (its default on PC/Mac). Chrome supports rumble.

## Graphics and performance

- Procedural rental kart, modelled from reference photos of modern rental karts:
  - two-level tubular bumper cage and wedge front fairing with corner fins
  - central spine carrying the number plate
  - sculpted side pods with rear-wheel arches, aluminium floor plate
  - low-back bucket seat with harness, roll bar with headrest pad (low enough to see behind)
  - exposed red 4-stroke engine
- Liveries per class: Stage 2 white / navy / red, Ultra Stage white / black / lime,
  Super Twin blue / yellow (two seats, wide roll bar).
- Driver: helmet with a tinted visor, and a two-bone arm rig that keeps the hands on the turning wheel.
- First-person camera from the driver's eyes: the head leans with g-force, looks towards
  the apex and shakes over kerbs.

- Physically based materials, HDR sky with image-based lighting, and real-time shadows.
- Bloom and speed blur. GTAO ambient occlusion on Ultra.
- Night mode: floodlights, lit signage and city lights.
- Quality presets cap the pixel ratio. Dynamic resolution holds the display refresh rate.
- Physics runs at a fixed 240 Hz with interpolated rendering, so motion is smooth at any refresh rate.

## Blender models and the Unreal version

- **Blender:** `tools/blender/build_karts.py` builds every kart's bodywork (nose, side pods, rear
  panel) from the shared kart specs as smooth subdivided panels. The web game loads them from
  `public/models/kart-bodies.glb`, and falls back to its hand-built panels if the file is
  missing. The same script exports complete karts for Unreal (`unreal/KartTrainerUE/Content/Karts`).

  ```bash
  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/blender/build_karts.py
  ```

- **Blender world:** `tools/blender/build_world.py` builds, all procedurally (no third-party images):
  - **Sky and atmosphere:** physically based day sky (multiple-scattering atmosphere, sun at the
    game's sun angle, cumulus cloud layer, horizon haze) and a night sky (stars, moon, city glow,
    clouds lit from below), as half-float EXR panoramas (`public/env`). Each is used as the visible
    sky and as the image-based light; fog takes the sky's horizon colour.
  - **Track surfaces:** seamlessly tiling 1024 px asphalt, grass and sand (colour, normal and
    roughness maps, `public/textures`).
  - **Per-track wear and shading maps** (`public/tracks`): shadowing beside the tyre walls and kerbs,
    the rubbered racing line, brake marks in every braking zone and dust at the edges and corner exits.
  - **Trees:** two coconut palms with individual leaflets and a tropical shrub (`public/models/trees.glb`).

  ```bash
  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/blender/build_world.py
  ```

  The game loads these after the splash screen and falls back to its built-in versions if a file is missing.

- **Unreal Engine 5:** a separate desktop version in `unreal/` that shares the web game's tracks,
  racing lines, karts, AI and physics. `node tools/parity.mjs` checks, scenario by scenario, that
  the C++ simulation matches the JavaScript. See [unreal/README.md](unreal/README.md).

## Development

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run build
```

The tests cover track geometry, the physics, AI lap-time calibration, a full 8-kart race,
and storage validation. The `tools/` folder holds calibration and audio scripts:
`node tools/simlap.mjs stage2` and `node tools/render-engine.mjs out.wav`.

### Security

- The game makes no network requests at runtime, except to connect players when you choose
  Online Multiplayer.
- The production build ships a strict Content-Security-Policy.
- All UI text goes in through `textContent`.
- Everything read from `localStorage` is schema-validated before use.

## Credits

- Engine sound: an original physical-model synthesiser (AudioWorklet): combustion pulses,
  a tuned exhaust pipe, resonances, intake noise and overrun pops. No samples are used.
- Sepang and KL layouts: © OpenStreetMap contributors, ODbL.
- Main theme music: "Action Racing Car Speed Motorcycle Automobile Drift Music" by
  lnplusmusic, used under the Pixabay Content License (royalty-free). The music file is not
  covered by this repository's MIT license and must not be redistributed on its own.
- Rendering: [three.js](https://threejs.org) (MIT).
