// Local-only: a scripted player plays a whole mission through the real view code (pathogens, bosses,
// effects, weapon, camera, HUD) and reports anything that looks wrong to a program: a transform or
// colour that is not a number, a pathogen drawn away from where the simulation has it, a pathogen
// with no body, a camera under the floor, scenery or materials that pile up, and the frame's CPU
// cost. Frames are updated but not drawn, so a mission takes about a minute even without a graphics
// card; `draw` photographs none but does draw one frame every so many seconds, for shader checks.
// Serve with `npm run profile`; open /__soak?area=artery&seconds=600&budget=55
//   difficulty=medium  player=rover|anchor  mortal (let the mission be lost)  quality=high
//   endless            draw=20  third (third-person camera)   hud=0 (skip the interface)
import { World } from './world.mjs';
import { gameUi } from './ui-browser.mjs';
import { Simulation } from './simulation.mjs';
import { applyDifficulty } from './difficulty.mjs';
import { session } from './session.mjs';
import { applyEvents } from './field-events.mjs';
import { floorHeight } from './arena-scene.mjs';
import { drawHud, drawMarkers, drawAttackers, drawBranches, drawCombatFeedback } from './hud.mjs';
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
    if (enemy.hidden) continue;
    if (!view) { problem('pathogen with no body: ' + (enemy.boss ?? enemy.type)); continue; }
    const at = view.model?.position;
    if (!at) continue;
    const off = Math.hypot(at.x - enemy.x, at.z - enemy.z);
    if (off > 2.5) problem('pathogen drawn away from itself: ' + (enemy.boss ?? enemy.type), `${off.toFixed(1)} m, ${enemy.action ?? enemy.state ?? ''}`);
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
  let sim = applyDifficulty(new Simulation(area, { ai: { seed: 31 }, encounterSeed: 31 }), query.get('difficulty') ?? 'medium');
  if (applyEndless) sim = applyEndless(sim) ?? sim;
  world.setArea(area); world.setWeaponLoadout(sim.weaponLoadout); world.resize(true);
  sim.start(); sim.tutorial = null;
  Object.assign(session, { sim, world, running: true, ready: true, paused: false, options: {}, audio: { play() {}, update() {} } });
  $('app').inert = false; $('menu').hidden = true; $('startup-load').hidden = true; $('game').hidden = false; $('game').dataset.area = area;
  setObstacles(sim.obstacles);
  const memory = { misses: 0, blocked: new Map() }, rover = query.get('player') !== 'anchor';
  const dt = 1 / 30, times = { sim: [], view: [], hud: [] }, history = [], slow = [];
  const began = performance.now();
  let deployed = false, last = { x: sim.player.x, z: sim.player.z, at: 0 }, step = 0;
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
    for (const event of sim.events) { report.seen[event.type] = (report.seen[event.type] ?? 0) + 1; if (event.type === 'shot') memory.misses = event.hit ? 0 : memory.misses + 1; }
    const drawn = drawEvery && step % Math.round(drawEvery / dt) === 0;
    t = performance.now();
    try { world.render(sim, dt, input, false, false, !!drawn); world.takeCues(); } catch (error) { problem('view: ' + error.message, error.stack?.split('\n').slice(1, 4).join(' ')); }
    const view = performance.now() - t;
    if (!drawn) { times.view.push(view); if (view > 25) slow.push({ at: +sim.clock.toFixed(1), ms: +view.toFixed(0), enemies: sim.enemies.length, events: [...new Set(sim.events.map(event => event.type))].join() }); }
    if (hud) {
      t = performance.now();
      try { applyEvents(); drawHud(); drawCombatFeedback(!!input.aim); drawMarkers(); drawAttackers(); drawBranches(); } catch (error) { problem('interface: ' + error.message, error.stack?.split('\n').slice(1, 4).join(' ')); }
      times.hud.push(performance.now() - t);
    }
    if (!mortal) { sim.player.health = Math.max(sim.player.health, 55); for (const node of sim.nodes) node.health = Math.max(node.health, 35); }
    if (step % 15 === 0) {
      const count = inspect(world, sim);
      if (step % 900 === 0) history.push({ at: Math.round(sim.clock), wave: sim.wave, enemies: sim.enemies.length, ...count, ...world.renderer.info.memory, programs: world.renderer.info.programs?.length, heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6) });
    }
    if (++step % 60 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  const cost = list => { const sorted = [...list].sort((a, b) => a - b); return { mean: +(list.reduce((a, b) => a + b, 0) / list.length).toFixed(2), p50: percentile(sorted, .5), p95: percentile(sorted, .95), p99: percentile(sorted, .99), max: percentile(sorted, 1) }; };
  Object.assign(report, { phase: sim.phase, wave: sim.wave, waves: sim.waves, clock: Math.round(sim.clock), steps: step, wall: Math.round((performance.now() - began) / 1000),
    cpu: { sim: cost(times.sim), view: cost(times.view), hud: hud ? cost(times.hud) : null }, slow: slow.sort((a, b) => b.ms - a.ms).slice(0, 8), history });
} catch (error) { problem('check failed: ' + error.message, error.stack); }
report.done = true;
