// Decides what the presenter does at every moment: lips from phonemes, body from stress, gaze and gestures from the edit.
import { SHUT, compile, mouthAt } from './mouth.js';
import { clamp, lerp, smooth, snap, win, rng, noise } from './util.js';

/** energy: of the gestures. move: seconds to change places. */
const TEMPO = {
  slow: { energy: 0.8, move: 0.9 },
  balanced: { energy: 1, move: 0.6 },
  fast: { energy: 1.55, move: 0.24 },
};
/** Where the presenter stands for each kind of scene: x of the middle, s size, top of the head. */
const PLACES = {
  tall: {
    slide: { x: 540, s: 262, top: 985 },
    panel: { x: 540, s: 232, top: 1225 },
    title: { x: 540, s: 330, top: 830 },
    solo: { x: 540, s: 345, top: 520 },
  },
  wide: {
    slide: { x: 170, s: 110, top: 634 },
    panel: { x: 366, s: 236, top: 196 },
    title: { x: 505, s: 294, top: 176 },
    solo: { x: 960, s: 300, top: 170 },
  },
};

const pulse = (t, at, up, down) => {
  if (t < at - up || t > at + down) return 0;
  return t < at ? smooth((t - at + up) / up) : 1 - smooth((t - at) / down);
};
const strongest = (windows, t, fadeIn, fadeOut) =>
  windows.reduce((most, [from, to]) => Math.max(most, win(t, from, to, fadeIn, fadeOut)), 0);

/** Every few seconds, never two at once, sometimes a double one. */
function planBlinks(dur, random) {
  const blinks = [];
  for (let t = 1.1; t < dur; t += 2 + random() * 2.8) {
    blinks.push(t);
    if (random() < 0.16) blinks.push(t + 0.26);
  }
  return blinks;
}
/** Stressed syllables drive nods and hands. They are kept apart, so the body stays calm. */
function planHits(beats, apart, random) {
  const hits = [];
  for (const b of beats)
    for (const p of b.phones || []) {
      const t = b.sa + p.a;
      if (p.s === 2 && t - (hits.at(-1)?.t ?? -9) > apart)
        hits.push({ t, strength: 0.55 + random() * 0.45, right: random() >= 0.5, hand: random() < 0.55 });
    }
  return hits;
}
/** Down on every beat of the music, up in between, and still when it ends. */
function bobAt(pulses, t) {
  let i = pulses.length - 1;
  while (i > 0 && pulses[i] > t) i--;
  if (i === pulses.length - 1) return -(1 - smooth((t - pulses[i]) / 0.5));
  return -Math.cos((2 * Math.PI * (t - pulses[i])) / (pulses[i + 1] - pulses[i]));
}

export function direct(tl) {
  const fast = tl.tempo === 'fast',
    tall = tl.h > tl.w,
    { energy, move } = TEMPO[tl.tempo ?? 'balanced'],
    beats = tl.beats.map((b) => ({ ...b, sounds: compile(b.phones || []) })),
    first = beats[0],
    last = beats.at(-1),
    pulses = tl.pulse || [],
    toMusic = pulses.length > 1,
    random = rng(11);
  const blinks = planBlinks(tl.dur, random),
    hits = planHits(beats, fast ? 0.3 : 0.42, random);

  const panels = tl.visuals.filter((v) => v.panel),
    from = (v) => v.a + (v.a === 0 && first.hello ? 1.9 : 0); // first the hello, then the screen
  const glances = panels.flatMap((v) => {
    const list = [[from(v) + 0.1, Math.min(v.b, from(v) + 1.5)]];
    for (let t = v.a + 4.6 + random(); t < v.b - 1.6; t += 4 + random() * 1.6) list.push([t, t + 0.95]);
    return list;
  });
  const points = panels
    .filter((v) => v.kind !== 'focus')
    .map((v) => [from(v) + 0.2, Math.min(v.b - 0.2, from(v) + 1.9, v.doneAt ? v.a + Math.max(0.9, v.doneAt - 0.35) : Infinity)]);

  const beatIndex = (t) => {
    const i = beats.findIndex((b) => t < b.b);
    return i < 0 ? beats.length - 1 : i;
  };
  const mouthOf = (b, t) => {
    const since = t - b.sa,
      level = b.level ?? [];
    if (!level.length || since <= -0.15 || since >= level.length / 100 + 0.1) return SHUT;
    return mouthAt(b.sounds, since, level[clamp(Math.floor(since * 100), 0, level.length - 1)]);
  };
  /** What the stressed syllables around t do to the head and hands. */
  const stressAt = (t) => {
    let nod = 0,
      side = 0,
      left = 0,
      right = 0;
    for (const h of hits)
      if (Math.abs(h.t - t) < 1.2) {
        nod += h.strength * pulse(t, h.t + 0.03, 0.12, 0.3);
        side += (h.right ? 1 : -1) * h.strength * pulse(t, h.t, 0.25, 0.5);
        const raise = h.hand ? h.strength * pulse(t, h.t, 0.28, 0.62) : 0;
        if (h.right) right = Math.max(right, raise);
        else left = Math.max(left, raise);
      }
    return { nod, side, left, right };
  };
  /** Glad or sorry about the results on screen, 0..1 each. */
  const moodAt = (t) => {
    let good = 0,
      bad = 0;
    for (const s of tl.stamps) {
      const w = win(t, s.t - 0.05, s.t + 1.7, 0.28, 0.45);
      if (s.ok) good = Math.max(good, w * (s.big ? 1 : 0.35));
      else bad = Math.max(bad, w);
    }
    return { good, bad };
  };

  const at = (t) => {
    const b = beats[beatIndex(t)],
      stress = stressAt(t),
      { good, bad } = moodAt(t),
      look = strongest(glances, t, 0.22, 0.3),
      pointing = strongest(points, t, 0.32, 0.4),
      hi = first.hello ? win(t, 0.3, 1.75, 0.3, 0.4) : 0,
      bye = last !== first ? win(t, last.b - 1.15, tl.dur + 1, 0.35, 0.3) : 0,
      end = smooth((t - last.b + 1.3) / 0.6),
      ask = b.ask ? win(t, b.sa, b.b, 0.3, 0.3) : 0,
      fresh = pulse(t, b.sa + 0.1, 0.2, 0.7);
    const thumb = Math.max(good > 0.5 ? good : 0, tl.allGood && last.mode === 'solo' && !last.ask ? bye : 0) * (1 - hi),
      lookX = look * (tall ? 0.12 : 0.85),
      lookY = look * (tall ? 0.8 : b.mode === 'slide' ? 0.42 : 0.12),
      driftX = noise(t * 0.5, 3) * 0.35,
      driftY = noise(t * 0.45, 5) * 0.25;
    // in a tall film the screen is above: there is nothing to point at beside the presenter, so that hand talks instead
    const point = tall ? 0 : pointing,
      beat = toMusic ? bobAt(pulses, t) * (fast ? 2.6 : energy) : 0,
      nod = stress.nod * energy,
      side = stress.side * energy,
      handL = Math.min(1, stress.left * energy),
      handR = Math.min(1, Math.max(stress.right, tall ? pointing * 0.9 : 0) * energy);
    return {
      mouth: mouthOf(b, t),
      blink: blinks.reduce((most, k) => Math.max(most, pulse(t, k, 0.07, 0.13)), 0),
      smile: clamp(0.42 + good * 0.5 + end * 0.35 + hi * 0.3 - bad * 0.5),
      wideEyes: clamp(fresh * 0.5 + good * 0.4),
      frown: bad * 0.8,
      gaze: [clamp(lookX + driftX * 0.18 * (1 - look), -1, 1), clamp(lookY + driftY * 0.15, -1, 1)],
      brow: clamp(ask * 0.7 + fresh * 0.55 + good * 0.5 + hi * 0.4 - bad * 0.3, -0.5, 1),
      head: [
        beat * -0.014 + nod * 0.085 - lookY * 0.22 - ask * 0.04 + noise(t * 0.7, 1) * 0.02,
        lookX * 0.42 + noise(t * 0.4, 2) * 0.06 + side * 0.035,
        side * 0.03 + noise(t * 0.35, 4) * 0.035 + ask * 0.06 + thumb * 0.05,
      ],
      lean: nod * 0.012 + point * 0.02,
      turn: lookX * 0.16 + noise(t * 0.3, 7) * 0.03,
      sway: noise(t * 0.33, 6) * 0.014 - point * 0.02 + side * 0.006,
      bounce:
        (toMusic ? beat * 0.011 : Math.sin(t * 1.7) * 0.008) -
        nod * 0.014 +
        good * (fast ? 0.07 : 0.03) * Math.abs(Math.sin(t * 7)),
      breath: Math.sin(t * 1.7),
      point: snap(point),
      beatL: handL * (1 - thumb) * (1 - hi),
      beatR: Math.max(handR * (1 - point), 0),
      thumb,
      lift: b.mode === 'panel' ? 0 : 1,
      wave: Math.max(hi, last.mode === 'slide' ? bye : 0),
      waveT: t * 11,
    };
  };

  const places = PLACES[tall ? 'tall' : 'wide'];
  /** Where the presenter stands at t, with a soft move between places. */
  const place = (t) => {
    const now = beatIndex(t);
    let p = places[first.mode];
    for (let k = 1; k <= now; k++) {
      const to = places[beats[k].mode];
      if (beats[k].mode === beats[k - 1].mode) {
        p = to;
        continue;
      }
      const e = k === now ? smooth((t - beats[k].a) / move) : 1;
      p = { x: lerp(p.x, to.x, e), s: lerp(p.s, to.s, e), top: lerp(p.top, to.top, e) };
    }
    return p;
  };
  return { at, place };
}
