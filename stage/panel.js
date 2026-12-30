// Everything shown on the big screen next to the presenter: diffs, code, terminals, browser recordings, pictures.
import { clamp, lerp, smooth, snap, win } from './util.js';

const C = {
  bg: '#12152a',
  bar: '#1b1f3a',
  line: '#2a2f52',
  text: '#dfe3fb',
  dim: '#7d85b0',
  add: '#4fd18b',
  addBg: 'rgba(52,199,123,.17)',
  del: '#ff8a80',
  delBg: 'rgba(255,99,90,.17)',
  key: '#c4a5ff',
  str: '#9be3a8',
  num: '#ffc48a',
  fn: '#86c9ff',
  com: '#7780ad',
};
const MONO = (s) => `${s}px JB`,
  SANS = (s, w = 500) => `${w} ${s}px Bric`;
const KEY = new Set(
  'import export from default const let var function return if else for while do switch case break continue new class extends super this async await try catch finally throw typeof instanceof in of null undefined true false void yield static get set public private protected readonly interface type enum implements def self None True False elif except raise with as lambda pass and or not is fn pub impl struct mut use mod match loop where trait func package go defer chan range nil using namespace string int bool float double override virtual sealed print local then end echo fi esac done'.split(
    ' ',
  ),
);

/** Tiny highlighter: right often enough for a few lines on screen, in any C-like, Python-like or shell-like language. */
export function tokens(s) {
  const out = [],
    re =
      /(\/\/.*|#(?![0-9a-fA-F]{3,8}\b)(?=\s|!).*|\/\*.*?(?:\*\/|$)|^\s*\*.*|<!--.*?-->)|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|(\b\d[\w.]*)|([A-Za-z_$][\w$]*)|(\s+|[^\sA-Za-z_$\d"'`]+?)/g;
  let m;
  while ((m = re.exec(s))) {
    let c = C.text;
    if (m[1]) c = C.com;
    else if (m[2]) c = C.str;
    else if (m[3]) c = C.num;
    else if (m[4]) c = KEY.has(m[4]) ? C.key : s[re.lastIndex] === '(' ? C.fn : C.text;
    const p = out.at(-1);
    if (p && p[1] === c) p[0] += m[0];
    else out.push([m[0], c]);
  }
  return out;
}
const ANSI = {
  30: '#7d85b0',
  31: '#ff8a80',
  32: '#4fd18b',
  33: '#ffd479',
  34: '#86a8ff',
  35: '#d59bff',
  36: '#7fdcf0',
  37: C.text,
  90: '#7d85b0',
  91: '#ff8a80',
  92: '#4fd18b',
  93: '#ffd479',
  94: '#86a8ff',
  95: '#d59bff',
  96: '#7fdcf0',
  97: '#ffffff',
};
export function ansi(s) {
  const out = [];
  let c = null,
    dim = false;
  for (const part of s.replace(/\x1b\][^\x07]*\x07/g, '').split(/(\x1b\[[0-9;?]*[A-Za-z])/)) {
    const m = part.match(/^\x1b\[([0-9;?]*)([A-Za-z])$/);
    if (m) {
      if (m[2] === 'm')
        for (const k of (m[1] || '0').split(';').map(Number)) {
          if (k === 0) {
            c = null;
            dim = false;
          } else if (k === 2) dim = true;
          else if (k === 22) dim = false;
          else if (k === 39) c = null;
          else if (ANSI[k]) c = ANSI[k];
        }
    } else if (part) out.push([part.replaceAll('\t', '  ').replace(/[\x00-\x1f]/g, ''), c ?? (dim ? C.dim : null)]);
  }
  // a line the program left uncoloured still shows whether it is good or bad news
  const plain = out.map((x) => x[0]).join(''),
    auto = /^\s*(✓|✔|√|ok\b|PASS)/.test(plain)
      ? C.add
      : /^\s*(✗|✖|×|not ok\b|[A-Z]\w*Error\b|\d+ failed)|\bFAIL(ED)?\b/.test(plain)
        ? C.del
        : C.text;
  return out.map(([t, k]) => [t, k ?? auto]);
}

const withoutCodes = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

const round = (g, x, y, w, h, r) => {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
};
function clipText(g, s, w) {
  if (g.measureText(s).width <= w) return s;
  let a = 0,
    b = s.length;
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (g.measureText(s.slice(0, m) + '…').width <= w) a = m;
    else b = m - 1;
  }
  return s.slice(0, a) + '…';
}
function check(g, x, y, r, ok) {
  g.fillStyle = ok ? '#1fa463' : '#d8433b';
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
  g.strokeStyle = '#fff';
  g.lineWidth = r * 0.26;
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  if (ok) {
    g.moveTo(x - r * 0.42, y + r * 0.04);
    g.lineTo(x - r * 0.1, y + r * 0.36);
    g.lineTo(x + r * 0.44, y - r * 0.32);
  } else {
    g.moveTo(x - r * 0.32, y - r * 0.32);
    g.lineTo(x + r * 0.32, y + r * 0.32);
    g.moveTo(x + r * 0.32, y - r * 0.32);
    g.lineTo(x - r * 0.32, y + r * 0.32);
  }
  g.stroke();
}
// Chinese, Japanese, Korean and emoji take two columns
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\ud800-\udbff]/;
/** Where a line of at most `room` columns that starts at `from` has to end. */
function reach(s, from, room) {
  let columns = 0,
    i = from;
  while (i < s.length && (columns += WIDE.test(s[i]) ? 2 : 1) <= room) i++;
  const splitsEmoji = i > from && i < s.length && /[\udc00-\udfff]/.test(s[i]);
  return splitsEmoji ? i - 1 : i;
}
/** The last good place to break between `from` and `end`: after a gap or a sign, not inside an operator. */
function breakBefore(s, from, end) {
  for (let k = end; k > from + (end - from) * 0.55; k--) if (/[\s,;({[&|=.?:]/.test(s[k - 1]) && !/[=&|.]/.test(s[k])) return k;
  return end;
}
/** The coloured parts between two places of the whole text. */
function slice(parts, from, to) {
  const out = [];
  let at = 0;
  for (const [text, color] of parts) {
    const piece = text.slice(Math.max(0, from - at), Math.max(0, to - at));
    if (piece) out.push([piece, color]);
    at += text.length;
  }
  return out;
}
/** Code cut into coloured lines of at most `columns`. Later lines are indented; past `max` lines it ends in "…". */
export function wrap(s, columns, max) {
  const parts = tokens(s),
    indent = Math.min(columns >> 1, s.match(/^\s*/)[0].length + 4),
    lines = [];
  for (let from = 0; ;) {
    const lead = lines.length ? [[' '.repeat(indent), C.text]] : [],
      room = Math.max(4, columns - (lines.length ? indent : 0)),
      end = reach(s, from, room);
    if (end >= s.length) return [...lines, [...lead, ...slice(parts, from, s.length)]];
    if (lines.length === max - 1) return [...lines, [...lead, ...slice(parts, from, reach(s, from, room - 1)), ['…', C.dim]]];
    const to = breakBefore(s, from, end);
    lines.push([...lead, ...slice(parts, from, to)]);
    from = to;
    while (s[from] === ' ') from++;
    if (from === s.length) return lines;
  }
}
/** Letter size that fits the code: big when lines are short, never below what a phone can read. */
function fit(g, longest, w, tall) {
  g.font = MONO(100);
  const per = g.measureText('M').width / 100;
  return clamp(Math.floor((w / (Math.max(24, longest) * per)) * 2) / 2, tall ? 21 : 19.5, 32);
}

const GUTTER = 74; // the line numbers beside code

/** Letter size and wrapped lines of a diff or a piece of code. Worked out once: rows get { at, lines }, counted in lines. */
function layOutCode(g, v, r) {
  const matters = (row) => v.kind === 'code' || row.k !== ' ',
    // a changed line that is too long wraps, because it is what the viewer came to see; the rest is cut
    lengths = v.rows
      .filter((row) => row.s && matters(row))
      .map((row) => row.s.length)
      .sort((a, b) => a - b),
    usual = lengths[Math.floor((lengths.length - 1) * 0.85)] ?? 40,
    size = fit(g, Math.min(r.tall ? 54 : 66, usual) + 2, r.w - GUTTER - 34, r.tall);
  g.font = MONO(size);
  const columns = Math.floor((r.w - GUTTER - 34 - size * 0.5) / g.measureText('M').width);
  let height = 0;
  for (const row of v.rows) {
    row.lines = row.k === '~' ? [[]] : wrap(row.s, columns, matters(row) ? 4 : 1);
    row.at = height;
    height += row.lines.length;
  }
  return { size, height };
}
/** How many lines are scrolled away: it starts near the first change, then travels to the last one if it does not all fit. */
function scrollAt(v, t, height, room, quick) {
  const span = (v.b - v.a) * quick,
    changed = v.rows.filter((row) => row.k !== ' '),
    first = changed[0]?.at ?? 0,
    last = changed.length ? changed.at(-1).at + changed.at(-1).lines.length - 1 : height - 1,
    end = Math.max(0, height - room),
    from = Math.min(end, Math.max(0, first - 3)),
    to = v.kind === 'code' ? end : Math.min(end, Math.max(from, last + 3 - room));
  return lerp(from, to, smooth((t - Math.min(2.2, span * 0.35)) / Math.max(1, span * 0.5)));
}

/** A whole picture, as large as fits in the middle of r. */
function contain(g, picture, r, grow = 1) {
  const k = Math.min(r.w / picture.width, r.h / picture.height) * grow,
    w = picture.width * k,
    h = picture.height * k;
  g.drawImage(picture, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
}
function label(g, text, r, alpha) {
  const left = r.x + 22;
  g.globalAlpha = alpha;
  g.font = SANS(28, 700);
  g.fillStyle = 'rgba(18,21,42,.86)';
  round(g, left, r.y + 20, g.measureText(text).width + 36, 50, 25);
  g.fill();
  g.fillStyle = '#fff';
  g.fillText(text, left + 18, r.y + 54);
  g.globalAlpha = 1;
}
const ARROW = [
  [0, 0],
  [0, 17],
  [4, 13.2],
  [6.8, 19.6],
  [9.7, 18.3],
  [7, 12.1],
  [12.4, 12.1],
];
function drawCursor(g, x, y) {
  g.save();
  g.translate(x, y);
  g.scale(1.75, 1.75);
  g.shadowColor = 'rgba(10,12,40,.45)';
  g.shadowBlur = 8;
  g.shadowOffsetY = 3;
  g.beginPath();
  for (const point of ARROW) g.lineTo(...point);
  g.closePath();
  g.fillStyle = '#14172b';
  g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = '#fff';
  g.lineWidth = 1.5;
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
}

const DRAW = {
  /** First the old lines are marked as gone, then the new ones open up one after another. */
  diff(g, v, t, r) {
    const { size, height } = (v.layout ??= layOutCode(g, v, r)),
      lineHeight = size * 1.62,
      plain = v.kind === 'code',
      gone = smooth((t - 0.75) / 0.3),
      step = Math.min(0.09, 1.5 / Math.max(1, v.rows.filter((row) => row.k === '+').length));
    let added = 0,
      line = -scrollAt(v, t, height, Math.floor((r.h - 28) / lineHeight), r.quick);
    for (const row of v.rows) {
      const isNew = row.k === '+',
        isOld = row.k === '-',
        startAt = isNew ? 1.15 + added++ * step : 0,
        y = r.y + 14 + line * lineHeight,
        h = lineHeight * row.lines.length,
        shown = isNew ? snap((t - startAt) / 0.4) : 1;
      line += row.lines.length * (isNew ? smooth((t - startAt + 0.18) / 0.26) : 1);
      if (y < r.y - h || y > r.y + r.h || shown <= 0) continue;
      if (row.k === '~') {
        g.fillStyle = C.line;
        g.fillRect(r.x + 24, y + lineHeight / 2, r.w - 48, 2);
        continue;
      }
      if (isNew || (isOld && gone)) {
        g.globalAlpha = isOld ? gone : 1;
        g.fillStyle = isNew ? C.addBg : C.delBg;
        g.fillRect(r.x, y, r.w * shown, h);
        g.fillStyle = isNew ? C.add : C.del;
        g.fillRect(r.x, y, 6, h);
      }
      const marked = isOld && gone > 0.5;
      g.font = MONO(size * 0.78);
      g.fillStyle = isNew ? C.add : marked ? C.del : isOld ? C.dim : '#555d8c';
      g.textAlign = 'right';
      g.globalAlpha = shown;
      g.fillText(String(row.n), r.x + 62, y + lineHeight * 0.68);
      g.textAlign = 'left';
      g.font = MONO(size);
      if (isNew || marked) g.fillText(isNew ? '+' : '−', r.x + GUTTER - 5, y + lineHeight * 0.69);
      g.globalAlpha = shown * (isOld ? lerp(1, 0.62, gone) : isNew || plain ? 1 : 0.72);
      row.lines.forEach((parts, i) => {
        let x = r.x + GUTTER + 14 + size * 0.5;
        for (const [text, color] of parts) {
          g.fillStyle = color;
          g.fillText(text, x, y + lineHeight * (i + 0.69));
          x += g.measureText(text).width;
        }
      });
      g.globalAlpha = 1;
    }
  },
  run(g, v, t, r) {
    v.size ??= fit(g, Math.min(70, Math.max(34, ...v.lines.map((l) => withoutCodes(l[1]).length))), r.w - 60, r.tall);
    const lineHeight = v.size * 1.55,
      left = r.x + 30,
      right = r.x + r.w - 20,
      footer = 62,
      ok = v.code === 0;
    let y = r.y + 22;
    g.font = MONO(v.size);
    g.fillStyle = '#ff9466';
    g.fillText('❯', left, y + lineHeight * 0.69);
    g.fillStyle = '#fff';
    const typed = v.cmd.slice(0, Math.ceil(clamp((t - 0.35) / v.typeT) * v.cmd.length)),
      cmd = clipText(g, typed, r.w - 60 - v.size * 1.3),
      cmdLeft = left + v.size * 1.3;
    g.fillText(cmd, cmdLeft, y + lineHeight * 0.69);
    if (t < v.outAt && Math.floor(t * 2.6) % 2 === 0) {
      g.fillStyle = C.text;
      g.fillRect(cmdLeft + g.measureText(cmd).width + 5, y + lineHeight * 0.16, v.size * 0.55, lineHeight * 0.68);
    }
    y += lineHeight * 1.15;
    const shown = v.lines.filter(([, , at]) => t >= v.outAt + at),
      room = Math.floor((r.h - footer - 30) / lineHeight) - 1;
    v.colored ??= new Map();
    for (const line of shown.slice(Math.max(0, shown.length - room))) {
      if (!v.colored.has(line)) v.colored.set(line, ansi(line[1]));
      let x = left;
      for (const [text, color] of v.colored.get(line)) {
        if (x >= right) break;
        const fitting = clipText(g, text, right - x);
        g.fillStyle = color;
        g.fillText(fitting, x, y + lineHeight * 0.69);
        if (fitting !== text) break;
        x += g.measureText(text).width;
      }
      y += lineHeight;
    }
    const done = snap((t - v.doneAt) / 0.35);
    if (done > 0) {
      const middle = r.y + r.h - footer / 2;
      g.globalAlpha = done;
      g.fillStyle = C.bar;
      g.fillRect(r.x, r.y + r.h - footer, r.w, footer);
      check(g, left + 14, middle, 14, ok);
      g.font = SANS(25);
      g.fillStyle = C.text;
      g.fillText(`${ok ? 'Finished' : 'Failed'}, exit code ${v.code}`, left + 42, middle + 9);
      g.textAlign = 'right';
      g.fillStyle = C.dim;
      g.fillText(`took ${v.seconds} s, run for this video`, r.x + r.w - 28, middle + 9);
      g.textAlign = 'left';
      g.globalAlpha = 1;
    }
  },
  web(g, v, t, r) {
    const picture = v.now;
    if (v.kind === 'clip') return contain(g, picture, r);
    // always the full width of the page; a page taller than the panel starts at its top and follows the action
    const [zoom, focusX, focusY] = v.zoomAt(t),
      k = r.w / v.vw,
      w = v.vw / zoom,
      h = Math.min(v.vh, r.h / k) / zoom,
      left = clamp(focusX - w / 2, 0, v.vw - w),
      top = clamp(focusY - h / 2, 0, v.vh - h),
      density = picture.width / v.vw;
    g.drawImage(picture, left * density, top * density, w * density, h * density, r.x, r.y, r.w, r.h);
    const onPanel = (x, y) => [r.x + (x - left) * k * zoom, r.y + (y - top) * k * zoom];
    for (const mark of v.marks) {
      const a = win(t, mark.t, Math.min(mark.t + 1.5, mark.end - 0.2), 0.15, 0.2);
      if (a <= 0) continue;
      const [x, y] = onPanel(mark.box[0], mark.box[1]),
        around = 7 + 6 * (1 - snap((t - mark.t) / 0.3));
      g.globalAlpha = a;
      g.strokeStyle = '#1fa463';
      g.lineWidth = 5;
      round(g, x - around, y - around, mark.box[2] * k * zoom + 2 * around, mark.box[3] * k * zoom + 2 * around, 12);
      g.stroke();
      g.globalAlpha = 1;
    }
    if (!v.cursor) return;
    for (const click of v.clicks) {
      const u = (t - click.t) / 0.5;
      if (u <= 0 || u >= 1) continue;
      g.strokeStyle = `rgba(255,107,53,${1 - u})`;
      g.lineWidth = 6 * (1 - u) + 1;
      g.beginPath();
      g.arc(...onPanel(...click.at), 10 + 42 * snap(u), 0, 7);
      g.stroke();
    }
    drawCursor(g, ...onPanel(...v.cursorAt(v.at(t))));
  },
  image(g, v, t, r) {
    const [before, after] = v.img,
      grow = 1 + 0.035 * smooth(t / Math.max(3, v.b - v.a));
    contain(g, before, r, grow);
    if (v.kind !== 'compare') return;
    const start = v.wipeAt ?? Math.min(1.4, (v.b - v.a) * 0.3),
      wiped = smooth((t - start) / (v.wipeAt ? 0.8 : 1.3)),
      edge = r.w * wiped;
    g.save();
    g.beginPath();
    g.rect(r.x, r.y, edge, r.h);
    g.clip();
    g.fillStyle = C.bg;
    g.fillRect(r.x, r.y, r.w, r.h);
    contain(g, after, r, grow);
    g.restore();
    if (wiped > 0 && wiped < 1) {
      g.fillStyle = '#fff';
      g.fillRect(r.x + edge - 3, r.y, 6, r.h);
    }
    label(g, 'Before', r, 1 - smooth(wiped * 2));
    label(g, 'After', r, smooth(wiped * 2 - 1));
  },
};
DRAW['run!'] = DRAW.run;
DRAW.code = DRAW.diff;
DRAW.then = DRAW.web;
DRAW.compare = DRAW.image;
DRAW.clip = DRAW.web;

const BAR = 58; // height of the bar with the name
const inPanel = (g, r) => round(g, r.x, r.y, r.w, r.h, 26);

function drawBar(g, v, r) {
  const name = v.head;
  g.fillStyle = C.bar;
  g.fillRect(r.x, r.y, r.w, BAR);
  g.textBaseline = 'alphabetic';
  if (v.kind === 'web' || v.kind === 'then') {
    g.fillStyle = '#0f1226';
    round(g, r.x + 20, r.y + 11, r.w - 40, 36, 18);
    g.fill();
    g.font = SANS(23);
    g.fillStyle = C.text;
    g.fillText(clipText(g, name, r.w - 90), r.x + 40, r.y + 37);
    return;
  }
  g.font = SANS(26, 700);
  g.fillStyle = C.text;
  g.fillText(clipText(g, name, r.w - 260), r.x + 28, r.y + 38);
  if (v.kind === 'diff') {
    const removed = `−${v.del}`;
    g.textAlign = 'right';
    g.font = MONO(24);
    g.fillStyle = C.del;
    g.fillText(removed, r.x + r.w - 28, r.y + 38);
    g.fillStyle = C.add;
    g.fillText(`+${v.add}`, r.x + r.w - 48 - g.measureText(removed).width, r.y + 38);
    g.textAlign = 'left';
  }
}
function drawInside(g, v, t, r, tall, quick) {
  g.save();
  g.shadowColor = 'rgba(28,32,84,.38)';
  g.shadowBlur = 60;
  g.shadowOffsetY = 24;
  g.fillStyle = C.bg;
  inPanel(g, r);
  g.fill();
  g.restore();
  g.save();
  inPanel(g, r);
  g.clip();
  g.fillStyle = C.bg;
  g.fillRect(r.x, r.y, r.w, r.h);
  drawBar(g, v, r);
  g.beginPath();
  g.rect(r.x, r.y + BAR, r.w, r.h - BAR);
  g.clip();
  const time = v.kind === 'diff' || v.kind === 'code' ? t * quick : t;
  DRAW[v.kind](g, v, time, { x: r.x, y: r.y + BAR, w: r.w, h: r.h - BAR, tall, quick });
  g.restore();
}

let fading;
/** Draws visual v into the rectangle r at film time `now`: it slides in, and fades out unless the next one carries on in it. */
export function drawPanel(g, v, now, r, tall, tempo) {
  const quick = tempo === 'fast' ? 2 : tempo === 'slow' ? 0.8 : 1,
    leave = tempo === 'fast' ? 0.1 : 0.22,
    t = now - v.a - (tall && v.a > 0 && !v.continues ? 0.12 / quick : 0),
    inn = v.continues ? 1 : snap((t * quick) / 0.55),
    out = v.continued ? 0 : smooth((now - v.b + leave) / leave);
  if (inn <= 0 || out >= 1) return;
  const scale = lerp(0.94, 1, inn),
    x = r.x + r.w / 2,
    y = r.y + r.h / 2,
    alpha = clamp(inn * 1.6) * (1 - out);
  g.save();
  if (tall) g.translate(x, y + (1 - inn) * -120);
  else g.translate(x + (1 - inn) * 150 + out * 60, y);
  g.scale(scale, scale);
  g.translate(-x, -y);
  if (alpha < 1) {
    // on a layer of its own, so overlapping parts do not show through each other
    fading ??= new OffscreenCanvas(g.canvas.width, g.canvas.height).getContext('2d');
    fading.clearRect(0, 0, fading.canvas.width, fading.canvas.height);
    drawInside(fading, v, t, r, tall, quick);
    g.globalAlpha = alpha;
    g.drawImage(fading.canvas, 0, 0);
  } else {
    g.globalAlpha = 1;
    drawInside(g, v, t, r, tall, quick);
  }
  g.restore();
}
