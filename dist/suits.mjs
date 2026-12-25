import * as THREE from './vendor/three.module.js';
import { LOW_MEMORY, loadModel } from './asset-loading.mjs';
import { COOP_SUITS, DEFAULT_COOP_SUIT } from './coop-protocol.mjs';
import { qualityKey, readSetting, writeSetting } from './settings-store.mjs';
import { dressSuit } from './suit-look.mjs';

// Co-op suit catalog. Each suit is generated with Meshy from its concept art and rigged and
// animated by tools/suits/build_v2.sh (dist/assets/suits/rigged/<id>.glb, with a 4K copy in
// rigged/hd). A suit appears once its model has loaded; there is no stand-in.
export const SUITS = Object.freeze({
  vanguard: {
    name: 'Vanguard', archetype: 'Heavy assault armor',
    detail: 'Chipped olive plate armor, brass dive helmet, and an amber visor.',
    accent: '#ff9a35',
  },
  wraith: {
    name: 'Wraith', archetype: 'Stealth infiltrator',
    detail: 'Matte black tactical plating, respirator, and violet light strips.',
    accent: '#c86bff',
  },
  lifeline: {
    name: 'Lifeline', archetype: 'Field corpsman',
    detail: 'White medic armor with red-cross plating and a black visor helmet.',
    accent: '#5dffc8',
  },
  bathysphere: {
    name: 'Bathysphere', archetype: 'Deep-dive pressure suit',
    detail: 'Riveted copper diving helmet, glowing portholes, and orange ballast bands.',
    accent: '#3fe6d6',
  },
});

export { COOP_SUITS, DEFAULT_COOP_SUIT };
// Bumped whenever the suit files change: the offline cache (sw.js) serves models from its own copy
// first and rechecks them only daily, so a rebuilt suit at the same path would keep showing the
// old one. A new query is a new file to the cache.
export const SUIT_ASSET_VERSION = 'meshy-1';
const versioned = path => new URL(path + '?v=' + SUIT_ASSET_VERSION, import.meta.url).href;
export const normalizeSuit = id => COOP_SUITS.includes(id) ? id : DEFAULT_COOP_SUIT;

const SUIT_KEY = 'immune-protocol.coop-suit';

export function savedSuit() {
  return normalizeSuit(readSetting(SUIT_KEY));
}

export function saveSuit(id) {
  writeSetting(SUIT_KEY, normalizeSuit(id));
  dispatchEvent(new Event(SUIT_EVENT));
}

// Fired when the active operator's suit changes (profile screen, lobby, or a profile switch),
// so the first-person arms can re-dress.
export const SUIT_EVENT = 'immune-protocol:suit';

let modelVersion = 0;

// Increments whenever a higher-detail model finishes loading, so worn suits can upgrade.
export const suitModelVersion = () => modelVersion;

// The skinned, motion-captured suits (tools/nanonaut, the Nanonaut's pipeline): one mesh on a
// 52-bone skeleton with every clip, at dist/assets/suits/rigged/<id>.glb. A teammate wears this
// once it has loaded.
const riggedModels = new Map();
const riggedLoads = new Map();
// The High tier's copies: the same mesh, layout and clips with 4K maps (tools/suits/hd_v2.sh,
// at rigged/hd/<suit>.glb). Streamed in only for the suit the camera sits behind (the
// player's own, in third person), the way games stream a hero character's top mip level.
const hdModels = new Map();
const hdLoads = new Map();
export const hdSuitsAllowed = () => !LOW_MEMORY && readSetting(qualityKey) !== 'low';

function prepareRigged(id, gltf, label) {
  const root = new THREE.Group();
  root.name = id + ' (' + label + ')';
  gltf.scene.traverse(part => {
    if (!part.isMesh) return;
    part.castShadow = true;
    part.frustumCulled = false; // skinned: its bounds move with the pose
  });
  root.add(gltf.scene);
  dressSuit(root, id);
  root.userData.humanoid = true;
  root.userData.clips = gltf.animations;
  return root;
}

export function loadHdSuit(id) {
  if (!COOP_SUITS.includes(id) || !hdSuitsAllowed()) return Promise.resolve(null);
  if (!hdLoads.has(id)) {
    const url = versioned('./assets/suits/rigged/hd/' + id + '.glb');
    hdLoads.set(id, loadModel(url).then(gltf => {
      hdModels.set(id, prepareRigged(id, gltf, 'rigged, 4K'));
      modelVersion++;
      return hdModels.get(id);
    }).catch(() => { hdLoads.delete(id); return null; }));
  }
  return hdLoads.get(id);
}

export const suitFile = id => versioned('./assets/suits/rigged/' + id + '.glb');

// Throws when the file cannot be fetched, and tries afresh the next time it is asked.
export function needRiggedSuit(id) {
  if (!riggedLoads.has(id)) {
    riggedLoads.set(id, loadModel(suitFile(id)).then(gltf => {
      const root = prepareRigged(id, gltf, 'rigged');
      riggedModels.set(id, root);
      modelVersion++;
      return root;
    }).catch(error => { riggedLoads.delete(id); throw error; }));
  }
  return riggedLoads.get(id);
}

// The same, or null when there is no such suit or its file is unavailable.
export function loadRiggedSuit(id) {
  return COOP_SUITS.includes(id) ? needRiggedSuit(id).catch(() => null) : Promise.resolve(null);
}

// The rigged template for a suit, or null while it loads (or where it does not exist). `hd` asks
// for the 4K copy and gives the standard one until that is in; game-loading.mjs fetches it, last of
// all and never during a mission.
export const riggedSuit = (id, hd = false) =>
  (hd && hdSuitsAllowed() ? hdModels.get(id) : null) ?? riggedModels.get(id) ?? null;

// Loads every suit's rigged model (startup, the lobby's portraits). Resolves to the templates.
export const loadSuitModels = () => Promise.all(COOP_SUITS.map(id => loadRiggedSuit(id)));
