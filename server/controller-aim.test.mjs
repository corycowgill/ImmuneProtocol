import assert from 'node:assert/strict';
import test from 'node:test';
import { AimAssist, bearing } from '../dist/aim-assist.mjs';
import { GamepadInput, SprintLatch, LOOK_CURVES } from '../dist/gamepad.mjs';
import { PAD_FAMILIES, padFamilyOf, padLabel, padActionKey, setPadFamily, currentPadFamily } from '../dist/keybinds.mjs';

const TURN = .00225;
// The player looks down -Z (yaw 0); a pathogen dead ahead, 20 units out, at eye height.
const player = () => ({ x: 0, y: 1.6, z: 0, yaw: 0, pitch: 0 });
const ahead = (x = 0) => ({ id: 1, x, y: 1.6, z: -20, radius: 1, health: 50 });

test('the bearing of a point dead ahead matches the view', () => {
  const aim = bearing(player(), ahead());
  assert.ok(Math.abs(aim.yaw) < 1e-9 && Math.abs(aim.pitch) < 1e-9);
  assert.ok(Math.abs(aim.distance - 20) < 1e-9);
});

test('slowdown holds the stick back over a target, more when aiming, and not off target', () => {
  const assist = new AimAssist();
  const hip = assist.apply({ player: player(), enemies: [ahead()], lookX: 10, lookY: 0, turn: TURN });
  assist.reset();
  const ads = assist.apply({ player: player(), enemies: [ahead()], lookX: 10, lookY: 0, aiming: true, turn: TURN });
  assert.ok(hip.lookX < 10 && ads.lookX < hip.lookX);
  assist.reset();
  const away = assist.apply({ player: player(), enemies: [ahead(15)], lookX: 10, lookY: 0, turn: TURN });
  assert.equal(away.lookX, 10);
  assert.deepEqual(assist.apply({ mode: 'off', player: player(), enemies: [ahead()], lookX: 10, lookY: 0, turn: TURN }), { lookX: 10, lookY: 0 });
});

test('rotational assist follows a moving target only while the player is steering', () => {
  const view = player();
  const assist = new AimAssist();
  assist.apply({ player: view, enemies: [ahead(0)], lookX: 0, lookY: 0, moving: true, turn: TURN });
  // The pathogen slides right; the view should turn right (yaw decreases, so lookX is positive).
  const followed = assist.apply({ player: view, enemies: [ahead(.4)], lookX: 0, lookY: 0, moving: true, turn: TURN });
  assert.ok(followed.lookX > 0);

  const idle = new AimAssist();
  idle.apply({ player: view, enemies: [ahead(0)], lookX: 0, lookY: 0, turn: TURN });
  assert.deepEqual(idle.apply({ player: view, enemies: [ahead(.4)], lookX: 0, lookY: 0, turn: TURN }), { lookX: 0, lookY: 0 });

  const precision = new AimAssist();
  precision.apply({ mode: 'precision', player: view, enemies: [ahead(0)], lookX: 0, lookY: 0, moving: true, turn: TURN });
  assert.equal(precision.apply({ mode: 'precision', player: view, enemies: [ahead(.4)], lookX: 0, lookY: 0, moving: true, turn: TURN }).lookX, 0);
});

test('hidden, dead and far pathogens get no help', () => {
  const assist = new AimAssist();
  for (const enemy of [{ ...ahead(), hidden: true }, { ...ahead(), health: 0 }, { ...ahead(), z: -200 }]) {
    assert.equal(assist.apply({ player: player(), enemies: [enemy], lookX: 10, lookY: 0, turn: TURN }).lookX, 10);
  }
});

function pad(axes) {
  return { id: 'Xbox Wireless Controller', index: 0, connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
}

test('stick dead zones and the look curve follow settings', () => {
  const controller = pad([0, 0, 0, 0]);
  const input = new GamepadInput(() => [controller]);
  input.poll(); // Sticks held when a controller is first seen are ignored, so start centred.
  controller.axes = [.15, 0, .5, 0];
  const standard = input.poll();
  assert.equal(standard.moveX, 0, 'inside the default dead zone');
  input.configure({ moveDeadZone: .05, curve: 'linear' });
  const tuned = input.poll();
  assert.ok(tuned.moveX > 0);
  assert.ok(tuned.lookX > standard.lookX, 'linear answers a half push more strongly than the default curve');
  assert.ok(LOOK_CURVES.precise > LOOK_CURVES.standard);
});

test('sprint can be held, tapped on and off, or automatic', () => {
  const forward = { moveX: 0, moveZ: 1, aim: false };
  const sprint = new SprintLatch();
  assert.equal(sprint.update(forward, 'hold', true, true), true);
  assert.equal(sprint.update(forward, 'hold', false, false), false);
  assert.equal(sprint.update(forward, 'toggle', false, true), true);
  assert.equal(sprint.update(forward, 'toggle', false, false), true, 'stays on after the tap');
  assert.equal(sprint.update({ ...forward, aim: true }, 'toggle', false, false), false, 'aiming ends it');
  assert.equal(sprint.update(forward, 'toggle', false, false), false);
  sprint.update(forward, 'toggle', false, true);
  assert.equal(sprint.update({ moveX: 0, moveZ: 0, aim: false }, 'toggle', false, false), false, 'letting go of the stick ends it');
  assert.equal(sprint.update(forward, 'auto', false, false), true);
  assert.equal(sprint.update({ moveX: 0, moveZ: .7, aim: false }, 'auto', false, false), false, 'a partial push walks');
});

test('button names follow the controller family', () => {
  assert.equal(padFamilyOf('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'), 'playstation');
  assert.equal(padFamilyOf('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)'), 'nintendo');
  assert.equal(padFamilyOf('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)'), 'xbox');
  for (const names of Object.values(PAD_FAMILIES)) assert.equal(names.length, 17);
  try {
    setPadFamily('playstation');
    assert.equal(currentPadFamily(), 'playstation');
    assert.equal(padLabel(0), '✕');
    assert.equal(padActionKey('fire'), 'R2');
    setPadFamily('nintendo');
    assert.equal(padLabel(0), 'B', 'the bottom face button is B on Nintendo pads');
  } finally {
    setPadFamily('xbox');
  }
  assert.equal(padActionKey('repair'), 'LB');
});

test('help only goes to targets in sight, snaps on to one when aim is pressed, and aims at a soldier\'s chest', async () => {
  const { AimAssist, aimPoint } = await import('../dist/aim-assist.mjs');
  const player = { x: 0, y: 1.6, z: 0, yaw: 0, pitch: 0 };
  // A pathogen just off the crosshair, 15 m ahead.
  const enemy = { id: 7, x: .9, y: 1.6, z: -15, radius: .9, health: 50 };
  const turn = .0025;
  const behindCover = () => false;
  const blocked = new AimAssist().apply({ player, enemies: [enemy], lookX: 10, lookY: 0, aiming: true, turn, canSee: behindCover });
  assert.equal(blocked.lookX, 10, 'no slowdown onto a target behind cover');
  assert.equal(new AimAssist().pick(player, [enemy], true, behindCover), null);

  // Aim snap: pressing aim with the target 4 degrees off pulls the view toward it, then lets go.
  const offset = { ...enemy, x: Math.tan(.07) * 15 };
  const assist = new AimAssist();
  let yaw = 0;
  for (let frame = 0; frame < 30; frame++) {
    const look = assist.apply({ player: { ...player, yaw }, enemies: [offset], lookX: 0, lookY: 0, aiming: true, aimPressed: frame === 0, dt: 1 / 60, turn });
    yaw -= look.lookX * turn;
  }
  const want = Math.atan2(-offset.x, -offset.z);
  assert.ok(Math.abs(yaw - want) < Math.abs(want) * .2, 'most of the way onto the target');
  assert.ok(Math.abs(yaw) <= Math.abs(want) + 1e-6, 'never past it');
  // Precision mode and a released aim do not snap; nor does a target out of sight.
  for (const options of [{ mode: 'precision' }, { aiming: false }, { canSee: behindCover }]) {
    const quiet = new AimAssist();
    const look = quiet.apply({ player, enemies: [offset], lookX: 0, lookY: 0, aiming: true, aimPressed: true, dt: 1 / 60, turn, ...options });
    assert.equal(look.lookX, 0);
  }

  // A soldier is helped onto its chest, not the middle of its hitbox.
  assert.equal(aimPoint({ humanoid: true, x: 1, y: 1.05, z: 2, feet: 0 }).y, 1.3);
  assert.equal(aimPoint(enemy), enemy);
});
