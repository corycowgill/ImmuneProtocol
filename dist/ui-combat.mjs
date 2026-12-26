// The combat HUD's layout: where every panel, strip, announcement, label and touch button goes for a
// given screen, from the plain model the game writes (hud-feed.mjs). It returns nothing but draw
// items (ui-renderer.mjs paints them), so it runs without a page and is tested that way.
//
// Three ideas hold it together. Each part reports the space it takes, so nothing is placed by a
// guess about its neighbours, and the world labels are fitted last into what is left. Readouts rest
// at a lower strength while nothing is wrong and come up when a node or the suit is in danger. And
// changes ease over a fifth of a second, or not at all with Settings > Reduce motion.
import { translate, upper } from './i18n.mjs';
import { clamp, fitLine, lines, spacing } from './ui-core.mjs';
import { LOW_SUIT, bannerEase, keycap } from './hud-feed.mjs';
import { CHAIN_SECONDS } from './score.mjs';
import { compactHud, edgePoint, placeLabels } from './hud-layout.mjs';
import { DANGER, UI_THEME as T } from './ui-theme.mjs';

const WARN = '#ffca96', LABEL = '#a9bdb8';
const TONES = { good: T.green, danger: DANGER, '': '#f2f6ee' };
const text = (value, size = 12, color = T.paper, extra) => ({ kind: 'text', text: value, size, color, weight: 600, maxLines: 1, ...extra });
const big = (value, size, color = '#f6f9ef', extra) => ({ kind: 'heading', text: value, size, color, maxLines: 1, ...extra });
const panel = (accent, fade) => ({ kind: 'panel', hud: true, accent, fade });
const grow = (r, by) => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 });

// A value easing toward its target over about `ms`. After a gap (a pause, a new panel) it is simply
// at the target.
function glide(state, key, target, ms = 180) {
  if (state.now == null || state.still) return target;
  const memory = state.motion ??= new Map(), at = memory.get(key);
  if (!at || state.now - at.time > 400) { memory.set(key, { value: target, time: state.now }); return target; }
  at.value = target + (at.value - target) * Math.exp((at.time - state.now) * 3 / ms);
  if (Math.abs(at.value - target) < .004) at.value = target;
  at.time = state.now;
  return at.value;
}
// What a bar just lost: it holds for a moment behind the new value, then drains to it.
function trail(state, key, value) {
  if (state.now == null || state.still) return value;
  const memory = state.motion ??= new Map(), at = memory.get(key);
  if (!at || value >= at.value || state.now - at.time > 400) { memory.set(key, { value, last: value, hit: state.now, time: state.now }); return value; }
  if (value < at.last) at.hit = state.now;
  if (state.now - at.hit > 320) at.value = value + (at.value - value) * Math.exp((at.time - state.now) / 130);
  at.last = value; at.time = state.now;
  return at.value;
}

export function buildCombat(ui, model, area, full, size, state) {
  const d = model.hud, compact = compactHud(size.w, size.h, model.touch);
  state.still = !!d.still;
  ui.add({ kind: 'look', id: 'game:look', action: 'game:look', focusable: false }, full);
  // Screen-edge feedback sits under every panel: the hit vignette, where hits came from, and the
  // closing edges of a failing suit.
  const hits = d.hits ?? [], low = d.health <= LOW_SUIT ? .35 + .65 * (1 - Math.max(0, d.health) / LOW_SUIT) : 0;
  if (d.damage > 0 || hits.length || low > 0) ui.add({ kind: 'vitals', damage: d.damage || 0, hits, low }, full);
  if (d.scope) ui.add({ kind: 'scope' }, full);
  for (const path of d.paths ?? []) ui.add({ kind: 'path', ...path }, full);
  // On a large screen the whole HUD grows with it, so it covers the same share of the view as at
  // 1280 x 720 and stays readable from a chair. It is laid out in its own pixels, then scaled.
  const scale = compact ? 1 : clamp(Math.min(size.w / 1280, size.h / 720), 1, 1.5);
  const start = ui.draw.length, panes = ui.panes.length;
  layout(ui, model, { compact, state, start, px: 1 / scale, w: size.w / scale, h: size.h / scale,
    x: area.x, top: area.y, right: size.w - area.x - area.w, bottom: size.h - area.y - area.h });
  if (scale !== 1) {
    const zoom = r => ({ x: r.x * scale, y: r.y * scale, w: r.w * scale, h: r.h * scale });
    for (const item of ui.draw.slice(start)) {
      item.scale = scale; item.local = item.rect; item.rect = zoom(item.rect);
      if (item.clip) item.clip = zoom(item.clip);
    }
    for (const pane of ui.panes.slice(panes)) pane.rect = zoom(pane.rect);
    if (ui.toast) ui.toast = zoom(ui.toast);
  }
  // The crosshair opens with the weapon's real spread, so it keeps screen pixels.
  const hit = d.hit?.strength || 0, sighted = d.scope || d.aiming && !d.shoulder;
  if (!sighted || hit) ui.add({ kind: 'reticle', offset: d.spread, hit, crit: d.hit?.crit, kill: d.hit?.kill || 0, aiming: sighted, color: '#eaf8d4' }, { x: size.w / 2 - 40, y: size.h / 2 - 40, w: 80, h: 80 });
  // What the last kills were worth.
  const { run } = d, place = runPlace(d, size.w / scale, size.h / scale, compact, state);
  // On a phone the cards of a break, or a banner, can reach down to where it stands: it goes below them,
  // or, where that would be over the crosshair's own row, not at all.
  if (place) for (const { kind, rect } of ui.draw.slice(start)) {
    if (!['panel', 'banner', 'threat', 'hint', 'prompt'].includes(kind) || rect.x > (place.x + place.w) * scale || rect.x + rect.w < place.x * scale) continue;
    if (rect.y < (place.y + place.h) * scale && rect.y + rect.h > place.y * scale) place.y = (rect.y + rect.h) / scale + 5;
  }
  if (place && place.y < size.h / scale / 2) {
    const points = run.points ? '+' + run.points.toLocaleString() : '', times = run.count > 1 ? '×' + run.count : '';
    ui.add({ kind: 'run', text: '', points, times, count: run.count, left: run.left / CHAIN_SECONDS, pop: state.still ? 0 : run.pop, size: compact ? .86 : scale },
      { x: place.x * scale, y: place.y * scale, w: place.w * scale, h: place.h * scale });
  }
  // A lost mission's closing shot has the screen to itself. Fire still skips it, seen or not.
  const shown = glide(state, 'hud', d.closing ? 0 : 1, 420);
  if (shown === 0) ui.draw.length = 0;
  else if (shown < 1) for (const item of ui.draw) item.alpha = (item.alpha ?? 1) * shown;
}

function layout(ui, model, view) {
  const { compact, state, start, w, h, x, top, right, bottom } = view;
  const d = model.hud, act = model.actions, { measure } = ui, portrait = h > w, touch = model.touch;
  const area = { x, y: top, w: w - x - right, h: h - top - bottom };
  // Everything a world label must stay clear of.
  const blocked = [];
  const block = (r, by = 4) => { blocked.push(grow(r, by)); return r; };
  // How strongly a readout shows: full when it matters, quieter while nothing is wrong.
  const presence = (key, awake, rest = .88) => glide(state, 'alpha:' + key, awake ? 1 : rest, awake ? 120 : 900);

  // ---- top right: the mute and pause buttons, then the motion tracker with the score under it.
  // Desktop controls stay out of the fight: while the mouse is captured, Escape pauses instead.
  const buttonsShown = !d.locked || touch;
  if (buttonsShown) {
    ui.add({ ...act.mute, text: d.muted ? '♪ Off' : '♪' }, { x: w - right - 94, y: top, w: 44, h: 44 });
    ui.add({ ...act.pause, text: 'Ⅱ' }, { x: w - right - 44, y: top, w: 44, h: 44 });
    block({ x: w - right - 94, y: top, w: 94, h: 44 });
  }

  // ---- bottom right: the room the touch controls take (drawn last).
  const touchX = w - right - 166, touchY = h - bottom - 95;
  const buttons = !touch ? [] : [['swap', 0, 0], ['turret', 51, 0], ['reload', 0, 51], ['repair', 51, 51],
    ['jump', 0, -51], ['dash', 51, -51], ['melee', 102, -51], ['crouch', 0, -102], ['grenade', 51, -102], ['stun', 102, -102]]
    .filter(([name]) => act[name]);
  const clusterTop = touchY + Math.min(16, ...buttons.map(([, , yy]) => yy));
  const controls = touch ? block({ x: touchX, y: clusterTop, w: w - right - touchX, h: h - bottom - clusterTop }) : null;

  // The tracker hangs under the mute and pause buttons; where that would reach the touch controls
  // (the smallest phones) it sits beside them, and what is in the middle gets narrower.
  const beside = compact && !portrait && !!controls && !!d.radar && controls.y < top + 146, radarSize = !d.radar ? 0 : !compact ? 124 : beside ? 70 : 86;
  const middle = beside ? w - 2 * (right + 94 + 12 + radarSize) : Infinity;

  // ---- top centre: the wave, or the boss or objective that replaces it.
  const nodes = d.nodes ?? [];
  const centre = centrePanel(ui, d, view, { area, portrait, presence, block, middle });

  // ---- top left: the tissue nodes. In portrait they run the full width under the wave.
  const nodeW = !compact ? 252 : portrait ? area.w : Math.min(300, centre.x - x - 12);
  const nodeTop = compact && portrait ? centre.y + centre.h + 4 : top;
  const nodeH = compact ? 32 : 34 + nodes.length * 33;
  const alarmed = nodes.some(node => node.tone === 'danger' || node.critical);
  const nodeAlpha = presence('nodes', alarmed || nodes.some(node => node.value < 100 || node.state));
  const nodeRect = block({ x, y: nodeTop, w: nodeW, h: nodeH });
  // The panel goes first in the list, under its rows.
  ui.draw.splice(start, 0, { ...panel(alarmed ? DANGER : '#8fe4dd', 'left'), alpha: nodeAlpha, rect: nodeRect });
  if (!compact) ui.add({ ...text('TISSUE NODES', 10, LABEL, { weight: 700, tracking: 1.6 }), alpha: nodeAlpha }, { x: x + 12, y: nodeTop + 10, w: nodeW - 24, h: 18 });
  const cell = (nodeW - 16 - (nodes.length - 1) * 9) / Math.max(1, nodes.length);
  // Four nodes across a phone leave no room for a name and its health on one line.
  const stacked = compact && nodes.some(node => measure(node.name, 10, 600) + measure(node.value + '%', 10, 700) + 10 > cell);
  nodes.forEach((node, i) => {
    const color = node.tone === 'danger' ? node.critical ? DANGER : '#ff977d' : node.critical ? '#ff977d' : node.color ?? T.green;
    ui.add({ kind: 'node', text: node.name, label: [node.name, node.state].filter(Boolean).join(' · '), detail: node.value + '%', note: compact ? '' : node.state, tone: node.tone, pulse: node.critical || node.tone === 'danger',
      value: node.value, trail: trail(state, 'node' + i, node.value), color, size: compact ? 10 : 12, compact, stacked, alpha: nodeAlpha },
    compact ? { x: x + 8 + i * (cell + 9), y: nodeTop + 5, w: cell, h: 23 } : { x: x + 12, y: nodeTop + 32 + i * 33, w: nodeW - 24, h: 28 });
  });

  // In portrait the tracker sits under the node bars as well. A short phone gives its place to the boosts
  // while there is one to choose: under both, the cards would reach the crosshair.
  const radar = d.radar && !(portrait && h < 800 && d.boost && d.supply?.length) ? block({ x: w - right - radarSize - (beside ? 100 : 0), y: compact && portrait ? nodeTop + nodeH + 6 : top + (buttonsShown && !beside ? 52 : 0), w: radarSize, h: radarSize }) : null;
  if (radar) ui.add({ kind: 'radar', ...d.radar, compact }, radar);
  if (!compact && d.score) {
    // One line alone; a squad's scores stand under each other, the team's total last.
    const rows = d.score.rows?.length > 1 ? d.score.rows.map(row => ({ text: upper(row.name) + ' ' + row.points + ' · ' + upper(row.killLabel), color: row.team ? T.green : row.self ? '#f4fbf6' : '#c3d2cd' }))
      : [{ text: typeof d.score === 'string' ? d.score : d.score.text, color: '#d7e6e1' }];
    const scoreW = Math.min(300, Math.max(...rows.map(row => measure(row.text, 11, 600) + row.text.length * .6)) + 6), rect = block({ x: w - right - scoreW, y: radar ? radar.y + radar.h + 8 : top + 54, w: scoreW, h: rows.length * 16 + 2 });
    rows.forEach((row, i) => ui.add(text(row.text, 11, row.color, { align: 'right', tracking: .6, outline: true }), { ...rect, y: rect.y + i * 16, h: 18 }));
  }

  // ---- under the wave: timed dangers, the most urgent first.
  // On a wide phone the choice between waves needs that room, and it says what is coming itself.
  const strips = (d.dangers ?? []).slice(0, !compact || portrait ? 2 : d.supply?.length ? 0 : 1);
  const stripW = portrait ? (radar ? radar.x - 10 : w - right) - x : compact ? Math.min(300, w * .36, middle) : 300;
  let y = portrait ? nodeTop + nodeH + 6 : centre.y + centre.h + 6;
  for (const strip of strips) {
    const loud = !strip.quiet, full = loud && (!compact || portrait), stripH = full ? compact ? 38 : 42 : 26;
    const rect = block({ x: portrait ? x : (w - stripW) / 2, y, w: stripW, h: stripH });
    ui.add({ kind: 'threat', text: strip.label, detail: loud || !compact ? strip.detail : '', compact: !full, seconds: strip.seconds, fraction: strip.fraction,
      color: strip.color, urgent: strip.urgent, alpha: glide(state, 'alpha:' + strip.id, loud ? 1 : .8) }, rect);
    y += stripH + 5;
  }
  const stackBottom = y;

  // ---- under the nodes: the squad, and a first-time hint. Portrait puts them in the middle column.
  let leftY = portrait ? stackBottom : nodeTop + nodeH + 7;
  // On a wide phone they keep clear of the danger strips in the middle.
  const leftW = portrait ? stripW : compact ? Math.min(nodeW, (w - stripW) / 2 - x - 8) : nodeW;
  // A panel of the other suits: name, health, and who is down.
  // On a phone it makes room for the boosts while there is one to choose, unless somebody is down.
  const squad = compact && d.boost && d.supply?.length && !d.squad?.some(mate => mate.downed) ? [] : d.squad ?? [];
  if (squad.length) {
    const squadW = leftW, cellW = (squadW - 16 - (squad.length - 1) * 9) / squad.length;
    const rect = block({ x, y: leftY, w: squadW, h: compact ? 32 : 11 + squad.length * 28 }), hurt = squad.some(mate => mate.downed);
    ui.add({ ...panel(hurt ? DANGER : '#b2e8ff', 'left') }, rect);
    squad.forEach((mate, i) => {
      const color = mate.downed ? DANGER : mate.health <= LOW_SUIT ? '#ff977d' : mate.color, share = mate.downed ? mate.revived * 100 : mate.health;
      ui.add({ kind: 'node', text: mate.name, detail: mate.downed ? 'Down' : mate.health + '%', tone: mate.downed ? 'danger' : '', pulse: mate.downed && !mate.revived, value: share,
        trail: mate.downed ? 0 : trail(state, 'mate' + mate.id, share), color, size: compact ? 10 : 12, compact, stacked: compact && measure(mate.name, 10, 600) + measure(mate.downed ? 'Down' : '100%', 10, 700) + 10 > cellW },
      compact ? { x: x + 8 + i * (cellW + 9), y: rect.y + 5, w: cellW, h: 23 } : { x: x + 12, y: rect.y + 7 + i * 28, w: squadW - 24, h: 24 });
    });
    leftY += rect.h + 6;
  }
  if (d.ally) {
    const allyW = leftW, rows = Math.min(2, lines(d.ally, allyW, measure, 11, 600).length);
    ui.add(text(d.ally, 11, '#b2e8ff', { maxLines: 2, outline: true }), block({ x, y: leftY, w: allyW, h: rows * 15.4 + 1 }));
    leftY += rows * 15.4 + 6;
  }
  // Below the tracker (portrait) or the strips: the middle column's announcements.
  let midY = portrait ? Math.max(leftY, radar ? radar.y + radar.h + 8 : 0) : Math.max(stackBottom + 8, compact ? 0 : h * .2);
  const card = (hint, cx, cy, cw, centred) => {
    const titleSize = compact ? 13 : 15, detailSize = compact ? 11 : 13;
    const rows = hint.detail ? lines(hint.detail, cw - 24, measure, detailSize, 500).length : 0;
    const titleRows = lines(hint.title, cw - 24, measure, titleSize, 700).length;
    const cardH = 14 + titleRows * titleSize * 1.3 + rows * detailSize * 1.4;
    ui.add({ kind: 'hint', text: hint.title, detail: hint.detail, size: titleSize, detailSize, color: T.green }, block({ x: centred ? cx - cw / 2 : cx, y: cy, w: cw, h: cardH }));
    return cardH + 6;
  };
  if (d.training) midY += card(d.training, w / 2, midY, Math.min(360, middle, portrait ? area.w : w * .42), true);
  // On a phone a tip waits until the announcement has gone.
  else if (d.hint && !(compact && (d.outro || d.banner || d.supply?.length))) {
    if (portrait) midY += card(d.hint, x, midY, area.w);
    else leftY += card(d.hint, x, leftY, compact ? Math.min(250, leftW) : nodeW);
  }

  // ---- the supply choice between waves, or the centre announcement. Never both.
  const choiceAt = { portrait, area, y: portrait ? midY : stackBottom + 2, end: controls && !portrait ? controls.x - 8 : w - right, block };
  // The boosts stand between the panels at the sides; a phone has no room beside them, so there they go under.
  if (d.supply?.length && d.boost) boostPanel(ui, d, view, { ...choiceAt, y: Math.max(choiceAt.y, compact && squad.length ? leftY : 0),
    ...compact ? radar && { end: Math.min(choiceAt.end, radar.x - 4) } : { from: leftY > choiceAt.y ? x + nodeW + 8 : x, end: radar ? radar.x - 8 : choiceAt.end } });
  else if (d.supply?.length) supplyPanel(ui, d, view, choiceAt);
  else {
    const outro = d.outro, say = outro ?? d.banner;
    const shown = outro ? 1 : say ? bannerEase(d.announcement ?? say.duration, say.duration, state.still) : 0;
    if (say && shown > 0) {
      // As wide as the free middle: panels beside it at this height narrow it from both sides.
      let half = Math.min(w / 2 - 8, compact ? 400 : 380);
      for (const r of blocked) if (r.y < midY + 70 && r.y + r.h > midY) half = Math.min(half, r.x > w / 2 ? r.x - w / 2 : r.x + r.w < w / 2 ? w / 2 - r.x - r.w : half);
      half = Math.max(half - 6, Math.min(150, w / 2 - 8));
      const title = upper(say.title), titleSize = fitLine(title, half * 2 - 24, measure, compact ? portrait ? 30 : 26 : 40, 800, 13, 1);
      // A wide phone has the height for one line of detail; elsewhere it may wrap to two. It is measured
      // as the renderer's banner() draws it: letter spacing, and a countdown's seconds at its end.
      const detail = upper(say.detail ?? '') + (say.detail && outro?.seconds != null ? '  ' + outro.seconds : ''), single = compact && !portrait;
      const spaced = (value, size, weight) => measure(value, size, weight) + spacing(value, .5), rowsAt = size => lines(detail, half * 2 - 24, spaced, size, 600).length;
      let detailSize = single ? fitLine(detail, half * 2 - 30, measure, 12, 600, 9, .5) : compact ? 12 : 14;
      while (!single && detail && detailSize > 10 && rowsAt(detailSize) > 2) detailSize -= .5;
      const rows = detail ? single ? 1 : Math.min(2, rowsAt(detailSize)) : 0;
      const bannerH = titleSize * 1.12 + rows * detailSize * 1.4 + (outro ? 12 : 8) + 14;
      ui.add({ kind: 'banner', text: say.title, detail: say.detail, size: titleSize, detailSize, rows, seconds: outro?.seconds, color: TONES[say.tone] ?? TONES[''], danger: say.tone === 'danger',
        fraction: outro ? outro.fraction : clamp((d.announcement ?? 0) / say.duration, 0, 1), alpha: shown, lift: (1 - shown) * (compact ? 6 : 10) }, block({ x: w / 2 - half, y: midY, w: half * 2, h: bannerH }, 2));
    }
  }

  // ---- bottom right: the weapon, beside the touch controls or above them.
  const ammoW = compact ? 116 : 224, ammoH = compact ? 64 : d.magazine?.size ? 118 : 100;
  const ammo = block({ x: compact && touch && !portrait ? touchX - 12 - ammoW : w - right - ammoW,
    y: compact && portrait && touch ? clusterTop - 8 - ammoH : h - bottom - ammoH, w: ammoW, h: ammoH });
  weaponPanel(ui, d, view, ammo, presence('ammo', !!d.ammoState || d.aiming || d.magazine?.count < d.magazine?.size));
  if (!compact && d.weaponSlots?.length) ui.add({ kind: 'slots', slots: d.weaponSlots }, block({ x: ammo.x, y: ammo.y - 30, w: ammoW, h: 24 }));
  else if (compact && !touch && d.turret) ui.add(text(d.turret, 10, '#8fe4dd', { align: 'right', outline: true }), block({ x: ammo.x, y: ammo.y - 18, w: ammoW, h: 16 }));

  // ---- bottom left: the suit, with its abilities above it (on touch their charge is on the buttons).
  const suitW = compact ? 104 : 184, suitH = compact ? 44 : 98, health = d.health ?? 100, critical = health <= LOW_SUIT;
  const suit = block({ x, y: h - bottom - suitH, w: suitW, h: suitH });
  const suitColor = critical ? DANGER : health <= 50 ? '#ffd27a' : T.green, suitAlpha = presence('suit', health < 100);
  ui.add({ ...panel(suitColor, 'left'), alert: critical, alpha: suitAlpha }, suit);
  if (!compact) {
    const name = critical ? 'SUIT CRITICAL' : 'SUIT INTEGRITY';
    ui.add({ ...text(name, fitLine(name, suitW - 18, measure, 10, 700, 8, 1.6), critical ? '#ffd8d0' : LABEL, { weight: 700, tracking: 1.6 }), alpha: suitAlpha }, { x: x + 12, y: suit.y + 10, w: suitW - 18, h: 16 });
  }
  ui.add({ ...big(health + '%', compact ? 28 : 46, critical ? '#ffb3a4' : suitColor, { outline: true, pulse: critical }), alpha: suitAlpha }, { x: x + 12, y: h - bottom - (compact ? 40 : 68), w: suitW - 18, h: 48 });
  ui.add({ kind: 'meter', value: health, trail: trail(state, 'suit', health), color: suitColor, text: '', detail: '', segments: compact ? 10 : 20, thick: compact ? 3 : 5, alpha: suitAlpha }, { x: x + 12, y: h - bottom - (compact ? 10 : 14), w: suitW - 24, h: 11 });
  // The specials it holds, as small marks beside it that light up when one goes off.
  // On an upright phone as many stand in a row as fit before the touch controls, or the weapon; with room for none,
  // they climb between those and the stick.
  const marks = d.boosts ?? [], markSize = compact ? 20 : 26, marksX = x + suitW + 6;
  const across = Math.min(3, Math.floor(((controls ?? ammo).x + 1 - marksX) / (markSize + 3)));
  marks.forEach((mark, i) => {
    const row = compact && across < 1 ? { x: controls.x - markSize - 2, y: suit.y - (i + 1) * (markSize + 3) }
      : compact ? { x: marksX + i % across * (markSize + 3), y: h - bottom - markSize - Math.floor(i / across) * (markSize + 3) } : { x: x + suitW + 8 + Math.floor(i / 3) * (markSize + 4), y: h - bottom - markSize - i % 3 * (markSize + 4) };
    ui.add({ kind: 'boost', text: '', label: mark.name, icon: mark.icon, color: mark.color, rank: mark.rank, pulse: mark.pulse }, block({ ...row, w: markSize, h: markSize }, 2));
  });
  const stick = touch ? block({ x: x + 5, y: h - bottom - 141, w: 92, h: 92 }) : null;
  if (d.abilities && !(touch && act.grenade)) abilityTiles(ui, d.abilities, { compact, x, y: suit.y - (compact ? 30 : 54), w: suitW, block, presence });
  if (touch) {
    ui.add({ kind: 'stick', id: 'game:stick', action: 'game:stick' }, stick);
    const a = d.abilities, extra = {
      // Charges show as pips on the button, recharge as a ring round it.
      grenade: a && { count: a.grenades, max: Math.max(2, a.grenades), tint: '#9dffd2' }, stun: a && { count: a.stuns, max: Math.max(1, a.stuns), tint: '#a9e6ff' },
      dash: a && { charge: a.dash, tint: T.green }, melee: d.grip ? { color: '#ff8a73', alarm: true } : a && { charge: a.bash, tint: '#ffd27a' },
      // The button to press now calls for a tap.
      ...(d.call ? { [d.call]: { call: d.call === 'reload' ? '#ffc888' : T.green } } : {}) };
    for (const [name, xx, yy] of buttons) ui.add({ ...act[name], kind: ['reload', 'repair', 'turret'].includes(name) ? 'hold' : 'button', text: act[name].text || name, size: 9, round: true, ...extra[name] },
      { x: touchX + xx, y: touchY + yy, w: 44, h: 44 });
    ui.add({ kind: 'hold', id: 'game:fire', action: 'game:fire', text: 'FIRE', touchIcon: 'fire', size: 12, primary: true, round: true }, { x: w - right - 64, y: touchY + 16, w: 64, h: 64 });
  }

  // ---- under the crosshair: what to press now, and calls to act while something holds the suit.
  // It takes the lowest row with room for it between the suit, the stick, the weapon and the controls.
  let promptY = h - bottom - (compact ? 40 : 88);
  if (d.prompt) {
    const room = area.w - (portrait ? 0 : 60), want = compact ? 13 : 15;
    let sized = fitLine(d.prompt.text, room - 28, measure, want, 700, 10);
    // A sentence too long for one line of a narrow phone takes two rather than losing its end.
    const wraps = measure(d.prompt.text, sized, 700) > room - 28;
    if (wraps) for (sized = 12; sized > 9 && lines(d.prompt.text, room - 28, measure, sized, 700).length > 2;) sized -= .5;
    const height = wraps ? sized * 2.6 + 12 : compact ? 32 : 38, width = wraps ? room : Math.min(room, measure(d.prompt.text, sized, 700) + 32);
    const rect = { x: (w - width) / 2, y: promptY, w: width, h: height }, corners = [suit, stick, controls, ammo].filter(Boolean);
    for (const row of [promptY, ...corners.map(r => r.y - height - 8)].sort((a, b) => b - a)) {
      if (row > promptY) continue;
      const beside = corners.filter(r => row < r.y + r.h && r.y < row + height);
      const from = Math.max(x, ...beside.filter(r => r.x < w / 2).map(r => r.x + r.w + 8)), to = Math.min(w - right, ...beside.filter(r => r.x >= w / 2).map(r => r.x - 8));
      if (to - from >= width) { rect.x = clamp(rect.x, from, to - width); promptY = rect.y = row; break; }
    }
    ui.add({ kind: 'prompt', text: d.prompt.text, size: sized, value: d.prompt.progress, wraps, color: d.prompt.tone === 'good' ? T.green : d.prompt.tone === 'warn' ? WARN : '#f2f6ee' }, block(rect));
  }
  const call = (words, tone, offset) => {
    const sized = fitLine(words, area.w - 40, measure, compact ? 12 : 14, 700, 9, .6), width = Math.min(area.w, measure(words, sized, 700) + words.length * .6 + 36), height = compact ? 28 : 34;
    ui.add({ kind: 'label', text: words, size: sized, align: 'center', ...tone }, block({ x: (w - width) / 2, y: Math.min(h / 2 + offset, promptY - height - 8), w: width, h: height }));
  };
  if (d.grip) call(upper(d.grip.text) + (d.grip.key ? '  ' + keycap(d.grip.key) : ''), { alarm: true, color: '#ffb3a3' }, compact ? 46 : 70);
  // A shot bounced off a shield: say which weak point to shoot instead.
  else if (d.shielded) call(upper(d.shielded.text), { box: true, color: '#8ff0ff' }, compact ? 46 : 62);
  // Where an achievement may pop up: low in the middle, over the prompt, away from announcements.
  // Portrait has room for it only between the announcements and the crosshair.
  ui.toast = portrait ? { x: w / 2, y: Math.max(midY + 78, 258), w: w - x - right, h: 0 }
    : compact ? { x: (suit.x + suit.w + ammo.x) / 2, y: h - bottom - 66, w: ammo.x - suit.x - suit.w, h: 0 } : { x: w / 2, y: promptY - 92, w: 460, h: 0 };

  worldLabels(ui, d, view, { portrait, blocked, radar });
}

function centrePanel(ui, d, { compact, state, w, h, x, top }, { area, portrait, presence, block, middle }) {
  const { measure } = ui, special = d.special, left = portrait && compact;
  const place = (pw, ph) => block({ x: left ? x : (w - pw) / 2, y: top, w: pw, h: ph });
  if (special?.health != null) {
    // A boss: its name over a wide segmented bar, then what it is doing and for how long.
    const width = compact ? Math.min(250, middle, portrait ? area.w - 104 : w * .34) : 360, says = special.status || special.detail, pad = compact ? 10 : 14;
    const r = place(width, (compact ? 44 : 56) + (says ? compact ? 16 : 22 : 0)), inner = width - pad * 2;
    const percent = Math.ceil(special.health) + '%', phase = special.phases ? upper('Phase ' + special.phase + ' / ' + special.phases) : '';
    const percentW = measure(percent, compact ? 13 : 16, 700) + 10, phaseW = phase ? measure(phase, 9, 700) + phase.length + 8 : 0;
    ui.add(panel('#ff8fae', left ? 'left' : 'centre'), r);
    const name = upper(special.title);
    ui.add(big(name, fitLine(name, inner - phaseW - percentW, measure, compact ? 17 : 23, 800, 11, .6), undefined, { tracking: .6 }), { x: r.x + pad, y: r.y + (compact ? 6 : 8), w: inner - phaseW - percentW, h: 26 });
    if (phase) ui.add(text(phase, 9, '#e6c9de', { weight: 700, tracking: 1, align: 'right' }), { x: r.x + width - pad - percentW - phaseW, y: r.y + (compact ? 11 : 16), w: phaseW, h: 14 });
    ui.add(text(percent, compact ? 13 : 16, '#ffd0dc', { weight: 700, align: 'right' }), { x: r.x + width - pad - percentW, y: r.y + (compact ? 8 : 11), w: percentW, h: 22 });
    ui.add({ kind: 'meter', text: '', detail: '', value: special.health, trail: trail(state, 'boss', special.health), segments: compact ? 25 : 40, thick: compact ? 6 : 8, color: '#ff6f8f' }, { x: r.x + pad, y: r.y + (compact ? 26 : 36), w: inner, h: compact ? 12 : 14 });
    if (says) {
      const secondsW = special.seconds ? 34 : 0, row = r.y + (compact ? 41 : 55);
      const color = special.state === 'exposed' ? T.green : special.state === 'warning' ? WARN : '#f1dbe6';
      // Where both do not fit, what to do says more than what it is doing.
      const room = inner - secondsW, both = [special.status, special.detail].filter(Boolean).join(' · '), full = compact ? 10 : 12, small = full - 1.5;
      const line = special.detail && measure(both, small, 700) > room ? special.detail : both;
      ui.add(text(line, fitLine(line, room, measure, full, 700, small - .5), color, { weight: 700 }), { x: r.x + pad, y: row, w: room, h: 17 });
      if (secondsW) ui.add(big(special.seconds + 's', compact ? 15 : 19, color, { align: 'right' }), { x: r.x + width - pad - secondsW, y: row - (compact ? 2 : 3), w: secondsW, h: 20 });
    }
    return r;
  }
  if (special) {
    // An objective with two parts to work on: a title and timer, what to do, and a bar for each part.
    const width = compact ? Math.min(270, middle, portrait ? area.w - 104 : w * .34) : 360, rows = special.rows ?? [], pad = compact ? 10 : 14, inner = width - pad * 2;
    const detail = special.detail, lead = compact ? 24 : 38, cell = (inner - 12) / 2, hold = special.hold != null;
    const r = place(width, lead + (compact ? 15 : 36) + (rows.length ? compact ? 25 : 45 : 0) + (hold ? 9 : 0) + 4);
    ui.add(panel('#e7aac2', left ? 'left' : 'centre'), r);
    const secondsW = special.seconds ? compact ? 34 : 48 : 0, name = upper(special.title);
    ui.add(big(name, fitLine(name, inner - secondsW, measure, compact ? 17 : 24, 800, 11)), { x: r.x + pad, y: r.y + (compact ? 6 : 9), w: inner - secondsW, h: 28 });
    if (secondsW) ui.add(big(special.seconds + 's', compact ? 18 : 27, WARN, { align: 'right' }), { x: r.x + width - pad - secondsW, y: r.y + (compact ? 5 : 7), w: secondsW, h: 30 });
    if (compact) ui.add(text(special.status, 11, '#f1dbe6', { weight: 700 }), { x: r.x + pad, y: r.y + lead, w: inner, h: 15 });
    else {
      ui.add(text(special.status, 13, '#f7e7ef', { weight: 700 }), { x: r.x + pad, y: r.y + lead, w: inner, h: 18 });
      ui.add(text(detail, 12, '#d9c2cd', { weight: 500 }), { x: r.x + pad, y: r.y + lead + 18, w: inner, h: 17 });
    }
    rows.forEach((part, i) => ui.add({ kind: 'node', text: part.name, label: [part.name, part.state].filter(Boolean).join(' · '), detail: compact ? part.value + '%' : '', note: '', second: compact ? '' : part.state, tone: part.tone, value: part.value, size: compact ? 10 : 11, compact: true,
      color: { good: T.green, work: '#ffd58a', danger: '#ff977d', idle: '#8d9a9d' }[part.tone] ?? T.green }, { x: r.x + pad + i * (cell + 12), y: r.y + lead + (compact ? 16 : 38), w: cell, h: compact ? 22 : 38 }));
    if (hold) ui.add({ kind: 'meter', text: '', detail: '', value: special.hold, color: T.green, thick: 4 }, { x: r.x + pad, y: r.y + r.h - 14, w: inner, h: 10 });
    return r;
  }
  const lanes = d.lanes ?? [], notes = compact ? [] : d.notes ?? [], threats = d.threats ?? '';
  const laneWidth = lanes.reduce((sum, lane) => sum + measure(lane.text, 10, 700) + 26, 0);
  const width = compact ? clamp(Math.max(measure(threats, 10, 700) + 26, laneWidth), 150, portrait ? area.w - 104 : 230) : Math.max(196, ...[threats, ...notes].map(line => measure(line, 11, 700) + 40));
  const extra = (lanes.length ? compact ? 15 : 24 : 0) + notes.length * 16 + (d.fill != null ? compact ? 3 : 8 : 0);
  const r = place(width, (compact ? 45 : 92) + extra), alpha = presence('wave', !!d.lanes?.some(lane => lane.hot) || d.fill != null);
  ui.add({ ...panel('#ffc888', left ? 'left' : 'centre'), alpha }, r);
  if (!compact) ui.add({ ...text(d.mode, 10, '#d2c4b0', { align: 'center', weight: 700, tracking: 1.4 }), alpha }, { x: r.x + 6, y: r.y + 9, w: width - 12, h: 16 });
  ui.add({ ...big(d.wave, compact ? 25 : 42, undefined, { align: 'center' }), alpha }, { x: r.x + 6, y: r.y + (compact ? 3 : 22), w: width - 12, h: 46 });
  let y = r.y + (compact ? 29 : 68);
  ui.add({ ...text(threats, compact ? 10 : 11, '#ffc888', { align: 'center', weight: 700, tracking: compact ? .3 : .8 }), alpha }, { x: r.x + 4, y, w: width - 8, h: 16 });
  y += compact ? 14 : 19;
  if (d.fill != null) { ui.add({ kind: 'meter', text: '', detail: '', value: d.fill, max: 1, color: '#ffc888', thick: compact ? 2 : 3 }, { x: r.x + 14, y: y - 4, w: width - 28, h: 8 }); y += compact ? 3 : 8; }
  if (lanes.length) {
    ui.add({ kind: 'lanes', lanes, text: lanes.map(lane => lane.text).join(' · '), compact }, { x: r.x + 8, y, w: width - 16, h: compact ? 13 : 18 });
    y += 24;
  }
  for (const note of notes) { ui.add(text(note, 10, '#e2d3bd', { align: 'center', tracking: .4 }), { x: r.x + 4, y, w: width - 8, h: 15 }); y += 16; }
  return r;
}

function weaponPanel(ui, d, { compact }, r, alpha) {
  const loaded = !d.magazine?.hidden, color = d.ammoState ? '#ffc888' : '#eaf8d4', count = d.magazine?.count;
  const empty = loaded && count === 0 && d.magazine?.size > 0, pad = compact ? 10 : 14;
  ui.add({ ...panel(empty ? DANGER : d.ammoState ? '#ffc888' : '#c8f794', 'right'), alpha }, r);
  ui.add({ ...text(d.weapon, fitLine(d.weapon, r.w - pad * 2, ui.measure, compact ? 10 : 12, 700, 8), '#c5d7d4', { weight: 700, align: compact ? 'left' : 'right' }), alpha }, { x: r.x + pad, y: r.y + (compact ? 7 : 9), w: r.w - pad * 2, h: 17 });
  if (loaded) {
    // The rounds left, with the magazine's size on the same baseline.
    const capacity = !compact && d.magazine?.size > 0 ? '/ ' + d.magazine.size : '', side = capacity ? ui.measure(capacity, 20, 800) + 8 : 0;
    ui.add({ ...big(d.ammo, compact ? 28 : 46, empty ? '#ff9c86' : color, { align: 'right', outline: true, pulse: empty }), alpha }, { x: r.x + pad, y: r.y + (compact ? 18 : 23), w: r.w - pad * 2 - side, h: compact ? 30 : 48 });
    if (capacity) {
      ui.add({ ...big(capacity, 20, '#c9d6cf', { align: 'right', outline: true }), alpha }, { x: r.x + r.w - pad - side, y: r.y + 43.5, w: side, h: 24 });
      // While reloading, the row of rounds fills up again.
      if (d.reload > 0) ui.add({ kind: 'meter', value: d.reload, text: '', detail: '', color, thick: 8 }, { x: r.x + pad, y: r.y + 67, w: r.w - pad * 2, h: 14 });
      else ui.add({ kind: 'rounds', ...d.magazine, color, alpha }, { x: r.x + pad, y: r.y + 70, w: r.w - pad * 2, h: 8 });
    }
    if (d.ammoState) {
      const message = d.reloadKey && !compact ? translate(d.ammoState) + '   ' + keycap(d.reloadKey) + ' ' + translate('Reload') : d.ammoState;
      ui.add(text(message, compact ? 10 : 11, color, { weight: 700, align: compact ? 'left' : 'right' }), { x: r.x + pad, y: r.y + (compact ? 26 : 82), w: compact ? 46 : r.w - pad * 2, h: 15 });
    }
    if (compact && d.reload > 0) ui.add({ kind: 'meter', value: d.reload, text: '', detail: '', color: '#ffc888', thick: 3 }, { x: r.x + pad, y: r.y + r.h - 11, w: r.w - pad * 2, h: 9 });
  }
  if (!compact && d.turret) ui.add({ ...text(d.turret, 11, '#8fe4dd', { align: 'right' }), alpha }, { x: r.x + pad, y: r.y + r.h - 20, w: r.w - pad * 2, h: 15 });
}

function abilityTiles(ui, a, { compact, x, y, w, block, presence }) {
  const [gKey, sKey, dKey, bKey] = a.keys ?? [], spent = a.dash < 1 || a.bash < 1, alpha = presence('abilities', spent);
  if (compact) {
    ui.add(panel('#9dffd2', 'left'), block({ x, y, w, h: 26 }));
    const pips = (n, max) => '◆'.repeat(Math.max(0, n)) + '◇'.repeat(Math.max(0, max - n));
    ui.add(text('GRN ' + pips(a.grenades, Math.max(2, a.grenades)), 9, a.grenades ? '#9dffd2' : '#7d8a80'), { x: x + 8, y: y + 7, w: w / 2 - 6, h: 14 });
    ui.add(text('STN ' + pips(a.stuns, Math.max(1, a.stuns)), 9, a.stuns ? '#a9e6ff' : '#7d8a80'), { x: x + w / 2 + 2, y: y + 7, w: w / 2 - 6, h: 14 });
    return;
  }
  // Four tiles: grenade and stun show their charges as pips, dash and bash a recharge sweep.
  const gap = 4, tile = (w - gap * 3) / 4;
  block({ x, y, w, h: 48 });
  [
    { icon: 'grenade', key: gKey, count: a.grenades, max: Math.max(2, a.grenades), color: '#9dffd2' },
    { icon: 'stun', key: sKey, count: a.stuns, max: Math.max(1, a.stuns), color: '#a9e6ff' },
    { icon: 'dash', key: dKey, charge: a.dash, color: '#c8f794' },
    { icon: 'bash', key: bKey, charge: a.bash, color: '#ffd27a' },
  ].forEach((item, i) => ui.add({ kind: 'ability', ...item, alpha }, { x: x + i * (tile + gap), y, w: tile, h: 48 }));
}

// The junction's support choice: what comes next, then three options with their keys. It ends above
// the crosshair wherever the screen is tall enough.
function supplyPanel(ui, d, { compact, w }, { portrait, area, y, end, block }) {
  const { measure } = ui, slim = compact && !portrait, pad = compact ? 10 : 14, width = portrait ? area.w : Math.min(compact ? 470 : 640, end - area.x), inner = width - pad * 2;
  const r = { x: Math.min((w - width) / 2, end - width), y, w: width, h: 0 }, x = r.x + pad, start = ui.draw.length;
  let row = y + pad;
  const heading = 'Regroup / field support', note = d.supplyNote ?? '', headingW = measure(upper(heading), 10, 700) + heading.length * 1.4 + 20;
  const noteBeside = measure(note, 12, 500) < inner - headingW;
  if (!slim) {
    ui.add(text(upper(heading), 10, LABEL, { weight: 700, tracking: 1.4 }), { x, y: row, w: inner, h: 14 });
    if (noteBeside) ui.add(text(note, 12, T.muted, { weight: 500, align: 'right' }), { x, y: row - 1, w: inner, h: 17 });
    row += 20;
  }
  const name = upper(d.forecast?.name ?? ''), plan = d.forecast?.plan ?? '', nameSize = fitLine(name, slim ? inner * .52 : inner, measure, compact ? 19 : 25, 800, 12);
  ui.add(big(name, nameSize), { x, y: row, w: slim ? inner * .54 : inner, h: nameSize * 1.1 });
  const planSize = slim ? fitLine(plan, inner * .44, measure, 11, 600, 9) : compact ? 11 : 13;
  // A wide phone has one line for what is coming, so its two attacks sit beside its name, in two small lines if need be.
  if (slim) {
    const rows = Math.min(2, lines(plan, inner * .46, measure, planSize, 600).length);
    ui.add(text(plan, planSize, WARN, { align: 'right', maxLines: 2, lineHeight: 1.2 }), { x: x + inner * .54, y: row + nameSize * .5 - planSize * .6 * rows, w: inner * .46, h: rows * planSize * 1.2 + 2 });
  }
  else { row += nameSize * 1.12; const rows = Math.min(2, lines(plan, inner, measure, planSize, 600).length); ui.add(text(plan, planSize, WARN, { maxLines: 2 }), { x, y: row, w: inner, h: rows * planSize * 1.4 + 1 }); row += rows * planSize * 1.4 - nameSize * 1.12; }
  row += nameSize * 1.12 + (compact ? 6 : 9);
  const gap = 6, cell = (inner - gap * (d.supply.length - 1)) / d.supply.length, height = compact ? 46 : 48;
  d.supply.forEach((option, i) => ui.add({ ...option, variant: 'supply', size: portrait ? 11.5 : 13 }, { x: x + i * (cell + gap), y: row, w: cell, h: height }));
  row += height;
  if (!noteBeside && !slim) { ui.add(text(note, compact ? 11 : 12, T.muted, { weight: 500, maxLines: 2 }), { x, y: row + 6, w: inner, h: 32 }); row += 6 + Math.min(2, lines(note, inner, measure, compact ? 11 : 12, 500).length) * 16; }
  r.h = row + pad - y;
  ui.draw.splice(start, 0, { ...panel('#ffc888'), rect: block(r) });
}

// The boosts on offer: three cards, each with its key, its mark, its name and what it does. Side by
// side, or one under another on an upright phone. It always ends above the crosshair: on a small screen
// the heading goes first, then the words get smaller. A low window is set as tightly as a phone.
function boostPanel(ui, d, { compact: phone, w, h }, { portrait, area, y, end, block, from = area.x }) {
  const compact = phone || h < 660;
  const { measure } = ui, slim = compact && !portrait, pad = slim ? 6 : compact ? 8 : 14, gap = compact ? 5 : 8;
  const width = portrait ? area.w : Math.min(phone ? 520 : 640, end - from), inner = width - pad * 2;
  const across = portrait ? 1 : d.supply.length, cell = (inner - gap * (across - 1)) / across, rows = Math.ceil(d.supply.length / across);
  const inset = compact ? 9 : 12, mark = compact ? 18 : 24, side = portrait ? 34 : 0, wordsW = cell - inset * 2 - side;
  const plan = (heading, detailSize) => {
    const nameSize = Math.min(compact ? 13 : 16, detailSize + 3), cards = d.supply.map((option, i) => {
      const card = d.boost.cards[i], key = option.key ? 26 : 0, lead = portrait ? 0 : mark + 8, fitted = fitLine(upper(option.text), wordsW - lead - (portrait ? 0 : key), measure, nameSize, 800, portrait ? 9.5 : 8, .3);
      return { ...card, ...option, detail: card.detail, nameSize: fitted, rows: Math.min(portrait ? 2 : 4, lines(card.detail, wordsW, measure, detailSize, 500).length) };
    });
    const top = portrait ? nameSize * 1.2 : Math.max(mark, nameSize * 1.2), most = Math.max(...cards.map(card => card.rows));
    const high = Math.max(44, (compact ? 7 : 11) + top + (portrait ? 1 : compact ? 3 : 7) + most * detailSize * 1.32 + (compact ? 6 : 11)), head = heading ? compact ? 15 : 22 : 0;
    return { cards, top, high, head, heading, detailSize, h: pad * 2 + head + rows * high + (rows - 1) * gap + 5 };
  };
  const room = h / 2 - (compact ? 16 : 40) - y, sizes = compact ? [11.5, 11, 10.5, 10, 9.5, 9] : [13, 12.5, 12, 11];
  const tries = [plan(true, sizes[0]), ...sizes.map(size => plan(false, size))], fit = tries.find(item => item.h <= room) ?? tries.at(-1);
  const r = { x: portrait ? area.x : clamp((w - width) / 2, from, end - width), y, w: width, h: fit.h }, x = r.x + pad;
  ui.add(panel(T.green), block(r));
  if (fit.heading) {
    const size = compact ? 10 : 11, heading = upper('Choose a boost'), headingW = measure(heading, size, 700) + heading.length * 1.4 + 20;
    ui.add(text(heading, size, T.green, { weight: 700, tracking: 1.4 }), { x, y: y + pad, w: inner, h: 15 });
    if (measure(d.supplyNote ?? '', size, 500) < inner - headingW) ui.add(text(d.supplyNote, size, T.muted, { weight: 500, align: 'right' }), { x, y: y + pad, w: inner, h: 15 });
  }
  const top = y + pad + fit.head;
  fit.cards.forEach((card, i) => ui.add({ ...card, variant: 'boost', inset, mark, side, top: fit.top, detailSize: fit.detailSize, compact },
    { x: x + i % across * (cell + gap), y: top + Math.floor(i / across) * (fit.high + gap), w: cell, h: fit.high }));
  // How long is left to choose. Once it is chosen there is nothing to wait for.
  if (!d.boost.taken) ui.add({ kind: 'meter', text: '', detail: '', value: d.boost.left, max: 1, color: T.green, thick: 2 }, { x, y: r.y + r.h - pad - 1, w: inner, h: 6 });
}

// Where the run of kills is told, while there is one: up and to the right of the crosshair, clear of
// what is aimed at and of the barrel. A raised sight's housing grows with the height of the window,
// and the count steps aside for it.
function runPlace({ run, scope, aiming, shoulder }, w, h, compact, state) {
  const raised = glide(state, 'raised', scope || aiming && !shoulder ? 1 : 0, 140), side = compact ? 64 : 88;
  if (!(run?.left > 0 && (run.points || run.count > 1))) return null;
  return { x: Math.min(w - 96, w / 2 + side + raised * Math.max(0, h * .16 - side)), y: h / 2 - (compact ? 56 : 70), w: 92, h: 46 };
}

const smooth = (value, from, to) => { const t = clamp((value - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };

// Everything marked in the world, in one pass: a pin in view with its name and range, or a tag at
// the screen edge pointing the way. They are drawn first, under the panels.
function worldLabels(ui, d, { compact, state, start, px, w, h, x, top, bottom }, { portrait, blocked, radar }) {
  const { measure } = ui, items = [], placed = [];
  // Marker positions arrive in screen pixels; the layout may be in larger ones (px).
  const inside = (r, xx, yy) => xx > r.x && xx < r.x + r.w && yy > r.y && yy < r.y + r.h;
  const edgeTop = compact ? portrait ? (radar ? radar.y + radar.h : top + 90) + 8 : top + 75 : top + 130;
  const edgeBottom = h - bottom - (compact ? 170 : 150), viewBottom = compact ? h - bottom - 110 : h * .86;
  const seen = [];
  for (const marker of d.markers ?? []) {
    const { name, note = '' } = marker, title = upper(name), full = (marker.danger ? 12 : 11) + (compact ? -.5 : 1);
    let mx = marker.x * px, my = marker.y * px, angle;
    // A boss straight ahead with its head above the view is hard to miss: no tag across its body.
    if (marker.above && marker.forward > 0 && mx > 16 && mx < w - 16 && my <= top + 130) continue;
    // A pin behind a panel counts as out of view: its tag shows beside the panel instead.
    const edge = !(marker.visible && mx > 16 && mx < w - 16 && my > top + 10 && my < viewBottom && !blocked.some(r => inside(r, mx, my)));
    if (edge ? marker.tag === false : marker.pin === false) continue;
    // An inlet beside its own node needs no second label.
    if (marker.kind === 'inlet' && seen.some(other => Math.hypot(other.x - mx, other.y - my) < 64)) continue;
    const lineSize = full - 1, inset = edge || marker.danger ? 14 : 4, limit = compact ? 150 : 210, size = fitLine(title, limit - inset - 2, measure, full, 700, full - 3, .3);
    const quiet = !!marker.quiet && !edge;
    const wide = quiet ? 0 : Math.min(limit, Math.max(30, Math.max(measure(title, size, 700) + title.length * .3, note ? measure(note, lineSize, 600) : 0) + inset + 2));
    const high = quiet ? 0 : size * 1.25 + (note ? lineSize * 1.3 : 0) + 8;
    if (edge) {
      const across = wide / 2 + 20, target = { x: mx, y: my, side: marker.side, forward: marker.forward };
      ({ x: mx, y: my, angle } = edgePoint(target, { x: Math.max(4, x - 14) + across, y: edgeTop + high / 2, w: w - 2 * (Math.max(4, x - 14) + across), h: Math.max(20, edgeBottom - edgeTop - high) }));
    }
    const label = { id: marker.id ?? name, x: mx, y: my, w: wide, h: high, edge, angle, quiet, danger: marker.danger, above: marker.above, marker, name, note, size, lineSize };
    placed.push(label);
    if (!edge) seen.push(label);
  }
  state.labels ??= new Map();
  // Text also stays off the crosshair.
  const cx = w / 2, cy = h / 2, clear = compact ? 30 : 40, run = runPlace(d, w, h, compact, state);
  placeLabels(placed, { keepOut: [...blocked, ...(run ? [{ ...run, x: run.x - 8, w: run.w + 8 }] : []), { x: cx - clear, y: cy - clear, w: clear * 2, h: clear * 2 }], bounds: { x: 2, y: top + 2, w: w - 4, h: Math.max(60, (compact ? edgeBottom : viewBottom) - top) }, memory: state.now == null ? undefined : state.labels });
  for (const label of placed) {
    const { marker, edge, rect } = label;
    let ink = 1;
    if (rect) {
      // The text slides to its place while the pin stays on the target.
      const key = 'label:' + label.id + (edge ? ':edge' : '');
      if (edge) rect.x = label.x + glide(state, key + ':x', rect.x - label.x, 140);
      rect.y = label.y + glide(state, key + ':y', rect.y - label.y, 140);
      // Text near the crosshair is softer, and with the sights up it goes.
      if (!edge) {
        const gap = Math.hypot(Math.max(rect.x - cx, 0, cx - rect.x - rect.w), Math.max(rect.y - cy, 0, cy - rect.y - rect.h));
        ink = (.7 + .3 * smooth(gap, clear, clear * 2.2)) * glide(state, 'aim', d.aiming ? 0 : 1, 140);
      }
    }
    const seenThrough = marker.covered && !edge ? .6 : 1;
    const box = rect ?? { x: label.x - 6, y: label.y - 6, w: 12, h: 12 };
    items.push({ kind: 'marker', text: rect ? label.name + (label.note ? '\n' + label.note : '') : '', name: label.name, note: label.note, color: marker.color, size: label.size, lineSize: label.lineSize, edge, angle: label.angle,
      quiet: label.quiet, danger: marker.danger, pulse: marker.pulse, ink: ink * seenThrough, pin: edge ? null : { x: label.x, y: label.y, ink: seenThrough }, rect: box });
  }
  ui.draw.splice(start, 0, ...items.reverse());
}
