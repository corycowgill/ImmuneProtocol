# Immune Protocol development guide

How to run, test, profile, publish and extend the game, and how its assets are built. For how the game plays, see the [player guide](player-guide.md).

- [Run locally](#run-locally)
- [Tests, checks and benchmarks](#tests-checks-and-benchmarks)
- [Debug and profiling pages](#debug-and-profiling-pages)
- [Architecture](#architecture)
- [Gameplay systems](#gameplay-systems)
- [Online co-op server](#online-co-op-server)
- [Saves and operator profiles](#saves-and-operator-profiles)
- [Loading, memory and performance](#loading-memory-and-performance)
- [Rendering and arena dressing](#rendering-and-arena-dressing)
- [Asset pipelines](#asset-pipelines)
- [Localization](#localization)
- [Publish updates](#publish-updates)
- [How it was built](#how-it-was-built)
- [Further docs](#further-docs)

## Run locally

You'll need Node.js with npm, Python 3 on your `PATH` as `python`, and a browser that supports WebGL 2. From the repository root:

```sh
npm run dev
```

Open [http://127.0.0.1:8017](http://127.0.0.1:8017). The command serves `dist/` with Python's static file server. Three.js and the game assets are included, so there's no dependency install or build step. For a deployment, serve `dist/` from a static host. A recorded demo is available at [/demo/](http://127.0.0.1:8017/demo/) while the local server is running. Open the game with `?nointro` to skip the studio intro.

To run the co-op server instead, see [Online co-op server](#online-co-op-server).

## Tests, checks and benchmarks

| Command | What it does |
| --- | --- |
| `npm run check` | Checks the game, intro, server and tool scripts for JavaScript syntax errors. |
| `npm test` | Runs every `server/*.test.mjs` suite. |
| `npm run test:coop` | Exercises the server with two- and three-player WebSocket clients, plus checkpoints, bosses, field objectives, suits, enemies and weapons. It also checks that every species has a model, animation targets, a portrait, a guide entry and at least one mission. |
| `npm run test:ai` | Deterministic tactical AI behavior tests. |
| `npm run benchmark:ai` | Ten-arena CPU benchmark for the tactical AI. |
| `npm run test:encounters` / `npm run benchmark:encounters` | Encounter pattern regressions and benchmark. |
| `npm run test:bosses` / `npm run benchmark:bosses` | Boss regressions and benchmark. |
| `npm run test:rogue-bot` | Rogue Bot checks. `node --test server/crawler.test.mjs` runs the Crawler's. |
| `npm run test:achievements` | Achievement rules against the real simulation. |
| `npm run test:companions` | Companion choice, per-suit turrets, drone following, stationing and mending, co-op snapshots and checkpoints. |
| `npm run test:endless` | Endless wave growth, boss waves, scaling, the field cap and saved records. |
| `node --test server/profiles.test.mjs` | Operator profile migration, isolation, naming, deletion and recovery. |
| `npm run test:render` | Resource reuse, reset and render-scale regression tests. |
| `npm run balance` | Plays every mission headlessly with two scripted strategies on each difficulty (see below). |
| `npm run verify:loading` | Serves a browser report that exercises every arena and weapon (see [Loading](#loading-memory-and-performance)). |

`npm run balance -- --companion drone` plays with the medic drone instead of the turret (the bot never stations it). For experiments without editing the game, `BALANCE_REPAIR=11` sets the sealer's tissue per pulse and `BALANCE_DRONE=1,1` the drone's suit and tissue mending per second. The bot also reports how many of its losses were to its suit failing.

`npm run balance` uses two strategies. Both play the way a careful player would: they take cover from organ hazards once warned (onto raised ground high enough to clear acid, contractions and squeezes, or out of the exhale and resonance zones), sidestep boss charges, back out of telegraphed slams, get a pillar between themselves and the Screamer's pulse, shoot the Rogue Macrophage to break its pull, bash a Grip Phage off, and walk round a tissue node to reach a pathogen hidden behind it. Without that, the bot used to lose most organ missions to hazards it never dodged. `BALANCE_WHY=1` adds a breakdown of where each mission's suit and tissue damage came from. The measured curve behind the per-mission tuning in `difficulty.mjs` is in [`tools/performance/difficulty-curve.txt`](../tools/performance/difficulty-curve.txt). The anchor guards the weakest node. The rover runs to the node under the most pressure and switches targets when Shellbacks block its shots. `--hands good|average|novice` (default `stock`) puts human limits on either strategy: turning speed, reaction time, an unsteady aim, a target chosen by what is in view, late or missed dodges. `--boosts random` takes a card at random at each offer, as someone still learning them would; `--boosts none` takes none, and the name of a card (`--boosts lysozyme`) holds that one from the start, to weigh it by itself. A bot that holds Lysozyme dash dashes through pathogens that crowd it, and one with Complement cascade mends while they are at the tissue. `--tries 3` goes on after a loss as a player does, from the wave it was lost in, and prints how many runs were won by the first, second and third try. `--seed 1` makes the runs repeat, and `--json` prints one line per run. The script prints win rates and the lowest tissue integrity per run, and exits with an error if a mission is never won on some difficulty. Narrow it with `npm run balance -- --difficulty hard --trials 20 stomach colon`. The bot is [`tools/balance/balance-bot.mjs`](../tools/balance/balance-bot.mjs); its decisions are in [`bot-policy.mjs`](../tools/balance/bot-policy.mjs), which the soak page shares.

## Debug and profiling pages

`npm run profile` starts the local performance server and prints its address (by default `http://127.0.0.1:8027`). These pages are served only by that server:

| Page | Shows |
| --- | --- |
| `/__profile` | Per-arena draw calls, triangles and CPU time. |
| `/__overview` | A top-down plan of every arena with its nodes, inlets, obstacles and hazard zone. |
| `/__bosses` | Each boss fight for inspection. |
| `/__deaths` | Each pathogen death animation on demand. |
| `/__hazards?area=stomach&noweapon` | Any arena's hazard in its warning or active state. |
| `/__gpu` | Real GPU time per pass and per draw, and repeatable pictures. Driven by `npm run benchmark:gpu`. |
| `/__look?area=artery` | One arena at High quality on demand, for before-and-after captures. `&fast` skips the loading screen's rehearsal. |
| `/__soak?area=artery` | The balance bot plays a whole mission through the real view and HUD code in about a minute. Reports transforms that are not numbers, pathogens drawn away from themselves, a fight that stalls for a minute, objects that pile up, CPU cost and steps over 50 ms in `window.__soak`. `&prepared` does the loading screen's work first and then reports every shader built in play, and with `&draw=20` every large texture sent in play: each is a freeze the loading screen should have taken. `&boosts` plays with every special boost held. |
| `/__hud` | The real HUD and renderer with selectable combat, boss, hazard, training and objective states. |
| `/__mobile?memory=low` | The mobile loading path on a desktop (via `npm run verify:loading`). This override is ignored on public hosts. |

Check the HUD at 852×393 and 667×375 landscape, 393×852 portrait, and 1280×720 desktop. Touch targets should remain at least 44×44 CSS pixels.

In game, press **F3** during play for the AI decision and telemetry overlay; **Shift+F3** cycles visual layers. On `localhost`, `window.__achievements` exposes the achievement tracker and toast queue for testing (for example `__achievements.achievements.unlock('fever-pitch')`).

## Architecture

Solo missions run in the browser. The controller collects input, advances the simulation on each frame, then uses the resulting state to draw the arena, update the HUD, and play audio. During online co-op, the controller sends input to the Node server, which runs the authoritative simulation at 30 ticks per second. The browser predicts local movement and interpolates state updates for other actors. Other suits, pathogens and projectiles are drawn 100 ms behind the newest state (`INTERPOLATION_DELAY_MS` in [`coop-client.mjs`](../dist/coop-client.mjs)), blended by server tick between the buffered snapshots either side, so a late or lost packet does not make them stutter. Hitscan shots are predicted: the flash, tracer, recoil, sound and magazine count happen on the frame you fire, and the server's copy of each shot comes back marked `echo`, which keeps its hit and crit (hit marker, haptics, achievements) but is not drawn or heard again. Rockets are left to the server. Each input packet carries the tick the screen was showing (`view`), and the server traces that suit's hitscan shots against where the pathogens stood then (`REWIND` in [`coop-simulation.mjs`](../dist/coop-simulation.mjs), at most 8 ticks back).

```mermaid
flowchart LR
    Input["Keyboard, mouse, touch"] --> Game["game.mjs · browser controller"]
    Game -->|input and elapsed time| Sim["simulation.mjs · gameplay rules"]
    Sim -->|state and events| Game
    Game -->|state and events| World["world.mjs · Three.js renderer"]
    Game --> HUD["Canvas UI · shared screen models"]
    Game -->|audio cues| Audio["audio.mjs · Web Audio"]
    World --> Canvas["WebGL 2 canvas"]
```

| File | Responsibility |
| --- | --- |
| [`dist/index.html`](../dist/index.html), [`dist/styles.css`](../dist/styles.css) | Browser shell and nonvisual compatibility controls for the existing screen controllers. |
| [`dist/game.mjs`](../dist/game.mjs) | The game loop and screen flow: startup, deploying and retrying missions, pause, the mission report, the campaign, Free Mode, settings and the co-op lobby. |
| [`dist/session.mjs`](../dist/session.mjs) | The live state the modules below share (the world, the running mission, pause and co-op flags, HUD feedback timers). An imported variable is read-only, so anything one module changes and another reads lives here. |
| [`dist/hud.mjs`](../dist/hud.mjs), [`dist/field-events.mjs`](../dist/field-events.mjs) | Writing the combat HUD's values and world markers to [`dist/hud-feed.mjs`](../dist/hud-feed.mjs) each frame; reacting to each step with sounds, announcements and hit feedback. |
| [`dist/ui-combat.mjs`](../dist/ui-combat.mjs), [`dist/hud-layout.mjs`](../dist/hud-layout.mjs) | Laying out the combat HUD for the window, touch controls and safe areas; the one placement pass that keeps world labels and edge tags off each other and off the panels. |
| [`dist/ui-core.mjs`](../dist/ui-core.mjs), [`dist/ui-screens.mjs`](../dist/ui-screens.mjs), [`dist/ui-renderer.mjs`](../dist/ui-renderer.mjs) | Portable UI layout/input, plain screen definitions and canvas drawing. |
| [`dist/ui-browser.mjs`](../dist/ui-browser.mjs), [`dist/ui-bindings.mjs`](../dist/ui-bindings.mjs) | Browser host, accessibility and text entry, plus the compatibility adapter for existing screen controllers. |
| [`dist/controls.mjs`](../dist/controls.mjs) | Keyboard, mouse with pointer lock, touch controls and gamepads. Listeners record held and tapped input in `controls` for the game loop. |
| [`dist/press-memory.mjs`](../dist/press-memory.mjs) | A press made up to 0.15 s before the suit can act on it is kept and answered once, on every kind of control, alone and in co-op. |
| [`dist/time-warp.mjs`](../dist/time-warp.mjs) | When solo play slows down (a perfect dodge, a bash, a wave's last kill), and which kill counts as that. |
| [`dist/armory-menu.mjs`](../dist/armory-menu.mjs), [`dist/armory-screen.mjs`](../dist/armory-screen.mjs) | Opening the armory, the turning weapon on the bench, and its Weapons, Gunsmith and Customize tabs. |
| [`dist/dom.mjs`](../dist/dom.mjs), [`dist/settings-store.mjs`](../dist/settings-store.mjs), [`dist/mission-text.mjs`](../dist/mission-text.mjs) | DOM helpers; settings and progress saved in the browser (campaign checkpoint, unlocks, best score, training, settings), with progress kept under the active operator profile; mission names and campaign order. |
| [`dist/simulation.mjs`](../dist/simulation.mjs) | Movement, shooting, lane and node targeting, turret behavior, wave progression, scoring, and repair. It runs independently of the DOM and Three.js. |
| [`dist/score.mjs`](../dist/score.mjs), [`dist/mission-report.mjs`](../dist/mission-report.mjs) | The chain of kills, what a mission is graded on and by which lines, saved best grades, and the ledger of late harm that names what a mission was lost to; the words of both for the report. |
| [`dist/tactical-ai.mjs`](../dist/tactical-ai.mjs), [`dist/ai-profiles.mjs`](../dist/ai-profiles.mjs), [`dist/ai-navigation.mjs`](../dist/ai-navigation.mjs), [`dist/ai-debug.mjs`](../dist/ai-debug.mjs) | Pathogen tactical AI: sensing and memory, per-species profiles, obstacle-aware routes, the pressure director, and the F3 debug overlay. See [tactical-ai.md](tactical-ai.md). |
| [`dist/boosts.mjs`](../dist/boosts.mjs) | The boosts offered at a mission's pauses: the cards, what is offered and what each special does. |
| [`dist/encounters.mjs`](../dist/encounters.mjs) | Encounter patterns and pacing for ordinary waves, and the first mission's surges. See [encounters.md](encounters.md). |
| [`dist/level-bosses.mjs`](../dist/level-bosses.mjs), [`dist/boss-tactics.mjs`](../dist/boss-tactics.mjs), [`dist/boss-telegraphs.mjs`](../dist/boss-telegraphs.mjs) | Boss logic, tactics and windups. See [boss-battles.md](boss-battles.md). |
| [`dist/field-objectives.mjs`](../dist/field-objectives.mjs) | Brood nests and antibody caches. |
| [`dist/endless.mjs`](../dist/endless.mjs) | Endless mode: generated waves, per-wave scaling, boss waves, the field cap and saved records. |
| [`dist/terrain.mjs`](../dist/terrain.mjs), [`dist/terrain-view.mjs`](../dist/terrain-view.mjs) | Raised ground in every arena, and how it is drawn: shapes that swell out of the floor and wear the floor's own material, with tops exactly at the height the simulation uses. |
| [`dist/coop-simulation.mjs`](../dist/coop-simulation.mjs) | Per-suit state and shared wave rules for two or three players. |
| [`server/rooms.mjs`](../server/rooms.mjs), [`dist/coop-client.mjs`](../dist/coop-client.mjs) | Match rooms, WebSocket transport, reconnects, and client-side prediction. |
| [`dist/world.mjs`](../dist/world.mjs) | The renderer and scene: switching arenas and lighting, quality, and drawing each frame. The missions share one renderer. |
| [`dist/arena-scene.mjs`](../dist/arena-scene.mjs), [`dist/arena-textures.mjs`](../dist/arena-textures.mjs) | The shared arena (floor, walls, vessels, atmosphere, the junction and heart chambers, tissue nodes and wounds) and its procedural textures. |
| [`dist/ground-fx.mjs`](../dist/ground-fx.mjs) | Each arena's unique painted ground (colour, contact shadow, tissue blend, wetness and vessel maps) and the floor, wall and canopy shaders: anti-tiled sampling, a height-blended second tissue, varying relief, a film of fluid that fills the hollows, close-range detail, the caustics and the light that comes through the walls (`GROUND` holds each arena's colours). |
| [`dist/infection.mjs`](../dist/infection.mjs), [`dist/infection-field.mjs`](../dist/infection-field.mjs) | The infection that spreads over the ground, up the foot of the walls and over whatever stands there: where its patches are, read from what every suit knows (node integrity, pathogens left, bosses), each arena's disease (`DISEASE`), the shader code that floors, walls and scenery share (`LIFE_GLSL`, `diseased`), the front of light that heals it after a wave, and the painted disc of veins, torn edge and scabs that every patch wears. |
| [`dist/ground-sheet.mjs`](../dist/ground-sheet.mjs), [`dist/ground-growth.mjs`](../dist/ground-growth.mjs) | The floor as it is drawn (its exact height, colour and wetness anywhere) for the dressing and hazards that must meet it; and the shapes and material that make small pieces, and the larger low forms (`colony`, one relief per tissue), grow out of it. |
| [`dist/floor-layout.mjs`](../dist/floor-layout.mjs) | How each arena's floor is composed: the paths kept clear between the start and the tissue nodes, and the sites beside them where the larger forms grow. The painted ground and the dressing both read it. |
| [`dist/post-fx.mjs`](../dist/post-fx.mjs), [`dist/surface-fx.mjs`](../dist/surface-fx.mjs) | The finishing pipeline (Medium and above) and wet-tissue surfaces: HDR rendering, ambient occlusion and drifting ground mist from the depth buffer, wet-ground reflections, a lens blur for staged shots (play is sharp; only the farthest fibres are softened by less than a pixel, or they would crawl), mip-chain bloom, edge antialiasing, a film-like tone curve, an exposure and colour grade per arena (`LOOKS`), vignette, a faint lens fringe and film grain; animated caustics on every floor and a translucent rim glow on walls and canopy. |
| [`dist/world-preparation.mjs`](../dist/world-preparation.mjs) | What a mission needs and its rehearsal: models, texture uploads, shader compiles and drawn frames, so nothing stalls once it starts. |
| [`dist/game-loading.mjs`](../dist/game-loading.mjs), [`dist/background-work.mjs`](../dist/background-work.mjs) | What loads when: the next mission behind the menu, a briefing or a report, then the armory and the rest, one job at a time and never during play. |
| [`dist/pathogen-views.mjs`](../dist/pathogen-views.mjs), [`dist/weapon-view.mjs`](../dist/weapon-view.mjs) | Posing every pathogen, nest and boss from the simulation; and the first-person weapon, repair tool, shots and tracers. |
| [`dist/wounds.mjs`](../dist/wounds.mjs) | The holes shots tear in bodies, drawn by the bodies' own materials. |
| [`dist/shot-fx.mjs`](../dist/shot-fx.mjs) | The layered muzzle flash, spent cases, barrel smoke, the ribbon batch that draws tracers, sparks and stun lightning, and the holographic reticle in reflex and red-dot sights. |
| [`dist/impact-fx.mjs`](../dist/impact-fx.mjs), [`dist/death-fx.mjs`](../dist/death-fx.mjs) | Bullet holes, hit sprays and the charred ground under a blast (laid over the floor's own shape); per-species death animations with pooled debris and puddles, and what the shotgun, the sniper, a blast, the rifle butt and a stun charge make of them. |
| [`dist/organs.mjs`](../dist/organs.mjs) | Mission data for the seven organ missions, including node coordinates, spawn inlets, solid obstacles, wave compositions, and hazard timings. |
| [`dist/organ-world.mjs`](../dist/organ-world.mjs) | Procedural anatomy and organ-specific materials. |
| [`dist/hazard-fx.mjs`](../dist/hazard-fx.mjs) | The organ hazard effects: the exhale's gale, the rising acid pool, the gut's pressure-wave crests, the macrophage's digestive zone, the inner ear's cymatic resonance and the brain's lightning, each with a warning curtain. |
| [`dist/level-props.mjs`](../dist/level-props.mjs) | Set dressing and ambient VFX: red-blood-cell rivers, neutrophil patrols that engulf bacteria, the villus forest, the colon microbiome, the lymph-node macrophage, the firing neural web, obstacle props, the ear's tectorial membrane, and light shafts. Also the shapes everything is built from: `strand`, `lumpySphere` and `mergeGeometries` (below). |
| [`dist/landmarks.mjs`](../dist/landmarks.mjs) | Each arena's headline pieces: nerve and capillary networks with travelling pulses, breathing bronchioles, acid vents, jellyfish, bacteriophages and glowing toadstools, germinal glass cells, crystal clusters, the cochlea, giant neurons; and the glass, crystal, floor-glow and mist materials they share. |
| [`dist/level-details.mjs`](../dist/level-details.mjs) | Close-up dressing layered on it: red-cell drifts, platelets and fibrin; alveoli, cilia, mucus and surfactant bubbles; gastric pits, mucus and acid bubbles; Peyer's patches; biofilm mats and gas; lymphocytes and a reticular web; hair-cell bundles, otoconia and cochlear coils; astrocytes, myelinated axons and vesicles. |
| [`dist/bio-textures.mjs`](../dist/bio-textures.mjs) | Tileable red cell, mucosa, biofilm, neural, and leukocyte surface maps generated at load time. |
| [`dist/level-hud.mjs`](../dist/level-hud.mjs) | The deployment screen's difficulty picker and the mission summaries. |
| [`dist/difficulty.mjs`](../dist/difficulty.mjs) | Easy, Medium, and Hard settings, their menu descriptions, per-mission exceptions, and the rules that reshape a solo mission's waves when it starts. [`tools/balance/balance-bot.mjs`](../tools/balance/balance-bot.mjs) checks that every mission stays winnable. |
| [`dist/brain-boss.mjs`](../dist/brain-boss.mjs), [`dist/mega-virus.mjs`](../dist/mega-virus.mjs) | The finale's phase rules, physical shot gates, and connected 3D creature. |
| [`dist/carbine.mjs`](../dist/carbine.mjs) | The 3D carbine, the materials and surface textures every weapon is built from (`kitMaterials`), the open reflex sights and scopes, and the jointed gloves drawn until a suit's own hands have loaded. |
| [`dist/weapon-mods.mjs`](../dist/weapon-mods.mjs), [`dist/armory-art.mjs`](../dist/armory-art.mjs) | The five weapons, their parts, stickers and charms, the two-weapon loadout and its saved-build validation, and armory images rendered from the same 3D parts used in combat. |
| [`dist/arsenal-models.mjs`](../dist/arsenal-models.mjs), [`dist/arsenal-ui.mjs`](../dist/arsenal-ui.mjs) | 3D models for the sniper rifle, shotgun, rocket launcher, and pistol with every part variant, receiver stickers and swinging charms; the weapon strip, spread crosshair, scope overlay, swap controls, and armory loadout picker. |
| [`dist/explosions.mjs`](../dist/explosions.mjs) | Rocket flights with smoke trails, and layered explosions: a white-hot core, a fireball that burns down to soot, smoke lit from inside, sparks, dust, thrown tissue, a ground shockwave, light and camera shake. |
| [`dist/fx-sprites.mjs`](../dist/fx-sprites.mjs) | The one instanced draw behind every soft effect (fire, smoke, dust, mist, glows): noise-eroded puffs, sorted back to front, lit by the arena and the nearest blast. |
| [`dist/repair-tool.mjs`](../dist/repair-tool.mjs) | The 3D tissue sealer, held in the suit's own hands, that replaces the carbine while the player repairs the wound, with the guns' cosmetics (`setBuild`). |
| [`dist/artery-mouth.mjs`](../dist/artery-mouth.mjs) | The far end of the artery: the great mouth its blood pours from. Folded lips grown out of the chamber's wall, three leaflets that open on the beat, the lit passage behind them, the light it throws into the haze and the stream over the player's head. Its place and shape are in `artery-vessels.mjs`; it says what a shot there hits (`at`), and `openWall` cuts the shared chamber wall away for it. |
| [`dist/heart-chamber.mjs`](../dist/heart-chamber.mjs) | The Heart Valve layout: the four valves, their beat, wounds, colony spots and solid footprints, and the sleeve ray test the simulation uses for shots. |
| [`dist/heart-valve.mjs`](../dist/heart-valve.mjs) | The four moving valves: sleeves, leaflets, throat lights and blood cells. The scene follows the same timing as the simulation's shot and repair windows. |
| [`dist/turret.mjs`](../dist/turret.mjs) | The 3D auto-turret with its aiming mount, deployment animation, and recoil. The world keeps one per possible squad member. |
| [`dist/companions.mjs`](../dist/companions.mjs) | The medic drone's rules: following, stationing, choosing whom to mend, mending, the calm rule and Inner Ear jamming. Turrets stay in `simulation.mjs`, now owned per suit. |
| [`dist/drone.mjs`](../dist/drone.mjs) | The drone as drawn: its Blender model in the weapon kit's materials, cosmetics, hover, banking, rotors and the mending beam. |
| [`dist/nanonaut.mjs`](../dist/nanonaut.mjs), [`dist/nanonaut-view.mjs`](../dist/nanonaut-view.mjs) | The Nanonaut: its carbine, humanoid hitbox and soldier tactics; its skinned model, layered animation, aim correction and death. See [nanonaut.md](nanonaut.md). |
| [`dist/rogue-bot.mjs`](../dist/rogue-bot.mjs) | Rogue Bot and Crawler laser rules (`CRAWLER_LASER` holds the Crawler's). See [rogue-bot.md](rogue-bot.md). |
| [`dist/profiles.mjs`](../dist/profiles.mjs), [`dist/profile-system.mjs`](../dist/profile-system.mjs) | Operator profiles: the per-player save namespace, migration and recovery; the title-screen chip, Operators screen and startup prompt. |
| [`dist/achievements.mjs`](../dist/achievements.mjs), [`dist/achievement-ui.mjs`](../dist/achievement-ui.mjs), [`dist/achievement-system.mjs`](../dist/achievement-system.mjs) | Achievement definitions and rules fed by simulation events; the unlock toast and Achievements screen models; saved progress, chime and menu wiring. |
| [`dist/audio.mjs`](../dist/audio.mjs) | Mixes original [sound effects](../dist/assets/sfx) and two synchronized [soundtrack loops](../dist/assets/music), and synthesizes the death sounds. Sounds pan with their position relative to the player, dull with distance and ring in the arena's own room. |

### Canvas interface

All screens use a shared canvas interface, including menus, armory, guide, co-op, combat, pause, loading and mission reports. Game panes handle scrolling, selectors and focus without browser page scrolling or native select menus. Native text entry is retained for callsigns, room codes and invite links. The reusable models, layout, input and rendering boundaries are documented in [Canvas game interface](canvas-ui.md).

The interface shares bundled typography, vector icons and consistent dark panels. Desktop briefing/setup and specimen/intel workspaces become persistent content tabs on phones; quick settings, upgrade rewards and extraction risk stay within reach. Full mission details and build statistics open focused panels. Desktop pixel density and the mobile-only asset policy are preserved.

Phones use a compact HUD in landscape and portrait. Healthy node markers stay subtle; damaged nodes, blocked airways, boss attacks and laser locks keep their guidance. Desktop keeps the full HUD, drawn at the same share of the view on larger monitors. World labels go through `placeLabels` in [`hud-layout.mjs`](../dist/hud-layout.mjs), most important first: each finds free room near its target clear of the panels, touch buttons, crosshair and other labels, and one with no room keeps only its pin. `server/ui-core.test.mjs` lays the HUD out at six window sizes and fails when any two parts overlap, so give a new readout a place there.

**HUD data without the page.** The game writes plain data to `hud-feed.mjs` each frame and the canvas reads it directly, so the interface carries over to platforms with no DOM. The hidden page keeps only what a menu, key or co-op message acts on: the pause, mute, supply and touch buttons, the turret line, the weapon strip and the co-op status (`combat()` in `ui-bindings.mjs`). The motion tracker works this way: `radar.mjs` turns the simulation into contacts relative to the suit, `hud.mjs` writes them to the feed, `ui-combat.mjs` places the tracker and `ui-renderer.mjs` draws it.

## Gameplay systems

**Grip Phage and elites.** `grip-phage.mjs` holds the Grip Phage's cling: a virus-behaviour pounce that, landing on a suit, switches to a `cling` action that pins it to the visor, drains the suit through `damageTarget` (so difficulty scaling and dodges apply) and slows it; `abilities.mjs` interrupts tear it off. `elites.mjs` chooses elites at spawn from a hash of the run's seed, wave and spawn index (so solo, co-op and tests agree) and applies their health, damage, speed, cooldown and score changes; the simulation reads `speedScale`, `damageScale`, `cooldownScale`, `scoreScale` and `elite`, and co-op snapshots carry them unchanged. `pathogen-views.mjs` dresses elites with a halo, a tinted membrane and a floating glyph.

**Tactical AI.** Pathogens use local tactical AI: sight and hearing, fading memories, obstacle-aware routes, distinct biological profiles and nearby colony coordination. A pressure director spaces ordinary attacks while preserving the authored waves and bosses. See [the tactical AI architecture and validation](tactical-ai.md).

**Encounters.** Ordinary waves are built from six encounter patterns using existing enemies. Fresh deployments vary the mix, while wave-checkpoint retries preserve the encounter seed. Scripted objectives keep their own arrival systems. See [encounter patterns, pacing and validation](encounters.md).

**Bosses.** The logic is in [`dist/level-bosses.mjs`](../dist/level-bosses.mjs). Major attacks leave fewer simultaneous attack slots for minions. See the [boss logic review, encounter changes and validation](boss-battles.md).

**Boosts.** `dist/boosts.mjs` holds the cards, their numbers (`BOOST_POWER`) and what they do; the simulation calls it from hits, kills, reloads, dashes and repair pulses. `Simulation.openBoosts` deals three cards to every suit at a wave's end and, in the junction and the heart, before the fight starts, holding their clocks until the cards close (the stomach's intake waits for them the same way). `takeBoost(id, suit)` is the only way to hold one; co-op clients send `{ type: 'boost', id }` and the server applies it to the sender's suit. Offers and boosts are in the snapshot and boosts are in checkpoints; unknown ids in either are dropped. What shows is an event (`type: 'boost'`, stage `take` or `trigger`) that the view, the sounds and the HUD marks read. `new Simulation(area, { boosts: false })` leaves them out, and practice against one boss always does.

**Grades.** The simulation keeps a small `tally` (shots, hits, the lowest any node fell to, retries or suits down, and when a mission was secured) and each suit's `bestChain`; both are in checkpoints, and an older checkpoint without them starts them afresh. `gradeMission` in `dist/score.mjs` turns them into five parts and a letter, against a par per arena (`PAR`) measured with the balance bot's `good` hands. After changing a mission or a weapon, run `npm run balance -- --difficulty medium --hands good --boosts random --json <arena>` and compare with the grade table in [`difficulty-curve.txt`](../tools/performance/difficulty-curve.txt). In co-op the tally is sent only with the winning snapshot, and each room's results carry the letter. Best grades are saved per arena and difficulty under `immune-protocol.mission-grades`; anything there that cannot be read is dropped.

**What a mission was lost to.** Every hit on a suit or a node goes into a ledger of the last ten seconds (`noteHarm`); when the mission is lost, `causeOfLoss` names whoever did most of it to what fell. `downfallReport` finds its name, portrait and advice: the disease guide's for a pathogen (`COUNSEL` says which sentence of its tactics), a boss's own hint, or the organ's instruction for its hazard. The result is a plain id in the snapshot (`downfall`), so a client that does not know it shows the ordinary report.

**Wave scale.** Every wave fields five times the pathogens it was first written with, three times in the first mission (`FIRST_MISSION_SCALE`). Every arena is a third larger in each direction than it was first laid out (110 × 154 m), and suits move about 20% faster to match.

**Endless mode.** [`dist/endless.mjs`](../dist/endless.mjs) wraps a freshly constructed solo `Simulation` the way `applyDifficulty` does, before `start()`, so the simulation knows nothing about it. It keeps the roster one generated wave ahead of play, which lets the difficulty wrapper reshape generated waves like authored ones, and keeps `waves` above `wave` so no wave is ever final. Wave *n* repeats an authored template (the arena's waves in order, then cycling through the harder second half) to `1 + 0.12(n − 1)` times its length, never fewer than three more pathogens than the wave before; the cadence shrinks by 3.5% a wave down to half; `createEnemy`, `damageNode` and suit hits in `damageTarget` scale by +5% health and +3% damage a wave. Every fifth wave calls `spawnLevelBoss` once its roster is out, adding 25% boss health per return. `captureCheckpoint` returns `null`, and `spawn` defers arrivals past 80 living pathogens into a backlog that keeps each arrival's spawn slot. All tuning lives in `ENDLESS_RULES`. Records are saved per operator under `immune-protocol.endless-records`.

**Nano companions.** A loadout's `arsenal.companion` is `turret` or `drone`, with `arsenal.turret` and `arsenal.drone` builds and `arsenal.sealer` cosmetics (`weapon-mods.mjs`: `DRONE_BASE`, `DRONE_SLOTS`, `droneStats`, `SEALER_BASE`). Each suit owns its `turret`, `turretCharges` and `drone`; in solo the suit is the `Simulation` itself, so `sim.turret` works as before, and `sim.turrets` / `sim.drones` list every one. `useCompanion(suit)` places a turret or stations / recalls a drone. Co-op snapshots send the player's own `turret`, `drone` and `companion`, plus every `turrets` and `drones` entry for drawing; wave checkpoints keep each suit's turret and its build. Balance: the drone mends suits at 2 points a second (doubled from 1, which played as underpowered) and tissue at 1, and a suit only after 2 seconds without losing health (`DRONE_RULES.calm`). On Medium with 8 trials per mission and strategy, the bot won 60 of 160 with the turret and 72 with the drone (79 without the calm rule); the sealer at 11, 13 and 15 per pulse won 63, 60 and 62, so it was left at 13.

**Raised ground** is defined in [`dist/terrain.mjs`](../dist/terrain.mjs).

**Achievements.** The rules are in [`dist/achievements.mjs`](../dist/achievements.mjs) with no DOM or rendering, so `node --test server/achievements.test.mjs` checks them against the real simulation. [`dist/achievement-ui.mjs`](../dist/achievement-ui.mjs) holds the toast timeline and the screen model, the canvas renderer draws both, and [`dist/achievement-system.mjs`](../dist/achievement-system.mjs) wires storage, sound and menus. Progress is batched to storage every few seconds during play and at the end of each mission.

**Disease guide.** Stats and mission lists come straight from the simulation.

## Online co-op server

To test locally with two or three browser windows, run these commands from the repository root with Node 22 and npm. Open the resulting game at [http://127.0.0.1:8017](http://127.0.0.1:8017) and share its invite between the windows.

```sh
npm ci
```

```sh
npm run serve:coop
```

The server runs the shared simulation on a fixed tick (30 per second), validates player input, and sends the result for each client to draw in Three.js. The tick is a fixed step on a high-resolution clock that makes up late ticks, not a bare `setInterval`, which runs at about 21 Hz on Windows. Each player's input packets wait in a queue and run one per tick, exactly as the client predicted them, and the ack names the packet that ran. With nothing waiting, the suit holds still for that tick rather than repeating its last input. When the server's copy still disagrees with the client's prediction, `CoopClient.correct` blends the difference out over a few frames. Ticks that overrun their slot are logged once a minute as `Co-op server: … slow ticks`. Rooms live in the running server's memory. The `/healthz` endpoint responds when the game server is ready. Run `npm run test:coop` to exercise it with two- and three-player WebSocket clients.

State packets are kept small. `snapshotFor` in [`coop-simulation.mjs`](../dist/coop-simulation.mjs) leaves out enemy fields that only the server's AI uses (`SERVER_ONLY_ENEMY`) and sends only the parts of a Nanonaut's `soldier` state that its rig is posed from. If a view, HUD or prediction needs a new enemy field, make sure it isn't in that list. `roundedState` in [`rooms.mjs`](../server/rooms.mjs) rounds numbers to three decimals, except the local suit, its dash state and the clock, which the client predicts from. The WebSocket keeps its compression window between messages, so the parts of a packet that repeat the previous one cost almost nothing. A typical packet is about 1.7 KB on the wire. A snapshot goes out every tick (30 a second): about 7 KB/s per player early in a wave and about 50 KB/s with around 45 pathogens alive. A client that falls eight unsent packets behind is sent no more until it catches up; its events are held for the next packet, so nothing is missed, and only one that stays behind for six seconds of play is dropped. After a gap (an open menu, a hidden tab, a stall) `takeEvents` in [`coop-client.mjs`](../dist/coop-client.mjs) hands events more than 0.4 s old over as `missed`: `applyEvents` counts them for achievements and still announces what lasts, but plays none of their sounds and effects.

### Host online co-op on Render

1. Open [Deploy Immune Protocol to Render](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2Fcorycowgill%2FImmuneProtocol) and sign in. If asked to connect GitHub, grant Render access to the `ImmuneProtocol` repository.
2. Review the Blueprint and deploy the **immune-protocol-coop** web service. [render.yaml](../render.yaml) specifies Node 22 through `package.json`, the Free plan in Ohio, branch `main`, and the build and startup commands.
3. Wait for the service to show **Live**. Players can open its `.onrender.com` game URL, or stay on GitHub Pages: there the game downloads from Pages and only the co-op connection goes to Render. Invite links point at the site the host is playing on.

The game's files and the co-op server don't have to share a host. The game on GitHub Pages, on any Render site or on any other static host downloads from that host and opens only its co-op WebSocket to the server. Pushing to `main` deploys both: [pages.yml](../.github/workflows/pages.yml) publishes `dist/` to GitHub Pages, and Render redeploys the web service on every commit (`autoDeployTrigger: commit` in [render.yaml](../render.yaml)).

- **Which server a page uses.** `findCoopServer` in [coop-client.mjs](../dist/coop-client.mjs) tries the page's own host first, so a page served by the co-op server plays there. Otherwise it uses `PUBLIC_COOP_ORIGIN`. A copy hosted elsewhere can name a different server with `<meta name="immune-coop-server" content="https://…">` in `index.html`. A page on `localhost` never falls back to the public server.
- **Which sites the server lets in.** Its own pages, `GAME_ORIGINS` in [server/index.mjs](../server/index.mjs) (GitHub Pages and any `https://*.onrender.com` site), and the `COOP_ALLOWED_ORIGINS` environment variable. That variable is comma-separated: an origin, a bare host, a wildcard such as `https://*.example.com`, or `*` for every site.
- **Co-op only.** Set `COOP_SERVE_GAME=false` on the Render service to stop it serving the game. Browsers that open it are redirected to `COOP_CLIENT_URL` (GitHub Pages by default) with any `?room=` invite kept, so the Render service's bandwidth goes to co-op traffic alone.

The Free service can take about a minute to wake after 15 minutes of inactivity. From GitHub Pages, the co-op lab shows "Waking the game server…" and keeps checking for up to 90 seconds. Rooms expire on redeploy or restart. See [Render's Free plan documentation](https://render.com/docs/free).

## Saves and operator profiles

Saves stay in `localStorage`: the operator list is `immune-protocol.profiles`, and each operator's keys are `immune-protocol.profile.<id>.<key>`. If the list is ever damaged, the game rebuilds an operator for every save it still finds. A browser that saved progress before profiles existed moves that save into the first operator, named after its co-op callsign if it had one.

[`dist/profiles.mjs`](../dist/profiles.mjs) holds these rules and [`dist/settings-store.mjs`](../dist/settings-store.mjs) points every progress key at the active operator, so the rest of the game reads and writes its usual keys. `node --test server/profiles.test.mjs` covers migration, isolation, naming, deletion and recovery. Older saved carbine builds carry over into the five-weapon loadout.

## Loading, memory and performance

**Startup.** The menu opens as soon as its own pictures and fonts are in and the browser has a WebGL 2 context. [`dist/game-loading.mjs`](../dist/game-loading.mjs) then makes the likely next mission ready behind it (its models, its arena, a rehearsal of what can happen there), and on desktop the armory, the co-op lab, the other suits and the pathogens of later missions after that, one job at a time. Whatever the player asks for first (a mission, the armory, co-op) goes ahead of the rest and waits only for its own files. `areaModels(area)` in [`dist/world-preparation.mjs`](../dist/world-preparation.mjs) names the pathogens a mission can produce, from the simulation's own tables; `server/mission-models.test.mjs` plays every arena and fails if one arrives that is not in it. A file that cannot be fetched is tried three times, then the loading screen offers to try again. Before the game's code is in, `boot.mjs` (or, while its own modules are still missing, the small script at the end of `index.html`) offers the same: at once for a file that is refused, after 30 seconds in which no file came. Seconds in a background tab or of a sleeping device do not count.

A mission's files are asked for while the World is still being built (the weapons, the suit and the sounds, then the pathogens), and what does not need them is done meanwhile: `prepareGround` lays out the arena, brings out all its lights and gives its shaders to the driver as soon as the World and the weapons are there, and the rehearsal, which starts when the last pathogen is in, finds that done. No light may belong to a pathogen's own model: the light set would then change when the models come, and every shader would be built twice (`renderer.info.programs.length` shows it).

**Mobile.** iPhone, iPad and Android use a smaller memory budget selected before assets begin loading: one model/texture job at a time, model and external textures capped at 512 pixels, and nothing in the background beyond the next mission: other pathogens, the armory's cards, the suits and the co-op lab load when they are first needed. Mobile defaults to Low graphics unless a quality preference was saved: up to 1.6 canvas pixels per CSS pixel with 4× multisampling, begun at 78% of that and moved by the frame rate (`plans.phone`), down to the .87 without multisampling it used to be, and below. The largest canvas a phone has held is saved; if the page dies while trying a larger one, that size is not tried again. Mobile uses a smaller armory preview and avoids multisampled preview buffers. Desktop keeps full-size textures and its rendering settings regardless of reported RAM. See [mobile loading, memory estimates and verification](mobile-loading.md).

**Work behind the menu.** Long work is written as generators that `yield` between pieces ([`dist/background-work.mjs`](../dist/background-work.mjs)): `bitByBit` rests between them so the page stays smooth, `allAtOnce` runs them straight through for tools and tests. `quiet()` waits until no mission is running, and must come before anything that compiles, uploads or unpacks. Number work that needs no page (simplifying models, painting tissue, synthesised sounds) runs in a worker ([`dist/off-thread.mjs`](../dist/off-thread.mjs), [`dist/loading-worker.mjs`](../dist/loading-worker.mjs)).

**The module list.** `dist/index.html` lists every module of a launch as `modulepreload`, so the browser asks for all of them at once. After adding or removing a module run `node tools/performance/module-preload.mjs --write`; a test fails when the list is out of date. What the page's markup waits for (the styles and the studio intro's script) stands before that list, or a slow line shows nothing until all of the code is in; and what `boot.mjs` imports itself stays small, since nothing can be said before that is there (`server/module-preload.test.mjs`).

**Per deployment.** Each deployment, restart and mission transition has its own loading screen, whose bar moves with the bytes of the mission's files and then with its rehearsal. It exercises arena effects and both carried weapons, pre-renders at the selected display resolution and waits for the GPU before releasing control. A mission made ready beforehand (behind the menu, its briefing film or, on desktop, the last mission's report) with the same arena, loadout and settings skips the rehearsal. Behind a report the finished arena is kept as a still picture, since the renderer is already building the next. Solo simulation time starts after this preparation. In co-op the server remains authoritative while each client prepares its graphics.

**Shader preparation.** Programs bake in their render target's tone mapping and colour space and the scene's light counts, so preparation compiles and draws into the target the game actually uses (the post-processing pipeline on High, the screen on Low), and the arena's reflection capture dims the headlamp instead of hiding it. Any other target or light count builds a second set of programs synchronously at draw time, which on Windows (ANGLE/Direct3D) costs seconds per arena. Each loading screen logs its stage timings to the console and keeps the latest in `window.__loadTimings`; `renderer.info.programs.length` (via `?debug`'s `window.__immune.world`) should not grow once a mission is running.

**Pooling.** Combat reuses bounded pools and draws each kind of effect once however many there are: soft sprites, tracers with sparks, spray, lightning, spent cases, debris by shape and puddles are each one instanced or batched draw. Shockwave rings, rockets and torn fragments of a pathogen's own skin are pooled meshes. The game also retains up to twelve idle rigs per pathogen species to reduce repeated allocation and shader setup. At effect-pool saturation only decorative visuals are omitted; combat damage stays in the simulation.

**GPU time.** `npm run benchmark:gpu` measures real GPU milliseconds, pass by pass, in every arena (needs Chrome, a graphics card and `npm ci`). Two rules it taught, both about Windows, where Direct3D compiles the shaders: in a full-screen pass read textures with `textureLod` or `texelFetch`, and take `dFdx`/`dFdy` outside branches. A read that works out its own mip level, inside an `if` or a loop, makes the compiler run that branch on every pixel. See [the GPU review](../tools/performance/README.md#gpu-review--2026-12-11).

**Pathogen detail.** [`dist/mesh-lod.mjs`](../dist/mesh-lod.mjs) simplifies each pathogen model as it loads and draws the coarsest version that is out by less than a pixel where it stands. A scan with a texture seam on nearly every edge cannot be simplified that way, so below 45 pixels it is simplified as one closed surface and each corner takes the nearest texture place. `fuse()` in the same module turns a model built from many parts into one mesh per material (the soldiers' carbine, the turret, the Mega Virus's spikes).

**Pathogen motion and tells.** `pathogen-views.mjs` turns a body toward its travel (`steerBody`; `FRONT` says which way a scan points), drives it back on a spring when it is hit (`reelBody`) and builds the light of a wind-up (`attackHeat`, shown by `showHeat`): each pathogen material has its own `attackHeat` uniform, added along the outline by the rim shader in `enemy-models.mjs`, and one glow sprite per body stands behind it. The same shader (`addPathogenRim`) lights the outline from the side of the arena's back light (`setPathogenRim`) and, past about 6 m, raises a body out of the shade by its own colour and its species' `kin` colour (`ENEMY_MODELS`); a new species needs a `kin` that is not a neighbour's. A new attack needs an entry in `WINDUPS`, a pose in `poseEnemyAttack` and a colour in `ATTACK_GLOW`. The simulation may turn a body, or start a blow, from one step to the next; the drawn one takes a few frames over it (`turnBot`, `FLING`, and `TURN` and `SNAP` in `boss-motion.mjs`) and is on its aim before a warning ends. A body that reaches the eye, or a suit on screen, is drawn pushed out to arm's length along the line to where it stands (`keepArmsLength`), whatever a lunge or a recoil does to it, so the eye never sits inside one and a shot at it still goes through what the simulation tests. A light that belongs to a body (an elite's halo, a wind-up's glow) is a `bodyGlow`: it lies behind the body and thins out toward the floor, which would cut a plain sprite in a line.

**The picture and the frame rate.** `RenderScale` in [`render-scale.mjs`](../dist/render-scale.mjs) decides how much is drawn; [`graphics-presets.mjs`](../dist/graphics-presets.mjs) says what it may do (`plans`). When the frame rate stays below about 58 fps (or the same share of the chosen frame limit) the resolution drops, to 60% per axis at the least, and comes back once there is headroom. A raise that costs frames is undone and retried less and less often. On Automatic a desktop card may also lose detail, in two steps, when its picture stays soft for nine seconds or slow at the lowest resolution: first Medium's pipeline, then close-up tissue, contact shading and small dressing. `World.fadeDetail` takes a second and a half over each, and neither needs a shader that High has not built. A step comes back after a minute at the earliest, and only while nothing is attacking. A quality chosen by hand keeps its detail. Low cannot be a step, since it draws straight to the screen with shaders of its own: a card that is too slow for the last step starts its next visit on it.

**Timing the card.** `World.measureSpeed`, called once at the end of `prepareMission` with the canvas at display size, times the arena behind the loading screen and picks the resolution and step a fight should run at, so nothing has to change in the first minute. Without it (a hidden tab, no `fenceSync`) the governor finds out in play. There `World.watchCard` asks a few times a second whether the card was still at work when the frame was due: a slow processor, a 30 or 50 Hz screen or a battery saver costs no pixels. What held for 20 seconds is saved (`immune-protocol.measured-picture`) and begins the next visit. [`server/render-scale.test.mjs`](../server/render-scale.test.mjs) plays the policy against modelled machines and recorded frame times.

**Sharpening.** The finish pass sharpens by how far the canvas is stretched to the screen (`PostFX.stretch`): nothing at one pixel to one, all of it at 60% and below.

**Installable app and offline cache.** `manifest.webmanifest` (icons in `dist/assets/app/`) makes the game installable full screen in landscape, and `sw.js` caches it. Code and data (the page, modules, styles, translations) come from the server, so a deploy is picked up on the next launch, or, when the page itself cannot be had within four seconds, all from the cache: a launch never runs parts of two deploys. For the same reason the cached code is only replaced as a whole, when the page names its files with the menu up (`offline-copy.mjs`); they are copied from the browser's own cache, and files that only an earlier visit used are asked for again. A launch that loses its connection before that fails, and the next one runs the copy; if the line only goes silent, the worker opens the page again from the copy after eight seconds without an answer. It never does that to a page whose menu has come up. The page of the copy asks for its files with `crossorigin="use-credentials"` (`apart` in `sw.js`): a browser keeps the last page's modules in memory, and would otherwise hand those of the newer deploy to it. For the same reason all code is handed to a page with `cache-control: no-cache` (`askAgain`), or a page opened right after a deploy would run the one before for the ten minutes that GitHub Pages allows. A launch that the four seconds cut off from a new deploy leaves a mark, and the next one waits sixteen, once for each deploy. Nothing is copied when the browser's own cache has another version of a file than the page was sent (`given`): a deploy came out while it loaded. Models, textures, music, sounds and fonts are cache first and rechecked with the server at most once a day; a rebuilt one has a new address (see [Packing a finished file](#packing-a-finished-file)), and its old version is dropped once the new one is in and the cached code asks for it. Story videos and range requests are left to the browser. `boot.mjs` registers the worker after the page loads, and not on `localhost` or `127.0.0.1` unless the URL has `?sw=1`, so local edits are never hidden by a cached module. To drop every cached copy after a change in caching itself, bump the cache names at the top of `sw.js`.

**Verification.** Run `npm run verify:loading`, open the printed local URL, and wait for the browser report to exercise every arena and weapon with combat effects and report preparation time, render CPU time, GPU resource counts and any asset requests after upfront renderer preparation. This synthetic check does not replace long gameplay sessions or GPU profiling. Heavy scenes can still be limited by model complexity, transparency, resolution and hardware; Low graphics remains available in Settings.

## Rendering and arena dressing

Each organ hazard is drawn as its own effect, and every one raises a pulsing curtain around its zone during the warning. The lungs' exhale is a gale of wind streaks, haze and tumbling motes that runs backwards as the lungs draw breath; the stomach's acid seeps up through the lowest ground during the warning, then floods the basin as a clear, glowing liquid that thickens with depth, laps the floor and rings every island with froth, with film domes that swell and burst and toxic vapour, and swirls into the drain when it empties; the gut's contractions and haustral squeezes are wet rolls of ring muscle whose lip leans over its own front, driving bright ridges across the floor ahead of them and throwing chyme; the lymph node's macrophage zone is a wobbling digestive membrane with granules spiralling in; the inner ear's resonance draws shifting cymatic patterns in vibrating dust while sound rings expand from the node; and the brain's overload lights a neural mesh with racing signals, lightning arcs and sparks.

On High quality every frame is finished like a film: the arena is drawn in HDR, creases and contacts are darkened by ambient occlusion, a slow mist drifts through the low ground, glowing tissue, hazards and muzzle flashes bloom and burn out towards white in their hottest part while the glare on wet ground is held back, edges (the weapon's too) are smoothed, and each arena gets its own exposure and colour grade (crimson light over violet-black depths in the bloodstream, amber-green in the stomach, navy and ivory in the lymph node, cold teal in the inner ear, violet and blue in the brain) with a vignette and fine grain. Light ripples across every floor as caustics through the fluid, and walls glow at their edges like translucent tissue. Low quality draws straight to the screen, ungraded, so the mood of an arena has to come from its own lights, tissue colours and fog (`BLOOD` in `world.mjs` for the bloodstream, `PROFILES` in `organ-world.mjs` for the organs: dark walls and haze, a warm key on the floor, cool light in its shadows) and the grade only deepens it. Pathogens and the weapon in hand share one rim light per arena (`RIM_LIGHTS` in `world.mjs`), in a colour neither its lit ground nor its shadow has.

The floors don't read as one repeating tile: each arena paints a unique map across its whole floor as it loads, with branching vessels radiating from the tissue nodes, stains and bruises, worn tracks where pathogens come in from the walls, healed scars along the wall base, contact shadows around every obstacle and node, a dark wet crease round every piece of raised ground, and pools of clear fluid with a crisp shore in the low ground and the tissue's own hollows. The floor shader breaks up the tile, blends in a second tissue surface that settles into the crevices, varies how ridged or smooth the tissue is across the floor, and adds fine detail close to your feet. Conformed decals (vessel clusters, bruises and scars) and drifts of debris against obstacles, nodes and walls finish the ground. The walls, the canopy and each organ's own sculpted walls, folds and lobes get the same treatment, worked out in 3D so nothing has a seam: the tile no longer bands, a second tissue blends in, the colour and relief vary across the surface, vessels climb the walls and spread across the canopy (glowing faintly in the brain and inner ear), wet streaks run down the walls, and the foot of every wall sits in shadow. The walls bulge in tall muscle columns and are lit from within: where the tissue is thin a deep glow in the arena's colour comes through, with the vessels and creases dark against it, so the far side of a chamber has depth. In the three bloodstream arenas the walls are also darker and more violet than the ground, and the ground itself is painted with pools of light round the nodes and the starting point, falling to violet shadow between them (in the heart the glow swells with every beat); their lights and air are in `BLOOD` (`world.mjs`), their glow and pools in `GROUND` (`ground-fx.mjs`) and their grade in `LOOKS` (`post-fx.mjs`).

Every arena has its own key light: `KEY_LIGHT` (`tissue-light.mjs`) gives its side as seen from where the suit starts, its height and its strength. It stands low beyond the first tissue node, so its shine on the wet ground leads there, the fill stands across from it, and the light shafts fall from the same side. Where it stands straight ahead the gun hides its road, so in the artery and the heart the warm lamp stands beside the starting point (`warmAt` in `BLOOD`) and lays a second wet shine on the ground there. Set it with the opening view, the node and the view back to the start all in front of you.

The ground shows who is winning. A patch of infection is one disc of a texture painted once while the first arena loads (`infection-field.mjs`): veins grown like a leaf's, so they branch and taper and never close a loop, how soon the rot arrives at each point (its unevenness is also where tissue holds out longest, as islands inside the patch), and the cracks between its scabs. The veins are stored as a distance and a thickness, not as a picture, so the shader can give them a groove, a raised back and a thread of light at any width. The patches lie on the ground the way its own texture does, rolled out over the sides of raised blocks. At most twelve patches (`SITES`) are live: one round each node, sized by the integrity it has lost, those a wave lays from its openings, which shrink with every pathogen killed, and two that follow a boss. The shaders find out how far each patch is before they read anything, so healthy ground costs a few comparisons, and nothing is drawn for it. Keep the rot dark and its light to thin veins at the edge: pathogens have to stand out against it (the outline of one that stands on rot burns brighter: `rimOnRot` in `enemy-models.mjs`). Keep the arena's own colour in it too, on the ridges and in the islands (`HOLD`: about a third of the ground in view of a node at 40 % still lives): two arenas must be told apart by their dead ground alone. To change an arena's disease, edit its entry in `DISEASE`; the uniforms are shared (`LIFE`), so they can be changed live from the console of a look page.

Every arena is also dressed close up: red-cell drifts and fibrin in the bloodstream, alveoli, cilia and surfactant bubbles in the lungs, gastric pits and acid bubbles in the stomach, Peyer's patches in the small intestine, biofilm mats in the colon, resting lymphocytes in the lymph node, hair-cell bundles and cochlear coils in the inner ear, and astrocytes and myelinated axons in the brain. Whatever stands on the floor (nodules, papillae, granules, platelets, pits, mats) takes the floor's own colour and wetness where it touches it and fades into it, so it looks grown rather than dropped. Each kind is drawn in up to four levels of detail by its size on screen, each bent onto the next before that takes over (`morphing` in `ground-growth.mjs`), so walking up to one never shows a switch, and pieces shrink away as they fall below a couple of pixels, after which they are not drawn at all.

Scenery is built from two shapes in `level-props.mjs`. A `strand` is anything long: a fold, a fibre, a vessel, a limb. It is closed at its ends unless asked not to be (leave an end open only where it is buried), its radius can vary along it, and its texture tiles by the metre, so a long tube never shows one smeared tile. Whatever does not taper to a point must run into something at both ends: `scenery-solid.test.mjs` checks this for the artery's great vessels, whose courses are shared with the simulation (`artery-vessels.mjs`). A strand that must go round something is moved out of its way by `sweepClear` in `landmarks.mjs`, over metres and never on the spot. A `lumpySphere` is anything round: six patches rather than rings of latitude, so nothing pinches at a pole. Its texture is mirrored about its top and its underside, so turn one that is looked at from straight below. Join what never moves with `mergeGeometries`, and put many copies of one shape in an `InstancedMesh` passed through `chunkInstances`, with a coarser `lod` shape if they are small. Glows and shadows laid on the floor use `floorPatch` in `landmarks.mjs`, which follows the floor mesh's own grid: a sheet floating over it shows as a pale band round the foot of whatever stands there. A blended material that is really solid, or that lies on the floor, goes through `leavesCover` in `post-fx.mjs`: High and Ultra take anything else that blends for smoke or glass and leave out the contact shading and the lens blur behind it.

**Impacts and deaths.** Impact marks and effects are in [`dist/impact-fx.mjs`](../dist/impact-fx.mjs). What falls (cases, sparks, debris, bodies) comes down on `World.groundUnder`: the floor, a raised shelf or a low clot. Pathogen hits spray mist out of the wound, fragments on heavy or critical hits, and a splash on the floor or wall behind. A hit that does harm also tears a hole that stays until the body is gone ([`dist/wounds.mjs`](../dist/wounds.mjs), opened by `woundView`): up to six on a body (three on Low), kept in the skin's rest pose as the line of the shot, so they ride along with morphs, bones and level of detail. They are uniforms of the body's own material: no decal and no draw, and a material must be its body's alone. `turnsShot` says what is never torn (a shield, a sealed boss); those throw sparks. Raw flesh must never glow, or it would pass for a weak spot. Every client opens the holes itself from the shared `hit` events, so a squad sees each other's work and one who joins late finds the bodies whole. Deaths are in [`dist/death-fx.mjs`](../dist/death-fx.mjs): crown viruses, phages, splitters, whiptails, rogue cells and blister mortars swell, glow and rupture into chunks and a spreading puddle (the blister splashes wide); spores spin down and burst into a drifting cloud; bacilli, filoviruses, amoebas and Shellbacks drop to the floor, convulse and melt away (the Shellback's armour cracks off first); the Rogue Bot and Crawler short out, spark, tumble and blow apart into metal debris (the Crawler's legs curl in like a dead spider's); brood nests and the Valve Colony burst sac by sac and sag into the floor; a boss convulses through a chain of ruptures, falls if it was airborne, and ends in a large explosion. A tapeworm's segments burst one after another down the chain, and pathogens the Rogue Macrophage devours are dragged in and swallowed.

A small body also dies by what killed it (`BLOWS`). `DeathFX.note` reads that from the events just before the `kill` in the same step (the `shot`, or the `explosion`), so nothing more is sent in co-op, and a kill it cannot explain plays the species' ordinary death. A blow decides whether the body swells first, where its pieces go and how far the body itself is thrown; it never adds skin pieces, which are two draws each, only streaks, smoke and splashes from pools that are one draw however many fly. When many die in one frame only the first few spray in full.

**Sound.** `GameAudio` builds its sound stage once (`buildStage`): a few shared ways to the ear, picked by `wayOf` from how far off a sound is and whether it is behind the player (`heardFrom`). Each has a filter, a direct level and a share for the arena's echo, one convolver whose impulse is worked out by the loading worker (`ROOMS`; Low quality and phones share a third of a second in mono). Threats have ways of their own that take neither level nor treble from them, whatever the distance. Everything but the music and the arena's hum ends in `effectsBus`, so the slider, mute and a pause govern the echo as well. `vitals` runs once a frame for the heartbeat near death. A new sound in the world passes `bus: this.wayOf(event)` to `playSample`; one of the player's own passes `suitWay`.

**Graphics review.** A visual review against an AAA bar catalogues 54 issues across the weapon view, HUD, effects, lighting, environment, pathogens and front end, and records what the following graphics sprint changed: layered HDR muzzle flashes and travelling tracer ribbons, holographic sight reticles, kill and critical hit markers, directional damage, pathogen rim lighting, split-tone grading, redrawn HUD panels, markers, ability tiles and keycaps. See [Graphics review and sprint](graphics-review.md).

## Asset pipelines

Most Blender scripts need Blender 4.2 LTS or newer and `gltfpack` on your `PATH`, or `GLTFPACK` pointing at the `gltfpack` binary or its npm `cli.js` (for example via `npx gltfpack` or `npm i -g gltfpack`).

### Packing a finished file

The suits, the soldier, the weapon bodies, the machines (Rogue Bot, Crawler, Mega Nano Bot) and the drone are packed after they are built:

```sh
npm ci
node tools/assets/repack.mjs [model.glb ...]
```

[`repack.mjs`](../tools/assets/repack.mjs) reorders the vertices, rounds away bits nobody can see (a thirtieth of a millimetre, a twentieth of a degree) and packs the rest with meshopt. It compares the result with what it was given, triangle by triangle and clip by clip, and writes nothing if a name, a material, the skeleton or the shape differs. Attributes stay 32-bit floats. [`compare.mjs`](../tools/assets/compare.mjs) does the same for any two versions of a model. The files as they were before they were packed are in the history at `8e18d66`.

`node tools/assets/sounds.mjs` packs each `.wav` in `dist/assets/sfx/` as `.flac`, with the same samples (needs ffmpeg). The game asks for the `.flac`, and for the `.wav` only in a browser that cannot read it.

The offline cache keeps a file under its address, so a rebuilt file needs a new one: give it a new version in [`asset-versions.mjs`](../dist/asset-versions.mjs), then run `node tools/assets/versions.mjs`, which records what each address stands for. A test fails when a file changed and its address did not, and when a `.flac` was not made from the `.wav` beside it.

### Weapons

The five weapon bodies are hard-surface models built in Blender by `tools/weapons/build_weapons.py`:

```sh
blender -b -P tools/weapons/build_weapons.py -- [weapon ...] [--render]
```

Each one is modeled in the game's own coordinates from sculpted side profiles, extruded cross-sections and lathed parts, with boolean cuts for ports, vents, slots, serrations and engraved roll marks, then bevelled and given weighted normals. Cycles bakes ambient occlusion and a curvature edge-wear mask into a 2K atlas per weapon (`dist/assets/weapons/<weapon>-weathering.webp`), so crevices darken and paint wears to bare metal on the edges in the game. Materials are named after the game's weapon kit roles, so finishes, accents and skins apply to the models, while barrels, muzzles, optics, receivers and magazines stay swappable procedural parts. The startup screen waits for all five models and weathering atlases; if one cannot load, it reports a preparation failure and offers a retry.

### Armory bench

Like the co-op lobby's lab, the Armory bench is modelled in Blender with its lighting baked into one texture (`tools/armory/build_bench.py`, output in `dist/assets/armory/`).

### Pathogens

The pathogens are photoreal 3D scans processed in Blender by `tools/enemies/process.py`. Put the source scans in `tools/enemies/originals/` (they are not committed; `originals/manifest.json` records each file's size and SHA-256), then run:

```sh
blender -b -P tools/enemies/process.py -- [species ...]
```

`tools/enemies/enemies.json` maps each species to its scan and sets its triangle budget, material and motion. For each species the script:

- Welds the scan, removes reconstruction floaters, and scales it to a unit radius.
- Rebuilds a clean surface with a voxel remesh and decimates it to about 14k–24k triangles. Open shells skip the remesh. The Valve Colony, which appears once, keeps a lighter decimation of the scan and its own UVs.
- Bakes 1K albedo, ORM and normal maps from the full scan, with a fine pore bump for micro detail, then darkens crevices with the baked occlusion. The material adds a wet clearcoat. (The files also carry a sheen; `enemy-models.mjs` turns it off, as it veils every colour in white and costs a third of the work of each lamp.)
- Adds morph-target animation: a looping **Idle** clip (Breathe plus three sway targets that make spikes, tendrils, legs and flagella writhe while the body breathes) and a **Clench** target that the game drives from each attack windup.
- Exports `dist/assets/enemies/<species>.glb` and renders a Cycles portrait for the guide to `dist/assets/enemies/portraits/<species>.webp`.

A mission's pathogen models load before it starts (`areaModels`); a missing one keeps the player at the loading screen, which offers to try again.

### Brood nest and bosses

The nest is its own model: a mound of egg sacs bedded in dark tissue, some already torn open, gripping the floor with roots. `tools/enemies/build_nest.py` sculpts it in Blender from metaballs, spheres and tapered curves, and `blender -b -P tools/enemies/process.py -- nest` bakes it into `dist/assets/enemies/nest.glb` like the scanned pathogens.

Each boss is its own model, sculpted in Blender by `tools/enemies/build_bosses.py` with the helpers in `tools/enemies/sculpt.py` and baked by `blender -b -P tools/enemies/process.py -- boss-thrombus` (and so on) the same way. The Thrombus Titan is a dark clot: packed red cells bound by taut fibrin ropes round a hot core. The splits that show the core are painted into the alpha of its zone mask, and `"heat": true` in `enemies.json` bakes them into the blue channel of its ORM map, which no organism uses for metalness. `boss-motion.mjs` drives that heat (`coreHeat`, `dist/enemy-models.mjs`): an ember while the boss is armoured, stoked through a wind-up, and poured out, with a gold beat along the outline, whenever its `damageScale` is above 1. Bosses without a mask glow from their deepest baked occlusion instead.

**Coming in.** A boss's entrance is timed by the simulation (`enemy.arrival`, seconds into it; `null` once it fights) and drawn from it, so co-op needs no more than the snapshot: `entrancePose` in `boss-motion.mjs` holds each body's own way through, `mega-virus.mjs` (`ASSEMBLY`) that of the Mega Virus, timed by its first seal, and `breach-fx.mjs` the hole: one instanced mesh with a shut and an open shape, wearing the arena's own floor (its tissue, its paint and its shape, from `ground-sheet.mjs`; in a roof it follows the roof). Any other pathogen goes through `Simulation.arrive(enemy, way)`, which holds it for `ARRIVAL.time`: `floor`, `mouth` (an opening of the arena, or a boss's body) or `above` (soldiers and machines, moved by the simulation, so their hit volumes fall with them). Use it for anything new that joins a fight; push onto `enemies` directly only what is torn off a body or hatches from one that is seen.

Boss warnings, shockwaves and dust (`dist/boss-fx.mjs`) lie on the drawn floor or on whatever stands on it (`World.groundUnder`), whichever is higher, so a zone climbs a shelf and is not buried in one. They are left off slopes too steep to stand on. A posed boss must stay on the sphere the simulation tests shots against: the Mega Nano Bot's sway is capped (`SWAY` in `dist/boss-motion.mjs`) because its pylons and brain are small targets of their own.

### Rogue Bot and Crawler

The Rogue Bot is an NMD-07 surgical drone built in Blender with worn medical-white ceramic armor, titanium, brass fittings, ducted stabilizers, folded surgical instruments and red compromised optics. It has baked albedo, roughness/metallic, normal and emission maps, subtle servo animation, and cannon recoil. `blender -b -P tools/enemies/build_rogue_bot.py` rebuilds its GLB and Cycles guide portrait; set `ROGUE_BOT_OUTPUT` to choose where its editable `.blend` studio and larger render are saved. It appears in eight missions, uses normal health/score/difficulty rules and co-op targeting, and can provide ranged support in Predator Packs. [Rogue Bot behavior, assets and validation](rogue-bot.md) describes the integration.

The Crawler is the NMD-11, built in Blender by `tools/enemies/build_crawler.py` with the Rogue Bot's materials and bake: a ceramic thorax and armoured abdomen with medical markings, a short laser emitter under a cluster of red camera eyes, folded surgical pincers, and eight jointed titanium legs with brass joints. The body is the baked `attack-membrane` mesh; each leg is its own node (`crawler-leg-L-0` to `crawler-leg-R-3`) pivoted at the hip, so the game runs them in an alternating tetrapod gait matched to its speed, and crouches and splays them while it locks on. `blender -b -P tools/enemies/build_crawler.py` rebuilds its GLB and guide portrait (`CRAWLER_OUTPUT` chooses where the `.blend` and larger render go). It shares the Rogue Bot's laser code with its own rules (`CRAWLER_LASER` in `dist/rogue-bot.mjs`) and joins Predator Packs.

### Nanonaut

The enemy soldier is generated with Hugging Face models on ZeroGPU Spaces with the logged-in account: FLUX.1 Krea concept art (`tools/nanonaut/concept.py`), a TRELLIS.2 mesh (`generate.py`), a Make-It-Animatable skeleton and weights (`autorig.py`) and NVIDIA Kimodo motion capture (`motion.py`). `prepare_mesh.py` cleans the scan's double-sided shells, decimates it and bakes its maps. `build_nanonaut.py` fits the rig, binds rigid gear and repairs seam weights, retargets the mocap (`retarget.py`), bakes every clip and exports `dist/assets/enemies/nanonaut.glb`. `portrait.py` renders its guide portrait. `blender -b tools/nanonaut/work/nanonaut.blend -P tools/nanonaut/qa.py -- --render` checks weights, tears, volume, ground contact and grip. [The Nanonaut](nanonaut.md) covers its AI, the pipeline and validation.

### Medic drone

The medic drone is modelled in Blender by `tools/companions/build_drone.py`, which reuses the weapon builder's kit, finishing, bake and export (`tools/weapons/build_weapons.py`):

```sh
blender -b -P tools/companions/build_drone.py -- [--render]
```

It writes `dist/assets/companions/drone.glb` and its occlusion and edge-wear atlas `drone-weathering.webp`. The GLB has a `body` node, four `rotor-0` to `rotor-3` nodes pivoted at their hubs (the game spins them about Y), and an `emitter` node at the beam's origin, with materials named after the weapon kit roles so finishes, accents and skins paint it. `tools/companions/drone-mounts.json` records the flat panels where `drone.mjs` places decals and the sticker, and the charm's hang point.

### Co-op suits

The four suits are TRELLIS-generated 3D scans, processed by the Blender pipeline in `tools/trellis/`. `tools/trellis/run_pipeline.sh [suit ...]` runs every stage: download the source GLBs from their iCloud shares and validate them, identify which file is which suit, render untouched baselines, refine a master, render enhanced versions, then build, test, and report on the runtime GLBs.

- **Sources.** `download.py` resolves each iCloud share (`sources.json`), validates the GLB structure, and records the size and SHA-256 in `originals/manifest.json`. Originals are read-only and are only replaced with `--force` when the remote file changes.
- **Identification.** `identify.py` scores colour, texture, palette, and silhouette against `tools/suits/reference/` over all 24 assignments. It writes `mapping.json` only when the mapping is unambiguous.
- **Master.** `process.py master` keeps the scanned geometry. It only welds seam-split vertices, removes degenerate faces and tiny floaters, fixes winding, and smooth-shades by angle. It re-derives roughness and metallic per material class while keeping the source's own variation, and bakes ambient occlusion. Masters are saved to `masters/<suit>.blend`.
- **Runtime.** `process.py runtime` decimates a copy to about 45k triangles, re-unwraps it, and bakes 2K albedo, ORM, and normal maps from the master. It then lowers the T-posed arms at the shoulder and cuts the mesh into the 15 rigid joints of the game's teammate rig, with the suit's own joint pivots stored as glTF extras. The result is exported to `dist/assets/suits/<suit>.glb` and checked by `verify_export.py`.

Studio renders, QA images, and `reports/REPORT.md` cover each suit. The suits, the lab renderer and the suit-picker portraits load in the background on desktop, and on every device before Online Co-op opens. The operator emblem helmet close-ups are rendered from the suit models into `dist/assets/suits/helmets/`.

### Co-op lobby lab

On screens at least 1000 by 600, a room draws as a squad lobby (`buildSquadLobby` in [`ui-screens.mjs`](../dist/ui-screens.mjs)). The live lab render fills the screen. The host's match settings (`.coop-rules`, built in [`coop-lobby.mjs`](../dist/coop-lobby.mjs)) run down the left and the suit picker down the right. A `nameplate` sits under each seat, in the order the suits stand on the pads, and a large Ready button sits beside the squad's ready count. `ui-bindings.mjs` reads each seat from the roster rows' `data-state`, `data-name`, `data-suit`, `data-you` and `data-host`. Phones and short screens keep the tabbed dialog.

The lab is modelled in Blender by `tools/lobby/build_lab.py`:

```sh
blender -b -P tools/lobby/build_lab.py -- [--samples N] [--size N] [--preview]
```

Faces the lobby camera can never see are culled, then Cycles bakes the full lighting (direct, bounced and glossy) into three tone-mapped atlases, for the room, the machine and the emitter ring (`dist/assets/lobby/lab-<part>.webp`, with the geometry in `lab.glb`). The game draws the lab unlit from those bakes so it matches the scanned suits, and adds what moves on top: the squad, ready beams and pad rings, the emitter's spin and charge, the operator screens, the hologram patient and the capsule glass. A bake takes about an hour on the GPU at the default 2K and 160 samples.

### Achievement artwork

The artwork is baked from the game's own art: pathogen and boss portraits, the organ holograms from the mission briefings, the field-upgrade renders, key art, and the five weapon models rendered in Blender, framed in each tier's metal with the HUD's clipped corners. See the [contact sheet](achievement-artwork.png).

```sh
node tools/achievements/decode_models.mjs dist/assets/weapons/carbine.glb work/weapons/carbine.glb   # per weapon; needs @gltf-transform/core, @gltf-transform/extensions and meshoptimizer
blender -b -P tools/achievements/render_subjects.py -- tools/achievements/subjects work
python3 tools/achievements/bake_art.py
```

The weapon renders are committed in `tools/achievements/subjects/`, so only the last step is needed to change a tile. `bake_art.py` needs Pillow, plus fontTools and brotli to read the bundled Barlow Condensed.

### Story and ending

The ending shots were animated from frames of the original briefings with Wan 2.2 image-to-video on Hugging Face ZeroGPU, and the doctor's lines were voiced with Chatterbox voice cloning from his intro narration. See [story briefings](story-briefings.md).

## Localization

The game is written in English and translated where text is drawn. [`dist/i18n.mjs`](../dist/i18n.mjs) holds the language list and `translate()`; the canvas interface passes everything it measures and paints through it (`lines()` in [`ui-core.mjs`](../dist/ui-core.mjs) and `measure()` / `text()` in [`ui-renderer.mjs`](../dist/ui-renderer.mjs)), and the few modules that draw straight onto their own canvases (the co-op lab screens, the guide's microscope) call it themselves. So game modules keep writing English, and layout measures the translated text.

`translate()` tries the exact text, then the same text in capitals (HUD callouts are upper-cased in code), then **templates** for text built by concatenation (`'Mission {0} of {1}'`, whose slots are translated on their own), then the text split at `·`, dashes, line breaks or sentence ends. Anything it cannot place stays English. Results are cached. Chinese wraps between characters (`lines()`), and letter-spaced labels are drawn without the spacing in Chinese and Devanagari. Fonts fall back to the system's Chinese and Devanagari faces (`UI_FONTS` in [`ui-theme.mjs`](../dist/ui-theme.mjs)).

The language is stored per operator (`immune-protocol.language`, one of `PROFILE_KEYS`); [`dist/language.mjs`](../dist/language.mjs) loads it at startup and on an operator switch, defaulting to the browser's language. The picker is in the Operators screen.

Translations live in `dist/locales/<id>.json` as `{ "strings": { english: translation }, "templates": { english: translation } }`.

```sh
npm ci
```

```sh
npm run i18n:extract
```

```sh
npm run i18n:check
```

`i18n:extract` ([`tools/i18n/extract.mjs`](../tools/i18n/extract.mjs), using acorn) rebuilds `dist/locales/catalog.json` from `dist/index.html` and the game modules: display-like string literals, plus concatenations and template literals as templates. `i18n:check` reports any catalog entry a locale is missing, a template whose slots differ, or an all-caps English string that lost its capitals. After changing English text, extract, translate the new entries in every locale, and check; `node --test server/i18n.test.mjs` runs the matcher's tests and the same coverage check. To add a language, add it to `LANGUAGES` in `i18n.mjs` and to `LOCALES` in `check.mjs`, and write its JSON. `zh-TW` (Traditional Chinese, Taiwan) was made from `zh.json` with OpenCC's `s2twp` profile (`opencc-js`) and then reviewed by hand for Taiwanese usage; `preferredLanguage()` picks it for zh-TW, zh-HK, zh-MO and zh-Hant browsers.

## Publish updates

Pushing to `main` publishes the game. The **Deploy GitHub Pages** workflow (`.github/workflows/pages.yml`) runs `npm run check` and deploys `dist/` to GitHub Pages, usually within a couple of minutes; it can also be run by hand from the Actions tab. The co-op server on Render deploys from `main` as well.

The old `gh-pages` branch is no longer what Pages serves and does not need updating.

## How it was built

The artery is a real-time 3D scene. Its brightest thing is the great mouth at its far end (the aortic valve seen from the vessel's side), and the rest is graded from it: the key light comes from the same way, and its glow is kept lower towards the bottom lip, which is what stands behind pathogens. It dims and turns violet as the arterial core dies. Code builds the vessel branches, membrane folds, drifting blood cells, and pathogens. The generated [tissue texture](../dist/assets/tissue.webp) supplies surface color and is used to derive fine relief. Fog, wet material highlights, and particles give the chamber depth. Repeated geometry such as blood cells is instanced to keep the number of draw calls down.

The carbine and gloves are built from 3D meshes with physically based materials. The renderer draws the arena first, clears the depth buffer, and draws the weapon in a separately lit scene. This keeps the foreground model visible near walls while letting it sway, aim, recoil, and reload. The generated [title artwork](../dist/assets/hero.webp) appears on the menu.

Each node's integrity controls how far its membrane splits open. As the player repairs a node, its wound edges draw together while the sealing tool replaces the carbine in the foreground.

The effects use original samples made from layered transients, filtered noise, and short reflections. The mixer varies the carbine shots, syncs magazine sounds to the reload animation, and gives tissue hits and repair tools distinct textures over the arterial room tone.

## Further docs

- [Tactical AI](tactical-ai.md)
- [Encounters](encounters.md)
- [Boss battles](boss-battles.md)
- [Rogue Bot](rogue-bot.md)
- [Canvas game interface](canvas-ui.md)
- [Graphics review and sprint](graphics-review.md)
- [Mobile loading](mobile-loading.md)
- [Level music](level-music.md)
- [Story briefings](story-briefings.md)
