# Test report

## Environment

- Linux sandbox, 2 CPU cores, about 2 GB RAM, **no GPU**. Node 20.20.2.
- Browser: headless Chromium 140 (Playwright 1.55) with **SwiftShader** software WebGL 2.
- Mobile results are **emulation** (viewport, touch and CDP touch events), not physical devices.
- Not tested: real GPUs, phones or tablets, Firefox, Safari, a physical gamepad, tilt sensors, audible sound quality.

## Summary

| Suite | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | pass (covers `src`) |
| Production build | `npm run build` | pass, `dist/index.html` about 1.07 MB (381 KB gzip) |
| Physics, circuit, race rules | `npx vitest run tests/game.test.ts` | 19 / 19 pass |
| AI simulation | `npx vite-node tests/aibatch.ts 8` | 24 / 24 races, 144 / 144 cars finished |
| End to end | `node tests/e2e.mjs` | 47 / 47 pass (`docs/e2e-results.json`) |
| Robustness | `node tests/robust.mjs` | 10 / 10 pass (`docs/robustness-results.json`) |

A dependency install from a clean checkout was checked separately with `npm ci` on the source ZIP (see the end).

## Physics measurements (flat test ground, compact sand)

| Measure | Result |
|---|---|
| 0–100 km/h | 3.74 s |
| Top speed | 197 km/h; 240 km/h after 4 s of nitro from top speed |
| 100–0 km/h braking | 23.9 m (arcade-strong) |
| Reverse, stationary stability, both steering directions | pass |
| Handbrake drift builds nitro and recovers; no drift score when spinning on the spot | pass |
| 4 m drop at 30 m/s | lands without rebound launch or flip |
| Car-to-car impact at 40 m/s closing speed | no tunnelling, no launch |
| Identical inputs at 30 / 60 / 144 fps | identical vehicle state after 600 physics steps |

## AI races (3 laps, 8 seeds per difficulty, final tuning)

The "YOU" grid slot was driven by the AI with GHOST's profile.

| | Rookie | Pro | Expert |
|---|---|---|---|
| Cars finished | 48/48 | 48/48 | 48/48 |
| Best lap (s) | 82.0 | 75.6 | 71.7 |
| Mean lap (s) | 85.6 | 78.7 | 75.2 |
| Overtakes per race (all / rivals only) | 21.1 / 16.0 | 23.4 / 17.3 | 22.0 / 16.9 |
| Position changes per race (sampled at 4 Hz after 5 s) | 43 | 47 | 45 |
| Car contacts per race | 26 | 28 | 23 |
| Resets / stuck reversals | 0 / 0 | 0 / 0 | 0 / 0 |
| Excursions more than 1.5 m beyond the road edge (total over 8 races) | 0 | 1 | 2 |
| First-to-last gap (s) | 8.5 | 7.3 | 6.5 |

Raw data: `docs/ai-race-results.json`.
Winners across the 24 races: GHOST 8, RAVEN 7, VIPER 7, TITAN 1, autopilot "YOU" 1, **NOVA 0**.
NOVA and TITAN are weaker than the other three in this batch (NOVA did win one browser end-to-end race by 0.015 s); this balance issue remains.

## Performance

| Measure | Value |
|---|---|
| Physics and AI, six cars, per 60 fps frame (headless Chromium CPU) | about 0.13–0.25 ms |
| Whole game logic per frame, excluding rendering | about 0.2–0.35 ms |
| Load to main menu | about 7 s (includes procedural texture and terrain generation) |
| Initial download | one 381 KB (gzip) document |
| JS heap across six further full races | 13.9 → 14.1 MB |
| Draw calls / triangles | see `docs/RENDERING.md` |
| **GPU frame rate** | **not measured** (software rendering only, 1.7–6 s per frame) |

## Defects found by testing and fixed

| Found by | Defect | Fix |
|---|---|---|
| AI batch | Drivers counted as "stuck" during the countdown and reversed | Stuck timer held until the start |
| Unit test | Top speed 220 km/h, above the 170–210 target | Aerodynamic drag retuned (197 km/h) |
| Unit test | Suspension rebounded at 4 m/s after a drop | Separate rebound damping, inelastic bump stop |
| Screenshots | Fenders looked like detached slabs; cardboard-like mud flaps | Curved fenders on stays |
| Screenshots | Roof panels bloomed white; rock cracks looked drawn on; spray looked like smoke; dust invisible | Material, bloom, texture and particle retuning |
| Screenshots | Jagged teeth on the ridge drop-off | Off-road heightfield smoothing |
| Screenshots | Garage and results cameras hid the car behind the panel | Camera offset sign fixed |
| Screenshots | Intro "engine close-up" showed no engine | Engine cover cut back, fan added, shot re-aimed |
| Profiling | 650–1100 draw calls | Static scenery merged, fewer shadow casters |
| Robustness | GPU objects grew across races (car cache keyed by grid slot; ghost car rebuilt) | One cached model per driver, disposal on garage change |

After the leak fixes, with every scene object forced onto the GPU, six further full races left uploaded geometries (276 → 276), textures (41 → 41) and scene objects (799 → 799) unchanged.

## Offline

After one visit, the browser context was set offline and reloaded: the menu appeared with saved preferences and a
one-lap race finished. Sound is synthesised, so it needs no files; it was not listened to.

## Visual evidence (`docs/screenshots/`, all rendered by the build)

Menu, garage, grid, intro shots, dunes, canyon, oasis water, drift, nitro, jump, dust valley, close competition,
finish, results, replay, pause, cameras, elimination, time trial, low tier, 1366×768 and 1920×1080 Ultra, and mobile
menu/race at 844×390, 800×360 and 915×412 plus portrait. `docs/gameplay.webm` is a 12 s capture stepped frame by
frame at true game speed; it does **not** demonstrate real-time performance, and has no audio.

## Known issues

- After a forced WebGL context loss Chromium logs `delete: object does not belong to this context` warnings; the game recovers.
- NOVA never won in the 24-race batch above.
- A car can clip the boundary rocks visually before the invisible limit stops it.
- See also "Known limitations" in `README.md`.

## Package verification

`Dune-Rush-Source.zip` was unpacked into an empty folder: `npm ci`, type check, `npm run build` and the 19 unit tests passed.
`Dune-Rush-Production.zip` was unpacked and served by a plain static file server; the game reached the main menu and
started a race with no console errors.
