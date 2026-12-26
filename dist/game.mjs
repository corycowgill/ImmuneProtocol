import { presets } from './graphics-presets.mjs';
import { FrameLimiter } from './render-scale.mjs';
import { Simulation, JUNCTION_INLETS, RULES, TISSUE_NODES, TURN_SENSITIVITY, shotStandIn } from './simulation.mjs';
import { versionQuery } from './asset-versions.mjs';
import { AimAssist } from './aim-assist.mjs';
import { AIDebugSystem } from './ai-debug.mjs';
import { ORGAN_MISSIONS } from './organs.mjs';
import { FIELD_UPGRADES } from './loadouts.mjs';
import {
  WEAPON_ACCENTS, WEAPON_FINISHES, WEAPON_TYPES, legacyWeaponLoadout, loadoutWithBuild,
  normalizeWeaponBuild, normalizeWeaponLoadout,
} from './weapon-mods.mjs';
import { FIELD_UPGRADE_ART } from './armory-art.mjs';
import { GameLoading } from './game-loading.mjs';
import { playIs } from './background-work.mjs';
import { loadingScreen, paintLoading } from './loading-screen.mjs';
import { gameUi } from './ui-browser.mjs';
import { PerfOverlay, perfRequested } from './perf-overlay.mjs';
import { LOW_MEMORY, MissingAsset } from './asset-loading.mjs';
import { loadLab } from './coop-lobby-bay.mjs';
import { SUIT_EVENT, loadSuitModels } from './suits.mjs';
import { ENEMY_MODELS } from './enemy-models.mjs';
import { GameAudio } from './audio.mjs';
import { CoopClient, findCoopServer, savedCoopSession } from './coop-client.mjs';
import { spectateTarget } from './spectate.mjs';
import { COOP_MIN_PLAYERS, COOP_MAX_PLAYERS, CAMPAIGN_AREAS, COOP_CODE_ALPHABET, COOP_CODE_LENGTH } from './coop-protocol.mjs';
import { GamepadInput } from './gamepad.mjs';
import { GamepadMenu } from './gamepad-menu.mjs';
import { currentDifficulty } from './level-hud.mjs';
import { downfallReport, gradeReport, missionReport } from './mission-report.mjs';
import { parseGrades, recordGrade } from './score.mjs';
import { DIFFICULTIES } from './difficulty.mjs';
import { COSMETIC_SLOTS, cosmeticArt, drawWeaponHud, weaponName } from './arsenal-ui.mjs';
import { createArmoryScreen } from './armory-screen.mjs';
import { levelBossStatus } from './level-bosses.mjs';
import { createDiseaseGuide } from './disease-guide.mjs';
import { createUpgradeCards, drawIntel, drawLoadout, drawOperatorCard } from './deployment.mjs';
import { ENDLESS_RECORDS_KEY, ENDLESS_RULES, applyEndless, endlessWavesCleared, isEndlessArea, parseEndlessRecords, recordEndlessRun } from './endless.mjs';
import './interface-setup.mjs';
import { session } from './session.mjs';
import { createSettings } from './game-settings.mjs';
import { askView, onViewChosen, savedView } from './view-choice.mjs';
import { isDown } from './keybinds.mjs';
import { createKeybindSettings } from './keybind-settings.mjs';
import { clearAbilityHints, reloadAbilityHints, resetAbilityHints, updateAbilityHints } from './ability-hints.mjs';
import { briefingPlaying, playCampaignBriefing, playCampaignEnding, playCredits, playMissionBriefing } from './campaign-briefing.mjs';
import { keepForOffline } from './offline-copy.mjs';
import { byId, isTouch, reducedMotion, pad, clamp, setText } from './dom.mjs';
import { bestKey, muteKey, junctionKey, heartKey, tutorialKey, sensitivityKey, qualityKey, checkpointKey, unlockedKey, practiceLoadoutKey, weaponLoadoutKey, weaponModKey, weaponFinishKey, coopNameKey, megaVirusKey, gradesKey, musicVolumeKey, effectsVolumeKey, readSetting, writeSetting, profiles } from './settings-store.mjs';
import { campaignAreas, missions, missionName, nextMission } from './mission-text.mjs';
import { fadeRun, hudFeed } from './hud-feed.mjs';
import { callsign, translate } from './i18n.mjs';
import { game, touchTurret, junctionSupply, supplyButtons, drawJunctionStatus, drawTurretHud, resetHud, drawPlayerScores, drawHud, drawMarkers, drawBranches, drawCombatFeedback } from './hud.mjs';
import { announce, applyEvents, clearAnnouncement, nextAnnouncement } from './field-events.mjs';
import {
  canvas, clearControls, commands, controllerFrame, controls, input, keys, pauseDialog, releaseMouse, requestMouse,
  configureController, presses, rumblePad, syncControllerAudioHint, touch, touchControls, companionReady,
} from './controls.mjs';
import { Haptics } from './haptics.mjs';
import { TimeWarp, lastKill } from './time-warp.mjs';
import { achievements, refreshAchievementMenu } from './achievement-system.mjs';
import { promptOperatorAtStartup } from './profile-system.mjs';
import { armoryDialog, armoryEvents, armoryOpen, openArmory } from './armory-menu.mjs';

const menu = byId('menu');
const aiDebug = new AIDebugSystem(document);
const deploy = byId('deploy');
const newCampaignButton = byId('new-campaign');
const newCampaignDialog = byId('new-campaign-dialog');
const newCampaignDetail = byId('new-campaign-detail');
const coopOpen = byId('coop-open');
const coopDialog = byId('coop-dialog');
const coopStatus = byId('coop-status');
const coopName = byId('coop-name');
const coopCode = byId('coop-code');
const coopEntry = byId('coop-entry');
const coopLobby = byId('coop-lobby');
const coopLink = byId('coop-link');
const coopReady = byId('coop-ready');
const coopRoster = byId('coop-roster');
const coopHud = byId('coop-hud');
const missionSelect = byId('mission-select');
const endlessOpen = byId('endless-open');
const missionDialog = byId('mission-dialog');
const missionGallery = byId('mission-gallery');
const missionList = byId('mission-list');
const missionError = byId('mission-error');
const practiceDeploy = byId('deploy-practice');
const missionPreviewTitle = byId('mission-preview-title');
const missionPreviewDetail = byId('mission-preview-detail');
const practiceLoadout = byId('practice-loadout');
const practiceLoadoutDetail = byId('practice-loadout-detail');
const megaVirusDeploy = byId('deploy-mega-virus');
const megaVirusStatus = byId('mega-virus-status');
const megaVirusThumb = byId('mega-virus-thumb');
const missionThumbnails = [...missionDialog.querySelectorAll('.mission-thumb')];
const missionEntries = [...missionList.querySelectorAll('[data-deploy-area]')].map(button => ({
  area: button.dataset.deployArea, button, bossPractice: false,
}));
missionEntries.push({ area: 'brain', button: megaVirusDeploy, bossPractice: true });
for (const entry of missionEntries) {
  const index = document.createElement('span');
  index.className = 'mission-index';
  index.setAttribute('aria-hidden', 'true');
  index.textContent = entry.bossPractice ? '✦' : String(CAMPAIGN_AREAS.indexOf(entry.area) + 1).padStart(2, '0');
  entry.status = document.createElement('span');
  entry.status.className = 'mission-status';
  entry.button.append(index, entry.status);
}
let selectedPracticeMission = missionEntries[0];
const continueButton = byId('continue-mission');
const continueLabel = byId('continue-mission-label');
const resumeCampaignButton = byId('resume-campaign');
const resumeCampaignLabel = byId('resume-campaign-label');
const replay = byId('replay');
const replayLabel = byId('replay-label');
const resultKicker = byId('result-kicker');
const returnMenu = byId('return-menu');
const resultLaunchError = byId('result-launch-error');
const resultTissueStat = byId('result-tissue-stat');
const resultNodes = byId('result-nodes');
const campaignReward = byId('campaign-reward');
const campaignProgress = byId('campaign-progress');
const upgradeNote = byId('campaign-upgrade-note');
const upgradeButtons = [...document.querySelectorAll('[data-upgrade]')];
const campaignReport = byId('campaign-report');
const campaignTissueList = byId('campaign-tissue-list');
const campaignAverage = byId('campaign-average');
const manual = byId('manual-dialog');
const resultDialog = byId('result-dialog');
const resultTitle = byId('result-title');
const extractionDialog = byId('extraction-dialog');
const extractionTissue = byId('extraction-tissue');
const extractionNodes = byId('extraction-nodes');
const extractionSuit = byId('extraction-suit');
const extractionAmmo = byId('extraction-ammo');
const extractionBonus = byId('extraction-bonus');
const extractNow = byId('extract-now');
const stayOvertime = byId('stay-overtime');
const settingsDialog = byId('settings-dialog');
const sensitivityControl = byId('look-sensitivity');
const sensitivityValue = byId('look-sensitivity-value');
const qualityControl = byId('graphics-quality');
const campaignEquipped = byId('campaign-equipped');
session.audio = new GameAudio();
playIs(() => session.running);


// Menu, co-op and campaign state; what is shared with other modules is on `session`.
let coopClient;
let coopHost;
let coopBusy = false;
let coopClock = 0;
let campaign = null;
let selectedUpgrade = null;
let practice = null;
let loading = false;
const limiter = new FrameLimiter();
let lastFrame = 0;
let animation = 0;
// A lost mission's closing shot, before the report: { start, until } in frame time.
let missionOutro = null;
const OUTRO_INPUT = Object.freeze({
  moveX: 0, moveZ: 0, lookX: 0, lookY: 0, fire: false, aim: false, sprint: false, repair: false, reload: false,
  deploy: false, carry: false, swap: false, jump: false, crouch: false, dash: false, melee: false, grenade: false, stun: false, ping: false,
});
const OUTRO_SECONDS = 7;
// Toggle-aim state: the latched aim and whether the aim control was down last frame.
let aimLatched = false;
// Slowed time (time-warp.mjs): a perfect dodge, a bash that lands, the last kill of a wave.
const timeWarp = new TimeWarp();
let aimWasHeld = false;
let assistWasAiming = false;

// Whether the eye has a clear line to a point: scenery, tissue nodes and valves block it (other
// pathogens do not). Aim assist only helps onto targets that pass.
function sightCheck(sim) {
  const tracer = shotStandIn(sim, []), player = sim.player;
  return point => {
    const dx = point.x - player.x, dy = point.y - player.y, dz = point.z - player.z, distance = Math.hypot(dx, dy, dz);
    if (distance < 1) return true;
    const ray = { x: dx / distance, y: dy / distance, z: dz / distance };
    try {
      return Simulation.prototype.traceRay.call(tracer, player, ray, false, sim.weapon ?? {}, distance).distance >= distance - .6;
    } catch { return true; }
  };
}
const aimAssist = new AimAssist();
// Seconds the right stick has been held near full sideways tilt, for the turn boost.
let turnHeld = 0;
const fpsCounter = byId('fps-counter');
// Settings > Video > Performance overlay, or ?perf in the address (perf-overlay.mjs).
const perf = new PerfOverlay(byId('perf-overlay'));
const perfForced = perfRequested();
let fpsFrames = 0;
let fpsSince = 0;
function countFrame(now) {
  if (fpsCounter.hidden) return;
  fpsFrames++;
  if (!fpsSince) fpsSince = now;
  if (now - fpsSince >= 500) {
    setText(fpsCounter, Math.round(fpsFrames * 1000 / (now - fpsSince)) + ' FPS');
    fpsFrames = 0;
    fpsSince = now;
  }
}

// The wider options menu (game-settings.mjs). The World picks these up when it is created.
session.haptics = new Haptics(rumblePad);
function applyOptions(values, changed) {
  session.options = values;
  configureController(values);
  session.haptics.configure({ intensity: values['controller-vibration'], triggers: values['trigger-rumble'] });
  // Let the player feel the new strength while adjusting it with a controller.
  if ((changed === 'controller-vibration' || changed === 'trigger-rumble') && session.usingGamepad) {
    const now = performance.now();
    session.haptics.preview(now);
    previewRumble();
  }
  session.reduceMotion = values['reduce-motion'] === 'system' ? reducedMotion : values['reduce-motion'] === 'on';
  if (values['aim-mode'] !== 'toggle') aimLatched = false;
  fpsCounter.hidden = !values['show-fps'];
  perf.setEnabled(values['perf-overlay'] || perfForced);
  fpsFrames = fpsSince = 0;
  session.audio.setLevels(values['master-volume'], values['ambience-volume']);
  redraw();
}
// How the world is drawn has changed. The change waits its turn behind whatever is being prepared; a
// paused mission shows it at once. (A World still being built takes the settings as they are then.)
function redraw() {
  if (!session.world) return;
  loader.settle().then(() => {
    if (session.running && session.paused) session.world.render(session.sim, 0, input, session.reduceMotion);
  });
  planAhead();
}
// Outside play no frame runs, so the settings preview drives its own short rumble loop.
let rumblePreview = 0;
function previewRumble() {
  cancelAnimationFrame(rumblePreview);
  const tick = now => {
    session.haptics.update(now);
    rumblePreview = session.haptics.effects.length && !(session.running && !session.paused) ? requestAnimationFrame(tick) : 0;
    if (!rumblePreview && !(session.running && !session.paused)) session.haptics.stop();
  };
  rumblePreview = requestAnimationFrame(tick);
}
const options = createSettings(byId('settings-dialog'), applyOptions);
// The camera view is chosen per operator (view-choice.mjs): picking applies it like the setting,
// switching operator brings back theirs, and Settings can reopen the screenshots to compare.
onViewChosen(id => options.set('camera-view', id));
addEventListener('immune-protocol:profile', () => { if (options.values['camera-view'] !== savedView()) options.set('camera-view', savedView()); });
{
  const row = byId('settings-dialog').querySelector('[data-option="camera-view"]');
  const compare = document.createElement('button');
  compare.type = 'button';
  compare.id = 'setting-camera-compare';
  compare.className = 'button outline';
  compare.textContent = 'Compare views';
  compare.addEventListener('click', () => askView());
  row?.append(compare);
}
// Settings > Tools: the model viewer (every character model and its animations).
{
  const list = byId('settings-dialog').querySelector('.settings-list');
  const heading = document.createElement('h3');
  heading.className = 'settings-group';
  heading.textContent = 'Tools';
  const row = document.createElement('div');
  row.className = 'setting-row';
  row.dataset.option = 'view-models';
  const label = document.createElement('span');
  label.textContent = 'Models and animations';
  const open = document.createElement('button');
  open.type = 'button';
  open.id = 'setting-view-models';
  open.className = 'button outline';
  open.textContent = 'View models';
  let viewer = null;
  open.addEventListener('click', async () => {
    viewer ??= (await import('./model-viewer.mjs')).createModelViewer(byId('models-dialog'));
    viewer.open();
  });
  row.append(label, open);
  list?.append(heading, row);
}
const keybinds = createKeybindSettings(byId('settings-dialog'));
byId('settings-reset').addEventListener('click', () => {
  options.reset();
  keybinds.reset();
  resetAbilityHints();
  session.sensitivity = 1;
  writeSetting(sensitivityKey, 1);
  syncSettings();
  for (const id of ['music-volume', 'effects-volume']) {
    const control = byId(id);
    control.value = 1;
    control.dispatchEvent(new Event('input'));
  }
  if (session.muted) setMuted(false);
});

// Saved settings and progress.
let bestScore = Number(readSetting(bestKey)) || 0;
session.muted = readSetting(muteKey) === 'true';
let unlockedMission = Math.max(
  campaignAreas.indexOf(readSetting(unlockedKey)),
  readSetting(heartKey) === 'true' ? 2 : readSetting(junctionKey) === 'true' ? 1 : 0,
);
// Where a saved campaign resumes (which mission and the results so far); not the wave checkpoint.
let campaignCheckpoint = readCheckpoint();
let megaVirusReached = readSetting(megaVirusKey) === 'true';
session.trainingComplete = readSetting(tutorialKey) === 'true';
session.sensitivity = clamp(Number.parseFloat(readSetting(sensitivityKey)) || 1, 0.5, 2.5);
if (LOW_MEMORY) {
  for (const option of [...qualityControl.options]) {
    if (option.value === 'medium' || option.value === 'ultra') option.remove();
  }
}
// 'auto' until the player picks one: the game then fits the picture to the machine (World.setQuality).
const savedQuality = readSetting(qualityKey);
let graphicsQuality = Object.hasOwn(presets, savedQuality) && [...qualityControl.options].some(option => option.value === savedQuality) ? savedQuality : 'auto';
const savedLevel = key => {
  const value = Number.parseFloat(readSetting(key));
  return Number.isFinite(value) ? clamp(value, 0, 1) : 1;
};
let musicVolume = savedLevel(musicVolumeKey);
let effectsVolume = savedLevel(effectsVolumeKey);
session.weaponLoadout = readWeaponLoadout();

// Missions always start with the primary weapon in hand.
function readWeaponLoadout() {
  try {
    const saved = JSON.parse(readSetting(weaponLoadoutKey));
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) return normalizeWeaponLoadout({ ...saved, slot: 'primary' });
  } catch { /* Recover from a malformed setting using the legacy preferences. */ }
  return legacyWeaponLoadout(readSetting(weaponModKey), readSetting(weaponFinishKey));
}

function readCheckpoint() {
  try {
    const saved = JSON.parse(readSetting(checkpointKey));
    if (!saved || !Array.isArray(saved.results) || saved.results.length >= campaignAreas.length) return null;
    if (saved.upgrade !== null && !Object.hasOwn(FIELD_UPGRADES, saved.upgrade)) return null;
    const valid = saved.results.every((result, index) => result?.area === campaignAreas[index] &&
      [result.tissue, result.score, result.kills].every(Number.isFinite) &&
      Array.isArray(result.nodes) && result.nodes.length >= 2 &&
      result.nodes.every(node => typeof node?.name === 'string' && Number.isFinite(node.health)));
    return valid && saved.results.length <= unlockedMission ? saved : null;
  } catch {
    return null;
  }
}

function saveCheckpoint(run) {
  campaignCheckpoint = run;
  writeSetting(checkpointKey, JSON.stringify(run));
}

function syncSettings() {
  sensitivityControl.value = session.sensitivity;
  sensitivityValue.value = session.sensitivity.toFixed(2) + '×';
  qualityControl.value = graphicsQuality;
}

function setMuted(value) {
  session.muted = value;
  session.audio.setMuted(value);
  syncControllerAudioHint();
  writeSetting(muteKey, value);
  // The settings footer names the action, since Master volume already shows the level.
  setText(byId('audio-setting-state'), value ? 'Unmute all' : 'Mute all');
  document.querySelectorAll('[data-mute]').forEach(button => {
    button.setAttribute('aria-pressed', String(value));
    button.title = value ? 'Unmute audio' : 'Mute audio';
    button.querySelector('use').setAttribute('href', value ? '#muted' : '#sound');
    const state = button.querySelector('[data-audio-label]');
    if (state) setText(state, value ? 'Audio muted' : 'Audio on');
  });
}

function syncMusic() {
  let mode = 'silent';
  if (!session.paused && !document.hidden) {
    const counterattack = session.running && session.sim.gastric && session.sim.phase === 'intermission' && session.sim.enemies.length > 0;
    const recovering = session.running && ((session.sim.phase === 'intermission' && !counterattack) || session.sim.tutorial === 'repair' || session.sim.valve?.colonyDefeated);
    if (session.running && (session.sim.phase === 'combat' || counterattack) && !recovering) mode = 'combat';
    else if (!menu.hidden || recovering) mode = 'drift';
  }
  session.audio.setMusic(mode);
}

function displayBest() {
  const best = byId('high-score');
  best.hidden = bestScore === 0;
  setText(byId('high-score-value'), Math.round(bestScore).toLocaleString());
}

function displayMissionAccess() {
  const unavailable = loading || !session.ready;
  // The campaign can start any mission already reached (in this run or an earlier one).
  const campaignMode = deployment.mode === 'campaign';
  const reachable = campaignMode ? campaignReach() : 0;
  const endlessMode = deployment.mode === 'endless';
  for (const { button, bossPractice, area } of missionEntries) {
    button.disabled = unavailable || (bossPractice && !megaVirusReached) ||
      (campaignMode && (bossPractice || campaignAreas.indexOf(area) > reachable)) ||
      (endlessMode && (bossPractice || !isEndlessArea(area)));
  }
  deploy.disabled = missionSelect.disabled = endlessOpen.disabled = armoryOpen.disabled = unavailable;
  coopOpen.disabled = unavailable;
  newCampaignButton.disabled = unavailable;
  practiceLoadout.disabled = unavailable;
  practiceDeploy.disabled = selectedPracticeMission.button.disabled;
  setText(megaVirusStatus, megaVirusReached ? 'Start at Wave 3 with fresh supplies.' : 'Reach the Mega Virus in Neural Cortex to unlock.');
  megaVirusThumb.hidden = !megaVirusReached || !megaVirusThumb.naturalWidth;
  resumeCampaignButton.hidden = !campaignCheckpoint;
  resumeCampaignButton.disabled = unavailable;
  newCampaignButton.hidden = !campaignCheckpoint;
  deploy.hidden = !!campaignCheckpoint;
  if (campaignCheckpoint) {
    const next = campaignCheckpoint.results.length;
    setText(resumeCampaignLabel, 'Mission ' + (next + 1) + ' of ' + campaignAreas.length + ' · ' + missionName(campaignAreas[next]));
  }
  drawOperator();
}

function drawOperator() {
  drawOperatorCard({
    secured: campaignCheckpoint ? campaignCheckpoint.results.length : Math.min(unlockedMission, campaignAreas.length),
    areas: campaignAreas, missionName, best: bestScore,
    difficulty: DIFFICULTIES[currentDifficulty()]?.name ?? 'Medium',
    loadout: session.weaponLoadout,
  });
}

function updatePracticeLoadout() {
  const id = practiceLoadout.value;
  const upgrade = FIELD_UPGRADES[id];
  setText(practiceLoadoutDetail, upgrade?.description ?? 'Standard equipment without a field upgrade.');
  upgradeCards?.sync();
}

function savedPracticeLoadout() {
  const saved = readSetting(practiceLoadoutKey);
  return Object.hasOwn(FIELD_UPGRADES, saved) ? saved : 'standard';
}

function setupLoadouts() {
  practiceLoadout.value = savedPracticeLoadout();
  upgradeCards = createUpgradeCards(byId('deploy-upgrades'), practiceLoadout);
  for (const button of upgradeButtons) {
    const { name, description } = FIELD_UPGRADES[button.dataset.upgrade];
    setText(button.querySelector('strong'), name);
    const detail = button.querySelector('[data-upgrade-detail]') ?? button.querySelector('span');
    setText(detail, description);
  }
  updatePracticeLoadout();
}

// The menu comes first: it needs its own pictures and nothing of the 3D. Everything else follows
// behind it (game-loading.mjs), and whatever a player asks for waits only for its own part.
const picture = async src => {
  const image = new Image();
  image.src = src;
  await image.decode();
};

async function prepareGame() {
  const after = ms => new Promise(resolve => setTimeout(resolve, ms));
  await paintLoading();
  try {
    const world = loader.start();
    world.then(made => { session.world = made; }, () => {});
    // Its own pictures and fonts, for as long as a player would wait for those: the menu shows a later one
    // when it comes.
    const dressed = Promise.all([
      picture('./assets/hero.webp'), picture(FIELD_UPGRADE_ART),
      ...missionThumbnails.map(image => image.decode().catch(() => { image.hidden = true; })),
      document.fonts.ready,
    ]);
    await Promise.all([
      Promise.race([dressed, after(10000)]),
      // A browser that has no WebGL 2 says so here, not at the first deployment.
      Promise.race([world, paintLoading()]),
    ]);
    session.ready = true;
    displayMissionAccess();
    await loadingScreen.finish();
    if (new URL(location.href).searchParams.has('debug')) {
      window.__immune = { launch: area => { if (session.running) mainMenu(); return launch(area, null, { upgrade: null }); },
        sim: () => session.sim, get world() { return session.world; }, resume, loader };
    }
    if (roomCode(new URL(location.href).searchParams.get('room'))) {
      const intro = byId('studio-intro');
      if (intro.open) intro.addEventListener('close', openCoop, { once: true });
      else openCoop();
    } else promptOperatorAtStartup(byId('studio-intro'));
    keepForOffline().catch(() => {});
    // (Pictures still on their way would come behind all of the models.)
    await Promise.race([dressed.catch(() => {}), after(60000)]);
    loader.everythingElse(likelyMission, [
      // The co-op lab, the other suits and the pathogens of later missions.
      async () => { await Promise.all([loadLab(), loadSuitModels()]); },
      () => loader.everySpecies(campaignAreas),
      async () => { for (const type of Object.keys(ENEMY_MODELS)) await picture(new URL('./assets/enemies/portraits/' + type + '.webp' + versionQuery(type), import.meta.url).href); },
    ]).then(keepForOffline).catch(() => {});
  } catch (error) {
    console.error('Could not prepare Immune Protocol', error);
    loadingScreen.fail(LOW_MEMORY
      ? 'The device could not finish loading the game. Close other tabs and retry. A connection or graphics-memory limit may have interrupted preparation.'
      : 'The lab could not finish preparation. Check your connection and WebGL 2, then retry.');
  }
}

const loader = new GameLoading({
  canvas, audio: session.audio,
  // Nobody is waiting: the menus are up, and the armory is not turning a weapon on its bench.
  idle: () => !loading && !session.running && !armoryDialog.open,
  current: () => ({ quality: graphicsQuality, options: session.options }),
  onCards: () => { if (armoryDialog.open) session.armoryScreen?.draw(); },
});

// The mission the player is likeliest to start next: the one a report leads to, or the campaign's.
let nextArea = null;
function likelyMission() {
  return missionFor(nextArea ?? campaignAreas[campaignCheckpoint?.results.length ?? 0]);
}
function missionFor(area, { bossPractice = false, online = false, weaponLoadout = session.weaponLoadout } = {}) {
  return { area, bossPractice, online, weaponLoadout: weaponLoadout ?? session.weaponLoadout };
}

// Gets that mission ready behind the menus, or another the player has shown interest in. A player
// who is still choosing moves on before anything has started.
let planned = 0;
function planAhead(mission = likelyMission, wait = 900) {
  clearTimeout(planned);
  // A phone holds one mission at a time and works on it during its briefing, not before.
  if (LOW_MEMORY || !session.ready || navigator.connection?.saveData) return;
  planned = setTimeout(() => {
    if (!session.running && !loading) prepareAhead(typeof mission === 'function' ? mission() : mission);
  }, wait);
}
function prepareAhead(mission) {
  clearTimeout(planned);
  loader.ahead(mission).catch(error => console.info('Not ready ahead of time:', error.message));
}

// Loads something the player is waiting for. A file that cannot be fetched is asked for again when
// the player says so; if that fails too, the page starts over.
async function untilLoaded(load) {
  for (let failures = 0; ; failures++) {
    try {
      return await load();
    } catch (error) {
      if (!(error instanceof MissingAsset)) throw error;
      console.error('Loading was interrupted', error);
      releaseMouse();
      await loadingScreen.askRetry('The lab lost its connection. Check your connection and retry loading.');
      if (failures) {
        location.reload();
        await new Promise(() => {});
      }
    }
  }
}

// The armory's bench is photographed in the background; opened before that, it is waited for here.
armoryEvents.prepare = async () => {
  if (loading) return false;
  if (!loader.art) {
    const previousControl = document.activeElement;
    loading = true;
    displayMissionAccess();
    try {
      loadingScreen.begin('Armory', 'Preparing your microscopic arsenal and the world inside the host.', 'ARMORY');
      await untilLoaded(() => loader.armoryNow((value, label) => loadingScreen.progress(value, label)));
      await loadingScreen.finish();
    } catch (error) {
      console.error('Could not open the armory', error);
      loadingScreen.fail('The lab could not finish preparation. Check your connection and WebGL 2, then retry.');
      return false;
    } finally {
      loading = false;
      displayMissionAccess();
    }
    previousControl?.focus?.({ preventScroll: true });
  }
  session.armoryArt = loader.art;
  return true;
};

function roomCode(value) {
  const code = String(value ?? '').trim().toUpperCase();
  return code.length === COOP_CODE_LENGTH && [...code].every(char => COOP_CODE_ALPHABET.includes(char)) ? code : '';
}

function setInviteCode(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  if (url.href !== location.href) history.replaceState(null, '', url);
}

function setCoopStatus(message = '') {
  coopStatus.hidden = !message;
  setText(coopStatus, message);
}

function syncCoopIndicators() {
  if (!coopClient?.session) return;
  const { room, localPlayer, connected } = coopClient;
  const partners = room?.players.filter(player => player.id !== localPlayer?.id) ?? [];
  const away = partners.filter(partner => !partner.connected);
  const allies = session.sim?.players?.filter(player => player.id !== coopClient.session.id && player.linked !== false) ?? [];
  const reconnectTime = room?.reconnectDeadline ? Math.max(0, Math.ceil((room.reconnectDeadline - Date.now()) / 1000)) : 0;
  const down = session.sim?.player?.downed;
  setText(byId('coop-ally'), partners.length ? partners.map(partner => {
    const ally = allies.find(player => player.id === partner.id);
    return callsign(partner.name) + (!partner.connected ? ' · Reconnecting' : ally?.downed ? ' · Down' : '');
  }).join(' / ') : 'Online co-op');
  // A teammate reconnecting no longer holds the match; their countdown sits beside the squad.
  const squad = allies.length ? allies.map(ally => (callsign(ally.name) || 'Teammate') + ': ' + (ally.downed ? 'Down' : Math.ceil(ally.health) + '%')).join(' / ') : 'Connected';
  const reconnecting = away.length ? away.map(partner => callsign(partner.name)).join(' / ') + ' reconnecting · ' + reconnectTime + 's' : '';
  const news = !connected ? 'Reconnecting…'
    : down ? (session.sim.wave < session.sim.waves ? 'Suit down · Rejoin next wave' : 'Suit down · Teammate still active') : '';
  setText(byId('coop-match-status'), news || (reconnecting ? (allies.length ? squad + ' · ' : '') + reconnecting : partners.length ? squad : 'Squad of one'));
  // The HUD draws the suits themselves (hudFeed.squad), so it only needs the rest.
  hudFeed.squadNote = news || reconnecting || (allies.length ? '' : partners.length ? squad : 'Squad of one');
}

function syncCoopRoom() {
  const room = coopClient?.room;
  // The room seat; `session` stays the game's own state (onlineRun, running).
  const seat = coopClient?.session;
  coopEntry.hidden = !coopHost || !!seat;
  coopLobby.hidden = !room || !seat;
  byId('coop-create').disabled = coopBusy;
  byId('coop-join').querySelector('button').disabled = coopBusy;
  if (!room || !seat) return;
  if (session.onlineRun && !session.running && room.phase === 'lobby') {
    mainMenu(true);
    openCoop();
    return;
  }
  const invite = new URL(location.pathname, location.origin);
  invite.searchParams.set('room', seat.code);
  coopLink.value = invite.href;
  setText(byId('coop-room-code'), seat.code);
  const roster = room.players.map(player => {
    const row = document.createElement('li');
    const name = document.createElement('strong');
    const status = document.createElement('span');
    name.textContent = player.name + (player.id === seat.id ? ' (you)' : '');
    status.textContent = !player.connected ? 'Reconnecting' : player.ready ? 'Ready' : 'Preparing';
    status.dataset.ready = String(player.ready && player.connected);
    row.append(name, status);
    return row;
  });
  while (roster.length < COOP_MAX_PLAYERS) {
    const row = document.createElement('li');
    row.textContent = roster.length < COOP_MIN_PLAYERS ? 'Waiting for a teammate' : 'Optional third player';
    roster.push(row);
  }
  coopRoster.replaceChildren(...roster);
  const local = coopClient.localPlayer;
  coopReady.disabled = !coopClient.connected || !local || !['lobby', 'finished'].includes(room.phase);
  setText(coopReady.firstChild, local?.ready ? 'Cancel ready ' : 'Ready ');
  byId('coop-close').setAttribute('aria-label', 'Leave room and close online co-op');
  if (coopDialog.open) {
    setCoopStatus(!coopClient.connected ? 'Reconnecting to the room…' : room.phase === 'finished' ? 'Ready up at the mission checkpoint.'
      : room.players.length < COOP_MIN_PLAYERS ? 'Invite one or two friends to join.'
        : room.players.length < COOP_MAX_PLAYERS ? 'Ready up to deploy as a pair. A third player can join at any time, even mid-mission.'
          : 'All three players must ready up to deploy.');
  }
  if (session.onlineRun && resultDialog.open) syncCoopCheckpoint();
  syncCoopIndicators();
  // The arena is made ready while the squad picks its suits.
  if (!session.running && room.phase === 'lobby') {
    planAhead(missionFor(room.settings?.mode === 'endless' ? room.settings.arena : campaignAreas[0], { online: true }));
  }
}

function clearCoopRoom(notifyServer) {
  coopClient?.stop(notifyServer);
  clearInterval(coopClock);
  coopClock = 0;
  coopBusy = false;
  setInviteCode('');
  byId('coop-close').setAttribute('aria-label', 'Close online co-op');
  syncCoopRoom();
}

function handleCoopEnd(message) {
  if (session.onlineRun) mainMenu();
  clearCoopRoom(false);
  if (!coopDialog.open) coopDialog.showModal();
  setCoopStatus(message);
  byId('coop-title').focus({ preventScroll: true });
}

function getCoopClient() {
  // Made while the game loads, before the server is known; it is pointed at the server found
  // later, so a copy on GitHub Pages connects to the co-op server rather than to Pages itself.
  if (coopClient) {
    if (coopHost) coopClient.useServer(coopHost);
    return coopClient;
  }
  coopClient = new CoopClient(coopHost || location.href);
  coopClient.addEventListener('connection', event => {
    coopBusy = true;
    if (session.onlineRun) clearControls();
    if (coopDialog.open) setCoopStatus(event.detail === 'reconnecting' ? 'Reconnecting to the room…' : 'Connecting to the game server…');
    if (session.onlineRun && resultDialog.open) syncCoopCheckpoint();
    syncCoopIndicators();
  });
  coopClient.addEventListener('session', event => {
    coopBusy = false;
    setInviteCode(event.detail.code);
    if (!coopClock) coopClock = setInterval(syncCoopIndicators, 500);
  });
  coopClient.addEventListener('room', syncCoopRoom);
  coopClient.addEventListener('state', event => {
    const state = event.detail;
    const phase = coopClient.room?.phase;
    if (!session.running && (session.onlineRun || coopDialog.open) && ['playing', 'intermission'].includes(phase)) {
      launch(state.area, null, null, coopClient.view);
    } else if (!session.running && !session.onlineRun && coopDialog.open && phase === 'finished') {
      session.sim = coopClient.view;
      session.onlineRun = true;
      coopDialog.close();
      finish();
    } else if (session.onlineRun && session.running && session.paused && ['won', 'lost'].includes(state.phase)) {
      session.sim = coopClient.frame(0, input, performance.now());
      applyEvents();
      settingsDialog.close();
      armoryDialog.close();
      pauseDialog.close();
      session.paused = false;
      finish();
    }
  });
  coopClient.addEventListener('problem', event => {
    coopBusy = false;
    if (session.onlineRun && !coopClient.session) handleCoopEnd(event.detail);
    else {
      syncCoopRoom();
      setCoopStatus(event.detail);
    }
  });
  coopClient.addEventListener('ended', event => handleCoopEnd(event.detail));
  return coopClient;
}

async function openCoop() {
  if (!session.ready || session.running || coopDialog.open) return;
  const url = new URL(location.href);
  const code = roomCode(url.searchParams.get('room'));
  coopDialog.showModal();
  coopDialog.scrollTop = 0;
  byId('coop-title').focus({ preventScroll: true });
  let newer = false;
  if (!coopHost) {
    // Opened again after a failure, it shows the new search and not the old answer.
    coopDialog.dataset.offline = 'false';
    setCoopStatus('Finding the game server…');
    coopHost = await findCoopServer(location, {
      onNewer: () => { newer = true; },
      onWaiting: () => coopDialog.open && setCoopStatus('Waking the game server… This can take up to a minute.'),
    });
  }
  if (!coopDialog.open) return;
  coopDialog.dataset.offline = String(!coopHost);
  coopDialog.dataset.newer = String(newer);
  if (!coopHost) {
    setCoopStatus(newer ? 'A newer version of the game is out. Reload this page to play online co-op.'
      : 'The game server is not answering. Close and reopen online co-op to try again.');
    return;
  }
  if (code) coopCode.value = code;
  coopName.value = readSetting(coopNameKey) ?? profiles.active?.name ?? '';
  const client = getCoopClient();
  setCoopStatus('Preparing the miniaturization lab…');
  try { await client.lobby.prepare(); }
  catch (error) {
    console.error('Could not prepare the co-op lab', error);
    setCoopStatus('The lab could not finish loading. Close and reopen online co-op to retry.');
    return;
  }
  if (!coopDialog.open) return;
  const saved = code && savedCoopSession(code);
  setCoopStatus(code ? 'You’ve been invited to room ' + code + '.' : '');
  if (saved && !client.session) client.connect({ type: 'resume', code, token: saved.token });
  syncCoopRoom();
}

function enterCoop(type, code) {
  if (!coopHost || coopBusy) return;
  const name = coopName.value.trim();
  writeSetting(coopNameKey, name);
  getCoopClient().connect({ type, name, code, loadout: session.weaponLoadout });
  syncCoopRoom();
}

// The checkpoint a mission can resume from: the start of the current wave once past the first,
// or of the lungs' airway objective. null when a retry would be the same as starting over.
function waveCheckpoint(sim = session.sim) {
  const checkpoint = sim?.checkpoint;
  return checkpoint && (checkpoint.wave > 1 || checkpoint.stage === 'airway') ? checkpoint : null;
}

function checkpointName(checkpoint) {
  return checkpoint.stage === 'airway' ? 'the airway' : checkpoint.overtime ? 'Overtime' : 'wave ' + checkpoint.wave;
}

// Takes down a mission that was loading and will not start.
async function abandonLaunch() {
  loader.giveUp();
  await loadingScreen.finish();
  if (missionOutro) endMissionOutro();
  session.running = false;
  session.onlineRun = false;
  coopHud.hidden = true;
  session.audio.setActive(false);
  releaseMouse();
}

// checkpoint: resume this mission at the start of a wave reached in an earlier attempt.
async function launch(area, run = null, drill = null, onlineState = null, checkpoint = null) {
  const junction = area === 'junction';
  const heart = area === 'heart';
  const index = campaignAreas.indexOf(area);
  if (!session.ready || loading || session.running || index < 0 || (!drill && !onlineState && index > unlockedMission)) return;
  if (drill?.bossPractice && (area !== 'brain' || !megaVirusReached)) return;
  if (briefingPlaying()) return;
  if (run && !drill && !onlineState && !checkpoint) {
    // The mission is made ready behind its briefing, so what is left to wait for afterwards is short.
    prepareAhead(missionFor(area));
    await playMissionBriefing(area);
    if (!session.ready || loading || session.running) return;
  }
  const fromResult = resultDialog.open;
  const fromMissionList = missionDialog.open;
  const previousControl = document.activeElement;
  const previousSim = session.sim;
  const previousRun = campaign;
  const previousPractice = practice;
  const previousUpgrade = selectedUpgrade;
  loading = true;
  deploy.disabled = true;
  missionDialog.close();
  if (onlineState) {
    coopDialog.close();
    armoryDialog.close();
  }
  displayMissionAccess();
  byId('menu-error').hidden = true;
  missionError.hidden = true;
  resultLaunchError.hidden = true;
  resultDialog.close();
  game.hidden = false;
  requestMouse();
  const unlocked = Promise.resolve(session.audio.unlock()).catch(() => {});
  const levelMusic = session.audio.setLevel(area);
  try {
    const upgrade = run?.upgrade ?? drill?.upgrade;
    const nextSim = onlineState ?? new Simulation(area, {
      tutorial: area === 'artery' && !session.trainingComplete && !drill && !checkpoint,
      upgrades: upgrade ? [upgrade] : [],
      bossPractice: !!drill?.bossPractice,
      weaponLoadout: { ...session.weaponLoadout, slot: 'primary' },
    });
    if (drill?.endless && !onlineState) applyEndless(nextSim);
    // A co-op room set to Endless arrives with the server's endless state already in the snapshot.
    const endlessRun = !!(drill?.endless || onlineState?.endless);
    loadingScreen.begin(missionName(area), 'Preparing the arena, your loadout and combat effects before insertion.', endlessRun
      ? 'ENDLESS' : 'MISSION ' + String(index + 1).padStart(2, '0') + ' / ' + campaignAreas.length);
    await paintLoading();
    const mission = missionFor(area, { bossPractice: !!drill?.bossPractice, online: Boolean(onlineState),
      weaponLoadout: onlineState ? nextSim.weaponLoadout : session.weaponLoadout });
    session.world = await untilLoaded(() => loader.mission(mission, (value, label) => loadingScreen.progress(value, label)));
    const room = session.audio.setRoom(area, LOW_MEMORY || isTouch || session.world.quality === 'low');
    await loader.firstFrame(nextSim);
    loadingScreen.progress(99, 'Insertion site ready');
    // Give the level's theme a moment to finish decoding; a slow connection falls back
    // to the shared combat cue rather than holding the player on the loading screen.
    await Promise.race([Promise.all([levelMusic, room]), new Promise(resolve => setTimeout(resolve, 4000))]);
    if (onlineState && coopClient.view !== onlineState) {
      // The room ended while its mission was loading.
      await abandonLaunch();
      game.hidden = true;
      menu.hidden = false;
      syncMusic();
      if (!coopDialog.open) handleCoopEnd('The room could not be rejoined. Create or join a new room.');
      return;
    }
    if (!onlineState) nextSim.start(checkpoint);
    session.sim = nextSim;
    session.onlineRun = Boolean(onlineState);
    coopHud.hidden = !session.onlineRun;
    campaign = run;
    practice = drill;
    selectedUpgrade = null;
    menu.hidden = true;
    touchControls.hidden = !isTouch || session.usingGamepad;
    clearControls();
    const equipped = upgrade && FIELD_UPGRADES[upgrade]?.name;
    campaignEquipped.hidden = !equipped;
    setText(campaignEquipped, equipped || '');
    game.dataset.area = session.sim.area;
    canvas.setAttribute('aria-label', 'First-person view of ' + missionName(area));
    canvas.focus({ preventScroll: true });
    lastFrame = 0;
    session.damageTimer = session.killTimer = 0;
    resetHud();
    session.restoredNode = null;
    session.hitTimer = 0;
    session.guardHintUntil = 0;
    session.running = true;
    session.paused = false;
    nextArea = null;
    backdrop.hidden = true;
    profiles.touch();
    achievements.missionStart({
      area, checkpoint: !!checkpoint, upgrade, online: session.onlineRun, bossPractice: !!drill?.bossPractice,
      loadout: session.weaponLoadout,
    });
    session.audio.setActive(true);
    syncMusic();
    const played = session.sim;
    Promise.resolve(unlocked).then(() => {
      if (session.running && !session.paused && session.sim === played && session.sim.clock < 1.25) session.audio.play({ type: 'deploy' });
    }).catch(() => {});
    if (checkpoint) announce(checkpointName(checkpoint).toUpperCase(), 'RESUMED FROM CHECKPOINT', 3.2);
    else if (session.onlineRun && endlessRun) announce('CO-OP ENDLESS · ' + missionName(area).toUpperCase(), 'THE WAVES NEVER STOP · EACH ONE HITS HARDER', 3.2);
    else if (session.onlineRun) announce(missionName(area).toUpperCase(), 'CO-OP MISSION ' + (index + 1) + ' OF ' + campaignAreas.length, 2.7);
    else if (drill?.bossPractice) announce('MEGA VIRUS PRACTICE', 'SHOOT EXPOSED CORES', 1.9);
    else if (drill?.endless) announce('ENDLESS · ' + missionName(area).toUpperCase(), 'THE WAVES NEVER STOP · EACH ONE HITS HARDER', 3.2);
    else if (heart) announce('HEART VALVE', 'FOUR VALVES · SHOOT THE COLONIES WHEN THEY OPEN', 3.4);
    else if (junction) announce('CAPILLARY JUNCTION', 'DEFEND BOTH INLETS', 2.8);
    else if (nextSim.organ) announce(missionName(area).toUpperCase(), ORGAN_MISSIONS[area].hazard.instruction.toUpperCase(), 2.4);
    else if (!session.sim.tutorial) announce('WAVE 01', (session.sim.nodes.length > 2 ? 'DEFEND ALL THREE' : 'DEFEND BOTH') + ' TISSUE NODES', 3.1);
    else clearAnnouncement();
    drawHud();
    await loadingScreen.finish();
    canvas.focus({ preventScroll: true });
    if (run) saveCheckpoint(run);
    cancelAnimationFrame(animation);
    animation = requestAnimationFrame(frame);
    if (session.onlineRun) syncCoopRoom();
  } catch (error) {
    console.error('Could not start Immune Protocol', error);
    await abandonLaunch();
    session.sim = previousSim;
    campaign = previousRun;
    practice = previousPractice;
    selectedUpgrade = previousUpgrade;
    if (fromResult) {
      game.dataset.area = session.sim.area;
      resultLaunchError.textContent = 'Could not start the mission. Try again.';
      resultLaunchError.hidden = false;
      resultDialog.showModal();
      previousControl?.focus();
      return;
    }
    game.hidden = true;
    menu.hidden = false;
    syncMusic();
    if (onlineState) {
      handleCoopEnd('Could not initialize co-op graphics. Enable WebGL 2 and try again.');
      return;
    }
    const message = fromMissionList ? missionError : byId('menu-error');
    // (With a World there is WebGL 2 as well: it was something else.)
    message.textContent = session.world ? 'Could not start the mission. Try again.' : 'Could not initialize 3D graphics. Try a browser with WebGL 2 and hardware acceleration enabled.';
    message.hidden = false;
    if (fromMissionList) missionDialog.showModal();
  } finally {
    loading = false;
    displayMissionAccess();
    if (fromMissionList && missionDialog.open) previousControl?.focus();
  }
}

// Runs name their difficulty on the pause screen and mission report (in co-op, the host's pick).
function difficultyTag() {
  return DIFFICULTIES[session.sim?.difficulty] ? ' · ' + DIFFICULTIES[session.sim.difficulty].name : '';
}

function pause() {
  if (missionOutro && session.running) {
    // Escape during the closing shot goes straight to the report.
    endMissionOutro();
    finish();
    return;
  }
  if (!session.running || session.paused || session.sim.extractionPending) return;
  suspendCombat();
  setText(byId('pause-mission'), missionName(session.sim.area) + difficultyTag());
  setText(byId('pause-wave'), session.sim.endless ? 'Wave ' + session.sim.wave : Math.min(session.sim.wave, session.sim.waves) + ' / ' + session.sim.waves);
  setText(byId('pause-score'), Math.round(session.sim.score).toLocaleString());
  setText(byId('pause-tissue'), Math.round(session.sim.tissue) + '%');
  setText(byId('pause-objective'), practice?.bossPractice
    ? 'Follow the pulse to the core about to open and shoot the exposed tissue.' : session.sim.endless
      ? 'Hold every tissue node for as long as you can. Each wave is bigger, faster and tougher than the last.'
      : missions[session.sim.area].briefing);
  byId('restart-mission').hidden = session.onlineRun;
  const checkpoint = session.onlineRun ? null : waveCheckpoint();
  restartWave.hidden = !checkpoint;
  if (checkpoint) setText(restartWave, 'Restart from ' + checkpointName(checkpoint));
  disarmQuit();
  setText(byId('pause-detail'), session.onlineRun ? 'The online match continues while this menu is open.' : session.usingGamepad
    ? 'Press Menu to resume the mission.' : isTouch
    ? 'Combat and wave timers are on hold.'
    : 'Resume to capture the mouse. If it stays free, drag the view or use the arrow keys to look.');
  pauseDialog.showModal();
}

function suspendCombat() {
  session.paused = true;
  session.haptics.stop();
  cancelAnimationFrame(animation);
  animation = 0;
  clearControls();
  if (session.onlineRun) coopClient.neutralize();
  session.audio.setActive(false);
  syncMusic();
  releaseMouse();
}

function resume() {
  if (!session.running || !session.paused) return;
  pauseDialog.close();
  session.paused = false;
  lastFrame = 0;
  clearControls();
  session.audio.unlock().catch(() => {});
  session.audio.setActive(true);
  syncMusic();
  canvas.focus({ preventScroll: true });
  requestMouse();
  animation = requestAnimationFrame(frame);
}

function offerExtraction() {
  session.haptics.stop();
  clearControls();
  session.audio.setActive(false);
  syncMusic();
  releaseMouse();
  setText(extractionTissue, Math.round(session.sim.tissue) + '%');
  drawNodeBreakdown(extractionNodes, session.sim.nodes);
  setText(extractionSuit, Math.ceil(session.sim.player.health) + '%');
  setText(extractionAmmo, session.sim.player.ammo + ' / ∞');
  setText(extractionBonus, '+' + session.sim.overtimeForecast.bonus.toLocaleString() + ' score');
  extractionDialog.showModal();
  extractNow.focus();
}

function chooseExtraction(choice) {
  if (!session.running || !extractionDialog.open || !session.sim.chooseExtraction(choice)) return;
  extractionDialog.close();
  clearControls();
  if (choice === 'extract') {
    finish();
    return;
  }
  lastFrame = 0;
  session.audio.unlock().catch(() => {});
  session.audio.setActive(true);
  syncMusic();
  requestMouse();
  applyEvents();
  animation = requestAnimationFrame(frame);
}

function mainMenu(keepRoom = false) {
  if (missionOutro) endMissionOutro();
  nextArea = null;
  backdrop.hidden = true;
  session.running = false;
  aiDebug.update(session.sim, performance.now(), false);
  session.paused = false;
  campaign = null;
  practice = null;
  selectedUpgrade = null;
  clearControls();
  session.audio.setActive(false);
  releaseMouse();
  cancelAnimationFrame(animation);
  coopDialog.close();
  settingsDialog.close();
  armoryDialog.close();
  missionDialog.close();
  pauseDialog.close();
  extractionDialog.close();
  resultDialog.close();
  if (!keepRoom && (coopClient?.session || session.onlineRun)) clearCoopRoom(true);
  session.onlineRun = false;
  coopHud.hidden = true;
  game.hidden = true;
  menu.hidden = false;
  syncMusic();
  displayBest();
  displayMissionAccess();
  planAhead();
  (campaignCheckpoint ? resumeCampaignButton : deploy).focus();
}

// One deployment briefing serves Free Mode and the campaign. On the campaign route the
// secured missions and the next one show their status, and only the next one deploys.
let deployment = { mode: 'free', run: null };
let upgradeCards = null;

function campaignArea() {
  return deployment.run ? campaignAreas[deployment.run.results.length] : null;
}

// The furthest campaign mission the player may start: the next one in this run, or any mission
// reached before.
function campaignReach() {
  return Math.min(campaignAreas.length - 1, Math.max(deployment.run?.results.length ?? 0, unlockedMission));
}

// The run to launch a chosen campaign mission with. Replaying an earlier mission keeps the results
// before it (later ones are replaced as you play on); jumping ahead to a mission reached in an
// earlier campaign records the skipped missions with no score.
function campaignRunFor(area, run) {
  const index = campaignAreas.indexOf(area);
  const results = run.results.slice(0, index);
  for (let i = results.length; i < index; i++) {
    const nodes = TISSUE_NODES[campaignAreas[i]] ?? [];
    results.push({ area: campaignAreas[i], tissue: 0, score: 0, kills: 0, skipped: true,
      nodes: (nodes.length >= 2 ? nodes : [{ name: 'Node' }, { name: 'Node' }]).map(({ name }) => ({ name, health: 0 })) });
  }
  return { ...run, results };
}

function endlessRecords() {
  return parseEndlessRecords(readSetting(ENDLESS_RECORDS_KEY));
}

function endlessBest(area) {
  const record = endlessRecords()[area];
  return record ? 'Best: wave ' + record.waves : '';
}

// The best grades at the chosen difficulty, on the list of missions and in the briefing of the one picked.
const bestGrades = () => parseGrades(readSetting(gradesKey), campaignAreas);
function drawGrades() {
  const grades = deployment.mode === 'endless' ? {} : bestGrades();
  for (const entry of missionEntries) entry.button.dataset.grade = entry.bossPractice ? '' : grades[entry.area]?.[currentDifficulty()]?.letter ?? '';
}
function drawBriefingIntel(entry) {
  const endlessMode = deployment.mode === 'endless';
  drawIntel(byId('deploy-intel'), byId('deploy-threats'), entry.area, entry.bossPractice,
    endlessMode ? { endless: true, record: endlessRecords()[entry.area] } : undefined, bestGrades()[entry.area]?.[currentDifficulty()]);
}
addEventListener('immune-protocol:difficulty', () => {
  if (!missionDialog.open) return;
  drawGrades();
  drawBriefingIntel(selectedPracticeMission);
});

function openDeployment(mode, run = null) {
  deployment = { mode, run };
  missionDialog.dataset.mode = mode;
  missionError.hidden = true;
  const next = run?.results.length ?? 0;
  const endlessMode = mode === 'endless';
  setText(byId('deploy-mode'), mode === 'campaign'
    ? 'Campaign · Mission ' + (next + 1) + ' of ' + campaignAreas.length : endlessMode ? 'Endless' : 'Free Mode');
  setText(byId('mission-intro'), endlessMode
    ? 'Hold one arena for as long as you can. Every wave is bigger, faster and tougher, and the boss returns every ' + ENDLESS_RULES.bossEvery + ' waves.'
    : mode === 'free' ? 'Replay any mission to raise its grade. Your campaign save stays as it is.'
    : next ? 'Your checkpoint is saved. Continue, or pick any mission you have reached to replay it.'
      : unlockedMission ? 'Begin from the bloodstream, or pick any mission you have reached. Skipped missions score nothing.'
        : 'Ten missions from the bloodstream to the brain. Review the briefing and your kit, then begin.');
  setText(byId('deploy-go-label'), mode !== 'campaign' ? 'Deploy' : next ? 'Continue campaign' : 'Begin campaign');
  // The canvas gallery skips hidden elements, so Endless hides the Mega Virus drill outright.
  megaVirusDeploy.closest('.boss-practice')?.toggleAttribute('hidden', endlessMode);
  practiceLoadout.value = mode === 'campaign' ? run.upgrade ?? 'standard' : savedPracticeLoadout();
  updatePracticeLoadout();
  for (const entry of missionEntries) {
    const index = campaignAreas.indexOf(entry.area);
    const reach = mode === 'campaign' ? Math.max(next, unlockedMission) : 0;
    const status = endlessMode ? (entry.bossPractice ? '' : endlessBest(entry.area))
      : mode !== 'campaign' || entry.bossPractice ? ''
        : index < next ? 'Secured' : index === next ? 'Next' : index <= reach ? 'Reached' : 'Locked';
    entry.button.dataset.status = endlessMode ? (status ? 'reached' : '') : status.toLowerCase();
    setText(entry.status, status);
    // Endless runs only in arenas with plain wave rosters, so the others leave the gallery.
    entry.button.closest('li')?.toggleAttribute('hidden', endlessMode && !isEndlessArea(entry.area));
  }
  drawGrades();
  drawLoadout(byId('deploy-loadout'), session.weaponLoadout);
  displayMissionAccess();
  missionDialog.showModal();
  selectPracticeMission(mode === 'campaign'
    ? missionEntries.find(entry => !entry.bossPractice && entry.area === campaignArea())
    : selectedPracticeMission.button.disabled ? missionEntries.find(entry => !entry.button.disabled) ?? missionEntries[0] : selectedPracticeMission);
}

function openFreeMode() {
  openDeployment('free');
}

function selectPracticeMission(entry) {
  if (entry.button.disabled) return;
  selectedPracticeMission = entry;
  // The mission picked before may have been one this mode does not offer.
  practiceDeploy.disabled = entry.button.disabled;
  for (const choice of missionEntries) {
    choice.button.tabIndex = choice === entry ? 0 : -1;
    choice.button.setAttribute('aria-checked', String(choice === entry));
  }
  const endlessMode = deployment.mode === 'endless';
  const record = endlessMode ? endlessRecords()[entry.area] : null;
  const { name, briefing } = entry.bossPractice
    ? { name: 'Mega Virus Practice', briefing: 'Start at Wave 3. Shoot the cores as the membranes open.' }
    : endlessMode ? { name: missions[entry.area].name, briefing: 'Waves never stop. Each one sends ' + Math.round(ENDLESS_RULES.growth * 100) +
      '% more pathogens, faster and tougher, and the boss returns every ' + ENDLESS_RULES.bossEvery + ' waves. The run ends when a node or your suit fails.' }
      : missions[entry.area];
  setText(missionPreviewTitle, name);
  setText(missionPreviewDetail, briefing);
  const art = entry.button.querySelector('img');
  if (art?.src) byId('deploy-hero-art').src = art.src;
  setText(byId('deploy-hero-kicker'), entry.bossPractice ? 'Boss practice · Neural Cortex'
    : endlessMode ? 'Endless · ' + (record ? 'Best wave ' + record.waves : 'No runs yet')
      : 'Mission ' + String(campaignAreas.indexOf(entry.area) + 1).padStart(2, '0') + ' of ' + campaignAreas.length);
  drawBriefingIntel(entry);
  practiceDeploy.setAttribute('aria-label', 'Deploy to ' + name);
  missionError.hidden = true;
  entry.button.focus();
  planAhead(missionFor(entry.area, { bossPractice: entry.bossPractice }));
}

function returnFromResult() {
  const mode = practice?.endless ? 'endless' : practice ? 'free' : null;
  mainMenu();
  if (mode) {
    (mode === 'endless' ? endlessOpen : missionSelect).focus();
    openDeployment(mode);
  }
}

async function startCampaign() {
  await playCampaignBriefing();
  openDeployment('campaign', { results: [], upgrade: null });
}

function missionResult() {
  const nodes = session.sim.nodes.map(({ name, health }) => ({ name, health }));
  return { area: session.sim.area, tissue: session.sim.tissue, nodes, score: session.sim.score, kills: session.sim.kills, grade: missionReport.grade?.letter };
}

function continueMission() {
  if (session.onlineRun) {
    readyAtCoopCheckpoint();
    return;
  }
  if (!campaign || !resultDialog.open || session.sim.phase !== 'won') return;
  const area = nextMission(session.sim.area);
  if (!area) return;
  launch(area, campaignCheckpoint);
}

function readyAtCoopCheckpoint() {
  if (resultDialog.open && coopClient.room?.phase === 'finished' && coopClient.localPlayer) {
    coopClient.setReady(!coopClient.localPlayer.ready, session.weaponLoadout);
  }
}

function syncCoopCheckpoint() {
  const room = coopClient.room;
  const next = room?.nextArea;
  const waiting = !coopClient.connected || room?.reconnectDeadline;
  const resume = session.sim.phase === 'won' ? null : waveCheckpoint();
  const action = next ? 'Ready for ' + missionName(next) : session.sim.phase === 'won' ? 'Play campaign again'
    : resume ? 'Retry from ' + checkpointName(resume) : 'Retry mission';
  const label = waiting ? 'Waiting for reconnection' : coopClient.localPlayer?.ready ? 'Ready · Cancel' : action;
  continueButton.disabled = replay.disabled = Boolean(waiting || room?.phase !== 'finished');
  setText(next ? continueLabel : replayLabel, label);
  setText(byId('coop-checkpoint-status'), (room?.players.filter(player => player.ready && player.connected).length ?? 0) + ' of ' + (room?.players.length ?? COOP_MIN_PLAYERS) + ' ready');
}

function updateUpgradeChoice() {
  for (const button of upgradeButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.upgrade === selectedUpgrade));
  }
  setText(upgradeNote, FIELD_UPGRADES[selectedUpgrade].name + ' selected for ' + missionName(nextMission(session.sim.area)) + '.');
  saveCheckpoint({ results: [...campaign.results, missionResult()], upgrade: selectedUpgrade });
}

function drawCampaignReport(results) {
  const rows = results.map(result => {
    const row = document.createElement('div');
    const title = document.createElement('dt');
    const tissue = document.createElement('dd');
    title.textContent = missionName(result.area);
    // Missions played before there were grades have none.
    tissue.textContent = (result.grade ? result.grade + ' · ' : '') + Math.round(result.tissue) + '%';
    const breakdown = document.createElement('small');
    breakdown.className = 'campaign-node-detail';
    breakdown.textContent = result.nodes.map(node => translate(node.name) + ' ' + Math.ceil(node.health) + '%').join(' · ');
    title.append(breakdown);
    row.append(title, tissue);
    return row;
  });
  campaignTissueList.replaceChildren(...rows);
  const total = results.reduce((sum, result) => sum + result.tissue, 0);
  setText(campaignAverage, Math.round(total / results.length) + '%');
}

function drawNodeBreakdown(container, nodes) {
  container.replaceChildren(...nodes.map(node => {
    const row = document.createElement('div');
    const label = document.createElement('dt');
    const value = document.createElement('dd');
    label.textContent = node.name;
    value.textContent = Math.ceil(node.health) + '%';
    row.append(label, value);
    return row;
  }));
  container.hidden = false;
}

// A lost mission does not cut straight to the report. The camera pulls out of the suit to what
// failed: the tissue node bursting apart, or the suit itself falling. It holds there, circling
// the scene for a few seconds, and then the report opens. Fire or Escape skips ahead.
function startMissionOutro(now) {
  const sim = session.sim;
  const index = sim.failedNode ? sim.nodes.findIndex(node => node.id === sim.failedNode.id) : -1;
  session.world.startOutro(index >= 0 ? { kind: 'node', index } : { kind: 'suit' }, sim);
  missionOutro = { start: now, until: now + OUTRO_SECONDS * 1000 * (session.reduceMotion ? .6 : 1) };
  clearAbilityHints();
  clearControls();
  game.classList.add('outro');
  session.haptics.event({ type: 'lost' });
}

function playOutro(now, dt) {
  if (!session.paused) {
    if (session.onlineRun) session.sim = coopClient.frame(dt, OUTRO_INPUT, now) ?? session.sim;
    session.world.render(session.sim, dt, OUTRO_INPUT, session.reduceMotion);
    for (const cue of session.world.takeCues()) session.audio.play(cue);
    const skip = now - missionOutro.start > 1200 && (controls.fireTap || controls.leftButton || !!controls.xboxState?.fire);
    controls.fireTap = false;
    if (now >= missionOutro.until || skip) {
      endMissionOutro();
      finish();
      return;
    }
  }
  animation = requestAnimationFrame(frame);
}

function endMissionOutro() {
  missionOutro = null;
  session.world.endOutro();
  game.classList.remove('outro');
}

// The arena shows through the mission report. It is kept there as a picture, because the renderer
// goes on to the next mission behind it.
const backdrop = document.createElement('canvas');
backdrop.id = 'world-still';
backdrop.hidden = true;
backdrop.setAttribute('aria-hidden', 'true');
canvas.after(backdrop);
function keepBackdrop() {
  if (LOW_MEMORY || !session.running || !session.world) return;
  try {
    session.world.drawFrame(session.reduceMotion);
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    backdrop.getContext('2d').drawImage(canvas, 0, 0);
    backdrop.hidden = false;
  } catch (error) {
    console.warn('Could not keep the arena behind the report', error);
  }
}

// The best grade in an arena stays on record, for each difficulty. A squad's grade is not one suit's.
function keepGrade(grade) {
  const { area, difficulty } = session.sim, { letter, points } = grade;
  const { grades, best, previous } = recordGrade(bestGrades(), { area, difficulty, letter, points });
  if (best) writeSetting(gradesKey, JSON.stringify(grades));
  if (previous) grade.note = best ? 'New best' : 'Best grade ' + previous.letter;
}

function finish() {
  if (missionOutro) endMissionOutro();
  keepBackdrop();
  session.running = false;
  session.haptics.stop();
  clearAbilityHints();
  aiDebug.update(session.sim, performance.now(), false);
  extractionDialog.close();
  clearControls();
  releaseMouse();
  session.audio.setActive(false);
  syncMusic();
  keepForOffline().catch(() => {});
  const won = session.sim.phase === 'won';
  const junction = session.sim.area === 'junction';
  const heart = session.sim.area === 'heart';
  const bossPractice = !!practice?.bossPractice;
  // An endless run only ends in a loss; it is scored by the waves it cleared. Records are solo runs.
  let endless = null;
  if (session.sim.endless && session.onlineRun) endless = { waves: endlessWavesCleared(session.sim) };
  else if (session.sim.endless) {
    const waves = endlessWavesCleared(session.sim);
    endless = { waves, ...recordEndlessRun(endlessRecords(), {
      area: session.sim.area, waves, score: session.sim.score, difficulty: session.sim.difficulty,
    }) };
    if (endless.best) writeSetting(ENDLESS_RECORDS_KEY, JSON.stringify(endless.records));
  }
  // A lost mission offers to resume at its checkpoint (in co-op the squad's ready-up does that).
  const resume = won ? null : waveCheckpoint();
  const next = won ? (session.onlineRun ? coopClient.room?.nextArea : campaign ? nextMission(session.sim.area) : null) : null;
  const reward = Boolean(campaign && next);
  // The next mission is made ready while its report is read; a lost one is ready as it is.
  nextArea = next ?? session.sim.area;
  if (next) {
    planAhead(missionFor(next, { online: session.onlineRun }), 0);
    if (!LOW_MEMORY) session.audio.setLevel(next);
  }
  const complete = Boolean((campaign || session.onlineRun) && won && !next);
  missionReport.grade = won && !bossPractice ? gradeReport(session.sim, session.onlineRun) : null;
  missionReport.downfall = won ? null : downfallReport(session.sim);
  if (missionReport.grade && !session.onlineRun) keepGrade(missionReport.grade);
  if (campaign && next && campaignAreas.indexOf(next) > unlockedMission) {
    unlockedMission = campaignAreas.indexOf(next);
    writeSetting(unlockedKey, next);
  }
  if (reward) selectedUpgrade = campaign.upgrade ?? 'fast-sealer';
  if (complete && campaign) saveCheckpoint(null);
  displayMissionAccess();
  session.audio.play({ type: won ? 'won' : 'lost' });
  session.haptics.event({ type: won ? 'won' : 'lost' });
  previewRumble();
  const self = session.onlineRun ? session.sim.players?.find(player => player.id === session.sim.player?.id) ?? session.sim.player : session.sim.player;
  achievements.missionEnd({
    won, area: session.sim.area, difficulty: session.sim.difficulty,
    score: session.onlineRun ? self?.score ?? 0 : session.sim.score, nodes: session.sim.nodes ?? [], health: self?.health,
    online: session.onlineRun, campaignComplete: complete, overtimeBonus: session.sim.overtimeBonus ?? 0, bossPractice,
  });
  refreshAchievementMenu();
  if (campaign && session.sim.score > bestScore) {
    bestScore = session.sim.score;
    writeSetting(bestKey, bestScore);
  }
  resultTitle.textContent = endless ? 'Endless run over' : complete ? 'Campaign complete' : won && bossPractice ? 'Mega Virus defeated'
    : won ? (heart ? 'Valves stabilized' : junction ? 'Junction secured' : session.sim.organMission ? missionName(session.sim.area) + ' secured' : 'Artery secured') : 'Mission failed';
  resultKicker.lastChild.textContent = (session.onlineRun ? ' CO-OP REPORT' : endless ? ' ENDLESS REPORT' : practice ? ' FREE MODE REPORT' : ' MISSION REPORT') +
    difficultyTag().toUpperCase();
  setText(returnMenu, session.onlineRun ? 'Leave room' : endless ? 'Endless' : practice ? 'Free Mode' : 'Main menu');
  let detail;
  const count = session.sim.nodes.length, allNodes = count > 3 ? 'All four valves' : count > 2 ? 'All three tissue nodes' : 'Both tissue nodes';
  if (complete) detail = 'The Mega Virus is down. The infection is contained across all ' + campaignAreas.length + ' missions.';
  else if (won) {
    if (session.sim.overtimeBonus > 0) detail = 'Overtime cleared. +' + session.sim.overtimeBonus.toLocaleString() + ' score.';
    else if (session.sim.airway?.state === 'secured') detail = 'Both bronchi stayed open through a full breath.';
    else if (session.sim.gastric?.stage === 'drained') detail = 'The basin is drained and the lower passage is clear.';
    else if (session.sim.boss) detail = 'The Mega Virus is down and both tissue nodes survived.';
    else detail = next ? '' : allNodes + ' survived.';
    if (next) detail = [detail, missionName(next) + ' is open for deployment.'].filter(Boolean).join(' ');
  }
  // What it was lost to stands above this, by name.
  else if (missionReport.downfall) detail = '';
  else if (session.sim.overtime) {
    const cause = session.sim.failedNode ? session.sim.failedNode.name + ' failed.' : 'Your suit failed.';
    detail = cause + (resume ? '' : ' Redeploy to retry Capillary Junction from Wave 1.');
  }
  else detail = session.sim.failedNode ? session.sim.failedNode.name + ' tissue failed under pathogen attack.'
    : session.onlineRun ? 'Every suit went down under pathogen attack.' : 'Your suit failed under pathogen attack.';
  if (resume) detail += ' Your progress is saved at the start of ' + checkpointName(resume) + '.';
  if (endless) {
    // Whole sentences per count, so each language can translate them.
    const arena = missionName(session.sim.area);
    detail += endless.waves === 1 ? ' You cleared 1 wave in ' + arena + '.' : ' You cleared ' + endless.waves + ' waves in ' + arena + '.';
    if (endless.best && endless.previous) detail += ' New best, up from ' + endless.previous.waves + '.';
    else if (endless.best) detail += ' New best for this arena.';
    else if (endless.previous) detail += endless.previous.waves === 1 ? ' Your best is 1 wave.' : ' Your best is ' + endless.previous.waves + ' waves.';
  }
  byId('result-detail').textContent = detail.trim();
  const result = missionResult();
  const results = complete ? (session.onlineRun ? coopClient.room.results : [...campaign.results, result]) : [result];
  byId('result-score').textContent = Math.round(results.reduce((sum, result) => sum + result.score, 0)).toLocaleString();
  byId('result-kills').textContent = results.reduce((sum, result) => sum + result.kills, 0).toLocaleString();
  byId('result-tissue').textContent = Math.round(result.tissue) + '%';
  resultTissueStat.hidden = complete;
  if (complete) resultNodes.hidden = true;
  else drawNodeBreakdown(resultNodes, result.nodes);
  continueButton.hidden = !next;
  if (next) setText(continueLabel, 'Enter ' + missionName(next));
  campaignReward.hidden = !reward;
  campaignReport.hidden = !complete;
  if (reward) {
    setText(campaignProgress, 'Mission ' + (campaignAreas.indexOf(session.sim.area) + 1) + ' of ' + campaignAreas.length);
    updateUpgradeChoice();
  }
  if (complete) drawCampaignReport(results);
  // A co-op campaign in progress keeps every won mission on the server, including this one.
  drawPlayerScores(session.onlineRun ? (won ? coopClient.room?.results ?? [] : []) : results, complete);
  setText(replayLabel, complete ? 'Restart campaign' : resume ? 'Retry from ' + checkpointName(resume) : bossPractice ? 'Practice again' : endless ? 'Run it again' : campaign ? 'Retry mission' : 'Redeploy');
  restartFromStart.hidden = !resume || session.onlineRun;
  replay.hidden = reward || Boolean(session.onlineRun && next);
  continueButton.disabled = replay.disabled = false;
  byId('coop-checkpoint-status').hidden = !session.onlineRun;
  if (session.onlineRun) syncCoopCheckpoint();
  replay.classList.toggle('primary', !next);
  replay.classList.toggle('outline', !!next);
  const showReport = () => {
    resultDialog.showModal();
    resultDialog.scrollTop = 0;
    resultTitle.focus({ preventScroll: true });
  };
  // Saving the President earns the ending cinematic and the credits before the final report.
  if (complete) playCampaignEnding().then(showReport);
  else showReport();
}

// One frame of play. A failure in any part of it is reported once and the loop carries on, so a
// single bad frame can never freeze the game.
let frameFailed = false;
function frame(now) {
  try {
    playFrame(now);
  } catch (error) {
    if (!frameFailed) console.error('A frame of play failed; continuing', error);
    frameFailed = true;
    if (session.running && !animation) animation = requestAnimationFrame(frame);
  }
}

function playFrame(now) {
  animation = 0;
  if (!session.running) return;
  // Frame-rate limit: skip display refreshes until the next frame is due (1 ms of slack absorbs
  // refresh jitter so a 60 FPS cap on a 60 Hz display never drops to 30).
  const limit = Number(session.options['frame-limit']);
  if (!limiter.due(now, limit, lastFrame)) {
    animation = requestAnimationFrame(frame);
    return;
  }
  countFrame(now);
  perf.begin(now);
  const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 0;
  lastFrame = now;
  // Input still reads at real speed when time is slowed, so aiming never feels sluggish.
  const simDt = dt * (session.onlineRun ? 1 : timeWarp.scale(now));
  if (missionOutro) {
    playOutro(now, dt);
    return;
  }
  if (!session.paused) {
    const controller = controls.xboxState;
    input.moveX = clamp(Number(isDown(keys, 'right')) - Number(isDown(keys, 'left')) + touch.x + (controller?.moveX ?? 0), -1, 1);
    input.moveZ = clamp(Number(isDown(keys, 'forward')) - Number(isDown(keys, 'back')) + touch.z + (controller?.moveZ ?? 0), -1, 1);
    input.lookX += (Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'))) * dt * 825;
    input.lookY += (Number(keys.has('ArrowDown')) - Number(keys.has('ArrowUp'))) * dt * 650;
    // The controller's look is kept apart until the end so it gets its own aim speed and assist.
    let padX = 0, padY = 0;
    if (controller) {
      const speed = session.sensitivity * session.options['controller-sensitivity'];
      // Turn boost: after a moment at full sideways tilt the turn speeds up, for quick about-faces.
      turnHeld = Math.abs(controller.lookX) > .9 && !controller.aim ? turnHeld + dt : 0;
      const boost = session.options['turn-boost'] ? 1 + .85 * clamp((turnHeld - .15) / .35, 0, 1) : 1;
      padX = controller.lookX * dt * 1150 * speed * boost;
      padY = controller.lookY * dt * 920 * speed * session.options['controller-vertical'];
    } else turnHeld = 0;
    input.fire = controls.fireTap || controls.leftButton || touch.fire || isDown(keys, 'fire') || !!controller?.fire;
    input.jump = controls.jumpTap;
    input.crouch = controls.crouchTap;
    input.dash = controls.dashTap;
    input.melee = controls.meleeTap;
    input.grenade = controls.grenadeTap;
    input.stun = controls.stunTap;
    input.ping = controls.pingTap;
    input.reload = controls.reloadTap || isDown(keys, 'reload') || touch.reload;
    input.repair = isDown(keys, 'repair') || touch.repair || !!controller?.repair;
    input.deploy = controls.deployTap;
    input.carry = !!(controls.keyCarry || controls.padCarry || touch.carry) && !!session.sim.turret;
    input.swap = controls.swapTap;
    input.sprint = isDown(keys, 'sprint') || !!controller?.sprint;
    const aimHeld = controls.rightButton || !!controller?.aim;
    if (session.options['aim-mode'] === 'toggle') {
      if (aimHeld && !aimWasHeld) aimLatched = !aimLatched;
      input.aim = aimLatched;
    } else input.aim = aimHeld;
    aimWasHeld = aimHeld;
    // Touch look joins the controller's for aim assist; it follows the mouse's aim speed.
    padX += controls.touchLook.lookX * (input.aim ? session.options['aim-sensitivity'] : 1);
    padY += controls.touchLook.lookY * (input.aim ? session.options['aim-sensitivity'] : 1);
    controls.touchLook.lookX = controls.touchLook.lookY = 0;
    if (input.aim) {
      input.lookX *= session.options['aim-sensitivity'];
      input.lookY *= session.options['aim-sensitivity'];
      padX *= controller ? session.options['controller-ads-sensitivity'] : 1;
      padY *= controller ? session.options['controller-ads-sensitivity'] : 1;
    }
    if (session.options['invert-y']) {
      input.lookY = -input.lookY;
      padY = -padY;
    }
    const aimPressed = input.aim && !assistWasAiming;
    assistWasAiming = input.aim;
    // Mouse aim (pointer lock) gets no help, even on a touch-screen laptop.
    if ((controller || (isTouch && !controls.locked)) && dt > 0) {
      const sim = session.sim;
      const assisted = aimAssist.apply({
        mode: session.options['aim-assist'], player: sim.player,
        enemies: sim.tutorial === 'observe' || sim.player?.downed ? [] : sim.enemies,
        lookX: padX, lookY: padY, aiming: input.aim, aimPressed, dt,
        moving: Math.hypot(input.moveX, input.moveZ) > 0,
        turn: TURN_SENSITIVITY * (input.aim ? sim.weapon?.aimSensitivity ?? 1 : 1),
        canSee: sightCheck(sim),
      });
      padX = assisted.lookX;
      padY = assisted.lookY;
    } else aimAssist.reset();
    input.lookX += padX;
    input.lookY += padY;
    session.hitTimer = Math.max(0, session.hitTimer - dt);
    session.shieldedTimer = Math.max(0, session.shieldedTimer - dt);
    session.killTimer = Math.max(0, session.killTimer - dt);
    fadeRun(hudFeed.run, dt);
    session.damageTimer = Math.max(0, session.damageTimer - dt);
    if (session.announcementTimer > 0) {
      session.announcementTimer -= dt;
      if (session.announcementTimer <= 0) nextAnnouncement();
    }
    if (dt > 0) {
      const phase = session.sim.phase;
      const tutorial = session.sim.tutorial;
      const colonyDefeated = session.sim.valve?.colonyDefeated;
      const enemiesActive = session.sim.enemies.length > 0;
      presses.apply(input, { jump: controls.jumpTap, dash: controls.dashTap, melee: controls.meleeTap, grenade: controls.grenadeTap, stun: controls.stunTap,
        fire: controls.fireTap, reload: controls.reloadTap || touch.reload, swap: controls.swapTap }, session.sim, dt,
      { online: session.onlineRun ? coopClient.timing : null, cards: !junctionSupply.hidden });
      if (session.onlineRun) session.sim = coopClient.frame(dt, input, now) ?? session.sim;
      else session.sim.step(simDt, input);
      presses.answered(session.sim, session.onlineRun);
      if (!session.onlineRun) {
        const last = lastKill(session.sim.events, session.sim), final = !!last && session.sim.wave >= session.sim.waves;
        if (!session.reduceMotion) timeWarp.note(session.sim.events, last, now, final);
        // The music steps back for the kill that ends a wave, slowed or not.
        if (last) session.audio.play({ type: 'lastKill', final });
      }
      if (!session.onlineRun && !megaVirusReached && session.sim.boss && !practice?.bossPractice) {
        megaVirusReached = true;
        writeSetting(megaVirusKey, 'true');
      }
      if (session.sim.phase !== phase || session.sim.tutorial !== tutorial || session.sim.valve?.colonyDefeated !== colonyDefeated ||
        (session.sim.gastric && session.sim.phase === 'intermission' && (session.sim.enemies.length > 0) !== enemiesActive)) syncMusic();
      applyEvents();
      // Downed in co-op: watch a teammate who is still up; fire or swap moves to the next one.
      session.world.spectate = session.onlineRun ? spectateTarget(session.sim, session.world.spectate, controls.fireTap || controls.swapTap) : null;
      updateAbilityHints(simDt);
      const suit = session.sim.player;
      const vitals = {
        health: suit.health, maxHealth: suit.maxHealth ?? 100, aiming: input.aim,
        alive: suit.health > 0 && session.sim.phase !== 'won' && session.sim.phase !== 'lost',
      };
      session.haptics.update(now, vitals);
      session.audio.vitals(vitals);
      controls.fireTap = false;
      controls.reloadTap = false;
      controls.deployTap = false;
      controls.swapTap = false;
      controls.jumpTap = controls.dashTap = controls.meleeTap = controls.grenadeTap = controls.stunTap = controls.crouchTap = controls.pingTap = false;
      touch.reload = false;
    }
    perf.beforeRender(session.world);
    const aiming = session.world.render(session.sim, simDt, input, session.reduceMotion);
    perf.afterRender(session.world);
    for (const cue of session.world.takeCues()) session.audio.play(cue);
    aiDebug.update(session.sim, now, session.running);
    input.lookX = 0;
    input.lookY = 0;
    drawHud();
    drawMarkers();
    drawBranches();
    drawCombatFeedback(aiming);
    perf.beforeUi();
    gameUi.presentCombat(now);
    perf.end(now);
    if (session.sim.extractionPending) {
      offerExtraction();
      return;
    }
    if (session.sim.phase === 'lost') {
      startMissionOutro(now);
      animation = requestAnimationFrame(frame);
      return;
    }
    if (session.sim.phase === 'won') {
      finish();
      return;
    }
  }
  animation = requestAnimationFrame(frame);
}

const diseaseGuide = createDiseaseGuide(byId('guide-dialog'), { missionName, onStudy: type => achievements.studyPathogen(type) });
byId('guide').addEventListener('click', () => diseaseGuide.open());

byId('manual').addEventListener('click', () => {
  const active = byId(session.usingGamepad ? 'controller-manual' : isTouch ? 'touch-manual' : 'keyboard-manual');
  for (const id of ['controller-manual', 'touch-manual', 'keyboard-manual']) {
    byId(id).open = byId(id) === active;
  }
  byId('manual-controls-title').after(active);
  manual.showModal();
  manual.scrollTop = 0;
  byId('manual-title').focus({ preventScroll: true });
});
for (const button of supplyButtons) {
  button.addEventListener('click', () => {
    if (!session.running || session.paused || session.sim.extractionPending || !selectJunctionSupply(button.dataset.junctionSupply)) return;
    drawJunctionStatus();
    drawTurretHud();
  });
}

function selectJunctionSupply(choice) {
  // The same three buttons, keys and D-pad directions choose a boost while there are any on offer.
  const { sim } = session, boost = sim.boostOffer?.[supplyButtons.findIndex(button => button.dataset.junctionSupply === choice)];
  if (sim.boostOffer) return !!boost && (session.onlineRun ? coopClient.send({ type: 'boost', id: boost }) : sim.takeBoost(boost));
  return session.onlineRun ? coopClient.send({ type: 'supply', choice }) : session.sim.selectJunctionSupply(choice);
}
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => byId(button.dataset.close).close()));
document.querySelectorAll('[data-settings]').forEach(button => button.addEventListener('click', () => {
  if (!settingsDialog.open) settingsDialog.showModal();
}));
byId('settings-close').addEventListener('click', () => settingsDialog.close());
sensitivityControl.addEventListener('input', () => {
  session.sensitivity = clamp(sensitivityControl.valueAsNumber, 0.5, 2.5);
  sensitivityValue.value = session.sensitivity.toFixed(2) + '×';
  writeSetting(sensitivityKey, session.sensitivity);
});
function syncMix() {
  setText(byId('music-volume-value'), Math.round(musicVolume * 100) + '%');
  setText(byId('effects-volume-value'), Math.round(effectsVolume * 100) + '%');
  session.audio.setMix(musicVolume, effectsVolume);
}
for (const [id, key] of [['music-volume', musicVolumeKey], ['effects-volume', effectsVolumeKey]]) {
  const control = byId(id);
  control.value = id === 'music-volume' ? musicVolume : effectsVolume;
  control.addEventListener('input', () => {
    const value = clamp(control.valueAsNumber, 0, 1);
    if (id === 'music-volume') musicVolume = value;
    else effectsVolume = value;
    writeSetting(key, value);
    syncMix();
  });
}
syncMix();
qualityControl.addEventListener('change', () => {
  graphicsQuality = qualityControl.value;
  writeSetting(qualityKey, graphicsQuality);
  redraw();
});
menu.addEventListener('click', () => {
  if (!loading) session.audio.unlock().catch(() => {});
}, { once: true });
document.querySelectorAll('[data-mute]').forEach(button => button.addEventListener('click', () => {
  setMuted(!session.muted);
  if (!session.muted) session.audio.unlock().catch(() => {});
}));
deploy.addEventListener('click', startCampaign);
byId('credits').addEventListener('click', () => { if (!session.running && !briefingPlaying()) playCredits(); });
coopOpen.addEventListener('click', openCoop);
byId('coop-create').addEventListener('click', () => enterCoop('create'));
byId('coop-join').addEventListener('submit', event => {
  event.preventDefault();
  const code = roomCode(coopCode.value);
  if (!code) {
    setCoopStatus('Enter the eight-character room code from your invite.');
    coopCode.focus();
    return;
  }
  enterCoop('join', code);
});
byId('coop-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(coopLink.value);
    setCoopStatus('Invite link copied.');
  } catch {
    coopLink.focus();
    coopLink.select();
    setCoopStatus('Copy the selected invite link and send it to your friend.');
  }
});
byId('coop-customize').addEventListener('click', () => openArmory());
coopReady.addEventListener('click', () => {
  if (!coopClient?.localPlayer) return;
  session.audio.unlock().catch(() => {});
  coopClient.setReady(!coopClient.localPlayer.ready, session.weaponLoadout);
});
byId('coop-leave').addEventListener('click', () => {
  clearCoopRoom(true);
  setCoopStatus('You left the room.');
  coopName.focus();
});
function closeCoop() {
  clearCoopRoom(true);
  coopDialog.close();
}
byId('coop-close').addEventListener('click', closeCoop);
coopDialog.addEventListener('cancel', event => {
  event.preventDefault();
  closeCoop();
});
newCampaignButton.addEventListener('click', () => {
  if (!campaignCheckpoint) return;
  const area = campaignAreas[campaignCheckpoint.results.length];
  setText(newCampaignDetail, 'Starting over replaces your saved checkpoint at ' + missionName(area) + '.');
  newCampaignDialog.showModal();
});
byId('confirm-new-campaign').addEventListener('click', () => {
  newCampaignDialog.close();
  startCampaign();
});
resumeCampaignButton.addEventListener('click', () => {
  if (campaignCheckpoint) openDeployment('campaign', campaignCheckpoint);
});
missionSelect.addEventListener('click', openFreeMode);
endlessOpen.addEventListener('click', () => openDeployment('endless'));
practiceLoadout.addEventListener('change', () => {
  if (deployment.mode === 'free' || deployment.mode === 'endless') writeSetting(practiceLoadoutKey, practiceLoadout.value);
  updatePracticeLoadout();
});
byId('deploy-armory').addEventListener('click', () => openArmory());
armoryDialog.addEventListener('close', () => {
  drawLoadout(byId('deploy-loadout'), session.weaponLoadout);
  drawOperator();
});
missionDialog.addEventListener('close', drawOperator);
for (const entry of missionEntries) {
  entry.button.addEventListener('click', () => selectPracticeMission(entry));
}
missionGallery.addEventListener('keydown', event => {
  const available = missionEntries.filter(({ button }) => !button.disabled);
  const current = available.indexOf(selectedPracticeMission);
  if (current < 0) return;
  const count = available.length;
  const columns = getComputedStyle(missionList).gridTemplateColumns.split(' ').length;
  const bossAvailable = available[count - 1].bossPractice;
  const destinations = {
    ArrowLeft: (current + count - 1) % count,
    ArrowRight: (current + 1) % count,
    ArrowUp: current >= columns ? current - columns : current,
    ArrowDown: current + columns < count ? current + columns : bossAvailable ? count - 1 : current,
    Home: 0,
    End: count - 1,
  };
  if (!Object.hasOwn(destinations, event.key)) return;
  event.preventDefault();
  selectPracticeMission(available[destinations[event.key]]);
});
practiceDeploy.addEventListener('click', () => {
  const { area, bossPractice } = selectedPracticeMission;
  if (deployment.mode === 'campaign') {
    const upgrade = practiceLoadout.value === 'standard' ? null : practiceLoadout.value;
    launch(area, campaignRunFor(area, { ...deployment.run, upgrade }));
  } else if (deployment.mode === 'endless') {
    launch(area, null, { upgrade: practiceLoadout.value, endless: true });
  } else {
    launch(area, null, { upgrade: practiceLoadout.value, bossPractice });
  }
});
continueButton.addEventListener('click', continueMission);
for (const button of upgradeButtons) {
  button.addEventListener('click', () => {
    if (!resultDialog.open || campaignReward.hidden) return;
    selectedUpgrade = button.dataset.upgrade;
    updateUpgradeChoice();
  });
}
replay.addEventListener('click', () => {
  if (session.onlineRun) {
    readyAtCoopCheckpoint();
  } else if (campaign && session.sim.area === campaignAreas.at(-1) && session.sim.phase === 'won') launch('artery', { results: [], upgrade: null });
  else if (session.sim.phase === 'lost' && waveCheckpoint()) launch(session.sim.area, campaign, practice, null, waveCheckpoint());
  else launch(session.sim.area, campaign, practice);
});
const restartFromStart = byId('restart-from-start');
restartFromStart.addEventListener('click', () => launch(session.sim.area, campaign, practice));
returnMenu.addEventListener('click', returnFromResult);
// Quitting ends the run, so the first press asks for a second.
const quitButton = byId('quit');
let quitArmed = 0;
function disarmQuit() {
  clearTimeout(quitArmed);
  quitArmed = 0;
  quitButton.classList.remove('is-armed');
  setText(quitButton, 'Quit to main menu');
}
quitButton.addEventListener('click', () => {
  if (quitArmed) {
    disarmQuit();
    mainMenu();
    return;
  }
  quitButton.classList.add('is-armed');
  setText(quitButton, 'Press again to quit');
  quitArmed = setTimeout(disarmQuit, 4000);
});
pauseDialog.addEventListener('close', disarmQuit);
const restartWave = byId('restart-wave');
restartWave.addEventListener('click', () => {
  const checkpoint = waveCheckpoint();
  if (!session.running || session.onlineRun || !checkpoint) return;
  const area = session.sim.area;
  const run = campaign;
  const drill = practice;
  mainMenu();
  launch(area, run, drill, null, checkpoint);
});
byId('restart-mission').addEventListener('click', () => {
  if (!session.running || session.onlineRun) return;
  const area = session.sim.area;
  const run = campaign;
  const drill = practice;
  mainMenu();
  launch(area, run, drill);
});
byId('pause-manual').addEventListener('click', () => byId('manual').click());
byId('pause').addEventListener('click', pause);
byId('resume').addEventListener('click', resume);
extractNow.addEventListener('click', () => chooseExtraction('extract'));
stayOvertime.addEventListener('click', () => chooseExtraction('stay'));
touchTurret.addEventListener('click', () => {
  if (session.running && !session.paused && !session.sim.extractionPending && !session.sim.tutorial && companionReady()) controls.deployTap = true;
});
extractionDialog.addEventListener('cancel', event => event.preventDefault());
pauseDialog.addEventListener('cancel', event => { event.preventDefault(); resume(); });
resultDialog.addEventListener('cancel', event => { event.preventDefault(); returnFromResult(); });

Object.assign(commands, { pause, syncMusic, selectJunctionSupply, toggleAiDebug: all => aiDebug.toggle(all) });
// Changing weapons in the armory cancels a co-op ready, so teammates see the new loadout.
// Another operator profile was chosen on the title screen: read its save in place of the last one.
// Display, audio and control settings belong to the device and stay as they are.
function reloadProfileState() {
  if (session.running) return;
  bestScore = Number(readSetting(bestKey)) || 0;
  unlockedMission = Math.max(
    campaignAreas.indexOf(readSetting(unlockedKey)),
    readSetting(heartKey) === 'true' ? 2 : readSetting(junctionKey) === 'true' ? 1 : 0,
  );
  campaignCheckpoint = readCheckpoint();
  megaVirusReached = readSetting(megaVirusKey) === 'true';
  session.trainingComplete = readSetting(tutorialKey) === 'true';
  session.weaponLoadout = readWeaponLoadout();
  campaign = null;
  practice = null;
  selectedUpgrade = null;
  practiceLoadout.value = savedPracticeLoadout();
  updatePracticeLoadout();
  reloadAbilityHints();
  achievements.reload();
  refreshAchievementMenu();
  drawLoadout(byId('deploy-loadout'), session.weaponLoadout);
  displayBest();
  displayMissionAccess();
}
addEventListener('immune-protocol:profile', reloadProfileState);

armoryEvents.changed = loadout => {
  planAhead();
  if (coopClient?.localPlayer?.ready && ['lobby', 'finished'].includes(coopClient.room?.phase)) coopClient.setReady(false, loadout);
};
setMuted(session.muted);
syncSettings();
syncMusic();
displayBest();
setupLoadouts();
displayMissionAccess();
// Another suit, or another operator with a kit of their own.
for (const event of [SUIT_EVENT, 'immune-protocol:profile']) addEventListener(event, () => planAhead());
prepareGame();
if (typeof navigator.getGamepads === 'function') requestAnimationFrame(controllerFrame);
