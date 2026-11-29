// The optional third-person view (Settings > Video > Camera view). The camera rides behind and
// above the suit's right shoulder, turned so the middle of the screen lands where the suit's own
// aim does (the simulation still fires from the suit's eye along its yaw and pitch), and pulls in
// when a wall, a pillar or the chamber's edge would come between it and the suit. First person
// stays the default.
import { raySolids } from './solids.mjs';
import { chamberRadius } from './simulation.mjs';

export const CAMERA_VIEWS = Object.freeze(['first', 'third']);
export const THIRD_PERSON = Object.freeze({
  back: 2.7, up: .42, side: .85,
  // Aiming pulls in tight over the shoulder.
  aimBack: 1.4, aimUp: .3, aimSide: .8,
  // Kept this far off anything the camera would otherwise sit inside.
  clearance: .35, minimum: .55,
  // The point the screen's centre converges on, along the suit's aim.
  converge: 28,
});

const lerp = (a, b, t) => a + (b - a) * t;

// Where the camera sits and looks this frame. `aim` (0..1) blends to the tight shoulder view;
// `floor(x, z)` is the ground height; `solids` are the arena's 3D scenery (solids.mjs).
export function thirdPersonPose(player, aim, solids, floor) {
  const { back, up, side, aimBack, aimUp, aimSide, clearance, minimum, converge } = THIRD_PERSON;
  const yaw = player.yaw ?? 0, pitch = player.pitch ?? 0;
  const sinY = Math.sin(yaw), cosY = Math.cos(yaw), cosP = Math.cos(pitch), sinP = Math.sin(pitch);
  // A suit faces -z at yaw 0: forward, and right of the view.
  const fx = -sinY * cosP, fy = sinP, fz = -cosY * cosP;
  const rx = cosY, rz = -sinY;
  const eye = { x: player.x, y: player.y, z: player.z };
  const b = lerp(back, aimBack, aim), u = lerp(up, aimUp, aim), s = lerp(side, aimSide, aim);
  const want = { x: eye.x + rx * s - fx * b, y: eye.y + u - fy * b * .6, z: eye.z + rz * s - fz * b };
  let dx = want.x - eye.x, dy = want.y - eye.y, dz = want.z - eye.z;
  const length = Math.hypot(dx, dy, dz) || 1;
  dx /= length; dy /= length; dz /= length;
  // Scenery between the suit and the camera pulls it in.
  let reach = Math.min(length, raySolids(solids ?? [], eye, { x: dx, y: dy, z: dz }, length + clearance) - clearance);
  // So does the chamber's edge (the arena's walls).
  for (let i = 0; i < 12 && reach > minimum && chamberRadius(eye.x + dx * reach, eye.z + dz * reach) > .965; i++) reach *= .85;
  reach = Math.max(Math.min(minimum, length), reach);
  const x = eye.x + dx * reach, z = eye.z + dz * reach;
  const y = Math.max(eye.y + dy * reach, (floor?.(x, z) ?? 0) + .35);
  return {
    x, y, z, reach, full: length,
    target: { x: eye.x + fx * converge, y: eye.y + fy * converge, z: eye.z + fz * converge },
  };
}
