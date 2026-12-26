import { CJK, isNonLatin, translate, upper, verbatim } from './i18n.mjs';
import { fitLine, fitSize, lines, spacing, intersect, clamp } from './ui-core.mjs';
import { DANGER, GRADE_COLORS, UI_THEME, nodeColor, uiFace, uiLineHeight } from './ui-theme.mjs';
import { TIERS } from './achievements.mjs';
import { KEYCAP, keycap } from './hud-feed.mjs';

// A keycap inside a line of text is this much wider than its letters on each side.
const CAP_PAD = 6;
const grown = (r, x, y) => ({ x: r.x - x, y: r.y - y, w: r.w + x * 2, h: r.h + y * 2 });
const uncapped = text => text.includes(KEYCAP) ? text.split(KEYCAP).join('') : text;

export { UI_THEME } from './ui-theme.mjs';
// The renderer consumes only draw commands and a resource resolver. It does not
// query the DOM, change game state, or own input. A native host can replace it.
export class CanvasUiRenderer {
  constructor(canvas, resource) {
    this.canvas = canvas; this.c = canvas.getContext('2d', { alpha: true });
    if (!this.c) throw new Error('The game UI needs a 2D canvas context.');
    this.resource = resource; this.widths = new Map(); this.middles = new Map(); this.spacing = 'letterSpacing' in this.c;
    // The HUD measures the same few dozen words every frame, so widths are kept.
    this.measure = (text, size = 14, weight = 500, face) => {
      const value = String(translate(text)), key = size + '|' + weight + '|' + (face ?? '') + '|' + value;
      let width = this.widths.get(key);
      if (width === undefined) {
        this.font(size, weight, face);
        const plain = uncapped(value);
        width = this.c.measureText(plain).width + (value.length - plain.length) * CAP_PAD;
        if (this.widths.size > 5000) this.widths.clear();
        this.widths.set(key, width);
      }
      return width;
    };
  }
  // The bundled fonts have loaded: widths measured with a stand-in no longer hold.
  forgetWidths() { this.widths.clear(); this.middles.clear(); }
  // `zoom`: how many screen pixels one layout pixel takes (menus on a large screen).
  resize(w, h, ratio, zoom = 1) {
    ratio = Math.max(1, ratio || 1);
    const width = Math.max(1, Math.round(w * ratio)), height = Math.max(1, Math.round(h * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
    this.ratio = ratio * zoom; this.w = w / zoom; this.h = h / zoom;
  }
  font(size = 14, weight = 500, face) { this.c.font = `${weight} ${size}px ${uiFace(weight, face)}`; }
  box(r, fill, stroke, radius = 2) {
    const c = this.c; c.beginPath(); c.roundRect(r.x, r.y, Math.max(0, r.w), Math.max(0, r.h), radius);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.stroke(); }
  }
  text(text, r, size = 14, color = UI_THEME.paper, weight = 500, align = 'left', maxLines = Infinity, lineHeight = 1.4, face, tracking = 0, outline = false) {
    if (!text) return;
    // Letter spacing would pull Devanagari's joined letters apart and gap Chinese characters.
    if (tracking && isNonLatin(translate(text))) tracking = 0;
    const metric = value => this.measure(value, size, weight, face) + Math.max(0, value.length - 1) * tracking;
    const room = Math.max(8, r.w), list = lines(text, room, metric, size, weight, face);
    const count = Math.min(list.length, maxLines, r.h > 0 ? Math.max(1, Math.floor(r.h / (size * lineHeight) + .08)) : Infinity);
    // Text cut short by its line limit says so.
    if (list.length > count && count === maxLines) list[count - 1] = this.shorten(list[count - 1] + ' ' + list[count], room, metric);
    this.font(size, weight, face); this.c.textBaseline = 'top'; this.c.textAlign = 'left';
    for (let index = 0; index < count; index++) {
      const line = list[index], x = align === 'left' ? r.x : align === 'center' ? r.x + (r.w - metric(line)) / 2 : r.x + r.w - metric(line);
      this.line(line, x, r.y + index * size * lineHeight, size, color, tracking, outline);
    }
    return count * size * lineHeight;
  }
  shorten(line, width, metric) {
    while (line.length > 1 && metric(line + '…') > width) line = line.slice(0, -1);
    return line.trimEnd() + '…';
  }
  // One finished line from its left edge, in the font already set. Key names in it become keycaps.
  line(line, x, y, size, color, tracking = 0, outline = false) {
    const c = this.c;
    c.fillStyle = color;
    if (outline) { c.strokeStyle = 'rgba(4,8,10,.72)'; c.lineWidth = Math.max(2.4, size * .085); c.lineJoin = 'round'; }
    const put = part => {
      if (!tracking || this.spacing) {
        if (this.spacing) c.letterSpacing = tracking + 'px';
        if (outline) c.strokeText(part, x, y);
        c.fillText(part, x, y); x += c.measureText(part).width;
        if (tracking) c.letterSpacing = '0px';
      } else for (const char of part) { if (outline) c.strokeText(char, x, y); c.fillText(char, x, y); x += c.measureText(char).width + tracking; }
    };
    if (!line.includes(KEYCAP)) return put(line);
    line.split(KEYCAP).forEach((part, index) => {
      if (index % 2 === 0) { if (part) put(part); return; }
      const width = c.measureText(part).width + CAP_PAD * 2, high = size * 1.42, top = y + size * .5 - high / 2;
      this.box({ x: x + 1, y: top + 2, w: width - 2, h: high }, '#00000080', null, 3);
      this.box({ x: x + 1, y: top, w: width - 2, h: high }, '#e9f1ec', null, 3);
      this.box({ x: x + 1, y: top + high - 2.5, w: width - 2, h: 2.5 }, '#9fb0a8', null, 1.5);
      c.fillStyle = '#10181a'; c.fillText(part, x + CAP_PAD, y - .5); c.fillStyle = color;
      x += width;
    });
  }
  // A single line centred on the box's height by its capitals, shortened when it does not fit.
  label(text, r, size = 14, color = UI_THEME.paper, weight = 600, align = 'left', { face, tracking = 0, outline = false, raw = false } = {}) {
    if (!text) return;
    let line = String(raw ? text : translate(text));
    if (tracking && isNonLatin(line)) tracking = 0;
    const metric = value => this.measure(value, size, weight, face) + Math.max(0, value.length - 1) * tracking;
    if (metric(line) > r.w + .5) line = this.shorten(line, r.w, metric);
    const width = metric(line), key = weight + '|' + (face ?? '');
    this.font(size, weight, face); this.c.textBaseline = 'top'; this.c.textAlign = 'left';
    let middle = this.middles.get(key);
    if (middle === undefined) {
      const box = this.c.measureText('H'); middle = (box.actualBoundingBoxDescent - box.actualBoundingBoxAscent) / 2 / size;
      this.middles.set(key, middle = Number.isFinite(middle) ? middle : .5);
    }
    this.line(line, align === 'left' ? r.x : align === 'center' ? r.x + (r.w - width) / 2 : r.x + r.w - width, r.y + r.h / 2 - middle * size, size, color, tracking, outline);
    return width;
  }
  // Wrapped text centred in its box, top to bottom.
  centred(text, r, size, color, weight = 600, align = 'left', { tracking = 0, leading = 1.32, face } = {}) {
    text = translate(text);
    if (tracking && isNonLatin(text)) tracking = 0;
    const metric = value => this.measure(value, size, weight, face) + Math.max(0, value.length - 1) * tracking;
    // A word wider than the button closes its letters up and makes the label a little smaller instead of breaking in two.
    if (!CJK.test(text)) {
      const words = String(text).split(' '), least = size * .6;
      if (words.some(word => metric(word) > r.w)) tracking = 0;
      for (const word of words) { const wide = metric(word); if (wide > r.w) size = Math.max(least, size * r.w / wide - .1); }
    }
    const rows = () => Math.max(1, Math.floor(r.h / (size * leading) + .12)), small = size * .8;
    let list = lines(text, r.w, metric, size, weight, face);
    // Text with a line too many goes a little smaller before it is cut short.
    while (list.length > rows() && size - .5 >= small) { size -= .5; list = lines(text, r.w, metric, size, weight, face); }
    const step = size * leading, count = Math.min(list.length, rows()), top = r.y + (r.h - count * step) / 2;
    if (list.length > count) list[count - 1] = this.shorten(list[count - 1] + ' ' + list[count], r.w, metric);
    for (let i = 0; i < count; i++) this.label(list[i], { x: r.x, y: top + i * step, w: r.w, h: step }, size, color, weight, align, { tracking, face, raw: true });
  }
  // A beat from 0 to 1, `rate` times a second; steady at 1 with Settings > Reduce motion.
  beat(rate) { return this.still ? 1 : .5 + .5 * Math.sin(performance.now() / 1000 * Math.PI * 2 * rate); }
  icon(name, r, color = UI_THEME.paper) {
    const c = this.c; c.save(); c.translate(r.x, r.y); c.scale(r.w / 24, r.h / 24); c.lineWidth = 1.5; c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = color; c.fillStyle = color;
    const paths = {
      arrow: 'M4 12h15M14 6l6 6-6 6', back: 'M20 12H5M10 6l-6 6 6 6', down: 'M6 9l6 6 6-6', close: 'M6 6l12 12M18 6 6 18', check: 'M5 12l4 4L19 6',
      target: 'M12 2v4M12 18v4M2 12h4M18 12h4M12 7a5 5 0 1 0 .01 0',
      users: 'M3 21v-3a5 5 0 0 1 10 0v3M8 4a4 4 0 1 0 .01 0M16 4a4 4 0 0 1 0 8M17 15a5 5 0 0 1 5 5',
      weapon: 'M3 8h15l3 3-3 3H9l-2 6H3l2-8H2V8M10 14v4h4v-4M18 7V4',
      book: 'M12 6C8 3 4 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-4-1-7 0-10 2v15',
      shield: 'M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6L12 2M12 7v10M7 12h10',
      reset: 'M4 9a8 8 0 1 1 0 7M4 3v6h6',
      infinity: 'M12 12c-2-2.7-3.6-4-5.5-4a4 4 0 0 0 0 8c1.9 0 3.5-1.3 5.5-4s3.6-4 5.5-4a4 4 0 0 1 0 8c-1.9 0-3.5-1.3-5.5-4',
      volume: 'M3 9h4l5-5v16l-5-5H3V9M16 8a6 6 0 0 1 0 8M19 4a11 11 0 0 1 0 16',
      muted: 'M3 9h4l5-5v16l-5-5H3V9M17 9l6 6M23 9l-6 6',
      pause: 'M8 5v14M16 5v14',
      bolt: 'M13 2 4 14h7l-1 8 9-12h-7l1-8z',
      settings: 'M10 2h4l1 4 3 1 3-1 2 4-3 3v3l1 3-4 3-3-2h-3l-3 2-4-3 1-3v-3L1 10l2-4 3 1 3-1 1-4M12 8a4 4 0 1 0 .01 0',
      trophy: 'M7 3h10v5a5 5 0 0 1-10 0V3M7 5H3v2a4 4 0 0 0 4 4M17 5h4v2a4 4 0 0 1-4 4M12 13v4M8 21h8M9 17h6v4',
      lock: 'M6 11h12v10H6zM8 11V8a4 4 0 0 1 8 0v3M12 15v2',
    };
    const path = paths[name] ?? paths.target; c.stroke(new Path2D(path)); c.restore();
  }
  // The touch controls' icons, drawn on a 24-unit grid: what each button does, not its name.
  // Outlines in the button's ink, with a faint fill where a solid shape reads better at thumb size.
  touchIcon(name, r, color) {
    const c = this.c;
    c.save(); c.translate(r.x, r.y); c.scale(r.w / 24, r.h / 24);
    c.strokeStyle = color; c.fillStyle = color; c.lineWidth = 1.7; c.lineCap = 'round'; c.lineJoin = 'round';
    const stroke = path => c.stroke(new Path2D(path));
    const fill = (path, alpha = .22) => { c.globalAlpha = alpha; c.fill(new Path2D(path)); c.globalAlpha = 1; };
    const drone = () => {
      fill('M7.5 10h9l-1 3.5h-7z', .35); stroke('M7.5 10h9l-1 3.5h-7zM9 8v2M15 8v2M4 7.5h7M13 7.5h7');
    };
    const turretBody = () => {
      fill('M7 9h8v5H7z', .35); stroke('M7 9h8v5H7zM15 11h6M11 14v3M11 17l-4.5 4.5M11 17l4.5 4.5M11 17v4.5');
    };
    switch (name) {
      case 'grenade': {
        // A frag grenade: a segmented egg body, the fuse head, its spoon down the side and the pin ring.
        const body = new Path2D(); body.ellipse(11, 15.2, 6.4, 7.1, 0, 0, Math.PI * 2);
        c.globalAlpha = .28; c.fill(body); c.globalAlpha = 1;
        c.save(); c.clip(body); c.lineWidth = 1.1; stroke('M3 12.2h16M3 15.4h16M3 18.6h16M8 7v17M14 7v17'); c.restore();
        c.stroke(body);
        fill('M8.4 5.6h5.2v3.2H8.4z', .5); stroke('M8.4 5.6h5.2v3.2H8.4z');
        stroke('M13.6 6.2c3 .2 4.6 1.8 4.9 5');
        c.lineWidth = 1.4; c.beginPath(); c.arc(17.6, 3.8, 1.9, 0, Math.PI * 2); c.stroke(); stroke('M13.6 5.6l2.3-.9');
        break;
      }
      case 'stun':
        // A stun charge: a bolt inside its ring.
        c.beginPath(); c.arc(12, 12, 9.2, 0, Math.PI * 2); c.stroke();
        fill('M13.2 4.6 7.6 13h4l-1.2 6.4L16.4 11h-4z', .9); stroke('M13.2 4.6 7.6 13h4l-1.2 6.4L16.4 11h-4z');
        break;
      case 'jump':
        stroke('M12 17V4.5M6.5 10 12 4.5l5.5 5.5M5 21h14'); c.lineWidth = 1.2; stroke('M8 17.5h1.5M14.5 17.5H16');
        break;
      case 'dash':
        stroke('M10 6l6 6-6 6M15 6l6 6-6 6'); c.lineWidth = 1.3; stroke('M2.5 8.5h5M1.5 12h6M2.5 15.5h5');
        break;
      case 'crouch':
        // Crouch / slide: a figure down on one knee, with a down arrow over it.
        c.beginPath(); c.arc(13.5, 7.2, 2.1, 0, Math.PI * 2); c.stroke();
        fill('M11.5 10.2l4 1.2-1 4.6 3.6 1.8-.6 1.6-5.2-2.2z', .3);
        stroke('M11.5 10.2l4 1.2-1 4.6 3.6 1.8M14.5 16 9 16.4l-.8 4.6M11.6 11.4 7.8 14.2');
        stroke('M4 21h16'); c.lineWidth = 1.3; stroke('M4.5 2.5v5M2.5 5.5l2 2 2-2');
        break;
      case 'melee':
        // A bash: a clenched fist with an impact flash.
        fill('M6.5 11.5V9a1.6 1.6 0 0 1 3.2 0V8a1.6 1.6 0 0 1 3.2 0v.5a1.6 1.6 0 0 1 3.2 0v1a1.6 1.6 0 0 1 3.2 0v4.3c0 4-2.8 6.7-6.8 6.7h-1.2c-3.1 0-4.8-2.1-4.8-5v-3z', .3);
        stroke('M6.5 11.5V9a1.6 1.6 0 0 1 3.2 0v2M9.7 10V8a1.6 1.6 0 0 1 3.2 0v2.5M12.9 10.5v-2a1.6 1.6 0 0 1 3.2 0v2M16.1 10.5v-1a1.6 1.6 0 0 1 3.2 0v4.3c0 4-2.8 6.7-6.8 6.7h-1.2c-3.1 0-4.8-2.1-4.8-5v-4c0-1.2 2-1.5 3 0');
        c.lineWidth = 1.3; stroke('M2.5 6.5l2 1.5M3.5 2.5l1.6 2.4M8.5 1.8v2.6');
        break;
      case 'swap':
        stroke('M4 8.5h15M15.5 5l3.5 3.5-3.5 3.5M20 15.5H5M8.5 12 5 15.5 8.5 19');
        break;
      case 'reload':
        // A magazine inside a turning arrow.
        fill('M10 8.5h4l.6 7h-5.2z', .4); stroke('M10 8.5h4l.6 7h-5.2zM10.4 11h3.4');
        stroke('M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 3.5v3.7h-3.7');
        break;
      case 'repair':
        // A wrench.
        c.lineWidth = 3.2; stroke('M5 19.2 13.4 10.8'); c.lineWidth = 2.1;
        c.beginPath(); c.arc(16, 8.2, 3.9, -Math.PI / 4 + .75, -Math.PI / 4 - .75 + Math.PI * 2); c.stroke();
        c.lineWidth = 1; c.beginPath(); c.arc(5, 19.2, .7, 0, Math.PI * 2); c.stroke();
        break;
      case 'fire':
        // A reticle with a hot centre.
        c.beginPath(); c.arc(12, 12, 6.8, 0, Math.PI * 2); c.stroke();
        stroke('M12 1.8v5.2M12 17v5.2M1.8 12H7M17 12h5.2');
        c.beginPath(); c.arc(12, 12, 1.7, 0, Math.PI * 2); c.fill();
        break;
      case 'move':
        turretBody(); c.lineWidth = 1.3; stroke('M3 4h5M3 4v5M21 4h-5M21 4v5');
        break;
      case 'jammed':
        turretBody(); c.lineWidth = 1.5; stroke('M17 2.5l4 4M21 2.5l-4 4');
        break;
      case 'station':
        // Send the drone to hold here: drone over a placed pin.
        drone(); stroke('M12 15v6M9.5 18.5 12 21l2.5-2.5');
        break;
      case 'recall':
        // Bring the drone back: drone with a returning arrow.
        drone(); stroke('M18 21.5h-6a3.5 3.5 0 0 1 0-7h1M10.5 12.8l2.5 1.7-2 2.3');
        break;
      // The boosts' own marks; the others are the suit's moves they go with.
      case 'crit':
        // A pathogen bursting from its middle.
        stroke('M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4M5.3 5.3l2.8 2.8M15.9 15.9l2.8 2.8M18.7 5.3l-2.8 2.8M8.1 15.9l-2.8 2.8');
        c.beginPath(); c.arc(12, 12, 2.6, 0, Math.PI * 2); c.fill();
        break;
      case 'arc':
        // A spark that jumps from one body to the next.
        c.beginPath(); c.arc(4.6, 17.6, 2.6, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.arc(19.4, 6.4, 2.6, 0, Math.PI * 2); c.stroke();
        stroke('M7 15.4l4-6 2.4 5.2 3.8-5.8');
        break;
      case 'health':
        fill('M9.2 4h5.6v5.2H20v5.6h-5.2V20H9.2v-5.2H4V9.2h5.2z', .35); stroke('M9.2 4h5.6v5.2H20v5.6h-5.2V20H9.2v-5.2H4V9.2h5.2z');
        break;
      case 'buff':
        stroke('M5 12.5 12 6l7 6.5M5 19l7-6.5 7 6.5');
        break;
      default:
        turretBody();
    }
    c.restore();
  }

  image(key, r, cover = false, alpha = 1) {
    const image = this.resource(key);
    if (!image || !(image.videoWidth ?? image.naturalWidth ?? image.width) || image.complete === false) return;
    const iw = image.videoWidth || image.naturalWidth || image.width, ih = image.videoHeight || image.naturalHeight || image.height;
    if (!iw || !ih) return;
    // A picture photographed for another shape than its canvas (the Armory's weapon) says which.
    const shape = image.viewAspect ?? iw / ih, w = (cover ? r.w / r.h > shape : r.w / r.h < shape) ? r.w : r.h * shape, h = w / shape;
    const c = this.c; c.save(); c.beginPath(); c.rect(r.x, r.y, r.w, r.h); c.clip(); c.globalAlpha *= alpha;
    try { c.drawImage(image, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h); } catch { /* A still-loading/failed optional portrait gets the themed placeholder. */ }
    c.restore();
  }
  // Right-aligned text whose digits all take the width of a zero (tabular figures), in the body
  // face. Canvas text has no font-variant-numeric, so each digit is placed in its own cell.
  figures(text, r, size = 13, color = UI_THEME.paper, weight = 600) {
    text = String(translate(text ?? ''));
    if (!text) return;
    const c = this.c; this.font(size, weight); c.fillStyle = color; c.textBaseline = 'top'; c.textAlign = 'center';
    const cell = c.measureText('0').width, advance = ch => /\d/.test(ch) ? cell : c.measureText(ch).width;
    let x = r.x + r.w - [...text].reduce((sum, ch) => sum + advance(ch), 0);
    for (const ch of text) { const a = advance(ch); c.fillText(ch, x + a / 2, r.y); x += a; }
    c.textAlign = 'left';
  }
  render(scene, state) {
    this.still = !!state.still && scene.type === 'combat';
    const c = this.c; c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0); c.clearRect(0, 0, this.w, this.h);
    if (scene.background) {
      c.fillStyle = UI_THEME.base; c.fillRect(0, 0, this.w, this.h);
      // Title and loading screens show their key art; content screens keep it as a faint texture.
      const feature = scene.type === 'menu' || scene.type === 'loading';
      this.image(scene.background, { x: 0, y: 0, w: this.w, h: this.h }, true, scene.type === 'menu' ? .85 : scene.type === 'loading' ? .8 : .17);
      // The text column on the left is shaded for legibility; the art opens up toward the right.
      const shade = c.createLinearGradient(0, 0, this.w, this.h * .35); shade.addColorStop(0, '#080e13f2'); shade.addColorStop(.42, feature ? '#0b131bb0' : '#0b131be6'); shade.addColorStop(1, feature ? '#080e1318' : '#080e1338');
      c.fillStyle = shade; c.fillRect(0, 0, this.w, this.h);
      // A floor fade grounds the footer and progress bar; a top fade frames the header rule.
      const floor = c.createLinearGradient(0, this.h * .62, 0, this.h); floor.addColorStop(0, '#080e1300'); floor.addColorStop(1, '#080e13d8');
      c.fillStyle = floor; c.fillRect(0, this.h * .62, this.w, this.h * .38);
      const ceiling = c.createLinearGradient(0, 0, 0, this.h * .16); ceiling.addColorStop(0, '#080e13a0'); ceiling.addColorStop(1, '#080e1300');
      c.fillStyle = ceiling; c.fillRect(0, 0, this.w, this.h * .16);
    } else if (scene.modal) {
      // Over a mission the arena shows through, faint at the top where the title stands.
      const scrim = c.createLinearGradient(0, 0, 0, this.h); scrim.addColorStop(0, '#080e13f0'); scrim.addColorStop(.3, '#080e13d8'); scrim.addColorStop(1, '#080e13b0');
      c.fillStyle = scrim; c.fillRect(0, 0, this.w, this.h);
    }
    else if (scene.type === 'intro' && !scene.film) { c.fillStyle = '#000'; c.fillRect(0, 0, this.w, this.h); }
    // A pane with more content below fades its last 24 px out, so text never stops mid-glyph.
    // Its items draw on a layer whose bottom edge is erased with a gradient, then composite.
    const fading = new Map((scene.panes ?? []).filter(p => p.max > 0 && p.offset < p.max - 1).map(p => [p.id, p]));
    let layerPane = null;
    const flush = () => {
      if (!layerPane) return;
      const l = this.c, { rect } = fading.get(layerPane), bottom = rect.y + rect.h, fade = Math.min(24, rect.h / 3);
      l.save(); l.globalCompositeOperation = 'destination-out';
      const g = l.createLinearGradient(0, bottom - fade, 0, bottom); g.addColorStop(0, '#0000'); g.addColorStop(1, '#000f');
      l.fillStyle = g; l.fillRect(rect.x - 2, bottom - fade, rect.w + 4, fade + 2); l.restore();
      this.c = c; c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(l.canvas, 0, 0); c.restore();
      layerPane = null;
    };
    for (const item of scene.draw) {
      const visible = item.clip ? intersect(item.rect, item.clip) : item.rect;
      if (visible.w <= 0 || visible.h <= 0 || visible.y > this.h || visible.y + visible.h < 0) continue;
      if (item.pane !== layerPane) flush();
      if (!layerPane && fading.has(item.pane) && (this.layer ??= (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : c.canvas.ownerDocument.createElement('canvas')).getContext('2d'))) {
        const layer = this.layer;
        if (layer.canvas.width !== c.canvas.width || layer.canvas.height !== c.canvas.height) { layer.canvas.width = c.canvas.width; layer.canvas.height = c.canvas.height; }
        layer.setTransform(1, 0, 0, 1, 0, 0); layer.clearRect(0, 0, layer.canvas.width, layer.canvas.height); layer.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        this.c = layer; layerPane = item.pane;
      }
      const d = this.c;
      d.save();
      // (A little above the pane too: the dots and accents on capitals reach over the first line's top.)
      if (item.clip) { d.beginPath(); d.rect(item.clip.x, item.clip.y - 3, item.clip.w, item.clip.h + 3); d.clip(); }
      d.globalAlpha = item.disabled ? .4 : item.alpha ?? 1;
      // Part of a HUD laid out in its own, larger pixels (ui-combat.mjs).
      if (item.scale) d.scale(item.scale, item.scale);
      this.item(item, state);
      d.restore();
    }
    flush();
    for (const pane of scene.panes ?? []) if (pane.max > 0) {
      const thumb = Math.max(24, pane.rect.h * pane.rect.h / (pane.max + pane.rect.h));
      // A visible track with a rounded thumb, so scrollbars read as controls rather than stray lines.
      this.box({ x: pane.rect.x + pane.rect.w + 3, y: pane.rect.y, w: 4, h: pane.rect.h }, '#ffffff0f', null, 2);
      this.box({ x: pane.rect.x + pane.rect.w + 3, y: pane.rect.y + (pane.rect.h - thumb) * pane.offset / pane.max, w: 4, h: thumb }, '#c8f794a0', null, 2);
    }
  }
  item(item, state) {
    const { kind } = item, r = item.local ?? item.rect, c = this.c, t = UI_THEME;
    const focused = state.focus === item.id && state.showFocus, hot = state.hover === item.id;
    const active = item.selected || focused || hot;
    const inset = (p = 12) => ({ x: r.x + p, y: r.y + p, w: r.w - p * 2, h: r.h - p * 2 });
    if (kind === 'panel') return item.hud ? this.hudPanel(r, item) : this.box(r, item.color ?? t.panel, item.border ?? t.line);
    if (kind === 'shade') {
      // A soft fade over a full-bleed scene, so panels and text stay readable on top of it.
      const ends = { down: [0, 0, 0, 1], up: [0, 1, 0, 0], right: [0, 0, 1, 0], left: [1, 0, 0, 0] }[item.direction ?? 'down'];
      const g = c.createLinearGradient(r.x + ends[0] * r.w, r.y + ends[1] * r.h, r.x + ends[2] * r.w, r.y + ends[3] * r.h);
      g.addColorStop(0, item.from); g.addColorStop(1, item.to);
      c.fillStyle = g; c.fillRect(r.x, r.y, r.w, r.h);
      return;
    }
    if (kind === 'nameplate') return this.nameplate(r, item);
    if (kind === 'rule') return this.box(r, item.color ?? t.line, null, 0);
    if (kind === 'section') {
      this.text(upper(item.text), { ...r, h: 18 }, 11, t.muted, 600, 'left', 1, 1.3, 'body', 1.4);
      return this.box({ x: r.x, y: r.y + r.h - 3, w: r.w, h: 1 }, t.line, null, 0);
    }
    if (kind === 'grade') {
      const color = GRADE_COLORS[item.text] ?? t.muted;
      this.box(r, color + '1f', color);
      return this.text(item.text, { ...r, y: r.y + r.h * .1 }, r.h * .82, color, 800, 'center', 1, 1.04);
    }
    if (kind === 'grade-part') {
      // Its name, what it came to, and how much of what it can give it gave.
      const name = r.w * .32, value = r.w * .15, given = Math.min(76, r.w * .2), track = { x: r.x + name + value + 12, y: r.y + r.h / 2 - 2, w: r.w - name - value - given - 12, h: 4 };
      this.centred(item.text, { x: r.x, y: r.y, w: name, h: r.h }, 13, '#cfdad8', 500);
      this.centred(item.detail, { x: r.x + name, y: r.y, w: value, h: r.h }, 14, t.paper, 700, 'right');
      this.box(track, '#ffffff1a', null, 2);
      this.box({ ...track, w: track.w * item.points / item.most }, item.points === item.most ? t.green : '#ffc888', null, 2);
      return this.centred(item.points + ' / ' + item.most, { x: r.x + r.w - given, y: r.y, w: given, h: r.h }, 13, t.muted, 600, 'right');
    }
    if (kind === 'icon') return this.icon(item.icon, r, item.color);
    if (kind === 'image' || kind === 'preview') {
      this.box(r, '#0c151cbd', t.line); this.image(item.src, r, item.cover);
      if (item.caption) {
        this.box({ x: r.x, y: r.y + r.h - 34, w: r.w, h: 34 }, '#09121be8', null, 0);
        this.text(upper(item.caption), { x: r.x + 12, y: r.y + r.h - 27, w: r.w - 24, h: 26 }, 21, t.paper, 800, 'left', 1, 1.04);
      }
      if (kind === 'preview') {
        // Viewfinder corners and a LIVE tag frame the turntable instead of a stray dash.
        c.strokeStyle = '#c8f79499'; c.lineWidth = 1.5; c.beginPath();
        for (const [px, py, sx, sy] of [[r.x + 10, r.y + 10, 1, 1], [r.x + r.w - 10, r.y + 10, -1, 1], [r.x + 10, r.y + r.h - 10, 1, -1], [r.x + r.w - 10, r.y + r.h - 10, -1, -1]]) {
          c.moveTo(px, py + sy * 14); c.lineTo(px, py); c.lineTo(px + sx * 14, py);
        }
        c.stroke();
        c.fillStyle = '#ff5a4a'; c.beginPath(); c.arc(r.x + 22, r.y + 22, 3, 0, Math.PI * 2); c.fill();
        this.text('LIVE', { x: r.x + 30, y: r.y + 16, w: 120, h: 14 }, 10, t.paper, 700, 'left', 1, 1.2, 'mono');
        this.text(item.rotateHint ?? 'DRAG TO ROTATE', { x: r.x + 28, y: r.y + r.h - 29, w: r.w - 56, h: 16 }, 10, '#c5d0cf', 500, 'right', 1, 1.3, 'mono');
      }
      return;
    }
    if (kind === 'button' || kind === 'hold') {
      if (item.variant === 'loadout') {
        this.box(r, active ? '#26382d' : '#142028ed', focused ? t.paper : item.selected ? t.green : t.line);
        const line = { x: r.x + 14, w: r.w - 24, h: 24 };
        this.text(upper(item.text), { ...line, y: r.y + 9 }, 11, item.selected ? t.green : t.muted, 600, 'left', 1);
        this.text(item.detail, { ...line, y: r.y + 27 }, 19, t.paper, 800, 'left', 1);
        if (item.selected) this.box({ x: r.x, y: r.y, w: 4, h: r.h }, t.green, null, 0);
        return;
      }
      if (item.variant === 'operator') {
        this.box(r, active ? '#26382de8' : '#142028d9', focused || item.selected ? t.green : t.line);
        if (item.compact) {
          this.image(item.src, { x: r.x + 5, y: r.y + 5, w: 42, h: r.h - 10 });
          const labelSize = Math.min(13, 13 * (r.w - 62) / Math.max(1, this.measure(item.text, 13, 600)));
          this.text(item.text, { x: r.x + 55, y: r.y + 12, w: r.w - 62, h: 20 }, labelSize, item.selected ? t.green : t.paper, 600, 'left', 1);
          // A long trade ("Schwere Sturmpanzerung") is sized to its longest word and may take a third line.
          const tradeSize = fitSize(item.detail, r.w - 62, this.measure, 10, 500, 7.5), rows = lines(item.detail, r.w - 62, this.measure, tradeSize).length;
          this.text(item.detail, { x: r.x + 55, y: r.y + (rows > 2 ? 32 : 35), w: r.w - 62, h: r.h - (rows > 2 ? 34 : 38) }, tradeSize, t.muted, 500, 'left', 3, rows > 2 ? 1.25 : 1.4);
          if (item.selected) this.box({ x: r.x, y: r.y, w: 3, h: r.h }, t.green, null, 0);
          return;
        }
        this.image(item.src, { x: r.x + 8, y: r.y + 6, w: r.w - 16, h: r.h - 62 });
        this.text(item.text, { x: r.x + 10, y: r.y + r.h - 51, w: r.w - 20, h: 25 }, 23, item.selected ? t.green : t.paper, 800, 'center', 1, 1.04);
        this.text(item.detail, { x: r.x + 8, y: r.y + r.h - 23, w: r.w - 16, h: 18 }, 11, t.muted, 500, 'center', 1);
        if (item.selected) this.icon('check', { x: r.x + r.w - 25, y: r.y + 9, w: 15, h: 15 }, t.green);
        return;
      }
      if (item.round) {
        const size = item.size ?? 10, ink = item.color ?? (item.primary ? '#efffd8' : t.paper);
        const side = Math.min(r.w, r.h), cx = r.x + r.w / 2, cy = r.y + r.h / 2, ringed = item.charge != null && item.charge < 1;
        // A button that calls for a tap: held by a Grip Phage, an empty magazine, a node to repair.
        const call = item.alarm ? item.color : item.call, beat = call ? this.beat(item.alarm ? 2.6 : 1.3) : 0;
        if (call) {
          c.globalAlpha *= .3 + .5 * beat; c.strokeStyle = call; c.lineWidth = 3;
          c.beginPath(); c.arc(cx, cy, side / 2 + 2.5, 0, Math.PI * 2); c.stroke();
          c.globalAlpha = 1;
        }
        // Dark glass first, so Fire's pale sight reads over a white sleeve as well.
        if (item.primary) this.box(r, '#0c120cb0', null, side / 2);
        this.box(r, item.alarm ? `rgba(120,24,16,${(.45 + .35 * beat).toFixed(3)})` : item.primary ? '#c8f79461' : active ? '#293127c0' : '#12171070', call ?? item.color ?? (focused ? t.green : ringed ? '#e9f3cc30' : '#e9f3cc85'), side / 2);
        if (ringed) {
          c.strokeStyle = item.tint; c.lineWidth = 2.4;
          c.beginPath(); c.arc(cx, cy, side / 2 - .5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, item.charge)); c.stroke();
        }
        if (item.max) {
          // Throws left, as dots along the button's lower edge.
          for (let i = 0; i < item.max; i++) {
            const a = Math.PI / 2 - (i - (item.max - 1) / 2) * .36;
            c.fillStyle = '#05090bd9'; c.beginPath(); c.arc(cx + Math.cos(a) * side / 2, cy + Math.sin(a) * side / 2, 4.4, 0, Math.PI * 2); c.fill();
            c.fillStyle = i < item.count ? item.tint : '#ffffff4d'; c.beginPath(); c.arc(cx + Math.cos(a) * side / 2, cy + Math.sin(a) * side / 2, i < item.count ? 2.9 : 1.6, 0, Math.PI * 2); c.fill();
          }
        }
        if (ringed || (item.max && !item.count)) c.globalAlpha = .45;
        if (item.touchIcon) {
          const size = Math.round(side * (item.primary ? .5 : .6));
          this.touchIcon(item.touchIcon, { x: r.x + (r.w - size) / 2, y: r.y + (r.h - size) / 2, w: size, h: size }, ink);
          return;
        }
        this.label(item.text, { x: r.x + 4, y: r.y, w: r.w - 8, h: r.h }, size, ink, 500, 'center'); return;
      }
      if (item.variant === 'supply') {
        // A support option at the junction: its key as a keycap, then what it does.
        this.box(r, item.selected ? '#26382df0' : active ? '#24363ee8' : '#16252de0', item.selected || active ? t.green : '#ffffff2b', 3);
        const lead = item.key ? 34 : item.selected ? 26 : 0;
        if (item.selected) this.icon('check', { x: r.x + 8, y: r.y + (r.h - 16) / 2, w: 16, h: 16 }, t.green);
        else if (item.key) this.label(keycap(item.key), { x: r.x + 6, y: r.y, w: 30, h: r.h }, 12, t.paper, 700, 'center');
        this.centred(upper(item.text), { x: r.x + 7 + lead, y: r.y + 3, w: r.w - 14 - lead, h: r.h - 6 }, item.size, item.selected ? t.green : t.paper, 700, lead ? 'left' : 'center', { tracking: .4, leading: 1.2 });
        return;
      }
      if (item.variant === 'boost') {
        // A boost on offer: its colour along the top, its key, its mark, its name and what it does.
        this.box(r, item.selected ? '#26382df6' : active ? '#24363ef2' : '#131f27ee', item.selected || active ? t.green : '#ffffff2b', 3);
        this.box({ x: r.x, y: r.y, w: r.w, h: 3 }, item.color, null, 0);
        const { inset, mark, side } = item, y = r.y + (item.compact ? 7 : 11), name = upper(item.text), key = item.key ? 26 : 0;
        const markAt = side ? { x: r.x + inset - 1, y: r.y + (r.h - 24) / 2 + 1, w: 24, h: 24 } : { x: r.x + inset, y: y + (item.top - mark) / 2, w: mark, h: mark };
        if (item.selected) this.icon('check', markAt, t.green); else this.touchIcon(item.icon ?? 'buff', markAt, item.color);
        const x = r.x + inset + (side || mark + 8);
        this.label(name, { x, y, w: r.x + r.w - x - inset - (side ? 0 : key), h: item.top }, item.nameSize, item.selected ? t.green : t.paper, 800, 'left', { tracking: .3, raw: true });
        if (key) this.label(keycap(item.key), { x: r.x + r.w - inset - 22, y: y - 2, w: 24, h: item.top + 4 }, 12, t.paper, 700, 'right');
        this.text(item.detail, { x: side ? x : r.x + inset, y: y + item.top + (side ? 1 : item.compact ? 3 : 7), w: r.w - inset * 2 - side, h: r.h }, item.detailSize, '#c9d5d9', 500, 'left', item.rows, 1.32);
        return;
      }
      if (item.variant === 'menu') {
        // A title-menu row: borderless condensed caps over a hairline; hover or focus slides in a
        // lime bar and a fading sweep, like a game menu rather than a form button.
        this.box({ x: r.x, y: r.y + r.h - 1, w: r.w, h: 1 }, '#ffffff16', null, 0);
        if (active) {
          const sweep = c.createLinearGradient(r.x, 0, r.x + r.w, 0);
          sweep.addColorStop(0, '#c8f79430'); sweep.addColorStop(1, '#c8f79400');
          this.box(r, sweep, null, 0);
          this.box({ x: r.x, y: r.y + 6, w: 4, h: r.h - 12 }, t.green, null, 0);
        }
        const shift = active ? 14 : 4;
        if (item.icon) this.icon(item.icon, { x: r.x + shift, y: r.y + (r.h - 20) / 2, w: 20, h: 20 }, active ? t.green : t.muted);
        // Sized for the room it has while it is slid in, so it does not change when it is.
        const name = upper(item.text), size = fitLine(name, r.w - 54, this.measure, item.size ?? 22, 800, 14, .6);
        this.text(name, { x: r.x + shift + (item.icon ? 32 : 0), y: r.y + (r.h - size * 1.05) / 2, w: r.w - shift - 40, h: size * 1.2 }, size, active ? '#f4ffe6' : t.paper, 800, 'left', 1, 1.05, undefined, .6);
        return;
      }
      const tab = item.variant === 'tab', ghost = item.variant === 'ghost', destructive = item.tone === 'danger';
      const toggle = !item.primary && !tab && !ghost && !item.detail && /^(.+):\s*(ON|OFF)$/i.exec(item.text ?? '');
      if (toggle) {
        // An ON/OFF setting draws as a labelled switch rather than a button with a status suffix.
        const on = upper(toggle[2]) === 'ON';
        this.box(r, active ? '#1b2a31' : '#101b23e8', focused ? t.green : t.line);
        if (active) this.box({ x: r.x, y: r.y, w: 4, h: r.h }, t.green, null, 0);
        this.label(toggle[1], { x: r.x + 14, y: r.y, w: r.w - 90, h: r.h }, fitLine(toggle[1], r.w - 90, this.measure, 15, 600, 10), t.paper, 600);
        const sw = { x: r.x + r.w - 58, y: r.y + r.h / 2 - 11, w: 42, h: 22 };
        this.box(sw, on ? '#c8f794' : '#ffffff1a', on ? null : '#ffffff40', 11);
        c.fillStyle = on ? '#142015' : '#a8b7bf'; c.beginPath(); c.arc(on ? sw.x + sw.w - 11 : sw.x + 11, sw.y + 11, 8, 0, Math.PI * 2); c.fill();
        return;
      }
      const fill = item.primary ? destructive ? t.hot : t.green : active ? t.raised : ghost || tab ? '#0000' : '#142028e8';
      if (item.primary) {
        // Lit from above, with a soft glow while hovered or focused.
        const g = c.createLinearGradient(0, r.y, 0, r.y + r.h);
        g.addColorStop(0, destructive ? '#ffb3a0' : '#dcffb4'); g.addColorStop(1, destructive ? '#e6735c' : '#a9e86f');
        if (active) { c.shadowColor = destructive ? '#ff957e99' : '#c8f79499'; c.shadowBlur = 18; }
        this.box(r, g, focused ? '#f4ffe6' : null);
        c.shadowBlur = 0;
        this.box({ x: r.x + 1, y: r.y + 1, w: r.w - 2, h: 1 }, '#ffffff8c', null, 0);
      } else {
        this.box(r, tab || ghost ? fill : (() => { const g = c.createLinearGradient(0, r.y, 0, r.y + r.h); g.addColorStop(0, active ? '#24363e' : '#172630f0'); g.addColorStop(1, active ? '#1b2a31' : '#0f1a21f0'); return g; })(), focused ? t.green : tab || ghost ? '#0000' : active ? '#c8f79480' : t.line);
        if (!tab && !ghost) this.box({ x: r.x + 1, y: r.y + 1, w: r.w - 2, h: 1 }, active ? '#c8f79433' : '#ffffff12', null, 0);
      }
      if (focused && item.armory) this.box(r, null, t.paper);
      if (tab) this.box({ x: r.x, y: r.y + r.h - 2, w: r.w, h: 2 }, item.selected ? t.green : t.line, null, 0);
      else if (item.selected || (active && !ghost && !item.primary)) this.box({ x: r.x, y: r.y, w: item.selected ? 3 : 4, h: r.h }, t.green, null, 0);
      const ink = item.primary ? '#142015' : destructive ? t.hot : t.paper;
      if (item.iconOnly) { this.icon(item.icon, { x: r.x + (r.w - 20) / 2, y: r.y + (r.h - 20) / 2, w: 20, h: 20 }, ink); return; }
      const padding = item.variant === 'reward' ? 8 : 12;
      let textRect = inset(padding);
      // In a narrow list the best grade earned there stands under the mission's number, so the name keeps its width.
      const under = item.grade && item.badge && r.w < 200;
      if (under) this.text(item.grade, { x: r.x + 10, y: r.y + r.h / 2 + 1, w: 16, h: 18 }, 16, GRADE_COLORS[item.grade] ?? t.muted, 800, 'center', 1, 1.04);
      if (item.badge) { this.text(item.badge, { x: r.x + 10, y: r.y + (r.h - 16) / 2 - (under ? 9 : 0), w: 24, h: 16 }, 11, item.selected ? t.green : t.faint, 500, 'left', 1, 1.3, 'mono'); textRect.x += 30; textRect.w -= 30; }
      if (item.icon) { this.icon(item.icon, { x: r.x + 13, y: r.y + (r.h - 19) / 2, w: 19, h: 19 }, item.primary ? ink : t.green); textRect.x += 31; textRect.w -= 31; }
      if (item.src && item.thumbHeight) {
        // A fixed-size picture tile, vertically centred, on a lighter slate with a hairline frame.
        const tw = item.thumbnail ?? 96, th = item.thumbHeight, tile = { x: r.x + 8, y: r.y + Math.max(6, (r.h - th) / 2), w: tw, h: th };
        this.box(tile, '#1c2a30', item.selected ? '#c8f79499' : '#ffffff24', 3); this.image(item.src, tile, true);
        textRect.x += tw + 12; textRect.w -= tw + 12;
      } else if (item.src) { const tw = item.thumbnail ?? 64; this.image(item.src, { x: r.x + 6, y: r.y + 6, w: tw, h: r.h - 12 }); textRect.x += tw + 12; textRect.w -= tw + 12; }
      if (item.swatch) { this.box({ x: r.x + r.w - 34, y: r.y + 10, w: 24, h: 24 }, item.swatch, '#ffffff60'); textRect.w -= 32; }
      if (item.selected != null && !tab) textRect.w -= 20;
      // Elsewhere at the end of its line.
      if (item.grade && !under) { this.text(item.grade, { x: textRect.x + textRect.w - 18, y: r.y + (r.h - 20) / 2, w: 18, h: 20 }, 19, GRADE_COLORS[item.grade] ?? t.muted, 800, 'center', 1, 1.04); textRect.w -= 24; }
      const size = item.size ?? 16, caps = !item.detail && !item.src && !item.swatch && String(item.text ?? '').length <= 26;
      // An arena's best endless run stands on a line of its own under the name.
      const record = item.record ? 16 : 0;
      if (record) this.label(item.record, { ...textRect, y: r.y + r.h - record - 7, h: record }, fitLine(item.record, textRect.w, this.measure, 12, 500, 9), t.muted, 500);
      if (!item.detail) this.centred(caps ? upper(item.text) : item.text, { ...textRect, y: r.y + 4, h: r.h - 8 - record }, caps ? size - 1 : size, ink, caps ? 700 : 600, item.icon ? 'left' : item.align ?? 'left', { tracking: caps ? .5 : 0 });
      const th = item.detail ? this.text(item.text, textRect, fitSize(item.text, textRect.w, this.measure, size, 600, 11), ink, 600) : 0;
      if (item.detail) this.text(item.detail, { ...textRect, y: textRect.y + th + 5, h: r.h - padding * 2 - th - 5 }, 13, item.primary ? '#324631' : t.muted);
      if (item.selected && !tab) this.icon('check', { x: r.x + r.w - (item.swatch ? 58 : 27), y: r.y + (r.h - 15) / 2, w: 15, h: 15 }, t.green);
      else if (item.expanded != null) this.icon('down', { x: r.x + r.w - 28, y: r.y + (r.h - 18) / 2, w: 18, h: 18 }, t.muted);
      return;
    }
    if (['field', 'choice', 'slider'].includes(kind)) {
      const labelled = !!item.label, y = r.y + (labelled ? item.compact ? 20 : 24 : 0), box = { x: r.x, y, w: r.w, h: item.compact ? 44 : 46 };
      if (labelled) this.text(item.label, { x: r.x, y: r.y, w: r.w, h: 20 }, 12, t.muted);
      this.box(box, active ? '#23353dee' : '#101b23ee', focused ? t.green : t.line);
      if (kind === 'slider') {
        const ratio = clamp((Number(item.value) - Number(item.min ?? 0)) / Math.max(.0001, Number(item.max ?? 100) - Number(item.min ?? 0)), 0, 1);
        this.box({ x: r.x + 14, y: y + 29, w: r.w - 28, h: 3 }, '#dac8b33b');
        this.box({ x: r.x + 14, y: y + 29, w: (r.w - 28) * ratio, h: 3 }, t.green);
        c.beginPath(); c.arc(r.x + 14 + (r.w - 28) * ratio, y + 30, 7, 0, Math.PI * 2); c.fillStyle = t.green; c.fill();
        // The value in the interface's own face, with tabular figures so it does not jitter while dragged.
        this.figures(item.display ?? String(item.value), { x: r.x + 14, y: y + 5, w: r.w - 28, h: 18 }, 13, t.paper, 600);
      } else {
        // What a player typed is never translated.
        this.label(kind === 'choice' ? (item.options?.find(o => o.value === item.value)?.text ?? item.text) : item.value ? verbatim(item.value) : String(item.placeholder || ''), { x: r.x + 12, y, w: r.w - (kind === 'choice' ? 45 : 24), h: box.h }, 14, kind === 'field' && !item.value ? t.muted : t.paper, 500);
        if (kind === 'choice') this.icon('down', { x: r.x + r.w - 29, y: y + 14, w: 17, h: 17 }, t.muted);
      }
      return;
    }
    if (kind === 'profile-chip') return this.profileChip(item, r, focused || hot);
    if (kind === 'profile-card') return this.profileCard(item, r, focused || hot);
    if (kind === 'view-card') {
      // A camera view to choose: its screenshot, name and what it is like (view-choice.mjs).
      const on = item.selected, ring = focused ? t.green : on ? t.green : t.line;
      this.box(r, on ? '#1c2d27f0' : active ? '#1a272ff0' : '#111b22e6', ring);
      const shot = { x: r.x + 10, y: r.y + 10, w: r.w - 20, h: Math.min((r.w - 20) * 9 / 16, r.h - 96) };
      this.box(shot, '#060a0d', null, 0);
      this.image(item.src, shot, true);
      if (on || focused) { c.strokeStyle = t.green; c.lineWidth = 2; c.strokeRect(shot.x + 1, shot.y + 1, shot.w - 2, shot.h - 2); }
      this.text(upper(item.text), { x: r.x + 14, y: shot.y + shot.h + 12, w: r.w - 28, h: 26 }, 20, on || focused ? t.green : t.paper, 800, 'left', 1, 1.05);
      this.text(item.detail ?? '', { x: r.x + 14, y: shot.y + shot.h + 42, w: r.w - 28, h: r.h - shot.h - 52 }, 13, t.muted, 500, 'left', 3, 1.35);
      return;
    }
    if (kind === 'emblem') {
      const on = item.selected, color = item.color ?? t.green;
      this.box(r, on ? '#1c2d27f0' : active ? '#1a272ff0' : '#111b22e6', focused ? t.green : on ? color : t.line);
      const size = Math.min(r.w - 16, r.h - 30);
      this.emblem(item.src, r.x + r.w / 2, r.y + 8 + size / 2, size / 2, on ? color : '#ffffff30');
      // A name too long for one row under its emblem takes two.
      if (this.measure(item.text, 7.5, 600) > r.w - 8) this.centred(item.text, { x: r.x + 4, y: r.y + r.h - 22, w: r.w - 8, h: 20 }, 8, on ? color : t.muted, 600, 'center', { leading: 1.15 });
      else this.text(item.text, { x: r.x + 4, y: r.y + r.h - 20, w: r.w - 8, h: 14 }, fitLine(item.text, r.w - 8, this.measure, 10, 600, 7.5), on ? color : t.muted, 600, 'center', 1, 1.2);
      if (item.disabled) {
        // A boss emblem still to be earned; the item draws faded, the lock at full strength.
        c.globalAlpha = 1;
        const cy = r.y + 8 + size / 2;
        this.box({ x: r.x + r.w / 2 - 14, y: cy - 14, w: 28, h: 28 }, '#060a0dd9', '#ffffff40', 14);
        this.icon('lock', { x: r.x + r.w / 2 - 8, y: cy - 8, w: 16, h: 16 }, '#e9f0f2');
      }
      return;
    }
    if (kind === 'achievement') return this.achievementCard(item, r, focused || hot);
    if (kind === 'achievement-summary') return this.achievementSummary(item, r);
    if (kind === 'achievement-art') {
      const side = Math.min(r.w, r.h), art = { x: r.x + (r.w - side) / 2, y: r.y, w: side, h: side };
      const tier = TIERS[item.tier] ?? TIERS.bronze;
      if (item.unlocked) { c.save(); c.shadowColor = tier.color; c.shadowBlur = 34; this.box({ x: art.x + 10, y: art.y + 10, w: art.w - 20, h: art.h - 20 }, '#000', null, 6); c.restore(); }
      this.image(item.src, art, false, item.unlocked ? 1 : .38);
      if (!item.unlocked) this.icon('lock', { x: art.x + side / 2 - 22, y: art.y + side / 2 - 22, w: 44, h: 44 }, '#e9f0f2');
      return;
    }
    if (kind === 'meter') {
      this.text(item.text, { ...r, h: 20 }, item.size ?? 12, item.color ?? t.paper);
      this.text(item.detail ?? Math.ceil(item.value) + '%', { ...r, h: 20 }, item.size ?? 12, item.color ?? t.green, 500, 'right');
      const fraction = clamp(Number(item.value) / Number(item.max ?? 100), 0, 1), bar = item.thick ?? 3;
      const track = { x: r.x, y: r.y + r.h - 3 - bar, w: r.w, h: bar };
      if (!item.segments) {
        this.box(track, '#e8d8ce38');
        if (item.glowHead && fraction > 0) { c.shadowColor = item.color ?? t.green; c.shadowBlur = 12; }
        this.box({ ...track, w: r.w * fraction }, item.color ?? t.green);
        c.shadowBlur = 0;
        if (item.glowHead && fraction > 0 && fraction < 1) {
          // A bright moving head on a progress bar.
          const hx = r.x + r.w * fraction, hy = track.y + bar / 2, g = c.createRadialGradient(hx, hy, 0, hx, hy, 14);
          g.addColorStop(0, '#ffffffcc'); g.addColorStop(.3, (item.color ?? t.green) + '99'); g.addColorStop(1, '#00000000');
          c.fillStyle = g; c.fillRect(hx - 14, hy - 14, 28, 28);
        }
        return;
      }
      // A HUD gauge: segmented cells, the last one partly filled, with what was just lost behind it.
      this.gauge(track, fraction, clamp((item.trail ?? 0) / Number(item.max ?? 100), 0, 1), item.segments, item.color ?? t.green);
      return;
    }
    if (kind === 'stat') {
      this.box(r, '#142028c9', null);
      const name = upper(item.text);
      this.label(name, { x: r.x + 12, y: r.y + 7, w: r.w - 24, h: 16 }, fitLine(name, r.w - 24, this.measure, 10, 600, 7), t.muted, 600);
      if (item.note) { const noteH = lines(item.note, r.w - 24, this.measure, 12).length * 16; this.text(item.note, { x: r.x + 12, y: r.y + r.h - 7 - noteH, w: r.w - 24, h: noteH }, 12, t.muted, 500, 'left', 9, 16 / 12); }
      if (item.bar == null) return this.text(item.detail, { x: r.x + 12, y: r.y + 28, w: r.w - 24, h: r.h - 30 }, fitSize(item.detail, r.w - 24, this.measure), item.color ?? t.paper, 800, 'left', Infinity, 1.04);
      // An Armory stat: value, the change a previewed part would make, and a bar that fills toward
      // "better", with the gain in green or the loss in red on top of it.
      const better = item.change === 'better', worse = item.change === 'worse';
      const [value, diff] = [item.detail.replace(/[+−]\d.*$/, '').trim(), (item.detail.match(/[+−]\d.*$/) ?? [''])[0]];
      const valueW = this.measure(value, 22, 800);
      this.text(value, { x: r.x + 12, y: r.y + 26, w: r.w - 24, h: 26 }, 22, t.paper, 800, 'left', 1, 1.04);
      if (diff) this.text(diff, { x: r.x + 18 + valueW, y: r.y + 32, w: r.w - 30 - valueW, h: 18 }, 13, better ? t.green : t.hot, 700, 'left', 1, 1.2);
      const track = { x: r.x + 12, y: r.y + r.h - 14, w: r.w - 24, h: 5 };
      this.box(track, '#ffffff14', null, 2);
      this.box({ ...track, w: track.w * Math.max(0, Math.min(1, item.bar)) }, '#c8f794b0', null, 2);
      if (item.delta > 0) this.box({ x: track.x + track.w * item.bar, y: track.y, w: track.w * item.delta, h: track.h }, better ? t.green : worse ? t.hot : t.muted, null, 2);
      return;
    }
    if (kind === 'keyrow' && item.keys?.length) {
      // Bindings as keycaps, right-aligned, with any joining words muted between them.
      this.box({ x: r.x, y: r.y + r.h - 1, w: r.w, h: 1 }, t.line, null, 0);
      this.centred(item.text, { x: r.x, y: r.y, w: r.w * .44, h: r.h - 1 }, 14, '#cfdad8', 500);
      let x = r.x + r.w;
      const y = r.y + (r.h - 25) / 2;
      for (const part of [...item.keys].reverse()) {
        if (part.icon) {
          // The touch button as it looks in the fight.
          x -= 32;
          this.box({ x, y: r.y + (r.h - 33) / 2, w: 32, h: 32 }, part.icon === 'fire' ? '#c8f79433' : '#00000059', part.icon === 'fire' ? '#c8f79499' : '#e9f3cc66', 16);
          this.touchIcon(part.icon, { x: x + 6, y: r.y + (r.h - 33) / 2 + 6, w: 20, h: 20 }, part.icon === 'fire' ? '#efffd8' : t.paper);
          x -= 8;
        } else if (part.key) {
          const width = Math.max(24, this.measure(part.key, 11, 700, 'mono') + 14);
          x -= width;
          this.box({ x, y: y + 2, w: width, h: 24 }, '#00000066', null, 4);
          this.box({ x, y, w: width, h: 24 }, '#1c2a32', '#ffffff40', 4);
          this.label(part.key, { x, y, w: width, h: 24 }, 11, t.paper, 700, 'center', { face: 'mono' });
          x -= 6;
        } else {
          const width = this.measure(part.text, 12.5, 500) + 4;
          x -= width;
          this.label(part.text, { x, y: r.y, w: width, h: r.h - 1 }, 12.5, t.muted, 500);
          x -= 6;
        }
      }
      return;
    }
    if (kind === 'keyrow') {
      this.box({ x: r.x, y: r.y + r.h - 1, w: r.w, h: 1 }, t.line, null, 0);
      this.text(item.text, { x: r.x, y: r.y + 12, w: r.w * .4, h: r.h - 12 }, 14, t.muted);
      return this.text(item.detail, { x: r.x + r.w * .44, y: r.y + 12, w: r.w * .56, h: r.h - 12 }, 13, t.paper, 600, 'right');
    }
    if (kind === 'icon-label') {
      this.box(r, '#14141ab8', t.line);
      this.image(item.src, { x: r.x + 5, y: r.y + 5, w: 38, h: r.h - 10 });
      return this.centred(item.text, { x: r.x + 50, y: r.y + 4, w: r.w - 56, h: r.h - 8 }, 11, t.paper, 600);
    }
    if (kind === 'stick') {
      const x = r.x + r.w / 2, y = r.y + r.h / 2;
      c.beginPath(); c.arc(x, y, r.w / 2, 0, Math.PI * 2); c.fillStyle = '#191b143d'; c.fill(); c.strokeStyle = '#d8efbc66'; c.stroke();
      c.beginPath(); c.arc(x + (state.stick?.x ?? 0) * r.w * .34, y - (state.stick?.z ?? 0) * r.w * .34, 18, 0, Math.PI * 2); c.fillStyle = '#c8f7948c'; c.fill(); return;
    }
    if (kind === 'reticle') return this.reticle(item, r);
    if (kind === 'run') return this.run(item, r);
    if (kind === 'vitals') return this.vitals(item);
    if (kind === 'marker') return this.marker(item, r);
    if (kind === 'node') return this.nodeRow(item, r);
    if (kind === 'threat') return this.threat(item, r);
    if (kind === 'banner') return this.banner(item, r);
    if (kind === 'hint') return this.hint(item, r);
    if (kind === 'prompt') return this.prompt(item, r);
    if (kind === 'lanes') return this.lanes(item, r);
    if (kind === 'ability') return this.ability(item, r);
    if (kind === 'boost') {
      // A special the suit holds. It flares in its own colour when it goes off.
      this.box(r, item.pulse > 0 ? item.color + Math.round(40 + 150 * item.pulse).toString(16).padStart(2, '0') : 'rgba(7,12,14,.7)', item.color + '70', 3);
      const side = r.w * .68;
      this.touchIcon(item.icon, { x: r.x + (r.w - side) / 2, y: r.y + (r.h - side) / 2, w: side, h: side }, item.pulse > .5 ? '#0c1416' : item.color);
      if (item.rank > 1) this.text(String(item.rank), { x: r.x, y: r.y + r.h - 9, w: r.w - 2, h: 10 }, 9, '#f4fbf6', 800, 'right', 1, 1);
      return;
    }
    if (kind === 'radar') return this.radar(item, r);
    if (kind === 'rounds') {
      // One tick per round, spent rounds dim; large magazines fall back to a smooth bar.
      if (item.hidden) return;
      const n = item.size, gap = n > 20 ? 1 : 2, cell = (r.w - gap * (n - 1)) / n;
      if (cell < 1.5) { this.box(r, '#ffffff1c'); this.box({ ...r, w: r.w * item.count / n }, item.color); return; }
      for (let i = 0; i < n; i++) this.box({ x: r.x + r.w - (i + 1) * cell - i * gap, y: r.y, w: cell, h: r.h }, i < item.count ? item.color : '#ffffff1a', null, 1);
      return;
    }
    if (kind === 'slots') {
      // The two carried weapons as key-capped chips, the drawn one lit.
      let x = r.x + r.w;
      for (const slot of [...item.slots].reverse()) {
        const cap = Math.max(16, this.measure(slot.key, 10, 700, 'mono') + 8);
        const label = upper(slot.name), width = this.measure(label, 11, 700) + cap + 20;
        x -= width;
        this.box({ x, y: r.y, w: width, h: r.h }, slot.active ? '#22301ed9' : '#0a0f12b3', slot.active ? t.green : '#ffffff26', 2);
        this.box({ x: x + 6, y: r.y + 5, w: cap, h: r.h - 10 }, null, slot.active ? t.green : '#ffffff55', 2);
        this.text(slot.key, { x: x + 6, y: r.y + 6, w: cap, h: 12 }, 10, slot.active ? t.green : t.muted, 700, 'center', 1, 1.2, 'mono');
        this.text(label, { x: x + cap + 11, y: r.y + 5, w: width - cap - 13, h: 16 }, 11, slot.active ? t.green : t.muted, 700, 'left', 1, 1.2);
        x -= 6;
      }
      return;
    }
    if (kind === 'path') {
      const path = new Path2D(item.path); c.fillStyle = item.fill; c.strokeStyle = item.color ?? '#ffbf69'; c.lineWidth = 2; c.setLineDash([9, 5]); c.fill(path); c.stroke(path); return;
    }
    if (kind === 'scope') return this.scope(r);
    if (kind === 'label') {
      // An urgent call to act (held by a Grip Phage) is a red strip that throbs.
      const size = item.size ?? 10;
      if (item.alarm) this.box(r, `rgba(96,14,10,${(.55 + .35 * this.beat(2.6)).toFixed(3)})`, item.color, 3);
      else if (item.box) this.box(r, '#0a0f12d1', (item.color ?? '#d4c9aa') + '66', 3);
      return this.label(item.text, { x: r.x + 6, y: r.y, w: r.w - 12, h: r.h }, size, item.color ?? t.green, 800, item.align ?? 'center', { face: 'body', tracking: .6 });
    }
    if (kind === 'look' || kind === 'scroll' || kind === 'spacer') return;
    if (item.pulse) c.globalAlpha *= .8 + .2 * this.beat(1.4);
    this.text(item.text, r, item.size ?? (kind === 'heading' ? 24 : 15), item.color ?? t.paper, kind === 'heading' ? 800 : item.weight ?? 500, item.align ?? 'left', item.maxLines, uiLineHeight(item), item.face, item.tracking ?? 0, item.outline);
  }

  // Strokes a path twice: a soft dark outline so it reads on bright tissue, then the colour.
  outlined(draw, color, width = 1.5, outline = .55) {
    const c = this.c;
    c.lineCap = 'round'; c.strokeStyle = `rgba(4,8,10,${outline})`; c.lineWidth = width + 2.2; c.beginPath(); draw(); c.stroke();
    c.strokeStyle = color; c.lineWidth = width; c.beginPath(); draw(); c.stroke();
  }
  // The hip-fire crosshair (ticks open with spread, a centre dot) and the hit confirmation over it:
  // white for a hit, amber for a critical, a larger red cross with a ring for a kill.
  reticle(item, r) {
    const c = this.c, x = r.x + r.w / 2, y = r.y + r.h / 2, gap = Math.max(4, item.offset ?? 8);
    if (!item.aiming) {
      this.outlined(() => {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(x + dx * gap, y + dy * gap); c.lineTo(x + dx * (gap + 7), y + dy * (gap + 7)); }
      }, item.color ?? '#eaf8d4', 1.6, .5);
      c.fillStyle = '#04080a8c'; c.beginPath(); c.arc(x, y, 2.4, 0, Math.PI * 2); c.fill();
      c.fillStyle = item.color ?? '#eaf8d4'; c.beginPath(); c.arc(x, y, 1.2, 0, Math.PI * 2); c.fill();
    }
    if (!item.hit && !item.kill) return;
    const kill = item.kill || 0, strength = Math.max(item.hit || 0, kill);
    const color = kill ? '#ff5442' : item.crit ? '#ffd36b' : '#ffffff';
    const inner = 5 + (1 - strength) * 3 + kill * 2, outer = inner + 6 + kill * 6;
    c.save(); c.globalAlpha *= Math.min(1, .35 + strength);
    this.outlined(() => {
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) { c.moveTo(x + sx * inner * .7071, y + sy * inner * .7071); c.lineTo(x + sx * outer * .7071, y + sy * outer * .7071); }
    }, color, kill ? 2.6 : item.crit ? 2.2 : 1.8, .6);
    if (kill) { c.strokeStyle = `rgba(255,84,66,${.55 * kill})`; c.lineWidth = 1.4; c.beginPath(); c.arc(x, y, outer + 5 - kill * 4, 0, Math.PI * 2); c.stroke(); }
    c.restore();
  }
  // The run of kills beside the crosshair: its points, how many, and the time left to add another. It
  // stays put while it grows, and is gone with the run.
  run(item, r) {
    const c = this.c, k = item.size, color = item.count >= 8 ? '#ff8f78' : item.count >= 4 ? '#ffc888' : '#f2f6ee';
    c.save();
    c.globalAlpha *= Math.min(1, item.left * 4.5) * .94;
    this.text(item.points, r, 14 * k, item.times ? '#dfe9e2' : color, 700, 'left', 1, 1.2, undefined, .2, true);
    if (item.times) {
      const size = (25 + 5 * item.pop) * k;
      this.text(item.times, { x: r.x, y: r.y + 17 * k - 2.5 * item.pop * k, w: r.w, h: 30 * k }, size, color, 800, 'left', 1, 1, undefined, 0, true);
      const bar = { x: r.x, y: r.y + 44 * k, w: 38 * k, h: 2 * k };
      this.box({ x: bar.x - 1, y: bar.y - 1, w: bar.w + 2, h: bar.h + 2 }, '#04080a80');
      this.box({ ...bar, w: bar.w * item.left }, color);
    }
    c.restore();
  }
  // Screen-edge feedback. The tissue is already red, so it darkens as well as tints: a vignette on
  // each hit and, while the suit is failing, edges that stay closed in; and for each recent hit an
  // arc round the crosshair on the side it came from, thicker for a heavier hit.
  vitals(item) {
    const c = this.c, w = this.w, h = this.h, cx = w / 2, cy = h / 2, diag = Math.hypot(w, h) / 2;
    const low = item.low * (.8 + .2 * this.beat(.55 + item.low * .5)), edge = Math.min(1, (item.damage || 0) * 1.5 + low);
    if (edge > .01) {
      const reach = .62 - .2 * edge, g = c.createRadialGradient(cx, cy, diag * reach, cx, cy, diag * 1.02);
      g.addColorStop(0, 'rgba(110,0,4,0)'); g.addColorStop(.4, `rgba(104,0,4,${(edge * .34).toFixed(3)})`); g.addColorStop(1, `rgba(20,0,2,${(edge * .9).toFixed(3)})`);
      c.fillStyle = g; c.fillRect(0, 0, w, h);
    }
    const radius = Math.min(w, h) * (h > w ? .22 : .27);
    for (const hit of item.hits) {
      const a = hit.bearing - Math.PI / 2, thick = 4 + 6 * hit.weight, span = .2 + .16 * hit.weight, ink = Math.min(1, hit.strength * 1.6);
      const arc = (color, width, half) => { c.strokeStyle = color; c.lineWidth = width; c.beginPath(); c.arc(cx, cy, radius, a - half, a + half); c.stroke(); };
      c.save(); c.globalAlpha *= ink; c.lineCap = 'round';
      arc('rgba(5,6,8,.62)', thick + 6, span); arc('#ff7a3d', thick, span); arc('#fff0dc', thick * .42, span * .72);
      // An arrowhead on the outside names the direction.
      c.translate(cx + Math.cos(a) * (radius + thick / 2 + 6), cy + Math.sin(a) * (radius + thick / 2 + 6)); c.rotate(a);
      c.beginPath(); c.moveTo(11, 0); c.lineTo(-1, -9); c.lineTo(-1, 9); c.closePath();
      c.strokeStyle = 'rgba(5,6,8,.62)'; c.lineWidth = 5; c.lineJoin = 'round'; c.stroke(); c.fillStyle = '#ffd9b8'; c.fill();
      c.restore();
    }
  }
  // A rifle scope: dark housing, a lens whose rim darkens and tints, thick posts that thin to fine
  // crosshairs with range ticks, and a lit centre dot.
  scope(r) {
    const c = this.c, radius = Math.min(r.w, r.h) * .36, x = r.w / 2, y = r.h / 2;
    c.beginPath(); c.rect(0, 0, r.w, r.h); c.arc(x, y, radius, 0, Math.PI * 2, true); c.fillStyle = '#020304'; c.fill('evenodd');
    const lens = c.createRadialGradient(x - radius * .18, y - radius * .22, radius * .2, x, y, radius);
    lens.addColorStop(0, 'rgba(120,200,255,.04)'); lens.addColorStop(.72, 'rgba(10,30,40,.06)'); lens.addColorStop(.9, 'rgba(0,6,10,.55)'); lens.addColorStop(1, 'rgba(0,0,0,.95)');
    c.fillStyle = lens; c.beginPath(); c.arc(x, y, radius, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(160,220,255,.16)'; c.lineWidth = 2; c.beginPath(); c.arc(x, y, radius - 3, Math.PI * 1.08, Math.PI * 1.42); c.stroke();
    c.fillStyle = '#050607';
    const post = radius * .46, thick = Math.max(3, radius * .018);
    c.fillRect(x - radius, y - thick / 2, radius - post, thick); c.fillRect(x + post, y - thick / 2, radius - post, thick); c.fillRect(x - thick / 2, y + post, thick, radius - post);
    c.strokeStyle = 'rgba(5,6,7,.92)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(x - post, y); c.lineTo(x + post, y); c.moveTo(x, y - radius); c.lineTo(x, y + post); c.stroke();
    c.beginPath();
    for (let i = 1; i <= 5; i++) { const d = post * i / 6, l = i % 2 ? 4 : 7; c.moveTo(x - d, y - l); c.lineTo(x - d, y + l); c.moveTo(x + d, y - l); c.lineTo(x + d, y + l); c.moveTo(x - l, y + d); c.lineTo(x + l, y + d); }
    c.stroke();
    const glow = c.createRadialGradient(x, y, 0, x, y, 7); glow.addColorStop(0, 'rgba(255,70,60,.9)'); glow.addColorStop(1, 'rgba(255,40,30,0)');
    c.fillStyle = glow; c.beginPath(); c.arc(x, y, 7, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ff4b3e'; c.beginPath(); c.arc(x, y, 1.8, 0, Math.PI * 2); c.fill();
  }

  // A combat HUD frame: smoked glass that darkens toward the bottom, a hairline edge, a clipped
  // top-left corner and short accent brackets on the corners.
  // An operator emblem: a pathogen portrait in a ringed disc.
  emblem(src, cx, cy, radius, color) {
    const c = this.c;
    c.save();
    const g = c.createRadialGradient(cx, cy - radius * .3, radius * .1, cx, cy, radius);
    g.addColorStop(0, '#24343c'); g.addColorStop(1, '#0a1116');
    c.beginPath(); c.arc(cx, cy, radius, 0, Math.PI * 2); c.fillStyle = g; c.fill();
    c.save(); c.beginPath(); c.arc(cx, cy, radius - 1, 0, Math.PI * 2); c.clip();
    const s = radius * 2.3; this.image(src, { x: cx - s / 2, y: cy - s / 2, w: s, h: s }, true);
    c.restore();
    c.lineWidth = Math.max(1.5, radius * .09); c.strokeStyle = color; c.beginPath(); c.arc(cx, cy, radius, 0, Math.PI * 2); c.stroke();
    c.restore();
  }
  profileChip(item, r, active) {
    const t = UI_THEME, color = item.color ?? t.green;
    if (item.compact) {
      if (active) this.box(r, '#ffffff14', null, 22);
      return this.emblem(item.src, r.x + r.w / 2, r.y + r.h / 2, 17, color);
    }
    this.box(r, active ? '#1d2d35e8' : '#0e171dcc', active ? t.green : '#ffffff22', 22);
    this.emblem(item.src, r.x + 22, r.y + r.h / 2, 16, color);
    this.text('OPERATOR', { x: r.x + 46, y: r.y + 7, w: r.w - 70, h: 12 }, 8, color, 700, 'left', 1, 1.2, 'mono', 1);
    this.text(upper(item.name ?? ''), { x: r.x + 46, y: r.y + 18, w: r.w - 70, h: 20 }, 16, t.paper, 800, 'left', 1, 1.1, undefined, .4);
    this.icon('down', { x: r.x + r.w - 26, y: r.y + 14, w: 16, h: 16 }, active ? t.green : t.muted);
  }
  profileCard(item, r, focused) {
    const c = this.c, t = UI_THEME, color = item.color ?? t.green, on = item.active;
    const fill = c.createLinearGradient(r.x, 0, r.x + r.w, 0);
    fill.addColorStop(0, on ? color + '2e' : '#111b22e8'); fill.addColorStop(.6, '#111b22e8'); fill.addColorStop(1, '#0c151ce8');
    this.box(r, fill, null, 0);
    this.hudPanel(r, { accent: focused ? t.green : on ? color : '#5d707a', top: '#0000', bottom: '#0000' });
    if (focused) { c.strokeStyle = t.green; c.lineWidth = 2; c.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2); }
    if (on) this.box({ x: r.x, y: r.y + 8, w: 4, h: r.h - 16 }, color, null, 0);
    const radius = Math.min(32, r.h / 2 - 10);
    this.emblem(item.src, r.x + 18 + radius, r.y + r.h / 2, radius, on ? color : '#ffffff40');
    const x = r.x + 32 + radius * 2, w = r.x + r.w - 14 - x;
    const badgeW = on ? 64 : 0;
    this.text(upper(item.name ?? item.text ?? ''), { x, y: r.y + 12, w: w - badgeW, h: 26 }, 22, t.paper, 800, 'left', 1, 1.04, undefined, .4);
    if (on) {
      this.box({ x: r.x + r.w - 14 - badgeW + 6, y: r.y + 14, w: badgeW - 6, h: 18 }, color + '26', color + '99', 9);
      this.text('ACTIVE', { x: r.x + r.w - 14 - badgeW + 6, y: r.y + 17, w: badgeW - 6, h: 12 }, 9, color, 700, 'center', 1, 1.2, 'mono', .8);
    }
    const stats = (item.stats ?? []).join('  ·  ');
    this.text(stats, { x, y: r.y + 42, w, h: 16 }, fitLine(stats, w, (text, size, weight) => this.measure(text, size, weight, 'mono'), 12, 600, 8.5), on ? '#d6e2e6' : t.muted, 600, 'left', 1, 1.3, 'mono');
    this.text(item.detail, { x, y: r.y + 62, w, h: 16 }, fitLine(item.detail, w, this.measure, 12, 500, 9), t.faint, 500, 'left', 1, 1.3);
  }
  // A trophy cup in the tier's metal, like the trophy shown beside console achievements.
  trophy(r, tier) {
    const c = this.c, colors = TIERS[tier] ?? TIERS.bronze;
    c.save(); c.translate(r.x, r.y); c.scale(r.w / 24, r.h / 24);
    const g = c.createLinearGradient(4, 2, 20, 22); g.addColorStop(0, colors.light); g.addColorStop(.45, colors.color); g.addColorStop(1, colors.dark);
    c.fillStyle = g; c.strokeStyle = colors.dark; c.lineWidth = 1.2; c.lineJoin = 'round';
    const cup = new Path2D('M6.5 2.5h11v5.5a5.5 5.5 0 0 1-11 0zM10.6 13.2h2.8v3.6h-2.8zM7.5 17h9l1 4.5h-11z');
    c.fill(cup); c.stroke(cup);
    c.strokeStyle = colors.color; c.lineWidth = 1.6; c.lineCap = 'round';
    c.stroke(new Path2D('M6.5 4.5H4v1.6a3.6 3.6 0 0 0 3.4 3.6M17.5 4.5H20v1.6a3.6 3.6 0 0 1-3.4 3.6'));
    c.fillStyle = '#ffffff90'; c.fillRect(8.4, 3.6, 1.4, 4.2);
    c.restore();
  }
  achievementCard(item, r, active) {
    const c = this.c, t = UI_THEME, tier = TIERS[item.tier] ?? TIERS.bronze, earned = item.unlocked;
    const fill = c.createLinearGradient(r.x, 0, r.x + r.w, 0);
    fill.addColorStop(0, earned ? tier.dark + 'cc' : '#101a21e0'); fill.addColorStop(.45, '#121d25e6'); fill.addColorStop(1, '#0c151ce6');
    this.box(r, fill, null, 0);
    this.hudPanel(r, { accent: active ? t.green : earned ? tier.color : '#5d707a', top: '#00000000', bottom: '#00000000' });
    if (active) { c.strokeStyle = t.green; c.lineWidth = 2; c.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2); }
    const side = r.h - 16, art = { x: r.x + 8, y: r.y + 8, w: side, h: side };
    if (earned) { c.save(); c.shadowColor = tier.color; c.shadowBlur = 14; this.box({ x: art.x + 4, y: art.y + 4, w: art.w - 8, h: art.h - 8 }, '#000', null, 4); c.restore(); }
    this.image(item.src, art, false, earned ? 1 : .3);
    if (!earned) {
      this.box({ x: art.x + side / 2 - 17, y: art.y + side / 2 - 17, w: 34, h: 34 }, '#060a0dcc', '#ffffff30', 17);
      this.icon('lock', { x: art.x + side / 2 - 10, y: art.y + side / 2 - 10, w: 20, h: 20 }, '#dfe8ea');
    }
    const x = art.x + side + 14, w = r.x + r.w - 12 - x;
    this.text(item.text, { x, y: r.y + 11, w, h: 22 }, fitLine(item.text, w, this.measure, 16, 700, 12), earned ? t.paper : '#c6d1d5', 700, 'left', 1, 1.25);
    let small = 12;
    while (small > 8.5 && lines(item.detail, w, this.measure, small).length > 2) small -= .5;
    const used = this.text(item.detail, { x, y: r.y + 34, w, h: 36 }, small, earned ? '#b9c7cc' : t.faint, 500, 'left', 2, 1.4);
    if (item.reward) {
      // Under the description, which takes two lines in most languages.
      const ry = r.y + (used > 20 ? 70 : 54), mono = (text, size, weight) => this.measure(text, size, weight, 'mono');
      // The lock or tick beside it says it is a reward where there is no room for the word.
      let reward = upper('REWARD · ' + upper(item.reward));
      if (fitLine(reward, w - 17, mono, 9, 700, 6.5, .4) <= 7) reward = upper(item.reward);
      this.icon(earned ? 'check' : 'lock', { x, y: ry, w: 12, h: 12 }, earned ? t.green : t.muted);
      this.text(reward, { x: x + 17, y: ry, w: w - 17, h: 14 }, fitLine(reward, w - 17, mono, 9, 700, 6.5, .4), earned ? t.green : t.muted, 700, 'left', 1, 1.3, 'mono', .4);
    }
    const by = r.y + r.h - 25;
    this.trophy({ x, y: by - 1, w: 16, h: 16 }, item.tier);
    const tierText = upper(tier.name) + '  ·  ' + item.points + ' G';
    this.text(tierText, { x: x + 21, y: by + 1, w: 130, h: 14 }, 10, earned ? tier.color : t.muted, 700, 'left', 1, 1.3, 'mono');
    const rightX = x + 21 + this.measure(tierText, 10, 700, 'mono') + 14, rightW = r.x + r.w - 12 - rightX;
    if (item.progress && rightW > 60) {
      const p = item.progress, label = p.value.toLocaleString() + ' / ' + p.goal.toLocaleString(), lw = this.measure(label, 10, 600, 'mono') + 8;
      const bw = Math.max(20, rightW - lw);
      this.box({ x: rightX, y: by + 5, w: bw, h: 4 }, '#ffffff18', null, 2);
      this.box({ x: rightX, y: by + 5, w: bw * clamp(p.value / p.goal, 0, 1), h: 4 }, tier.color, null, 2);
      this.text(label, { x: rightX + bw + 6, y: by + 1, w: lw, h: 14 }, 10, t.muted, 600, 'left', 1, 1.3, 'mono');
    } else if (item.date && rightW > 60) {
      this.icon('check', { x: r.x + r.w - 26, y: by - 1, w: 15, h: 15 }, tier.color);
      this.text(item.date, { x: rightX, y: by + 1, w: rightW - 22, h: 14 }, fitLine(item.date, rightW - 22, (text, size, weight) => this.measure(text, size, weight, 'mono'), 10, 600, 6.5), t.muted, 600, 'right', 1, 1.3, 'mono');
    }
  }
  achievementSummary(item, r) {
    const c = this.c, t = UI_THEME, wide = r.w >= 560;
    this.hudPanel(r, { accent: '#a6ecff', top: 'rgba(20,34,44,.9)', bottom: 'rgba(8,13,18,.94)' });
    const ring = Math.min(r.h - 28, 96), cx = r.x + 16 + ring / 2, cy = r.y + r.h / 2, rad = ring / 2 - 5;
    c.save(); c.lineCap = 'round';
    c.strokeStyle = '#ffffff16'; c.lineWidth = 8; c.beginPath(); c.arc(cx, cy, rad, 0, Math.PI * 2); c.stroke();
    const arc = c.createLinearGradient(cx - rad, cy - rad, cx + rad, cy + rad); arc.addColorStop(0, '#f2fdff'); arc.addColorStop(1, '#5fd4f5');
    if (item.earned) { c.strokeStyle = arc; c.shadowColor = '#7fe3ff'; c.shadowBlur = 12; c.beginPath(); c.arc(cx, cy, rad, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * item.earned / item.total); c.stroke(); }
    c.restore();
    this.text(item.percent + '%', { x: cx - rad, y: cy - 17, w: rad * 2, h: 30 }, 26, t.paper, 800, 'center', 1, 1.04);
    this.text('COMPLETE', { x: cx - rad, y: cy + 10, w: rad * 2, h: 12 }, 8, t.muted, 700, 'center', 1, 1.2, 'mono', .8);
    const x = r.x + ring + 34, w = r.x + r.w - 16 - x;
    this.text('ACHIEVEMENTS', { x, y: r.y + 18, w, h: 14 }, 10, '#a6ecff', 700, 'left', 1, 1.2, 'body', 1.6);
    const tally = item.earned + ' / ' + item.total + ' EARNED', tallyW = wide ? w * .55 : w;
    this.text(tally, { x, y: r.y + 36, w: tallyW, h: 34 }, fitLine(tally, tallyW, this.measure, wide ? 32 : 26, 800, 15), t.paper, 800, 'left', 1, 1.04);
    this.text(item.points.toLocaleString() + ' / ' + item.totalPoints.toLocaleString() + ' G', { x, y: r.y + (wide ? 76 : 68), w, h: 20 }, 15, '#f4c94e', 700, 'left', 1, 1.25, 'mono');
    const tiers = Object.entries(item.tiers);
    if (wide) {
      const tw = Math.min(92, (w * .45) / tiers.length), tx = r.x + r.w - 16 - tw * tiers.length;
      tiers.forEach(([tier, count], i) => {
        const bx = tx + i * tw;
        this.trophy({ x: bx + tw / 2 - 15, y: r.y + 24, w: 30, h: 30 }, tier);
        this.text(count.earned + '/' + count.total, { x: bx, y: r.y + 62, w: tw, h: 20 }, 16, t.paper, 800, 'center', 1, 1.1);
        this.text(upper(TIERS[tier].name), { x: bx, y: r.y + 86, w: tw, h: 12 }, 8, TIERS[tier].color, 700, 'center', 1, 1.2, 'mono', .6);
      });
    } else {
      let bx = x;
      for (const [tier, count] of tiers) {
        this.trophy({ x: bx, y: r.y + r.h - 32, w: 16, h: 16 }, tier);
        const label = count.earned + '/' + count.total;
        this.text(label, { x: bx + 19, y: r.y + r.h - 30, w: 50, h: 14 }, 11, t.paper, 700, 'left', 1, 1.2, 'mono');
        bx += 26 + this.measure(label, 11, 700, 'mono');
      }
    }
  }
  // The "achievement unlocked" pop-up. `state` comes from achievement-ui.mjs toastState; the art
  // pops in at the centre, then the banner unrolls to its full width with the name and score.
  achievementToast(state, place) {
    if (!state) return;
    const c = this.c, t = UI_THEME, item = state.item, tier = TIERS[item.tier] ?? TIERS.bronze;
    const compact = place.compact, H = compact ? 64 : 78, W = Math.min(compact ? 380 : 452, place.w - 24), art = H + 10;
    const width = art + (W - art) * state.open, x0 = place.cx - width / 2, y = place.y - state.lift, artY = y + (H - art) / 2;
    c.save(); c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0); c.globalAlpha = state.alpha;
    if (state.open > .02) {
      const panel = { x: x0 + art / 2, y, w: Math.max(0, width - art / 2), h: H };
      c.save(); c.shadowColor = tier.color + '88'; c.shadowBlur = 26; this.box(panel, '#0b141bf2', null, 0); c.restore();
      this.hudPanel(panel, { accent: tier.color, top: 'rgba(24,38,48,.97)', bottom: 'rgba(8,13,18,.98)' });
      const band = c.createLinearGradient(panel.x, 0, panel.x + panel.w, 0); band.addColorStop(0, tier.color + '40'); band.addColorStop(.6, tier.color + '00');
      c.fillStyle = band; c.fillRect(panel.x, panel.y, panel.w, panel.h);
      c.save(); c.beginPath(); c.rect(panel.x, panel.y, panel.w, panel.h); c.clip();
      if (state.shine != null) {
        const sx = panel.x - 80 + (panel.w + 160) * state.shine, g = c.createLinearGradient(sx - 50, 0, sx + 50, 0);
        g.addColorStop(0, '#ffffff00'); g.addColorStop(.5, '#ffffff38'); g.addColorStop(1, '#ffffff00');
        c.fillStyle = g; c.beginPath(); c.moveTo(sx - 30, panel.y); c.lineTo(sx + 60, panel.y); c.lineTo(sx + 30, panel.y + panel.h); c.lineTo(sx - 60, panel.y + panel.h); c.fill();
      }
      c.globalAlpha *= state.text;
      const tx = x0 + art + 14, scoreW = compact ? 58 : 70, tw = x0 + width - tx - scoreW - 8;
      this.trophy({ x: tx, y: y + (compact ? 9 : 12), w: 13, h: 13 }, item.tier);
      this.text(item.tier === 'platinum' ? 'PLATINUM ACHIEVEMENT' : 'ACHIEVEMENT UNLOCKED', { x: tx + 18, y: y + (compact ? 10 : 13), w: tw - 18, h: 13 }, compact ? 9 : 10, tier.color, 700, 'left', 1, 1.2, 'body', 1.4);
      this.text(item.name, { x: tx, y: y + (compact ? 26 : 31), w: tw, h: 28 }, compact ? 21 : 25, t.paper, 800, 'left', 1, 1.04);
      const footer = state.reward ? 'UNLOCKED: ' + upper(state.reward) : upper(tier.name);
      if (!compact) this.text(footer + (state.waiting ? '  ·  +' + state.waiting + ' MORE' : ''), { x: tx, y: y + 58, w: tw, h: 12 }, 9, state.reward ? t.green : t.muted, 600, 'left', 1, 1.2, 'mono', .8);
      const sx = x0 + width - scoreW - 10;
      c.save(); c.shadowColor = tier.color; c.shadowBlur = 10;
      this.text(item.points + 'G', { x: sx, y: y + H / 2 - (compact ? 13 : 16), w: scoreW, h: 34 }, compact ? 24 : 30, tier.light, 800, 'right', 1, 1.04);
      c.restore(); c.restore();
    }
    // The art, popped slightly larger than the banner, with a glow in the tier colour.
    const s = art * state.art, ax = x0 + (art - s) / 2, ay = artY + (art - s) / 2;
    c.save(); c.shadowColor = tier.color; c.shadowBlur = 22; this.box({ x: ax + 4, y: ay + 4, w: s - 8, h: s - 8 }, '#000', null, 4); c.restore();
    this.image(item.art, { x: ax, y: ay, w: s, h: s });
    c.restore();
  }
  // One squad seat in the lobby: who stands there, in which suit, and whether they are ready.
  nameplate(r, item) {
    const c = this.c, t = UI_THEME, accent = item.accent || t.green;
    c.save();
    const g = c.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
    g.addColorStop(0, item.empty ? '#0a121866' : '#0d1820e6'); g.addColorStop(1, item.empty ? '#0a121833' : '#070d12f2');
    c.fillStyle = g;
    c.beginPath(); c.moveTo(r.x, r.y); c.lineTo(r.x + r.w - 14, r.y); c.lineTo(r.x + r.w, r.y + 14); c.lineTo(r.x + r.w, r.y + r.h); c.lineTo(r.x, r.y + r.h); c.closePath(); c.fill();
    c.strokeStyle = item.empty ? '#a4c1cc30' : item.you ? accent : '#a4c1cc40'; c.lineWidth = item.you ? 1.5 : 1;
    if (item.empty) c.setLineDash([5, 5]);
    c.stroke();
    c.restore();
    if (item.empty) {
      this.text('+', { x: r.x, y: r.y + r.h / 2 - 22, w: r.w, h: 26 }, 24, t.faint, 300, 'center', 1, 1);
      this.text(upper(item.name), { x: r.x + 10, y: r.y + r.h / 2 + 6, w: r.w - 20, h: 16 }, 11, t.faint, 600, 'center', 1, 1.2, 'body', 1.2);
      return;
    }
    this.box({ x: r.x, y: r.y, w: 4, h: r.h }, accent, null, 0);
    const tags = [item.you ? translate('YOU') : null, item.host ? translate('HOST') : null].filter(Boolean).join(' · ');
    if (tags) this.text(tags, { x: r.x + 16, y: r.y + 11, w: r.w - 32, h: 14 }, 10, accent, 700, 'left', 1, 1.2, 'mono', 1.2);
    // A callsign is shown as typed, never translated.
    this.text(upper(verbatim(item.name)), { x: r.x + 16, y: r.y + (tags ? 27 : 16), w: r.w - 32, h: 28 }, 26, t.paper, 800, 'left', 1, 1.04);
    this.text(upper(item.suit), { x: r.x + 16, y: r.y + (tags ? 56 : 46), w: r.w - 32, h: 16 }, 11, t.muted, 600, 'left', 1, 1.2, 'body', 1.2);
    const state = { ready: ['READY', t.green, '#c8f79426'], preparing: ['NOT READY', '#ffc46b', '#ffc46b1a'], reconnecting: ['RECONNECTING', t.hot, '#ff957e1f'] }[item.state] ?? ['', t.muted, '#0000'];
    const chip = { x: r.x + 16, y: r.y + r.h - 30, w: r.w - 32, h: 20 };
    this.box(chip, state[2], state[1] + '66', 2);
    this.text(state[0], { ...chip, y: chip.y + 4 }, 10, state[1], 700, 'center', 1, 1.2, 'mono', 1.4);
  }
  // Smoked glass behind a combat readout: darkest at the screen edge it hangs from, clearing toward
  // the view, with one accent rule. `alert` washes it red while the suit is failing.
  fadePanel(r, item) {
    const c = this.c, accent = item.accent ?? '#c8f794', centre = item.fade === 'centre';
    const from = item.fade === 'right' ? r.x + r.w : r.x, to = item.fade === 'right' ? r.x : r.x + r.w;
    const g = c.createLinearGradient(from, 0, to, 0), ink = item.alert ? '26,5,6' : '7,12,14';
    if (centre) { g.addColorStop(0, `rgba(${ink},.44)`); g.addColorStop(.2, `rgba(${ink},.82)`); g.addColorStop(.8, `rgba(${ink},.82)`); g.addColorStop(1, `rgba(${ink},.44)`); }
    else { g.addColorStop(0, `rgba(${ink},.88)`); g.addColorStop(.6, `rgba(${ink},.78)`); g.addColorStop(1, `rgba(${ink},.54)`); }
    this.box(r, g, null, 3);
    if (item.alert) this.box(r, `rgba(255,70,50,${(.06 + .14 * this.beat(1.4)).toFixed(3)})`, null, 3);
    if (centre) this.box({ x: r.x + r.w * .3, y: r.y, w: r.w * .4, h: 2 }, accent, null, 1);
    else this.box({ x: item.fade === 'right' ? r.x + r.w - 3 : r.x, y: r.y, w: 3, h: r.h }, accent, null, 1.5);
  }
  hudPanel(r, item) {
    if (item.fade) return this.fadePanel(r, item);
    const c = this.c, cut = Math.min(10, r.h / 4), accent = item.accent ?? '#c8f794';
    const shape = () => { c.beginPath(); c.moveTo(r.x + cut, r.y); c.lineTo(r.x + r.w, r.y); c.lineTo(r.x + r.w, r.y + r.h); c.lineTo(r.x, r.y + r.h); c.lineTo(r.x, r.y + cut); c.closePath(); };
    const g = c.createLinearGradient(0, r.y, 0, r.y + r.h);
    g.addColorStop(0, item.top ?? 'rgba(22,32,36,.72)'); g.addColorStop(1, item.bottom ?? 'rgba(6,10,12,.82)');
    shape(); c.fillStyle = g; c.fill();
    c.strokeStyle = 'rgba(200,230,220,.14)'; c.lineWidth = 1; c.stroke();
    c.strokeStyle = accent; c.globalAlpha *= .85; c.lineWidth = 1.5; c.beginPath();
    const k = 9;
    c.moveTo(r.x, r.y + cut + k); c.lineTo(r.x, r.y + cut); c.lineTo(r.x + cut, r.y); c.lineTo(r.x + cut + k, r.y);
    c.moveTo(r.x + r.w - k, r.y + r.h); c.lineTo(r.x + r.w, r.y + r.h); c.lineTo(r.x + r.w, r.y + r.h - k);
    c.stroke();
  }

  // A segmented bar in two or three fills, whatever its length: what is left, what was just lost,
  // and the empty track.
  gauge(r, fraction, trail, segments, color) {
    const c = this.c, gap = segments > 1 ? 2 : 0, cell = (r.w - gap * (segments - 1)) / segments;
    const fill = (from, to, style) => {
      if (to <= from) return;
      c.fillStyle = style; c.beginPath();
      for (let i = Math.max(0, Math.floor(from * segments)); i < segments && i < to * segments; i++) {
        const a = clamp(from * segments - i, 0, 1), b = clamp(to * segments - i, 0, 1);
        c.rect(r.x + i * (cell + gap) + cell * a, r.y, cell * (b - a), r.h);
      }
      c.fill();
    };
    fill(Math.max(fraction, trail), 1, '#ffffff26'); fill(fraction, trail, '#fff1d8'); fill(0, fraction, color);
  }
  // One tissue node, or one part of an objective: its name, what is happening to it, its health and
  // a bar that shows what it just lost. A node in danger gets a red backing that beats.
  nodeRow(item, r) {
    const { size, color, compact } = item, danger = item.tone === 'danger', beat = item.pulse ? this.beat(1.4) : 0;
    const value = item.detail, valueSize = size + (compact ? 0 : 2), valueW = value ? this.measure(value, valueSize, 700) + 6 : 0;
    if (danger) this.box(grown(r, compact ? 3 : 5, 2), `rgba(255,72,48,${(.13 + .15 * beat).toFixed(3)})`, null, 2);
    const ink = danger ? '#ffe3dc' : UI_THEME.paper, line = { x: r.x, y: r.y, w: r.w, h: size * 1.3 };
    const bar = { x: r.x, y: r.y + (compact ? size * 1.3 + 3 : r.h - 8), w: r.w, h: compact ? 4 : 5 };
    if (item.stacked) {
      // Narrow cells: the name has the first line to itself and the health sits beside the bar.
      this.label(item.text, line, fitLine(item.text, line.w, this.measure, size, 600, 8), ink, 600);
      this.label(value, { x: r.x, y: bar.y - 4, w: r.w, h: bar.h + 8 }, size, color, 700, 'right');
      bar.w -= valueW;
    } else {
      this.label(value, line, valueSize, color, 700, 'right');
      const used = this.label(item.text, { ...line, w: r.w - valueW }, fitLine(item.text, r.w - valueW, this.measure, size, 600, size - 2), ink, 600) ?? 0;
      const note = upper(item.note ?? ''), room = r.w - valueW - used - 14;
      if (note && room > 30) this.label(note, { ...line, x: r.x + used + 8, w: room }, fitLine(note, room, this.measure, 10, 700, 8, .4), danger ? '#ffb7a8' : color, 700, 'right', { tracking: .4 });
    }
    this.gauge(bar, clamp(item.value / 100, 0, 1), clamp((item.trail ?? 0) / 100, 0, 1), compact ? 10 : 20, color);
    if (item.second) this.label(item.second, { x: r.x, y: bar.y + 7, w: r.w, h: 14 }, 11, color, 600);
  }
  // A timed danger: what is coming, what to do, and the seconds left over a draining bar.
  threat(item, r) {
    const c = this.c, { color, compact } = item, beat = item.urgent ? this.beat(2) : 0;
    const g = c.createLinearGradient(r.x, 0, r.x + r.w, 0); g.addColorStop(0, item.urgent ? `rgba(94,30,12,${(.72 + .2 * beat).toFixed(3)})` : 'rgba(24,17,12,.8)'); g.addColorStop(1, 'rgba(12,10,10,.6)');
    this.box(r, g, null, 3);
    this.box({ x: r.x, y: r.y, w: 3, h: r.h }, color, null, 1.5);
    const cx = r.x + 17, cy = r.y + (r.h - 3) / 2, k = compact ? .8 : 1;
    c.strokeStyle = color; c.fillStyle = color; c.lineWidth = 1.7; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(cx, cy - 8 * k); c.lineTo(cx + 9 * k, cy + 7 * k); c.lineTo(cx - 9 * k, cy + 7 * k); c.closePath(); c.stroke();
    c.fillRect(cx - .9, cy - 3 * k, 1.8, 5.4 * k); c.fillRect(cx - .9, cy + 3.7 * k, 1.8, 1.8);
    const time = item.seconds != null ? item.seconds + 's' : '', timeSize = compact ? 17 : 25, timeW = time ? this.measure(time, timeSize, 800) + 10 : 0;
    const x = r.x + 34, w = r.w - 44 - timeW, both = item.detail && !compact;
    if (time) this.label(time, { x: r.x + r.w - 10 - timeW, y: r.y, w: timeW, h: r.h - 3 }, timeSize, item.urgent ? '#ffd9c4' : color, 800, 'right');
    const title = upper(item.text), size = fitLine(title, w, this.measure, compact ? 11 : 12.5, 700, 8.5, .5);
    // A quiet strip on an upright phone is narrow: a warning too long for its one row takes two.
    const wraps = !both && this.measure(title, size, 700) + spacing(title, .5) > w;
    if (wraps) this.centred(title, { x, y: r.y, w, h: r.h - 3 }, 9, '#fff3e2', 700, 'left', { leading: 1.2 });
    const used = wraps ? w : this.label(title, { x, y: r.y + (both ? r.h < 40 ? 2 : 5 : 0), w, h: both ? 17 : r.h - 3 }, size, '#fff3e2', 700, 'left', { tracking: .5 }) ?? 0;
    if (both) this.label(item.detail, { x, y: r.y + r.h - (r.h < 40 ? 19 : 21), w, h: 15 }, fitLine(item.detail, w, this.measure, 11.5, 600, 9), color, 600);
    // On one line the detail shows only whole.
    else if (item.detail && this.measure(item.detail, 11, 600) <= w - used - 8) this.label(item.detail, { x: x + used + 8, y: r.y, w: w - used - 8, h: r.h - 3 }, 11, color, 600);
    if (item.fraction != null) { this.box({ x: r.x + 3, y: r.y + r.h - 2, w: r.w - 3, h: 2 }, '#ffffff1f', null, 0); this.box({ x: r.x + 3, y: r.y + r.h - 2, w: (r.w - 3) * item.fraction, h: 2 }, color, null, 0); }
  }
  // The centre announcement: display type over a dark band that fades out at both ends, and a rule
  // that drains with the time it has left.
  banner(item, r) {
    const c = this.c, cx = r.x + r.w / 2, y = r.y - (item.lift || 0), title = upper(item.text);
    const g = c.createLinearGradient(r.x, 0, r.x + r.w, 0), ink = item.danger ? '34,6,5' : '6,11,13';
    g.addColorStop(0, `rgba(${ink},0)`); g.addColorStop(.22, `rgba(${ink},.72)`); g.addColorStop(.78, `rgba(${ink},.72)`); g.addColorStop(1, `rgba(${ink},0)`);
    c.fillStyle = g; c.fillRect(r.x, y, r.w, r.h);
    this.label(title, { x: r.x + 10, y: y + 6, w: r.w - 20, h: item.size * 1.12 }, item.size, item.color, 800, 'center', { tracking: 1, outline: true });
    let line = y + 8 + item.size * 1.12;
    if (item.detail) {
      const words = upper(item.detail) + (item.seconds != null ? '  ' + item.seconds : '');
      this.text(words, { x: r.x + 10, y: line, w: r.w - 20, h: item.rows * item.detailSize * 1.4 + 2 }, item.detailSize, '#e8efe9', 600, 'center', item.rows, 1.4, undefined, .5, true);
      line += item.rows * item.detailSize * 1.4;
    }
    const half = Math.min(70, r.w * .22) * item.fraction;
    this.box({ x: cx - half, y: y + r.h - 5, w: half * 2, h: 2 }, item.color, null, 1);
  }
  // A step of the training or a first-time tip: a title and one line on what to do.
  hint(item, r) {
    this.fadePanel(r, { fade: 'left', accent: item.color });
    const inner = { x: r.x + 14, w: r.w - 24 };
    const used = this.text(item.text, { ...inner, y: r.y + 7, h: 0 }, item.size, item.color, 700, 'left', Infinity, 1.3);
    this.text(item.detail, { ...inner, y: r.y + 7 + used, h: 0 }, item.detailSize, UI_THEME.paper, 500, 'left', Infinity, 1.4);
  }
  // What to do right now, with its key as a keycap, and how far along it is.
  prompt(item, r) {
    this.box(r, 'rgba(6,11,13,.78)', null, 4);
    this.box({ x: r.x, y: r.y, w: 3, h: r.h }, item.color, null, 1.5);
    const busy = item.value != null;
    if (item.wraps) this.centred(item.text, { x: r.x + 14, y: r.y, w: r.w - 28, h: r.h - (busy ? 5 : 0) }, item.size, item.color, 700, 'center', { leading: 1.3 });
    else this.label(item.text, { x: r.x + 8, y: r.y, w: r.w - 12, h: r.h - (busy ? 5 : 0) }, item.size, item.color, 700, 'center');
    if (busy) this.gauge({ x: r.x + 12, y: r.y + r.h - 8, w: r.w - 22, h: 4 }, clamp(item.value / 100, 0, 1), 0, 1, UI_THEME.green);
  }
  // The junction's two inlets: how many pathogens came through each. One already at the tissue
  // lights up; one with a held reinforcement is underlined.
  lanes(item, r) {
    const size = item.compact ? 10 : 12, sizes = item.lanes.map(lane => this.measure(lane.text, size, 700) + String(lane.text).length * .5);
    const spare = (r.w - sizes.reduce((sum, w) => sum + w, 0)) / sizes.length;
    let x = r.x;
    item.lanes.forEach((lane, i) => {
      const w = sizes[i] + spare, chip = { x: x + 2, y: r.y, w: w - 4, h: r.h };
      if (lane.hot) this.box(chip, lane.color, null, 3);
      this.label(lane.text, chip, size, lane.hot ? '#160f08' : lane.count ? lane.color : '#a5b0ab', 700, 'center', { tracking: .5 });
      if (lane.held) this.box({ x: x + w / 2 - 14, y: r.y + r.h, w: 28, h: 2 }, UI_THEME.green, null, 1);
      x += w;
    });
  }

  // A world marker. In view: a pin on the target, with its name and range beside it and a leader
  // line when the label had to step away. At the screen edge: a tag with an arrow on the side facing
  // the target. Something in danger is a dark plate with a filled pin, never red text on red tissue.
  marker(item, r) {
    const c = this.c, color = item.color || UI_THEME.green, { size, lineSize, danger, pin } = item;
    const beat = item.pulse ? this.beat(2) : 1, text = !!item.name && !item.quiet && r.w > 13;
    if (pin) {
      c.save(); c.globalAlpha *= pin.ink;
      const s = danger ? 6.5 : item.quiet ? 3.2 : 5;
      if (text) {
        // The leader runs from the pin to the nearest side of the label.
        const below = r.y > pin.y, y = below ? r.y : r.y + r.h, gap = Math.abs(y - pin.y) - s;
        if (gap > 7) { c.globalAlpha *= item.ink; this.outlined(() => { c.moveTo(pin.x, pin.y + (below ? s : -s)); c.lineTo(clamp(pin.x, r.x + 4, r.x + r.w - 4), y); }, color, 1.1, .4); c.globalAlpha = pin.ink; }
      }
      const diamond = size => { c.beginPath(); c.moveTo(pin.x, pin.y - size); c.lineTo(pin.x + size, pin.y); c.lineTo(pin.x, pin.y + size); c.lineTo(pin.x - size, pin.y); c.closePath(); };
      diamond(s); c.lineJoin = 'round';
      c.strokeStyle = 'rgba(4,8,10,.65)'; c.lineWidth = 4; c.stroke();
      c.fillStyle = danger ? color : 'rgba(6,10,12,.55)'; c.fill();
      c.strokeStyle = danger ? '#ffe9e2' : color; c.lineWidth = 1.5; c.stroke();
      if (!danger) { c.fillStyle = color; c.beginPath(); c.arc(pin.x, pin.y, 1.4, 0, Math.PI * 2); c.fill(); }
      if (item.pulse && !this.still) { c.globalAlpha *= 1 - beat; diamond(s + 3 + 6 * beat); c.strokeStyle = color; c.lineWidth = 1.6; c.stroke(); }
      c.restore();
    }
    if (!text) return;
    c.save(); c.globalAlpha *= item.ink;
    const name = upper(item.name), plate = item.edge || danger, rows = item.note ? 2 : 1, x = plate ? r.x + 10 : r.x, w = plate ? r.w - 14 : r.w;
    if (plate) {
      this.box(r, danger ? 'rgba(20,6,6,.8)' : 'rgba(6,10,12,.76)', null, 2);
      if (danger && item.pulse) this.box(r, `rgba(255,72,48,${(.2 * beat).toFixed(3)})`, null, 2);
      this.box({ x: r.x, y: r.y, w: 3, h: r.h }, color, null, 1);
    }
    const align = plate ? 'left' : 'center', lead = rows === 2 ? 4 : 0;
    this.label(name, { x, y: r.y + lead, w, h: rows === 2 ? size * 1.25 : r.h }, size, danger ? '#fff1ec' : color, 700, align, { tracking: .3, outline: !plate });
    if (rows === 2) this.label(item.note, { x, y: r.y + lead + size * 1.25, w, h: lineSize * 1.3 }, lineSize, danger ? '#ffc3b5' : '#e3ece6', 600, align, { outline: !plate });
    if (item.edge && Number.isFinite(item.angle)) {
      // The arrow sits outside the tag on the side the target lies.
      c.translate(r.x + r.w / 2 + Math.sin(item.angle) * (r.w / 2 + 10), r.y + r.h / 2 - Math.cos(item.angle) * (r.h / 2 + 10)); c.rotate(item.angle);
      c.beginPath(); c.moveTo(0, -8); c.lineTo(7, 4); c.lineTo(0, .5); c.lineTo(-7, 4); c.closePath();
      c.strokeStyle = 'rgba(4,8,10,.7)'; c.lineWidth = 3.5; c.lineJoin = 'round'; c.stroke(); c.fillStyle = color; c.fill();
    }
    c.restore();
  }

  // The motion tracker (radar.mjs): a glass disc with range rings and the view cone, a ping that
  // sweeps out from the suit, and a mark for everything around it. Forward is up.
  radar(item, r) {
    const c = this.c, cx = r.x + r.w / 2, cy = r.y + r.h / 2, R = Math.min(r.w, r.h) / 2 - 1;
    c.save();
    const disc = new Path2D(); disc.arc(cx, cy, R, 0, Math.PI * 2);
    const glass = c.createRadialGradient(cx, cy, 0, cx, cy, R);
    glass.addColorStop(0, 'rgba(20,38,40,.62)'); glass.addColorStop(1, 'rgba(6,12,14,.8)');
    c.fillStyle = glass; c.fill(disc);
    c.save(); c.clip(disc);
    // The view cone, so a contact on screen and its mark line up.
    if (item.fov) {
      const half = Math.min(Math.PI * .45, item.fov / 2);
      const cone = c.createRadialGradient(cx, cy, 0, cx, cy, R);
      cone.addColorStop(0, 'rgba(200,247,148,.16)'); cone.addColorStop(1, 'rgba(200,247,148,.03)');
      c.fillStyle = cone; c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, R, -Math.PI / 2 - half, -Math.PI / 2 + half); c.closePath(); c.fill();
    }
    c.strokeStyle = 'rgba(143,228,221,.16)'; c.lineWidth = 1;
    c.beginPath(); c.arc(cx, cy, R * .5, 0, Math.PI * 2); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy + R); c.stroke();
    // The ping: a ring sweeping out from the suit every 1.6 seconds.
    if (item.time != null) {
      const t = (item.time % 1.6) / 1.6;
      c.strokeStyle = `rgba(143,228,221,${(.5 * (1 - t)).toFixed(3)})`; c.lineWidth = 2;
      c.beginPath(); c.arc(cx, cy, Math.max(1, R * t), 0, Math.PI * 2); c.stroke();
    }
    c.restore();
    c.strokeStyle = 'rgba(143,228,221,.55)'; c.lineWidth = 1.2; c.stroke(disc);
    // Ticks at the four quarters of the rim.
    c.strokeStyle = 'rgba(143,228,221,.7)'; c.beginPath();
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; c.moveTo(cx + Math.cos(a) * (R - 4), cy + Math.sin(a) * (R - 4)); c.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); }
    c.stroke();

    const scale = R - 3, dot = item.compact ? 2.4 : 3;
    // Background marks first (objectives and friends), then threats on top.
    const order = { node: 0, cache: 1, turret: 1, drone: 1, ally: 2, nest: 3, enemy: 4, boss: 5 };
    // Within a kind the nearest is drawn last, so it is never under the others.
    const contacts = [...(item.contacts ?? [])].sort((a, b) => (order[a.kind] ?? 0) - (order[b.kind] ?? 0) || Math.hypot(b.x, b.y) - Math.hypot(a.x, a.y));
    // A contact brightens as the ping passes over it, as on a motion tracker.
    const pinged = p => item.time == null ? 1 : .72 + .28 * Math.max(0, 1 - Math.abs(Math.hypot(p.x, p.y) - (item.time % 1.6) / 1.6) * 6);
    for (const p of contacts) {
      const x = cx + p.x * scale, y = cy - p.y * scale;
      c.globalAlpha = pinged(p);
      if (p.kind === 'node') {
        const color = p.attacked || p.health <= 32 ? DANGER : nodeColor(item.area, p.index), s = p.rim ? 3.2 : 4.2;
        c.fillStyle = color; c.strokeStyle = '#061014'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(x, y - s); c.lineTo(x + s, y); c.lineTo(x, y + s); c.lineTo(x - s, y); c.closePath(); c.fill(); c.stroke();
        if (p.attacked) { c.strokeStyle = color; c.globalAlpha *= .7; c.beginPath(); c.arc(x, y, s + 3, 0, Math.PI * 2); c.stroke(); }
      } else if (p.kind === 'ally' && p.downed) {
        // A downed teammate: a red cross, ringed while they are calling for help.
        const arm = dot + 1.6;
        c.strokeStyle = '#ff6a5a'; c.lineWidth = 2.2;
        c.beginPath(); c.moveTo(x - arm, y); c.lineTo(x + arm, y); c.moveTo(x, y - arm); c.lineTo(x, y + arm); c.stroke();
        if (p.help) {
          const pulse = .5 + .5 * Math.sin((item.time ?? 0) * 8);
          c.strokeStyle = 'rgba(255,106,90,' + (.35 + .5 * pulse) + ')'; c.lineWidth = 1.4;
          c.beginPath(); c.arc(x, y, arm + 3 + pulse * 2, 0, Math.PI * 2); c.stroke();
        }
      } else if (p.kind === 'ally') {
        c.fillStyle = '#ffd86a'; c.strokeStyle = '#061014'; c.lineWidth = 1;
        c.beginPath(); c.arc(x, y, dot + .4, 0, Math.PI * 2); c.fill(); c.stroke();
      } else if (p.kind === 'cache') {
        c.strokeStyle = '#9dffb8'; c.lineWidth = 1.8; c.beginPath(); c.moveTo(x - 3.2, y); c.lineTo(x + 3.2, y); c.moveTo(x, y - 3.2); c.lineTo(x, y + 3.2); c.stroke();
      } else if (p.kind === 'turret' || p.kind === 'drone') {
        c.fillStyle = '#8fe4dd'; c.fillRect(x - 2.2, y - 2.2, 4.4, 4.4);
      } else if (p.kind === 'nest') {
        c.strokeStyle = '#ffa25a'; c.lineWidth = 1.6; c.beginPath(); c.arc(x, y, 3.6, 0, Math.PI * 2); c.stroke();
      } else {
        // Pathogens: red, sized by body, with a chevron when well above or below the suit.
        const size = p.kind === 'boss' ? 6 : dot * (p.size ?? 1);
        if (p.kind === 'boss') {
          // A ringed diamond of one size whatever the body, held inside the rim.
          const reach = Math.hypot(x - cx, y - cy), k = Math.min(1, (R - size - 4) / Math.max(1, reach)), bx = cx + (x - cx) * k, by = cy + (y - cy) * k;
          c.fillStyle = '#ff5f7e'; c.strokeStyle = '#061014'; c.lineWidth = 1.4;
          c.beginPath(); c.moveTo(bx, by - size); c.lineTo(bx + size, by); c.lineTo(bx, by + size); c.lineTo(bx - size, by); c.closePath(); c.fill(); c.stroke();
          c.strokeStyle = '#ff9db2'; c.lineWidth = 1.2; c.beginPath(); c.arc(bx, by, size + 2.6, 0, Math.PI * 2); c.stroke();
          c.globalAlpha = 1;
          continue;
        }
        c.fillStyle = '#ff4a3a'; c.strokeStyle = '#1c0503'; c.lineWidth = 1.2;
        c.beginPath(); c.arc(x, y, size, 0, Math.PI * 2); c.fill(); c.stroke();
        // An elite wears a ring in its mutation's colour (elites.mjs).
        if (p.elite) { c.strokeStyle = { armoured: '#ffc24a', swift: '#5ff2ff', splitting: '#ff5ce1' }[p.elite] ?? '#fff'; c.lineWidth = 1.4; c.beginPath(); c.arc(x, y, size + 2.4, 0, Math.PI * 2); c.stroke(); }
        if (p.level) {
          const up = p.level === 'above', o = size + 3.2;
          c.fillStyle = '#ffb3aa'; c.beginPath();
          c.moveTo(x, y + (up ? -o - 2.6 : o + 2.6)); c.lineTo(x - 2.4, y + (up ? -o : o)); c.lineTo(x + 2.4, y + (up ? -o : o)); c.closePath(); c.fill();
        }
      }
      c.globalAlpha = 1;
    }
    // The suit: a chevron at the centre pointing the way it faces.
    c.fillStyle = '#eaf8d4'; c.strokeStyle = '#061014'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(cx, cy - 5.5); c.lineTo(cx + 4, cy + 4); c.lineTo(cx, cy + 2); c.lineTo(cx - 4, cy + 4); c.closePath(); c.fill(); c.stroke();
    if (!item.compact) this.text(item.range + ' M', { x: r.x, y: r.y + r.h - 15, w: r.w, h: 11 }, 8, 'rgba(143,228,221,.75)', 700, 'center', 1, 1.2, 'mono');
    c.restore();
  }

  // An ability tile: key cap, a small drawn icon, and either charge pips or a recharge sweep.
  ability(item, r) {
    const c = this.c, ready = item.charge != null ? item.charge >= 1 : item.count > 0;
    const color = ready ? item.color : '#6f7d76';
    this.box(r, 'rgba(7,12,14,.7)', null, 3);
    this.box({ x: r.x, y: r.y + r.h - 2, w: r.w, h: 2 }, ready ? item.color : '#ffffff30', null, 1);
    const cx = r.x + r.w / 2, cy = r.y + 22, s = 9;
    if (item.charge != null && item.charge < 1) {
      // The unfilled part of the recharge darkens clockwise from the top.
      c.strokeStyle = '#ffffff1f'; c.lineWidth = 3; c.beginPath(); c.arc(cx, cy, 13, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = item.color; c.beginPath(); c.arc(cx, cy, 13, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, item.charge)); c.stroke();
    }
    c.strokeStyle = color; c.fillStyle = color; c.lineWidth = 1.7; c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath();
    if (item.icon === 'grenade') { c.arc(cx, cy + 2, s * .72, 0, Math.PI * 2); c.moveTo(cx - 3, cy - 6); c.lineTo(cx + 3, cy - 6); c.moveTo(cx + 3, cy - 6); c.lineTo(cx + 7, cy - 9); }
    else if (item.icon === 'stun') { c.moveTo(cx + 2, cy - s); c.lineTo(cx - 4, cy + 1); c.lineTo(cx + 1, cy + 1); c.lineTo(cx - 2, cy + s); c.lineTo(cx + 5, cy - 2); c.lineTo(cx, cy - 2); c.closePath(); }
    else if (item.icon === 'dash') { for (const dx of [-6, 0, 6]) { c.moveTo(cx + dx - 3, cy - 6); c.lineTo(cx + dx + 3, cy); c.lineTo(cx + dx - 3, cy + 6); } }
    else { c.moveTo(cx - 7, cy + 5); c.lineTo(cx - 7, cy - 2); c.lineTo(cx - 3, cy - 6); c.lineTo(cx + 6, cy - 6); c.lineTo(cx + 7, cy + 5); c.closePath(); c.moveTo(cx - 3, cy - 1); c.lineTo(cx + 4, cy - 1); }
    c.stroke();
    // Of a D-pad's direction the tile has room for the arrow alone.
    if (item.key) this.label(item.key.replace(/^D-pad /, ''), { x: r.x + 4, y: r.y + 3, w: r.w - 8, h: 11 }, 9, ready ? '#e4efe9' : '#93a19b', 700);
    if (item.max) {
      const n = item.max, pip = 6, total = n * pip + (n - 1) * 3;
      for (let i = 0; i < n; i++) {
        const px = cx - total / 2 + i * (pip + 3);
        this.box({ x: px, y: r.y + r.h - 10, w: pip, h: 4 }, i < item.count ? item.color : '#ffffff22', null, 1);
      }
    }
  }
}
