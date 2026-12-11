// The frame's matrix pass for the world scene: three.js's Object3D.updateMatrixWorld, except that
// it does not go into branches that are hidden this frame. Most of the scene is hidden at any
// moment (the arenas prepared but not entered, pooled enemies and teammates, decor beyond the
// fog), and none of it is drawn, so the pass visits a few hundred objects instead of thousands.
//
// A hidden branch catches up on the frame it is shown: when its parent's world matrix changed
// while it was skipped it is marked out of date, and an object that composes its own matrix
// (matrixAutoUpdate, the default) marks itself every frame anyway. Code that reads a hidden
// object's world position asks for it (getWorldPosition and updateWorldMatrix bring the chain
// up to date), as the game's code already does.
//
// `always(object)`: hidden objects that still need a current matrix because something decides
// their visibility from it after this pass (decor patches, decor-chunks.mjs).
import * as THREE from './vendor/three.module.js';

const base = THREE.Object3D.prototype.updateMatrixWorld;

export function updateShownMatrices(object, force = false, always = null) {
  // Cameras, skinned meshes and other classes that add to the pass keep three.js's own.
  if (object.updateMatrixWorld !== base) {
    object.updateMatrixWorld(force);
    return;
  }
  if (object.matrixAutoUpdate) object.updateMatrix();
  if (object.matrixWorldNeedsUpdate || force) {
    if (object.matrixWorldAutoUpdate === true) {
      if (object.parent === null) object.matrixWorld.copy(object.matrix);
      else object.matrixWorld.multiplyMatrices(object.parent.matrixWorld, object.matrix);
    }
    object.matrixWorldNeedsUpdate = false;
    force = true;
  }
  const children = object.children;
  for (let i = 0, l = children.length; i < l; i++) {
    const child = children[i];
    if (!child.visible && !(always && always(child))) {
      if (force) child.matrixWorldNeedsUpdate = true;
      continue;
    }
    updateShownMatrices(child, force, always);
  }
}
