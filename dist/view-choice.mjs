// The camera view, chosen per operator: first person (the default) or third person over the
// shoulder. As Grounded asks at the start of a save, a new operator picks one from two screenshots
// before they first deploy (an operator who has never chosen is asked once too), and the same
// choice can be reopened from Operators and from Settings. The value is the settings option
// 'camera-view' (game-settings.mjs), stored per operator (profiles.mjs PROFILE_KEYS).
import { readSetting } from './settings-store.mjs';

export const VIEW_KEY = 'immune-protocol.setting.camera-view';
export const VIEWS = Object.freeze([
  { id: 'first', name: 'First person', detail: 'Through your visor, weapon in hand. The classic shooter view: the tightest aim and the most immersive.', src: 'assets/ui/view-first.webp' },
  { id: 'third', name: 'Third person', detail: 'Over your suit’s shoulder. See your operator move, slide and vault, and more of the arena around you.', src: 'assets/ui/view-third.webp' },
]);

let setView = null;
// game.mjs hands over how a choice is applied (the settings' setter, which saves and applies it).
export function onViewChosen(apply) { setView = apply; }

export const savedView = () => (readSetting(VIEW_KEY) === 'third' ? 'third' : 'first');
// Whether the active operator has ever chosen (an operator from before the choice existed has not).
export const viewChosen = () => readSetting(VIEW_KEY) != null;

export const viewName = id => VIEWS.find(view => view.id === id)?.name ?? VIEWS[0].name;

// Shows the choice; resolves with the view picked (or the current one, if an optional choice is
// closed). `required`: no way out but choosing, as at operator setup.
export function askView({ required = false } = {}) {
  const dialog = document.getElementById('view-dialog');
  const options = document.getElementById('view-options');
  const close = document.getElementById('view-close');
  const current = savedView();
  close.hidden = required;
  dialog.dataset.required = String(required);
  return new Promise(resolve => {
    options.replaceChildren(...VIEWS.map(view => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'view-option';
      button.dataset.view = view.id;
      button.setAttribute('role', 'radio');
      // At setup nothing is picked yet: the player chooses.
      button.setAttribute('aria-checked', String(!required && view.id === current));
      button.setAttribute('aria-label', view.name + '. ' + view.detail);
      const image = document.createElement('img');
      image.src = view.src;
      image.alt = view.name + ' screenshot';
      const title = document.createElement('strong');
      title.textContent = view.name;
      const detail = document.createElement('span');
      detail.textContent = view.detail;
      button.append(image, title, detail);
      button.addEventListener('click', () => {
        setView?.(view.id);
        dialog.close();
        resolve(view.id);
      });
      return button;
    }));
    const cancel = event => { if (required) event.preventDefault(); };
    dialog.addEventListener('cancel', cancel);
    dialog.addEventListener('close', () => { dialog.removeEventListener('cancel', cancel); resolve(savedView()); }, { once: true });
    dialog.showModal();
  });
}
