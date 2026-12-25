// Presentation rules only; none of these change simulation or input state.
export function compactHud(width, height, touch = false) {
  return width <= 720 || (height <= 520 && width <= 1180) || (touch && width <= 1366);
}

export function shortNodeName(node, nodes) {
  const words = name => name.trim().split(/\s+/);
  const own = words(node.name);
  for (const index of [-1, 0]) {
    const candidate = own.at(index);
    if (nodes.every(other => other === node || words(other.name).at(index)?.toLowerCase() !== candidate.toLowerCase())) return candidate;
  }
  return node.name;
}

export function importantNode(node, sim) {
  return !!(node.underAttack || node.health < 75 || sim.gash?.nodeId === node.id ||
    sim.airway?.ports.some(port => port.nodeId === node.id && !port.open));
}

export function fieldTargets(targets, player, compact) {
  if (!compact) return targets;
  const rank = { laser: 100, boss: 90, ping: 80, encounter: 70, nest: 50, cache: 20 };
  const sorted = [...targets].sort((a, b) => (rank[b.kind] ?? 0) - (rank[a.kind] ?? 0) ||
    Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z));
  const urgent = sorted.filter(t => (rank[t.kind] ?? 0) >= 90);
  return [...urgent, ...sorted.filter(t => (rank[t.kind] ?? 0) < 90).slice(0, Math.max(0, 4 - urgent.length))];
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const PIN = 7;

// Where the tag for a target outside the view sits: on the rim of `band`, along the direction to
// the target. `target` carries its projected point and how far it lies ahead of and beside the
// suit; a point behind the camera projects to the wrong side, so only its side is used.
export function edgePoint(target, band) {
  const cx = band.x + band.w / 2, cy = band.y + band.h / 2;
  const towardX = target.forward > 0 ? target.x - cx : Math.sign(target.side || 1) * band.w;
  const towardY = target.forward > 0 ? target.y - cy : 0;
  const scale = 1 / Math.max(Math.abs(towardX) / Math.max(12, band.w / 2), Math.abs(towardY) / Math.max(12, band.h / 2), .01);
  return { x: cx + towardX * scale, y: cy + towardY * scale, angle: Math.atan2(towardX, -towardY) };
}

// The one placement pass every world label and screen-edge tag goes through, so none covers a HUD
// panel, a touch button or another label. Labels come most important first; each is
// { id, x, y, w, h, edge } where x,y is the target's pin in view, or the centre of an edge tag.
//   keepOut  rectangles of the panels and controls
//   bounds   the area a label may use
//   memory   Map of id -> last vertical nudge, so a label holds its place instead of hopping
// Each label gets `rect` (its text, or null when nothing near it is free) and, in view, the pin
// stays on the target while only the text moves.
export function placeLabels(labels, { keepOut = [], bounds, memory }) {
  const taken = [...keepOut];
  const pins = labels.filter(label => !label.edge && !label.quiet).map(label => ({ x: label.x - PIN, y: label.y - PIN, w: PIN * 2, h: PIN * 2 }));
  const free = rect => !taken.some(other => overlaps(rect, other)) && !pins.some(pin => overlaps(rect, pin));
  const between = (value, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), value));
  for (const label of labels) {
    const { w, h } = label;
    if (!w || !h) { label.rect = null; continue; }
    // An edge tag needs room on the side its arrow points to.
    const side = label.edge ? Math.max(4, Math.abs(Math.sin(label.angle ?? Math.PI / 2)) * (w / 2 + 10) + 8 - w / 2) : 2;
    const lead = label.edge ? Math.max(4, Math.abs(Math.cos(label.angle ?? Math.PI / 2)) * (h / 2 + 10) + 8 - h / 2) : 1;
    const left = bounds.x + side - 2, right = bounds.x + bounds.w - w - side + 2, bottom = bounds.y + bounds.h - h;
    const x = between(label.x - w / 2, left, right);
    const home = between(label.edge ? label.y - h / 2 : label.y - PIN - 5 - h, bounds.y, bottom);
    const last = memory?.get(label.id) ?? 0;
    const room = (px, py) => ({ x: px - side + 2, y: py - lead, w: w + side * 2 - 4, h: h + lead * 2 });
    // With the other labels and panels axis-aligned, the nearest free spot always touches the
    // edge of something in the way, so only those positions need a look.
    const ys = [home, home + last, label.y + PIN + 5], xs = [x];
    for (const other of [...taken, ...pins]) {
      ys.push(other.y - h - lead - .5, other.y + other.h + lead + .5);
      xs.push(other.x - w - side + 1.5, other.x + other.w + side - 1.5);
    }
    let best = null, cost = Infinity;
    // In view the text stays within reach of its pin, up and down and to the side.
    const reach = label.edge ? Infinity : label.danger ? 110 : 58, slip = label.edge ? Infinity : w / 2;
    for (const py of ys) {
      if (py < bounds.y || py > bottom || Math.abs(py - home) > reach) continue;
      for (const px of xs) {
        if (px < left || px > right || Math.abs(px - x) > slip) continue;
        // An edge tag steps sideways before it drops far, a label in view up or down; both would
        // rather stay put than hop.
        const move = (label.edge ? 1 : 3) * Math.abs(px - x) + 2 * Math.abs(py - home) + (label.edge ? 0 : .8 * Math.abs(py - home - last));
        if (move < cost && free(room(px, py))) { best = { x: px, y: py }; cost = move; }
      }
    }
    // With no clear spot an edge tag stays where it points; a label in view keeps only its pin.
    if (!best && !label.edge) { label.rect = null; memory?.delete(label.id); continue; }
    label.rect = { x: best?.x ?? x, y: best?.y ?? home, w, h };
    memory?.set(label.id, label.rect.y - home);
    taken.push(room(label.rect.x, label.rect.y));
  }
  return labels;
}

export class EncounterNotice {
  update(encounter, clock = 0) {
    if (!encounter) { this.key = null; return false; }
    const key = encounter.id + ':' + encounter.stage + ':' + !!encounter.reroute + ':' +
      (encounter.pattern === 'feint' && encounter.spawned >= 3);
    if (this.key !== key || clock < this.since) { this.key = key; this.since = clock; }
    if (encounter.stage === 'warning' || encounter.stage === 'holding') return true;
    return clock - this.since < (encounter.stage === 'clear' ? 1.8 : 2.5);
  }
}
