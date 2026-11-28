# Kart Trainer

A browser kart racing game for learning real karting circuits before you drive them. It
renders in WebGL2 at your display's refresh rate (120 Hz+ on ProMotion and high-refresh
monitors). It works with an 8BitDo Ultimate 2 or any XInput controller, and with a keyboard.

**Play:** https://tandx28.github.io/kart-trainer/ (best in Chrome)

> Fan-made training tool. It is not affiliated with or endorsed by any circuit operator.
> Track layouts are traced from publicly published circuit maps.

## Circuits

| Circuit | Length | Corners | Direction |
|---|---|---|---|
| Medini Full Circuit (Iskandar Puteri, Johor) | 874 m | 16 | Clockwise |

## Karts

The three classes match the karts offered at Medini:

| Kart | Power | Reference lap (Medini) |
|---|---|---|
| Stage 2 | 10 HP | 59.7 s |
| Ultra Stage | 13 HP | ~55 s |
| Super Twin (two-seater) | 12 HP | ~63 s |

The Pro AI is calibrated to lap within about 1% of these reference times.

## Modes

- **Track Tour**: a guided lap at reduced speed, with a callout for every corner.
- **Practice**: free laps with every learning aid.
- **Real Session**: a 10-minute practice, like a paid session at the track.
- **Time Trial**: race your best-lap ghost and the reference time. DRS is off.
- **Race**: 1 to 7 AI opponents (Rookie / Club / Pro / Alien), 3 to 15 laps, standing start, full contact.

## Learning aids

- Racing line, coloured by speed zone (red is flat out, blue is mid-speed, yellow is slow corner)
- BRAKE boards and painted brake bars at each braking point
- Orange turn-in cones
- Corner number boards and on-screen corner callouts
- Best-lap ghost and live delta, with sector times (purple marks a personal-best sector)
- The reference lap time on screen

## Controls

| Action | Controller | Keyboard |
|---|---|---|
| Throttle / Brake | RT / LT | W ↑ / S ↓ Space |
| Steer | Left stick | A D / ← → |
| Push-to-pass (race, DRS zone) | A (hold) | E / Shift |
| Look back | B (hold) | Q |
| Camera (chase / helmet / bumper) | Y | C |
| Reset to track | X | R |
| Racing line + markers / Ghost | LB / RB | L / G |
| Day / night | Select | N |
| Pause | Start | P / Esc |

Pair the 8BitDo Ultimate 2 in XInput mode (its default on PC/Mac). Chrome supports rumble.

## Graphics and performance

- Physically based materials, HDR sky with image-based lighting, and real-time shadows.
- Bloom and speed blur. GTAO ambient occlusion on Ultra.
- Night mode: floodlights, lit signage and city lights.
- Quality presets cap the pixel ratio. Dynamic resolution holds the display refresh rate.
- Physics runs at a fixed 240 Hz with interpolated rendering, so motion is smooth at any refresh rate.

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

- The game makes no network requests at runtime.
- The production build ships a strict Content-Security-Policy.
- All UI text goes in through `textContent`.
- Everything read from `localStorage` is schema-validated before use.

## Credits

- Engine sound: an original physical-model synthesiser (AudioWorklet). No samples are used.
- Main theme music: "Action Racing Car Speed Motorcycle Automobile Drift Music" by
  lnplusmusic, used under the Pixabay Content License (royalty-free). The music file is not
  covered by this repository's MIT license and must not be redistributed on its own.
- Rendering: [three.js](https://threejs.org) (MIT).
