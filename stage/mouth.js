// Phoneme timings -> mouth shape at any moment. Pure and deterministic, so it can be tested without a renderer.
//
// Each sound pulls the mouth toward a target. Neighbours blend by distance (coarticulation), so the mouth
// is already rounding for "oo" while it finishes the consonant before it. Lips closing for M, B and P is not
// blended: it always happens in full, because a missed closure is what makes lipsync look fake.
import { smooth } from './util.js';

//        jaw   wide  tongue  pull (how strongly this sound owns the mouth)
const S = {
  ɑ: [0.92, 0.02, 0, 1],
  æ: [0.82, 0.45, 0, 1],
  ʌ: [0.62, 0.05, 0, 0.9],
  ə: [0.36, 0, 0, 0.55],
  ɔ: [0.72, -0.5, 0, 1],
  ɛ: [0.62, 0.35, 0, 0.95],
  ɪ: [0.36, 0.42, 0, 0.85],
  i: [0.26, 0.85, 0, 1],
  ʊ: [0.36, -0.62, 0, 0.95],
  u: [0.26, -1, 0, 1.1],
  ɜ: [0.42, -0.3, 0, 0.9],
  ᵻ: [0.3, 0.35, 0, 0.7],
  ᵊ: [0.22, 0, 0, 0.35],
  a: [0.85, 0.15, 0, 1],
  ɒ: [0.8, -0.35, 0, 1],
  e: [0.5, 0.45, 0, 0.95],
  o: [0.55, -0.7, 0, 1],
  t: [0.16, 0.15, 0.8, 0.5],
  d: [0.18, 0.12, 0.8, 0.5],
  n: [0.18, 0.1, 0.85, 0.5],
  l: [0.3, 0.1, 1, 0.6],
  T: [0.2, 0.1, 0.8, 0.4],
  s: [0.07, 0.4, 0.3, 0.75],
  z: [0.08, 0.36, 0.3, 0.75],
  θ: [0.2, 0.1, 1, 0.8],
  ð: [0.2, 0.08, 1, 0.6],
  ʃ: [0.15, -0.55, 0.2, 0.9],
  ʒ: [0.15, -0.5, 0.2, 0.9],
  ʧ: [0.14, -0.5, 0.3, 0.9],
  ʤ: [0.15, -0.45, 0.3, 0.85],
  k: [0.26, 0, 0, 0.3],
  ɡ: [0.26, 0, 0, 0.3],
  ŋ: [0.22, 0.05, 0, 0.3],
  h: [0.4, 0, 0, 0.15],
  ɹ: [0.2, -0.45, 0.1, 0.7],
  w: [0.12, -1, 0, 1],
  j: [0.18, 0.5, 0, 0.6],
  p: [0.05, 0, 0, 0.5],
  b: [0.05, 0, 0, 0.5],
  m: [0.05, 0, 0, 0.5],
  f: [0.14, 0.12, 0, 0.8],
  v: [0.14, 0.1, 0, 0.8],
  ' ': [0, 0, 0, 0.5],
};
const GLIDE = { A: ['ɛ', 'i'], I: ['ɑ', 'ɪ'], O: ['ɔ', 'u'], W: ['ɑ', 'u'], Y: ['ɔ', 'i'], Q: ['ə', 'u'] };
export const CLOSED = new Set(['p', 'b', 'm']);
const LIP_TEETH = new Set(['f', 'v']);
const LEAD = 0.035; // lips move slightly before the sound, as real ones do

export const SHUT = { jaw: 0, wide: 0, press: 0, fv: 0, tongue: 0 };

/** Phonemes -> sounds in time order: { sound, a, b, stressed }. Diphthongs become two. */
export function compile(phones) {
  const sounds = [];
  for (const { p, a, b, s } of phones) {
    const stressed = s === 2,
      glide = GLIDE[p];
    if (glide) {
      const turn = a + (b - a) * 0.52;
      sounds.push({ sound: glide[0], a, b: turn, stressed }, { sound: glide[1], a: turn, b, stressed });
    } else sounds.push({ sound: S[p] ? p : ' ', a, b, stressed });
  }
  return sounds;
}

/** The first sound that is not over yet at time t. */
function firstAfter(sounds, t) {
  let lo = 0,
    hi = sounds.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sounds[mid].b < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Mouth at time t. `level` is 0..1 loudness at t: louder speech opens the jaw more. */
export function mouthAt(sounds, t, level) {
  t += LEAD;
  let total = 0.02,
    jaw = 0,
    wide = 0,
    tongue = 0,
    press = 0,
    fv = 0;
  // only sounds close by matter
  for (let i = firstAfter(sounds, t - 0.25); i < sounds.length && sounds[i].a < t + 0.25; i++) {
    const { sound, a, b, stressed } = sounds[i],
      [soundJaw, soundWide, soundTongue, pull] = S[sound],
      distance = t < a ? a - t : t > b ? t - b : 0,
      reach = sound === ' ' || pull >= 0.85 ? 0.05 : 0.034,
      weight = pull * Math.exp(-Math.pow(distance / reach, 1.6));
    total += weight;
    jaw += soundJaw * (stressed ? 1.12 : 1) * weight;
    wide += soundWide * weight;
    tongue += soundTongue * weight;
    if (CLOSED.has(sound) || LIP_TEETH.has(sound)) {
      // hold the closure for at least 70 ms, so it shows at 30 fps
      const middle = (a + b) / 2,
        half = Math.max(0.035, (b - a) / 2 - 0.01),
        closed = 1 - smooth((Math.abs(t - middle) - half) / 0.04);
      if (CLOSED.has(sound)) press = Math.max(press, closed);
      else fv = Math.max(fv, closed);
    }
  }
  jaw = (jaw / total) * (0.72 + 0.5 * level);
  wide /= total;
  tongue /= total;
  return { jaw: Math.min(1, jaw * (1 - press)), wide: wide * (1 - press * 0.6), press, fv: fv * (1 - press), tongue };
}

/** Loudness per 10 ms, 0..1 against the line's own loud parts. */
export function levels(pcm, rate) {
  const hop = (rate / 100) | 0,
    raw = new Float32Array(Math.ceil(pcm.length / hop));
  for (let i = 0; i < raw.length; i++) {
    let energy = 0;
    for (let k = i * hop; k < Math.min(pcm.length, i * hop + hop); k++) energy += pcm[k] * pcm[k];
    raw[i] = Math.sqrt(energy / hop);
  }
  const loud = [...raw].sort((a, b) => a - b)[Math.floor(raw.length * 0.92)] || 1;
  return raw.map((_, i) => {
    const near = raw.subarray(Math.max(0, i - 3), i + 4);
    return Math.min(1, near.reduce((a, b) => a + b, 0) / near.length / loud);
  });
}
