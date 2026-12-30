// The edit: titles, cards, captions and result stamps for the stage to draw, andrewframes sound effects and the final mix.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { AF, ROOT } from './home.mjs';
import { play } from './music.mjs';
import { punches } from '../stage/pop.js';

const FONT = { bold: 'Bricolage-Bold.ttf', med: 'Bricolage-Medium.ttf' };
const INK = '#171a2b',
  GOOD = '#178f55',
  BAD = '#cf3a33';

const loaded = {};
/** Which characters a font has and how far each one advances, read from the file: node has no canvas to ask. */
function font(name) {
  if (loaded[name]) return loaded[name];
  const file = fs.readFileSync(path.join(ROOT, 'assets', 'fonts', FONT[name])),
    u16 = (at) => file.readUInt16BE(at),
    table = {};
  for (let i = 0; i < u16(4); i++) {
    const at = 12 + i * 16;
    table[file.toString('latin1', at, at + 4)] = file.readUInt32BE(at + 8);
  }
  const unitsPerEm = u16(table.head + 18),
    lastMetric = u16(table.hhea + 34) - 1,
    glyphs = new Map();
  for (let i = 0; i < u16(table.cmap + 2); i++) {
    const map = table.cmap + file.readUInt32BE(table.cmap + 8 + i * 8);
    if (u16(map) !== 4) continue; // format 4 holds every character these fonts have
    const span = u16(map + 6), // four lists of this many bytes: last characters, first characters, deltas, offsets
      ends = map + 14,
      starts = ends + span + 2;
    for (let k = 0; k < span; k += 2) {
      const first = u16(starts + k),
        delta = u16(starts + span + k),
        offsetAt = starts + span * 2 + k,
        offset = u16(offsetAt);
      for (let c = first; c <= u16(ends + k) && c < 0xffff; c++) {
        const glyph = offset ? u16(offsetAt + offset + (c - first) * 2) : c;
        if (glyph) glyphs.set(c, (glyph + delta) & 0xffff);
      }
    }
  }
  const glyphOf = (character) => glyphs.get(character.codePointAt(0));
  return (loaded[name] = {
    has: (character) => glyphOf(character) !== undefined,
    advance: (character) => u16(table.hmtx + Math.min(glyphOf(character) ?? 0, lastMetric) * 4) / unitsPerEm,
  });
}
/** Text width as the stage draws it: plain advances, no kerning. */
export const textWidth = (s, size, name = 'bold') => [...s].reduce((width, c) => width + font(name).advance(c), 0) * size;
/** Keep only what the font can draw (no emoji boxes). */
const clean = (s) => [...s].filter((c) => font('bold').has(c)).join('');
const n = (x) => String(Math.round(x * 1000) / 1000);
/** Keyframes: [time, value] pairs, eased from each to the next. */
const track = (ease, ...keys) => ({ ease, keys });

/** Break words into lines of even width. */
function balance(items, width, max) {
  const total = items.reduce((a, w) => a + width(w), 0),
    lines = Math.max(1, Math.ceil(total / max)),
    goal = total / lines,
    out = [[]];
  let x = 0;
  items.forEach((w, i) => {
    const ww = width(w);
    if (out.at(-1).length && (x + ww > max || (x + ww / 2 > goal && out.length < lines))) {
      out.push([]);
      x = 0;
    }
    out.at(-1).push(w);
    x += ww;
  });
  return out;
}

const shorten = (s, size, max, f = 'bold') => {
  if (textWidth(s, size, f) <= max) return s;
  const dot = font(f).has('…') ? '…' : '...';
  let k = s.length;
  while (k > 1 && textWidth(s.slice(0, k) + dot, size, f) > max) k--;
  return s.slice(0, k) + dot;
};

export function captions(beat, size, max) {
  const words = (beat.words || [])
      .map((w) => ({ ...w, text: shorten(clean(w.text), size, max * 0.8), a: beat.sa + w.a, b: beat.sa + w.b }))
      .filter((w) => w.text),
    sentences = [[]],
    sp = textWidth(' ', size) + size * 0.1;
  words.forEach((w, i) => {
    sentences.at(-1).push(w);
    if (/[.!?…]/.test(w.end || '') && i < words.length - 1) sentences.push([]);
  });
  const lines = sentences.flatMap((s) => balance(s, (w) => textWidth(w.text, size) + sp, max));
  return lines.map((l, i) => ({
    words: l,
    a: i ? l[0].a - 0.06 : l[0].a - 0.12,
    b: lines[i + 1] ? lines[i + 1][0].a - 0.06 : Math.min(beat.b, l.at(-1).b + 0.45),
    w: l.reduce((a, w) => a + textWidth(w.text, size), 0) + sp * (l.length - 1),
    sp,
  }));
}

/**
 * The edit: what is drawn over the picture (stage/graphics.js draws it, in this order) and the scene af makes the
 * sound effects from. Shapes are placed by their centre; `from` and `to` are film times.
 */
export function buildEdit(tl) {
  const tall = tl.h > tl.w,
    fast = tl.tempo === 'fast',
    accent = tl.look?.accent ?? '#e4501f',
    side = tall ? { x: 80, w: 920, mid: 440 } : { x: 960, w: 860, mid: 430 },
    [red, green, blue] = [1, 3, 5].map((k) => parseInt(tl.set[0].slice(k, k + 2), 16) / 255),
    ink = red * 0.21 + green * 0.72 + blue * 0.07 < 0.45 ? '#ffffff' : INK, // readable on any background
    ctx = { tl, tall, fast, accent, side, ink },
    cards = tl.visuals.filter((v) => v.kind === 'card').map((v) => card(ctx, v));
  return {
    graphics: [
      ...title(ctx),
      ...cards.flatMap((c) => c.shapes),
      ...(fast ? [] : tl.beats.flatMap((b) => captionShapes(ctx, b))), // the stage draws the fast ones itself
      ...tl.stamps.flatMap((s) => stamp(ctx, s)),
    ],
    sound: [...cards.flatMap((c) => c.ticks), ...tl.stamps.flatMap((s) => stampSound(s, fast)), ...sceneSound(tl)],
  };
}

function title({ tl, tall, fast, accent, side, ink }) {
  const scene = tl.visuals[0];
  if (!tl.title || tl.beats[0].mode !== 'title' || scene.kind !== 'me') return [];
  const words = clean(tl.title)
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => shorten(w, 40, side.w)),
    to = scene.b,
    opacity = track('linear', [to - 0.28, 1], [to, 0]);
  let size = tall ? 128 : 124,
    lines;
  for (; ; size = Math.max(40, size - 6)) {
    lines = balance(words, (w) => textWidth(w + ' ', size), side.w);
    if (size === 40 || (lines.length <= (tall ? 3 : 4) && lines.every((l) => textWidth(l.join(' '), size) <= side.w))) break;
  }
  const lineHeight = size * 1.06,
    top = side.mid - (lineHeight * (lines.length - 1)) / 2,
    start = fast ? 0.2 : 0.5;
  return [
    ...lines.map((l, i) => ({
      kind: 'text',
      text: l.join(' '),
      font: 'bold',
      size,
      align: tall ? 'center' : 'left',
      x: tall ? 540 : side.x,
      y: top + i * lineHeight,
      fill: ink,
      from: 0,
      to,
      opacity,
    })),
    {
      kind: 'line',
      x: tall ? 440 : side.x + 5,
      y: top + (lines.length - 0.32) * lineHeight,
      dx: 200,
      dy: 0,
      width: 12,
      fill: accent,
      from: start,
      to,
      draw: track('expo', [start, 0], [fast ? 0.5 : 1.1, 1]),
      opacity,
    },
  ];
}

/** Long points wrap, then everything shrinks until it fits. */
function fitCard(rows, tall, side) {
  for (let size = tall ? 70 : 66; ; size -= 2) {
    const wrapped = rows.map(({ text, head }) => {
        const font = head ? 'bold' : 'med',
          room = side.w - (head ? 0 : 60);
        if (textWidth(text, size, font) <= room) return [text];
        const lines = balance(text.split(/\s+/), (w) => textWidth(w + ' ', size, font), room);
        return lines.map((l) => shorten(l.join(' '), size, room, font));
      }),
      count = wrapped.flat().length,
      fits = wrapped.every((x) => x.length < 3) && (count * 1.18 + rows.length * 0.57) * size < side.mid * 2 - 130;
    if (size <= 34 || (fits && (size <= 48 || count === rows.length))) return { size, wrapped };
  }
}

function card({ tall, fast, accent, side, ink }, v) {
  const items = v.items.map(clean),
    head = /:$/.test(items[0]) ? items.shift().slice(0, -1) : '',
    rows = [...(head ? [{ text: head, head: true }] : []), ...items.map((text) => ({ text }))],
    { size, wrapped } = fitCard(rows, tall, side),
    lineHeight = size * 1.18,
    gap = size * 0.57,
    height = wrapped.flat().length * lineHeight + gap * (rows.length - 1),
    step = fast
      ? Math.min(1.2, Math.max(0.08, (v.b - v.a - 1.45) / Math.max(1, rows.length - 1)))
      : Math.min(1.6, Math.max(0.08, (v.b - v.a - 1.2) / rows.length)),
    shapes = [],
    ticks = [];
  let y = side.mid - height / 2 + lineHeight / 2;
  rows.forEach((row, i) => {
    const from = v.a + (fast ? 0.12 : 0.3) + i * step,
      shown = { fill: ink, from, to: v.b, opacity: track('linear', [from, 0], [from + 0.25, 1], [v.b - 0.25, 1], [v.b, 0]) };
    if (!row.head)
      shapes.push({
        ...shown,
        kind: 'circle',
        x: side.x + 14,
        y,
        r: 11,
        fill: accent,
        scale: track('outback', [from, 0], [from + 0.4, 1]),
      });
    for (const text of wrapped[i]) {
      const x = row.head ? side.x : track('expo', [from, side.x + 90], [from + 0.5, side.x + 56]);
      shapes.push({ ...shown, kind: 'text', text, font: row.head ? 'bold' : 'med', size, align: 'left', x, y });
      y += lineHeight;
    }
    y += gap;
    ticks.push(`sfx tick at=${n(from)} gain=0.25`);
  });
  return { shapes, ticks };
}

/** Where a beat's captions stand, and how wide they may get. */
function captionPlace({ tl, tall, side }, mode) {
  if (mode === 'slide') return tall ? { x: 540, y: 850, max: 880 } : { x: 1104, y: 992, max: 1300 };
  if (mode === 'panel') return tall ? { x: 540, y: 1085, max: 880 } : { x: 1292, y: 976, max: 1040 };
  if (tall) return { x: 540, y: 1700, max: 880 };
  return mode === 'title' ? { x: side.x + side.w / 2, y: 976, max: 820 } : { x: tl.w / 2, y: 976, max: 1200 };
}

/** One line at a time, the word being said lit up. */
function captionShapes(ctx, beat) {
  if (!beat.words?.length) return [];
  const { x: middle, y, max } = captionPlace(ctx, beat.mode),
    size = ctx.tall ? 52 : 46,
    shapes = [],
    box = (x, w, h, radius, more) => shapes.push({ kind: 'rect', x, y, w, h, radius, ...more });
  for (const line of captions(beat, size, max)) {
    const height = size * 1.72;
    box(middle, line.w + 60, height, height * 0.34, { fill: '#ffffff', from: line.a, to: line.b });
    let x = middle - line.w / 2;
    line.words.forEach(({ text, a }, i) => {
      const width = textWidth(text, size),
        on = i ? a : line.a,
        off = line.words[i + 1]?.a ?? line.b,
        word = { kind: 'text', text, font: 'bold', size, align: 'left', x, y };
      box(x + width / 2, width + size * 0.36, size * 1.26, size * 0.28, {
        fill: ctx.accent,
        from: on,
        to: off,
        scale: track('out', [on, 0.9], [on + 0.1, 1]),
      });
      shapes.push(
        { ...word, fill: INK, from: line.a, to: on },
        { ...word, fill: '#ffffff', from: on, to: off },
        { ...word, fill: INK, from: off, to: line.b },
      );
      x += width + line.sp;
    });
  }
  return shapes;
}

/** Proof: a stamp when a real check passes or fails. */
function stamp({ tall }, s) {
  const panel = tall ? { x: 40, y: 150, w: 1000, h: 830 } : { x: 712, y: 74, w: 1160, h: 806 },
    size = s.big ? (tall ? 74 : 78) : 32,
    text = clean(s.text),
    r = size * 0.43,
    w = textWidth(text, size) + r * 2 + size * 1.5,
    h = size * (s.big ? 1.6 : 1.8),
    left = s.big ? panel.x + panel.w - w - 34 : panel.x + (tall ? 28 : 108),
    x = left + w / 2,
    y = s.high ? panel.y + 82 + h / 2 : panel.y + panel.h - h / 2 - (s.big ? 92 : 26),
    { t: from, until: to } = s,
    shown = { from, to },
    stroke = (x0, y0, x1, y1, start, end) => ({
      ...shown,
      kind: 'line',
      x: left + size * 0.55 + r + x0 * r,
      y: y + y0 * r,
      dx: (x1 - x0) * r,
      dy: (y1 - y0) * r,
      width: r * 0.34,
      fill: '#ffffff',
      draw: track('linear', [from + start, 0], [from + end, 1]),
    }),
    mark = s.ok
      ? [stroke(-0.62, 0.05, -0.12, 0.55, 0.12, 0.2), stroke(-0.12, 0.55, 0.72, -0.5, 0.2, 0.34)]
      : [stroke(-0.5, -0.5, 0.5, 0.5, 0.12, 0.22), stroke(0.5, -0.5, -0.5, 0.5, 0.22, 0.32)],
    pill = {
      ...shown,
      kind: 'group',
      x,
      y,
      scale: track('outback', [from, 0.4], [from + 0.38, 1]),
      opacity: track('linear', [from, 0], [from + 0.1, 1], [to - 0.2, 1], [to, 0]),
      children: [
        { ...shown, kind: 'rect', x, y, w, h, radius: h / 2, fill: s.ok ? GOOD : BAD },
        ...mark,
        { ...shown, kind: 'text', text, font: 'bold', size, align: 'left', x: left + size * 0.85 + r * 2, y, fill: '#ffffff' },
      ],
    },
    confetti = ['#ffd34d', '#ff8a5c', '#ffffff', '#7fe0ad'].map((fill, i) => ({
      kind: 'burst',
      x,
      y,
      count: 14,
      reach: 330 + i * 60,
      life: 0.9,
      r: 7 + i,
      seed: i + 3,
      fill,
      from: from + 0.05,
      to: Math.min(to, from + 1.1),
    }));
  return s.big && s.ok ? [pill, ...confetti] : [pill];
}

function stampSound({ t, big, ok }, fast) {
  const pluck = (at, more) => `sfx pluck at=${n(at)} ${more}`;
  let sound;
  if (!ok) sound = [pluck(t, 'f=196 len=0.6 gain=0.2')];
  else if (big) sound = [pluck(t, 'f=784 len=0.7 gain=0.16'), pluck(t + 0.09, 'f=1175 len=0.9 gain=0.14')];
  else sound = [pluck(t, 'f=988 len=0.5 gain=0.1')];
  return big && fast ? [...sound, `sfx boom at=${n(t)} len=0.9 gain=0.3`] : sound;
}

function sceneSound(tl) {
  const sound = [];
  for (const v of tl.visuals) {
    if (v.panel && !v.continues) sound.push(`sfx whoosh at=${n(Math.max(0, v.a - 0.05))} len=0.45 gain=0.1`);
    for (const c of v.clicks || []) sound.push(`sfx tick at=${n(v.a + c.t)} gain=0.5`);
    if (v.cmd) sound.push(`sfx typing at=${n(v.a + 0.35)} to=${n(v.a + 0.35 + v.typeT)} len=0.06 gain=0.16`);
  }
  if (tl.tempo === 'fast')
    for (const p of punches(tl))
      if (p.t > 0.3 && p.mode !== 'panel') sound.push(`sfx whoosh at=${n(p.t - 0.04)} len=0.2 gain=0.05`);
  return sound;
}

const exec = (cmd, args, dir) =>
  new Promise((ok, no) => {
    const p = spawn(cmd, args, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let e = '';
    p.stderr.on('data', (d) => {
      e += d;
    });
    p.on('error', no);
    p.on('close', (c) => (c === 0 ? ok() : no(new Error(`${path.basename(cmd)}: ${e.trim().slice(-400)}`))));
  });

/** Voice plus af's synthesized effects, and music when there is a score. Limited so it never clips (latency=1: without the 5 ms the limiter looks ahead). */
export async function mixSound(dir, sound, tl, tune) {
  fs.writeFileSync(path.join(dir, 'sound.af'), `video 64x64 fps=${tl.fps} duration=${tl.dur.toFixed(6)}\n${sound.join('\n')}\n`);
  const fx = sound.length > 0;
  await Promise.all([
    fx && exec(AF, ['sound', 'sound.af', 'sfx.wav'], dir),
    tune && play(tune).then((b) => fs.promises.writeFile(path.join(dir, 'music.wav'), b)),
  ]);
  const all = ['voice.wav', ...(fx ? ['sfx.wav'] : []), ...(tune ? ['music.wav'] : [])];
  await exec(
    'ffmpeg',
    [
      '-v',
      'error',
      ...all.flatMap((f) => ['-i', f]),
      '-filter_complex',
      `${all.map((f, i) => `[${i}:a]${f === 'music.wav' ? 'anull' : 'pan=stereo|c0=c0|c1=c0'}[s${i}];`).join('')}${all.map((_, i) => `[s${i}]`).join('')}${all.length > 1 ? `amix=inputs=${all.length}:normalize=0:duration=first,` : ''}alimiter=limit=0.84:level=0:latency=1,aformat=channel_layouts=stereo[a]`,
      '-map',
      '[a]',
      '-ar',
      '48000',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-y',
      'sound.m4a',
    ],
    dir,
  );
}
