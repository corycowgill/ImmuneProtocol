// Local-only: a scripted player plays a whole mission through the real view code (pathogens, bosses,
// effects, weapon, camera, HUD) and reports anything that looks wrong to a program: a transform or
// colour that is not a number, a pathogen drawn away from where the simulation has it, a pathogen
// with no body, a camera under the floor, a fight that has stalled (a minute of combat in which
// nothing is hit or killed), scenery or materials that pile up, and the frame's CPU cost, with every
// step over 50 ms. Frames are updated but not drawn, so a mission takes about a minute even without a graphics
// card; `draw` photographs none but does draw one frame every so many seconds, for shader checks.
// Serve with `npm run profile`; open /__soak?area=artery&seconds=600&budget=55
//   difficulty=medium  player=rover|anchor  mortal (let the mission be lost)  quality=high
//   endless            draw=20  third (third-person camera)   hud=0 (skip the interface)
//   boosts             hold every special boost from the start, so their effects are played too
//   prepared           go through the loading screen's work first, so first-use costs that the game
//                      pays there do not show up as slow steps in play (adds a few minutes without a GPU);
//                      from then on every shader is accounted for: each new one is a freeze in play
import { World } from './world.mjs';
import { gameUi } from './ui-browser.mjs';
import { Simulation } from './simulation.mjs';
import { applyDifficulty } from './difficulty.mjs';
import { SPECIAL_BOOSTS } from './boosts.mjs';
import { session } from './session.mjs';
import { applyEvents } from './field-events.mjs';
import { floorHeight } from './arena-scene.mjs';
import { drawHud, drawMarkers, drawBranches, drawCombatFeedback } from './hud.mjs';
import { weaponModelsReady } from './arsenal-models.mjs';
import { distance, dodgeBoss, dodgeHazard, setObstacles, think } from './__bot-policy.mjs';

const $ = id => document.getElementById(id), query = new URLSearchParams(location.search);
const area = query.get('area') ?? 'artery', seconds = Number(query.get('seconds') ?? 900), budget = Number(query.get('budget') ?? 55) * 1000;
const drawEvery = Number(query.get('draw') ?? 0), hud = query.get('hud') !== '0', mortal = query.has('mortal');
const report = window.__soak = { area, done: false, problems: {}, seen: {} };
// Each kind of problem once, with how often it happened, when it first did, and an example.
const problem = (kind, detail) => {
  const entry = report.problems[kind] ??= { count: 0, first: +session.sim.clock.toFixed(1), wave: session.sim.wave, detail };
  entry.count++;
};
addEventListener('error', event => problem('page error: ' + event.message, event.filename + ':' + event.lineno));
// Shaders the graphics card has been given so far. After the loading screen's work, every couple of
// seconds everything in both scenes, shown or not, is asked for its shader, as drawing it would.
const built = new Set();
function shaders(world, inPlay) {
  const { renderer, post } = world, target = renderer.getRenderTarget(), hdr = post && world.quality !== 'low';
  for (const [scene, camera, kind] of [[world.scene, world.camera, 'sceneTarget'], [world.weaponScene, world.weaponCamera, 'weaponTarget']]) {
    renderer.setRenderTarget(hdr ? post[kind] : null);
    renderer.compile(scene, camera);
  }
  renderer.setRenderTarget(target);
  // Pictures sent to the graphics card since the last look (only drawing sends them, so `draw`).
  for (const scene of [world.scene, world.weaponScene]) scene.traverse(object => {
    for (const material of object.material ? [object.material].flat() : []) for (const [slot, texture] of Object.entries(material)) {
      if (!texture?.isTexture || built.has(texture) || !renderer.properties.get(texture).__webglInit) continue;
      built.add(texture);
      const width = texture.image?.width ?? 0;
      if (inPlay && width >= 256) problem(`picture sent in play: ${path(object)} ${slot}`, `${width} x ${texture.image.height}, ${texture.name}`);
    }
  });
  for (const program of renderer.info.programs) {
    if (built.has(program)) continue;
    built.add(program);
    if (!inPlay) continue;
    let user = '';
    for (const scene of [world.scene, world.weaponScene]) scene.traverse(object => {
      for (const material of object.material && !user ? [object.material].flat() : []) {
        if ([...renderer.properties.get(material).programs?.values() ?? []].includes(program)) user = `${path(object)} (${material.type})${object.visible ? '' : ', hidden'}`;
      }
    });
    problem('shader built in play: ' + (user || program.name), `${session.sim.enemies.map(enemy => enemy.boss ?? enemy.type).filter((type, i, all) => all.indexOf(type) === i).join()}`);
  }
}
const finite = values => { for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) return false; return true; };
const path = object => { const names = []; for (let o = object; o && names.length < 5; o = o.parent) names.unshift(o.name || o.type); return names.join('/'); };
const percentile = (sorted, p) => sorted.length ? +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(2) : null;

function inspect(world, sim) {
  const count = { objects: 0, shown: 0 };
  for (const scene of [world.scene, world.weaponScene]) {
    scene.traverse(() => count.objects++);
    scene.traverseVisible(object => {
      count.shown++;
      if (!finite(object.matrixWorld.elements)) problem('transform is not a number', path(object));
      if (object.isLight && !(Number.isFinite(object.intensity) && object.intensity >= 0)) problem('light intensity ' + object.intensity, path(object));
      for (const material of object.material ? [object.material].flat() : []) {
        if (!Number.isFinite(material.opacity) || material.opacity < 0) problem('opacity ' + material.opacity, path(object));
        if (material.color && !finite([material.color.r, material.color.g, material.color.b])) problem('colour is not a number', path(object));
        if (material.emissiveIntensity != null && !Number.isFinite(material.emissiveIntensity)) problem('glow is not a number', path(object));
      }
    });
  }
  for (const enemy of sim.enemies) {
    const view = world.enemyViews.get(enemy.id);
    // (A boss's separate hit volumes have no body of their own: they are drawn with the boss.)
    if (enemy.hidden || enemy.noView) continue;
    if (!view) { problem('pathogen with no body: ' + (enemy.boss ?? enemy.type)); continue; }
    const at = view.model?.position;
    if (!at) continue;
    const off = Math.hypot(at.x - enemy.x, at.z - enemy.z);
    // (A body is drawn at arm's length from a suit that stands in it, so a large one further from its place.)
    if (off > Math.max(2.5, 1.2 + (enemy.scale ?? 1))) problem('pathogen drawn away from itself: ' + (enemy.boss ?? enemy.type), `${off.toFixed(1)} m, ${enemy.action ?? enemy.state ?? ''}`);
  }
  for (const id of world.enemyViews.keys()) if (!sim.enemies.some(enemy => enemy.id === id)) problem('body with no pathogen');
  const eye = world.camera.position;
  if (!finite([eye.x, eye.y, eye.z, world.camera.fov])) problem('camera is not a number');
  else if (eye.y < floorHeight(eye.x, eye.z) + .25) problem('camera under the floor', `${eye.y.toFixed(2)} at ${eye.x.toFixed(1)}, ${eye.z.toFixed(1)}`);
  return count;
}

try {
  gameUi.start();
  const world = new World($('world')); world.setQuality(query.get('quality') ?? 'high');
  await Promise.all([world.textureReady, world.enemyModelsReady, weaponModelsReady, world.droneModelReady]);
  if (query.has('third')) world.cameraView = 'third';
  const { applyEndless } = query.has('endless') ? await import('./endless.mjs') : {};
  // Endless first, as the game does it, so its waves are scaled like authored ones.
  let sim = new Simulation(area, { ai: { seed: 31 }, encounterSeed: 31 });
  if (applyEndless) sim = applyEndless(sim) ?? sim;
  sim = applyDifficulty(sim, query.get('difficulty') ?? 'medium');
  if (query.has('prepared')) { await world.prepareAll([area]); await world.prepareMission(sim); }
  world.setArea(area); world.setWeaponLoadout(sim.weaponLoadout); world.resize(true);
  sim.start(); sim.tutorial = null;
  if (query.has('boosts')) sim.boosts = [...SPECIAL_BOOSTS];
  Object.assign(session, { sim, world, running: true, ready: true, paused: false, options: {}, audio: { play() {}, update() {} } });
  $('app').inert = false; $('menu').hidden = true; $('startup-load').hidden = true; $('game').hidden = false; $('game').dataset.area = area;
  setObstacles(sim.obstacles);
  const memory = { misses: 0, blocked: new Map() }, rover = query.get('player') !== 'anchor';
  const dt = 1 / 30, times = { sim: [], view: [], hud: [] }, history = [], slow = [], met = report.met = {};
  const prepared = query.has('prepared');
  if (prepared) { world.render(sim, 0, { moveX: 0, moveZ: 0, lookX: 0, lookY: 0 }, false, false, false); shaders(world, false); }
  const began = performance.now();
  let deployed = false, last = { x: sim.player.x, z: sim.player.z, at: 0 }, step = 0, foughtAt = 0;
  while (['combat', 'intermission'].includes(sim.phase) && sim.clock < seconds && performance.now() - began < budget) {
    if (sim.extractionPending) sim.chooseExtraction('extract');
    const input = { moveX: 0, moveZ: 0, lookX: 0, lookY: 0, ...think(sim, rover, memory, sim.clock) };
    dodgeHazard(sim, input, memory); dodgeBoss(sim, input);
    input.moveX ??= 0; input.moveZ ??= 0;
    if (!deployed && !sim.drone && sim.clock > 3) input.deploy = deployed = true;
    if (sim.clock - last.at > .5) {
      if (Math.hypot(input.moveX, input.moveZ) > .5 && distance(last, sim.player) < .8) input.jump = true;
      last = { x: sim.player.x, z: sim.player.z, at: sim.clock };
    }
    // The moves the balance bot never makes, so their effects are exercised too.
    const beat = step % 600;
    if (beat === 90) input.grenade = true;
    if (beat === 240) input.stun = true;
    if (beat === 330) input.swap = true;
    if (beat === 420) input.melee = true;
    if (beat === 500) input.dash = true;
    input.aim = beat > 520 && beat < 580;
    let t = performance.now();
    try { sim.step(dt, input); } catch (error) { problem('simulation: ' + error.message, error.stack?.split('\n').slice(1, 4).join(' ')); }
    times.sim.push(performance.now() - t);
    const took = { sim: times.sim.at(-1) };
    if (sim.phase !== 'combat' || !sim.enemies.length) foughtAt = sim.clock;
    for (const event of sim.events) {
      report.seen[event.type] = (report.seen[event.type] ?? 0) + 1;
      if (event.type === 'shot') memory.misses = event.hit ? 0 : memory.misses + 1;
      if (event.type === 'kill' || event.type === 'damage' || (event.type === 'shot' && event.hit)) foughtAt = sim.clock;
    }
    if (sim.clock - foughtAt > 60) {
      problem('the fight stalled for a minute', sim.enemies.slice(0, 5).map(enemy => `${enemy.boss ?? enemy.type} ${enemy.action ?? enemy.state ?? ''} at ${enemy.x.toFixed(1)}, ${enemy.z.toFixed(1)}`).join('; '));
      foughtAt = sim.clock;
    }
    const drawn = drawEvery && step % Math.round(drawEvery / dt) === 0;
    t = performance.now();
    try { world.render(sim, dt, input, false, false, !!drawn); world.takeCues(); } catch (error) { problem('view: ' + error.message, error.stack?.split('\n').slice(1, 4).join(' ')); }
    took.view = performance.now() - t;
    if (!drawn) times.view.push(took.view); else took.view = 0;
    if (hud) {
      t = performance.now();
      try { applyEvents(); drawHud(); drawCombatFeedback(!!input.aim); drawMarkers(); drawBranches(); } catch (error) { problem('interface: ' + error.message, error.stack?.split('\n').slice(1, 4).join(' ')); }
      times.hud.push(took.hud = performance.now() - t);
    }
    const ms = took.sim + took.view + (took.hud ?? 0);
    // Pathogens seen for the first time: what a first one costs is what preparation is for.
    let first = '';
    for (const enemy of sim.enemies) { const kind = enemy.boss ?? enemy.type; if (!(kind in met)) { met[kind] = Math.round(ms); first += ' ' + kind; } }
    if (ms > 25) slow.push({ at: +sim.clock.toFixed(1), ms: Math.round(ms), ...Object.fromEntries(Object.entries(took).map(([part, cost]) => [part, Math.round(cost)])), enemies: sim.enemies.length, ...(first && { first: first.trim() }), events: [...new Set(sim.events.map(event => event.type))].join() });
    if (!mortal) { sim.player.health = Math.max(sim.player.health, 55); for (const node of sim.nodes) node.health = Math.max(node.health, 35); }
    if (step % 15 === 0) {
      const count = inspect(world, sim);
      if (step % 900 === 0) history.push({ at: Math.round(sim.clock), wave: sim.wave, enemies: sim.enemies.length, ...count, ...world.renderer.info.memory, programs: world.renderer.info.programs?.length, heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6) });
    }
    if (prepared && step % 60 === 30) shaders(world, true);
    if (++step % 60 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  const cost = list => { const sorted = [...list].sort((a, b) => a - b); return { mean: +(list.reduce((a, b) => a + b, 0) / list.length).toFixed(2), p50: percentile(sorted, .5), p95: percentile(sorted, .95), p99: percentile(sorted, .99), max: percentile(sorted, 1) }; };
  Object.assign(report, { phase: sim.phase, wave: sim.wave, waves: sim.waves, clock: Math.round(sim.clock), steps: step, wall: Math.round((performance.now() - began) / 1000),
    cpu: { sim: cost(times.sim), view: cost(times.view), hud: hud ? cost(times.hud) : null }, over50ms: slow.filter(entry => entry.ms > 50).length, slow: slow.sort((a, b) => b.ms - a.ms).slice(0, 8), history });
} catch (error) { problem('check failed: ' + error.message, error.stack); }
report.done = true;
