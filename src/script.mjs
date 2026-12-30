// The script format. One line of narration is one beat; a [visual] line says what is on screen from there on.
//
//   # Login fixed                                title (first line)
//   voice: am_michael                            optional settings, before the first beat
//   People got signed out for no reason.         narration, presenter only
//   [diff src/auth.js]                           now the change is on screen
//   It checked the token too early. Now it waits.
//   [run npm test]                               really runs, really shows the output
//   All {passed} tests pass.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/** Every visual with an example, which is also what a mistake answers with. */
const VISUALS = {
  me: '[me]',
  diff: '[diff src/cart.js]',
  code: '[code src/cart.js:12-30]',
  run: '[run npm test]',
  'run!': '[run! npm test]',
  web: '[web localhost:3000/cart | click Save | see Saved]',
  then: '[then click Next | see Page 2]',
  image: '[image a.png]',
  compare: '[compare before.png after.png]',
  clip: '[clip a.mp4 2-6]',
  card: '[card Next: | Test it | Ship it]',
  slide: '[slide 01.png]',
  focus: '[focus 5 50 40 30]',
};
/** Visuals that carry on from the one before them. */
const FOLLOWS = { then: 'web', focus: 'slide' };

const SETTINGS = { voice: '', speed: '1', look: '', size: '', fps: '30', server: '', music: '', tempo: '' };
const SIZE = { '16:9': ['wide'], wide: ['wide'], '9:16': ['tall'], tall: ['tall'], both: ['wide', 'tall'] };
const TEMPO = {
  slow: 'slow',
  detailed: 'slow',
  balanced: 'balanced',
  normal: 'balanced',
  fast: 'fast',
  upbeat: 'fast',
  tiktok: 'fast',
  shorts: 'fast',
  reels: 'fast',
  youtube: 'fast',
  adhd: 'fast',
  brainrot: 'fast',
};
const CHOICES = { size: SIZE, tempo: TEMPO, music: { on: true, off: false } };

export function parse(src, over) {
  const cfg = { ...SETTINGS },
    setAt = {},
    beats = [],
    visuals = [{ kind: 'me', arg: '', line: 0 }];
  let title = '',
    spokenOver = true;
  const showSilently = () => beats.push({ say: '', visual: visuals.length - 1, line: visuals.at(-1).line });

  for (const [i, raw] of src
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .entries()) {
    const line = i + 1,
      text = raw.trim();
    if (!text || text.startsWith('//')) continue;
    if (text.startsWith('# ')) {
      if (title) fail(line, 'only one "# title" is allowed');
      title = text.slice(2).trim();
      continue;
    }
    const setting = !beats.length && visuals.length === 1 && readSetting(text);
    if (setting) {
      cfg[setting.key] = setting.value;
      setAt[setting.key] = line;
    } else if (text.startsWith('[')) {
      const visual = readVisual(text, line, visuals.at(-1).kind);
      if (!spokenOver) showSilently();
      visuals.push(visual);
      spokenOver = false;
    } else {
      beats.push({ say: text, visual: visuals.length - 1, line });
      spokenOver = true;
    }
  }
  if (!spokenOver) showSilently();
  if (!beats.length) throw new Error('the script is empty: write at least one line to say');
  return { title, cfg: checkSettings(cfg, over, setAt), beats, visuals };
}

const fail = (line, msg) => {
  throw new Error(`line ${line}: ${msg}`);
};

/** "Tempo: Fast" is meant as a setting. "Music: it plays now" is something to say. */
function readSetting(text) {
  const [, name, gap, value] = text.match(/^([A-Za-z]+)(\s*):\s*(.*)$/) ?? [];
  if (!name) return null;
  const key = name.toLowerCase(),
    exact = name === key && !gap && Object.hasOwn(SETTINGS, key),
    known = Object.hasOwn(CHOICES, key) && Object.hasOwn(CHOICES[key], value.toLowerCase());
  return exact || known ? { key, value } : null;
}

function readVisual(text, line, before) {
  if (!text.endsWith(']')) fail(line, 'a [visual] must end with ] on the same line');
  const [, kind = '', arg = ''] =
    text
      .slice(1, -1)
      .trim()
      .match(/^(\S+)\s*(.*)$/) ?? [];
  if (!Object.hasOwn(VISUALS, kind)) fail(line, `unknown visual "${kind}", use one of: ${Object.values(VISUALS).join(' ')}`);
  if (kind !== 'me' && !arg) fail(line, `[${kind}] needs more, for example ${VISUALS[kind]}`);
  const lead = FOLLOWS[kind];
  if (lead && before !== lead && before !== kind)
    fail(line, `[${kind} ...] carries on from a [${lead} ...], put it right after one`);
  return { kind, arg, line };
}

/** Checked settings. What the command line says wins; null means not chosen here. */
function checkSettings(written, over, setAt) {
  const cfg = { ...written, ...over };
  const bad = (key, msg) => {
    const line = over?.[key] == null && setAt[key],
      value = String(cfg[key]);
    throw new Error(
      `${line ? `line ${line}: ` : ''}${key} ${msg}, not "${value.length > 40 ? `${value.slice(0, 40)}...` : value}"`,
    );
  };
  const number = (key, low, high) => {
    const value = Number(cfg[key]);
    if (!(value >= low && value <= high)) bad(key, `must be between ${low} and ${high}`);
    return value;
  };
  const choice = (key, msg) => {
    const value = String(cfg[key] ?? '')
      .trim()
      .toLowerCase();
    if (!value) return null;
    if (!Object.hasOwn(CHOICES[key], value)) bad(key, msg);
    return CHOICES[key][value];
  };
  const speed = number('speed', 0.6, 1.6),
    fps = number('fps', 12, 60);
  if (!Number.isInteger(fps)) bad('fps', 'must be a whole number');
  if (cfg.voice && !/^[a-z]{2}_[a-z]+$/.test(cfg.voice)) bad('voice', 'looks like af_heart or am_michael');
  return {
    ...cfg,
    speed,
    fps,
    sizes: choice('size', 'must be 16:9, 9:16 or both'),
    tempo: choice('tempo', 'must be slow, balanced or fast'),
    music: choice('music', 'must be on or off'),
  };
}

const BARE_DIFF = /^[ \t]*\[\s*diff\s*\][ \t]*$/gm;
/** Files that change along with the real work, or that a diff cannot show. */
const SIDE_FILE = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.|lock\b|\.(md|png|jpe?g|webp|gif|ico|mp4|woff2?)$/i;

/** Names the file a bare [diff] shows: the one edited last, uncommitted or else in the last commit. */
export function nameDiffs(src, cwd) {
  if (src.search(BARE_DIFF) < 0) return { src };
  const git = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64e6, windowsHide: true }).stdout ?? '',
    names = (...args) =>
      git(...args, '-z')
        .split('\0')
        .filter(Boolean),
    edited = (file) => fs.statSync(path.join(cwd, file), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  let ref = '',
    files = [...names('diff', 'HEAD', '--name-only', '--relative'), ...names('ls-files', '--others', '--exclude-standard')];
  if (!files.length) {
    ref = ' @ HEAD~1..HEAD';
    files = names('diff', 'HEAD~1', 'HEAD', '--name-only', '--relative');
  }
  if (!files.length)
    throw new Error(`[diff] found no change in ${cwd}. Pass --cwd <project>, or name the file: [diff src/cart.js]`);
  const [last] = files
    .map((file) => ({ file, side: SIDE_FILE.test(file), at: edited(file) }))
    .sort((a, b) => a.side - b.side || b.at - a.at);
  const diff = last.file + ref;
  return { src: src.replace(BARE_DIFF, () => `[diff ${diff}]`), diff };
}

/** Put real results into the narration: {passed} {failed} {total} {seconds}. */
export function fill(text, run, line) {
  return text.replace(/\{(passed|failed|total|seconds)\}/g, (all, key) => {
    if (!run) fail(line, `${all} needs a [run ...] before it`);
    if (run[key] == null) fail(line, `could not read ${all} from the output of "${run.cmd}", write the line without it`);
    return String(run[key]);
  });
}
