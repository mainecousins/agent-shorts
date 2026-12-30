// The fast tempo's look: huge captions a few words at a time, hard zooms, reactions, turning rays and a progress bar.
// Nothing here flashes, so it stays safe for people who are sensitive to flicker.
import { clamp, noise, smooth } from './util.js';

const HOT = ['#ffe14d', '#5dff9b', '#ff7ad1', '#66dcff'],
  INK = '#12142a';
const CAPTION_LETTERS = 15;
const FLASH = 0.25; // seconds: a caption shorter than this could not be read
const sentenceEnds = (group) => /[.!?…]/.test(group.at(-1).end);

/** One to three words at a time, never across the end of a sentence or a pause. */
export function groups(beat) {
  const out = [];
  for (const { text, end = '', a, b } of beat.words || []) {
    if (!text) continue;
    const word = { text, end, a: beat.sa + a, b: beat.sa + b },
      group = out.at(-1),
      before = group?.at(-1),
      fits =
        group &&
        group.length < 3 &&
        !/[.,!?…:;]/.test(before.end) &&
        word.a - before.b <= 0.25 &&
        group.reduce((n, w) => n + w.text.length + 1, text.length) <= CAPTION_LETTERS;
    if (fits) group.push(word);
    else out.push([word]);
  }
  // a caption nobody could read in time goes with its neighbour
  for (let i = 0; i < out.length; i++) {
    const [before, group, next] = [out[i - 1], out[i], out[i + 1]],
      start = group[0].a;
    if (next && next[0].a - start < FLASH && !sentenceEnds(group)) {
      out.splice(i, 2, [...group, ...next]);
      i--;
    } else if (before && (next ? next[0].a : beat.b) - start < FLASH && !sentenceEnds(before)) {
      out.splice(i - 1, 2, [...before, ...group]);
      i -= 2;
    }
  }
  return out.map((words, i) => {
    const said = words.at(-1).b,
      next = out[i + 1]?.[0].a;
    return { words, a: words[0].a - 0.04, b: Math.min(beat.b, next - said < 0.5 ? next - 0.04 : said + 0.3) };
  });
}

const beside = (mode) => mode === 'panel' || mode === 'slide';
/** How close the camera gets, in turn. */
const CLOSE = { solo: [1, 1.2, 1.07, 1.3], title: [1, 1.09, 1.03], panel: [1, 1.03, 1.012], slide: [1, 1.03, 1.012] };
/** Moments where the camera jumps: a new sentence, or a new group of words when a shot gets old. */
export function punches(tl) {
  const out = [];
  let turn = 0;
  for (const beat of tl.beats) {
    const { mode } = beat,
      old = beside(mode) ? 1.9 : 1.15,
      jump = (t) => out.push({ t, z: CLOSE[mode][turn++ % CLOSE[mode].length], mode });
    if (out.at(-1)?.mode !== mode) {
      turn = 0;
      jump(beat.a);
    }
    let sentence = true;
    for (const { a, words } of groups(beat)) {
      if (a - out.at(-1).t > (sentence ? 0.7 : old)) jump(a);
      sentence = sentenceEnds(words);
    }
  }
  return out;
}
/** Zoom and shake at t. A hit (a test result) kicks the picture. */
export function camera(tl, cuts, t) {
  let i = cuts.length - 1;
  while (i > 0 && cuts[i].t > t) i--;
  const cut = cuts[i],
    from = i && cuts[i - 1].mode === cut.mode ? cuts[i - 1].z : cut.z,
    age = t - cut.t,
    creep = Math.min(0.03, age * 0.012) * (beside(cut.mode) ? 0.4 : 1),
    z = from + (cut.z - from) * smooth(age / 0.1) + creep;
  let kick = 0;
  for (const s of tl.stamps) if (s.big && t >= s.t && t < s.t + 0.5) kick = Math.max(kick, (1 - (t - s.t) / 0.5) ** 2);
  return { z: z + kick * 0.045, x: noise(t * 23, 1) * 17 * kick, y: noise(t * 23, 2) * 17 * kick };
}

export function rays(g, x, y, t, reach, dark, beat) {
  g.save();
  g.translate(x, y);
  g.rotate(t * 0.22);
  g.fillStyle = `rgba(255,255,255,${(dark ? 0.05 : 0.13) + 0.05 * beat})`;
  g.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.moveTo(0, 0);
    g.lineTo(Math.cos(a) * reach, Math.sin(a) * reach);
    g.lineTo(Math.cos(a + 0.26) * reach, Math.sin(a + 0.26) * reach);
  }
  g.fill();
  g.restore();
}

const spring = (t) => (t <= 0 ? 0 : 1 - Math.exp(-t * 15) * Math.cos(t * 24));

/** Shortens the longest word by a letter: a path from the front, because its file name says most. Returns false when all are short. */
function shorten(texts, words) {
  const longest = texts.reduce((a, s, i) => (s.length > texts[a].length ? i : a), 0),
    s = texts[longest].replace('…', '');
  if (s.length < 5) return false;
  texts[longest] = /[\\/]/.test(words[longest].text) ? `…${s.slice(1)}` : `${s.slice(0, -1)}…`;
  return true;
}

export function drawCaption(g, tl, captions, t) {
  const i = captions.findIndex((c) => t >= c.a && t < c.b);
  if (i < 0) return;
  const caption = captions[i],
    tall = tl.h > tl.w,
    // it grows a little while it pops, so there is room around it
    max = tall ? 880 : caption.mode === 'solo' ? 1400 : beside(caption.mode) ? 1040 : 800,
    texts = caption.words.map((w) => w.text.toUpperCase());
  let size;
  const setSize = (s) => {
      size = s;
      g.font = `700 ${s}px Bric`;
    },
    gap = () => size * 0.4,
    total = () => texts.reduce((n, s) => n + g.measureText(s).width, 0) + gap() * (texts.length - 1);
  setSize(tall ? 124 : 104);
  if (total() > max) {
    setSize(Math.max(44, Math.floor((size * max) / total())));
    while (total() > max && shorten(texts, caption.words));
  }
  let x = -total() / 2;
  const centers = texts.map((text) => {
    const w = g.measureText(text).width,
      center = x + w / 2;
    x += w + gap();
    return center;
  });
  const spoken = Math.max(
      0,
      caption.words.findLastIndex((w) => t >= w.a - 0.04),
    ),
    pop = 0.72 + 0.28 * spring(t - caption.a);
  const eachWord = (paint) =>
    texts.forEach((text, k) => {
      const grow = k === spoken ? 1 + 0.07 * spring(t - caption.words[k].a + 0.04) : 1;
      g.save();
      g.translate(centers[k], 0);
      g.scale(grow, grow);
      paint(text, k);
      g.restore();
    });
  g.save();
  g.translate(caption.x, caption.y);
  g.rotate((i % 2 ? 1 : -1) * 0.022);
  g.scale(pop, pop);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.strokeStyle = INK;
  g.lineWidth = size * 0.24;
  // every outline first, so none covers its neighbour's letters
  eachWord((text) => {
    g.strokeText(text, 0, size * 0.05);
    g.strokeText(text, 0, 0);
  });
  eachWord((text, k) => {
    g.fillStyle = k === spoken ? HOT[i % HOT.length] : '#ffffff';
    g.fillText(text, 0, 0);
  });
  g.restore();
}

/** What pops up beside the presenter: eyes at the start, fire for a pass, a skull for a fail, a thought for a question. */
export function reactions(tl) {
  const out = [],
    put = (t, face, side) => {
      if (!out.some((r) => Math.abs(r.t - t) < 0.3 && r.side === side)) out.push({ t, face, side });
    };
  if (tl.beats[0].hello) put(0.35, '👀', 1);
  for (const s of tl.stamps)
    if (s.big) {
      put(s.t + 0.05, s.ok ? '🔥' : '💀', -1);
      put(s.t + 0.2, s.ok ? '✅' : '😱', 1);
    }
  for (const b of tl.beats) if (b.ask && b.words?.length) put(b.sa + 0.25, '🤔', 1);
  return out;
}

const emojiFont = (size) => `${size}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
let emoji;
/** Some computers have no emoji. Then there are none, rather than empty boxes. */
function hasEmoji() {
  if (emoji == null) {
    const g = new OffscreenCanvas(40, 40).getContext('2d');
    g.font = emojiFont(32);
    g.textBaseline = 'top';
    g.fillText('🔥', 0, 0);
    const { data } = g.getImageData(0, 0, 40, 40);
    emoji = false;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 99 && data[i] - data[i + 2] > 60) emoji = true;
  }
  return emoji;
}
/** Drawn after the zoom, at the place it moved to, so nothing is pushed out of the picture. */
export function drawReactions(g, tl, list, t, q, mode, [z, tx, ty]) {
  if (!hasEmoji()) return;
  const tall = tl.h > tl.w;
  for (const r of list) {
    const u = t - r.t;
    if (u < 0 || u > 1.5) continue;
    const side = !tall && mode !== 'solo' ? -1 : r.side;
    if (side !== r.side && mode === 'panel') continue; // the title or the screen is on the right
    const size = q.s * 0.62 * Math.min(z, 1.12),
      edge = size * 0.72,
      x = clamp(tx + (q.x + side * q.s * (tall ? 1.42 : 1.5)) * z, edge, tl.w - edge),
      y = Math.max(edge + 20, ty + (q.top + q.s * 0.35) * z),
      s = spring(u) * (1 - smooth((u - 1.3) / 0.2));
    if (s <= 0) continue;
    g.save();
    g.translate(x, y - u * 14);
    g.rotate(Math.sin(u * 9) * 0.14);
    g.scale(s, s);
    g.font = emojiFont(size);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#000';
    g.shadowColor = 'rgba(18,20,42,.35)';
    g.shadowBlur = 24;
    g.shadowOffsetY = 8;
    g.fillText(r.face, 0, 0);
    g.restore();
  }
}
export function progress(g, tl, t) {
  const h = tl.h > tl.w ? 14 : 12;
  g.fillStyle = 'rgba(18,20,42,.28)';
  g.fillRect(0, 0, tl.w, h);
  g.fillStyle = '#ff4f1f';
  g.fillRect(0, 0, tl.w * clamp((t + 1 / tl.fps) / tl.dur), h);
}
