// Settings > Tools > View models: a viewer for every character model in the game and each of its
// animations. The co-op suits and the Nanonaut soldier play their motion-captured clips (by name,
// looping, at a chosen speed); the pathogens, bots and bosses play their idle and attack motion.
// Drag the stage to turn the model.
import * as THREE from './vendor/three.module.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { publishUiFrame, uiViewport } from './ui-media.mjs';
import { COOP_SUITS, SUITS, loadRiggedSuit, loadSuitVariant, riggedSuit } from './suits.mjs';
import { ENEMY_MODELS, animatePathogen, cloneEnemyModel, loadEnemyModel, pathogenMotion } from './enemy-models.mjs';
import { cloneSkinned, retime } from './nanonaut-view.mjs';

const label = type => type.replace(/^boss-/, '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
export const VIEWABLE = [
  // The suit museum: the shipped suit (left) and its regenerated build (right) side by side.
  ...COOP_SUITS.map(id => ({ id: 'museum:' + id, name: 'Museum · ' + SUITS[id].name + ' (old | new)' })),
  ...COOP_SUITS.map(id => ({ id: 'suit:' + id, name: 'Suit · ' + SUITS[id].name, group: 'Operator suits' })),
  ...Object.keys(ENEMY_MODELS).map(type => ({
    id: 'enemy:' + type,
    name: (type.startsWith('boss-') ? 'Boss · ' : ENEMY_MODELS[type].humanoid ? 'Soldier · ' : 'Pathogen · ') + label(type),
  })),
];
// Pathogens have one captured loop and a procedural attack (a coil and a flare).
const PATHOGEN_MOTIONS = ['Idle', 'Attack', 'Flare'];

// The museum's Meshy library clips (on the regenerated suits only) and the current suit's clip
// each is shown beside.
const MUSEUM_PAIR = {
  MDeathBack: 'DeathBack', MDeathFront: 'DeathFront', MDeathBlown: 'DeathBack', MHit: 'Stagger', MHitGunshot: 'Stagger',
  MReload: 'Reload', MReloadKneel: 'Reload', MVault: 'Vault', MSlide: 'Crouch', MRoll: 'DodgeL',
};

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    // Kept light: every frame is copied into the menu's canvas (ui-media.mjs), which waits for the
    // GPU to finish it, so a heavy frame stalls the whole page. No preserved buffer (the copy is
    // taken straight after the render) and a capped resolution.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x10181d);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
    pmrem.dispose();
    this.scene.environment = this.environment;
    // A neutral, game-like exposure (a bright studio washed the suits out next to how they read in the arenas).
    this.scene.environmentIntensity = .35;
    const key = new THREE.DirectionalLight(0xffffff, 1.7); key.position.set(3, 5, 4);
    const rim = new THREE.DirectionalLight(0x9fd8ff, 1.6); rim.position.set(-3, 3, -4);
    this.scene.add(key, rim, new THREE.HemisphereLight(0xb8d4ff, 0x20262a, .7));
    // A studio floor: a disc with a faint grid, so scale and foot contact read.
    const grid = new THREE.GridHelper(6, 24, 0x2c3f47, 0x1a252b);
    this.floor = new THREE.Group();
    this.floor.add(grid);
    this.scene.add(this.floor);
    this.camera = new THREE.PerspectiveCamera(30, 1, .05, 100);
    this.turntable = new THREE.Group();
    this.scene.add(this.turntable);
    this.yaw = .6; this.pitch = .1; this.speed = 1; this.paused = false;
    this.dragging = null;
    canvas.addEventListener('pointerdown', event => { this.dragging = { x: event.clientX, y: event.clientY }; if (event.isTrusted) canvas.setPointerCapture(event.pointerId); });
    canvas.addEventListener('pointermove', event => {
      if (!this.dragging) return;
      this.yaw += (event.clientX - this.dragging.x) * .012;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (event.clientY - this.dragging.y) * .006, -.5, .7);
      this.dragging = { x: event.clientX, y: event.clientY };
    });
    const release = () => { this.dragging = null; };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    this.frame = this.frame.bind(this);
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.frame);
  }

  // Loads and shows one entry; resolves with the names of its animations.
  async show(id) {
    this.id = id;
    const [kind, key] = id.split(':');
    let template = null;
    if (kind === 'museum') return this.showMuseum(id, key);
    if (kind === 'suit') {
      // The standard (2K) suit: the 4K copy would be uploaded again into this viewer's own
      // graphics context and slow every frame.
      await loadRiggedSuit(key);
      template = riggedSuit(key, false);
    } else template = await loadEnemyModel(key);
    if (this.id !== id || this.disposed) return [];
    this.turntable.clear();
    this.mixer?.stopAllAction();
    this.mixer = this.motion = this.action = null;
    this.mixers = null; this.museum = null;
    if (!template) { this.clips = []; return []; }
    const humanoid = !!template.userData.humanoid;
    const model = humanoid ? Object.assign(cloneSkinned(template), { userData: template.userData }) : cloneEnemyModel(template);
    if (kind === 'enemy') model.scale.multiplyScalar(1 / (ENEMY_MODELS[key].size ?? 1));
    this.model = model;
    this.turntable.add(model);
    if (humanoid) {
      // The clips as the game plays them (its older loops back at their captured length).
      const clips = new Map((template.userData.clips ?? []).map(clip => [clip.name, clip]));
      retime(clips);
      this.clips = [...clips.values()];
      this.mixer = new THREE.AnimationMixer(model);
    } else {
      this.motion = pathogenMotion(model);
      this.clips = this.motion ? PATHOGEN_MOTIONS.map(name => ({ name })) : [];
    }
    this.fit();
    const first = this.clips.find(clip => clip.name === 'Stand' || clip.name === 'Idle') ?? this.clips[0];
    if (first) this.play(first.name);
    return this.clips.map(clip => clip.name);
  }

  // Two builds of one suit on one stage, the current on the left and the regenerated one on the
  // right, turning together and playing the same clip (by name) at the same time.
  async showMuseum(id, key) {
    await loadRiggedSuit(key);
    // Left: the earlier scan-based suit (rigged/v1/); right: the regenerated suit the game wears.
    const [current, fresh] = [await loadSuitVariant(key, 'v1/' + key), riggedSuit(key, false)];
    if (this.id !== id || this.disposed) return [];
    this.turntable.clear();
    this.mixers = [];
    this.mixer = this.motion = this.action = null;
    const stage = new THREE.Group();
    const placed = [];
    for (const template of [current, fresh]) {
      if (!template) { placed.push(null); continue; }
      const model = Object.assign(cloneSkinned(template), { userData: template.userData });
      const clips = new Map((template.userData.clips ?? []).map(clip => [clip.name, clip]));
      retime(clips);
      const mixer = new THREE.AnimationMixer(model);
      this.mixers.push({ mixer, clips });
      stage.add(model);
      placed.push(model);
    }
    // Each stood on the floor, a little over a body width apart.
    placed.forEach((model, i) => {
      if (!model) return;
      model.updateMatrixWorld(true);
      model.traverse(part => { if (part.isSkinnedMesh) { part.skeleton.update(); part.computeBoundingBox(); } });
      const box = new THREE.Box3().setFromObject(model, true), center = box.getCenter(new THREE.Vector3());
      model.position.set(-center.x + (i ? .65 : -.65), -box.min.y, -center.z);
    });
    this.model = stage;
    this.turntable.add(stage);
    // The clips both have, so either side can be compared, then the new suit's own (the Meshy
    // library clips, M...), each beside the current suit's nearest clip (MUSEUM_PAIR).
    const names = [...(this.mixers[0]?.clips.keys() ?? [])].filter(name => this.mixers.every(m => m.clips.has(name)));
    if (this.mixers.length === 2) names.push(...[...this.mixers[1].clips.keys()].filter(name => !names.includes(name) && MUSEUM_PAIR[name]));
    this.clips = names.map(name => ({ name }));
    this.museum = { missing: !current };
    this.height = Math.max(...placed.filter(Boolean).map(m => new THREE.Box3().setFromObject(m, true).getSize(new THREE.Vector3()).y));
    this.radius = 1.5;
    this.floor.scale.setScalar(1.2);
    this.needsFit = true;
    const first = names.includes('Stand') ? 'Stand' : names[0];
    if (first) this.play(first);
    return names;
  }

  fit() {
    // Pose the first frame, then frame the model and stand it on the floor.
    this.mixer?.update(0);
    this.model.updateMatrixWorld(true);
    this.model.traverse(part => { if (part.isSkinnedMesh) { part.skeleton.update(); part.computeBoundingBox(); } });
    const box = new THREE.Box3().setFromObject(this.model, true), size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    this.model.position.x -= center.x; this.model.position.z -= center.z; this.model.position.y -= box.min.y;
    this.height = size.y;
    this.radius = Math.max(size.x, size.z, size.y * .5);
    this.floor.scale.setScalar(Math.max(.4, this.radius * .55));
    this.needsFit = true;
  }

  play(name) {
    this.clipName = name;
    this.clench = 0; this.attackTime = name === 'Idle' ? null : 0;
    if (this.mixers?.length && !this.mixer) {
      this.action = null;
      for (const { mixer, clips } of this.mixers) {
        mixer.stopAllAction();
        const clip = clips.get(name) ?? clips.get(MUSEUM_PAIR[name]);
        if (clip) this.action = mixer.clipAction(clip).reset().setLoop(THREE.LoopRepeat, Infinity).play();
      }
      return;
    }
    if (!this.mixer) return;
    this.mixer.stopAllAction();
    const clip = this.clips.find(item => item.name === name);
    if (!clip) return;
    this.action = this.mixer.clipAction(clip).reset().setLoop(THREE.LoopRepeat, Infinity).play();
  }

  get duration() { return this.action?.getClip().duration ?? null; }

  frame(now) {
    if (!this.running || this.disposed) return;
    // A machine where a frame (render and copy) costs more than ~10 ms draws every other frame,
    // so the menu around the viewer stays responsive.
    if ((this.cost ?? 0) > 10 && now - this.last < 30) { requestAnimationFrame(this.frame); return; }
    const dt = Math.min(.05, (now - this.last) / 1000) * (this.paused ? 0 : this.speed);
    this.last = now;
    if (!this.dragging && !this.paused) this.yaw += dt * .25;
    this.turntable.rotation.set(0, this.yaw, 0);
    if (this.mixer) this.mixer.update(dt);
    else if (this.mixers?.length) for (const { mixer } of this.mixers) mixer.update(dt);
    else if (this.motion) {
      // A pathogen's attack: coil, strike, flare, over 1.6 s, repeating.
      if (this.attackTime != null) {
        this.attackTime = (this.attackTime + dt) % 1.6;
        const t = this.attackTime;
        this.clench = this.clipName === 'Flare' ? -Math.sin(Math.PI * t / 1.6) : t < .7 ? t / .7 : t < 1 ? 1 - (t - .7) / .3 * 1.8 : -.8 * (1 - (t - 1) / .6);
      }
      animatePathogen(this.motion, dt, this.clench);
    }
    const { width, height } = uiViewport(this.canvas);
    if (width && height) {
      const ratio = this.renderer.getPixelRatio();
      if (this.needsFit || this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) {
        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.needsFit = false;
      }
      // Orbit: the whole model in view, from a little above.
      const h = this.height ?? 1.8, fov = THREE.MathUtils.degToRad(this.camera.fov);
      const distance = Math.max(h / (2 * Math.tan(fov / 2) * .78), (this.radius ?? 1) / (Math.tan(fov / 2) * Math.min(1, this.camera.aspect) * .85));
      this.camera.position.set(0, h * .5 + Math.sin(this.pitch) * distance, Math.cos(this.pitch) * distance);
      this.camera.lookAt(0, h * .48, 0);
      const start = performance.now();
      this.renderer.render(this.scene, this.camera);
      publishUiFrame(this.canvas);
      this.cost = (this.cost ?? 0) * .9 + (performance.now() - start) * .1;
    }
    requestAnimationFrame(this.frame);
  }

  dispose() {
    this.disposed = true;
    this.running = false;
    this.mixer?.stopAllAction();
    this.environment.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

// Wires the dialog (index.html #models-dialog) and returns { open }.
export function createModelViewer(dialog) {
  const pick = dialog.querySelector('#models-pick');
  const canvas = dialog.querySelector('#models-canvas');
  const anims = dialog.querySelector('#models-anims');
  const info = dialog.querySelector('#models-info');
  const speed = dialog.querySelector('#models-speed');
  const pause = dialog.querySelector('#models-pause');
  let viewer = null;
  pick.replaceChildren(...VIEWABLE.map(entry => new Option(entry.name, entry.id)));
  for (const [value, text] of [['.25', 'Speed ¼×'], ['.5', 'Speed ½×'], ['1', 'Speed 1×'], ['1.5', 'Speed 1½×'], ['2', 'Speed 2×']]) speed.append(new Option(text, value));
  speed.value = '1';

  function describe() {
    const entry = VIEWABLE.find(item => item.id === pick.value);
    const clip = viewer?.clipName;
    const length = viewer?.duration;
    const museum = viewer?.museum ? (viewer.museum.missing ? ' · the old build is not available' : ' · left: old scan-based suit, right: the suit in the game') : '';
    info.textContent = (entry?.name ?? '') + museum + ' · ' + (viewer?.clips?.length ?? 0) + ' animations' + (clip ? ' · playing ' + clip + (length ? ' (' + length.toFixed(2) + ' s)' : '') : '') + '. Drag to turn.';
  }

  async function select(id) {
    pick.value = id;
    anims.replaceChildren();
    info.textContent = 'Loading…';
    const names = (await viewer?.show(id)) ?? [];
    if (pick.value !== id) return;
    anims.replaceChildren(...names.map(name => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button outline';
      button.dataset.clip = name;
      button.setAttribute('role', 'radio');
      button.textContent = name;
      button.addEventListener('click', () => { viewer?.play(name); mark(); describe(); });
      return button;
    }));
    mark();
    describe();
  }
  function mark() {
    for (const button of anims.querySelectorAll('[data-clip]')) button.setAttribute('aria-checked', String(button.dataset.clip === viewer?.clipName));
  }

  pick.addEventListener('change', () => select(pick.value));
  speed.addEventListener('change', () => { if (viewer) viewer.speed = Number(speed.value); });
  pause.addEventListener('click', () => {
    if (!viewer) return;
    viewer.paused = !viewer.paused;
    pause.textContent = viewer.paused ? 'Play' : 'Pause';
    pause.setAttribute('aria-pressed', String(viewer.paused));
  });
  dialog.addEventListener('close', () => { viewer?.dispose(); viewer = null; });

  return {
    open() {
      if (!viewer) {
        try { viewer = new Viewer(canvas); } catch (error) { console.warn('The model viewer needs WebGL', error); }
      }
      viewer && (viewer.speed = Number(speed.value), viewer.paused = false);
      pause.textContent = 'Pause';
      dialog.showModal();
      select(pick.value || VIEWABLE[0].id);
    },
  };
}
