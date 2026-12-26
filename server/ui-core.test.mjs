import test from 'node:test';
import assert from 'node:assert/strict';
import { UiLayout, UiPointers, fitLine, menuZoom, lines, spacing, inside, intersect, hitTest, nextFocus, rangeValue, stickValue } from '../dist/ui-core.mjs';
import { useLocale, verbatim } from '../dist/i18n.mjs';
import { buildUiScreen } from '../dist/ui-screens.mjs';
import { GameUi } from '../dist/ui-browser.mjs';
import { CanvasUiRenderer } from '../dist/ui-renderer.mjs';
import { keycap } from '../dist/hud-feed.mjs';

const measure = (s, size = 14) => String(s).length * size * .56;
const btn = (id, extra = {}) => ({ kind: 'button', id, action: id, text: 'Control ' + id, ...extra });
const rect = (x = 0, y = 0, w = 100, h = 50) => ({ x, y, w, h });
const state = () => ({ scroll: {}, focus: null });
const safe = { left: 0, right: 0, top: 0, bottom: 0 };

test('text wraps long words, explicit paragraphs and empty text without overflowing', () => {
  const result = lines('A long_identifier_without_spaces\nSecond paragraph', 80, measure, 14);
  assert.ok(result.length > 3);
  assert.ok(result.every(line => measure(line, 14) <= 80));
  assert.deepEqual(lines('', 50, measure), ['']);
});

test('a line shrunk to one row fits it with its letter spacing, which does not shrink', () => {
  for (const words of ['DEFEND ALL THREE TISSUE NODES', 'WARNING · MEGA NANO BOT INBOUND', 'SHOOT THE COLONIES WHEN THEY OPEN'])
    for (const tracking of [0, .5, 1, 1.6]) for (let width = 180; width <= 700; width += 13) {
      const size = fitLine(words, width, measure, 40, 800, 6, tracking), needs = size => measure(words, size) + spacing(words, tracking);
      assert.ok(needs(size) <= width, words + ' at ' + width);
      assert.ok(size === 40 || needs(size + 1) > width, 'and is no smaller than it must be: ' + size + ' at ' + width);
    }
  assert.equal(fitLine('TOO LONG FOR THIS', 20, measure, 40, 800, 9), 9);
  assert.equal(spacing('हमला जारी', 1), 0, 'Hindi and Chinese are drawn without letter spacing');
});

test('a key named with two words is never split over two lines', () => {
  const words = 'WATCHING BO · PRESS ' + keycap('Left Shift') + ' TO CALL FOR HELP';
  for (let width = 90; width < 400; width += 10) assert.ok(lines(words, width, measure, 10).some(line => line.includes(keycap('Left Shift'))), width + ' px');
});

test('hit testing respects clips, disabled controls and front-to-back order', () => {
  const controls = [ { ...btn('back'), rect: rect() }, { ...btn('front'), rect: rect(20, 10), clip: rect(40, 0, 30, 80) } ];
  assert.equal(hitTest(controls, 50, 20).id, 'front');
  assert.equal(hitTest(controls, 25, 20).id, 'back');
  controls[1].disabled = true;
  assert.equal(hitTest(controls, 50, 20).id, 'back');
  assert.equal(hitTest(controls, 180, 20), undefined);
  assert.deepEqual(intersect(rect(0, 0, 20, 20), rect(10, 10, 20, 20)), rect(10, 10, 10, 10));
  assert.equal(inside(rect(), 100, 25), false);
});

test('nested layout reports the real content height and clamps scrolling on resize', () => {
  const scroll = { body: 9999 }, layout = new UiLayout(measure, scroll);
  const nodes = [{ kind: 'stack', children: [btn('a'), { kind: 'grid', minColumn: 100, children: [btn('b'), btn('c'), btn('d')] }, btn('e')] }];
  layout.pane('body', nodes, rect(10, 20, 280, 100));
  const pane = layout.panes[0], last = layout.draw.at(-1);
  assert.equal(scroll.body, pane.max);
  assert.equal(last.rect.y + last.rect.h, pane.rect.y + pane.rect.h);
  const wide = new UiLayout(measure, scroll); wide.pane('body', nodes, rect(10, 20, 1000, 1000));
  assert.equal(scroll.body, 0);
  assert.ok(wide.draw.every(item => item.rect.y >= 20));
});

test('slider input rounds to steps and sticks normalize diagonal movement', () => {
  const item = { rect: rect(0, 0, 128, 60), min: .5, max: 2.5, step: .1 };
  assert.equal(rangeValue(item, 64), 1.5);
  assert.equal(rangeValue(item, -100), .5);
  assert.equal(rangeValue(item, 999), 2.5);
  const stick = stickValue(rect(0, 0, 100, 100), 200, 200);
  assert.ok(Math.abs(Math.hypot(stick.x, stick.z) - 1) < 1e-9);
  assert.deepEqual(stickValue(rect(0, 0, 100, 100), 50, 50), { x: 0, z: -0 });
});

test('focus navigation follows geometry and skips disabled controls', () => {
  const items = [{ ...btn('a', { primary: true }), rect: rect() }, { ...btn('b'), rect: rect(110, 0) }, { ...btn('c', { disabled: true }), rect: rect(0, 60) }, { ...btn('d'), rect: rect(0, 120) }];
  assert.equal(nextFocus(items, null, 'down').id, 'a');
  assert.equal(nextFocus(items, 'a', 'right').id, 'b');
  assert.equal(nextFocus(items, 'a', 'down').id, 'd');
});

function pointerFixture() {
  const events = [], host = Object.fromEntries(['activate', 'hold', 'stick', 'value', 'look', 'preview', 'scroll'].map(name => [name, (...args) => events.push([name, ...args])]));
  return { pointers: new UiPointers(host), events };
}
test('movement, aiming and firing own independent touch pointers', () => {
  const { pointers, events } = pointerFixture(), point = { x: 50, y: 50 };
  pointers.down(1, { kind: 'stick', rect: rect(0, 0, 100, 100) }, point);
  pointers.down(2, { kind: 'look', rect: rect() }, point);
  pointers.down(3, { kind: 'hold', action: 'fire', rect: rect() }, point);
  pointers.move(1, { x: 100, y: 50 }); pointers.move(2, { x: 70, y: 60 });
  pointers.cancel(3);
  assert.equal(pointers.pointers.size, 2);
  assert.deepEqual(events.filter(e => e[0] === 'hold'), [['hold', 'fire', true], ['hold', 'fire', false]]);
  pointers.clear();
  assert.equal(pointers.pointers.size, 0);
  assert.deepEqual(events.filter(e => e[0] === 'stick').at(-1), ['stick', { x: 0, z: 0 }]);
});

test('one finger releasing a shared held action does not release another finger', () => {
  const { pointers, events } = pointerFixture(), point = { x: 30, y: 30 }, fire = { kind: 'hold', action: 'fire', rect: rect() };
  pointers.down(1, fire, point); pointers.down(2, fire, point); pointers.cancel(1);
  assert.deepEqual(events, [['hold', 'fire', true]]);
  pointers.cancel(2); assert.deepEqual(events.at(-1), ['hold', 'fire', false]);
});

test('scroll gestures and cancellation never activate the button underneath', () => {
  const { pointers, events } = pointerFixture();
  const item = { ...btn('weapon'), rect: rect(), pane: 'parts' };
  pointers.down(1, item, { x: 10, y: 40 }); pointers.move(1, { x: 10, y: 10 }); pointers.up(1, { x: 10, y: 10 });
  assert.equal(events.some(e => e[0] === 'activate'), false);
  assert.ok(events.some(e => e[0] === 'scroll' && e[2] === 30));
  pointers.down(2, item, { x: 10, y: 10 }); pointers.cancel(2);
  assert.equal(events.some(e => e[0] === 'activate'), false);
});

const sizes = [{ w: 393, h: 852 }, { w: 852, h: 393 }, { w: 667, h: 375 }, { w: 1280, h: 720 }];
test('every menu action stays reachable with logical scrolling at phone and desktop sizes', () => {
  const model = { type: 'menu', id: 'menu', detail: 'Defend the host', mute: btn('mute'), settings: btn('settings'), buttons: Array.from({ length: 7 }, (_, i) => btn(String(i))), status: [] };
  for (const size of sizes) {
    const scene = buildUiScreen(JSON.parse(JSON.stringify(model)), size, safe, state(), measure);
    assert.equal(scene.hits.length, 9);
    for (const hit of scene.hits) { assert.ok(hit.rect.w >= 44); assert.ok(hit.rect.h >= 44); }
    assert.ok(scene.panes.every(p => p.rect.x >= 0 && p.rect.y >= 0 && p.rect.x + p.rect.w <= size.w));
  }
});

test('all dialog families use the same portable canvas contract and fixed action footer', () => {
  for (const id of ['mission-dialog', 'armory-dialog', 'guide-dialog', 'manual-dialog', 'settings-dialog', 'coop-dialog', 'pause-dialog', 'extraction-dialog', 'result-dialog', 'new-campaign-dialog']) for (const size of sizes) {
    const model = { id, type: 'dialog', title: 'Screen', body: [headingFixture(), ...Array.from({ length: 15 }, (_, i) => btn('body' + i))], footer: [btn('done', { primary: true })] };
    const scene = buildUiScreen(model, size, safe, state(), measure), done = scene.hits.find(h => h.id === 'done');
    // The manual's footer only goes back, as the header does, so a sideways phone gives its room to the page.
    if (id === 'manual-dialog' && size.h < 500) assert.ok(!done && scene.hits.some(h => h.id === '@back'));
    else assert.ok(done.rect.y + done.rect.h <= size.h);
    assert.ok(scene.panes[0].max > 0);
    assert.ok(scene.hits.some(h => h.id === 'body14'));
    assert.doesNotThrow(() => JSON.stringify(scene));
  }
});
function headingFixture() { return { kind: 'heading', text: 'Options', size: 20 }; }

test('open choice popups exclude underlying screen controls from hit testing', () => {
  const s = state(); s.popup = { id: 'quality', label: 'Graphics quality', value: 'high', options: [{ value: 'high', text: 'High' }, { value: 'low', text: 'Low' }] };
  const scene = buildUiScreen({ id: 'settings', type: 'dialog', title: 'Settings', body: [btn('background')], footer: [] }, sizes[0], safe, s, measure);
  assert.deepEqual(scene.hits.map(h => h.id), ['@close-popup', '@option:0', '@option:1']);
  assert.deepEqual(scene.panes.map(p => p.id), ['popup']);
});

test('safe areas keep interactive menu controls clear of iPhone screen cutouts', () => {
  const model = { type: 'menu', id: 'menu', mute: btn('mute'), settings: btn('settings'), buttons: [btn('start')], status: [] };
  const scene = buildUiScreen(model, sizes[1], { top: 0, left: 59, right: 59, bottom: 21 }, state(), measure);
  assert.ok(scene.hits.every(h => h.rect.x >= 59 && h.rect.x + h.rect.w <= 852 - 59));
});

test('desktop UI retains the host pixel density', () => {
  const canvas = { getContext: () => ({}) }, renderer = new CanvasUiRenderer(canvas, () => null);
  renderer.resize(800, 400, 3);
  assert.equal(canvas.width, 2400); assert.equal(canvas.height, 1200);
});

test('a field upgrade on a phone is as tall as its words need', () => {
  const card = detail => ({ kind: 'button', text: 'Cargador Ampliado', detail, selected: false, variant: 'reward', least: 80 }), ui = new UiLayout(measure);
  assert.equal(ui.height(card('Añade 12 balas'), 240), 80);
  assert.ok(ui.height(card('Añade 12 balas de carabina, incluso con cargadores modificados, y algunas más de las que esperabas'), 240) > 90);
});

test('a colon set off by a space, as in French, never starts a line', () => {
  assert.deepEqual(lines('Réessayer depuis : Vague 3', 'Réessayer depuis '.length * 14 * .56, measure), ['Réessayer', 'depuis : Vague 3']);
  assert.deepEqual(lines('one : two', 1000, measure), ['one : two']);
});

test('a label with a line too many is made a little smaller before it is cut short', () => {
  const renderer = new CanvasUiRenderer({ getContext: () => ({}) }, () => null), drawn = [];
  renderer.measure = (text, size) => String(text).length * size * .5;
  renderer.line = (text, x, y, size) => drawn.push({ text, y, size });
  renderer.font = () => {}; renderer.c.measureText = () => ({ actualBoundingBoxDescent: 5, actualBoundingBoxAscent: 0 });
  // A phone's button: two lines of 15 px need a hair more than its height.
  renderer.centred('READY FOR CAPILLARY JUNCTION', { x: 0, y: 0, w: 165, h: 37 }, 15, '#fff');
  assert.deepEqual(drawn.map(item => item.text), ['READY FOR CAPILLARY', 'JUNCTION']);
  assert.ok(drawn[0].size >= 12 && drawn[0].size < 15);
  drawn.length = 0;
  renderer.centred('READY', { x: 0, y: 0, w: 165, h: 37 }, 15, '#fff');
  assert.equal(drawn[0].size, 15, 'what fits keeps its size');
});

test('why a mission did not start is told in whole, above the briefing', () => {
  const words = 'Could not initialize 3D graphics. Try a browser with WebGL 2 and hardware acceleration enabled.';
  const dialog = { id: 'mission-dialog', type: 'dialog', title: 'Deployment', selection: 'Artery', sidebar: [btn('artery')], body: [], footer: [btn('deploy')],
    briefing: [{ kind: 'image', src: 'a' }, { kind: 'heading', text: 'Artery', size: 20 }, { kind: 'text', text: 'Defend' }], configuration: [btn('gear')] };
  for (const [w, h] of [[320, 568], [390, 664], [844, 390], [960, 540], [1280, 720]]) {
    const scene = buildUiScreen({ ...dialog, notice: { kind: 'text', text: words } }, { w, h }, safe, state(), measure);
    const told = scene.draw.find(item => item.text === words), where = w + 'x' + h;
    assert.ok(told.rect.h >= lines(words, told.rect.w, measure, 13).length * 13 * 1.35, where);
    for (const { rect: r } of [...scene.panes, ...scene.hits]) { const o = intersect(r, told.rect); assert.ok(o.w <= 0 || o.h <= 0, where); }
  }
});

test('a picker names its way out in one line', () => {
  useLocale('de', { strings: { Close: 'Schließen' }, templates: {} });
  const popup = { id: '@sidebar', value: '', options: [{ value: 'a', text: 'Artery' }] };
  const close = buildUiScreen({ id: 'x', type: 'dialog', title: 'X', body: [] }, { w: 390, h: 664 }, safe, { ...state(), popup }, measure).hits.find(hit => hit.id === '@close-popup');
  // Past the cross and the button's own margins (ui-renderer.mjs).
  assert.ok(measure('SCHLIESSEN', 15) <= close.rect.w - 31 - 12, close.rect.w);
  useLocale('en', null);
});

// Just enough of a page for the list a screen reader goes through. Taking an element out of the page,
// if only to put it elsewhere, takes the focus from it.
function listPage() {
  const page = { activeElement: null };
  class Element {
    constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), dataset: {}, style: {}, list: [], attributes: {}, textContent: '' }); }
    get children() { return this.list; }
    get firstElementChild() { return this.list[0] ?? null; }
    get nextElementSibling() { return this.parent.list[this.parent.list.indexOf(this) + 1] ?? null; }
    setAttribute(name, value) { this.attributes[name] = value; }
    append(el) { this.insertBefore(el, null); }
    remove() { this.parent?.list.splice(this.parent.list.indexOf(this), 1); this.parent = null; if (page.activeElement === this) page.activeElement = null; }
    insertBefore(el, next) { el.remove(); this.list.splice(next ? this.list.indexOf(next) : this.list.length, 0, el); el.parent = this; }
  }
  page.createElement = tag => new Element(tag);
  return page;
}
const listed = (page, draw, hits = []) => {
  const ui = new GameUi();
  ui.access = page.list ??= page.createElement('section');
  ui.model = { type: 'dialog', title: 'Report' };
  ui.scene = { draw: draw.map(item => ({ rect: rect(), ...item })), hits };
  globalThis.document = page;
  try { ui.syncAccess(); } finally { delete globalThis.document; }
  return ui.access.children.map(el => el.attributes['aria-label']);
};
const say = text => ({ kind: 'text', text });

test('a screen reader goes through a screen in the order it is drawn, whatever stood there before', () => {
  const page = listPage();
  assert.deepEqual(listed(page, [say('one'), say('two'), btn('back'), say('three')]), ['Report', 'one', 'two', 'Control back', 'three']);
  assert.deepEqual(listed(page, [btn('more'), say('four'), btn('back'), { kind: 'grade', text: 'S', label: 'Mission grade', detail: 'S' }, say('five')]),
    ['Report', 'Control more', 'four', 'Control back', 'Mission grade: S', 'five']);
  assert.deepEqual(listed(page, [btn('back'), say('six'), btn('more', { grade: 'A' })]), ['Report', 'Control back', 'six', 'Control more: Best grade A']);
});

test('the control in use keeps the focus while the screen round it is put in order', () => {
  const page = listPage(), orders = [['a', 'b', 'c', 'd'], ['d', 'c', 'b', 'a'], ['b', 'e', 'a', 'd'], ['e', 'b'], ['a', 'c', 'd', 'b', 'e']];
  listed(page, orders[0].map(id => btn(id)));
  const held = page.activeElement = page.list.children.find(el => el.dataset.uiId === 'b');
  for (const order of [...orders, ...orders.toReversed()]) {
    assert.deepEqual(listed(page, order.map(id => btn(id))), ['Report', ...order.map(id => 'Control ' + id)]);
    assert.equal(page.activeElement, held, order.join());
  }
});

test('a screen reader hears the interface in the player\'s language, and what they typed as they typed it', () => {
  useLocale('es', { strings: { Report: 'Informe', Callsign: 'Indicativo', Tiger: 'Tigre', Back: 'Volver', Down: 'Caído' }, templates: {} });
  const field = { kind: 'field', id: 'name', label: 'Callsign', value: 'Tiger', rect: rect() };
  assert.deepEqual(listed(listPage(), [{ kind: 'heading', text: 'INFORME' }, btn('back', { text: 'Back' }), { kind: 'node', text: verbatim('Tiger'), detail: 'Down' }], [field]), ['Informe', 'Volver', 'Tiger: Caído', 'Indicativo: Tiger']);
  useLocale('en', null);
});

function controllerUi() {
  const ui = new GameUi(), actions = [];
  ui.active = true; ui.model = { type: 'dialog', id: 'settings-dialog', defaultFocus: 'a' };
  ui.bindings = { active: () => ({ id: 'settings-dialog' }), activate: action => actions.push(action), back: () => actions.push('back'), actions: new Map() };
  ui.scene = { hits: ['a', 'b', 'c'].map((id, i) => ({ ...btn(id), rect: rect(0, i * 70) })), panes: [] };
  return { ui, actions };
}
const pad = (pressed = {}, menuY = 0) => ({ pressed, menuX: 0, menuY });
test('controller confirm invokes the focused action through the host binding', () => {
  const { ui, actions } = controllerUi();
  assert.equal(ui.menuGamepad(pad({ confirm: true }), 0), true);
  assert.deepEqual(actions, ['a']);
});
test('held controller directions honor initial delay and repeat interval', () => {
  const { ui } = controllerUi();
  ui.menuGamepad(pad({}, 1), 0); assert.equal(ui.state.focus, 'b');
  ui.menuGamepad(pad({}, 1), 200); assert.equal(ui.state.focus, 'b');
  ui.menuGamepad(pad({}, 1), 331); assert.equal(ui.state.focus, 'c');
});
test('controller back dismisses the current popup before closing its screen', () => {
  const { ui, actions } = controllerUi(); ui.state.popup = { id: 'parts', options: [] };
  ui.menuGamepad(pad({ back: true }), 0);
  assert.equal(ui.state.popup, null); assert.deepEqual(actions, []);
  ui.menuGamepad(pad({ back: true }), 10); assert.deepEqual(actions, ['back']);
});

test('forced extraction choices have no misleading back control', () => {
  const scene = buildUiScreen({ id: 'extraction', type: 'dialog', title: 'Extraction ready', canBack: false, body: [], footer: [btn('extract'), btn('overtime')] }, sizes[1], safe, state(), measure);
  assert.deepEqual(scene.hits.map(item => item.id), ['extract', 'overtime']);
});

test('long portrait screen titles reserve space before the content pane', () => {
  const title = 'MINIATURIZATION LAB';
  const scene = buildUiScreen({ id: 'coop', type: 'dialog', title, body: [btn('suit')], footer: [btn('ready')] }, sizes[0], safe, state(), measure);
  const label = scene.draw.find(item => item.kind === 'heading' && item.text === title);
  assert.ok(scene.panes[0].rect.y >= label.rect.y + label.rect.h);
});

// What the game writes for a busy fight (hud-feed.mjs, through ui-bindings.mjs).
const TOUCH = ['swap', 'turret', 'reload', 'repair', 'jump', 'dash', 'melee', 'grenade', 'stun', 'crouch'];
const node = (name, value = 100, more) => ({ name, value, state: '', tone: '', critical: false, color: '#c8f794', ...more });
const mate = (name, more) => ({ id: name, name, health: 82, downed: false, revived: 0, color: '#c86bff', ...more });
const combat = (size, touch, hud = {}) => ({ id: 'game', type: 'combat', touch,
  actions: Object.fromEntries(['mute', 'pause', ...(touch ? TOUCH : [])].map(id => [id, btn('game:' + id)])),
  hud: { still: true, radar: { contacts: [] }, nodes: ['Core', 'Branch', 'Wall'].map(name => node(name)), markers: [], paths: [], special: null, dangers: [], hits: [],
    mode: 'INFECTION WAVE', wave: '01 / 05', threats: '18 THREATS LEFT', notes: [], lanes: [], health: 100,
    weapon: 'NEEDLE CARBINE', ammo: '30', ammoState: '', magazine: { count: 30, size: 30 }, turret: 'TURRET READY',
    abilities: { grenades: 2, stuns: 1, dash: 1, bash: 1, keys: [] }, ...hud } });
const screens = [[sizes[1], true], [sizes[0], true], [{ w: 667, h: 375 }, true], [{ w: 568, h: 320 }, true], [{ w: 1280, h: 720 }, false], [{ w: 1920, h: 1080 }, false]];
// Everything on screen that takes room of its own. The supply panel holds its own buttons.
const parts = scene => [...scene.draw.filter(item => ['panel', 'threat', 'banner', 'hint', 'prompt', 'label', 'radar', 'slots'].includes(item.kind) || (item.kind === 'marker' && item.name && !item.quiet)),
  ...scene.hits.filter(hit => hit.kind !== 'look' && hit.variant !== 'supply')];
const touching = scene => {
  const found = [], list = parts(scene);
  for (const [i, a] of list.entries()) for (const b of list.slice(0, i)) {
    const o = intersect(a.rect, b.rect);
    // Two scrims may share a pixel at their seam.
    if (o.w > 1 && o.h > 1) found.push([a, b].map(part => part.id ?? part.text ?? part.kind).join(' x '));
  }
  return found;
};

test('aiming hides the crosshair behind the sight, but keeps it over the shoulder, where no sight shows', () => {
  const crosshair = hud => buildUiScreen(combat({ w: 1280, h: 720 }, false, hud), { w: 1280, h: 720 }, safe, state(), measure).draw.find(d => d.item?.kind === 'reticle' || d.kind === 'reticle');
  const shown = hud => { const item = crosshair(hud); return !!item && !(item.item ?? item).aiming; };
  assert.equal(shown({}), true);
  assert.equal(shown({ aiming: true }), false);
  assert.equal(shown({ aiming: true, shoulder: true }), true);
  assert.equal(shown({ aiming: true, shoulder: true, scope: true }), false, 'a scope brings its own');
});

test('nothing in the combat HUD covers anything else, on a phone or a monitor', () => {
  const danger = [{ id: 'hazard', label: 'Acid flood incoming', detail: 'Get onto an island', seconds: 3, fraction: .4, color: '#ffca96', urgent: true },
    { id: 'surge', label: 'Amber Node', detail: 'Virus rush', seconds: 6, fraction: .5, color: '#ffbd7e' }];
  const say = { title: 'Brood nest detected', detail: 'Cross the arena and destroy it before it hatches more', duration: 4, tone: '' };
  const busy = {
    fight: { dangers: danger, banner: say, announcement: 2, prompt: { text: 'HOLD REPAIR TO REPAIR ARTERIAL CORE', progress: null, tone: '' }, grip: { text: 'Grabbed · Bash it off', key: 'V' }, health: 20, ammoState: 'EMPTY' },
    boss: { special: { kind: 'boss', title: 'Mega Nano Bot', health: 62, phase: 2, phases: 3, state: 'exposed', status: 'Core exposed', detail: 'Shoot the brain', seconds: 5 }, dangers: danger.slice(0, 1), banner: say, announcement: 2 },
    airway: { special: { kind: 'airway', title: 'Airway recovery', status: 'Reopen both bronchi', detail: 'Repair each blocked bronchus', seconds: 12, hold: 40, rows: [{ name: 'Left bronchus', value: 40, state: 'Blocked', tone: 'danger' }, { name: 'Right bronchus', value: 100, state: 'Open', tone: 'good' }] }, dangers: danger.slice(0, 1) },
    training: { training: { title: 'Shoot the attached pathogen', detail: 'Drag to aim and hold Fire.' } },
    squad: { ally: 'Bo reconnecting · 41s', squad: [mate('Bo', { health: 24 }), mate('Commander Ada'), mate('Quartermaster', { health: 0, downed: true, revived: .4 })],
      score: { text: 'YOU 2,210', rows: ['Operator 1', 'Bo', 'Commander Ada', 'Quartermaster', 'Team'].map(name => ({ name, points: '12,400', killLabel: '140 kills', team: name === 'Team' })) },
      hint: { title: 'Dash', detail: 'Tap Dash to get clear of a swarm.' }, dangers: danger.slice(0, 1), banner: say, announcement: 2 },
    supply: { lanes: [{ text: 'AMBER 0', count: 0 }, { text: 'TEAL 0', count: 0 }], dangers: danger.slice(1), banner: say, announcement: 2, forecast: { name: 'NEXT WAVE · Spore Crossfire', plan: 'Amber spore volley → Teal spore volley' }, supplyNote: 'Choose one support option.',
      supply: ['REINFORCE AMBER', 'REINFORCE TEAL', 'LOAD MAGAZINES'].map(text => btn('supply:' + text, { text, key: '1' })) },
    heart: { nodes: [node('Mitral', 87), node('Tricuspid', 87), node('Aortic', 87), node('Pulmonary', 30, { state: 'UNDER ATTACK', tone: 'danger', critical: true })], mode: 'MITRAL VALVE', wave: 'CLOSED', threats: 'OPENS IN 8s', fill: .4, notes: ['4 / 12 COLONIES · 3 BEHIND THIS VALVE'] },
  };
  for (const [size, touch] of screens) for (const [name, hud] of Object.entries(busy)) {
    // The smallest phone cannot hold a warning, an announcement and a call to act at once.
    if (size.h < 340 && ['fight', 'squad', 'boss'].includes(name)) continue;
    const scene = buildUiScreen(combat(size, touch, hud), size, safe, state(), measure), where = name + ' ' + JSON.stringify(size);
    assert.deepEqual(touching(scene), [], where);
    assert.ok(scene.hits.filter(h => h.kind !== 'look').every(h => h.rect.w >= 44 && h.rect.h >= 44), where);
    for (const item of parts(scene)) assert.ok(item.rect.x >= 0 && item.rect.y >= 0 && item.rect.x + item.rect.w <= size.w && item.rect.y + item.rect.h <= size.h, where + ' ' + (item.text ?? item.kind));
  }
});

test('an announcement or a call to act keeps its last word on every screen', () => {
  // As the renderer draws them: bold is wider, and the banner's letters are spaced.
  const wide = (s, size = 14, weight = 500) => String(s).length * size * (weight >= 800 ? .5 : .62);
  for (const [size, touch] of [...screens, [{ w: 360, h: 740 }, true], [{ w: 1024, h: 768 }, false], [{ w: 960, h: 540 }, false]])
    for (const say of [{ title: 'Warning · Mega Nano Bot inbound', detail: 'Shoot its shield pylons · Then the brain' }, { title: 'Defend all three tissue nodes', detail: 'Reach it for suit repair and a full magazine' }]) {
      const prompt = { text: 'WATCHING WOLFESCHLEGELSTEIN · TAP REPAIR TO CALL FOR HELP', progress: null, tone: '' };
      const scene = buildUiScreen(combat(size, touch, { banner: { ...say, duration: 4, tone: '' }, announcement: 2, prompt }), size, safe, state(), wide).draw;
      const banner = scene.find(item => item.kind === 'banner'), call = scene.find(item => item.kind === 'prompt'), where = JSON.stringify(size);
      if (banner) {
        const spaced = tracking => (s, size, weight) => wide(s, size, weight) + spacing(s, tracking);
        assert.ok(spaced(1)(say.title, banner.size, 800) <= banner.rect.w - 20, where + ' title');
        assert.ok(lines(say.detail, banner.rect.w - 20, spaced(.5), banner.detailSize, 600).length <= banner.rows, where + ' detail');
      }
      assert.ok(lines(prompt.text, call.rect.w - 12, wide, call.size, 700).length <= (call.wraps ? 2 : 1), where + ' prompt');
    }
});

test('the supply choice replaces the announcement and leaves the crosshair clear', () => {
  const supply = ['REINFORCE AMBER', 'REINFORCE TEAL', 'LOAD MAGAZINES'].map(text => btn('supply:' + text, { text }));
  for (const [size, touch] of screens.slice(0, 2).concat(screens.slice(4))) {
    const scene = buildUiScreen(combat(size, touch, { supply, forecast: { name: 'NEXT WAVE · Virus Rush', plan: 'Amber virus rush' }, supplyNote: 'Choose one support option.', banner: { title: 'Wave contained', duration: 4 }, announcement: 2 }), size, safe, state(), measure);
    assert.ok(!scene.draw.some(item => item.kind === 'banner'));
    const options = scene.hits.filter(hit => hit.variant === 'supply');
    assert.equal(options.length, 3);
    assert.ok(options.every(hit => hit.rect.y + hit.rect.h < size.h / 2 + 20), JSON.stringify(size));
  }
});

test('the boost cards fit every screen in every language, clear of the crosshair, the tissue and the squad', async () => {
  const { readFileSync } = await import('node:fs');
  const { BOOSTS, SPECIAL_BOOSTS, PLAIN_BOOSTS } = await import('../dist/boosts.mjs');
  // Bold is wider, and Chinese is as wide as it is high.
  const wide = (s, size = 14, weight = 500) => [...String(s)].reduce((sum, letter) => sum + (/[\u3000-\u9fff\uff00-\uffef]/.test(letter) ? 1 : weight >= 700 ? .56 : .53), 0) * size;
  const offers = [SPECIAL_BOOSTS.slice(0, 3), SPECIAL_BOOSTS.slice(3), ...PLAIN_BOOSTS.map((id, i) => [SPECIAL_BOOSTS[i % 6], SPECIAL_BOOSTS[(i + 1) % 6], id])];
  const marks = SPECIAL_BOOSTS.map(id => ({ name: BOOSTS[id].name, icon: BOOSTS[id].icon, color: BOOSTS[id].color, rank: 1, pulse: 0 }));
  for (const language of ['en', 'es', 'de', 'fr', 'zh', 'zh-TW', 'hi']) {
    const words = language === 'en' ? {} : JSON.parse(readFileSync(new URL('../dist/locales/' + language + '.json', import.meta.url))).strings, say = text => words[text] ?? text;
    // (667x375 without touch controls: a phone with a gamepad.)
    for (const [size, touch] of [[{ w: 844, h: 390 }, true], [{ w: 390, h: 844 }, true], [{ w: 667, h: 375 }, true], [{ w: 667, h: 375 }, false], [{ w: 360, h: 740 }, true], [{ w: 960, h: 540 }, false], [{ w: 1024, h: 768 }, false], [{ w: 1280, h: 720 }, false], [{ w: 1920, h: 1080 }, false]])
      for (const lanes of size.w >= 960 ? [[], [{ text: 'AMBER 0' }, { text: 'TEAL 0' }]] : [[]]) for (const offer of offers) for (const squad of [undefined, [mate('Bo'), mate('Commander Ada')]]) {
        const cards = offer.map(id => ({ id, detail: say(BOOSTS[id].detail), icon: BOOSTS[id].icon, color: BOOSTS[id].color }));
        const supply = offer.map((id, i) => btn('supply:' + id, { text: say(BOOSTS[id].name), key: touch ? '' : String(i + 1) }));
        const scene = buildUiScreen(combat(size, touch, { supply, boost: { cards, taken: null, left: .8 }, boosts: marks, supplyNote: say('Lasts until the mission ends.'), squad, lanes, run: { count: 6, points: 735, left: 1, pop: 0 },
          banner: { title: 'Wave contained', duration: 4 }, announcement: 2 }), size, safe, state(), wide), where = [language, JSON.stringify(size), offer, !!squad, lanes.length].join(' ');
        const shown = scene.hits.filter(hit => hit.variant === 'boost');
        assert.equal(shown.length, 3, where);
        assert.deepEqual(shown.map(hit => hit.id), supply.map(option => option.id));
        for (const { rect: r, ...card } of shown) {
          assert.ok(r.x >= 0 && r.x + r.w <= size.w && r.y >= 0 && r.w >= 44 && r.h >= 44, where + ' ' + JSON.stringify(r));
          assert.ok(r.y + r.h < size.h / 2 - 8, 'above the crosshair: ' + where + ' ' + JSON.stringify(r));
          assert.ok(wide(card.text, card.nameSize, 800) <= r.w - 18, 'the name fits: ' + where + ' ' + card.text);
        }
        const frame = scene.draw.filter(item => item.kind === 'panel' && shown.every(hit => intersect(hit.rect, item.rect).h > 40));
        assert.ok(frame.length && frame.every(({ rect: r }) => r.y + r.h < size.h / 2 - 12), 'the panel ends above the crosshair: ' + where + ' ' + JSON.stringify(frame.map(item => item.rect)));
        // The last run of the wave is still up when they open.
        const run = scene.draw.find(item => item.kind === 'run')?.rect;
        assert.ok(run && scene.draw.every(({ kind, rect }) => kind !== 'panel' || Math.min(intersect(run, rect).w, intersect(run, rect).h) <= 0) && run.x > size.w / 2 + 40, 'the run of kills is clear of the cards: ' + where);
        const others = parts(scene).filter(part => part.variant !== 'boost' && !(part.kind === 'panel' && shown.some(hit => intersect(hit.rect, part.rect).w > 1 && intersect(hit.rect, part.rect).h > 1 && part.rect.w > hit.rect.w * 1.02 && part.rect.x < hit.rect.x && part.rect.y < hit.rect.y)));
        for (const part of others) for (const hit of shown) { const o = intersect(part.rect, hit.rect); assert.ok(o.w <= 1 || o.h <= 1, where + ' covers ' + (part.id ?? part.text ?? part.kind)); }
      }
  }
});

test('the name of a boost is told in whole between its mark and its key, with a squad beside the cards', async () => {
  const { readFileSync } = await import('node:fs');
  const { BOOSTS, SPECIAL_BOOSTS } = await import('../dist/boosts.mjs');
  // The headline letters are narrow: the longest of these names measure .453 em a letter in the game.
  const narrow = (s, size = 14, weight = 500) => String(s).length * size * (weight >= 800 ? .455 : .53);
  for (const language of ['en', 'es', 'de', 'fr']) {
    const words = language === 'en' ? {} : JSON.parse(readFileSync(new URL('../dist/locales/' + language + '.json', import.meta.url))).strings, say = text => words[text] ?? text;
    for (const size of [{ w: 1024, h: 768 }, { w: 1280, h: 720 }, { w: 1920, h: 1080 }]) for (const offer of [SPECIAL_BOOSTS.slice(0, 3), SPECIAL_BOOSTS.slice(3)]) {
      const cards = offer.map(id => ({ id, detail: say(BOOSTS[id].detail), icon: BOOSTS[id].icon, color: BOOSTS[id].color }));
      const supply = offer.map((id, i) => btn('supply:' + id, { text: say(BOOSTS[id].name), key: String(i + 1) }));
      const scene = buildUiScreen(combat(size, false, { supply, boost: { cards, taken: null, left: .8 }, squad: [mate('Bo'), mate('Commander Ada')] }), size, safe, state(), narrow);
      for (const card of scene.hits.filter(hit => hit.variant === 'boost'))
        assert.ok(narrow(card.text, card.nameSize, 800) <= card.rect.w - card.inset * 2 - card.mark - 8 - 26, [language, size.w, card.text, card.nameSize, card.rect.w].join(' '));
    }
  }
});

test('the marks of the boosts held keep clear of the touch controls and of each other on every phone', () => {
  const boosts = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => ({ name, icon: 'dash', color: '#fff', rank: 1, pulse: 0 }));
  for (const [size, touch] of [...screens, [{ w: 360, h: 640 }, true], [{ w: 320, h: 568 }, true], [{ w: 320, h: 568 }, false], [{ w: 390, h: 664 }, true], [{ w: 640, h: 360 }, true], [{ w: 667, h: 375 }, false]]) {
    const scene = buildUiScreen(combat(size, touch, { boosts }), size, safe, state(), measure), where = JSON.stringify(size) + touch;
    const marks = scene.draw.filter(item => item.kind === 'boost');
    assert.equal(marks.length, boosts.length);
    for (const [i, { rect: r }] of marks.entries()) {
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= size.w && r.y + r.h <= size.h, where);
      for (const other of [...parts(scene), ...marks.slice(0, i)]) { const o = intersect(r, other.rect); assert.ok(o.w <= 1 || o.h <= 1, where + ' mark ' + i + ' lies on ' + (other.id ?? other.kind)); }
    }
  }
});

test('labels of nodes under attack stay whole and clear of the tracker, the controls and each other', () => {
  // Bold text measures wider, as in the browser.
  const weighted = (s, size = 14, weight = 500) => String(s).length * size * (weight >= 600 ? .62 : .56);
  const mark = (id, name, note, x, y, side, more) => ({ id, name, note, x, y, side, forward: 5, visible: x > 0 && x < 1e4 && side === 0, danger: true, color: '#ff6f5a', ...more });
  for (const [size, touch] of screens) {
    // Three nodes under attack off the right of the screen, as an iPhone 15 Pro showed them, one off
    // the left, and two in view almost on top of each other.
    const markers = [mark('a', 'Core', '98% · 30 m', size.w + 300, size.h * .4, 9), mark('b', 'Branch', '97% · 31 m', size.w + 320, size.h * .41, 9),
      mark('c', 'Gash', '12 m', -400, size.h * .45, -9), mark('d', 'Wall', '40% · 20 m', size.w * .4, size.h * .4, 0), mark('e', 'Lining', '41% · 22 m', size.w * .4 + 8, size.h * .4 + 6, 0)];
    // The smallest phone has room for fewer.
    if (size.h < 340) markers.splice(3);
    const scene = buildUiScreen(combat(size, touch, { markers }), size, safe, state(), weighted), where = JSON.stringify(size);
    const tags = scene.draw.filter(item => item.kind === 'marker');
    assert.equal(tags.length, markers.length);
    assert.equal(tags.filter(tag => tag.edge).length, 3, where);
    assert.ok(tags.every(tag => tag.text && tag.edge !== !!tag.pin), where);
    assert.deepEqual(touching(scene).filter(pair => markers.some(marker => pair.includes(marker.name))), [], where);
    // Painted bold with 14 px of plate around it (ui-renderer.mjs marker): every line fits.
    for (const tag of tags) for (const [i, line] of tag.text.split('\n').entries()) assert.ok(weighted(line, i ? tag.lineSize : tag.size, 700) <= (tag.local ?? tag.rect).w - 14, where + tag.text);
  }
});

test('the HUD keeps the same share of the view on a larger monitor', () => {
  const at = size => buildUiScreen(combat(size, false), size, safe, state(), measure).draw.find(item => item.kind === 'heading' && item.text === '100%');
  const small = at({ w: 1280, h: 720 }), large = at({ w: 1920, h: 1080 });
  assert.equal(large.scale, 1.5);
  assert.ok(Math.abs(large.rect.h / 1080 - small.rect.h / 720) < .001);
});

test('menus grow with a large monitor and stay at their own size on anything smaller', () => {
  for (const [w, h] of [[393, 852], [852, 393], [1280, 720], [1440, 810], [1920, 780]]) assert.equal(menuZoom(w, h), 1, w + 'x' + h);
  assert.ok(Math.abs(menuZoom(1920, 1080) - 4 / 3) < 1e-9);
  assert.equal(menuZoom(3840, 2160), 2);
});

test('a squad shows every suit whole, with who is down', () => {
  const squad = [mate('Bo', { health: 24 }), mate('Commander Ada', { health: 0, downed: true, revived: .4 })];
  for (const [size, touch] of screens) {
    const rows = buildUiScreen(combat(size, touch, { squad }), size, safe, state(), measure).draw.filter(item => item.kind === 'node' && squad.some(ally => ally.name === item.text));
    assert.deepEqual(rows.map(row => [row.text, row.detail, row.value, row.tone]), [['Bo', '24%', 24, ''], ['Commander Ada', 'Down', 40, 'danger']], JSON.stringify(size));
  }
});

test('short landscape settings keep the first options visible and every option reachable', () => {
  const slider = id => ({ kind: 'slider', id, action: id, label: id, value: 1, min: 0, max: 2 });
  const quality = { kind: 'choice', id: 'quality', action: 'quality', label: 'Graphics quality', value: 'high', options: [{ value: 'high', text: 'High' }] };
  const model = { id: 'settings-dialog', type: 'dialog', title: 'Settings', body: [], footer: [btn('done')], settingsGroups: [{ text: 'Controls', nodes: [slider('sensitivity')] }, { text: 'Video', nodes: [quality, { kind: 'text', text: 'Use Low for smoother rendering on slower devices.' }] }, { text: 'Audio', nodes: [slider('music'), slider('effects')] }] };
  for (const size of [{ w: 852, h: 393 }, { w: 667, h: 375 }, { w: 568, h: 320 }]) {
    const scene = buildUiScreen(model, size, safe, state(), measure);
    for (const id of ['sensitivity']) {
      const hit = scene.hits.find(item => item.id === id);
      assert.deepEqual(intersect(hit.rect, hit.clip), hit.rect, id + JSON.stringify(size));
    }
    for (const id of ['sensitivity', 'quality', 'music', 'effects']) {
      const hit = scene.hits.find(item => item.id === id);
      assert.ok(hit, id + ' is in the scrolling pane' + JSON.stringify(size));
      assert.ok(hit.rect.h >= 44);
    }
  }
});

test('phone workspace tabs expose setup without leaving the mission screen', () => {
  const s = state(); s.pages = { 'mission-dialog': 'configuration' };
  const model = { id: 'mission-dialog', type: 'dialog', title: 'Deployment', sidebar: [btn('mission', { selected: true })], body: [], briefing: [{ kind: 'text', text: 'Mission story' }], configuration: [btn('easy'), btn('hard')], footer: [btn('deploy')] };
  const scene = buildUiScreen(model, sizes[1], safe, s, measure);
  assert.ok(scene.hits.some(item => item.id === 'easy'));
  assert.equal(scene.draw.some(item => item.text === 'Mission story'), false);
  assert.ok(scene.hits.some(item => item.id === 'deploy'));
  assert.equal(scene.hits.find(item => item.id === '@view:configuration').selected, true);
});

test('manual categories isolate their content while keeping the return action', () => {
  const s = state(); s.pages = { 'manual-dialog': 'tactics' };
  const model = { id: 'manual-dialog', type: 'dialog', title: 'Field manual', body: [], views: [{ id: 'controls', text: 'Controls', body: [btn('keybinds')] }, { id: 'tactics', text: 'Tactics', body: [btn('repair')] }], footer: [btn('return')] };
  const scene = buildUiScreen(model, sizes[0], safe, s, measure);
  assert.equal(scene.hits.some(item => item.id === 'keybinds'), false);
  assert.ok(scene.hits.some(item => item.id === 'repair'));
  assert.ok(scene.hits.some(item => item.id === 'return'));
});

test('destructive campaign confirmation defaults to keeping the checkpoint', () => {
  const ui = new GameUi(), actions = [];
  ui.active = true; ui.model = { id: 'new-campaign-dialog', type: 'dialog', title: 'Start new campaign?', defaultFocus: 'keep', body: [{ kind: 'text', text: 'Starting again replaces your campaign checkpoint.' }], footer: [btn('keep'), btn('start', { primary: true })] };
  ui.scene = buildUiScreen(ui.model, sizes[3], safe, ui.state, measure);
  ui.bindings = { activate: id => actions.push(id), actions: new Map() };
  ui.key('Enter');
  assert.deepEqual(actions, ['keep']);
  const card = ui.scene.draw.find(item => item.kind === 'panel');
  assert.ok(card.rect.w < sizes[3].w * .6);
  assert.ok(card.rect.h < sizes[3].h * .6);
});

test('short victory reports show all four reward choices beside their metrics', () => {
  const model = { id: 'result-dialog', type: 'dialog', title: 'Artery secured', body: [], footer: [btn('continue'), btn('armory'), btn('menu')], report: { label: 'Choose a field upgrade', summary: ['Score', 'Neutralized', 'Tissue'].map(text => ({ kind: 'keyrow', text, detail: '100%' })), options: ['Sealer', 'Magazine', 'Suit', 'Turret'].map(id => btn(id, { detail: 'Useful equipment for the next mission.', selected: false })) } };
  const scene = buildUiScreen(model, sizes[1], safe, state(), measure);
  for (const id of ['Sealer', 'Magazine', 'Suit', 'Turret', '@report-details']) {
    const hit = scene.hits.find(item => item.id === id);
    const visible = intersect(hit.rect, hit.clip);
    for (const axis of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(visible[axis] - hit.rect[axis]) < .01, id + ':' + axis);
  }
  assert.ok(scene.hits.find(item => item.id === 'continue'));
});

test('the co-op squad lobby fills the screen, keeps every control on it and gives each seat a plate', () => {
  const option = (id, selected) => btn(id, { selected, height: 44 });
  const lobby = {
    preview: { kind: 'image', src: 'media:bay' },
    rules: { kind: 'stack', children: [{ kind: 'grid', minColumn: 100, maxColumns: 3, children: [option('campaign', true), option('endless', false)] }] },
    suits: { kind: 'grid', minColumn: 140, maxColumns: 2, children: ['vanguard', 'wraith', 'lifeline', 'bathysphere'].map(id => btn(id, { variant: 'operator', height: 178 })) },
    invite: { kind: 'field', id: 'coop-link', action: 'coop-link', label: 'Invite link', value: 'http://host/?room=ABCDEFGH', readOnly: true },
    status: 'Ready up to deploy as a pair.', ready: '1 / 2',
    squad: [{ name: 'Alpha', suit: 'Lifeline', state: 'ready', you: true, host: true }, { name: 'Bravo', suit: 'Wraith', state: 'preparing' }, { empty: true, name: 'Optional third player' }],
  };
  const footer = [btn('coop-copy'), btn('coop-leave'), btn('coop-customize'), btn('coop-ready', { primary: true })];
  for (const size of [{ w: 1280, h: 720 }, { w: 1920, h: 1080 }, { w: 1024, h: 640 }]) {
    const scene = buildUiScreen({ id: 'coop-dialog', type: 'dialog', title: 'Miniaturization lab', kicker: 'ROOM ABCDEFGH', body: [], footer, lobby }, size, safe, state(), measure);
    const background = scene.draw.find(item => item.kind === 'image');
    assert.deepEqual(background.rect, { x: 0, y: 0, w: size.w, h: size.h }, 'the lab fills the screen');
    const plates = scene.draw.filter(item => item.kind === 'nameplate');
    assert.equal(plates.length, 3);
    for (let i = 1; i < plates.length; i++) assert.ok(plates[i].rect.x >= plates[i - 1].rect.x + plates[i - 1].rect.w, 'plates do not overlap');
    for (const id of ['coop-copy', 'coop-leave', 'coop-customize', 'coop-ready', '@back', 'campaign', 'endless', 'vanguard', 'coop-link']) {
      const hit = scene.hits.find(item => item.id === id);
      assert.ok(hit, id + ' is on screen');
      assert.ok(hit.rect.x >= 0 && hit.rect.x + hit.rect.w <= size.w && hit.rect.y + hit.rect.h <= size.h, id + ' fits');
    }
    const ready = scene.hits.find(item => item.id === 'coop-ready');
    assert.ok(ready.rect.h >= 60 && ready.rect.w >= 260, 'the ready button is the largest action');
    // Plates sit between the side columns, never under them.
    const panes = scene.panes.map(pane => pane.rect);
    for (const plate of plates) for (const pane of panes) assert.ok(plate.rect.x >= pane.x + pane.w || plate.rect.x + plate.rect.w <= pane.x || plate.rect.y >= pane.y + pane.h);
  }
  // Phones keep the tabbed dialog.
  const phone = buildUiScreen({ id: 'coop-dialog', type: 'dialog', title: 'Lab', body: [btn('suit')], left: [{ kind: 'image', src: 'media:bay' }], footer, lobby }, sizes[0], safe, state(), measure);
  assert.equal(phone.draw.filter(item => item.kind === 'nameplate').length, 0);
});

function armoryModel() {
  const group = (name, count) => Array.from({ length: count }, (_, i) => btn(name + i, { selected: !i }));
  return {
    type: 'dialog', id: 'armory-dialog', title: 'Armory', body: [],
    tabs: group('tab', 3), slots: group('slot', 4), parts: group('part', 5),
    options: group('option', 12), defaultFocus: 'option0',
    preview: { kind: 'preview', id: 'weapon' }, stats: { kind: 'grid', children: [] },
    footer: [btn('dom:armory-reset', { label: 'Reset carbine' }), btn('dom:armory-done')],
  };
}

test('armory keeps navigation, stats and exit outside the scrolling options', () => {
  for (const [w, h] of [[1280, 720], [1024, 600], [390, 844], [740, 360], [568, 320]]) {
    const model = armoryModel();
    const scene = buildUiScreen(model, { w, h }, safe, { scroll: { body: 300 } }, measure);
    const list = scene.panes.find(p => p.id === 'body');
    assert.ok(list.max > 0 && list.rect.h >= 48);
    const fixed = scene.hits.filter(item => !item.pane);
    for (const id of ['@back', '@armory-stats', 'dom:armory-done', 'tab2', w >= 1000 ? 'slot3' : '@armory-item']) {
      const hit = fixed.find(item => item.id === id);
      assert.ok(hit, id);
      assert.ok(hit.rect.h >= 44 && hit.rect.y + hit.rect.h <= h);
      assert.equal(hitTest(scene.hits, hit.rect.x + hit.rect.w / 2, hit.rect.y + hit.rect.h / 2).id, id);
    }
    assert.ok(list.rect.y + list.rect.h < fixed.find(item => item.id === '@armory-stats').rect.y);
  }
});

test('armory gamepad cycles slots and modes, restores stats focus and guards reset', () => {
  const ui = new GameUi(), calls = [];
  ui.active = true;
  ui.model = armoryModel();
  ui.bindings = { actions: new Map(), active: () => ui.model, activate: id => calls.push(id) };
  const draw = () => { ui.scene = buildUiScreen(ui.model, { w: 1280, h: 720 }, safe, ui.state, measure); };
  const pad = (edges, pressed = {}) => ui.menuGamepad({ edges, pressed, menuX: 0, menuY: 0 }, 100);
  draw();
  pad(1 << 4); pad(1 << 5); pad(1 << 6); pad(1 << 7);
  assert.deepEqual(calls, ['tab2', 'tab1', 'slot3', 'slot1']);
  ui.state.focus = 'option0';
  ui.key('ArrowDown');
  assert.equal(ui.state.focus, 'option1');
  ui.key('ArrowLeft');
  assert.equal(calls.pop(), 'part4');
  ui.state.focus = 'option1';
  pad(4, { reload: true }); draw();
  assert.equal(ui.state.popup.id, '@armory-stats');
  pad(32);
  assert.equal(calls.length, 4);
  pad(2, { back: true }); draw();
  assert.equal(ui.state.focus, 'option1');
  ui.activate(ui.model.footer[0]); draw();
  pad(1, { confirm: true });
  assert.equal(ui.state.popup, null);
  assert.equal(calls.length, 4);
  ui.activate(ui.model.footer[0]); draw();
  ui.key('ArrowDown'); ui.key('Enter');
  assert.equal(calls.at(-1), 'dom:armory-reset');
});

test('combat HUD reserves separate rows for reload, rounds and companion status', () => {
  const hud = {
    nodes: [], paths: [], markers: [], health: 100, ammo: '04', weapon: 'Needle Carbine',
    wave: '01 / 05', threats: '9 threats left', magazine: { size: 30, count: 4 },
    ammoState: 'MAGAZINE LOW', reloadKey: 'X', turret: 'Drone ready',
  };
  const draw = () => buildUiScreen({ id: 'game', type: 'combat', actions: {}, hud }, { w: 1280, h: 720 }, safe, state(), measure).draw;
  const scene = draw();
  const rounds = scene.find(item => item.kind === 'rounds').rect;
  // The key is marked as a keycap inside the line, not written in brackets.
  const warning = scene.find(item => item.text?.includes?.(keycap('X') + ' Reload')).rect;
  const companion = scene.find(item => item.text === hud.turret).rect;
  assert.ok(rounds.y + rounds.h <= warning.y && warning.y + warning.h <= companion.y);
  assert.ok(scene.some(item => item.text === '/ 30'));
  hud.magazine.hidden = true;
  assert.ok(!draw().some(item => item.kind === 'rounds' || item.text === '/ 30' || item.text === hud.ammo));
});

test('a briefing\'s film shows from underneath the canvas, which draws only its skip button', () => {
  for (const size of sizes) {
    const film = buildUiScreen({ id: 'campaign-briefing', type: 'intro', film: true, skip: 'briefing:skip', skipLabel: 'Skip briefing' }, size, safe, state(), measure);
    assert.ok(film.film, 'so the renderer leaves the canvas clear');
    assert.ok(!film.draw.some(item => item.kind === 'image'));
    assert.deepEqual(film.hits.map(hit => hit.id), ['briefing:skip'], 'one control: a tap, Enter and the pad all reach it');
    const studio = buildUiScreen({ id: 'studio-intro', type: 'intro', src: 'x' }, size, safe, state(), measure);
    assert.ok(!studio.film && studio.draw.some(item => item.kind === 'image'));
  }
});

test('a mission report shows the grade beside its title and what each part gave, and a lost one its cause first', () => {
  const grade = { letter: 'A', points: 78, note: 'New best', tip: 'Seal a node while its wound is small.', parts: ['Lowest tissue', 'Time', 'Accuracy', 'Best chain', 'Retries'].map(name => ({ name, value: '50%', points: 10, most: 20 })) };
  const base = { id: 'result-dialog', type: 'dialog', footer: ['replay', 'armory', 'menu'].map((id, i) => btn(id, { primary: !i })), left: [{ kind: 'image', src: 'media:art' }], body: [{ kind: 'text', text: 'Capillary Junction is open.', size: 14 }] };
  for (const size of sizes) for (const title of ['Artery secured', 'Arteriengabelung und Kapillarbett gesichert']) {
    const scene = buildUiScreen({ ...base, title, grade }, size, safe, state(), measure);
    const badge = scene.draw.find(item => item.kind === 'grade').rect, back = scene.hits.find(item => item.action === 'back')?.rect;
    assert.ok(badge.x + badge.w <= size.w && badge.y >= 0, title + ' at ' + size.w);
    if (back) assert.ok(badge.x + badge.w <= back.x || badge.y >= back.y + back.h, 'clear of Back at ' + size.w);
    assert.equal(scene.draw.filter(item => item.kind === 'grade-part').length, 5);
  }
  const downfall = { label: 'Suit lost to', name: 'Virion', advice: 'Step sideways during the windup and it sails past.', close: '7 pathogens left in wave 4 of 5.' };
  for (const size of sizes) {
    const scene = buildUiScreen({ ...base, title: 'Mission failed', downfall, left: [{ kind: 'image', src: 'a.webp', portrait: true }] }, size, safe, state(), measure);
    const at = words => scene.draw.findIndex(item => item.text === words);
    assert.ok(at('VIRION') > 0 && at('VIRION') < at(downfall.advice) && at(downfall.advice) < at(downfall.close) && at(downfall.close) < at('Capillary Junction is open.'));
    assert.ok(!scene.draw.find(item => item.src === 'a.webp').cover, 'the whole of it is shown');
    // The way back into the fight is the main button.
    const primary = scene.hits.filter(item => item.primary);
    assert.deepEqual(primary.map(item => item.id), ['replay']);
  }
});

test('the run of kills stands clear of the crosshair and a raised sight, and goes when it ends', () => {
  const run = { count: 3, points: 435, left: 1, pop: 1 };
  const draw = (size, extra) => buildUiScreen(combat(size, false, extra), size, safe, state(), measure).draw.find(item => item.kind === 'run');
  for (const size of sizes) {
    const item = draw(size, { run });
    assert.deepEqual([item.points, item.times], ['+435', '×3']);
    assert.equal(item.scale, undefined, 'placed in screen pixels, so not zoomed with the layout again');
    assert.ok(item.rect.x >= size.w / 2 + 60 && item.rect.y + item.rect.h <= size.h / 2, size.w + 'x' + size.h);
    assert.ok(item.rect.x + item.rect.w <= size.w);
    // The housing of a raised sight reaches about a seventh of the window's height to each side.
    const raised = draw(size, { run, aiming: true });
    assert.ok(raised.rect.x >= Math.min(size.w - 96, size.w / 2 + size.h * .15) && raised.rect.x + raised.rect.w <= size.w, size.w + 'x' + size.h + ' sights up');
    assert.equal(draw(size, { run: { ...run, left: 0 } }), undefined);
    assert.equal(draw(size, { run: { ...run, count: 1, points: 0 } }), undefined, 'one worthless kill says nothing');
  }
});
