// What a presenter can be made of. Plain data, so the page, the command and the tests can all read it.
import { rng } from './util.js';

export const DEFAULT_LOOK = {
  skin: '#ef7f55',
  hair: 'curls',
  hairColor: '#3a2144',
  outfit: '#24306b',
  trim: '#ffe9d2',
  eyes: '#2f6b5e',
  headphones: true,
  glasses: false,
};
/** What a seed picks from. Adding to these lists, or a new list, would change the character behind every seed. */
export const PICK = {
  skin: ['#ef7f55', '#f2b48c', '#8d5a3c', '#c98a5e', '#7fb7e6', '#a58be0', '#7cc99b', '#f29bb2'],
  hair: ['curls', 'swoop', 'buns', 'spikes', 'short', 'none'],
  hairColor: ['#3a2144', '#20232b', '#7a3b1e', '#d9a441', '#e8e6ef', '#c4423a', '#2b6777'],
  outfit: ['#24306b', '#1f6f5c', '#8a2f4f', '#e0a42e', '#33343d', '#5b3fa0', '#d9563b'],
  trim: ['#ffe9d2', '#ffffff', '#ffd34d', '#bfe6ff'],
  eyes: ['#2f6b5e', '#4a3222', '#2f5fae', '#6b3f8f'],
};
/** A new character from a number, the way avatar collections mix traits. */
export function lookFromSeed(seed) {
  const random = rng(seed),
    look = {};
  for (const [trait, choices] of Object.entries(PICK)) look[trait] = choices[Math.floor(random() * choices.length)];
  look.headphones = random() < 0.5;
  look.glasses = random() < 0.35;
  return look;
}

/** The voices the editor offers. */
export const VOICES = {
  af_heart: 'Heart',
  af_bella: 'Bella',
  af_nicole: 'Nicole (soft)',
  am_michael: 'Michael',
  am_fenrir: 'Fenrir',
  am_puck: 'Puck',
  bf_emma: 'Emma (British)',
  bm_george: 'George (British)',
};
