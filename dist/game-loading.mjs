// What is loaded when. The menu needs none of the 3D: the World, and every model, is fetched and
// built behind it, in pieces (background-work.mjs), the likeliest mission first and then the rest.
// A deployment waits only for what its own mission needs: whatever is ready by then is kept, and
// whatever else was being done makes way for it.
//
// Two kinds of work, kept apart: downloads run side by side; everything that uses the one WebGL
// renderer goes through the lane, one job at a time.
import { World } from './world.mjs';
import { LOW_MEMORY, onTransfer, transferShare } from './asset-loading.mjs';
import { URGENT, WorkLane, bitByBit, breath, quiet, rest } from './background-work.mjs';
import { areaModels, rehearseWeapons } from './world-preparation.mjs';
import { enemyModelFile, needEnemyModel } from './enemy-models.mjs';
import { loadWeaponModels, prepareWeaponCosmetics, weaponFiles } from './arsenal-models.mjs';
import { droneFiles, loadDroneModel } from './drone.mjs';
import { COOP_SUITS, hdSuitsAllowed, loadHdSuit, needRiggedSuit, savedSuit, suitFile } from './suits.mjs';
import { armsReady, wearSuit, wornFirstPersonSuit } from './first-person-arms.mjs';
import { loadBench, prepareArmoryArt } from './armory-art.mjs';
import { WEAPON_TYPES, normalizeWeaponLoadout } from './weapon-mods.mjs';
import { keepForOffline } from './offline-copy.mjs';

const WORLD = 9, AHEAD = 8, SETTINGS = 20;
// Downloads take the first part of a deployment's loading bar when there is anything to download.
const START = 4, DOWNLOADED = 60, REHEARSED = 97;

export class GameLoading {
  // `idle()`: the menus are up, nobody is waiting. `current()`: { quality, options } as set now.
  constructor({ canvas, audio, idle, current, onCards = () => {} }) {
    Object.assign(this, { canvas, audio, current, onCards, world: null, rehearsed: '', wanted: '', asked: null, busy: false,
      streaming: false, watching: null, art: null, sharpSuit: null });
    this.lane = new WorkLane({ idle });
  }

  // The World. Its first step makes the WebGL context, at once: the promise of a browser that cannot
  // do that has failed by the time the menu would show.
  start() {
    this.worldReady ??= this.lane.add('world', async () => {
      const world = await World.create(this.canvas, 'artery');
      this.dress(world);
      this.world = world;
      return world;
    }, { rank: WORLD, keep: true }).catch(error => {
      this.worldReady = null;
      throw error;
    });
    this.worldReady.catch(() => {});
    return this.worldReady;
  }

  // Changed settings reach the renderer between two jobs, never in the middle of one.
  settle() {
    return this.lane.add('settings', async () => this.dress(), { rank: SETTINGS, keep: true });
  }
  dress(world = this.world) {
    const { quality, options } = this.current();
    world.setQuality(quality);
    world.applyOptions(options);
  }

  // ----- One mission -----
  // `mission`: { area, weaponLoadout, bossPractice, online }.
  key({ area, weaponLoadout, bossPractice = false, online = false }) {
    const { quality, options } = this.current();
    return JSON.stringify([area, bossPractice, online, quality, options, savedSuit(), this.sharpSuit,
      normalizeWeaponLoadout({ ...weaponLoadout, slot: 'primary' })]);
  }

  files({ area, online }) {
    return [...weaponFiles(), ...droneFiles(), ...(online ? COOP_SUITS : [savedSuit()]).map(suitFile), ...areaModels(area).map(enemyModelFile)];
  }

  // Everything it needs from the network, unpacked. Rejects with MissingAsset.
  async fetchMission(mission, rank) {
    const { area, online } = mission, world = this.start(), types = areaModels(area), suit = savedSuit();
    const weapons = loadWeaponModels(), drone = loadDroneModel(), body = needRiggedSuit(suit);
    // Not when the World is there to hold them: they are most of the download, and are unpacked (and
    // simplified in the worker) while it is being built. Only the weapons go first, which the arena
    // waits for (ground).
    weapons.then(() => Promise.all(types.map(needEnemyModel))).catch(() => {});
    const dressed = Promise.all([world, body]).then(async () => {
      await armsReady();
      // The suit had not arrived when the arms were first put on.
      if (wornFirstPersonSuit() !== suit) await wearSuit(suit);
    });
    let all = false;
    Promise.all([world.then(made => made.textureReady), weapons]).then(async () => {
      await breath();
      if (!all) await this.ground(mission, rank);
    }).catch(() => {});
    await Promise.all([
      world.then(made => made.textureReady),
      // (After the weapons, for the soldiers' carbine.)
      Promise.all([world, weapons]).then(([made]) => made.needModels(types)),
      weapons, drone, dressed, this.audio.prepare(),
      ...online ? COOP_SUITS.map(needRiggedSuit) : [],
    ]);
    all = true;
    return this.world;
  }

  // Meanwhile, the arena itself. The rehearsal cuts it short.
  ground(mission, rank) {
    const key = this.key(mission);
    if (this.rehearsed === key || this.wanted === key) return Promise.resolve();
    this.lane.cancel(name => name.startsWith('rehearse:') && !name.endsWith(key));
    this.wanted = this.rehearsed = '';
    return this.lane.add('rehearse:ground:' + key, turn => this.world.prepareGround(mission, turn), { rank });
  }

  rehearse(mission, rank) {
    const key = this.key(mission);
    if (this.rehearsed === key) return Promise.resolve();
    // Another mission's rehearsal would only be undone by this one.
    this.lane.cancel(name => name.startsWith('rehearse:') && name !== 'rehearse:' + key);
    this.wanted = key;
    return this.lane.add('rehearse:' + key, async turn => {
      // It may have waited out a whole mission.
      if (this.wanted !== key) return;
      this.rehearsed = '';
      const report = (value, label) => {
        this.stage = { key, value, label };
        this.watching?.();
      };
      await this.world.rehearseMission(mission, report, turn);
      this.rehearsed = key;
      this.stage = null;
    }, { rank });
  }

  // Gets a mission ready that is likely to come next. Nobody waits for it; one that is not wanted
  // any more is dropped.
  async ahead(mission) {
    if (this.busy) return;
    const asked = this.asked = mission;
    await this.fetchMission(mission, AHEAD);
    if (this.asked === asked && !this.busy) await this.rehearse(mission, AHEAD);
    // An operator who changed suits gets the new one's sharp copy too.
    if (this.streaming && this.asked === asked && await this.sharpen() && !this.busy) await this.rehearse(mission, AHEAD);
  }

  // The same for a player who is waiting, with a bar that moves: `onProgress(percent, status)`.
  async mission(mission, onProgress) {
    // Until the first frame is drawn nothing else may choose the arena.
    this.busy = true;
    this.asked = null;
    const files = this.files(mission);
    const downloading = transferShare(files) < 1, floor = downloading ? DOWNLOADED : START;
    onProgress(START, 'Setting up the insertion site');
    const stop = onTransfer(() => onProgress(START + (floor - START) * transferShare(files), 'Downloading and decoding weapons, pathogens, suits and sound'));
    try {
      await this.fetchMission(mission, URGENT);
    } finally {
      stop();
    }
    const key = this.key(mission);
    this.watching = () => {
      if (this.stage?.key === key) onProgress(floor + (REHEARSED - floor) * this.stage.value / 100, this.stage.label);
    };
    this.watching();
    try {
      await this.rehearse(mission, URGENT);
    } finally {
      this.watching = null;
    }
    return this.world;
  }

  async firstFrame(sim) {
    await this.lane.add('first frame', () => this.world.firstFrame(sim), { rank: URGENT, keep: true });
    this.busy = false;
  }
  // The deployment came to nothing.
  giveUp() { this.busy = false; }

  // ----- The armory -----
  // Its photography, without the part cards of each weapon (those follow in the background, or when
  // the armory first shows one).
  async armory(rank = 0) {
    if (this.art) return this.art;
    // Nothing is downloaded in the lane: a line gone silent would hold up a deployment.
    const [, , , bench] = await Promise.all([this.start(), loadWeaponModels(), loadDroneModel(), this.bench ??= loadBench()]);
    // (Not dropped half way: it is about a second, and would start over.)
    await this.lane.add('armory', async () => {
      this.art ??= Object.assign(await prepareArmoryArt(this.world, rest, bench), { wanted: weapon => this.cards(weapon, URGENT).then(this.onCards) });
    }, { rank, keep: true });
    return this.art;
  }

  // The same for a player who is waiting.
  async armoryNow(onProgress) {
    const files = [...weaponFiles(), ...droneFiles()];
    const show = () => onProgress(START + 66 * transferShare(files), 'Preparing your microscopic arsenal and the world inside the host.');
    const stop = onTransfer(show);
    show();
    try {
      await Promise.all([this.start(), loadWeaponModels(), loadDroneModel()]);
    } finally {
      stop();
    }
    onProgress(75, 'Photographing the arsenal');
    return this.armory(URGENT);
  }

  // The part cards of one weapon. `onCards()` hears of those the armory asked for itself.
  cards(weapon, rank = 0) {
    return this.lane.add('cards:' + weapon, turn => this.art.prepareThumbnails(weapon, turn), { rank });
  }

  // ----- In the background -----
  // `likely()`: the mission the menu's main button leads to. `finally`: what the game adds.
  async everythingElse(likely, last = []) {
    const { lane } = this;
    keepForOffline().catch(() => {});
    const saving = navigator.connection?.saveData;
    const steps = [
      // (The World with it.)
      () => this.ahead(likely()),
      ...LOW_MEMORY || saving ? [] : [
        () => this.armory(),
        ...Object.keys(WEAPON_TYPES).map(weapon => () => this.cards(weapon)),
        () => { this.streaming = true; return this.ahead(likely()); },
        () => lane.add('cosmetics', turn => bitByBit(prepareWeaponCosmetics(this.world.renderer), turn)),
        () => lane.add('other quality', turn => rehearseWeapons(this.world, [likely().weaponLoadout], { pause: turn })),
        ...last,
      ],
    ];
    for (const step of steps) {
      await quiet();
      try { await step(); } catch (error) { console.info('Left for later:', error.message); }
    }
  }

  // The worn suit's sharper textures.
  async sharpen() {
    const suit = savedSuit();
    if (!hdSuitsAllowed() || this.sharpSuit === suit || !await loadHdSuit(suit) || suit !== savedSuit()) return false;
    await this.lane.add('sharp suit', () => wearSuit());
    this.sharpSuit = suit;
    return true;
  }

  // Every species there is, one at a time, for the missions after the next.
  async everySpecies(areas) {
    for (const type of new Set(areas.flatMap(areaModels))) {
      await quiet();
      await rest();
      await this.world.needModels([type]);
    }
  }
}

