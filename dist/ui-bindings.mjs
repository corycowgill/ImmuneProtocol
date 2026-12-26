import { uiFrame } from './ui-media.mjs';
import { FIELD_UPGRADES } from './loadouts.mjs';
import { hudFeed } from './hud-feed.mjs';
import { missionReport, session } from './session.mjs';
import { translate, verbatim } from './i18n.mjs';

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const hash = text => { let n = 2166136261; for (const c of text) n = Math.imul(n ^ c.charCodeAt(0), 16777619); return (n >>> 0).toString(36); };
const grid = (children, minColumn = 165, maxColumns = 4) => ({ kind: 'grid', children: children.filter(Boolean), minColumn, maxColumns });
const heading = text => ({ kind: 'heading', text, size: 20 });

const TOUCH_CONTROLS = ['swap', 'turret', 'reload', 'repair', 'jump', 'dash', 'melee', 'grenade', 'stun', 'crouch'];

// Browser compatibility adapter for the existing game controllers. It translates
// their semantic state/actions into plain UI models, never copies DOM layout or
// screenshots. The canvas renderer and layouts have no dependency on this adapter.
export class BrowserUiBindings {
  constructor(doc = document) { this.doc = doc; this.actions = new Map(); this.resources = new Map(); this.dialogs = []; this.error = ''; }
  get(id) { return this.doc.getElementById(id); }
  shown(el) {
    return !!el && !el.closest('[hidden]') && getComputedStyle(el).display !== 'none';
  }
  text(el) { return el ? clean(el.innerText || el.textContent) : ''; }
  value(id) { return this.text(this.get(id)); }
  // A squad member's line in the lobby. The callsign stays as typed; the words round it are translated.
  squadLine(row, suit = true) {
    const parts = [suit && row.querySelector('em'), row.querySelector('span')].filter(Boolean).map(el => translate(clean(el.textContent)));
    return verbatim([row.dataset.name + (row.dataset.you ? ' ' + translate('(you)') : ''), ...parts].join(' · '));
  }
  // The invite field, with the room's code beside its name.
  invite() {
    const field = this.control(this.get('coop-link'));
    return field && { ...field, label: verbatim(translate('Invite link') + ' ' + this.value('coop-room-code')) };
  }
  id(el) {
    const parent = el.parentElement?.closest('[id]')?.id ?? 'screen';
    const data = [...Object.entries(el.dataset)].filter(([k]) => !['uiAction', 'gamepadFocus'].includes(k)).map(([k, v]) => k + ':' + v).join('/');
    const title = el.querySelector('strong,summary')?.textContent ?? el.getAttribute('aria-label') ?? el.textContent;
    const id = 'dom:' + (el.id || parent + ':' + hash(el.tagName + data + clean(title)));
    this.actions.set(id, el); return id;
  }
  resource(el) {
    if (!el) return null;
    const key = 'media:' + (el.id || el.getAttribute('data-guide-viewer') != null && 'guide-viewer' || el.src || this.id(el));
    this.resources.set(key, el); return key;
  }
  resolve(key) { const source = this.resources.get(key); return source?.tagName === 'CANVAS' ? uiFrame(source) : source; }
  control(el) {
    if (!this.shown(el)) return null;
    const id = this.id(el), tag = el.tagName;
    const label = el.getAttribute('aria-label') || this.text(el.labels?.[0]) || el.name || el.id;
    const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true';
    const states = ['aria-pressed', 'aria-checked', 'aria-selected'];
    const base = { id, action: id, disabled, selected: states.some(a => el.hasAttribute(a)) ? states.some(a => el.getAttribute(a) === 'true') : undefined };
    if (tag === 'INPUT') {
      if (el.type === 'range') return { ...base, kind: 'slider', label, value: Number(el.value), min: Number(el.min || 0), max: Number(el.max || 100), step: Number(el.step || 1), display: this.value(el.id + '-value') || el.value };
      if (['checkbox', 'radio'].includes(el.type)) return { ...base, kind: 'button', text: label, selected: el.checked };
      return { ...base, kind: 'field', label, value: el.value, placeholder: el.placeholder, readOnly: el.readOnly, maxLength: el.maxLength, inputMode: el.inputMode, inputType: el.type };
    }
    if (tag === 'SELECT') return { ...base, kind: 'choice', label, value: el.value, options: [...el.options].filter(o => !o.hidden).map(o => ({ value: o.value, text: o.text, disabled: o.disabled })) };
    if (tag === 'SUMMARY') return { ...base, kind: 'button', text: this.text(el), expanded: el.parentElement.open };
    const title = el.querySelector('strong');
    const all = this.text(el), main = this.text(title) || all || label;
    const detail = el.classList.contains('gs-option')
      ? [...el.querySelectorAll('.gs-option-kind,small,li,em')].map(node => this.text(node)).filter(Boolean).join('  ·  ')
      : FIELD_UPGRADES[el.dataset.upgrade]?.shortDescription ?? (title ? clean(all.replace(main, '')) : '');
    const image = el.querySelector('img');
    if (el.classList.contains('coop-suit')) return { ...base, kind: 'button', variant: 'operator', text: main, detail: this.text(el.querySelector('small')), src: this.resource(image), height: 178, label };
    // Armory part cards show their picture at 96 x 56 on a framed slate tile.
    const part = image && el.classList.contains('gs-part') ? { thumbnail: 96, thumbHeight: 56 } : {};
    return { ...base, ...part, kind: 'button', text: main, detail, swatch: el.querySelector('.gs-swatch')?.style.getPropertyValue('--swatch'), src: image ? this.resource(image) : null, primary: el.classList.contains('primary') || el.classList.contains('menu-campaign'), label: el.getAttribute('aria-label') || main, href: el.href };
  }
  block(el, excluded = new Set()) {
    if (!el || excluded.has(el) || !this.shown(el)) return null;
    const tag = el.tagName;
    if (['SCRIPT', 'STYLE', 'SVG', 'USE', 'BR', 'OUTPUT'].includes(tag) || (el.getAttribute('aria-hidden') === 'true' && !['IMG', 'CANVAS'].includes(tag))) return null;
    if (['BUTTON', 'A', 'SELECT', 'INPUT', 'SUMMARY'].includes(tag)) return this.control(el);
    if (tag === 'IMG' || tag === 'CANVAS') {
      const preview = tag === 'CANVAS' && (el.hasAttribute('data-guide-viewer') || !!el.closest('#armory-preview'));
      return { kind: preview ? 'preview' : 'image', src: this.resource(el), ...(preview ? { id: this.id(el), action: this.id(el) } : {}), height: 210 };
    }
    if (tag === 'LABEL' && el.querySelector('input,select')) return this.control(el.querySelector('input,select'));
    if (tag === 'LABEL' && el.htmlFor) return null;
    if (el.id === 'deploy-threats') return grid([...el.children].map(child => ({ kind: 'icon-label', text: this.text(child), src: this.resource(child.querySelector('img')) })), 170, 4);
    if (el.id === 'deploy-difficulty') return { kind: 'stack', children: [heading('Difficulty'), grid(this.controls('button', el).map(item => ({ ...item, variant: 'tab', height: 44 })), 90, 3), { kind: 'text', text: this.text(el.querySelector('.difficulty-detail p')), size: 13 },
      // What it changes, a line each.
      { kind: 'stack', gap: 3, children: [...el.querySelectorAll('.difficulty-detail li')].map(item => ({ kind: 'text', text: this.text(item), size: 12, color: '#a8b7bf' })) }] };
    if (el.id === 'deploy-intel') {
      // The hazard has a line of its own; a figure's small print goes under it.
      const rows = [...el.children], hazard = rows.find(row => row.dataset.term === 'Hazard');
      const value = row => clean([...row.querySelector('dd').childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join(' '));
      const stats = rows.filter(row => row !== hazard).map(row => ({ kind: 'stat', text: this.text(row.querySelector('dt')), detail: value(row), note: this.text(row.querySelector('small')) }));
      const title = hazard ? value(hazard) : '';
      return { kind: 'stack', children: [grid(stats, 120, 2), ...(hazard ? [heading('Hazard / ' + title), { kind: 'text', text: this.text(hazard.querySelector('small')), size: 14 }] : [])] };
    }
    if (tag === 'DETAILS') {
      const summary = el.querySelector('summary'), control = this.control(summary);
      return { kind: 'stack', children: [control, ...(el.open ? [...el.children].filter(c => c !== summary).map(c => this.block(c, excluded)).filter(Boolean) : [])] };
    }
    if (tag === 'PROGRESS' || el.getAttribute('role') === 'meter') return { kind: 'meter', text: el.getAttribute('aria-label') ?? '', value: el.value ?? Number(el.getAttribute('aria-valuenow')), max: el.max ?? Number(el.getAttribute('aria-valuemax') || 100) };
    if (/^H[1-6]$/.test(tag) || tag === 'LEGEND') return heading(this.text(el));
    if (tag === 'DL') {
      if (el.classList.contains('controls-list')) return { kind: 'stack', children: [...el.children].map(row => ({ kind: 'keyrow', text: this.text(row.querySelector('dt')), detail: clean([...row.querySelector('dd').childNodes].map(n => n.nodeName === 'KBD' ? ' ' + n.textContent + ' ' : n.textContent).join('')), keys: [...row.querySelector('dd').childNodes].map(n => n.nodeName !== 'KBD' ? { text: clean(n.textContent) } : n.dataset.icon ? { icon: n.dataset.icon } : { key: clean(n.textContent) }).filter(part => part.icon || part.key || part.text) })) };
      const children = [...el.children], stats = [];
      for (let i = 0; i < children.length; i++) {
        const child = children[i]; if (!this.shown(child)) continue;
        if (child.tagName === 'DT' && children[i + 1]?.tagName === 'DD') { stats.push({ kind: 'stat', text: this.text(child), detail: this.text(children[++i]) }); continue; }
        const dt = child.querySelector('dt'), dd = child.querySelector('dd');
        // Armory rows carry their bar: the current fill, the previewed change and whether it is better.
        const bar = child.querySelector('.gs-bar-fill'), delta = child.querySelector('.gs-bar-delta');
        // A name's small print (a mission's tissues, a player's kills) goes under the figure, not on the name's one line.
        const small = dt?.querySelector('small.campaign-node-detail'), name = small && clean([...dt.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join(' '));
        if (dt && dd) stats.push({ kind: 'stat', text: name || this.text(dt), detail: this.text(dd), ...(name ? { note: this.text(small) } : {}),
          ...(bar ? { bar: parseFloat(bar.style.width) / 100 || 0, delta: parseFloat(delta?.style.width) / 100 || 0, change: child.dataset.change ?? 'none' } : {}) });
        else { const block = this.block(child, excluded); if (block) stats.push(block); }
      }
      // Terms explained in sentences read as entries, not as figures.
      if (stats.some(stat => stat.kind === 'stat' && String(stat.detail).length > 60)) return grid(stats.map(stat => ({ kind: 'stack', gap: 4, children: [{ kind: 'text', text: stat.text, size: 16, weight: 700, color: '#c8f794' }, { kind: 'text', text: stat.detail, size: 14 }] })), 300, 2);
      // Three short figures stay on one row, down to a phone's width.
      return grid(stats, stats.length === 3 && stats.every(stat => String(stat.detail ?? '').length < 9) ? 92 : 150, 3);
    }
    if (el.dataset.state && el.closest('.coop-bay-roster')) return { kind: 'text', text: this.squadLine(el), size: 14 };
    if (['P', 'LI', 'SMALL', 'DT', 'DD', 'STRONG', 'EM'].includes(tag) && !el.querySelector('button,input,select,canvas,img,dl,ul,ol')) return !this.text(el) ? null : { kind: 'text', text: this.text(el), size: tag === 'SMALL' ? 12 : 14, color: tag === 'SMALL' ? '#c4b6ad' : undefined };
    const children = [...el.children].map(c => this.block(c, excluded)).filter(Boolean);
    if (!children.length) return !el.children.length && this.text(el) ? { kind: 'text', text: this.text(el), size: 14 } : null;
    if (el.classList.contains('coop-suit-options')) return grid(children, 140, 2);
    // Mode and difficulty fit a row; the six arenas take two columns so their names fit.
    if (el.classList.contains('coop-rule-options')) {
      const long = children.length > 3;
      return grid(children.map(child => ({ ...child, ...(child.detail ? { least: 72 } : { height: long ? 64 : 44 }) })), long ? 150 : 100, long ? 2 : 3);
    }
    const group = !['rows', 'weapons'].includes(el.dataset.layout) && (el.getAttribute('role') === 'tablist' || el.getAttribute('role') === 'radiogroup' || /options|choice|mission-list|roster|loadout-row|threats|difficulty-picker/.test(el.className ?? ''));
    return group ? grid(children, el.getAttribute('role') === 'tablist' ? 110 : 175, 4) : { kind: 'stack', children };
  }
  blocks(el, excluded = new Set()) { return [...(el?.children ?? [])].map(c => this.block(c, excluded)).filter(Boolean); }
  controls(selector, root = this.doc) { return [...root.querySelectorAll(selector)].map(e => this.control(e)).filter(Boolean); }
  installDialogs(onChange) {
    const bindings = this, proto = this.doc.defaultView.HTMLDialogElement.prototype;
    const nativeClose = proto.close;
    this.restoreDialogs = () => { proto.showModal = originalShow; proto.close = nativeClose; };
    const originalShow = proto.showModal;
    // Visual/modal ownership is in UiCore. Keep controller close/cancel events and
    // semantic HTML available without opening browser top-layer dialogs above it.
    proto.showModal = function() {
      if (this.open) return;
      this.open = true;
      bindings.dialogs = bindings.dialogs.filter(d => d !== this); bindings.dialogs.push(this);
      onChange();
    };
    proto.close = function(value) {
      if (!this.open) return;
      nativeClose.call(this, value);
      bindings.dialogs = bindings.dialogs.filter(d => d !== this);
      onChange();
    };
    for (const form of this.doc.forms) form.noValidate = true;
  }
  active() {
    const intro = this.get('studio-intro'); if (intro?.open) return intro;
    if (this.shown(this.get('startup-load'))) return this.get('startup-load');
    return [...this.dialogs].reverse().find(d => d.open) ?? [...this.doc.querySelectorAll('dialog[open]')].at(-1) ?? (this.shown(this.get('game')) ? this.get('game') : this.get('menu'));
  }
  back() {
    const root = this.active();
    if (root?.tagName === 'DIALOG') { if (root.dispatchEvent(new Event('cancel', { cancelable: true }))) root.close(); }
  }
  activate(id) {
    if (id === '@back') return this.back();
    if (id === 'intro:skip') return this.get('studio-intro').close();
    if (id === 'briefing:skip') return this.get('campaign-briefing').close();
    if (id === 'loading:retry') return this.get('startup-retry').click();
    const el = this.actions.get(id); if (!el || !this.shown(el) || el.disabled) return;
    this.error = '';
    if (el.tagName === 'SUMMARY') { el.parentElement.open = !el.parentElement.open; return; }
    if (el.type === 'submit' && el.form) {
      const invalid = [...el.form.elements].find(e => e.validity && !e.validity.valid);
      if (invalid) { this.error = invalid.validationMessage; return; }
    }
    el.click();
  }
  setValue(id, value) {
    const el = this.actions.get(id); if (!el || el.disabled || el.readOnly) return;
    el.value = value; this.error = '';
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  snapshot() {
    const root = this.active(); if (!root) return null;
    const id = root.id;
    if (id === 'studio-intro') return { id, type: 'intro', src: this.resource(root.querySelector('canvas')) };
    if (id === 'campaign-briefing') return { id, type: 'intro', film: true, skip: 'briefing:skip', skipLabel: 'Skip briefing' };
    if (id === 'startup-load') return { id, type: 'loading', background: 'assets/loading-patrol.webp', title: this.value('loading-title'), detail: this.value('loading-detail'), eyebrow: this.value('loading-mode'), progress: Number(this.get('startup-progress').value), quote: this.value('loading-quote'), status: this.value('startup-status'), failed: this.shown(this.get('startup-retry')) };
    if (id === 'game') return this.combat(root);
    if (id === 'menu') return { id, type: 'menu', brand: this.control(root.querySelector('.brand')), notices: ['menu-error', 'controller-audio-hint'].map(key => this.shown(this.get(key)) ? this.value(key) : '').filter(Boolean), detail: this.text(root.querySelector('.summary')), buttons: this.controls('.menu-navigation button', root), mute: this.control(root.querySelector('[data-mute]')), settings: this.control(root.querySelector('[data-settings]')), profile: this.get('profile-open') ? { ...this.control(this.get('profile-open')), ...this.profileModel?.chip() } : null, operator: { progress: this.value('operator-progress-value'), best: this.value('operator-best'), difficulty: this.value('operator-difficulty'), primary: this.value('operator-primary'), secondary: this.value('operator-secondary') }, status: [] };
    const model = { id, type: 'dialog', canBack: id !== 'extraction-dialog', background: this.shown(this.get('game')) ? false : 'assets/hero.webp', title: this.text(root.querySelector('h2')) || 'Immune Protocol', kicker: this.text(root.querySelector('.eyebrow,#deploy-mode')), body: [], footer: [] };
    const footerSelectors = {
      'armory-dialog': '#armory-reset,#armory-done', 'mission-dialog': '#deploy-armory,#deploy-practice',
      'pause-dialog': '.pause-actions button', 'settings-dialog': '#settings-close',
      'manual-dialog': '.manual-actions button', 'guide-dialog': '', 'achievements-dialog': '.achievements-actions button',
      'coop-dialog': '#coop-leave,#coop-customize,#coop-ready',
      'extraction-dialog': '#extract-now,#stay-overtime',
      'result-dialog': '#continue-mission,#replay,#restart-from-start,#result-armory,#return-menu',
      'new-campaign-dialog': 'button', 'profile-delete-dialog': 'button', 'profiles-dialog': '#profile-done',
    };
    const footerEls = footerSelectors[id] ? [...root.querySelectorAll(footerSelectors[id])].filter(e => this.shown(e)) : [];
    model.footer = footerEls.map(e => this.control(e));
    if (['manual-dialog', 'achievements-dialog'].includes(id) && model.background === false) model.footer = model.footer.map(item => ({ ...item, text: 'Back to pause', label: 'Back to pause' }));
    const excluded = new Set([...footerEls, root.querySelector('h2'), root.querySelector('.eyebrow,#deploy-mode'), ...root.querySelectorAll('.close-dialog,.deploy-back,#coop-close')].filter(Boolean));
    if (id === 'armory-dialog') {
      model.tabs = this.controls('#armory-modes button');
      model.mode = root.dataset.mode;
      const loadout = model.mode === 'weapons';
      model.slots = this.controls(loadout ? '#armory-subtabs button' : '#armory-items button').map(control => {
        const { slotLabel, carried } = this.actions.get(control.action).dataset;
        return { ...control, text: slotLabel, detail: carried, label: slotLabel + ' · ' + carried };
      });
      model.parts = loadout ? [] : this.controls('#armory-subtabs button');
      model.contextKey = [model.mode, root.dataset.editing, model.parts.find(p => p.selected)?.id].join('/');
      model.options = this.controls('#armory-options button');
      model.defaultFocus = (model.options.find(o => o.selected) ?? model.options.find(o => !o.disabled))?.id;
      const viewer = this.get('armory-preview'), canvas = viewer.querySelector('canvas');
      if (canvas) model.preview = { kind: 'preview', id: this.id(viewer), action: this.id(viewer), src: this.resource(canvas) };
      model.stats = this.block(this.get('armory-stats'));
      model.notice = this.block(this.get('coop-armory-status'));
      model.body = [];
    } else if (id === 'mission-dialog') {
      model.defaultFocus = this.id(this.get('deploy-practice'));
      model.sidebar = this.controls('#mission-gallery button').map(item => {
        const card = this.actions.get(item.action), part = name => this.text(card.querySelector('.mission-' + name));
        const number = part('index'), name = part('card-title');
        // A locked operation says under its name how to open it, an endless one the best run there.
        return { ...item, text: name || item.text, label: name || item.label, badge: /^\d+$/.test(number) ? number : undefined,
          detail: item.disabled ? part('brief') : '', record: root.dataset.mode === 'endless' ? part('status') : '', grade: card.dataset.grade };
      });
      model.selection = model.sidebar.find(b => b.selected)?.text;
      model.body = [this.block(this.get('deploy-hero-art')), heading(this.value('mission-preview-title')), { kind: 'text', text: this.value('mission-preview-detail'), size: 14 }, this.block(this.get('deploy-intel')), heading('Expected pathogens'), this.block(this.get('deploy-threats')), this.block(this.get('deploy-difficulty')), heading(this.value('deploy-upgrade-title')), this.block(this.get('deploy-upgrades')), this.block(this.get('deploy-loadout'))].filter(Boolean);
      model.notice = this.block(this.get('mission-error'));
      model.briefing = model.body.slice(0, 6);
      model.configuration = [...model.body.slice(6, 9), this.block(this.get('practice-loadout-detail')), ...model.body.slice(9)].filter(Boolean);
    } else if (id === 'guide-dialog') {
      model.sidebar = this.controls('[data-guide-list] button');
      model.defaultFocus = model.sidebar.find(tab => tab.selected)?.id;
      model.selection = model.sidebar.find(b => b.selected)?.text;
      model.body = [this.block(root.querySelector('[data-guide-viewer]')), this.control(root.querySelector('[data-guide-provoke]')), this.block(root.querySelector('[data-guide-detail]'))].filter(Boolean);
      model.specimen = model.body.slice(0, 2);
      const detail = root.querySelector('[data-guide-detail]'), counterplay = detail.querySelector('.guide-tactics');
      const intelligence = this.blocks(detail, new Set([counterplay]));
      model.intel = [...intelligence.slice(0, 1), ...(counterplay ? [heading('Countermeasures'), this.block(counterplay)] : []), ...intelligence.slice(1)];
      for (const node of model.intel) if (node.kind === 'grid') { node.minColumn = 105; node.maxColumns = 3; }
    } else if (id === 'coop-dialog' && root.dataset.offline === 'true') {
      // No game server: a designed empty state instead of a lone status line.
      model.contextKey = 'offline';
      model.body = [
        { kind: 'heading', text: 'Squad link offline', size: 34 },
        this.block(this.get('coop-status')),
        // A page that is only out of date needs no server of its own.
        ...(root.dataset.newer === 'true' ? [] : [{ kind: 'text', text: 'Online co-op runs through the Immune Protocol game server, and this copy of the game was opened without one. Up to three operators can defend the host together once it is running.', size: 15, color: '#a8b7bf' },
        { kind: 'text', text: 'Play online: open the hosted co-op build, or start a local server with npm run serve:coop and open the address it prints.', size: 13, color: '#8fe4dd' }]),
      ].filter(Boolean);
    } else if (id === 'coop-dialog' && !this.shown(this.get('coop-entry')) && !this.shown(this.get('coop-lobby'))) {
      // Still looking for the server, or waking it: neither a room nor a form yet.
      model.contextKey = 'search';
      model.body = [this.block(this.get('coop-intro')), this.block(this.get('coop-status'))].filter(Boolean);
    } else if (id === 'coop-dialog' && this.shown(this.get('coop-entry'))) {
      model.contextKey = 'entry';
      model.body = [this.block(this.get('coop-intro')), grid([this.control(this.get('coop-name')), this.control(this.get('coop-code'))], 280, 2), grid([this.control(this.get('coop-create')), this.control(this.get('coop-join')?.querySelector('button'))], 200, 2), this.block(this.get('coop-status'))].filter(Boolean);
    } else if (id === 'coop-dialog') {
      model.contextKey = 'room:' + this.value('coop-room-code');
      model.kicker = 'ROOM ' + this.value('coop-room-code');
      model.left = [this.block(root.querySelector('.coop-bay canvas')), this.block(root.querySelector('.coop-bay-roster')), this.invite()].filter(Boolean);
      model.squadText = [...root.querySelectorAll('.coop-bay-roster li:not(.coop-bay-empty)')].map(row => this.squadLine(row, false)).join('\n');
      model.body = [this.block(root.querySelector('.coop-rules')), this.block(root.querySelector('.coop-suits')), this.block(this.get('coop-status'))].filter(Boolean);
      const copy = this.control(this.get('coop-copy')); if (copy) model.footer.unshift(copy);
      // The squad lobby: the lab fills the screen, with a name plate under each seat.
      const rows = [...root.querySelectorAll('.coop-bay-roster li')];
      const filled = rows.filter(row => row.dataset.state);
      model.lobby = {
        preview: this.block(root.querySelector('.coop-bay canvas')),
        rules: this.block(root.querySelector('.coop-rules')),
        suits: this.block(root.querySelector('.coop-suits')),
        status: this.value('coop-status'),
        invite: this.invite(),
        ready: filled.filter(row => row.dataset.state === 'ready').length + ' / ' + filled.length,
        squad: rows.map(row => row.dataset.state
          ? { name: row.dataset.name, suit: row.dataset.suit, state: row.dataset.state, you: row.dataset.you === 'true', host: row.dataset.host === 'true', accent: row.style.getPropertyValue('--suit').trim() }
          : { empty: true, name: this.text(row) }),
      };
    } else if (id === 'settings-dialog') {
      model.defaultFocus = this.id(this.get('look-sensitivity'));
      const mute = root.querySelector('[data-mute]'), muted = mute?.getAttribute('aria-pressed') === 'true';
      // An action ("Mute all" / "Unmute all") with its icon rather than a checked state.
      if (this.shown(mute)) model.footer.unshift({ ...this.control(mute), text: this.value('audio-setting-state') || (muted ? 'Unmute all' : 'Mute all'), icon: muted ? 'volume' : 'muted', selected: undefined });
      // Every group heading and option row in the dialog, in order (game-settings.mjs adds most rows).
      model.settingsGroups = [];
      for (const node of root.querySelector('.settings-list').children) {
        if (node.matches('h3.settings-group')) model.settingsGroups.push({ text: this.text(node), nodes: [] });
        else if (model.settingsGroups.length && this.shown(node)) {
          const items = node.matches('.setting-row')
            ? [...node.querySelectorAll('input,select,button:not([data-mute]),small')].map(el => el.tagName === 'SMALL' ? this.block(el) : this.control(el))
            : [this.block(node)];
          model.settingsGroups.at(-1).nodes.push(...items.filter(Boolean));
        }
      }
      model.body = [grid(model.settingsGroups.flatMap(group => group.nodes.filter(node => node.kind !== 'text')), 280, 2)];
    } else if (id === 'manual-dialog') {
      const controls = [...root.querySelector('.manual-controls').children].filter(el => el.tagName === 'DETAILS'), tactics = [...root.querySelector('.manual-tactics').children].filter(el => el.tagName === 'DETAILS');
      model.views = [{ id: 'controls', text: 'Controls', body: controls.map(el => this.block(el)) }, { id: 'tactics', text: 'Tactics', body: tactics.slice(0, 2).map(el => this.block(el)) }, { id: 'operations', text: 'Operations', body: tactics.slice(2).map(el => this.block(el)) }];
      model.body = model.views[0].body;
    } else if (id === 'profiles-dialog') {
      // Operator cards and emblems come from the profile store; the callsign is the real input, so
      // the platform keyboard edits it.
      const active = this.profileModel?.chip();
      model.contextKey = 'profile:' + (active?.profileId ?? '') + ':' + (active?.name ?? '');
      model.defaultFocus = this.id(root.querySelector('[data-profile-id][aria-checked="true"]') ?? this.get('profile-done'));
      model.left = [{ kind: 'section', text: 'Operators on this device' },
        ...[...root.querySelectorAll('[data-profile-id]')].map(el => ({ ...this.control(el), ...this.profileModel?.card(el.dataset.profileId), kind: 'profile-card', height: 96 })),
        this.control(this.get('profile-new')), this.control(this.get('profile-import'))].filter(Boolean);
      const note = this.value('profile-name-note');
      // Language first; each field carries its own label.
      model.body = [{ kind: 'section', text: 'Active operator' },
        this.control(this.get('profile-language')), this.control(this.get('profile-name')),
        ...(note ? [{ kind: 'text', text: note, size: 13, color: /already|needs|not an|newer|could not|Delete one|no saved/.test(note) ? '#ff977d' : '#a8b7bf' }] : []),
        { kind: 'section', text: 'Emblem' },
        grid([...root.querySelectorAll('[data-emblem]')].map(el => ({ ...this.control(el), detail: el.title, kind: 'emblem', color: active?.color, height: 92 })), 82, 7),
        { kind: 'section', text: 'Suit' },
        grid([...root.querySelectorAll('#profile-suits [data-suit]')].map(el => ({ ...this.control(el), kind: 'emblem', color: active?.color, height: 92 })), 82, 4),
        { kind: 'section', text: 'Camera view' }, this.control(this.get('profile-view')),
        { kind: 'section', text: 'Save data' }, this.control(this.get('profile-export')),
        ...(this.shown(this.get('profile-delete')) ? [{ ...this.control(this.get('profile-delete')), tone: 'danger' }] : []),
      ].filter(Boolean);
    } else if (id === 'profile-delete-dialog') {
      model.body = [this.block(this.get('profile-delete-detail'))].filter(Boolean);
      model.defaultFocus = model.footer[0]?.id;
    } else if (id === 'achievements-dialog') {
      // Built from the achievement record rather than the DOM: cards, art and progress bars.
      const screen = this.achievementModel?.() ?? { views: [], details: {} };
      model.views = screen.views;
      model.details = screen.details;
      model.body = screen.views[0]?.body ?? [];
      model.contextKey = screen.summary ? screen.summary.earned + ':' + screen.summary.points : '';
    } else if (id === 'pause-dialog') {
      model.body = this.blocks(root.querySelector('.pause-info'), new Set([...root.querySelectorAll('h2,.eyebrow')]));
      if (hudFeed.nodes.length) model.body.push(heading('Tissue nodes'), grid(hudFeed.nodes.map(node => ({ kind: 'node', text: node.name, detail: node.value + '%', note: node.state, tone: node.tone, value: node.value, color: node.color, size: 13, height: 32 })), 170, 3));
      model.pauseActions = model.footer.map(item => ({ ...item, tone: item.id === 'dom:quit' ? 'danger' : undefined }));
      model.footer = [];
      model.defaultFocus = this.id(this.get('resume'));
    } else if (id === 'language-dialog') {
      // Every language in its own script; a choice is required, so there is no way back.
      model.canBack = false;
      model.title = this.text(root.querySelector('h2'));
      model.body = [{ kind: 'text', text: this.value('language-note'), size: 14, color: '#a8b7bf' },
        grid(this.controls('#language-options button', root), 190, 2)];
      model.defaultFocus = this.id(root.querySelector('[data-language][aria-checked="true"]') ?? root.querySelector('[data-language]'));
    } else if (id === 'models-dialog') {
      // Settings > Tools > View models (model-viewer.mjs): a picker, the live stage, the clips.
      model.title = this.text(root.querySelector('h2'));
      const stage = this.block(this.get('models-canvas'));
      model.body = [this.control(this.get('models-pick')), stage && { ...stage, height: 380, cover: true },
        { kind: 'text', text: this.value('models-info'), size: 13, color: '#a8b7bf' },
        heading('Animations'), grid(this.controls('#models-anims [data-clip]', root).map(item => ({ ...item, height: 44 })), 130, 6),
        grid([this.control(this.get('models-speed')), this.control(this.get('models-pause'))], 200, 2)].filter(Boolean);
      model.defaultFocus = this.id(this.get('models-pick'));
    } else if (id === 'view-dialog') {
      // First or third person, each as a large screenshot card (view-choice.mjs). At operator setup
      // the choice is required, so there is no way back.
      const required = root.dataset.required === 'true';
      model.canBack = !required;
      model.title = this.text(root.querySelector('h2'));
      model.body = [{ kind: 'text', text: this.value('view-note'), size: 14, color: '#a8b7bf' },
        grid([...root.querySelectorAll('#view-options [data-view]')].map(el => ({ ...this.control(el), kind: 'view-card',
          src: this.resource(el.querySelector('img')), text: this.text(el.querySelector('strong')), detail: this.text(el.querySelector('span')), height: 330 })), 300, 2)];
      model.defaultFocus = this.id(root.querySelector('[data-view][aria-checked="true"]') ?? root.querySelector('[data-view]'));
    } else if (id === 'new-campaign-dialog') {
      model.body = [this.block(this.get('new-campaign-detail'))].filter(Boolean);
      model.defaultFocus = model.footer[0]?.id;
    } else model.body = this.blocks(root, excluded);
    if (id === 'result-dialog') {
      // The title says how it went in colour, beside the place it happened.
      model.tone = session.sim?.phase === 'won' ? 'good' : 'bad';
      const art = this.doc.querySelector(`[data-deploy-area="${session.sim?.area}"] img`);
      if (art) model.left = [{ kind: 'image', src: this.resource(art) }];
      // The verdict (mission-report.mjs): how well it was won, or what it was lost to.
      const { grade, downfall } = missionReport;
      if (grade && !this.shown(this.get('campaign-report'))) model.grade = grade;
      if (downfall) {
        model.downfall = downfall;
        if (downfall.src) model.left = [{ kind: 'image', src: downfall.src, portrait: true }];
      }
    }
    if (id === 'result-dialog' && this.shown(this.get('campaign-reward'))) {
      const metrics = this.block(this.get('result-stats'))?.children ?? [];
      model.report = { summary: metrics.map(item => ({ ...item, kind: 'keyrow', label: item.text, text: /tissue average/i.test(item.text) ? 'Tissue' : item.text.charAt(0) + item.text.slice(1).toLowerCase() })), options: this.controls('#campaign-reward [data-upgrade]'), label: 'Choose a field upgrade' };
      model.reportDetails = this.blocks(root, new Set([...excluded, this.get('campaign-reward')]));
    } else if (id === 'extraction-dialog') {
      const metrics = this.block(root.querySelector('.extraction-stats'))?.children ?? [];
      model.report = { summary: metrics.map(item => ({ ...item, kind: 'keyrow', label: item.text, text: item.text.replace(/tissue average/i, 'Tissue').replace(/suit integrity/i, 'Suit').replace(/loaded \/ reserve/i, 'Ammo') })), forecast: [heading('Overtime / ' + this.value('extraction-bonus')), { kind: 'text', text: this.value('extraction-detail'), size: 14 }, { kind: 'text', text: this.text(root.querySelector('.overtime-forecast p')), size: 14 }] };
      model.reportDetails = this.blocks(root, excluded);
    }
    if (this.error) model.body.unshift({ kind: 'text', text: this.error, color: '#ff977d', size: 14 });
    return model;
  }
  combat(root) {
    const content = el => clean(el?.textContent), feed = hudFeed;
    // Attack outlines on the floor (boss-telegraphs.mjs) are drawn as SVG paths over the page.
    const paths = [...root.querySelectorAll('svg[style*="position:fixed"] path')].filter(el => el.parentElement.style.display !== 'none').map(el => ({ path: el.getAttribute('d') || '', fill: el.getAttribute('fill') === 'none' ? '#0000' : el.getAttribute('fill'), color: el.getAttribute('stroke') }));
    const mute = root.querySelector('[data-mute]'), muted = mute?.getAttribute('aria-pressed') === 'true';
    // Read every frame, so only attributes and text content: nothing that needs the page laid out.
    const control = el => {
      if (!el || el.closest('[hidden]')) return null;
      const id = this.id(el), label = el.getAttribute('aria-label') || content(el), pressed = el.getAttribute('aria-pressed');
      return { kind: 'button', id, action: id, text: content(el), label, disabled: el.disabled, selected: pressed == null ? undefined : pressed === 'true' };
    };
    const actions = { mute: { ...control(mute), text: '', icon: muted ? 'muted' : 'volume', iconOnly: true }, pause: { ...control(this.get('pause')), text: '', icon: 'pause', iconOnly: true } };
    const touch = !this.get('touch-controls').hidden;
    if (touch) for (const name of TOUCH_CONTROLS) {
      const el = root.querySelector(`[data-touch="${name}"]`), button = control(el);
      if (button) actions[name] = { ...button, id: 'game:' + name, action: 'game:' + name, color: name === 'turret' ? el.dataset.state === 'jammed' ? '#ff977d' : '#b2e8ff' : undefined,
        // Touch buttons show a drawn icon; the word stays as the button's accessible name.
        touchIcon: name === 'turret' ? el.dataset.icon || 'turret' : name };
    }
    const coop = this.get('coop-hud'), supply = this.get('junction-supply'), strip = this.get('weapon-strip');
    return { id: 'game', type: 'combat', touch, actions, hud: {
      closing: root.classList.contains('outro'), still: feed.still, radar: feed.radar, score: feed.score, paths,
      nodes: feed.nodes, markers: feed.markers, special: feed.special, dangers: feed.threats,
      mode: feed.wave.mode, wave: feed.wave.value, threats: feed.wave.threats, notes: feed.wave.notes, lanes: feed.wave.lanes, fill: feed.wave.fill,
      banner: feed.banner, outro: feed.outro, prompt: feed.prompt, training: feed.training, hint: feed.hint, forecast: feed.forecast, shielded: feed.shielded,
      health: feed.suit.value, abilities: feed.abilities, call: feed.call, aiming: feed.aiming, shoulder: feed.shoulder,
      hit: feed.hit, run: feed.run, damage: feed.flash, hits: feed.hitMarks,
      weapon: feed.ammo.label, ammo: String(feed.ammo.count).padStart(2, '0'), ammoState: feed.ammo.message, reload: feed.ammo.reload, reloadKey: feed.reloadKey,
      magazine: { count: feed.ammo.count, size: feed.ammo.size, hidden: feed.ammo.hidden },
      grip: feed.grip && { text: ['Grabbed', 'Bash it off'].join(' · '), key: feed.grip.key },
      squad: feed.squad,
      ally: coop && !coop.hidden ? feed.squad.length ? feed.squadNote : content(this.get('coop-match-status')) || content(this.get('coop-ally')) : '',
      announcement: session.announcementTimer,
      weaponSlots: [...(strip?.children ?? [])].map((item, i) => {
        const active = item.dataset.active === 'true';
        return { key: feed.swapOnly && active ? '✓' : feed.weaponKeys[i], name: content(item.lastElementChild), active };
      }).filter(slot => slot.name),
      turret: content(this.get('turret-status-value')),
      boost: feed.boost, boosts: feed.boosts,
      supply: supply && !supply.hidden ? [...supply.querySelectorAll('[data-junction-supply]')].filter(el => !el.hidden).map(el => ({ ...control(el), text: content(el.querySelector('span')), label: content(el.querySelector('span')), key: touch ? '' : content(el.querySelector('kbd')) })) : [],
      supplyNote: content(this.get('junction-supply-note')),
      scope: this.get('scope-overlay')?.dataset.visible === 'true',
      spread: parseFloat(this.get('reticle')?.style.getPropertyValue('--offset')) || 8,
      muted, locked: !!document.pointerLockElement,
    } };
  }
}
