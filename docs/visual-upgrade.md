# Visual upgrade: players, field light, route art, touch controls

Work notes for the "Two Minute Drill" finish pass. Everything here is reversible at
runtime without a rebuild (see Switches).

## Where things live

| Concern | File |
|---|---|
| Scene loop, renderer, camera, lights, input | `lib/three/fieldScene.ts` |
| Post-processing (AO, bloom, grade), environment | `lib/three/render.ts` |
| Field paint, stadium, crowd | `lib/three/stadium.ts`, `lib/three/grass.ts` |
| Player model loader, clips, sockets | `lib/three/gltfPlayer.ts` |
| Player model build recipe (Blender) | `scripts/blender/build_player.py` |
| Play definitions (routes, run paths, primary read) | `lib/playbook.ts` |
| Simulation, route resolver | `lib/live/livePlay.ts` (`resolveRoute`, `resolveRunPath`) |
| Pre-snap route preview (pure) | `lib/live/routePreview.ts` |
| Route art (ribbons) | `lib/three/routeArt.ts` |
| Touch stick math (pure) | `lib/touchStick.ts` |
| Touch controls (React) | `components/game/TouchControls.tsx` |
| Switches | `lib/three/features.ts` |
| Matched captures and frame timing | `scripts/capture.mjs` |
| Dev fixture (Rivers, own 16, 3rd & 19, 1:38) | `app/api/dev-fixture/route.ts`, `?fixture=drive` on `/play` |

## Switches

Each upgrade turns off on its own, by URL for one visit or in local storage:

```
/play?fx=-players,-lighting,-routes,-joystick
localStorage.setItem('drill:fx', '-routes')
```

- `players`: off loads the previous model, `public/models/player-classic.glb`.
- `lighting`: off restores the previous lights (two shadow casters, 4096 map) and the 2x pixel-ratio cap.
- `routes`: off hides the pre-snap route art.
- `joystick`: `-joystick` hides the touch controls; `+joystick` shows them on any device.

## Commands

```
npm run dev                         # dev server
npm test                            # vitest
npm run typecheck && npm run lint
npm run build

# Rebuild the player model (Blender 5.2, separate process; never touches an open scene)
"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" --background --factory-startup --python-exit-code 1 \
  --python scripts/blender/build_player.py -- public/models/player.glb

# Matched screenshots (needs the dev server, or a profiling build, on --url)
node scripts/capture.mjs --url http://localhost:3000 --out shots/after --size 1920x980
node scripts/capture.mjs --url http://localhost:3000 --out shots/after-844 --size 844x390
node scripts/capture.mjs --url http://localhost:3000 --out shots/after-390 --size 390x844
node scripts/capture.mjs ... --flags "fx=-players,-lighting,-routes,-joystick"   # the previous look

# Profiling build: production code with the fixtures opted in (never deploy this one)
NEXT_DIST_DIR=.next-prod NEXT_PUBLIC_FIXTURES=1 npx next build
NEXT_DIST_DIR=.next-prod npx next start -p 3013
node scripts/capture.mjs --url http://localhost:3013 --perf --out shots/perf
```

Fixtures (`?fixture=drive`, `?seed=N`, the `window.__tmd*` capture hooks) exist only in
development or in a build made with `NEXT_PUBLIC_FIXTURES=1`.

## Route art rules

- Routes come from the play's own definition through the simulation's resolver, anchored
  at each player's spot at the line. The preview reads no simulation state and no RNG
  (tested: a play previewed five times turns out exactly like one never previewed).
- The primary read is `PlayDef.primary` (a stable assignment id), red `#FF3434`, wider,
  double chevron. Other routes are yellow `#FFDA26` with one arrowhead. Runs draw the
  back's designed lane in red to 7 yards past the line. Blockers get nothing.
- One mesh, one draw call, built once per call and cached; cleared in the same frame
  as the snap, on a new call, a cut between plays and teardown.

## Player model

Rebuilt over the same rig in `scripts/blender/build_player.py`: separate sloping
shoulder-pad caps under the jersey, a recessed collar, a tapered rib cage, a belt with a
buckle, padded thighs and knees, fitted calves, flat cleat soles with toe spring, fingered
gloves, and a helmet with rim, ear holes, stripe, rear bumper, chinstrap and a dark tube
facemask. Support loops at the armpit, elbow, groin and knee; at most 4 influences, normalized.

- 12,610 triangles, 0.66 MB (was 26,216 and 1.2 MB with subdivision on export).
- Bones, poses, clips, keys, durations and extras are unchanged.
  `tests/playerAnimBaseline.test.ts` checks every animation channel, node transform and bind
  matrix by SHA-256 against `tests/fixtures/player-anim-baseline.json`. The baseline was taken
  from a clean rebuild of the previous script on this machine: the committed file differed
  from such a rebuild by float rounding (at most 2e-7) in 102 channels, so a rebuild on another
  Blender version or machine may need the fixture regenerated.
- Editable scene: pass `--blend <path>` to the build script to also save a .blend.
- Preview renders: `scripts/blender/render_preview.py -- public/models/player.glb <out_dir> <prefix>`.

## Measured (production build, 1920x980, Intel Arc 140T integrated, headless Chrome, vsync off)

Three 30 s runs after a 10 s warm-up, Dagger called at the line, same seed. "Before" is the
same build with `fx=-players,-lighting,-routes,-joystick`.

| | Before | After |
|---|---|---|
| Median fps (normal frames) | 88.5 / 92.6 / 95.2 | 117.6 / 111.1 / 109.9 |
| Main-thread ms per frame (median) | 9.3 to 10.4 | 8.1 to 8.6 |
| Draw calls per frame (all passes) | 1365 | 977 |
| Triangles per frame (all passes) | 7.53 M | 5.54 M |
| JS heap at end of runs | 29 to 39 MB | 33 to 36 MB |
| Player model download | 1.20 MB | 0.66 MB |

The p95 frame time read about 92 ms in both runs: periodic stalls from headless Chrome with
the frame limit off, not a measure of the game. The harness renders at a device pixel
ratio of 1, so the new pixel-ratio caps (1.5 desktop, 1.25 phones) are not in these numbers.

## Not done / not verified

- No real phone tested: touch is checked with Chrome's touch emulation (a scripted drag on
  the stick moved the QB 6.7 yards and stopped on release).
- No gamepad on hand; the gamepad path is unchanged.
- No Khronos glTF Validator or glTF Transform run (not installed); no Meshopt or KTX2
  compression (no decoder in the runtime yet).
- The model has one level of detail; no distance LODs yet.
- Field paint wear, sideline staff and an end-zone camera check were not done.
- Memory after 20 play changes was not measured.
