import test from 'node:test';
import assert from 'node:assert/strict';
import { compactHud, shortNodeName, importantNode, fieldTargets, edgePoint, placeLabels, EncounterNotice } from '../dist/hud-layout.mjs';

test('phones use the compact HUD in both orientations; desktop remains full size', () => {
  for (const [w, h] of [[393, 852], [852, 393], [844, 390], [667, 375], [1180, 500]]) assert.equal(compactHud(w, h), true);
  assert.equal(compactHud(1194, 834, true), true);
  assert.equal(compactHud(1280, 720), false);
  assert.equal(compactHud(1920, 1080), false);
});

test('short node labels distinguish branches with a common noun', () => {
  const nodes = [{ name: 'Left Bronchus' }, { name: 'Right Bronchus' }];
  assert.deepEqual(nodes.map(n => shortNodeName(n, nodes)), ['Left', 'Right']);
  const artery = [{ name: 'Arterial Core' }, { name: 'Lateral Branch' }, { name: 'Venous Wall' }];
  assert.deepEqual(artery.map(n => shortNodeName(n, artery)), ['Core', 'Branch', 'Wall']);
  const duplicates = [{ name: 'Upper Left Tissue' }, { name: 'Upper Right Tissue' }];
  assert.equal(shortNodeName(duplicates[0], duplicates), 'Upper Left Tissue');
});

test('node arrows retain damage, active attacks, gashes and blocked airways', () => {
  const node = { id: 'left', health: 100, underAttack: false };
  assert.equal(importantNode(node, {}), false);
  assert.equal(importantNode({ ...node, underAttack: true }, {}), true);
  assert.equal(importantNode({ ...node, health: 74 }, {}), true);
  assert.equal(importantNode(node, { gash: { nodeId: 'left' } }), true);
  assert.equal(importantNode(node, { airway: { ports: [{ nodeId: 'left', open: false }] } }), true);
  assert.equal(importantNode(node, { airway: { ports: [{ nodeId: 'left', open: true }] } }), false);
});

test('compact field markers prioritize danger and nearby objectives without changing simulation order', () => {
  const targets = ['cache', 'nest', 'nest', 'nest', 'boss', 'laser', 'encounter'].map((kind, i) => ({ kind, x: i, z: 0 }));
  const original = [...targets], player = { x: 0, z: 0 };
  assert.deepEqual(fieldTargets(targets, player, true).map(t => t.kind), ['laser', 'boss', 'encounter', 'nest']);
  assert.equal(fieldTargets(targets, player, true)[3], targets[1]);
  assert.deepEqual(targets, original);
  assert.equal(fieldTargets(targets, player, false), targets);
});

test('a marker budget never drops simultaneous laser warnings or a boss', () => {
  const targets = [...Array.from({ length: 5 }, (_, x) => ({ kind: 'laser', x, z: 0 })), { kind: 'boss', x: 9, z: 0 }, { kind: 'cache', x: 0, z: 0 }];
  assert.equal(fieldTargets(targets, { x: 0, z: 0 }, true).length, 6);
});

test('encounter notices fade after arrival while warnings and delayed breaches remain visible', () => {
  const view = new EncounterNotice(), e = { id: 1, stage: 'warning' };
  assert.equal(view.update(e, 10), true);
  assert.equal(view.update(e, 90), true);
  e.stage = 'holding';
  assert.equal(view.update(e, 95), true);
  assert.equal(view.update(e, 120), true);
  e.stage = 'active';
  assert.equal(view.update(e, 125), true);
  assert.equal(view.update(e, 127.4), true);
  assert.equal(view.update(e, 127.5), false);
  e.stage = 'clear';
  assert.equal(view.update(e, 130), true);
  assert.equal(view.update(e, 132), false);
});

test('new encounters, reroutes, replay and reconnect clocks restart a notice', () => {
  const view = new EncounterNotice(), e = { id: 1, stage: 'active' };
  view.update(e, 20);
  assert.equal(view.update(e, 30), false);
  assert.equal(view.update({ ...e, id: 2 }, 30), true);
  assert.equal(view.update({ ...e, id: 2, reroute: true }, 40), true);
  assert.equal(view.update({ ...e, id: 2, reroute: true }, 1), true);
  assert.equal(view.update(null, 1), false);
  assert.equal(view.update(e, 1), true);
});

test('a decoy rush announces the real breach even after its arrival notice faded', () => {
  const view = new EncounterNotice(), e = { id: 1, stage: 'active', pattern: 'feint', spawned: 1 };
  view.update(e, 0);
  assert.equal(view.update(e, 4), false);
  assert.equal(view.update({ ...e, spawned: 3 }, 5), true);
  assert.equal(view.update({ ...e, spawned: 4 }, 8), false);
});

const crosses = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const view = { x: 0, y: 0, w: 1280, h: 720 };

test('labels on the same target stack beside it instead of printing over each other', () => {
  const labels = ['boss', 'node', 'gash', 'cache'].map((id, i) => ({ id, x: 640 + i * 4, y: 300, w: 120, h: 30, danger: true }));
  placeLabels(labels, { bounds: view });
  const shown = labels.filter(label => label.rect);
  assert.ok(shown.length >= 3);
  for (const a of shown) for (const b of shown) if (a !== b) assert.equal(crosses(a.rect, b.rect), false, a.id + ' covers ' + b.id);
  for (const { rect } of shown) for (const { x, y } of labels) assert.equal(crosses(rect, { x: x - 1, y: y - 1, w: 2, h: 2 }), false, 'a label covers a pin');
});

test('the most important label takes the spot over its target; a name with no room leaves its pin alone', () => {
  const wall = [{ x: 0, y: 0, w: 1280, h: 260 }, { x: 0, y: 330, w: 1280, h: 390 }];
  const first = { id: 'a', x: 640, y: 316, w: 120, h: 30 }, second = { id: 'b', x: 660, y: 316, w: 120, h: 30 };
  placeLabels([first, second], { keepOut: wall, bounds: view });
  assert.ok(first.rect);
  assert.equal(second.rect, null);
});

test('labels stay out of panels and inside the screen, and an edge tag keeps its room for the arrow', () => {
  const radar = { x: 1130, y: 10, w: 140, h: 150 };
  const edge = { id: 'e', ...edgePoint({ x: 0, y: 0, forward: -1, side: 1 }, { x: 60, y: 60, w: 1160, h: 200 }), w: 110, h: 34, edge: true };
  const near = { id: 'n', x: 1200, y: 90, w: 110, h: 30 };
  placeLabels([edge, near], { keepOut: [radar], bounds: view });
  assert.equal(crosses(edge.rect, radar), false);
  if (near.rect) assert.equal(crosses(near.rect, radar), false);
  assert.ok(edge.rect.x >= 0 && edge.rect.x + edge.rect.w + 10 <= 1280);
});

test('a label holds its place while its neighbour moves a little', () => {
  const memory = new Map(), at = x => {
    const labels = [{ id: 'node', x: 640, y: 300, w: 120, h: 30 }, { id: 'nest', x, y: 300, w: 120, h: 30 }];
    placeLabels(labels, { bounds: view, memory });
    return labels[1].rect.y;
  };
  const start = at(690);
  for (const x of [689, 691, 688, 692, 690]) assert.equal(at(x), start);
});

test('edge tags point the way to turn, also for a target behind the suit', () => {
  const band = { x: 100, y: 100, w: 800, h: 400 };
  const right = edgePoint({ x: 2000, y: 300, forward: 5, side: 9 }, band);
  assert.deepEqual([right.x, right.y], [900, 300]);
  assert.ok(Math.abs(right.angle - Math.PI / 2) < 1e-9);
  // Behind and to the left, although its projected point lands on the right.
  const behind = edgePoint({ x: 800, y: 300, forward: -5, side: -2 }, band);
  assert.equal(behind.x, 100);
  assert.ok(Math.abs(behind.angle + Math.PI / 2) < 1e-9);
});
