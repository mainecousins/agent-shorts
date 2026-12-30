// What a review note is about, worked out from when and where it was put. Shared by the page and the command.
/** Seconds as m:ss.t, with `more` extra digits. Cut, not rounded, so it never names a moment that is still to come. */
export const clock = (t, more = 0) => {
  const digits = 1 + more,
    parts = 10 ** digits,
    n = Math.floor(t * parts + 1e-6),
    seconds = Math.floor(n / parts);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}.${String(n % parts).padStart(digits, '0')}`;
};
/** What a scene of each kind is called on the page. */
export const NAMES = {
  me: 'Presenter',
  diff: 'Change',
  code: 'Code',
  run: 'Test run',
  'run!': 'Failing run',
  web: 'Browser',
  then: 'Browser',
  image: 'Picture',
  compare: 'Before and after',
  clip: 'Clip',
  card: 'Points',
};
/** One name per film that tells them apart: its shape, else its file name, else that with a number. */
export function labels(names) {
  const distinct = (l) => l.every(Boolean) && new Set(l).size === l.length,
    shape = names.map((n) => n.match(/-(16x9|9x16)\.\w+$/)?.[1].replace('x', ':'));
  if (distinct(shape)) return shape;
  return distinct(names) ? names : names.map((n, i) => `${i + 1}. ${n}`);
}
/** Room for one note, in characters. More is refused, never cut. */
export const ROOM = 20000;
/** A saved draft. One from before there could be several whole-video comments has a single text. */
export const draftOf = (d) => ({
  notes: [
    ...(d?.notes ?? []),
    ...(typeof d?.overall === 'string' && d.overall.trim() ? [{ id: 'whole', all: true, text: d.overall.trim() }] : []),
  ],
  typing: d?.typing,
  whole: d?.whole,
  left:
    d?.left?.notes?.length || d?.left?.overall
      ? { notes: draftOf({ notes: d.left.notes, overall: d.left.overall }).notes }
      : undefined,
});
/** Comments that were written for an earlier version and never sent. */
export const unsent = (d) => {
  const o = draftOf(d),
    notes = [
      ...(o.left?.notes ?? []),
      ...o.notes,
      ...(o.typing ? [o.typing] : []),
      ...(o.whole?.trim() ? [{ id: 'typed', all: true, text: o.whole.trim() }] : []),
    ].filter((n, i, all) => all.findLastIndex((m) => m.id === n.id) === i);
  return notes.length ? { notes } : undefined;
};
export const isWhole = (n) => n.all === true;
export const wholes = (notes) => notes.filter(isWhole).map((n) => n.text);
/** The beat or scene that is on at t. */
const during = (list, t) => list.find((x) => t < x.b) ?? list.at(-1);

// where things are in the picture, in pixels
const inside = (x, y, [left, top, right, bottom]) => x > left && x < right && y > top && y < bottom;
const around = (x, y, w, h) => [x - w, y - h, x + w, y + h];
const EDGE = Infinity;
const PLACES = {
  tall: {
    panel: { caption: [-EDGE, 1023, EDGE, 1147], shown: [-EDGE, 150, EDGE, 980], presenter: [-EDGE, 1150, EDGE, EDGE] },
    title: { caption: [-EDGE, 1638, EDGE, 1762], shown: [-EDGE, -EDGE, EDGE, 780], presenter: [-EDGE, 780, EDGE, EDGE] },
    solo: { caption: [-EDGE, 1638, EDGE, 1762], presenter: [-EDGE, 420, EDGE, EDGE] },
  },
  wide: {
    panel: { caption: [712, 920, EDGE, 1032], shown: [712, 74, 1872, 880], presenter: [-74, 120, 806, EDGE] },
    title: { caption: [712, 920, EDGE, 1032], shown: [900, -EDGE, EDGE, 880], presenter: [65, 120, 945, EDGE] },
    solo: { caption: [340, 920, 1580, 1032], presenter: [520, 120, 1400, EDGE] },
  },
};
PLACES.tall.slide = PLACES.tall.solo;
PLACES.wide.slide = { ...PLACES.wide.solo, caption: PLACES.wide.panel.caption };

/** What the viewer pointed at, in words. x and y are parts of the picture, 0 to 1. */
export function spot(film, t, x, y) {
  const tall = film.h > film.w,
    beat = during(film.beats, t),
    place = PLACES[tall ? 'tall' : 'wide'][beat.mode],
    at = (box) => box && inside(x * film.w, y * film.h, box);
  const speaking = beat.text && t >= (beat.cap?.[0] ?? beat.a) && t < (beat.cap?.[1] ?? beat.b),
    caption = beat.cy ? around(beat.cx, beat.cy, tall ? 500 : 560, beat.ch) : place.caption;
  if (speaking && at(caption)) return 'caption';
  if (at(place.shown)) {
    const { kind } = during(film.scenes, t);
    if (beat.mode === 'panel') return `screen [${kind}]`;
    return kind === 'card' ? 'card' : 'title';
  }
  return at(place.presenter) ? 'presenter' : 'background';
}

const percent = (...v) => v.map((q) => `${Math.round(q * 100)}%`).join(' ');
/** The notes as an agent reads them, in order: when, where, which script line, and what was said there. films: [{ name, info }] */
export function report(notes, films) {
  const names = labels(films.map((f) => f.name));
  return notes
    .filter((n) => !isWhole(n))
    .sort((a, b) => a.f - b.f || a.t - b.t)
    .map(({ f, t, x, y, w = 0, h = 0, text }, i) => {
      const film = films[f].info,
        row = { n: i + 1, at: clock(t, 1), note: text };
      if (films.length > 1) row.video = names[f];
      if (x != null) {
        const thing = film ? `${spot(film, t, x + w / 2, y + h / 2)}, ` : '';
        row.where = `${thing}${percent(x, y)}${w ? ` to ${percent(x + w, y + h)}` : ''}`;
      }
      if (film) {
        const beat = during(film.beats, t),
          scene = during(film.scenes, t);
        if (beat.text) {
          row.line = beat.line;
          row.saying = beat.text;
        }
        if (scene.kind !== 'me') row.showing = `[${scene.kind} ${scene.arg}]`.slice(0, 200);
      }
      return row;
    });
}

const size = (s) => new TextEncoder().encode(s).length;
const INVISIBLE = /(?![\n\t])[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu;
const PART = 3800;
/** The same as plain text, in pieces small enough for one comment each. */
export function letter(rows, overall) {
  const lines = [
    ...rows.map((r) => {
      const said = r.saying && `line ${r.line} "${r.saying.slice(0, 160)}"`;
      return `${r.n}. ${[r.at, r.video, r.where, r.showing, said].filter(Boolean).join(' | ')}\n   ${r.note}`;
    }),
    ...overall.map((t) => `Whole video: ${t}`),
  ];
  if (!lines.length) lines.push('Looks good, no changes.');
  const parts = [''];
  for (const line of lines)
    for (let rest = line.replace(INVISIBLE, ''); rest;) {
      let piece = rest;
      while (size(piece) > PART) {
        const letters = [...piece];
        piece = letters.slice(0, Math.floor(letters.length * 0.8)).join('');
      }
      rest = rest.slice(piece.length);
      const now = parts.at(-1);
      if (now && size(now) + size(piece) + 1 > PART) parts.push(piece);
      else parts[parts.length - 1] = now ? `${now}\n${piece}` : piece;
    }
  return parts.length < 2 ? parts : parts.map((p, i) => `(part ${i + 1} of ${parts.length})\n${p}`);
}
