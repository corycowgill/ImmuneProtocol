import * as THREE from './vendor/three.module.js';
import { teammateSteps } from './teammate.mjs';
import { allAtOnce } from './background-work.mjs';
import { COOP_MAX_PLAYERS } from './coop-protocol.mjs';

// The teammates are built for the first co-op match (muster, behind its loading screen): each
// carries a whole arsenal, and most sessions are played alone.
export function createSquadView(mask, createView = null) {
  const root = new THREE.Group();
  const views = [];
  function* muster(later = true) {
    while (views.length < COOP_MAX_PLAYERS - 1) {
      const view = createView?.(mask) ?? (yield* teammateSteps(mask, { later }));
      views.push(view);
      root.add(view.root);
    }
  }
  return {
    root,
    muster,
    update(players, localId, floorHeight, dt, reduceMotion) {
      // A teammate who dropped out is gone from the field until they rejoin.
      const teammates = (players ?? []).filter(player => player.id !== localId && player.linked !== false);
      if (teammates.length && !views.length) allAtOnce(muster(false));
      views.forEach((view, index) => {
        const player = teammates[index];
        view.update(player, player ? Math.max(floorHeight(player.x, player.z), player.feet ?? 0) : 0, dt, reduceMotion);
      });
    },
    act(playerId, kind, detail) {
      return views.some(view => view.act?.(playerId, kind, detail));
    },
    fire(playerId, reduceMotion, position) {
      return views.some(view => view.fire(playerId, reduceMotion, position));
    },
    hide() { for (const view of views) view.hide(); },
  };
}
