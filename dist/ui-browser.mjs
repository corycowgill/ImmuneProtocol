import { CanvasUiRenderer } from './ui-renderer.mjs';
import { BrowserUiBindings } from './ui-bindings.mjs';
import { buildUiScreen } from './ui-screens.mjs';
import { hitTest, inside, menuZoom, nextFocus, putInOrder, clamp, UiPointers } from './ui-core.mjs';
import { enableUiMedia, setUiViewport } from './ui-media.mjs';
import { LANGUAGE_EVENT, VERBATIM, translate, upper, verbatim } from './i18n.mjs';
import './language.mjs';

export class GameUi {
  constructor() {
    this.active = false; this.controls = {}; this.state = { scroll: {}, pages: {}, focus: null, hover: null, showFocus: false, popup: null, stick: { x: 0, z: 0 } };
    this.zoom = 1;
    this.images = new Map(); this.resourceImages = new WeakSet(); this.kinetic = new Map(); this.dirty = true; this.changed = true; this.lastSnapshot = 0; this.lastPaint = 0;
  }
  bindControls(controls) { this.controls = controls; }
  // Achievement pop-ups: source(now) returns the toast to draw this frame (achievement-ui.mjs).
  setToastSource(source) { this.toastSource = source; }
  // The Achievements screen's plain model (achievement-ui.mjs), read when that dialog is open.
  setAchievementModel(source) { this.achievementModel = source; }
  // Operator profiles: { chip(), card(id) } for the title-screen chip and the Operators screen.
  setProfileModel(source) { this.profileModel = source; }
  start() {
    if (this.active) return;
    this.bindings = new BrowserUiBindings();
    this.bindings.achievementModel = () => this.achievementModel?.();
    this.bindings.profileModel = { chip: () => this.profileModel?.chip(), card: id => this.profileModel?.card(id) };
    this.canvas = document.createElement('canvas'); this.canvas.id = 'game-ui'; this.canvas.tabIndex = -1; this.canvas.setAttribute('aria-hidden', 'true');
    this.renderer = new CanvasUiRenderer(this.canvas, key => this.resource(key));
    this.access = document.createElement('section'); this.access.id = 'game-ui-access'; this.access.setAttribute('aria-label', 'Immune Protocol interface');
    this.editor = document.createElement('input'); this.editor.id = 'game-ui-editor'; this.editor.hidden = true;
    this.editor.autocomplete = 'off'; this.editor.spellcheck = false; this.editor.setAttribute('autocapitalize', 'off');
    this.probe = document.createElement('div'); this.probe.id = 'game-ui-safe-area'; this.probe.setAttribute('aria-hidden', 'true');
    document.body.append(this.canvas, this.access, this.editor, this.probe);
    this.bindings.installDialogs(() => this.invalidate());
    const nativeFocus = HTMLElement.prototype.focus, uiCanvas = this.canvas, access = this.access;
    // Legacy controllers may request focus after opening/closing a screen. UI
    // focus is logical now; keeping browser focus on hidden controls would scroll
    // their old document and expose a duplicate accessibility tree.
    HTMLElement.prototype.focus = function(options) {
      const legacy = this.closest('#app,#startup-load,#studio-intro');
      // A screen reader stays on the control it is at.
      if (legacy && access.contains(document.activeElement)) return;
      return nativeFocus.call(legacy ? uiCanvas : this, { ...options, preventScroll: true });
    };
    document.documentElement.dataset.ui = 'canvas';
    document.documentElement.setAttribute('translate', 'no');
    for (const el of [document.getElementById('app'), document.getElementById('startup-load'), document.getElementById('studio-intro')]) el?.setAttribute('aria-hidden', 'true');
    this.mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    this.active = true; enableUiMedia(this.mobile ? 900 : Infinity);
    this.pointers = new UiPointers({
      activate: item => this.activate(item), hold: (name, down) => this.controls.hold?.(name.replace('game:', ''), down),
      stick: value => { this.state.stick = value; this.controls.stick?.(value); this.changed = true; },
      value: (id, value) => { this.bindings.setValue(id, value); this.invalidate(); },
      look: (phase, point, id) => this.controls.look?.(phase, point, id),
      preview: (id, phase, point, pointerId) => {
        const target = this.bindings.actions.get(id); if (!target) return;
        target.dispatchEvent(new PointerEvent({ start: 'pointerdown', move: 'pointermove', end: 'pointerup' }[phase], { pointerId, clientX: point.x, clientY: point.y, pointerType: 'touch', bubbles: false }));
      },
      scroll: (id, delta) => this.scroll(id, delta),
      fling: (id, velocity) => this.kinetic.set(id, { velocity: clamp(velocity, -3000, 3000), time: performance.now() }),
    });
    this.installInput();
    new MutationObserver(records => {
      if (records.some(r => !r.target.closest?.('#game-ui-access,#game-ui-editor,#game-ui,#game-ui-safe-area,#perf-overlay,#fps-counter'))) this.dirty = true;
    }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const fontsChanged = () => { this.renderer.forgetWidths(); this.invalidate(); };
    document.fonts.ready.then(fontsChanged);
    document.fonts.addEventListener?.('loadingdone', fontsChanged);
    // A new language changes every label and its layout.
    addEventListener(LANGUAGE_EVENT, () => this.invalidate());
    for (const font of ['500 16px Inter', '600 16px Inter', '800 46px "Barlow Condensed"']) document.fonts.load(font).then(fontsChanged, fontsChanged);
    const frame = now => {
      // In a fight the game draws the interface itself, after the world. Its closing shot does not.
      const root = this.bindings.active();
      if (!this.combatDriven || root?.id !== 'game' || root.classList.contains('outro')) this.present(now);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  presentCombat(now) { this.combatDriven = true; this.present(now); }
  present(now) {
    if (!this.active || this.failed) return;
    try { this.frame(now); }
    catch (error) {
      console.error('Could not draw the game interface', error); this.failed = true; this.pointers.clear(); this.controls.clear?.(); this.controls.pause?.();
      this.state.popup = null; this.state.scroll = {}; this.kinetic.clear();
      this.model = { id: 'ui-recovery', type: 'dialog', title: 'Interface interrupted', canBack: false, body: [{ kind: 'text', text: 'Reload the game to continue. Your saved progress is kept.' }], footer: [{ kind: 'button', id: '@reload-ui', action: '@reload-ui', text: 'Reload game', primary: true }] };
      this.size ??= { w: innerWidth, h: innerHeight }; this.safe ??= { top: 0, left: 0, right: 0, bottom: 0 };
      this.fit(); this.layout();
      this.renderer.render(this.scene, this.state); this.canvas.dataset.screen = 'ui-recovery'; this.syncAccess();
    }
  }
  invalidate() { this.dirty = this.changed = this.accessPending = true; }
  resource(key) {
    if (!key) return null;
    const source = this.bindings.resolve(key); if (source) {
      if (source.tagName === 'IMG' && !this.resourceImages.has(source)) {
        this.resourceImages.add(source); source.addEventListener('load', () => { this.changed = true; }); source.addEventListener('error', () => { this.changed = true; });
      }
      if (source.loading === 'lazy') source.loading = 'eager'; return source;
    }
    if (key.startsWith('media:')) return null;
    if (!this.images.has(key)) {
      const image = new Image(); image.decoding = 'async'; image.onload = () => { this.changed = true; }; image.src = key; this.images.set(key, image);
    }
    return this.images.get(key);
  }
  viewport() {
    const view = window.visualViewport;
    const w = Math.round(view?.width || innerWidth), h = Math.round(view?.height || innerHeight);
    const style = getComputedStyle(this.probe);
    this.safe = { top: parseFloat(style.paddingTop) || 0, right: parseFloat(style.paddingRight) || 0, bottom: parseFloat(style.paddingBottom) || 0, left: parseFloat(style.paddingLeft) || 0 };
    const key = `${w}:${h}:${devicePixelRatio}:${Object.values(this.safe)}`;
    if (key !== this.sizeKey) {
      this.sizeKey = key; this.size = { w, h };
      Object.assign(this.canvas.style, { width: w + 'px', height: h + 'px', left: (view?.offsetLeft || 0) + 'px', top: (view?.offsetTop || 0) + 'px' });
      this.invalidate();
    }
  }
  // Menus are laid out in their own pixels, which grow with a large screen as the combat HUD's do
  // (ui-combat.mjs), so a menu reads the same on a television as on a laptop.
  fit() {
    const { w, h } = this.size, { top, right, bottom, left } = this.safe;
    const zoom = this.zoom = ['combat', 'intro'].includes(this.model.type) ? 1 : menuZoom(w, h);
    this.view = { w: w / zoom, h: h / zoom };
    this.viewSafe = { top: top / zoom, right: right / zoom, bottom: bottom / zoom, left: left / zoom };
    // Past two canvas pixels per screen pixel the interface looks the same and costs far more to fill.
    this.renderer.resize(w, h, Math.min(2, devicePixelRatio), zoom);
  }
  layout() { this.scene = buildUiScreen(this.model, this.view, this.viewSafe, this.state, this.renderer.measure); }
  frame(now) {
    if (!this.active || document.hidden) return;
    this.viewport();
    const root = this.bindings.active(), scope = root?.id;
    if (scope !== this.scope) {
      this.pointers.clear(); this.closeEditor(); this.state.popup = null; this.state.focus = null; this.state.hover = null;
      if (scope === 'game') this.state.showFocus = false;
      this.scope = scope; this.state.scroll = {}; this.kinetic.clear(); this.invalidate();
    }
    const combat = scope === 'game';
    if ((this.dirty && (now - this.lastSnapshot > 65 || this.changed)) || combat || !this.model) {
      this.bindings.actions.clear(); this.bindings.resources.clear();
      const previous = this.model;
      this.model = this.bindings.snapshot();
      if (previous && this.model?.id === previous.id && (this.model.selection !== previous.selection || this.model.contextKey !== previous.contextKey)) { this.state.scroll.body = 0; this.kinetic.clear(); }
      if (this.model?.slots && previous?.contextKey !== this.model.contextKey) {
        this.state.focus = this.model.defaultFocus;
        this.state.pages[this.model.id] = 'build';
        this.pendingReveal = true;
      }
      if (this.model?.id === 'mission-dialog' && previous?.id === this.model.id && this.model.selection !== previous.selection) {
        this.state.pages[this.model.id] = 'briefing';
      }
      this.lastSnapshot = now; this.dirty = false; this.changed = true;
    }
    if (!this.model) return;
    for (const [id, motion] of this.kinetic) {
      const dt = Math.min(.05, (now - motion.time) / 1000), before = this.state.scroll[id];
      this.scroll(id, motion.velocity * dt); motion.velocity *= Math.exp(-8 * dt); motion.time = now;
      if (Math.abs(motion.velocity) < 18 || before === this.state.scroll[id]) this.kinetic.delete(id);
    }
    const toast = this.toastSource?.(now) ?? null;
    if (toast || this.toastShown) this.changed = true;
    this.toastShown = !!toast;
    const live = combat || (this.model.type === 'intro' && !this.model.film) || this.model.id === 'armory-dialog' || this.model.id === 'guide-dialog' || this.model.id === 'coop-dialog';
    if (!this.changed && (!live || now - this.lastPaint < (combat || this.model.type === 'intro' ? 16 : 32))) return;
    this.state.now = now;
    this.fit(); this.layout();
    if (this.pendingReveal) {
      this.pendingReveal = false;
      const target = this.scene.hits.find(hit => hit.id === this.state.focus);
      if (target?.pane) {
        this.reveal(target);
        this.layout();
      }
    }
    if (this.editing) {
      let field = this.scene.hits.find(item => item.id === this.editing.id);
      if (field) {
        const clip = field.clip;
        if (clip && (field.rect.y < clip.y || (field.rect.h <= clip.h && field.rect.y + field.rect.h > clip.y + clip.h))) {
          this.reveal(field); this.layout();
          field = this.scene.hits.find(item => item.id === this.editing.id);
        }
        this.placeEditor(field);
      }
    }
    if (this.model.preview && this.model.id === 'armory-dialog') {
      const source = this.bindings.resources.get(this.model.preview.src);
      const frame = this.state.popup ? null : this.scene.draw.find(node => node.id === this.model.preview.id);
      if (source) { source.armoryVisible = !!frame; if (frame) source.frameAspect = frame.rect.w / frame.rect.h; }
    }
    for (const item of this.scene.draw) {
      const source = this.bindings.resources.get(item.src);
      if (source?.tagName === 'CANVAS' && item.clip && item.rect.y < item.clip.y + item.clip.h && item.rect.y + item.rect.h > item.clip.y) setUiViewport(source, item.rect.w * this.zoom, item.rect.h * this.zoom);
    }
    this.renderer.render(this.scene, this.state);
    if (toast && this.model.type !== 'intro') this.renderer.achievementToast(toast, this.toastPlace(combat));
    this.lastPaint = now; this.changed = false;
    this.canvas.dataset.screen = this.model.id;
    this.canvas.dataset.toast = toast ? toast.item.id : ''; this.canvas.dataset.presentation = 'canvas';
    this.canvas.dataset.overlay = this.state.popup?.id ?? '';
    if (now - (this.lastAccess ?? 0) > 200 || scope !== this.accessScope || this.accessPending) { this.syncAccess(); this.lastAccess = now; this.accessScope = scope; this.accessPending = false; }
  }
  // Low in the centre, where console achievements appear. In combat the HUD's layout says where there
  // is room between the crosshair, the prompt and the panels (ui-combat.mjs).
  toastPlace(combat) {
    const { w, h } = this.view, safe = this.viewSafe, compact = w < 700 || h < 500;
    const room = combat && this.scene.toast;
    if (room) return { cx: room.x, y: room.y, w: room.w, compact };
    // Over a menu it stands on top of the footer, never on its buttons.
    const high = compact ? 64 : 78, y = this.scene.footerTop ? this.scene.footerTop - high - 12 : h - Math.max(16, safe.bottom) - high - (compact ? 18 : 40);
    return { cx: w / 2, y, w: w - safe.left - safe.right, compact };
  }
  point(event) { const r = this.canvas.getBoundingClientRect(); return { x: (event.clientX - r.left) / this.zoom, y: (event.clientY - r.top) / this.zoom, pointerType: event.pointerType, button: event.button, buttons: event.buttons, time: event.timeStamp }; }
  hit(point) {
    if (!this.scene) return null;
    return hitTest(this.scene.hits, point.x, point.y) ?? (() => {
      const pane = this.scene.panes.find(p => inside(p.rect, point.x, point.y));
      return pane ? { id: '@scroll:' + pane.id, kind: 'scroll', pane: pane.id, rect: pane.rect } : null;
    })();
  }
  installInput() {
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    this.canvas.addEventListener('selectstart', e => e.preventDefault());
    this.canvas.addEventListener('pointerdown', e => {
      e.preventDefault(); this.state.showFocus = false; this.state.pad = false;
      const point = this.point(e), item = this.hit(point); if (!item) return;
      if (item.pane) this.kinetic.delete(item.pane);
      if (this.editing && item.id !== this.editing.id) this.closeEditor();
      if (e.pointerType === 'mouse' && e.button === 2 && item.kind !== 'look') return;
      this.canvas.setPointerCapture(e.pointerId);
      this.state.focus = item.id; this.changed = true; this.pointers.down(e.pointerId, item, point);
    });
    this.canvas.addEventListener('pointermove', e => {
      const point = this.point(e); this.pointers.move(e.pointerId, point);
      const item = this.hit(point);
      if (e.pointerType === 'mouse' && this.state.hover !== item?.id) {
        const previous = this.bindings.actions.get(this.state.hover); previous?.dispatchEvent(new Event('pointerleave'));
        this.state.hover = item?.id; this.changed = true;
        this.bindings.actions.get(item?.id)?.dispatchEvent(new Event('pointerenter'));
      }
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) this.canvas.addEventListener(type, e => {
      this.pointers.up(e.pointerId, this.point(e), type !== 'pointerup'); this.changed = true;
    });
    this.canvas.addEventListener('wheel', e => {
      if (this.model?.type === 'combat' && !this.state.popup) { e.preventDefault(); return; }
      e.preventDefault(); const point = this.point(e);
      const pane = this.scene?.panes.find(p => inside(p.rect, point.x, point.y));
      if (pane) { this.kinetic.delete(pane.id); this.scroll(pane.id, e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? pane.rect.h : 1 / this.zoom)); }
    }, { passive: false });
    window.addEventListener('keydown', e => {
      if (document.documentElement.dataset.rebinding) return;
      if (!this.active || (e.target === this.editor && !['Escape', 'Enter', 'Tab'].includes(e.key))) return;
      if (this.model?.type === 'combat' && !this.state.popup && e.key !== 'Tab' && !(this.state.showFocus && ['Enter', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key))) { this.state.showFocus = false; return; }
      this.state.pad = false;
      if (this.model?.slots && !this.state.popup && !e.ctrlKey && !e.altKey && !e.metaKey && ['KeyQ', 'KeyE'].includes(e.code)) {
        e.preventDefault(); e.stopImmediatePropagation(); this.state.showFocus = true;
        if (!e.repeat) this.cycleArmory(this.model.tabs, e.code === 'KeyQ' ? -1 : 1);
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' ', 'Escape', 'Tab', 'PageDown', 'PageUp', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault(); e.stopImmediatePropagation(); this.state.showFocus = true;
      if (this.editing) {
        const original = this.bindings.actions.get(this.editing.action);
        this.closeEditor();
        if (e.key === 'Enter' && original?.form) {
          const submit = original.form.querySelector('button[type="submit"]'); if (submit) this.bindings.activate(this.bindings.id(submit)); this.invalidate(); return;
        }
        if (e.key === 'Escape' || e.key === 'Enter') { this.invalidate(); return; }
      }
      this.key(e.key, e.shiftKey);
    }, { capture: true });
    const clear = () => { this.pointers.clear(); this.kinetic.clear(); this.controls.clear?.(); this.changed = true; };
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
    window.addEventListener('resize', () => this.invalidate());
    window.visualViewport?.addEventListener('resize', () => this.invalidate());
    this.editor.addEventListener('input', () => { if (this.editing) this.bindings.setValue(this.editing.action, this.editor.value); this.invalidate(); });
    this.editor.addEventListener('blur', () => { this.editing = null; this.editor.hidden = true; this.invalidate(); });
  }
  cycleArmory(items, step) {
    const enabled = items.filter(item => !item.disabled);
    const index = enabled.findIndex(item => item.selected);
    this.activate(enabled[(index + step + enabled.length) % enabled.length]);
  }
  activate(item) {
    if (!item || item.disabled) return;
    if (item.id === '@reload-ui') { location.reload(); return; }
    this.state.focus = item.id;
    if (item.id?.startsWith('@view:')) {
      if (this.model.slots && item.id === '@view:build') {
        this.state.focus = this.model.defaultFocus;
        this.pendingReveal = true;
      }
      this.state.pages[this.model.id] = item.id.slice(6); this.state.scroll.body = 0; this.kinetic.clear(); this.invalidate(); return;
    }
    if (item.id === '@close-popup' || item.id === '@cancel-reset') {
      this.state.focus = this.state.popup?.returnFocus ?? this.state.popup?.id;
      this.state.popup = null; this.invalidate(); return;
    }
    if (item.id === '@armory-stats' || item.id === 'dom:armory-reset') {
      const reset = item.id === 'dom:armory-reset';
      this.state.popup = {
        id: item.id, returnFocus: item.returnFocus, label: reset ? item.label + '?' : 'Build stats',
        body: reset ? [
          { kind: 'text', text: 'Restore factory parts and finishes for this item?' },
          { kind: 'button', id: '@cancel-reset', action: '@cancel-reset', text: 'Cancel', primary: true },
          { kind: 'button', id: '@confirm-reset', action: '@confirm-reset', text: 'Restore defaults', tone: 'danger' },
        ] : [this.model.stats].filter(Boolean),
      };
      this.state.focus = reset ? '@cancel-reset' : '@close-popup';
      this.state.scroll.popup = 0; this.invalidate(); return;
    }
    if (item.id === '@confirm-reset') {
      this.state.popup = null; this.state.focus = 'dom:armory-reset';
      this.bindings.activate('dom:armory-reset'); this.invalidate(); return;
    }
    if (item.id?.startsWith('@achievement:')) {
      const id = item.id.slice(13), body = this.model.details?.[id];
      if (body) { this.state.popup = { id: item.id, label: 'Achievement', body }; this.state.scroll.popup = 0; this.invalidate(); }
      return;
    }
    if (item.id === '@report-details') { this.state.popup = { id: '@report-details', label: 'Mission details', body: this.model.reportDetails }; this.invalidate(); return; }
    if (item.id?.startsWith('@option:')) {
      const popup = this.state.popup, option = popup?.options[Number(item.id.slice(8))];
      if (!option || option.disabled) return;
      this.state.popup = null; this.state.focus = popup.id;
      if (option.value?.startsWith?.('@view:')) return this.activate({ id: option.value });
      if (popup.id === '@sidebar' || popup.actionOptions) this.bindings.activate(option.value); else this.bindings.setValue(popup.action, option.value);
    } else if (item.kind === 'choice') {
      this.kinetic.clear();
      this.state.popup = item; this.state.scroll.popup = 0; this.state.focus = '@option:' + Math.max(0, item.options.findIndex(o => o.value === item.value));
    } else if (item.kind === 'field') return this.openEditor(item);
    else if (item.action?.startsWith('game:')) this.controls.tap?.(item.action.slice(5));
    else this.bindings.activate(item.action ?? item.id);
    this.invalidate();
  }
  scroll(id, delta) {
    const pane = this.scene?.panes.find(p => p.id === id); if (!pane) return;
    this.state.scroll[id] = clamp((this.state.scroll[id] ?? 0) + delta, 0, pane.max); this.changed = true;
  }
  reveal(item) {
    const pane = this.scene.panes.find(p => p.id === item.pane); if (!pane) return;
    const top = item.rect.y, bottom = top + item.rect.h;
    if (top < pane.rect.y || item.rect.h > pane.rect.h) this.scroll(pane.id, top - pane.rect.y);
    else if (bottom > pane.rect.y + pane.rect.h) this.scroll(pane.id, bottom - pane.rect.y - pane.rect.h);
  }
  key(key, shift = false) {
    if (!this.scene) return;
    if (key === 'Escape') {
      if (this.state.popup) return this.activate({ id: '@close-popup' });
      if (this.model?.slots && this.state.pages[this.model.id] === 'preview') return this.activate({ id: '@view:build' });
      this.bindings.back(); this.invalidate(); return;
    }
    const hits = this.scene.hits.filter(h => !h.disabled && h.focusable !== false && !['look', 'stick', 'preview'].includes(h.kind));
    let current = hits.find(h => h.id === this.state.focus);
    if (!current) { current = hits.find(h => h.id === this.model?.defaultFocus) ?? hits.find(h => h.primary || h.selected) ?? hits[0]; if (current) this.state.focus = current.id; }
    if (!current) return;
    if (key === 'Enter' || key === ' ') return this.activate(current);
    const direction = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[key];
    if (this.state.popup?.id === '@armory-stats' && direction) {
      this.scroll('popup', direction === 'up' || direction === 'left' ? -88 : 88); return;
    }
    if (current.armory && ['left', 'right'].includes(direction)) {
      return this.cycleArmory(this.model.parts.length ? this.model.parts : this.model.slots, direction === 'left' ? -1 : 1);
    }
    if (current.kind === 'slider' && ['left', 'right'].includes(direction)) {
      this.bindings.setValue(current.action, clamp(Number(current.value) + (direction === 'left' ? -1 : 1) * Number(current.step || 1), current.min, current.max)); this.invalidate(); return;
    }
    if (current.kind === 'choice' && ['left', 'right'].includes(direction)) {
      const options = current.options.filter(o => !o.disabled), i = options.findIndex(o => o.value === current.value);
      const option = options[clamp(i + (direction === 'left' ? -1 : 1), 0, options.length - 1)];
      if (option) { if (current.id === '@sidebar' || current.actionOptions) this.bindings.activate(option.value); else this.bindings.setValue(current.action, option.value); this.invalidate(); }
      return;
    }
    let next;
    if (key === 'Tab') next = hits[(hits.indexOf(current) + (shift ? hits.length - 1 : 1)) % hits.length];
    else if (current.armory && direction) {
      const list = hits.filter(hit => hit.armory);
      const up = direction === 'up';
      next = list[list.indexOf(current) + (up ? -1 : 1)];
      if (!next && up) {
        const group = this.model.parts.length ? this.model.parts : this.model.slots;
        const selected = group.find(o => o.selected)?.id;
        next = hits.find(hit => hit.id === selected || hit.id === '@armory-part') ?? hits.find(hit => hit.id === '@armory-item');
      } else if (!next) next = hits.find(hit => hit.id === 'dom:armory-done');
    }
    else if (direction) next = nextFocus(hits, current.id, direction);
    else if (['PageDown', 'PageUp', 'Home', 'End'].includes(key)) {
      const pane = this.scene.panes.find(p => p.id === current.pane) ?? this.scene.panes[0];
      if (pane) this.scroll(pane.id, key === 'Home' ? -Infinity : key === 'End' ? Infinity : pane.rect.h * (key === 'PageUp' ? -.8 : .8));
    }
    if (next) {
      if (current.armory) this.bindings.actions.get(current.action)?.dispatchEvent(new Event('blur'));
      this.state.focus = next.id; this.reveal(next);
      this.bindings.actions.get(next.action)?.dispatchEvent(new Event('focus'));
    }
    this.changed = true;
  }
  menuGamepad(pad, now) {
    if (!this.active || this.bindings.active()?.id === 'game') return false;
    const direction = Math.max(Math.abs(pad.menuX), Math.abs(pad.menuY)) < .55 ? null : Math.abs(pad.menuX) > Math.abs(pad.menuY) ? (pad.menuX < 0 ? 'ArrowLeft' : 'ArrowRight') : (pad.menuY < 0 ? 'ArrowUp' : 'ArrowDown');
    if (!this.state.showFocus) { this.state.showFocus = true; this.changed = true; }
    this.state.pad = true;
    if (this.model?.slots && !this.state.popup) {
      if (pad.lookX || pad.lookY) {
        this.bindings.actions.get(this.model.preview?.action)?.dispatchEvent(
          new CustomEvent('inspectweapon', { detail: { x: pad.lookX, y: pad.lookY, time: now } }));
      }
      // Standard Gamepad API positions, independent of combat bindings.
      const lb = 1 << 4, rb = 1 << 5, lt = 1 << 6, rt = 1 << 7;
      if (pad.edges & (lb | rb)) this.cycleArmory(this.model.tabs, pad.edges & lb ? -1 : 1);
      else if (pad.edges & (lt | rt)) this.cycleArmory(this.model.slots, pad.edges & lt ? -1 : 1);
      else if (pad.pressed.reload) this.activate({ id: '@armory-stats', returnFocus: this.state.focus });
      else return this.menuDirection(pad, direction, now);
      return true;
    }
    return this.menuDirection(pad, direction, now);
  }
  menuDirection(pad, direction, now) {
    if (pad.pressed.back || pad.pressed.pause) this.key('Escape');
    else if (pad.pressed.confirm) this.key('Enter');
    else if (direction && (direction !== this.padDirection || now >= (this.padRepeat ?? 0))) {
      this.key(direction); this.padRepeat = now + (direction === this.padDirection ? 115 : 330);
    }
    this.padDirection = direction; return true;
  }
  openEditor(item) {
    this.editing = item; this.state.focus = item.id;
    const editor = this.editor, source = this.bindings.actions.get(item.action);
    editor.type = ['email', 'url', 'number', 'tel'].includes(item.inputType) ? item.inputType : 'text';
    editor.value = String(item.value ?? ''); editor.readOnly = !!item.readOnly;
    if (item.maxLength > 0) editor.maxLength = item.maxLength; else editor.removeAttribute('maxlength');
    editor.inputMode = item.inputMode || 'text'; editor.setAttribute('aria-label', item.label ? String(translate(item.label)).replaceAll(VERBATIM, '') : 'Text');
    editor.enterKeyHint = source?.form ? 'go' : 'done'; editor.autocapitalize = source?.autocapitalize || 'off';
    this.placeEditor(item);
    editor.hidden = false; editor.focus({ preventScroll: true });
    if (source?.type === 'url' && source.readOnly) editor.select();
    this.changed = true;
  }
  placeEditor(item) {
    if (!item) return;
    const r = item.rect, view = window.visualViewport, k = this.zoom;
    Object.assign(this.editor.style, { left: r.x * k + (view?.offsetLeft || 0) + 'px', top: (r.y + 24) * k + (view?.offsetTop || 0) + 'px', width: r.w * k + 'px', height: 46 * k + 'px', fontSize: 16 * k + 'px' });
  }
  closeEditor() { if (this.editor && !this.editor.hidden) { this.editor.blur(); this.editor.hidden = true; } this.editing = null; }
  syncAccess() {
    const old = new Map([...this.access.children].map(e => [e.dataset.uiId, e]));
    const live = new Set(), placed = [];
    const titleId = '@screen-title', title = this.state.popup?.label || this.model.title || (this.model.type === 'combat' ? 'Mission HUD' : 'Immune Protocol');
    const entries = [{ id: titleId, kind: 'heading', text: title, rect: { x: 0, y: 0, w: 1, h: 1 } }, ...(this.scene.accessDraw ?? this.scene.draw).filter(item => (item.text || item.label && item.action) && !(item.kind === 'heading' && upper(item.text) === upper(title)) && !['panel', 'image', 'preview', 'path', 'scope', 'reticle', 'look', 'scroll'].includes(item.kind)), ...this.scene.hits.filter(item => ['field', 'slider', 'choice', 'stick'].includes(item.kind))];
    entries.forEach((item, index) => {
      const id = item.id ?? '@text:' + index; if (live.has(id)) return; live.add(id);
      const interactive = !!item.action || ['field', 'slider', 'choice', 'stick'].includes(item.kind);
      const tag = item.kind === 'slider' ? 'input' : interactive ? 'button' : item.kind === 'heading' ? 'h2' : 'p';
      let el = old.get(id);
      if (!el || el.tagName.toLowerCase() !== tag) { el?.remove(); el = document.createElement(tag); el.dataset.uiId = id; this.access.append(el); }
      placed.push(el);
      const value = item.kind === 'choice' ? item.options?.find(option => option.value === item.value)?.text ?? item.text : item.kind === 'field' ? item.value && verbatim(item.value) : item.kind === 'slider' ? item.value : item.detail;
      const label = [...new Set([item.label || item.text, value, item.record, item.grade && 'Best grade ' + item.grade].filter(v => v != null && v !== '').map(v => String(translate(v)).replaceAll(VERBATIM, '')))].join(': ');
      if (el.textContent !== label && tag !== 'input') el.textContent = label;
      el.setAttribute('aria-label', label || item.id || 'Control');
      if (interactive) {
        el.disabled = !!item.disabled;
        el.onclick = () => { const fresh = this.scene.hits.find(h => h.id === item.id); if (fresh) { this.reveal(fresh); if (fresh.kind === 'hold') { this.controls.hold?.(fresh.action.slice(5), true); this.controls.hold?.(fresh.action.slice(5), false); } else this.activate(fresh); } };
        el.onfocus = () => { this.state.focus = item.id; this.state.showFocus = true; const fresh = this.scene.hits.find(h => h.id === item.id); if (fresh) this.reveal(fresh); this.changed = true; };
        if (tag === 'input') { el.type = 'range'; el.min = item.min; el.max = item.max; el.step = item.step; el.value = item.value; el.oninput = () => { this.bindings.setValue(item.action, el.value); this.invalidate(); }; }
        else el.type = 'button';
        if (item.selected != null) el.setAttribute('aria-pressed', String(item.selected));
        if (item.expanded != null) el.setAttribute('aria-expanded', String(item.expanded));
      }
      Object.assign(el.style, { left: item.rect.x * this.zoom + 'px', top: item.rect.y * this.zoom + 'px', width: Math.max(1, item.rect.w * this.zoom) + 'px', height: Math.max(1, item.rect.h * this.zoom) + 'px' });
    });
    for (const [id, el] of old) if (!live.has(id)) el.remove();
    // Read in the order they are drawn: one kept from the screen before may stand anywhere.
    putInOrder(this.access, placed, document.activeElement);
  }
}
export const gameUi = new GameUi();
