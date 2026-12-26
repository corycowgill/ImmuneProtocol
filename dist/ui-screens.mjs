import { padLabel } from './keybinds.mjs';
import { translate, upper, verbatim } from './i18n.mjs';
import { UiLayout, fitLine, lines } from './ui-core.mjs';
import { buildCombat } from './ui-combat.mjs';
import { UI_THEME as T } from './ui-theme.mjs';

const text = (value, size = 15, color) => ({ kind: 'text', text: value, size, color });
const heading = (value, size = 30) => ({ kind: 'heading', text: upper(value ?? ''), size });
const section = value => ({ kind: 'section', text: value });
const grid = (children, minColumn = 170, maxColumns = 6) => ({ kind: 'grid', children: children.filter(Boolean), minColumn, maxColumns });
const button = (id, label, extra = {}) => ({ kind: 'button', id, action: id, text: label, size: 15, ...extra });
const polish = node => !node ? node : ({ ...node,
  ...(node.kind === 'text' && node.size === 14 ? { size: 15 } : {}),
  ...(node.kind === 'heading' && node.size <= 26 ? { text: upper(node.text), size: 23, color: T.paper } : {}),
  ...(node.kind === 'button' ? { size: 15 } : {}),
  ...(node.children ? { children: node.children.filter(Boolean).map(polish) } : {}),
});
const tabsFor = (ui, views, selected, rect, full) => {
  const items = views.map(view => button('@view:' + view.id, view.text, { selected: view.id === selected, variant: 'tab', height: 44 }));
  ui.flow([grid(items, 95, items.length)], rect, full);
};
const selectedView = (model, state, views) => views.find(view => view.id === state.pages?.[model.id]) ?? views[0];
function pane(ui, id, nodes, r, label) {
  // Every content pane shares the HUD's clipped-corner frame, so menus and combat read as one UI.
  ui.add({ kind: 'panel', hud: true, accent: '#c8f79470', top: 'rgba(16,26,34,.84)', bottom: 'rgba(8,13,18,.9)' }, r);
  const pad = r.w < 220 ? 10 : 16, padY = r.h < 320 ? 8 : 14;
  if (label) ui.add(section(label), { x: r.x + pad, y: r.y + 13, w: r.w - pad * 2, h: 26 });
  ui.pane(id, nodes.filter(Boolean), { x: r.x + pad, y: r.y + (label ? 48 : padY), w: r.w - pad * 2, h: Math.max(24, r.h - (label ? 61 : padY * 2)) });
}

// How tall that pane is with everything in it, up to `r`: a short page does not stand in a tall
// empty frame.
function paneHeight(ui, nodes, r, label) {
  const pad = r.w < 220 ? 10 : 16, padY = r.h < 320 ? 8 : 14, inner = r.w - pad * 2;
  const content = nodes.filter(Boolean).reduce((sum, node, i) => sum + ui.height(node, inner) + (i ? 12 : 0), 0);
  return Math.min(r.h, content + (label ? 61 : padY * 2));
}
// Wide enough in every language.
const headButtonWidth = (ui, label, icon) => Math.ceil(ui.measure(upper(label), 14, 700) + label.length * .5 + (icon ? 31 : 0) + 26);
// The way back, its words ending on the page's right margin.
function backButton(ui, area, label, icon) {
  const w = Math.max(76, headButtonWidth(ui, label, icon));
  ui.add(button('@back', label, { variant: 'ghost', ...(icon ? { icon } : {}) }), { x: area.x + area.w - w + 12, y: area.y, w, h: 44 });
}

// Plain models and resource keys; no browser layout or platform-specific input.
export function buildUiScreen(model, size, safe, state, measure) {
  const ui = new UiLayout(measure, state.scroll), { w, h } = size;
  const edge = w < 600 || h < 500 ? 16 : 40;
  const x = Math.max(edge, safe.left), right = Math.max(edge, safe.right), top = Math.max(h < 500 ? 8 : 20, safe.top), bottom = Math.max(12, safe.bottom);
  const area = { x, y: top, w: w - x - right, h: h - top - bottom }, full = { x: 0, y: 0, w, h };
  const scene = { type: model.type, film: !!model.film, background: model.type === 'combat' || model.type === 'intro' || model.background === false ? null : model.background ?? 'assets/hero.webp', modal: model.type === 'dialog', draw: ui.draw, hits: ui.hits, panes: ui.panes, scope: model.id };
  if (model.type === 'intro') {
    // A film shows through from underneath (ui.css); the studio's own intro is a canvas, drawn here.
    if (!model.film) ui.add({ kind: 'image', src: model.src }, full);
    const skipWidth = model.skipLabel ? 172 : 144;
    // A dark pill keeps the prompt readable over bright video frames.
    ui.add({ kind: 'panel', color: '#05080acc', border: '#ffffff2e' }, { x: w - right - skipWidth - 4, y: h - bottom - 50, w: skipWidth + 8, h: 52 });
    ui.add(button(model.skip ?? 'intro:skip', model.skipLabel ?? 'Skip intro', { variant: 'ghost', icon: 'arrow' }), { x: w - right - skipWidth, y: h - bottom - 48, w: skipWidth, h: 48 });
  } else if (model.type === 'loading') {
    const compact = h < 500, width = Math.min(650, area.w), y = top + (compact ? 10 : h * .14);
    ui.add({ kind: 'icon', icon: 'shield', color: T.green }, { x, y, w: 26, h: 26 });
    ui.add({ ...text(model.eyebrow || 'NANO RESPONSE', 11, T.green), tracking: 1.4 }, { x: x + 40, y: y + 7, w: width - 40, h: 20 });
    const title = heading(model.title, compact ? 38 : 64), titleH = ui.height(title, width);
    ui.add(title, { x, y: y + 44, w: width, h: titleH });
    ui.add(text(model.detail, compact ? 14 : 16, T.muted), { x, y: y + 56 + titleH, w: width, h: 64 });
    const progress = [text(model.status, 13, T.muted), { kind: 'meter', text: model.failed ? 'PREPARATION INTERRUPTED' : 'PREPARING INSERTION', value: model.progress, detail: model.progress + '%', color: model.failed ? T.hot : T.green, thick: 5, glowHead: true }, ...(model.failed ? [button('loading:retry', 'Retry loading', { primary: true, icon: 'reset' })] : [text(model.quote, 12, T.muted)])];
    // It stands on the bottom margin however many lines it takes.
    const progressH = ui.height({ kind: 'stack', children: progress }, width), py = Math.max(y + titleH + 126, h - Math.max(bottom, compact ? 12 : 28) - progressH);
    ui.flow(progress, { x, y: py, w: width, h: progressH }, full);
  } else if (model.type === 'menu') buildMenu(ui, model, area, full, size);
  else if (model.type === 'combat') buildCombat(ui, model, area, full, size, state);
  else if (['new-campaign-dialog', 'profile-delete-dialog', 'ui-recovery'].includes(model.id)) buildConfirmation(ui, model, area, full, size);
  else if (model.id === 'coop-dialog' && model.lobby && w >= 1000 && h >= 600) buildSquadLobby(ui, model, area, full, size);
  else if (model.id === 'armory-dialog' && model.slots) buildArmory(ui, model, area, state);
  else buildDialog(ui, model, area, full, size, state, measure);
  if (state.popup) {
    const popup = state.popup, start = ui.draw.length, pw = Math.min(620, area.w), px = (w - pw) / 2, closeW = Math.max(100, headButtonWidth(ui, 'Close', 'close'));
    ui.add({ kind: 'panel', color: '#05090ef5', border: '#0000' }, full);
    const title = heading(popup.label || 'Choose an option', 30), th = ui.height(title, pw - closeW - 10), contentY = top + th + 30;
    ui.add(title, { x: px, y: top + 8, w: pw - closeW - 10, h: th });
    ui.hits.length = 0; ui.panes.length = 0;
    ui.add(button('@close-popup', 'Close', { icon: 'close', variant: 'ghost' }), { x: px + pw - closeW, y: top, w: closeW, h: 44 });
    const options = popup.body?.map(polish) ?? popup.options.map((o, index) => button('@option:' + index, o.text, { selected: o.value === popup.value, disabled: o.disabled, grade: o.grade, record: o.record, height: o.record ? 64 : undefined }));
    pane(ui, 'popup', options, { x: px, y: contentY, w: pw, h: Math.max(40, h - bottom - contentY) });
    scene.accessDraw = ui.draw.slice(start);
  }
  scene.toast = ui.toast; scene.footerTop = ui.footerTop;
  return scene;
}

function buildMenu(ui, model, area, full, size) {
  const { w, h } = size, { x, y: top } = area, landscape = w > h && h < 540, phone = w < 600;
  ui.add({ kind: 'icon', icon: 'shield', color: T.green }, { x, y: top + 5, w: 28, h: 28 });
  // The active operator, left of the audio and settings buttons; on phones just the emblem.
  let brandRoom = 0;
  if (model.profile) {
    const chipW = phone ? 44 : Math.min(250, Math.max(150, ui.measure(model.profile.name ?? '', 15, 800) + 96));
    ui.add({ ...model.profile, kind: 'profile-chip', compact: phone }, { x: x + area.w - 104 - chipW, y: top, w: chipW, h: 44 });
    brandRoom = chipW + 8;
  }
  ui.add({ ...text(phone ? 'HALLUCINATED GAMES' : 'HALLUCINATED GAMES / NANO RESPONSE', 10, T.muted), tracking: 1.1, ...(model.brand ? { id: model.brand.id, action: model.brand.action, label: 'Visit Hallucinated Games' } : {}) }, { x: x + 40, y: top + 12, w: Math.max(100, area.w - 152 - brandRoom), h: 32 });
  ui.add({ ...model.mute, icon: model.mute?.selected ? 'muted' : 'volume', iconOnly: true, text: '' }, { x: x + area.w - 96, y: top, w: 44, h: 44 });
  ui.add({ ...model.settings, icon: 'settings', iconOnly: true, text: '' }, { x: x + area.w - 44, y: top, w: 44, h: 44 });
  ui.add({ kind: 'rule' }, { x, y: top + 51, w: area.w, h: 1 });
  const y = top + (landscape ? 74 : 80), leftW = landscape ? area.w * .44 : Math.min(550, area.w);
  ui.add({ ...text('A VERY SMALL OPERATION', 10, T.green), tracking: 2 }, { x, y, w: leftW, h: 18 });
  let logoSize = landscape ? Math.min(62, leftW * .17) : phone ? 66 : Math.min(86, h * .12);
  // The operator record is a slim strip under the menu, in the shaded text column, so it no longer
  // covers the key art. On a short window the rows close up to make room for it, then the title does:
  // a saved campaign adds a row, and the last choice must not slide out of sight.
  const floor = h - Math.max(16, h - area.y - area.h), stripY = floor - 46, rows = Math.ceil((model.buttons.length - 1) / 2);
  const navTop = () => landscape ? y : y + 119 + logoSize * 1.8;
  const fits = rowH => navTop() + 90 + rows * (rowH + 4) <= stripY;
  if (!phone && !landscape) { const whole = logoSize; while (logoSize > 56 && !fits(44)) logoSize -= 2; if (!fits(44)) logoSize = whole; }
  const logoY = y + 28, logoH = logoSize * 1.8;
  ui.add({ ...heading(verbatim('IMMUNE'), logoSize), lineHeight: .9 }, { x, y: logoY, w: leftW, h: logoSize });
  ui.add({ ...heading(verbatim('PROTOCOL'), logoSize), color: T.green, lineHeight: .9 }, { x, y: logoY + logoSize * .9, w: leftW, h: logoSize });
  ui.add(text(model.detail, landscape ? 14 : 15, '#c1cdd2'), { x, y: logoY + logoH + 15, w: Math.min(450, leftW), h: landscape ? 64 : 52 });
  const icons = { deploy: 'arrow', 'new-campaign': 'reset', 'mission-select': 'target', 'endless-open': 'infinity', 'coop-open': 'users', 'armory-open': 'weapon', 'achievements-open': 'trophy', guide: 'shield', manual: 'book' };
  const navX = landscape ? x + leftW + 26 : x, navY = navTop();
  const navW = landscape ? area.w - leftW - 26 : Math.min(550, area.w);
  const strip = !phone && !landscape && model.operator && fits(44), rowH = landscape || strip && !fits(48) ? 44 : 48;
  const nav = model.buttons.map((b, i) => ({ ...b, primary: i === 0, variant: i === 0 ? b.variant : 'menu', size: i === 0 ? (landscape ? (w < 750 ? 14 : 16) : 17) : landscape ? 17 : 21, icon: icons[b.id?.replace(/^dom:/, '')] ?? 'arrow', height: i === 0 ? (landscape ? 68 : 76) : rowH, detail: i === 0 ? b.detail : null }));
  const nodes = [nav[0], { ...grid(nav.slice(1), phone ? 145 : 160, 2), gap: 4 }, ...(model.notices ?? []).map(note => text(note, 12, '#ffca96'))];
  ui.pane('menu-actions', nodes, { x: navX, y: navY, w: navW, h: (strip ? stripY - 4 : floor) - navY });
  if (strip) {
    const best = /^[\s—–-]*$/.test(model.operator.best ?? '') ? 'No runs yet' : model.operator.best;
    const sw = Math.min(550, area.w);
    ui.add({ kind: 'panel', hud: true, accent: '#c8f79470' }, { x, y: stripY, w: sw, h: 46 });
    const cells = [['OPERATOR', model.profile?.name ?? ''], ['SECURED', model.operator.progress], ['BEST SCORE', best], ['DIFFICULTY', model.operator.difficulty]];
    const cw = (sw - 24) / cells.length;
    cells.forEach(([label, value], i) => {
      ui.add({ ...text(label, 9, i ? T.muted : T.green), weight: 700, tracking: 1.2 }, { x: x + 14 + i * cw, y: stripY + (i || value ? 8 : 17), w: cw - 8, h: 14 });
      if (value) ui.add({ ...text(value, fitLine(value, cw - 8, ui.measure, 15, 700, 10), T.paper), weight: 700 }, { x: x + 14 + i * cw, y: stripY + 22, w: cw - 8, h: 20 });
    });
  }
}

function buildConfirmation(ui, model, area, full, size) {
  const width = Math.min(610, area.w), pad = size.w < 600 ? 20 : 30, x = (size.w - width) / 2, inner = width - pad * 2;
  const title = heading(model.title, size.h < 500 ? 32 : 42), body = model.body.map(polish), destructive = ['new-campaign-dialog', 'profile-delete-dialog'].includes(model.id), actions = model.footer.map((b, i) => ({ ...polish(b), tone: destructive && i === 1 ? 'danger' : undefined, primary: destructive ? i === 1 : b.primary }));
  const controls = grid(actions, 230, 2), titleH = ui.height(title, inner), bodyH = ui.height({ kind: 'stack', children: body }, inner), actionsH = ui.height(controls, inner);
  const height = Math.min(area.h, 110 + titleH + bodyH + actionsH), y = Math.max(area.y, (size.h - height) / 2);
  ui.add({ kind: 'panel', color: '#111c24fc', border: '#a4c1cc50' }, { x, y, w: width, h: height });
  ui.add({ ...text(model.id === 'profile-delete-dialog' ? 'OPERATOR / SAVE DATA' : destructive ? 'CAMPAIGN / CHECKPOINT' : 'SYSTEM RECOVERY', 10, T.hot), tracking: 1.4 }, { x: x + pad, y: y + 22, w: inner, h: 18 });
  ui.add(title, { x: x + pad, y: y + 50, w: inner, h: titleH });
  ui.pane('body', body, { x: x + pad, y: y + 62 + titleH, w: inner, h: Math.max(28, height - 94 - titleH - actionsH) });
  ui.flow([controls], { x: x + pad, y: y + height - actionsH - 18, w: inner, h: actionsH }, full);
}

// What each part of a mission's grade gave, and what would lift the weakest of them.
const gradeRows = ({ points, note, parts, tip }) => [section(['Mission grade', points + ' / 100', note].filter(Boolean).join(' · ')),
  { kind: 'stack', gap: 4, children: parts.map(part => ({ kind: 'grade-part', text: part.name, detail: part.value, points: part.points, most: part.most, height: 22 })) },
  ...(tip ? [text(tip, 14, '#ffc888')] : [])];
// What the mission was lost to, how to beat it, and how close it was.
const downfallRows = ({ label, name, advice, close }) => [section(label), heading(name, 26), text(advice, 15), ...(close ? [text(close, 14, '#ffc888')] : [])];

function buildDialog(ui, model, area, full, size, state, measure) {
  const { w, h } = size, { x, y: top } = area, short = h < 500, phone = w < 650;
  const nominalSize = short ? 32 : phone ? 36 : 46, badge = model.grade ? nominalSize + 14 : 0;
  const titleWidth = area.w - (model.canBack === false ? 0 : 132) - badge;
  const widestWord = Math.max(1, ...upper(model.title).split(/\s+/).map(word => measure(word, nominalSize, 800)));
  const titleSize = Math.max(18, Math.min(nominalSize, nominalSize * titleWidth / widestWord));
  const titleLines = lines(model.title, titleWidth, measure, titleSize, 800), titleH = titleLines.length * titleSize * 1.04;
  const kicker = upper(model.kicker || 'IMMUNE PROTOCOL / FIELD SYSTEMS');
  ui.add({ ...text(kicker, fitLine(kicker, area.w - 112, measure, 10, 500, 7.5, 1.2), T.muted), tracking: 1.2 }, { x, y: top + 1, w: area.w - 112, h: 15 });
  ui.add({ ...heading(model.title, titleSize), color: model.tone === 'good' ? T.green : model.tone === 'bad' ? '#ff977d' : undefined }, { x, y: top + 22, w: titleWidth, h: titleH });
  // The grade stands at the end of the title.
  if (badge) ui.add({ kind: 'grade', text: model.grade.letter, label: 'Mission grade', detail: model.grade.letter }, { x: x + Math.max(...titleLines.map(line => measure(upper(line), titleSize, 800))) + 14, y: top + 22 + titleH - titleSize * 1.02, w: titleSize, h: titleSize });
  if (model.canBack !== false) backButton(ui, area, 'Back', 'back');
  let y = Math.round(top + titleH + 38);
  ui.add({ kind: 'rule' }, { x, y: y - 8, w: area.w, h: 1 });
  // On a phone held sideways, a footer that only goes back would cost half the page; the header has it.
  const spare = short && ['manual-dialog', 'achievements-dialog'].includes(model.id);
  const footer = (spare ? [] : model.footer ?? []).map(b => ({ ...polish(b), detail: null, align: 'center', ...(short ? { height: 44 } : {}) }));
  // The main action stands at the far right on every screen.
  if (!phone) footer.sort((a, b) => !!a.primary - !!b.primary);
  let footerGrid = grid(footer, phone ? 145 : 160, 5), footerWidth = area.w;
  if (!phone && footer.length && footer.length <= 4) footerWidth = Math.min(area.w, footer.length * 205 + (footer.length - 1) * 10);
  const columns = ui.columns(footerGrid, footerWidth);
  if (footer.length > columns) footerGrid = { kind: 'stack', children: Array.from({ length: Math.ceil(footer.length / columns) }, (_, i) => grid(footer.slice(i * columns, (i + 1) * columns), phone ? 145 : 160, columns)) };
  const footerH = footer.length ? ui.height(footerGrid, footerWidth) + 22 : 0;
  if (model.tabs?.length) { const tabs = grid(model.tabs.map(b => ({ ...polish(b), variant: 'tab', detail: null, height: 44 })), 95, model.tabs.length); ui.flow([tabs], { x, y, w: area.w, h: 44 }, full); y += 56; }
  const bodyH = Math.max(40, h - (h - top - area.h) - footerH - y - 8), r = { x, y, w: area.w, h: bodyH };
  const compactOperators = node => ({ ...node, ...(short && node.variant === 'operator' ? { height: 74, compact: true } : {}), ...(node.children ? { children: node.children.map(compactOperators) } : {}) });
  const verdict = model.downfall ? downfallRows(model.downfall) : model.grade ? gradeRows(model.grade) : [];
  const body = [...verdict, ...model.body.map(polish)].map(compactOperators), left = model.left?.map(polish), sidebar = model.sidebar?.map(b => ({ ...polish(b), src: model.id === 'guide-dialog' ? b.src : null, detail: b.disabled ? b.detail : null, size: 14, thumbnail: 40, height: b.disabled && b.detail ? undefined : b.record ? 64 : model.id === 'guide-dialog' ? 56 : 48 }));
  if (model.id === 'pause-dialog' && model.pauseActions) {
    if (phone) pane(ui, 'body', [...body, section('Mission controls'), ...model.pauseActions.map(polish)], r);
    else {
      const aw = Math.min(330, r.w * .36), actions = model.pauseActions.map(polish).map(n => short ? { ...n, height: 44 } : n), label = short ? null : 'Mission controls';
      const left = { ...r, w: aw }, right = { ...r, x: x + aw + 24, w: r.w - aw - 24 };
      left.h = right.h = Math.max(paneHeight(ui, actions, left, label), paneHeight(ui, body, right, 'Mission status'));
      pane(ui, 'pause-actions', actions, left, label); pane(ui, 'body', body, right, 'Mission status');
    }
  } else if (model.id === 'settings-dialog') {
    const groups = model.settingsGroups?.map(g => ({ ...g, nodes: g.nodes.map(polish) }));
    if (groups && short) {
      const compact = node => ({ ...node, compact: true });
      pane(ui, 'body', groups.flatMap(g => [section(g.text), grid(g.nodes.filter(n => n.kind !== 'text').map(compact), 210, 2)]), r);
    } else if (groups && !phone) {
      // Controls and Video on the left; Audio, Accessibility and anything later on the right.
      const cw = (r.w - 24) / 2, rows = g => [section(g.text), ...g.nodes.map(n => n.kind === 'text' ? { ...n, size: 12 } : n)];
      pane(ui, 'body', groups.slice(0, 2).flatMap(rows), { ...r, w: cw });
      pane(ui, 'audio', groups.slice(2).flatMap(rows), { ...r, x: x + cw + 24, w: cw });
    }
    else pane(ui, 'body', groups ? groups.flatMap(g => [section(g.text), ...g.nodes]) : body, { ...r, x: x + Math.max(0, (r.w - 900) / 2), w: Math.min(900, r.w) });
  } else if (model.report) {
    const art = !short && !phone && r.h > 460 && model.left?.[0]?.kind === 'image' ? [{ ...model.left[0], cover: true }] : [];
    const summary = [...art, ...model.report.summary.map(polish), button('@report-details', 'Full mission details', { height: 44 })];
    const decision = model.report.options ? [section(model.report.label), grid(model.report.options.map(option => ({ ...polish(option), variant: 'reward', ...(short ? { least: 80 } : {}) })), 145, 2)] : model.report.forecast.map(polish);
    decision.push(...verdict);
    if (!phone) {
      const sw = Math.min(330, r.w * .34), side = { ...r, w: sw }, main = { ...r, x: x + sw + 24, w: r.w - sw - 24 };
      side.h = main.h = Math.max(paneHeight(ui, summary, side), paneHeight(ui, decision, main));
      pane(ui, 'summary', summary, side); pane(ui, 'body', decision, main);
    }
    else pane(ui, 'body', [...decision, section('Mission summary'), ...summary], r);
  } else if (model.views?.length > 4 && r.w < 640) {
    // Too many sections for a tab row on a narrow screen: one picker, like the mission list.
    const current = selectedView(model, state, model.views);
    ui.add({ kind: 'choice', id: '@views', action: '@views', actionOptions: true, text: current.text, value: '@view:' + current.id, options: model.views.map(view => ({ value: '@view:' + view.id, text: view.text })), label: '' }, { ...r, h: 48 });
    pane(ui, 'body', current.body.map(polish), { ...r, y: r.y + 60, h: Math.max(40, r.h - 60) });
  } else if (model.views?.length) {
    const current = selectedView(model, state, model.views); tabsFor(ui, model.views, current.id, r, full);
    pane(ui, 'body', current.body.map(polish), { ...r, y: r.y + 56, h: Math.max(40, r.h - 56) });
  } else if (model.id === 'mission-dialog' && model.briefing) {
    let content = { ...r };
    if (!phone) { const sideW = Math.min(220, r.w * .24); pane(ui, 'sidebar', sidebar, { ...r, w: sideW }, 'Operations'); content = { ...r, x: r.x + sideW + 20, w: r.w - sideW - 20 }; }
    else { ui.add({ kind: 'choice', id: '@sidebar', action: '@sidebar', text: model.selection, value: '', options: model.sidebar.map(n => ({ value: n.action, text: n.text, disabled: n.disabled, grade: n.grade, record: n.record })), label: '' }, { ...r, h: 48 }); content.y += 60; content.h -= 60; }
    // Why the last deployment came to nothing, above whichever page is open.
    if (model.notice) {
      const notice = text(model.notice.text, 13, '#ffca96'), noticeH = ui.height(notice, content.w);
      ui.add(notice, { x: content.x, y: content.y, w: content.w, h: noticeH }); content.y += noticeH + 10; content.h -= noticeH + 10;
    }
    const briefing = model.briefing.map(polish).map(n => n.kind === 'image' ? { ...n, height: short ? 96 : 230, cover: true, caption: short ? model.briefing[1]?.text : undefined } : n).filter((n, i) => !short || i !== 1).map(n => short && n.kind === 'text' ? { ...n, size: 13 } : n), config = model.configuration.map(polish);
    if (w >= 1100) { const cw = (content.w - 20) * .48; pane(ui, 'body', briefing, { ...content, w: cw }, 'Mission briefing'); pane(ui, 'configuration', config, { ...content, x: content.x + cw + 20, w: content.w - cw - 20 }, 'Deployment setup'); }
    else { const views = [{ id: 'briefing', text: 'Briefing', body: briefing }, { id: 'configuration', text: 'Loadout', body: config }], current = selectedView(model, state, views); tabsFor(ui, views, current.id, content, full); pane(ui, 'body', current.body, { ...content, y: content.y + 54, h: Math.max(35, content.h - 54) }); }
  } else if (model.id === 'guide-dialog' && model.specimen) {
    let content = { ...r };
    if (!phone) { const sideW = Math.min(254, r.w * .28); pane(ui, 'sidebar', sidebar, { ...r, w: sideW }, 'Pathogen index'); content = { ...r, x: r.x + sideW + 20, w: r.w - sideW - 20 }; }
    else { ui.add({ kind: 'choice', id: '@sidebar', action: '@sidebar', text: model.selection, value: '', options: model.sidebar.map(n => ({ value: n.action, text: n.text, disabled: n.disabled })), label: '' }, { ...r, h: 48 }); content.y += 60; content.h -= 60; }
    // "Provoke" is the stage's one action: an accent button with an icon, centred under it at its own width.
    const provoke = n => ({ ...n, primary: true, icon: 'bolt', height: 44, fitWidth: Math.ceil(measure(upper(n.text), 14, 700) + .5 * String(n.text).length + 24 + 31 + 12) });
    const specimen = model.specimen.map(polish).map(n => n.kind === 'preview' ? { ...n, height: Math.max(120, Math.min(w >= 1100 ? 520 : 400, content.h - (w >= 1100 ? 117 : content.h - 54 < 320 ? 126 : 138))), cover: true } : n.kind === 'button' ? provoke(n) : n), intel = model.intel.map(polish);
    if (w >= 1100) { const cw = (content.w - 20) * .56; pane(ui, 'body', specimen, { ...content, w: cw }, 'Live specimen'); pane(ui, 'intel', intel, { ...content, x: content.x + cw + 20, w: content.w - cw - 20 }, 'Field intelligence'); }
    else { const views = [{ id: 'specimen', text: 'Specimen', body: specimen }, { id: 'intel', text: 'Intel', body: intel }], current = selectedView(model, state, views); tabsFor(ui, views, current.id, content, full); pane(ui, 'body', current.body, { ...content, y: content.y + 54, h: Math.max(35, content.h - 54) }); }
  } else if (model.id === 'result-dialog' && left?.length) {
    // The report beside the mission's own picture, both as tall as the report needs.
    const whole = { cover: !left[0].portrait };
    if (phone) pane(ui, 'body', [...left.map(n => ({ ...n, height: Math.min(170, r.h * .3), ...whole })), ...body], r);
    else {
      const artW = Math.min(680, r.w * (left[0].portrait ? .36 : .48)), side = { ...r, x: x + artW + 24, w: r.w - artW - 24 };
      side.h = Math.max(Math.min(r.h, artW * 9 / 16), paneHeight(ui, body, side));
      ui.add({ ...left[0], ...whole }, { ...r, w: artW, h: side.h }); pane(ui, 'body', body, side);
    }
  } else if (left?.length && !phone) {
    const leftW = Math.min(720, r.w * .57), content = { ...r, x: x + leftW + 24, w: r.w - leftW - 24 };
    const displayLeft = short && model.id === 'coop-dialog' ? [left[0], { ...text(model.squadText, 11, T.muted), height: 36, maxLines: 2 }] : left;
    const previewNodes = displayLeft.map(n => n.kind === 'preview' || n.kind === 'image' ? { ...n, height: short ? Math.max(80, r.h - (model.id === 'coop-dialog' ? 64 : 16)) : Math.max(175, Math.min(370, r.h - 180)), cover: true } : n);
    pane(ui, 'preview', previewNodes, { ...r, w: leftW }); pane(ui, 'body', body, content);
  } else if (left?.length && phone) {
    if (model.id === 'coop-dialog') {
      const views = [{ id: 'squad', text: 'Squad', body: left.map(n => n.kind === 'image' ? { ...n, height: 220, cover: true } : n) }, { id: 'suits', text: 'Suit selection', body }], current = selectedView(model, state, views);
      tabsFor(ui, views, current.id, r, full); pane(ui, 'body', current.body, { ...r, y: r.y + 54, h: Math.max(35, r.h - 54) });
    } else pane(ui, 'body', [...left, ...body], r);
  } else if (sidebar?.length && !phone) {
    const sw = Math.min(230, r.w * .25); pane(ui, 'sidebar', sidebar, { ...r, w: sw }); pane(ui, 'body', body, { ...r, x: x + sw + 24, w: r.w - sw - 24 });
  } else {
    const max = model.id === 'extraction-dialog' ? 1040 : model.id === 'coop-dialog' ? 900 : 1100;
    const page = { ...r, x: x + Math.max(0, (r.w - max) / 2), w: Math.min(max, r.w) };
    pane(ui, 'body', body, { ...page, h: paneHeight(ui, body, page) });
  }
  if (footer.length) {
    const fy = h - (h - top - area.h) - footerH;
    ui.footerTop = fy;
    ui.add({ kind: 'panel', color: '#0b131bf5', border: '#0000' }, { x: 0, y: fy - 3, w, h: h - fy + 3 });
    ui.add({ kind: 'rule' }, { x, y: fy - 3, w: area.w, h: 1 });
    ui.flow([footerGrid], { x: x + area.w - footerWidth, y: fy + 10, w: footerWidth, h: footerH }, full);
    if (w >= 1100 && area.w - footerWidth > 220) ui.add(text('FIELD SYSTEMS / NANO RESPONSE', 10, T.faint), { x, y: fy + 27, w: area.w - footerWidth - 20, h: 18 });
  }
}
// The co-op room as a squad lobby: the lab fills the screen with the squad on its pads, the
// host's match settings down the left, suits down the right, a name plate under each seat and a
// large ready button with the squad's ready count. Phones and short screens keep the dialog layout.
function buildSquadLobby(ui, model, area, full, size) {
  const { w, h } = size, lobby = model.lobby, { x, y: top } = area;
  if (lobby.preview) ui.add({ ...lobby.preview, kind: 'image', cover: true }, full);
  const side = Math.min(640, w * .42), shade = '#05090e';
  ui.add({ kind: 'shade', direction: 'down', from: shade + 'e6', to: shade + '00' }, { x: 0, y: 0, w, h: 160 });
  ui.add({ kind: 'shade', direction: 'right', from: shade + 'f2', to: shade + '00' }, { x: 0, y: 0, w: side, h });
  ui.add({ kind: 'shade', direction: 'left', from: shade + 'f2', to: shade + '00' }, { x: w - side, y: 0, w: side, h });
  ui.add({ kind: 'shade', direction: 'up', from: shade + 'fa', to: shade + '00' }, { x: 0, y: h - 320, w, h: 320 });

  ui.add({ ...text(model.kicker, 10, T.green), tracking: 1.4 }, { x, y: top + 1, w: area.w - 140, h: 15 });
  ui.add(heading(model.title, 46), { x, y: top + 20, w: area.w - 140, h: 48 });
  if (model.canBack !== false) backButton(ui, area, 'Back', 'back');

  // The footer: ready count and status on the left, the room's actions and a large ready button on the right.
  const readyH = 60, fy = top + area.h - readyH;
  const footer = (model.footer ?? []).map(polish), ready = footer.find(b => b.primary);
  let bx = x + area.w;
  if (ready) {
    bx -= 280;
    ui.add({ ...ready, size: 22, height: readyH, detail: null, icon: 'arrow' }, { x: bx, y: fy, w: 280, h: readyH });
  }
  for (const action of footer.filter(b => b !== ready).reverse()) {
    bx -= 186;
    ui.add({ ...action, detail: null, height: 48, variant: 'ghost' }, { x: bx, y: fy + 6, w: 176, h: 48 });
  }
  ui.add({ ...text('SQUAD READY', 10, T.muted), tracking: 1.4 }, { x, y: fy + 2, w: 140, h: 14 });
  ui.add({ ...heading(lobby.ready, 36), color: T.green }, { x, y: fy + 18, w: 140, h: 40 });
  // The whole sentence, made a little smaller where the room beside the buttons is narrow.
  const statusW = Math.max(80, bx - x - 170), statusH = 58;
  let statusSize = 13;
  while (statusSize > 10 && lines(lobby.status, statusW, ui.measure, statusSize).length * statusSize * 1.4 > statusH) statusSize -= .5;
  ui.add({ ...text(lobby.status, statusSize, T.muted), maxLines: 4 }, { x: x + 150, y: fy + 4, w: statusW, h: statusH });

  // Settings and suits in side columns; on narrower screens the suits join the settings column.
  const colTop = top + 92, colBottom = fy - 22, colH = colBottom - colTop;
  const left = Math.round(Math.min(400, Math.max(320, w * .25))), right = Math.round(Math.min(380, Math.max(300, w * .23)));
  const compact = node => ({ ...node, ...(node.variant === 'operator' && colH < 520 ? { height: 74, compact: true } : {}), ...(node.children ? { children: node.children.map(compact) } : {}) });
  const rules = polish(lobby.rules), suits = lobby.suits && compact(polish(lobby.suits)), invite = lobby.invite && polish(lobby.invite);
  // Each column is as tall as what it holds, up to the space above the footer (then it scrolls).
  const fit = (nodes, width, label) => Math.min(colH, (label ? 61 : 28) + nodes.filter(Boolean)
    .reduce((sum, node, index) => sum + ui.height(node, width - 32) + (index ? 10 : 0), 0));
  let centerX = x + left + 24, centerW = area.w - left - right - 48;
  if (centerW >= 3 * 180 + 28) {
    pane(ui, 'rules', [rules, invite], { x, y: colTop, w: left, h: fit([rules, invite], left, true) }, 'Match');
    pane(ui, 'suits', [suits], { x: x + area.w - right, y: colTop, w: right, h: fit([suits], right) });
  } else {
    pane(ui, 'rules', [rules, suits, invite], { x, y: colTop, w: left, h: fit([rules, suits, invite], left, true) }, 'Match');
    centerW = area.w - left - 24;
  }

  // One plate per seat, in the order the suits stand on the pads (left to right).
  const seats = lobby.squad ?? [], gap = 14;
  const plateW = Math.min(250, (centerW - gap * (seats.length - 1)) / Math.max(1, seats.length)), plateH = 108;
  const rowW = seats.length * plateW + (seats.length - 1) * gap;
  seats.forEach((seat, index) => ui.add({ kind: 'nameplate', ...seat },
    { x: centerX + (centerW - rowW) / 2 + index * (plateW + gap), y: colBottom - plateH, w: plateW, h: plateH }));
}

// Keep the selected item and mode outside the scrolling list, even on a short display.
function buildArmory(ui, model, area, state) {
  const { x, w, h } = area, narrow = w < 720, short = h < 480;
  const gap = short ? 5 : 10, bottom = area.y + h - 46;
  let y = area.y;
  const row = (items, height, top = y) => {
    const width = (w - gap * (items.length - 1)) / items.length;
    items.forEach((item, i) => ui.add(item, { x: x + i * (width + gap), y: top, w: width, h: height }));
  };
  const tab = item => ({ ...item, detail: null, variant: 'tab', size: narrow ? 13 : 15 });
  const choice = (id, items) => ({
    kind: 'choice', id, action: id, label: '', actionOptions: true,
    value: items.find(item => item.selected)?.action,
    options: items.map(item => ({ value: item.action, text: item.label || item.text, disabled: item.disabled })),
  });
  const previewOnly = narrow && state.pages?.[model.id] === 'preview';
  if (!short) {
    // The title takes the width its word needs in this language; the hints follow it.
    const titleW = narrow ? w - 112 : Math.max(156, Math.ceil(ui.measure(upper(model.title), 38, 800)) + 4);
    ui.add(heading(model.title, narrow ? 29 : 38), { x, y: narrow ? y + 6 : y, w: titleW, h: 44 });
    backButton(ui, { ...area, y }, state.pad ? padLabel(1) + '  Back' : 'Back', state.pad ? null : 'back');
    if (!narrow) {
      const horizontal = '← / →  ' + translate(model.parts.length ? 'Category' : 'Slot');
      const hints = state.pad ? [
        padLabel(4) + ' / ' + padLabel(5) + ' Mode',
        padLabel(6) + ' / ' + padLabel(7) + ' Slot',
        ...(model.parts.length && w >= 960 ? [horizontal] : []),
        padLabel(0) + ' Select',
        padLabel(2) + '  ' + translate('Stats'),
      ] : ['Q / E Mode', horizontal, 'Enter Select'];
      if (w > 960) hints.push('Saves automatically');
      ui.add(text(model.notice?.text || hints.map(translate).join('  •  '), 13, T.green), { x: x + titleW + 24, y: y + 13, w: w - titleW - 140, h: 30 });
    }
    y += 44 + gap;
  }
  row(model.tabs.map(tab), 44);
  y += 44 + gap;
  const compactSlots = narrow || short;
  if (compactSlots) {
    const controls = [choice('@armory-item', model.slots)];
    if (short && model.parts.length) controls.push(choice('@armory-part', model.parts));
    if (short) controls.push(button('@back', 'Back', { icon: 'back' }));
    row(controls, 48);
  } else row(model.slots.map(item => ({ ...item, variant: 'loadout' })), 62);
  y += (compactSlots ? 48 : 62) + gap;
  if (!short && model.parts.length) {
    row(w >= model.parts.length * 145 ? model.parts.map(tab) : [choice('@armory-part', model.parts)], 48);
    y += 48 + gap;
  }
  const height = bottom - gap - y, left = narrow ? 0 : Math.round(w * .49);
  if (!narrow || previewOnly) {
    const width = narrow ? w : left - gap;
    const stats = model.stats?.children ?? [];
    const columns = Math.max(1, Math.min(3, Math.floor(width / 160)));
    const rows = height > 430 ? 2 : height > 235 ? 1 : 0;
    const shown = stats.filter(s => s.change && s.change !== 'none')
      .concat(stats.filter(s => !s.change || s.change === 'none')).slice(0, columns * rows);
    const view = { x, y, w: width, h: height - Math.ceil(shown.length / columns) * 80 };
    if (model.preview) ui.add({ ...model.preview, rotateHint: state.pad ? 'RIGHT STICK TO ROTATE' : undefined }, view, view);
    const cell = (width + 8) / columns;
    shown.forEach((stat, i) => ui.add(stat, { x: x + (i % columns) * cell, y: y + view.h + 8 + Math.floor(i / columns) * 80, w: cell - 8, h: 72 }));
  }
  if (!previewOnly) {
    const options = model.options.map(o => ({ ...o, size: 16, armory: true, ...(w < 420 && o.src ? { thumbnail: 54, thumbHeight: 36 } : {}) }));
    pane(ui, 'body', [narrow && model.notice, ...model.body, ...options], { x: x + left, y, w: w - left, h: height });
  }
  const actions = [button('@armory-stats', state.pad ? padLabel(2) + '  Stats' : 'Stats'), ...model.footer.map(item =>
    item.id === 'dom:armory-reset' ? { ...item, text: 'Reset', variant: 'ghost' } : item)];
  if (narrow) actions.unshift(button(previewOnly ? '@view:build' : '@view:preview', previewOnly ? 'Edit' : 'View'));
  // On a phone each button gets the share of the row its word needs ("ZURÜCKSETZEN" beside "WERTE").
  const needs = actions.map(item => narrow ? ui.measure(upper(item.text), 12, 700) + 26 : 1), share = (w - gap * (actions.length - 1)) / needs.reduce((sum, need) => sum + need, 0);
  let ax = x;
  actions.forEach((item, i) => { ui.add({ ...item, align: 'center', size: narrow ? 13 : 15 }, { x: ax, y: bottom, w: needs[i] * share, h: 46 }); ax += needs[i] * share + gap; });
}
