// The first-person view: the carried weapon's sway, recoil, reload and swap animation, the
// repair tool and its stream, and the shots, tracers and muzzle light for the player, teammates
// and the turret. Called through World's methods of the same names.
import * as THREE from './vendor/three.module.js';
import { TAU, UP, floorHeight } from './arena-scene.mjs';
import { ABILITIES } from './abilities.mjs';
import { palmTo, turnHand } from './first-person-arms.mjs';
import { RELOAD_STYLES, cyclePose, reloadPose, scalePose } from './reload-motion.mjs';

const ADS_DEPTH = -.25;
// The light of the player's own muzzle flash on the weapon.
const MUZZLE_LIGHT = 0xffc776;

// How far through a weapon switch the one in hand is put away and the next taken out.
export const SWAP_AT = .4;

// The rifle-butt bash over world.feel.bash (1 at the press, 0 when it is over, in BASH_TIME seconds):
// how far it is wound back, and how far struck out. It drives forward faster and faster and stops
// dead on the contact, when the simulation lands the hit (ABILITIES.melee.strike), then draws back.
export const BASH_TIME = .42;
const CONTACT = ABILITIES.melee.strike / BASH_TIME;
export function bashPose(bash, out) {
  const { smoothstep } = THREE.MathUtils, t = 1 - bash;
  const drive = Math.min(1, Math.max(0, (t - CONTACT * .3) / (CONTACT * .7)));
  out.wind = bash > 0 ? smoothstep(t, 0, CONTACT * .45) * (1 - drive) : 0;
  out.strike = bash > 0 ? drive * drive * (1 - smoothstep(t, CONTACT + .18, 1)) : 0;
  return out;
}
const bashNow = { wind: 0, strike: 0 };

// How the suit's left hand carries what each kind of reload puts in, in that part's own space: which
// way the fingers point and the palm faces, and how far from the palm toward the fingertips it is
// held. A magazine is held by its side with the fingers round its front; shells lie in the fingers;
// a rocket rests in the hand as the fore-end does.
export const CARRIES = {
  rifle: { finger: new THREE.Vector3(0, .55, -.83), palm: new THREE.Vector3(1, 0, -.1), along: 0 },
  pistol: { finger: new THREE.Vector3(0, .45, -.9), palm: new THREE.Vector3(.95, .3, 0), along: .3 },
  shotgun: { finger: new THREE.Vector3(.3, .5, -.8), palm: new THREE.Vector3(.75, .6, .3), along: .6 },
  launcher: { along: 0 },
};
// And how it takes the carbine's charging handle: laid along the side of the receiver, the
// fingers over the top of it.
export const CHARGE_HOLD = { finger: new THREE.Vector3(.1, .75, -.65), palm: new THREE.Vector3(1, -.1, 0), along: .35 };
const carryTurn = new THREE.Quaternion();
// Where the sniper's bolt handle ends, shut, and how the trigger hand takes it.
const KNOB = new THREE.Vector3(.125, .008, .03);
export const BOLT_HOLD = { finger: new THREE.Vector3(-.3, .25, -.9), palm: new THREE.Vector3(-.9, -.35, .2), along: .35 };
const knobNow = new THREE.Vector3();
const cycle = { bolt: 0, hand: 0, rx: 0, rz: 0, y: 0 };

export function updateWeapon(world, sim, dt, input, aiming, reduceMotion) {
  const pose = world.weaponPose;
  if (pose.sim !== sim) {
    pose.sim = sim;
    pose.stride = pose.movement = pose.aim = pose.recoil = pose.flash = pose.lowered = 0;
    pose.sinceShot = 9;
    pose.swayX = pose.swayY = 0;
  }
  const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;
  const moving = reduceMotion ? 0 : Math.min(1, Math.hypot(input.moveX, input.moveZ));
  const sprint = input.sprint && !aiming;
  pose.movement = damp(pose.movement, moving, 11, dt);
  pose.stride += dt * (sprint ? 14 : 9) * pose.movement;
  pose.aim = damp(pose.aim, aiming ? 1 : 0, 18, dt);
  pose.lowered = damp(pose.lowered, sim.repairing ? 1 : 0, 12, dt);
  // Switching: the weapon in hand drops out of view (put away), and the new one (world.mjs takes
  // it out at SWAP_AT) rises from below the frame.
  const switchAt = sim.switchProgress ?? 1;
  pose.swap = sim.switching > 0
    ? (switchAt < SWAP_AT ? smoothstep(switchAt / SWAP_AT, 0, 1) : 1 - smoothstep((switchAt - SWAP_AT) / (1 - SWAP_AT), 0, 1))
    : damp(pose.swap, 0, 20, dt);
  pose.recoil = damp(pose.recoil, 0, 16, dt);
  pose.flash = Math.max(0, pose.flash - dt);
  pose.swayX = damp(pose.swayX, reduceMotion ? 0 : clamp(input.lookX * .001, -.027, .027), 15, dt);
  pose.swayY = damp(pose.swayY, reduceMotion ? 0 : clamp(input.lookY * .001, -.023, .023), 15, dt);

  const { model, muzzle, flash, magazine, magazineGrip, supportHand, bolt, poseHands } = world.carbine;
  // A co-op shot already drawn when it was fired comes back from the server as an echo.
  if (sim.events !== world.lastEvents && sim.events.some(event => event.type === 'shot' && !event.echo &&
    (event.playerId == null || event.playerId === sim.player.id))) {
    const kick = sim.weapon.recoil ?? 1;
    pose.recoil = Math.min(1.24 * Math.max(1, kick * .8), pose.recoil + (reduceMotion ? .43 : 1) * kick);
    pose.flash = reduceMotion ? 0 : .037;
    pose.sinceShot = 0;
    flash.rotation.z = world.random() * TAU;
    flash.userData.fire?.(world.random, world.carbine.weapon, pose.aim);
  }
  // Aiming down the sights eases in and out (slow-fast-slow) rather than sliding at an even rate,
  // and dips and rolls a little on the way, as Call of Duty's raise does.
  const aimRaw = pose.aim, aim = aimRaw * aimRaw * (3 - 2 * aimRaw);
  const aimArc = reduceMotion ? 0 : Math.sin(Math.PI * aimRaw);
  // The weapon trails the suit's movement a little (and cants into a strafe while aiming).
  pose.strafe = damp(pose.strafe ?? 0, reduceMotion ? 0 : clamp(input.moveX || 0, -1, 1), 7, dt);
  pose.advance = damp(pose.advance ?? 0, reduceMotion ? 0 : clamp(input.moveZ || 0, -1, 1), 7, dt);
  // Holding the sights, the breath sways them in a slow figure eight.
  const breath = reduceMotion ? 0 : aim;
  const breathX = Math.sin(world.clock * 1.25) * .0016 * breath, breathY = Math.sin(world.clock * 2.5) * .0011 * breath;
  // The reload (reload-motion.mjs): its own choreography per weapon, blended in and out so a
  // reload cut short by a swap or a sprint eases away instead of snapping.
  const reloading = sim.reloading > 0;
  if (reloading) pose.reloadAt = sim.reloadProgress;
  pose.reloadWeight = damp(pose.reloadWeight ?? 0, reloading ? 1 : 0, reloading ? 40 : 14, dt);
  if (pose.reloadWeight < .002) pose.reloadWeight = 0;
  const rp = scalePose(reloadPose(world.carbine.weapon, pose.reloadWeight ? pose.reloadAt ?? 0 : 0), pose.reloadWeight);
  // Between shots the pump or bolt is worked by hand; a reload or a swap cuts that short.
  pose.sinceShot = reloading || sim.switching > 0 ? 9 : (pose.sinceShot ?? 9) + dt;
  cyclePose(world.carbine.weapon, pose.sinceShot, cycle);
  const lowerSights = rp.gun.y || rp.gun.rz ? 1 - aim * .5 : 1;
  const walk = Math.sin(pose.stride) * pose.movement * (1 - aim * .88);
  const step = Math.sin(pose.stride * 2) * pose.movement * (1 - aim * .88);
  const idle = reduceMotion ? 0 : Math.sin(world.clock * 2.1) * .005 * (1 - aim);
  const hipX = Math.min(.34, .14 + .12 * world.camera.aspect);
  const sway = 1 - aim * .9;
  const hip = world.carbine.hipOffset;
  model.position.set(
    lerp(hipX + hip.x, -world.weaponSight.x, aim) + walk * .022 - pose.swayX * sway + rp.gun.x * lowerSights,
    lerp(-.27 + hip.y, -world.weaponSight.y, aim) + idle + step * .011 + pose.swayY * sway
      + rp.gun.y * lowerSights - pose.lowered * .42 - pose.recoil * .014 * (1 - .8 * aim) - pose.swap * .34,
    // Aiming brings the sight close to the eye, as a cheek weld does: the stock passes behind the
    // camera and only the sight hood and the top of the receiver frame the view. The sight stays
    // on the screen centre at any depth.
    lerp(-.64 + hip.z, (world.carbine.adsDepth ?? ADS_DEPTH) + hip.z * .6, aim) + pose.recoil * .068 * (1 - .72 * aim) + rp.gun.z,
  );
  model.rotation.set(
    lerp(.12, 0, aim) + pose.recoil * .065 * (1 - .75 * aim) + rp.gun.rx - pose.lowered * .63 - pose.swayY - pose.swap * .7,
    lerp(.18, 0, aim) + rp.gun.ry - pose.swayX,
    lerp(-.06, 0, aim) + walk * .035 + rp.gun.rz - pose.lowered * .25,
  );
  if (!reduceMotion) {
    const loose = 1 - .75 * aim;
    model.position.y += cycle.y * loose;
    model.rotation.x += cycle.rx * loose;
    model.rotation.z += cycle.rz * loose;
  }
  // Put away and taken out with a roll, as a weapon is swung down to the side and back up.
  model.rotation.z += pose.swap * .38;
  model.position.x += pose.swap * .06;
  model.position.x += -pose.strafe * .012 * (1 - aim * .65) + breathX;
  model.position.y += -aimArc * .012 + breathY;
  model.position.z += pose.advance * .01 * (1 - aim * .6);
  model.rotation.z += aimArc * .05 - pose.strafe * (.02 + .035 * aim);
  model.rotation.x += breathY * 1.5;
  model.rotation.y += breathX * -1.5;
  // The suit's moves: a rifle-butt bash, a throw that dips the weapon out of the way, a dash that
  // drags it against the direction of travel, and a landing that drops it.
  const feel = world.feel;
  if (feel && !reduceMotion) {
    const { wind, strike } = bashPose(feel.bash, bashNow);
    const toss = Math.sin(Math.min(1, 1 - feel.throw) * Math.PI) * (feel.throw > 0 ? 1 : 0);
    model.position.x += wind * .05 - strike * .15 - feel.side * feel.rush * .06;
    model.position.y += strike * .015 - toss * .16 + feel.dip * .35;
    model.position.z += wind * .1 - strike * .30 + feel.rush * Math.max(0, feel.forward) * .05;
    model.rotation.x += -wind * .25 + strike * .12 - toss * .3;
    model.rotation.y += strike * .74 - wind * .2;
    model.rotation.z += strike * .62 + toss * .4 + feel.side * feel.rush * .12;
    // Sliding: the weapon drops and cants; crouched, it rides a little lower.
    model.position.y -= feel.slide * .06 + feel.crouch * .015;
    model.rotation.z += feel.slide * .32;
    model.rotation.x -= feel.slide * .08;
    // Mantling: the weapon drops and rolls out of the way, then comes back up as the suit tops out.
    const climb = feel.climb > 0 ? Math.sin(Math.min(1, (1 - feel.climb) * 1.15) * Math.PI) : 0;
    model.position.y -= climb * .2;
    model.position.x += climb * .08;
    model.rotation.x -= climb * .45;
    model.rotation.z -= climb * .6;
  }
  // The sprint: the rifle comes down and cants across the body, swinging with the stride; in the
  // opening burst of a sprint (the tactical sprint) it is carried muzzle-up beside the head instead,
  // as Call of Duty's are. It comes back up fast, within the sprint-to-fire time (simulation.mjs).
  const sprinting = !!sim.player?.sprinting && !reloading && !(sim.switching > 0) && !sim.repairing;
  pose.sprint = damp(pose.sprint ?? 0, sprinting ? 1 : 0, sprinting ? 9 : 20, dt);
  pose.tac = damp(pose.tac ?? 0, sim.player?.tacSprint ? 1 : 0, 6, dt);
  const sp = reduceMotion ? 0 : pose.sprint * (1 - aim);
  if (sp > .001) {
    const run = sp * (1 - pose.tac), tac = sp * pose.tac;
    model.position.x += run * .035 + tac * .015 + walk * .035 * sp;
    model.position.y += -run * .075 - tac * .03 + step * .022 * sp;
    model.position.z += run * .05 + tac * .03;
    model.rotation.x += -run * .26 + tac * .8;
    model.rotation.y += run * .62 + tac * .18;
    model.rotation.z += -run * .38 + tac * .45 + walk * .09 * sp;
  }
  // The off hand leaves the weapon to wipe the visor: the gun drops and cants as it is held one-handed.
  const wipeHand = world.visor?.handRaise ?? 0;
  if (wipeHand > .001) {
    model.position.y -= wipeHand * .11;
    model.position.x += wipeHand * .03;
    model.rotation.z -= wipeHand * .32;
    model.rotation.x -= wipeHand * .12;
  }
  magazine.position.copy(world.magazineRest);
  magazine.position.x += rp.mag.x;
  magazine.position.y += rp.mag.y;
  magazine.position.z += rp.mag.z;
  magazine.rotation.set(rp.mag.rx, rp.mag.ry, rp.mag.rz);
  world.magazineHandPosition.copy(magazineGrip).applyQuaternion(magazine.quaternion).add(magazine.position);
  // The support glove: from its grip to the magazine, the pouch below frame, the action or the
  // loading port, as the reload calls for.
  const { hand } = rp;
  const rest = world.supportRest, seatAt = world.magazineRest;
  const target = world.reloadHandTarget ??= new THREE.Vector3();
  const hold = world.carbine.supportHold;
  supportHand.position.copy(rest).add(hold.shift);
  if (world.carbine.weapon === 'shotgun') supportHand.position.z += cycle.bolt;
  if (hand.pouch) supportHand.position.lerp(target.set(rest.x - .05, rest.y - .38, rest.z + .2), hand.pouch);
  const reach = Math.max(hand.mag, hand.pouch, hand.action, hand.port);
  // At rest the hand is turned to how it holds this weapon; it lets go of that to work.
  const held = 1 - reach;
  supportHand.rotation.set(hand.rx - reach * .2 + hold.turn.x * held, reach * .15 + hold.turn.y * held, hand.rz + reach * .3 + hold.turn.z * held);
  // The suit's own hand closes its palm on the magazine, shell or rocket and stays on it all the
  // way; the procedural glove simply goes where its anchor does.
  const suit = hand.mag || hand.action ? world.carbine.suitHands : null;
  if (suit && hand.mag) {
    const { finger, palm, along } = CARRIES[RELOAD_STYLES[world.carbine.weapon]];
    if (finger) turnHand(suit.frames.Left, finger, palm, carryTurn).premultiply(magazine.quaternion);
    else carryTurn.copy(magazine.quaternion);
    supportHand.quaternion.slerp(carryTurn, hand.mag);
    palmTo(suit, 'Left', world.magazineHandPosition, supportHand.quaternion, along, target);
    supportHand.position.lerp(target, hand.mag);
  } else if (hand.mag) supportHand.position.lerp(world.magazineHandPosition, hand.mag);
  if (hand.action) {
    // The shotgun's pump rides under the barrel; every other action sits on the receiver.
    if (world.carbine.weapon === 'shotgun') target.set(rest.x, rest.y, rest.z + rp.bolt / Math.max(pose.reloadWeight, .01));
    else target.set(seatAt.x - .05, seatAt.y + .1, seatAt.z + .06 + rp.bolt);
    if (suit && world.carbine.weapon === 'carbine') {
      supportHand.quaternion.slerp(turnHand(suit.frames.Left, CHARGE_HOLD.finger, CHARGE_HOLD.palm, carryTurn), hand.action);
      palmTo(suit, 'Left', target, supportHand.quaternion, CHARGE_HOLD.along, target);
    }
    supportHand.position.lerp(target, hand.action);
  }
  if (hand.port && !suit) supportHand.position.lerp(target.set(seatAt.x - .02, seatAt.y + .03, seatAt.z), hand.port);
  // Climbing: the off hand lets go of the weapon and reaches up and forward onto the ledge,
  // palm down, then comes back to the grip as the suit tops out.
  const grab = world.feel?.climb > 0 && !reduceMotion ? Math.sin(Math.min(1, (1 - world.feel.climb) * 1.25) * Math.PI) : 0;
  if (grab > 0) {
    supportHand.position.x -= grab * .07;
    supportHand.position.y += grab * .26;
    supportHand.position.z -= grab * .2;
    supportHand.rotation.x -= grab * 1.1;
    supportHand.rotation.z += grab * .35;
  }
  // Throwing (throw-arm.mjs) or wiping the visor, that same hand is off the weapon, and comes back
  // up to it at the end.
  const thrown = Math.max(world.feel?.throw > 0 && !reduceMotion ? 1 - smoothstep(1 - world.feel.throw, .7, 1) : 0, smoothstep(wipeHand, .1, .75));
  supportHand.visible = thrown < 1;
  if (thrown > 0) supportHand.position.lerp(target.set(rest.x - .05, rest.y - .38, rest.z + .2), thrown);
  bolt.position.z = Math.max(world.carbine.weapon === 'shotgun' || world.carbine.weapon === 'sniper' ? 0 : pose.recoil * .033, rp.bolt, cycle.bolt);
  // The trigger hand on the sniper's bolt, and back to its grip.
  const onBolt = Math.max(hand.bolt, cycle.hand), hands = onBolt || pose.onBolt ? world.carbine.suitHands : null;
  if (hands) {
    const { gripHand, restGrip } = world.carbine;
    restGrip();
    if (onBolt) {
      gripHand.quaternion.slerp(turnHand(hands.frames.Right, BOLT_HOLD.finger, BOLT_HOLD.palm, carryTurn), onBolt);
      knobNow.copy(KNOB);
      knobNow.z += bolt.position.z;
      gripHand.position.lerp(palmTo(hands, 'Right', knobNow, gripHand.quaternion, BOLT_HOLD.along, target), onBolt);
    }
    pose.onBolt = onBolt > 0;
  }
  poseHands(reach, Math.min(pose.recoil,1));
  flash.visible = pose.flash > 0;
  if (flash.visible) flash.userData.burn?.(pose.flash / .037);
  const flashStrength = sim.weapon.muzzleFlash;
  flash.scale.setScalar(Math.sqrt(flashStrength));
  // Looking through a rifle scope replaces the model with the scope overlay.
  model.visible = pose.lowered < .91 && !(sim.weapon.scope && aim > .86);
  world.carbine.update(dt, pose, sim.player.ammo);
  // The shot goes where the suit aims, not where a kicking view points (world.mjs applyFeel), and
  // the weapon is seen through its own lens: the reticle is told the true aim in that lens.
  const lens = Math.tan(world.weaponCamera.fov * Math.PI / 360) / Math.tan(world.camera.fov * Math.PI / 360);
  world.carbine.aimSight?.(aim, Math.tan(feel?.kickY ?? 0) * lens, -Math.tan(feel?.kickP ?? 0) * lens);
  // A magazine between hands is off screen; the launcher shows the rocket being loaded.
  if (pose.reloadWeight > 0) magazine.visible = rp.mag.show || !rp.mag.away;
  else if (world.carbine.weapon !== 'launcher') magazine.visible = true;
  world.updateRepairTool(sim, idle, walk, reduceMotion);

  world.weaponLightRotation.copy(world.camera.quaternion).invert();
  world.weaponKey.position.set(-1.3, 1.76, -.92)
    .applyQuaternion(world.weaponLightRotation).add(world.weaponKey.target.position);
  world.weaponScene.environmentRotation.setFromQuaternion(world.weaponLightRotation);
  // Aimed, the flash is a few centimetres beyond the sight: at full strength it bleaches the rim.
  // It sits out in the flame, not on the muzzle, and the pistol's is weaker: the hand is so close
  // behind its muzzle that the glove burnt out to white.
  world.weaponFlash.intensity = flash.visible ? (world.carbine.weapon === 'pistol' ? .8 : 2.6) * flashStrength * (pose.flash / .037) * (1 - .8 * aim) : 0;
  world.weaponFlash.color.setHex(MUZZLE_LIGHT);
  muzzle.localToWorld(world.weaponFlash.position.set(0, .02, -.09));
  // Between shots that light stands for the nearest blast: the gun and the hands on it catch the
  // fire from its side of the view.
  const blast = flash.visible ? null : world.explosions?.brightest(world.camera.position);
  if (blast) {
    world.weaponFlash.color.copy(blast.light.color);
    world.weaponFlash.intensity = Math.min(3, blast.level * (reduceMotion ? .5 : 1));
    world.camera.worldToLocal(world.weaponFlash.position.copy(blast.light.position)).setLength(.75).add(world.weaponKey.target.position);
  }
}

export function updateRepairTool(world, sim, idle, walk, reduceMotion) {
  const { model, nozzle, indicator, reagent } = world.repairTool;
  const raise = THREE.MathUtils.smoothstep(world.weaponPose.lowered, .16, .86);
  model.visible = raise > .02;
  world.toolStream.visible = false;
  if (!model.visible) return;

  model.position.set(Math.min(.23, .11 + world.camera.aspect * .08) + walk * .018,
    -.237 - (1 - raise) * .42 + idle, -.58);
  model.rotation.set(.055 - (1 - raise) * .38, .17, -.07 + walk * .028);
  world.repairTool.swingCharm?.(world.frameDelta ?? 1 / 60, Math.abs(walk) + (sim.repairing ? .3 : 0), reduceMotion);
  indicator.emissiveIntensity = .56 + sim.repairProgress * .65;
  reagent.emissiveIntensity = .42 + sim.repairProgress * .32;

  const target = sim.repairTarget ?? sim.objective;
  world.toolTarget.copy(target);
  world.toolTarget.y += floorHeight(target.x, target.z);
  world.toolTarget.z += sim.gash && target === sim.gash ? .49 : target.revive ? 0 : .83;
  if (!sim.repairing || raise < .68 || !world.project(world.toolTarget.x, world.toolTarget.y, world.toolTarget.z).visible) return;
  let start;
  if (world.thirdPerson) {
    // Third person: the stream leaves the sealer in the suit's own hand.
    start = world.selfView.toolTip(world.toolStart);
    if (!start) return;
  } else {
    start = nozzle.getWorldPosition(world.toolStart);
    const ratio = Math.tan(world.camera.fov * Math.PI / 360) / Math.tan(world.weaponCamera.fov * Math.PI / 360);
    start.x *= ratio;
    start.y *= ratio;
    world.camera.localToWorld(start);
  }
  const direction = world.toolDirection.subVectors(world.toolTarget, start);
  if (direction.lengthSq() < .01) return;
  world.toolStream.scale.y = direction.length();
  // The bead of sealant needs body to read against wet tissue, most of all from a few metres back.
  world.toolStream.scale.x = world.toolStream.scale.z = world.thirdPerson ? 2.6 : 2.2;
  world.toolStream.position.copy(start).lerp(world.toolTarget, .5);
  world.toolStream.quaternion.setFromUnitVectors(UP, direction.normalize());
  world.toolStream.material.opacity = reduceMotion ? .30 : .36 + Math.sin(world.clock * 17) * .08;
  world.toolStream.visible = true;
}

// Where a part of the first-person weapon appears in the arena: the weapon has its own camera, so
// its place is matched on screen across the two fields of view.
export function fromWeapon(world, part, point) {
  const ratio = Math.tan(world.camera.fov * Math.PI / 360) / Math.tan(world.weaponCamera.fov * Math.PI / 360);
  part.getWorldPosition(point);
  point.x *= ratio;
  point.y *= ratio;
  return world.camera.localToWorld(point);
}

// Throws the spent case out of the action to the suit's right, up and a little ahead, where it is
// seen. Asked for when the case leaves, which with a pump or bolt is some time after the shot.
// A worked pump or bolt flicks it higher, clear of the bigger gun.
function throwCase(world, weapon, position, velocity) {
  const worked = weapon === 'shotgun' || weapon === 'sniper';
  const across = .5 + Math.random() * .5, up = (worked ? 2.7 : 1.9) + Math.random() * .8, ahead = .5 + Math.random() * .8;
  if (world.thirdPerson) {
    position.copy(world.selfMuzzle).addScaledVector(velocity.set(0, 0, 1).applyQuaternion(world.camera.quaternion), .45);
  } else {
    if (!world.carbine.model.visible || world.weaponPose.lowered > .5) return false;
    fromWeapon(world, world.carbine.bolt, position);
  }
  velocity.set(across, up, -ahead).applyQuaternion(world.camera.quaternion);
  return true;
}

export function addShot(world, event, flashStrength, reduceMotion) {
  let start;
  if (world.thirdPerson && world.selfView.fire('self', reduceMotion, world.selfMuzzle)) {
    // Third person: the round leaves the suit's own rifle.
    start = world.selfMuzzle.clone();
  } else {
    start = fromWeapon(world, world.carbine.muzzle, new THREE.Vector3());
  }
  const end = Number.isFinite(event.x) && Number.isFinite(event.y) && Number.isFinite(event.z)
    ? new THREE.Vector3(event.x, event.y, event.z)
    : new THREE.Vector3(0, 0, -36).applyQuaternion(world.camera.quaternion).add(world.camera.position);
  // Through a scope the weapon itself is out of sight, and whatever leaves its muzzle is magnified
  // with the view: a thin streak from a little way out, without the muzzle's smoke and grains.
  const scoped = !world.thirdPerson && world.weaponPose.aim > .86 && !world.carbine.model.visible;
  if (event.rocket) world.explosions.launch(start, end, event.travel, reduceMotion);
  else if (!event.blast) {
    const [life, width, tail] = scoped ? [.2, .018, 40] : event.weapon === 'sniper' ? [.2, .06, 40] : event.pellet ? [.08, .022, 3.5] : [.09, .05, 9];
    const reach = start.distanceTo(end), from = scoped ? start.clone().lerp(end, Math.min(.3, 5 / Math.max(.01, reach))) : start;
    // Across a short gap it is over at once; at full length it hung in front of a near target like a rod.
    world.addTracer(from, end, world.shotMaterial, life * THREE.MathUtils.clamp(reach / 22, .4, 1), width, tail);
  }
  if (!event.pellet) {
    // Enough to flicker the tissue around the suit without bleaching a large pathogen up close.
    world.shotLight.intensity = (event.weapon === 'sniper' || event.weapon === 'shotgun' ? 16 : 9) * flashStrength;
    world.shotLight.position.copy(start);
    // Low quality and reduced motion leave out the spent case and the smoke.
    if (!event.blast && !reduceMotion && world.quality !== 'low') {
      if (!event.rocket && !scoped) {
        const aim = world.thirdPerson ? 0 : world.weaponPose.aim;
        world.muzzleHeat.shot(world.explosions, event.weapon, start, world.tempPosition.subVectors(end, start).normalize(), aim, world.spark);
      }
      world.casings.eject(event.weapon, (position, velocity) => throwCase(world, event.weapon, position, velocity));
    }
  }
  if (event.hit) world.burst(end.x, end.y, end.z, event.crit ? 0xffc875 : 0xff765a, event.crit ? 18 : 9, 3);
  else if (!event.rocket && !event.blast) world.impacts?.shotMiss(start, end, event.weapon, reduceMotion, event.pellet);
}

// color is a hex colour; life in seconds; width and tail in metres.
export function addTracer(world, start, end, color, life, width = .028, tail = 6) {
  world.tracers.add(start, end, color, life, width, tail);
}

export function addTeammateShot(world, event, reduceMotion) {
  if (event.blast || !world.teammateView.fire(event.playerId, reduceMotion, world.teammateMuzzle)) return;
  const end = new THREE.Vector3(event.x, event.y, event.z);
  if (event.rocket) world.explosions.launch(world.teammateMuzzle, end, event.travel, reduceMotion);
  else world.addTracer(world.teammateMuzzle, end, world.teammateShotMaterial, .085, .026, 7);
  if (event.hit) world.burst(end.x, end.y, end.z, event.crit ? 0xffc875 : 0xff765a, reduceMotion ? 4 : 8, 2.6);
  else if (!event.rocket) world.impacts?.shotMiss(world.teammateMuzzle, end, event.weapon, reduceMotion, event.pellet);
}

export function addTurretShot(world, event, reduceMotion) {
  const { x, y, z } = event.impact;
  const dx = x - event.x;
  const dz = z - event.z;
  // The shot comes from its owner's turret (co-op squads can field one each).
  const view = world.turretViews?.find(item => item.ownerId === (event.ownerId ?? null) && item.model.visible) ?? world.turretView;
  view.fire(reduceMotion, Math.atan2(dx, dz), Math.atan2(y - event.y, Math.hypot(dx, dz)));
  const start = view.muzzle.getWorldPosition(world.turretMuzzle);
  world.addTracer(start, new THREE.Vector3(x, y, z), world.turretShotMaterial, .09, .03, 6);
  world.burst(x, y, z, 0xf49b62, reduceMotion ? 3 : 11, 2.2);
}
