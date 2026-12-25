import * as THREE from './vendor/three.module.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { createArsenalView, weaponModelsReady } from './arsenal-models.mjs';
import { DEFAULT_WEAPON_LOADOUT, WEAPON_SLOTS, loadoutWithWeapon } from './weapon-mods.mjs';
import { LOW_MEMORY, loadTexture } from './asset-loading.mjs';
import { gpuIdle } from './gpu-idle.mjs';
import { createTurret } from './turret.mjs';
import { createRepairTool } from './repair-tool.mjs';
import { createDroneView, droneModelReady } from './drone.mjs';

// A soft round sprite for the turret's muzzle flash and contact shade (neither shows on the bench).
function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, '#fff');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

// The armory's large preview, and the smaller part and cosmetic card pictures.
// Close to the shape of the armory stage, so the preview fills it without bands.
export const ARMORY_ART_SIZE = { width: 1280, height: 800 };
const CARD_SIZE = { width: 225, height: 130 };
export const FIELD_UPGRADE_ART = './assets/field-upgrades.webp';

const CARD_VIEWS = {
  barrel: { position: [-.67, .23, -.96], focus: [0, .025, -.65], fov: 36 },
  muzzle: { position: [-.41, .19, -1.02], focus: [0, .025, -.75], fov: 32 },
  optic: { position: [-.42, .29, -.30], focus: [0, .135, -.13], fov: 34 },
  receiver: { position: [-.50, .13, .06], focus: [0, .056, -.08], fov: 34 },
  magazine: { position: [-.49, -.15, -.30], focus: [0, -.19, -.24], fov: 37 },
};

// The lab workbench behind the weapon: modelled and path-traced in Blender from this scene's
// camera (tools/armory/build_bench.py). Resolves to null if it cannot be fetched; the armory then
// keeps its plain studio backdrop.
async function loadBench() {
  try {
    const picture = await loadTexture(new URL('./assets/armory/bench.webp', import.meta.url).href);
    picture.colorSpace = THREE.SRGBColorSpace;
    return picture;
  } catch (error) {
    console.warn('Could not load the armory workbench', error);
    return null;
  }
}

function createCapture(renderer, width, height) {
  const target = new THREE.WebGLRenderTarget(width, height, {
    colorSpace: THREE.SRGBColorSpace,
    samples: LOW_MEMORY ? 0 : Math.min(4, renderer.capabilities.maxSamples),
  });
  const bytes = new Uint8Array(width * height * 4);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const pixels = context.createImageData(width, height);
  const stride = width * 4;

  // `overlay`, if given, readies the scene for a second pass drawn over the first after the depth
  // buffer is cleared.
  function draw(scene, camera, overlay) {
    const previousTarget = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace();
    const previousMipmap = renderer.getActiveMipmapLevel();
    const previousAutoClear = renderer.autoClear;
    try {
      renderer.setRenderTarget(target);
      renderer.autoClear = true;
      renderer.render(scene, camera);
      if (overlay) {
        overlay();
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(scene, camera);
      }
      renderer.readRenderTargetPixels(target, 0, 0, width, height, bytes);
    } finally {
      renderer.autoClear = previousAutoClear;
      renderer.setRenderTarget(previousTarget, previousFace, previousMipmap);
    }

    for (let row = 0; row < height; row++) {
      const offset = (height - 1 - row) * stride;
      pixels.data.set(bytes.subarray(offset, offset + stride), row * stride);
    }
    context.putImageData(pixels, 0, 0);
    return canvas;
  }

  return { canvas, draw, dispose: () => target.dispose() };
}

// WebP encoding through toBlob runs off the main thread; toDataURL blocks it for every card.
async function cardImage(canvas) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .84));
  const image = new Image(canvas.width, canvas.height);
  image.src = blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/webp', .84);
  await image.decode();
  return image;
}
const nextTask = () => new Promise(resolve => setTimeout(resolve, 0));

export async function prepareArmoryArt(renderer) {
  const { width, height } = LOW_MEMORY ? { width: 640, height: 400 } : ARMORY_ART_SIZE;
  const [bench] = await Promise.all([loadBench(), weaponModelsReady]);
  const photography = new THREE.Scene();
  photography.background = new THREE.Color(0x201917);
  // A studio environment gives the metal and lacquer real reflections.
  const pmrem = new THREE.PMREMGenerator(renderer);
  photography.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  photography.environmentIntensity = 1.05;
  pmrem.dispose();
  const carbine = createArsenalView({ showHands: false });
  // The weapon turns on a pivot at its own centre; the camera and the bench stay put.
  const turntable = new THREE.Group();
  turntable.add(carbine.model);
  // The auto-turret shares the bench; it is shown instead of the weapon while it is being edited.
  const sentry = createTurret(glowTexture());
  sentry.model.children[0].visible = false;
  sentry.model.visible = false;
  // Turned so its sensor, decal and charm side faces the camera, gun pointing across the bench.
  const sentryPose = new THREE.Group();
  sentryPose.rotation.y = Math.PI * 1.14;
  sentryPose.add(sentry.model);
  turntable.add(sentryPose);
  // The tissue sealer and the medic drone share the bench the same way.
  const sealer = createRepairTool(null, { hands: false });
  sealer.model.visible = false;
  const sealerPose = new THREE.Group();
  sealerPose.add(sealer.model);
  turntable.add(sealerPose);
  await droneModelReady;
  const drone = createDroneView(glowTexture(), { beam: false });
  drone.model.visible = false;
  const dronePose = new THREE.Group();
  // Three-quarters on, so its sensor eye, decal side and charm face the camera.
  dronePose.rotation.y = -Math.PI * .22;
  dronePose.add(drone.model);
  turntable.add(dronePose);
  // Everything that stands on the bench in place of a carried weapon, by its `weapon` tag.
  const props = { turret: { view: sentry, pose: sentryPose }, sealer: { view: sealer, pose: sealerPose }, drone: { view: drone, pose: dronePose } };
  photography.add(turntable);
  const studio = photography.background;
  if (bench) renderer.initTexture(bench);
  photography.add(new THREE.HemisphereLight(0xf0eee9, 0xa6917f, 1.15));
  const key = new THREE.DirectionalLight(0xfff1d6, 3.5);
  key.position.set(-2, 3, 1);
  photography.add(key);
  const rim = new THREE.DirectionalLight(0xb3dce9, 2.3);
  rim.position.set(1, .8, -1);
  photography.add(rim);
  const fill = new THREE.DirectionalLight(0xd7e4eb, .75);
  fill.position.set(-2, -.35, -.05);
  photography.add(fill);

  // The taller frame keeps the width it had at 1280 x 680 and a 31 degree lens.
  const camera = new THREE.PerspectiveCamera(36, width / height, .05, 10);
  camera.position.set(-1.31, .42, -.89);
  camera.lookAt(0, -.015, -.245);
  const preview = createCapture(renderer, width, height);
  const cards = createCapture(renderer, CARD_SIZE.width, CARD_SIZE.height);
  const cardMasks = createCapture(renderer, CARD_SIZE.width, CARD_SIZE.height);
  const cardCamera = camera.clone();
  cardCamera.aspect = CARD_SIZE.width / CARD_SIZE.height;
  const thumbnails = {};

  // Part cards show the part itself: lit on a lighter slate backdrop, framed on the part, drawn
  // whole over a flat ghost silhouette of the weapon for context, with a lime halo around it.
  const cardBackdrop = new THREE.Color(0x1c2a30);
  const ghost = new THREE.MeshBasicMaterial({ color: 0x324a54 });
  const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const silhouette = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const clearColor = new THREE.Color();
  const partBounds = new THREE.Box3(), partSphere = new THREE.Sphere(), lookDirection = new THREE.Vector3();
  const halo = Object.assign(document.createElement('canvas'), { width: CARD_SIZE.width, height: CARD_SIZE.height }).getContext('2d');
  // The meshes the weapon draws in its current build.
  function drawnMeshes() {
    const drawn = new Set();
    carbine.model.traverse(part => {
      if (!part.isMesh) return;
      for (let node = part; node && node !== carbine.model; node = node.parent) if (!node.visible) return;
      drawn.add(part);
    });
    return drawn;
  }
  // The meshes each option of a slot adds: drawn with that option, but not with every option.
  function slotParts(base, slot) {
    const options = Object.keys(WEAPON_SLOTS[slot].options), drawn = {};
    for (const option of options) {
      carbine.setLoadout({ ...base, [slot]: option });
      drawn[option] = drawnMeshes();
    }
    const shared = new Set([...drawn[options[0]]].filter(mesh => options.every(option => drawn[option].has(mesh))));
    return Object.fromEntries(options.map(option => [option, [...drawn[option]].filter(mesh => !shared.has(mesh))]));
  }
  // Keeps the camera's angle but brings it in so the part fills most of the card.
  function frameOnPart(lens, parts) {
    if (!parts.length) return;
    // Refresh the parent turntable too. Otherwise the first card after a live
    // preview frames the part at the previous camera orbit's transform.
    carbine.model.updateWorldMatrix(true, true);
    partBounds.makeEmpty();
    for (const mesh of parts) partBounds.expandByObject(mesh);
    if (partBounds.isEmpty()) return;
    partBounds.getBoundingSphere(partSphere);
    const radius = Math.max(.045, partSphere.radius);
    lens.getWorldDirection(lookDirection);
    const distance = radius / Math.sin(THREE.MathUtils.degToRad(lens.fov / 2)) * 1.08;
    lens.position.copy(partSphere.center).addScaledVector(lookDirection, -distance);
    lens.lookAt(partSphere.center);
    lens.updateProjectionMatrix();
  }
  // Draws one part card into `capture`'s canvas and returns it.
  function photographCard(capture, mask, lens, parts) {
    const own = new Set(parts), swapped = [];
    carbine.model.traverse(mesh => { if (mesh.isMesh) swapped.push([mesh, mesh.material]); });
    // The rest of the weapon wears `others`; the part keeps its own materials unless given `part`.
    const dress = (others, part) => { for (const [mesh, material] of swapped) mesh.material = own.has(mesh) ? part ?? material : others; };
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(clearColor);
    let picture;
    try {
      // The weapon's silhouette first, then the part over it, never hidden behind the receiver.
      dress(ghost, unseen);
      photography.background = cardBackdrop;
      picture = capture.draw(photography, lens, parts.length ? () => { dress(unseen); photography.background = null; } : null);
      if (parts.length) {
        // The part alone, flat white on a clear background, for the halo.
        dress(unseen, silhouette);
        photography.background = null;
        renderer.setClearColor(0x000000, 0);
        const shape = mask.draw(photography, lens);
        // Dilate the shape a couple of pixels with a soft glow, colour it lime, then cut the shape
        // itself back out, leaving an outline.
        halo.globalCompositeOperation = 'source-over';
        halo.clearRect(0, 0, CARD_SIZE.width, CARD_SIZE.height);
        halo.shadowColor = '#c8f794';
        halo.shadowBlur = 4;
        for (let step = 0; step < 8; step++) halo.drawImage(shape, Math.cos(step * Math.PI / 4) * 1.8, Math.sin(step * Math.PI / 4) * 1.8);
        halo.shadowBlur = 0;
        halo.globalCompositeOperation = 'source-in';
        halo.fillStyle = '#c8f794';
        halo.fillRect(0, 0, CARD_SIZE.width, CARD_SIZE.height);
        halo.globalCompositeOperation = 'destination-out';
        halo.drawImage(shape, 0, 0);
        picture.getContext('2d').drawImage(halo.canvas, 0, 0);
      }
    } finally {
      for (const [mesh, material] of swapped) mesh.material = material;
      renderer.setClearColor(clearColor, clearAlpha);
      photography.background = studio;
    }
    return picture;
  }

  // The complete preview and every thumbnail share one prebuilt weapon model.
  // Exercising each slot uploads its geometry and warms its material programs.
  try {
    for (const [slot, { options }] of Object.entries(WEAPON_SLOTS)) {
      const view = CARD_VIEWS[slot];
      cardCamera.position.set(...view.position);
      cardCamera.lookAt(...view.focus);
      cardCamera.fov = view.fov;
      cardCamera.updateProjectionMatrix();

      thumbnails[slot] = {};
      const parts = slotParts(DEFAULT_WEAPON_LOADOUT, slot);
      for (const option of Object.keys(options)) {
        carbine.setLoadout({ ...DEFAULT_WEAPON_LOADOUT, [slot]: option });
        cardCamera.position.set(...view.position);
        cardCamera.lookAt(...view.focus);
        frameOnPart(cardCamera, parts[option]);
        // readPixels is synchronous: let earlier uploads and compiles finish first.
        await renderer.compileAsync(photography, cardCamera);
        await gpuIdle(renderer, nextTask);
        const canvas = photographCard(cards, cardMasks, cardCamera, parts[option]);
        thumbnails[slot][option] = await cardImage(canvas);
        await nextTask();
      }
    }
    // Allocate the full-size target before the first visit to the armory.
    carbine.setLoadout(DEFAULT_WEAPON_LOADOUT);
    await gpuIdle(renderer, nextTask);
    preview.draw(photography, camera);
  } catch (error) {
    preview.dispose();
    throw error;
  } finally {
    cards.dispose();
    cardMasks.dispose();
  }

  // Other weapons get their part cards the first time the armory shows them.
  const weaponThumbnails = { carbine: thumbnails };
  const cardCapture = createCapture(renderer, CARD_SIZE.width, CARD_SIZE.height);
  const cardMaskCapture = createCapture(renderer, CARD_SIZE.width, CARD_SIZE.height);
  const previewCamera = camera.clone();
  const orbitCamera = camera.clone();
  const carbineFocus = new THREE.Vector3(0, -.015, -.245);
  const focus = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3();
  const projected = new THREE.Vector3();
  // Every weapon is seen from the angle the carbine's camera uses.
  const viewDirection = carbineFocus.clone().sub(camera.position).normalize();
  const viewRight = new THREE.Vector3().crossVectors(viewDirection, up).normalize();
  const viewUp = new THREE.Vector3().crossVectors(viewRight, viewDirection);
  const corner = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  let shown = 'carbine';
  function frame(view, loadout) {
    // Measured with the weapon square on its pivot.
    turntable.position.set(0, 0, 0);
    turntable.rotation.set(0, 0, 0);
    carbine.model.position.set(0, 0, 0);
    for (const { pose } of Object.values(props)) pose.position.set(0, 0, 0);
    // Fit the whole weapon as it is built right now: launchers and rifles are longer than the
    // carbine, pistols much shorter, and a long barrel or a scope changes the outline.
    const bounds = new THREE.Box3();
    // From the pivot down: the model's world position must reflect the reset above.
    turntable.updateMatrixWorld(true);
    view.model.traverse(part => {
      if (!part.isMesh) return;
      // Every weapon and every part option lives in this one model; only the drawn ones count.
      for (let node = part; node && node !== turntable; node = node.parent) if (!node.visible) return;
      bounds.expandByObject(part);
    });
    const center = bounds.getCenter(new THREE.Vector3());
    // Stand back just far enough that every corner of its outline is inside the picture, with
    // room left over for the callouts beside it and the name and stat bars above and below.
    const vertical = Math.tan(THREE.MathUtils.degToRad(previewCamera.fov / 2));
    const horizontal = vertical * previewCamera.aspect;
    let distance = 0;
    for (let index = 0; index < 8; index++) {
      corner.set(index & 1 ? bounds.max.x : bounds.min.x, index & 2 ? bounds.max.y : bounds.min.y, index & 4 ? bounds.max.z : bounds.min.z).sub(center);
      const depth = corner.dot(viewDirection);
      distance = Math.max(distance, Math.abs(corner.dot(viewRight)) / (horizontal * .96) - depth, Math.abs(corner.dot(viewUp)) / (vertical * .74) - depth);
    }
    // orbit() brings the camera in to four fifths of this.
    previewCamera.position.copy(center).addScaledVector(viewDirection, -distance / .8);
    previewCamera.lookAt(center);
    focus.copy(center);
    return previewCamera;
  }
  // Turns the framed camera around the weapon: yaw about the vertical, pitch over the top.
  function orbit(base, { yaw = 0, pitch = 0 } = {}) {
    // A little closer than the framing camera: the preview stage is large.
    const offset = base.position.clone().sub(focus).multiplyScalar(.8);
    // Turn the weapon about its centre, and tip it toward or away from the camera.
    turntable.position.copy(focus);
    carbine.model.position.copy(focus).negate();
    for (const { pose } of Object.values(props)) pose.position.copy(focus).negate();
    side.crossVectors(offset, up).normalize();
    turntable.quaternion.setFromAxisAngle(side, -pitch).multiply(spin.setFromAxisAngle(up, -yaw));
    orbitCamera.position.copy(focus).add(offset);
    orbitCamera.fov = base.fov;
    orbitCamera.updateProjectionMatrix();
    orbitCamera.lookAt(focus);
    return orbitCamera;
  }
  // Photographs each part card for a weapon, one at a time.
  function* photographCards(weapon) {
    const shownProps = Object.values(props).map(({ view }) => view.model.visible);
    carbine.model.visible = true;
    for (const { view } of Object.values(props)) view.model.visible = false;
    // Part cards are framed with the weapon square at the origin.
    turntable.position.set(0, 0, 0);
    turntable.rotation.set(0, 0, 0);
    carbine.model.position.set(0, 0, 0);
    const base = loadoutWithWeapon(DEFAULT_WEAPON_LOADOUT, 'primary', weapon);
    try {
      for (const [slot, { options }] of Object.entries(WEAPON_SLOTS)) {
        const parts = slotParts({ ...base, weapon }, slot);
        for (const option of Object.keys(options)) {
          carbine.setLoadout({ ...base, weapon, [slot]: option });
          const focus = carbine.anchors()[slot];
          const reach = weapon === 'pistol' ? .32 : weapon === 'launcher' ? .62 : .5;
          cardCamera.position.set(focus.x - reach, focus.y + reach * .35, focus.z - reach * .45);
          cardCamera.lookAt(focus);
          cardCamera.fov = 36;
          cardCamera.updateProjectionMatrix();
          frameOnPart(cardCamera, parts[option]);
          // The capture canvas is reused: the caller encodes it before asking for the next card.
          yield [slot, option, photographCard(cardCapture, cardMaskCapture, cardCamera, parts[option])];
        }
      }
    } finally {
      carbine.model.visible = !shownProps.some(Boolean);
      Object.values(props).forEach(({ view }, index) => { view.model.visible = shownProps[index]; });
    }
  }
  return {
    thumbnails,
    // Startup builds the cards a few at a time, yielding between them; thumbnailsFor stays
    // synchronous for the armory's on-demand path (mobile first visit).
    async prepareThumbnails(weapon) {
      if (weaponThumbnails[weapon]) return weaponThumbnails[weapon];
      const cards = {};
      for (const [slot, option, canvas] of photographCards(weapon)) {
        (cards[slot] ??= {})[option] = await cardImage(canvas);
        await gpuIdle(renderer, nextTask);
      }
      return (weaponThumbnails[weapon] ??= cards);
    },
    thumbnailsFor(weapon) {
      if (weaponThumbnails[weapon]) return weaponThumbnails[weapon];
      const cards = {};
      for (const [slot, option, canvas] of photographCards(weapon)) {
        const image = new Image(canvas.width, canvas.height);
        image.src = canvas.toDataURL('image/webp', .84);
        (cards[slot] ??= {})[option] = image;
      }
      return (weaponThumbnails[weapon] = cards);
    },
    // `view` turns the camera around the weapon ({ yaw, pitch } in radians). The interface sets
    // frameAspect on the canvas to the shape of the frame it shows the picture in. The canvas keeps
    // its size and is stretched to that shape when drawn, so a new shape allocates nothing.
    render(loadout, view) {
      const aspect = preview.canvas.frameAspect || width / height;
      if (previewCamera.aspect !== aspect) {
        previewCamera.aspect = orbitCamera.aspect = aspect;
        previewCamera.updateProjectionMatrix();
      }
      const prop = props[loadout.weapon] ?? null;
      carbine.model.visible = !prop;
      for (const { view } of Object.values(props)) view.model.visible = view === prop?.view;
      if (prop) prop.view.setBuild(loadout);
      else carbine.setLoadout(loadout);
      shown = loadout.weapon;
      if (prop?.view === drone) drone.pose(performance.now() / 1000);
      const framed = frame(prop ? prop.view : carbine, loadout);
      // The splayed tripod legs make the turret's outline wide and low; come in to the gun itself.
      if (prop?.view === sentry) framed.position.lerp(focus, .42);
      // The drone's rotor span leaves its pod small in the frame; come in closer.
      if (prop?.view === drone) framed.position.lerp(focus, .3);
      const lens = orbit(framed, view);
      // The bench picture fills the frame whatever its shape, without stretching.
      if (bench) {
        const wide = aspect / (width / height);
        bench.repeat.set(Math.min(1, wide), Math.min(1, 1 / wide));
        bench.offset.set((1 - bench.repeat.x) / 2, (1 - bench.repeat.y) / 2);
      }
      // Only the big preview stands on the bench; part cards keep their plain backdrop.
      photography.background = bench ?? studio;
      turntable.updateMatrixWorld(true);
      const picture = preview.draw(photography, lens);
      picture.viewAspect = aspect;
      photography.background = studio;
      return picture;
    },
    // Where each part slot sits in the last rendered preview, as fractions of its width and
    // height, for the callout lines drawn over it.
    anchors() {
      if (props[shown]) return null;
      const places = shown === 'carbine'
        ? Object.fromEntries(Object.entries(CARD_VIEWS).map(([slot, { focus }]) => [slot, new THREE.Vector3(...focus)]))
        : carbine.anchors();
      if (!places) return null;
      orbitCamera.updateMatrixWorld();
      return Object.fromEntries(Object.entries(places).map(([slot, place]) => {
        // Part positions are in the weapon's own space; carry them through its current turn.
        const point = carbine.model.localToWorld(projected.copy(place)).project(orbitCamera);
        return [slot, { x: point.x * .5 + .5, y: .5 - point.y * .5 }];
      }));
    },
  };
}
