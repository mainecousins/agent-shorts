// Script + voices + captures -> one timeline in seconds. All pacing decisions live here.
import { RATE, speechLevel } from './voice.mjs';
import { levels } from '../stage/mouth.js';
import { clamp } from '../stage/util.js';

/** All in seconds, but speed and rate.
 *  speed: of the voice. open, close: silence at both ends.
 *  scene, then, line: breath before words. rest, stop: after them, and at the end of a scene.
 *  idle: longest dead moment kept from a recording. rate: how fast one may play.
 *  hold: how long things stay to be read. alone: the title. read: between two checks. proof: the last one. */
export const TEMPO = {
  slow: {
    speed: 0.92,
    open: 0.7,
    close: 1.4,
    scene: 0.55,
    then: 0.35,
    line: 0.34,
    rest: 0.4,
    stop: 0.55,
    idle: 0.9,
    rate: 1.25,
    hold: 1.4,
    alone: 2.8,
    read: 1.5,
    proof: 3.7,
  },
  balanced: {
    speed: 1,
    open: 0.5,
    close: 0.9,
    scene: 0.38,
    then: 0.2,
    line: 0.14,
    rest: 0.16,
    stop: 0.3,
    idle: 0.45,
    rate: 1.7,
    hold: 1,
    alone: 2,
    read: 1,
    proof: 2.7,
  },
  fast: {
    speed: 1.18,
    open: 0.12,
    close: 0.6,
    scene: 0.16,
    then: 0.08,
    line: 0.04,
    rest: 0.05,
    stop: 0.12,
    idle: 0.16,
    rate: 3,
    hold: 0.55,
    alone: 1.2,
    read: 0.75,
    proof: 1.6,
  },
};

/** Film-time to source-time knots for a recording: dead time is cut, long runs play faster. After each of `checks` the page holds still for a moment, at any speed. */
export function pace(points, from, to, room, { idle, rate: top } = TEMPO.balanced, checks = []) {
  const ts = [from, ...[...new Set([...points, ...checks])].filter((t) => t > from && t < to).sort((a, b) => a - b), to],
    parts = ts.slice(1).map((t, i) => {
      const stop = i < ts.length - 2 && checks.includes(ts[i]) ? 0.5 : 0,
        len = Math.min(idle, t - ts[i]);
      return { t, stop, run: Math.max(0, len - stop) };
    });
  const run = parts.reduce((a, p) => a + p.run, 0),
    held = parts.reduce((a, p) => a + p.stop, 0),
    rate = Math.min(top, Math.max(1, run / Math.max(0.1, room - held))),
    map = [[0, from]];
  let p = 0;
  for (const x of parts) {
    p += x.stop + x.run / rate;
    map.push([p, x.t]);
  }
  return { map, length: p, rate, top };
}
const playTime = (map, ct) => {
  if (ct <= map[0][1]) return map[0][0];
  for (let i = 1; i < map.length; i++)
    if (ct <= map[i][1])
      return map[i - 1][0] + ((map[i][0] - map[i - 1][0]) * (ct - map[i - 1][1])) / Math.max(1e-6, map[i][1] - map[i - 1][1]);
  return map.at(-1)[0];
};

const isRun = (v) => v.kind === 'run' || v.kind === 'run!';
/** The events of a recording that fall in the part this scene shows. */
const eventsOf = (s) => (s.events || []).filter((e) => e.t >= s.seg[0] - 0.01 && e.t <= s.seg[1] + 0.01);
const checksOf = (s) => eventsOf(s).filter((e) => e.k === 'see' || e.k === 'not');
const paceShot = (s, room, T) =>
  pace(
    s.points,
    s.seg[0],
    s.seg[1],
    room,
    T,
    checksOf(s).map((e) => e.t),
  );
/** When the label of each check comes up: with its check, but never before the last one could be read. */
const labels = (checks, map, lead, read) => {
  let last = -9;
  return checks.map((e) => (last = Math.max(lead + playTime(map, e.t) + 0.15, last + read)));
};
/** How long a page stands still before its recording plays. */
const leadOf = (v, T) => (v.kind === 'then' ? 0.1 : T === TEMPO.fast ? 0.22 : 0.4);

/** When a terminal has typed its command, prints, and is done. The result is there before the first sentence ends. */
function runTimes(s, said, T) {
  const typeT = Math.min(0.8, 0.2 + s.cmd.length * 0.02) * T.hold,
    outAt = 0.35 + typeT + 0.2 * T.hold,
    outT = Math.min(1.3 * T.hold, Math.max(0.35, said - 0.1 - outAt), Math.max(0.35, s.seconds, s.lines.length * 0.03));
  return { typeT, outAt, outT, doneAt: outAt + outT + 0.1 };
}

const LEAST = { diff: 3.2, compare: 3.6, slide: 2.6, focus: 1.6 };
/** How long a scene needs at least, whatever is said over it. */
function leastTime(v, T) {
  const s = v.shot,
    fast = T === TEMPO.fast;
  if (isRun(v)) return v.times.doneAt + (fast ? 1.1 : 1.5 * T.hold);
  if (s?.seg) {
    // a check stays up long enough to be read
    const p = paceShot(s, 0.5, T),
      up = labels(checksOf(s), p.map, leadOf(v, T), T.read).at(-1) ?? -9;
    return Math.max(Math.min(60, p.length + 0.8 * T.hold), up + T.proof);
  }
  if (v.kind === 'me') return 0;
  if (v.kind === 'card') return fast ? 0.8 + v.items.length * 0.42 : (1.2 + v.items.length * 0.5) * T.hold;
  // slow means time to read: the more lines of code, the longer they stay
  if (T === TEMPO.slow && v.kind === 'diff') return Math.min(16, 3.4 + s.rows.filter((row) => row.k !== ' ').length * 0.55);
  if (T === TEMPO.slow && v.kind === 'code') return Math.min(16, 3.4 + s.rows.length * 0.4);
  return (LEAST[v.kind] ?? 2.4) * T.hold;
}

/** Where the presenter is while v is on: beside a panel or a slide, under the title, or alone. */
function modeOf(v, title) {
  if (v.kind === 'slide' || v.kind === 'focus') return 'slide';
  if (v.panel) return 'panel';
  return v.kind === 'card' || (v.i === 0 && title) ? 'title' : 'solo';
}

/** Gives every spoken line and every scene its time. Returns the beats; the scenes get a and b. */
function placeBeats({ title, beats }, vis, voices, T) {
  const out = [],
    spoken = (b) => voices[b.voice]?.dur ?? 0;
  let t = 0;
  // a title needs the presenter: give it a moment of its own when the script starts with something else
  if (title && beats[0].visual !== 0) {
    vis[0].a = 0;
    vis[0].b = t = T.alone;
    out.push({ a: 0, b: T.alone, sa: 0, line: 0, text: '', mode: 'title', vis: 0, hello: true });
  }
  for (const v of vis) {
    const mine = beats.filter((b) => b.visual === v.i);
    if (!mine.length) continue;
    const start = (v.a = t);
    if (isRun(v)) v.times = runTimes(v.shot, T.scene + spoken(mine[0]) - 0.3, T);
    mine.forEach((b, k) => {
      const first = !out.length,
        carriesOn = v.kind === 'then' || v.kind === 'focus',
        breath = first ? T.open : k ? T.line : carriesOn ? T.then : T.scene,
        endsScene = k === mine.length - 1 && vis[v.i + 1]?.kind !== 'focus',
        voice = voices[b.voice],
        a = t;
      let sa = a + breath;
      // the words may start early, but the number itself is only said once its result is on screen
      if (b.quotes != null && v.times) sa = Math.max(sa, start + v.times.doneAt - 0.1 - (voice?.words?.[b.quotes]?.a ?? 0));
      t = sa + spoken(b) + (endsScene ? T.stop : T.rest);
      out.push({
        a,
        b: t,
        sa,
        line: b.line,
        text: b.text,
        ask: /\?["')]*$/.test(b.text || ''),
        mode: modeOf(v, title),
        vis: v.i,
        hello: first && (!v.panel || v.kind === 'slide'),
        phones: voice?.phones,
        words: voice?.words,
        level: voice && Array.from(levels(voice.pcm, RATE), (x) => Math.round(x * 100) / 100),
        voice: b.voice,
      });
    });
    const last = out.at(-1),
      short = leastTime(v, T) - (t - start);
    if (short > 0) last.b = t += short;
    v.b = t;
    if (v.kind === 'compare') {
      // "It was broken. Now it is fixed.": the picture changes on the last sentence
      const words = last.words || [],
        k = words.findLastIndex((x, i) => i < words.length - 1 && /[.!?…]/.test(x.end || ''));
      if (k >= 0 || mine.length > 1) v.wipeAt = last.sa + (k >= 0 ? words[k + 1].a : 0) - v.a - 0.3;
      const stay = v.a + (v.wipeAt ?? 0) + 2.6 * T.hold; // time to look at the new one
      if (v.wipeAt && t < stay) v.b = last.b = t = stay;
    }
  }
  return out;
}

/** Fills in a terminal scene. Returns the stamp with its result. */
function terminal(v, T) {
  const { cmd, code, seconds, lines, passed, failed } = v.shot,
    { typeT, outAt, outT, doneAt } = v.times,
    ok = code === 0,
    end = Math.max(0.01, lines.at(-1)?.[0] ?? 1);
  delete v.times;
  Object.assign(v, { cmd, code, seconds, typeT, outAt, doneAt, head: 'Terminal' });
  v.lines = lines.slice(-400).map(([at, text]) => [at, text, (at / end) * outT]);
  let text = ok ? 'It works' : 'It fails';
  if (passed != null && ok) text = `${passed} passed`;
  else if (failed) text = `${failed} failed`;
  return {
    t: v.a + doneAt + 0.12,
    big: true,
    ok,
    text,
    until: Math.min(v.b - (T === TEMPO.fast ? 0.1 : 0.25), v.a + doneAt + 2.6),
  };
}

const quoted = (e) =>
  /^[#.[]|^css=|>>/.test(e.text) ? 'it is on the page' : `“${e.text.length > 34 ? e.text.slice(0, 33) + '…' : e.text}”`;

/** Fills in a scene with a recorded page: its pace, clicks, outlines and camera. Returns a stamp for each check. */
function recording(v, before, after, T) {
  const s = v.shot,
    fast = T === TEMPO.fast,
    length = v.b - v.a,
    events = eventsOf(s),
    checks = checksOf(s),
    lead = leadOf(v, T);
  let room = length - (v.kind === 'then' ? 0.3 : 0.6) - 0.35,
    p = paceShot(s, room, T);
  // filling the scene must not make the last check late
  while (checks.length && room > 0.5 && p.rate < p.top && labels(checks, p.map, lead, T.read).at(-1) + T.proof > length + 0.001)
    p = paceShot(s, (room *= 0.95), T);
  v.map = p.map.map(([a, b]) => [a + lead, b]);
  const at = (ct) => playTime(v.map, ct),
    up = labels(checks, p.map, lead, T.read);
  Object.assign(v, {
    frames: s.frames,
    vw: s.vw,
    vh: s.vh,
    head: s.head,
    cursor: s.cursor,
    moves: s.moves || [],
    continues: v.kind === 'then',
    continued: after?.kind === 'then',
  });
  v.clicks = events.filter((e) => e.k === 'click').map((e) => ({ t: at(e.t), at: e.at }));

  // a check is outlined together with its label, unless the page has moved on by then
  const movesOn = (e) => {
      const next = events.find((x) => x.t > e.t && !['move', 'see', 'not'].includes(x.k));
      return next ? at(next.t) : length;
    },
    outlined = (e) => {
      const t = up[checks.indexOf(e)] - 0.15;
      return t + 0.6 < movesOn(e) ? t : at(e.t);
    };
  v.marks = events.filter((e) => e.k === 'see' && e.box).map((e) => ({ t: outlined(e), end: movesOn(e), box: e.box }));

  // move the camera in on what is being touched or checked, and back out when it is quiet
  const from = before?.zoom?.at(-1);
  v.zoom = v.continues && from ? [{ ...from, t: -9 }] : [];
  for (const e of events) {
    if (!e.box) continue;
    const [left, top, width, height] = e.box,
      check = e.k === 'see',
      closest = Math.min((s.vw * 0.5) / Math.max(1, width), (s.vh * 0.42) / Math.max(1, height)),
      last = v.zoom.at(-1),
      to = {
        t: Math.max(0, last?.t ?? 0, check ? outlined(e) - 0.1 : at(e.t) - 0.55),
        z: check ? clamp(closest, 1, 1.42) : 1, // a click can change anything on the page, so all of its width stays in view
        x: left + width / 2,
        y: top + height / 2,
      };
    const same = last && Math.abs(last.z - to.z) < 0.2 && Math.hypot(last.x - to.x, last.y - to.y) < s.vw * 0.12;
    if (!same) v.zoom.push(to);
  }
  const quiet = Math.max(v.map.at(-1)[0] + 0.2, (up.at(-1) ?? 0) + (fast ? 0.6 : 1.2));
  if (!v.continued && v.zoom.length && length - quiet > 1.2 && v.zoom.at(-1).z > 1)
    v.zoom.push({ t: quiet + 0.5, z: 1, x: s.vw / 2, y: v.zoom.at(-1).y });

  return checks.map((e, i) => {
    const t = v.a + up[i],
      scroll = events.find((x) => x.t > e.t && x.k === 'scroll');
    return {
      t,
      ok: true,
      text: e.k === 'see' ? `Checked: ${quoted(e)}` : `Checked: no ${quoted(e)}`,
      high: !!e.box && e.box[1] + e.box[3] > s.vh * 0.8,
      until: Math.min(
        v.b - (fast ? 0.1 : 0.15),
        up[i + 1] ? v.a + up[i + 1] - 0.02 : t + 2.6 * Math.max(1, T.hold),
        scroll ? Math.max(t + 1.4, v.a + at(scroll.t) + 0.3) : Infinity,
      ),
    };
  });
}

/** Where the big captions of a fast film go: the middle of the text, and half its height. */
const CAPTIONS = {
  tall: {
    slide: { cy: 850, ch: 100, cx: 540 },
    panel: { cy: 1090, ch: 100, cx: 540 },
    title: { cy: 1650, ch: 100, cx: 540 },
    solo: { cy: 1500, ch: 100, cx: 540 },
  },
  wide: {
    slide: { cy: 992, ch: 84, cx: 1104 },
    panel: { cy: 962, ch: 84, cx: 1292 },
    title: { cy: 962, ch: 84, cx: 1390 },
    solo: { cy: 962, ch: 84, cx: 960 },
  },
};

export function buildTimeline(script, voices, shots) {
  const { title, cfg, visuals } = script,
    tempo = cfg.tempo ?? 'balanced',
    T = TEMPO[tempo],
    size = cfg.size === 'tall' ? 'tall' : 'wide',
    [w, h] = size === 'tall' ? [1080, 1920] : [1920, 1080];
  const vis = visuals.map((v, i) => ({ ...v, i, shot: shots[i], panel: !['me', 'card'].includes(v.kind) })),
    beats = placeBeats(script, vis, voices, T),
    last = beats.at(-1);
  last.b += 0.1;
  last.end = true;
  const dur = Math.ceil((last.b + T.close) * cfg.fps) / cfg.fps,
    used = vis.filter((v) => v.a != null);
  used.at(-1).b = dur;

  const stamps = [];
  used.forEach((v, k) => {
    if (!v.shot) return;
    if (isRun(v)) stamps.push(terminal(v, T));
    else if (v.shot.seg) stamps.push(...recording(v, used[k - 1], used[k + 1], T));
    else Object.assign(v, v.shot, { a: v.a, b: v.b }, v.kind === 'focus' && { continues: true });
    delete v.shot;
  });
  if (tempo === 'fast') for (const b of beats) Object.assign(b, CAPTIONS[size][b.mode]);
  return {
    w,
    h,
    fps: cfg.fps,
    dur,
    // for encoders without constant quality. Drawn rich, then packed: slides hardly move, but each change is a whole new picture
    ...(used.some((v) => v.kind === 'slide') && { rate: 10e6, deck: true }),
    tempo,
    title,
    look: cfg.lookData,
    set: cfg.set,
    beats,
    visuals: used,
    stamps: stamps.filter((s) => s.until - s.t > 0.3),
    allGood: !stamps.some((s) => !s.ok && s.t > stamps.at(-1).t - 0.01),
  };
}

/** Twice the samples, with a windowed-sinc filter. */
function doubleRate(sound) {
  const TAPS = 24,
    filter = Array.from({ length: TAPS }, (_, i) => {
      const x = i - TAPS / 2 + 0.5;
      return (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS / 2)));
    }),
    out = new Float32Array(sound.length * 2);
  for (let i = 0; i < sound.length; i++) {
    out[2 * i] = sound[i];
    let between = 0;
    for (let k = 0; k < TAPS; k++) {
      const j = i + k - TAPS / 2 + 1;
      if (j >= 0 && j < sound.length) between += sound[j] * filter[k];
    }
    out[2 * i + 1] = between;
  }
  return out;
}
const softClip = (x) => {
  const loud = Math.abs(x);
  return loud < 0.7 ? x : Math.sign(x) * (0.7 + 0.25 * Math.tanh((loud - 0.7) / 0.25));
};

/** The narration as one 48 kHz track, evenly loud. */
export function mixVoice(tl, voices) {
  const out = new Float32Array(Math.ceil(tl.dur * RATE)),
    joined = new Float32Array(voices.reduce((n, v) => n + v.pcm.length, 0));
  let end = 0;
  for (const { pcm } of voices) {
    joined.set(pcm, end);
    end += pcm.length;
  }
  const gain = joined.length ? 10 ** ((-17.5 - speechLevel(joined)) / 20) : 1;
  for (const b of tl.beats) {
    if (b.voice == null) continue;
    const { pcm } = voices[b.voice],
      from = Math.round(b.sa * RATE);
    for (let i = 0; i < pcm.length && from + i < out.length; i++) out[from + i] = softClip(pcm[i] * gain);
  }
  return doubleRate(out);
}
