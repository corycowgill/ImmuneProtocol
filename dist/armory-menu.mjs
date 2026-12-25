// The armory menu: opening and closing it, the idle sway and drag-to-rotate of the weapon on
// the bench, and equipping what is chosen on armory-screen.mjs's tabs. Changes are saved at once;
// game.mjs listens through `armoryEvents` (a changed loadout cancels a co-op ready).
import { RULES } from './simulation.mjs';
import {
  WEAPON_ACCENTS, WEAPON_FINISHES, WEAPON_TYPES, loadoutWithBuild, loadoutWithDrone, loadoutWithSealer, loadoutWithTurret,
  normalizeDroneBuild, normalizeSealerBuild, normalizeTurretBuild, normalizeWeaponBuild, normalizeWeaponLoadout,
} from './weapon-mods.mjs';

const ITEM_NAMES = { turret: 'Auto-turret', drone: 'Medic drone', sealer: 'Tissue sealer' };
import { COSMETIC_SLOTS, cosmeticArt } from './arsenal-ui.mjs';
import { createArmoryScreen } from './armory-screen.mjs';
import { session } from './session.mjs';
import { byId, reducedMotion, clamp, setText } from './dom.mjs';
import { weaponLoadoutKey, writeSetting } from './settings-store.mjs';
import { ACHIEVEMENT_BY_ID, rewardFor } from './achievements.mjs';
import { achievements } from './achievement-system.mjs';

// What the rest of the game hears about armory changes; game.mjs fills it in.
export const armoryEvents = {
  changed() {},
  // Has session.armoryArt ready, waiting for it if need be; false when that failed.
  async prepare() { return !!session.armoryArt; },
};

const coopArmoryStatus = byId('coop-armory-status');
export const armoryOpen = byId('armory-open');
export const armoryDialog = byId('armory-dialog');
const armoryTitle = byId('armory-title');
const armoryContext = byId('armory-context');
const armoryDone = byId('armory-done');
const armoryReset = byId('armory-reset');
const armoryPreview = byId('armory-preview');

const armoryCosmetics = {
  finish: { name: 'Finish', options: WEAPON_FINISHES },
  accent: { name: 'Accent', options: WEAPON_ACCENTS },
  ...COSMETIC_SLOTS,
};

// The armory shows and edits whichever carried weapon is selected on its Loadout tab.
function editedLoadout() {
  return session.armoryScreen.edited();
}

// A single navigation step can blur one card and focus another. Render only the
// final candidate in that frame, especially on hardware with slow GPU readback.
let pendingPreview = 0;
function renderPreview() {
  if (!armoryPreview.firstElementChild) return paintPreview();
  if (!pendingPreview) pendingPreview = requestAnimationFrame(paintPreview);
}

function paintPreview() {
  pendingPreview = 0;
  const edited = session.armoryScreen.previewed();
  const preview = session.armoryArt.render(edited, armoryView);
  preview.setAttribute('role', 'img');
  preview.setAttribute('aria-label', (WEAPON_TYPES[edited.weapon]?.name ?? ITEM_NAMES[edited.weapon]) + ' in ' + WEAPON_FINISHES[edited.finish].name +
    ' with ' + WEAPON_ACCENTS[edited.accent].name + ' accents');
  if (armoryPreview.firstElementChild !== preview) armoryPreview.replaceChildren(preview);
}

function setupArmory() {
  session.armoryScreen ??= createArmoryScreen({
    document, dialog: armoryDialog, art: session.armoryArt, cosmetics: armoryCosmetics, cosmeticArt,
    renderPreview, getLoadout: () => session.weaponLoadout, equip: equipWeaponLoadout, baseCapacity: () => RULES.magazine,
    locked: (slot, id) => { const reward = rewardFor(slot, id); return reward && !achievements.hasReward(slot, id) ? ACHIEVEMENT_BY_ID[reward.achievement].name : null; },
  });
}

function equipWeaponLoadout(loadout) {
  session.weaponLoadout = normalizeWeaponLoadout({ ...normalizeWeaponLoadout(loadout), slot: 'primary' });
  writeSetting(weaponLoadoutKey, JSON.stringify(session.weaponLoadout));
  armoryEvents.changed(session.weaponLoadout);
  session.armoryScreen.draw();
}

// The armory opens from the menus only: before deployment and between missions, never mid-mission.
export async function openArmory() {
  if (!session.ready || session.running || armoryDialog.open) return;
  if (!session.armoryScreen) {
    if (!await armoryEvents.prepare() || session.running || armoryDialog.open) return;
    setupArmory();
  }
  setText(armoryContext, 'Pick two weapons and a nano companion, fit their parts, then finish them and your sealer your way.');
  armoryDone.disabled = false;
  coopArmoryStatus.hidden = true;
  session.armoryScreen.open();
  armoryDialog.showModal();
  if (!armorySpin) armorySpin = requestAnimationFrame(spinArmory);
  armoryDialog.scrollTop = 0;
  armoryTitle.focus({ preventScroll: true });
}

// The armory preview turns slowly on its own; drag it to turn the weapon by hand.
const armoryView = { yaw: 0, pitch: 0 };

let armorySpin = 0;

let armorySpinAt = 0;

let armoryDrag = null;

let armoryRest = 0;

let armorySway = 0;
let inspect = { time: -Infinity };
armoryPreview.addEventListener('inspectweapon', event => { inspect = event.detail; });

function spinArmory(now) {
  if (!armoryDialog.open) {
    armorySpin = 0;
    armorySpinAt = 0;
    return;
  }
  armorySpin = requestAnimationFrame(spinArmory);
  // About 25 frames a second keeps the full-size preview's readback cheap.
  if (now - armorySpinAt < 40) return;
  const dt = armorySpinAt ? Math.min(.1, (now - armorySpinAt) / 1000) : 0;
  armorySpinAt = now;
  const canvas = armoryPreview.firstElementChild;
  if (armoryDrag || !dt || pendingPreview || canvas?.armoryVisible === false) return;
  const stick = now - inspect.time < 90;
  if (stick) {
    armoryView.yaw -= inspect.x * dt * 3;
    armoryView.pitch = clamp(armoryView.pitch + inspect.y * dt * 1.5, -.45, .6);
    armoryRest = armoryView.yaw;
    armorySway = 0;
  } else if (reducedMotion && (!canvas?.frameAspect || canvas.frameAspect === canvas.viewAspect)) return;
  // The weapon idles with a slow sway around wherever it was last turned to.
  if (!stick && !reducedMotion) armorySway += dt;
  armoryView.yaw = armoryRest + Math.sin(armorySway * .55) * .2;
  session.armoryArt.render(session.armoryScreen.previewed(), armoryView);
  session.armoryScreen.drawLeaders();
}

armoryPreview.addEventListener('pointerdown', event => {
  armoryDrag = { x: event.clientX, y: event.clientY };
  if (event.isTrusted) armoryPreview.setPointerCapture(event.pointerId);
});

armoryPreview.addEventListener('pointermove', event => {
  if (!armoryDrag) return;
  armoryView.yaw -= (event.clientX - armoryDrag.x) * .01;
  armoryView.pitch = clamp(armoryView.pitch + (event.clientY - armoryDrag.y) * .006, -.45, .6);
  armoryDrag = { x: event.clientX, y: event.clientY };
  session.armoryArt.render(session.armoryScreen.previewed(), armoryView);
  session.armoryScreen.drawLeaders();
});

for (const type of ['pointerup', 'pointercancel']) {
  armoryPreview.addEventListener(type, () => {
    // Idle sway resumes around the angle the weapon was left at.
    armoryRest = armoryView.yaw;
    armorySway = 0;
    armoryDrag = null;
  });
}

window.addEventListener('resize', () => { if (armoryDialog.open) session.armoryScreen.drawLeaders(); });

function closeArmory() {
  armoryDialog.close();
}

armoryOpen.addEventListener('click', () => openArmory());

byId('result-armory').addEventListener('click', () => openArmory());

armoryDone.addEventListener('click', closeArmory);

armoryDialog.addEventListener('cancel', event => {
  event.preventDefault();
  if (armoryDialog.dataset.mode !== 'weapons') armoryDialog.querySelector('#armory-modes [data-mode="weapons"]').click();
  else closeArmory();
});

armoryReset.addEventListener('click', () => {
  const edited = editedLoadout();
  const loadout = session.weaponLoadout;
  equipWeaponLoadout(edited.weapon === 'turret' ? loadoutWithTurret(loadout, normalizeTurretBuild({}))
    : edited.weapon === 'drone' ? loadoutWithDrone(loadout, normalizeDroneBuild({}))
      : edited.weapon === 'sealer' ? loadoutWithSealer(loadout, normalizeSealerBuild({}))
        : loadoutWithBuild(loadout, edited.weapon, normalizeWeaponBuild({})));
});
