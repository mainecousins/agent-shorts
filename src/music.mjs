// Background music, composed in code for one film. The beat is bent a little so that every new scene starts on it,
// a passing test brings the harmony home, and the last chord comes right after the last word. Everything is in G,
// because the edit's own chimes are G, B and D.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { clamp, rng, smooth } from '../stage/util.js';

export const RATE = 48000;
const CHORDS = {
  // bass, held notes, melody notes (MIDI)
  G: [43, [55, 62, 67, 71], [67, 71, 74, 79]],
  D: [42, [57, 62, 66, 69], [66, 69, 74, 78]],
  Em: [40, [55, 59, 62, 64], [67, 71, 76, 79]],
  C: [36, [55, 60, 62, 64], [67, 72, 76, 79]],
  Am: [45, [57, 60, 64, 67], [69, 72, 76, 81]],
  Dsus: [38, [57, 62, 67, 69], [67, 69, 74, 79]],
};
const SONGS = [
  ['G', 'D', 'Em', 'C'],
  ['G', 'Em', 'C', 'D'],
  ['G', 'C', 'Em', 'D'],
  ['G', 'Am', 'C', 'D'],
];
const PATTERNS = [
    [0, 2, 1, 3, 2, 1, 3, 2],
    [0, 1, 2, 3, 1, 2, 3, 1],
    [2, 0, 3, 1, 2, 3, 0, 1],
  ],
  REST = [[3, 6], [2, 7], [5]];
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

// near: seconds between moments. gap, under: loudness between and under the words, in dBFS. The voice is at -17.5
const STYLE = {
  slow: { bpm: [72, 88], near: 0.8, gap: -29, under: -41 },
  balanced: { bpm: [92, 112], near: 0.8, gap: -28, under: -40 },
  fast: { bpm: [124, 144], near: 0.45, gap: -24, under: -37 },
};
/** When a line is heard, from its first word to its last. Null when nothing is said. */
function spoken({ sa, words, level }) {
  if (words?.length) return [sa + words[0].a, sa + words.at(-1).b];
  return level?.length ? [sa, sa + level.length / 100] : null;
}
/** Moments the music must meet. Hard ones are new scenes and the end; soft ones (a result, a picture changing) only when they fit. */
function moments(tl) {
  const said = spoken(tl.beats.at(-1))?.[1];
  const cuts = tl.visuals.filter((v) => v.a > 0.01 && !v.continues).map((v) => ({ t: v.a, hard: true, cut: true })),
    from = cuts.at(-1)?.t ?? 0;
  // much to see after the last word: the music plays on until just before the end
  const quiet = said == null || tl.dur - said > 3.2;
  const end = {
    t: clamp((quiet ? tl.dur - 1.7 : said) + 0.16, Math.min(from + 0.6, tl.dur - 0.5), Math.max(from + 0.3, tl.dur - 0.8)),
    hard: true,
    end: true,
  };
  const soft = [
    ...tl.stamps.filter((s) => s.big).map((s) => ({ t: s.t, ok: s.ok, stamp: true })),
    ...tl.visuals.flatMap((v) =>
      v.kind === 'compare' && v.wipeAt ? [{ t: v.a + v.wipeAt + 0.4 }] : v.continues ? [{ t: v.a }] : [],
    ),
  ];
  const out = [{ t: 0, hard: true, cut: true }, ...cuts, end];
  for (const s of soft)
    if (s.t < end.t && out.every((o) => Math.abs(o.t - s.t) > STYLE[tl.tempo ?? 'balanced'].near)) out.push(s);
  return out.sort((a, b) => a.t - b.t);
}

/** What it costs when a moment lands `mod` sixteenths into a bar. Scenes go on whole beats, best of all whole bars; a result may come in between. */
function offBeat(mod, hard) {
  if (!hard) return mod % 4 === 0 ? 0 : mod % 2 === 0 ? 0.3 : 0.8;
  if (mod % 4) return 1e3;
  if (mod === 0) return 0;
  return mod === 8 ? 0.3 : 0.7;
}
/** How many quarter beats lie between the moments, so the tempo stays as even as it can. */
function count(list, bpm) {
  let states = new Map([['0', { cost: 0, mod: 0, rate: null, n: [] }]]);
  for (let i = 1; i < list.length; i++) {
    const len = list[i].t - list[i - 1].t,
      ideal = Math.round((len * bpm) / 15),
      next = new Map();
    for (const s of states.values())
      for (let n = Math.max(1, ideal - 5); n <= Math.max(1, ideal + 5); n++) {
        const rate = (n * 15) / len,
          mod = (s.mod + n) % 16,
          off = Math.log(rate / bpm) / 0.05;
        let cost = s.cost + off * off * clamp(len / 4, 0.5, 2);
        if (s.rate) cost += 0.5 * (Math.log(rate / s.rate) / 0.05) ** 2;
        cost += offBeat(mod, list[i].hard);
        const m = list[i].hard ? 0 : mod,
          key = `${m} ${n}`;
        if (!(next.get(key)?.cost <= cost)) next.set(key, { cost, mod: m, rate, n: [...s.n, n] });
      }
    states = next;
  }
  return [...states.values()].reduce((a, b) => (b.cost < a.cost ? b : a));
}

/** Beat number -> seconds: smooth, always rising, and exact at every moment. */
function clockOf(x, y) {
  const n = x.length,
    s = x.slice(1).map((v, i) => (y[i + 1] - y[i]) / (v - x[i])),
    d = x.map((_, i) => (i === 0 ? s[0] : i === n - 1 ? s.at(-1) : (2 * s[i - 1] * s[i]) / (s[i - 1] + s[i])));
  return (b) => {
    let i = x.findIndex((v) => b <= v) - 1;
    if (i === -2) return y.at(-1) + (b - x.at(-1)) * s.at(-1);
    i = Math.max(0, i);
    const h = x[i + 1] - x[i],
      u = (b - x[i]) / h,
      w = 1 - u;
    return y[i] * w * w * (1 + 2 * u) + y[i + 1] * u * u * (3 - 2 * u) + h * u * w * (w * d[i] - u * d[i + 1]);
  };
}

/** The tempo that meets the moments best. One that would push it around is given up, the scenes come first. */
function fitTempo(list, { bpm: [slowest, fastest] }) {
  for (;;) {
    let fit, bpm;
    for (let b = slowest; b <= fastest; b += 2) {
      const f = count(list, b);
      if (!fit || f.cost < fit.cost) {
        fit = f;
        bpm = b;
      }
    }
    const bend = fit.n.map((n, i) => Math.abs(Math.log((n * 15) / (list[i + 1].t - list[i].t) / bpm))),
      pushed = list.map((m, i) => (m.hard ? 0 : Math.max(bend[i - 1], bend[i]))),
      worst = pushed.indexOf(Math.max(...pushed));
    if (pushed[worst] < 0.08) return { list, steps: fit.n, bpm };
    list = list.filter((_, i) => i !== worst);
  }
}

/** Where someone is speaking. Short breaths in between do not bring the music up. */
function talking(beats) {
  const out = [];
  for (const beat of beats) {
    const said = spoken(beat);
    if (!said) continue;
    if (out.length && said[0] - out.at(-1)[1] < 0.75) out.at(-1)[1] = said[1];
    else out.push(said);
  }
  return out;
}

/** The whole piece as notes with times, from a timeline. Same film, same music. */
export function score(tl) {
  let seed = 7;
  for (const c of `${tl.title}|${tl.beats.map((b) => b.text).join('|')}`)
    seed = Math.imul(seed ^ c.codePointAt(0), 16777619) >>> 0;
  const r = rng(seed),
    song = SONGS[Math.floor(r() * SONGS.length)],
    tune = Math.floor(r() * PATTERNS.length),
    pattern = PATTERNS[tune],
    rest = REST[tune];
  const style = STYLE[tl.tempo ?? 'balanced'],
    fast = tl.tempo === 'fast',
    slow = tl.tempo === 'slow';
  const { list, steps, bpm } = fitTempo(moments(tl), style);
  let b = 0;
  list.forEach((m, i) => {
    m.b = i ? (b += steps[i - 1] / 4) : 0;
  });
  const at = clockOf(
      list.map((m) => m.b),
      list.map((m) => m.t),
    ),
    endB = list.at(-1).b,
    notes = [],
    add = (kind, beat, v, o = {}) => {
      const t = at(beat);
      if (t < tl.dur - 0.05) notes.push({ kind, t, v, ...o });
    };

  // a result that is not on the beat still changes the harmony, at its own moment
  const beatAt = (t) => {
      let a = 0,
        z = endB;
      for (let i = 0; i < 40; i++) {
        const m = (a + z) / 2;
        if (at(m) < t) a = m;
        else z = m;
      }
      return a;
    },
    big = tl.stamps.filter((s) => s.big),
    late = big
      .filter((s) => s.t < list.at(-1).t - 0.05 && !list.some((m) => m.stamp && m.t === s.t))
      .map((s) => ({ ok: s.ok, b: beatAt(s.t) })),
    sad = big.length && !big.at(-1).ok && list.at(-1).t - big.at(-1).t < 2;

  // chords: a new one with each scene, then every bar. A result decides its own: home when it passed, minor when it failed
  const bars = [],
    cuts = list.filter((m) => m.cut),
    turns = [...list.filter((m) => m.stamp), ...late];
  let step = 0;
  cuts.forEach((c, i) => {
    const to = cuts[i + 1]?.b ?? endB,
      { kind } = tl.visuals.filter((x) => x.a <= c.t + 0.01).at(-1),
      level = fast ? 3 : kind === 'me' ? 1 : kind === 'card' || kind === 'slide' || kind === 'focus' || slow ? 2 : 3,
      stamp = turns.find((m) => m.b > c.b && m.b < to);
    let p = c.b;
    const put = (n, chord, lv, o) => {
      bars.push({ b: p, n, chord, level: lv, from: c.b, ...o });
      p += n;
    };
    const run = (until, lv) => {
      while (until - p > 0.01) {
        const left = until - p;
        put(left < 5 ? left : left < 6 ? 3 : 4, song[step++ % 4], lv);
      }
    };
    if (i) step = Math.max(1, step); // only the start and good news are at home
    if (stamp) {
      // the terminal is working: hold back, then let go with the result
      while (stamp.b - p > 5) put(4, 'C', 2);
      put(stamp.b - p, 'Dsus', 2, { build: true });
      const left = to - p;
      put(left < 5 ? left : 4 - ((p - c.b) % 1), stamp.ok ? 'G' : 'Em', stamp.ok ? (slow ? 2 : 4) : fast ? 3 : 2, { hit: true });
      step = 1;
      run(to, slow ? 2 : 3);
    } else if (i === cuts.length - 1 && to - p >= 3) {
      run(to - 2, level);
      put(2, 'D', level);
    } else run(to, level);
    if (i) bars.find((x) => x.b === c.b).cut = true;
  });
  for (const x of bars) {
    const [bass, held, high] = CHORDS[x.chord],
      lv = x.level,
      t0 = at(x.b),
      t1 = at(x.b + x.n),
      strong = x.cut || x.hit;
    held.forEach((m, i) => notes.push({ kind: 'pad', t: t0, len: t1 - t0, f: hz(m), v: 0.5, pan: (i - 1.5) * 0.5, bright: lv }));
    const low = (b, v, len, up = 0) => add('bass', b, v, { f: hz(bass + up), len: at(Math.min(x.b + x.n, b + len)) - at(b) });
    low(x.b, 1, lv > 2 ? 1.5 : 2);
    if (strong) {
      high.forEach((m, i) => add('pluck', x.b + i * 0.06, 0.85, { f: hz(m), pan: (i - 1.5) * 0.4 }));
      add('air', x.b, x.hit ? 1 : 0.7);
    }
    // the groove keeps to the beats of its scene, also when a chord comes in between them
    const first = Math.ceil((x.b - x.from) * 4 - 0.01),
      last = (x.b + x.n - x.from) * 4 - 0.01;
    for (let q = first; q < last; q++) {
      const b = x.from + q / 4,
        since = b - x.b,
        slot = (q / 2) % 8;
      if (q % 2 === 0 && !(strong && since < 0.3) && (lv === 1 || slow ? slot % 2 === 0 : fast || !rest.includes(slot)))
        add('pluck', b, (slot % 4 === 0 ? 0.62 : 0.42) * (0.88 + r() * 0.24), {
          f: hz(high[pattern[slot]] + (lv > 3 && slot % 4 === 3 ? 12 : 0)),
          pan: r() * 1.2 - 0.6,
        });
      if (q % 8 === 0 && since > 0.9) low(b, 0.75, lv > 2 ? 1.5 : 2);
      if (lv > 2 && q % 16 === 6 && since > 0.4) low(b, 0.5, 0.4, 12);
      if (lv < 2) continue;
      if (slow) {
        if (q % 16 === 0) add('kick', b, 0.55);
        if (x.build && q % 2 === 0) add('shake', b, 0.3, { pan: 0.3 });
        continue;
      }
      if (fast && q % 4 === 2) low(b, 0.6, 0.3, 12);
      if (q % (fast ? 4 : 8) === 0) add('kick', b, q % 16 ? 0.8 : 1);
      if (q % 8 === 4 && lv > 2) add('snap', b, 0.8);
      if (x.build || fast || lv > 3 || q % 2 === 0)
        add('shake', b, (q % 4 === 2 ? 0.8 : 0.4) * (x.build ? 0.4 + (0.8 * since) / x.n : 1) * (0.85 + r() * 0.3), { pan: 0.3 });
    }
  }
  const [bass, held, high] = CHORDS[sad ? 'Em' : 'G'],
    t = list.at(-1).t,
    len = tl.dur - t; // the last chord rings out
  held.forEach((m, i) => notes.push({ kind: 'pad', t, len, f: hz(m), v: 0.36, pan: (i - 1.5) * 0.5, bright: 2 }));
  notes.push({ kind: 'bass', t, v: 0.7, f: hz(bass), len: Math.min(1.2, len) });
  [...high, 83].forEach((m, i) => notes.push({ kind: 'pluck', t: t + i * 0.045, v: 0.6, f: hz(m), pan: (i - 2) * 0.3 }));
  notes.push({ kind: 'air', t, v: 0.5 });

  const beats = [];
  for (let k = 0; k <= endB + 1e-6; k++) beats.push(at(k));
  return {
    dur: tl.dur,
    gap: style.gap,
    under: style.under,
    bpm,
    beats,
    bars: bars.map(({ b, n, chord, level }) => ({ t: at(b), n, chord, level })),
    moments: list,
    notes: notes.filter((x) => x.t < tl.dur).sort((p, q) => p.t - q.t),
    talk: talking(tl.beats),
  };
}

/** A small room: four echoes per side that feed themselves, then two that blur. */
function addRoom(L, R, send) {
  for (const [buf, off] of [
    [L, 0],
    [R, 23],
  ]) {
    const wet = new Float32Array(send.length);
    for (const d0 of [1687, 1601, 2053, 2251]) {
      const d = d0 + off,
        m = new Float32Array(d);
      let p = 0,
        low = 0;
      for (let i = 0; i < send.length; i++) {
        const y = m[p];
        low += 0.55 * (y - low);
        m[p] = send[i] + low * 0.8;
        if (++p === d) p = 0;
        wet[i] += y * 0.2;
      }
    }
    for (const d0 of [556, 225]) {
      const d = d0 + off,
        m = new Float32Array(d);
      let p = 0;
      for (let i = 0; i < send.length; i++) {
        const y = m[p],
          x = wet[i];
        m[p] = x + y * 0.5;
        wet[i] = y - x * 0.5;
        if (++p === d) p = 0;
      }
    }
    for (let i = 0; i < send.length; i++) buf[i] += wet[i] * 0.7;
  }
}
/** How loud it is in dB, judged as ears do it: without the lowest notes, by its louder moments. */
function loudness(L, R) {
  const a = 1 - Math.exp((-2 * Math.PI * 180) / RATE),
    size = RATE * 0.4,
    parts = [];
  let low = 0,
    energy = 0;
  for (let i = 0; i < L.length; i++) {
    const x = (L[i] + R[i]) / 2;
    low += a * (x - low);
    energy += (x - low) ** 2;
    if ((i + 1) % size === 0) {
      parts.push(energy / size);
      energy = 0;
    }
  }
  parts.sort((p, q) => q - p);
  const top = parts.slice(0, Math.max(1, Math.ceil(parts.length / 2)));
  return 10 * Math.log10(top.reduce((p, q) => p + q, 1e-12) / Math.max(1, top.length));
}

/** Notes -> stereo sound at 48 kHz, already quiet under the voice. */
export function render({ dur, notes, talk, gap, under }) {
  const N = Math.ceil(dur * RATE),
    L = new Float32Array(N),
    R = new Float32Array(N),
    S = new Float32Array(N), // feeds the room
    r = rng(5);
  /** One sine that fades in over a and dies away: v e^(-t/tau) */
  const sine = (t, f, v, tau, len, pan, send, a = 0.003, slide = 0) => {
    const i0 = Math.max(0, Math.round(t * RATE)),
      n = Math.min(N - i0, Math.round(len * RATE)),
      l = v * Math.sqrt((1 - pan) / 2),
      q = v * Math.sqrt((1 + pan) / 2),
      k = Math.exp(-1 / (tau * RATE)),
      up = a * RATE,
      down = Math.min(n * 0.5, 0.03 * RATE);
    let e = 1,
      ph = 0;
    const w = (2 * Math.PI * f) / RATE;
    for (let i = 0; i < n; i++) {
      ph += slide ? w * (1 + slide * Math.exp(-i / (0.022 * RATE))) : w;
      const s = Math.sin(ph) * e * (i < up ? i / up : 1) * (i > n - down ? (n - i) / down : 1);
      e *= k;
      L[i0 + i] += s * l;
      R[i0 + i] += s * q;
      S[i0 + i] += s * v * send;
    }
  };
  /** Noise between two frequencies that dies away. */
  const hiss = (t, v, tau, len, pan, send, low, high) => {
    const i0 = Math.round(t * RATE),
      n = Math.min(N - i0, Math.round(len * RATE)),
      k = Math.exp(-1 / (tau * RATE)),
      a = 1 - Math.exp((-2 * Math.PI * high) / RATE),
      b = 1 - Math.exp((-2 * Math.PI * low) / RATE),
      l = v * Math.sqrt((1 - pan) / 2),
      q = v * Math.sqrt((1 + pan) / 2);
    let e = 1,
      x = 0,
      y = 0;
    for (let i = 0; i < n; i++) {
      x += a * (r() * 2 - 1 - x);
      y += b * (x - y);
      const s = (x - y) * e * Math.min(1, i / 60) * Math.min(1, (n - i) / 400);
      e *= k;
      L[i0 + i] += s * l;
      R[i0 + i] += s * q;
      S[i0 + i] += s * v * send;
    }
  };
  /** A held note: four partials, a hair apart left and right. */
  const pad = ({ t, len, f, v, pan, bright }) => {
    const i0 = Math.round(t * RATE),
      n = Math.min(N - i0, Math.round((len + 0.5) * RATE)),
      up = 0.22 * RATE,
      hold = Math.min(n, Math.round(len * RATE)),
      out = Math.max(1, n - hold);
    for (const [buf, side, tune] of [
      [L, 1 - pan * 0.5, 1.0017],
      [R, 1 + pan * 0.5, 0.9983],
    ])
      for (let h = 1; h <= 4; h++) {
        const w = (2 * Math.PI * f * h * tune) / RATE,
          c = 2 * Math.cos(w),
          g = (0.055 * v * side) / h ** (2.3 - bright * 0.2);
        let y1 = Math.sin(-w + h),
          y2 = Math.sin(-2 * w + h);
        for (let i = 0; i < n; i++) {
          const y = c * y1 - y2;
          y2 = y1;
          y1 = y;
          const s = y * g * (i < up ? i / up : 1) * (i > hold ? (n - i) / out : 1);
          buf[i0 + i] += s;
          S[i0 + i] += s * 0.25;
        }
      }
  };
  for (const n of notes) {
    if (n.kind === 'pad') pad(n);
    else if (n.kind === 'pluck') {
      sine(n.t, n.f, 0.17 * n.v, 0.32, 1.5, n.pan, 0.45);
      sine(n.t, n.f * 2, 0.035 * n.v, 0.16, 0.8, n.pan, 0.3);
      sine(n.t, n.f * 3.93, 0.045 * n.v, 0.045, 0.25, n.pan, 0.2, 0.001);
    } else if (n.kind === 'bass') {
      sine(n.t, n.f, 0.2 * n.v, 0.9, n.len, 0, 0, 0.008);
      sine(n.t, n.f * 2, 0.09 * n.v, 0.5, n.len, 0, 0, 0.008);
      sine(n.t, n.f * 3, 0.03 * n.v, 0.25, n.len, 0, 0, 0.008);
    } else if (n.kind === 'kick') {
      sine(n.t, 48, 0.34 * n.v, 0.11, 0.4, 0, 0, 0.001, 2.6);
      hiss(n.t, 0.05 * n.v, 0.006, 0.03, 0, 0, 800, 5000);
    } else if (n.kind === 'snap') {
      hiss(n.t, 0.3 * n.v, 0.035, 0.2, -0.15, 0.5, 1100, 3600);
      hiss(n.t + 0.011, 0.16 * n.v, 0.03, 0.15, 0.2, 0.5, 1300, 4200);
    } else if (n.kind === 'shake') hiss(n.t, 0.1 * n.v, 0.022, 0.1, n.pan, 0.1, 6500, 13000);
    else if (n.kind === 'air') hiss(n.t, 0.12 * n.v, 0.5, 2, 0, 0.7, 5000, 12000);
  }
  addRoom(L, R, S);
  const now = loudness(L, R);
  // one level for every film: down just before the words, back up slowly after them, and at once for the last chord
  const gainAt = (t) => {
    let d = 0;
    for (const [p, q] of talk) {
      const back = q === talk.at(-1)[1] ? 0.16 : 0.7;
      if (t > p - 0.3 && t < q + back) d = Math.max(d, Math.min(smooth((t - p + 0.3) / 0.3), 1 - smooth((t - q) / back)));
    }
    return 10 ** ((gap + (under - gap) * d - now) / 20) * smooth(t / 0.15) * smooth((dur - t) / 0.5);
  };
  const hop = 240;
  let g = gainAt(0);
  for (let i = 0; i < N; i += hop) {
    const to = gainAt((i + hop) / RATE),
      z = Math.min(hop, N - i);
    for (let k = 0; k < z; k++) {
      const v = g + ((to - g) * k) / hop;
      L[i + k] *= v;
      R[i + k] *= v;
    }
    g = to;
  }
  return [L, R];
}

/** render() on its own thread, so filming goes on meanwhile. Resolves to a stereo .wav. */
export function play(sheet) {
  return new Promise((ok, no) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { music: sheet } });
    w.once('message', (b) => ok(Buffer.from(b.buffer, b.byteOffset, b.length)));
    w.once('error', (e) => no(new Error(`music: ${e.message}`)));
    w.once('exit', (c) => no(new Error(`music stopped (${c})`)));
  });
}
export function stereo([L, R]) {
  const b = Buffer.alloc(44 + L.length * 4);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + L.length * 4, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(L.length * 4, 40);
  for (let i = 0; i < L.length; i++) {
    b.writeInt16LE(Math.round(clamp(L[i], -1, 1) * 32767), 44 + i * 4);
    b.writeInt16LE(Math.round(clamp(R[i], -1, 1) * 32767), 46 + i * 4);
  }
  return b;
}
if (!isMainThread && workerData?.music) parentPort.postMessage(stereo(render(workerData.music)));
