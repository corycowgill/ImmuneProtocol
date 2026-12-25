# Rendering performance plan

## 1. Reduce GPU work per frame

Implemented in `dist/graphics-presets.mjs`, `world.mjs` and `post-fx.mjs`. Desktop defaults to Automatic: High, which gives up detail only on a card that cannot hold it. Low-memory devices retain Low and High, both without HDR post-processing. Their Low has a size of its own (`phone`: up to 1.6 canvas pixels per CSS pixel and 0.9 megapixels, 4× MSAA), of which the frame rate decides how much is used.

| Desktop preset | Low | Medium | High | Ultra |
|---|---:|---:|---:|---:|
| Maximum megapixels before scaling | 0.95 | 1.44 | 2.07 | 2.30 |
| Scene / weapon MSAA when supported | off | off | 2× / off | 4× / 4× |
| Bloom passes | 0 | 5 | 7 | 11 |
| Reflection dimensions | off | off | half each axis | full |
| Reflection steps + refinement | — | — | 12 + 3 | 16 + 5 |
| Lens blur samples (staged shots only) | 0 | 0 | 8 | 16 |
| Weapon shadow map width | off | 512 | 1024 | 1024 |
| Maximum spray particles | 86 | 173 | 245 | 288 |

High falls back to single sampling if the driver would round 2× up to 4×. Ultra retains the previous High pixel ceiling to bound memory use. Medium retains mist, grading and reduced ambient occlusion. Effect switches can reduce the work further.

## 2. Keep frame delivery steady

Implemented half-second dynamic resolution sampling, with slower recovery and a cooldown when reducing pixels fails to help. A selected frame cap sets the scaling target. Display rate uses a 60 FPS scaling target. The limiter carries fractional refresh intervals forward and simulation uses actual elapsed time.

Scenery now chooses mesh detail using the current drawing height. Camera culling removes offscreen drifting cells before uploading transforms. Burst effects use a preset budget and upload only active buffer ranges. Damage, projectiles and boss warnings retain their simulation rules.

The renderer skips the first-person pass when spectating, in third person and during cutaways. Visible weapons retain live shadows because the light rotates with the camera. Switching to Low frees HDR targets and the weapon shadow map. Disabling bloom or reflections releases the targets dedicated to that effect.

The canvas HUD reuses scoreboard text until the score, kills, roster, local player or language changes. The HTML scoreboard remains available for accessibility. Projected marker positions update at half-pixel increments.

## 3. Arena geometry results

On High, the estimated mean per view fell from 1,428,023 to 1,111,679 prop triangles across ten arenas, a 22.2% reduction. Visible prop meshes fell from 185.1 to 175.8 per view. The first pass (2687d92) averaged 1,141,658 triangles and 189.4 visible meshes. Larger patches for grit, droplets and bubbles reduced the number of visible meshes. Tighter bounds on stationary pieces and simpler distant fluid geometry reduced triangle counts. The comparison covers scenery from `createLevelProps` only. The frame also includes the room, characters, weapons and full-screen effects. Triangle counts alone cannot predict FPS.

| Arena | Previous High | Updated High | Fewer triangles |
|---|---:|---:|---:|
| Artery | 1,539,261 | 1,204,831 | 21.7% |
| Junction | 1,408,476 | 1,099,648 | 21.9% |
| Heart | 1,395,399 | 1,020,943 | 26.8% |
| Lungs | 1,577,937 | 1,233,299 | 21.8% |
| Stomach | 1,119,455 | 877,252 | 21.6% |
| Intestines | 1,296,634 | 1,057,985 | 18.4% |
| Colon | 1,713,993 | 1,428,762 | 16.6% |
| Lymph | 1,607,661 | 1,181,496 | 26.5% |
| Ear | 1,230,555 | 982,866 | 20.1% |
| Brain | 1,390,863 | 1,029,704 | 26.0% |

Run `node tools/performance/decor-bench.mjs` for the same eight views per arena at 1920 × 1080. Optionally pass area IDs and set the `QUALITY` environment variable to a preset. The sweep counts triangles after fog, detail selection and frustum culling. It excludes extra passes such as shadows. The baseline uses the level detail and prop builders from 9a4274d with the same cameras and resolution.

Crawling cells, pollen, platelets, vesicles and cell fragments use simpler meshes at distance. Small decorations follow preset density. A fixed shuffle distributes the remaining floor cover across each patch without changing simulation randomness.

## 4. Validate and tune

1. Run `npm run check`, `npm run test:render`, `npm test` and `node tools/performance/gpu-bench.mjs --smoke --size 640x360`. The smoke check switches presets in one WebGL context and reports draw calls, triangle counts and shader or GL errors. It hides the weapon on the first High frame and restores it after Low. These frames verify transitions and are unsuitable for comparing preset speeds.
2. On a physical GPU, run the command below for each preset and repeat against the previous build's High preset. Keep the display, power mode and browser fixed. Compare medians over three runs, p95 frame time, draw calls and triangles. Check the saved pictures for bright edges, weapon shimmer, reflection bleed and distant detail changes.
3. With Dynamic enabled and the performance overlay on, repeat a minute of sustained fire and boss attacks. Target 60 FPS desktop, 30 FPS on constrained devices, a desktop GPU median below 14 ms, and no recurring frames above 50 ms. Record the actual resolution alongside timings. These are acceptance targets pending hardware measurements.

```sh
node tools/performance/gpu-bench.mjs --quality high --size 1920x1080 \
  --areas artery,lungs,heart --views ahead,floor,crowd,boss --frames 120 --out /tmp/ip-high
```

For a separate combat run add `--fight` to advance the simulation and trigger periodic explosions. Keep the same frame count across runs. The benchmark measures the world renderer without the canvas HUD or the game's frame limiter.

The JSON report includes frame intervals in milliseconds (`gap`, `gap95`, `gap99`), average FPS from animation frame timestamps, and a count of intervals over 50 ms. GPU timing fields are null when timer queries are unavailable or invalid. Use `--wall` for a separate synchronized wall-clock check. Use the in-game performance overlay for HUD and interface time.
