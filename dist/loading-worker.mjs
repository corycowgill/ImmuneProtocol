// The other side of off-thread.mjs.
import { lodsReady, simplified } from './mesh-lod.mjs';
import { allAtOnce } from './background-work.mjs';
import { paintTissue } from './bio-textures.mjs';
import { paintInfection } from './infection-field.mjs';

const TASKS = {
  async simplify(given) {
    if (!await lodsReady) throw new Error('No simplifier');
    const made = allAtOnce(simplified(given));
    return { made, give: made ? [made.joined.buffer] : [] };
  },
  tissue(name) {
    const made = paintTissue(name);
    return { made, give: [made.albedo.buffer, made.normal.buffer] };
  },
  infection(size) {
    const made = paintInfection(size);
    return { made, give: [made.buffer] };
  },
  async skin(id) {
    const made = (await import('./weapon-skins.mjs')).skinPixels(id);
    return { made, give: made ? [made.buffer] : [] };
  },
  async cue(name) {
    const made = (await import('./audio.mjs')).samplesOf(name);
    return { made, give: [made.buffer] };
  },
};

addEventListener('message', async ({ data: { id, task, given } }) => {
  try {
    const { made, give } = await TASKS[task](given);
    postMessage({ id, made }, give);
  } catch (error) {
    postMessage({ id, error: String(error?.message ?? error) });
  }
});
