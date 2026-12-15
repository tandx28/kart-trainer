# Kart Trainer: Unreal Engine version

A desktop version of Kart Trainer built in Unreal Engine 5. The web game
(https://tandexun.dev/kart-trainer/) stays the main version; this one shares its mechanics.

## How the two versions stay the same

| What | Where it lives | How Unreal gets it |
|---|---|---|
| Tracks: centreline, widths, kerbs, tyre stacks, pit lane, paddock | `src/track/` in the web game | exported to `shared/track-*.json` |
| Racing lines (one per kart family) | `src/track/racingLine.js` | exported to `shared/track-*.json` |
| Kart specs, AI tiers, surfaces, liveries | `src/physics/kartSpecs.js`, `src/ai/aiDriver.js` | exported to `shared/karts.json` |
| Per-step simulation: kart physics, collisions, lap timing, speed profile, AI racecraft, player controls | JavaScript in `src/` | ported to C++ in `Source/KartCore` |
| Kart models | `tools/blender/build_karts.py` (Blender) | `Content/Karts/*.glb` (the web game uses the same script's body panels) |

Two checks keep them in step:

- `npm test` fails if `shared/` no longer matches the web game.
- `node tools/parity.mjs` builds the C++ core and runs 19 scenarios in both languages: scripted
  driving into walls, every kart lapping with the Pro AI on its track, and two full races. It
  compares every kart's position, heading and speeds every 0.1 s.
  - Solo laps agree to within 1e-9 m or better.
  - Races agree exactly for the first 60 s and then slowly drift apart. The C++ maths library
    and the browser round `sin`/`cos`/`atan2`/`tan` differently in the last bit, and in a pack
    of karts trading paint that difference grows. Chrome and Safari already differ from each
    other in the same way.
  - CI runs this check before every deploy.

After changing a track, kart or AI tier in the web game:

```bash
node tools/export-shared.mjs
```

```bash
node tools/sync-unreal.mjs
```

After changing the simulation code in `src/`, make the same change in `Source/KartCore/Private/KartCore.cpp`,
then:

```bash
node tools/parity.mjs
```

## Setting up (one time)

Unreal is not installed on this Mac yet, and the Unreal project has **not been compiled**.
The simulation core it uses is compiled and tested (above); the Unreal-specific code
(`Source/KartTrainerUE`) is written against the standard UE5 API but untested until you build it.

1. Install **Xcode** from the Mac App Store (Unreal needs the full Xcode to build C++ on a Mac;
   the Command Line Tools alone are not enough). Open it once to accept the licence.
2. Install the **Epic Games Launcher** from epicgames.com, sign in with your Epic account, and
   install **Unreal Engine 5** (Library → Engine Versions → +). About 60 GB.
3. In a terminal, from the repository root:

   ```bash
   node tools/export-shared.mjs && node tools/sync-unreal.mjs
   ```

4. Double-click `unreal/KartTrainerUE/KartTrainerUE.uproject`, choose your engine version if
   asked, and say **Yes** to building the missing modules. If the build fails, the log names the
   file and line; most first-build errors are API differences between engine versions.
5. Import the karts: in the Content Browser open `Karts`, click **Import**, select the `.glb`
   files in `unreal/KartTrainerUE/Content/Karts/`, keep the default glTF (Interchange) options.
6. Create an empty level, press **Play**. The game mode starts a race on Medini with five Pro
   AI opponents. To change the track, kart, AI or art, drag a **KT Sim Actor** into the level and
   set its properties:
   - Kart Trainer: `TrackId` (`medini`, `sepang`, `kl`), `KartId` (any kart on that track's
     list), `Opponents`, `AITier` (`rookie`, `club`, `pro`, `alien`), `Laps`, DRS, damage.
   - Art: `KartMeshes` maps each kart id to its imported body mesh. Without one, a box the size
     of the kart's bumper outline (its hitbox) is shown. If imported karts face the wrong way,
     set `MeshRotationOffset` (for example yaw 90).

## Controls

Same as the web game: W/S or triggers for throttle and brake (hold brake when stopped to
reverse), A/D or left stick to steer, E/Shift or A to use DRS, R or X to reset to the track.

## What is not in the Unreal version yet

The web game has much more around the driving: menus, the tutorial, the driving coach,
learning from laps, replays and TV cameras, the HUD, online multiplayer, the full venue
(clubhouse, crowd, floodlights) and the engine sound. The Unreal version currently has the
track, the AI field, the player's kart and a chase camera.
