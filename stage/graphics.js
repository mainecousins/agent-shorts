// Titles, cards, captions and result stamps: plain shapes with keyframes, listed by src/edit.mjs and drawn over the finished picture.
import { clamp, lerp, rng } from './util.js';

const EASE = {
  linear: (x) => x,
  out: (x) => 1 - (1 - x) ** 2,
  expo: (x) => (x >= 1 ? 1 : 1 - 2 ** (-10 * x)),
  outback: (x) => 1 + 2.70158 * (x - 1) ** 3 + 1.70158 * (x - 1) ** 2,
};
const WEIGHT = { bold: 700, med: 500 };
/** Cap height of Bricolage, as a part of the text size: text is centred on it. */
const CAP = 0.66;

/** A number, or keyframes: { ease, keys: [[time, value], ...] }. */
function at(value, t, otherwise) {
  if (value == null) return otherwise;
  if (typeof value === 'number') return value;
  const { keys, ease } = value,
    next = keys.findIndex(([time]) => t <= time);
  if (next < 0) return keys.at(-1)[1];
  if (next === 0) return keys[0][1];
  const [t0, v0] = keys[next - 1],
    [t1, v1] = keys[next];
  return lerp(v0, v1, EASE[ease]((t - t0) / (t1 - t0)));
}

const SHAPE = {
  text(g, item) {
    g.font = `${WEIGHT[item.font]} ${item.size}px Bric`;
    g.textAlign = item.align;
    g.fillText(item.text, 0, (CAP * item.size) / 2);
  },
  rect(g, { w, h, radius }) {
    g.beginPath();
    g.roundRect(-w / 2, -h / 2, w, h, radius);
    g.fill();
  },
  circle(g, { r }) {
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();
  },
  line(g, { dx, dy, width, draw }, t) {
    const part = at(draw, t);
    if (part <= 0) return;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(dx * part, dy * part);
    g.stroke();
  },
  /** Confetti: it shoots out, slows down and shrinks away. */
  burst(g, { count, reach, life, r, seed, from }, t) {
    const random = rng(seed);
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2,
        distance = reach * (0.35 + 0.65 * random()),
        age = (t - from) / (life * (0.6 + 0.4 * random())),
        radius = r * (0.3 + 0.7 * random()) * (1 - age ** 3),
        shade = 0.45 * (1 - random());
      if (age >= 1) continue;
      const out = EASE.expo(age) * distance;
      g.beginPath();
      g.arc(Math.cos(angle) * out, Math.sin(angle) * out, radius, 0, Math.PI * 2);
      g.fill();
      g.save();
      g.fillStyle = `rgba(0,0,0,${shade})`;
      g.fill();
      g.restore();
    }
  },
};

let scratch;
/** A half faded group is drawn whole first, so its parts do not show through each other. */
function drawGroup(g, item, t, opacity) {
  if (opacity === 1) return drawGraphics(g, item.children, t);
  scratch ??= new OffscreenCanvas(g.canvas.width, g.canvas.height);
  const s = scratch.getContext('2d');
  s.reset();
  s.setTransform(g.getTransform());
  drawGraphics(s, item.children, t);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = opacity;
  g.drawImage(scratch, 0, 0);
}

export function drawGraphics(g, items, t) {
  for (const item of items) {
    if (t < item.from || t >= item.to) continue;
    const opacity = clamp(at(item.opacity, t, 1)),
      scale = at(item.scale, t, 1);
    if (opacity <= 0 || scale <= 0) continue;
    g.save();
    g.translate(at(item.x, t), item.y);
    g.scale(scale, scale);
    if (item.kind === 'group') {
      g.translate(-item.x, -item.y);
      drawGroup(g, item, t, opacity);
    } else {
      g.globalAlpha = opacity;
      g.fillStyle = g.strokeStyle = item.fill;
      // the widths in src/edit.mjs are plain advances, so no kerning, and letters may stand between two pixels
      g.fontKerning = 'none';
      g.textRendering = 'geometricPrecision';
      SHAPE[item.kind](g, item, t);
    }
    g.restore();
  }
}
