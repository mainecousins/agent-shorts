// How developer words should be said out loud. Captions keep the original spelling.
const SAY = {
  npm: 'N P M',
  npx: 'N P X',
  api: 'eh P I',
  apis: 'eh P eyes',
  css: 'C S S',
  html: 'H T M L',
  url: 'U R L',
  ui: 'U I',
  ux: 'U X',
  sql: 'sequel',
  oauth: 'oh auth',
  async: 'eh sink',
  localhost: 'local host',
  regex: 'rej ex',
  github: 'git hub',
  ok: 'okay',
  ci: 'C I',
  pr: 'P R',
  prs: 'P ars',
  cli: 'C L I',
  gpu: 'G P U',
  cpu: 'C P U',
  id: 'I D',
  ids: 'eye deez',
  jwt: 'J W T',
  http: 'H T T P',
  https: 'H T T P S',
  js: 'J S',
  ts: 'T S',
  tsx: 'T S X',
  jsx: 'J S X',
  mjs: 'M J S',
  py: 'pie',
  rs: 'R S',
  md: 'M D',
  yml: 'yammel',
  yaml: 'yammel',
  tts: 'T T S',
  mcp: 'M C P',
  sdk: 'S D K',
  ffmpeg: 'F F M peg',
  nginx: 'engine X',
  postgres: 'post gres',
  vite: 'veet',
  vitest: 'veet test',
  threejs: 'three J S',
  webgl: 'web G L',
  readme: 'read me',
  timeout: 'time out',
  dropdown: 'drop down',
  signup: 'sign up',
  login: 'log in',
  src: 'source',
  vs: 'versus',
};
const UNIT = {
  ms: 'milliseconds',
  s: 'seconds',
  kb: 'kilobytes',
  mb: 'megabytes',
  gb: 'gigabytes',
  px: 'pixels',
  fps: 'frames per second',
  x: 'times',
  k: 'thousand',
  '%': 'percent',
};

const MONEY = {
  $: { one: 'dollar', many: 'dollars', cent: 'cent', cents: 'cents' },
  '€': { one: 'euro', many: 'euros', cent: 'cent', cents: 'cents' },
  '£': { one: 'pound', many: 'pounds', cent: 'p', cents: 'p' },
};

/** One name or number, with no dots, slashes or dashes left in it. */
function sayPart(word) {
  const known = word.toLowerCase();
  if (Object.hasOwn(SAY, known)) return SAY[known];
  if (/^\d{3,}s$/.test(word)) return word.replace(/^(\d)0(\d)s$/, '$1 oh $2s').replace(/s$/, ' s'); // 404s
  const [, amount, unit] = word.match(/^([\d.,]*\d)(ms|s|kb|mb|gb|px|fps|x|k|%)$/i) ?? [];
  if (unit) {
    const name = UNIT[unit.toLowerCase()];
    return `${amount} ${amount === '1' ? name.replace(/s$/, '') : name}`;
  }
  if (/^v\d/i.test(word)) return `version ${word.slice(1)}`;
  const spelledOut = /^[A-Z]{2,5}$/.test(word) && (word.length < 4 || !/[AEIOU]/.test(word));
  if (spelledOut) return [...word].map((letter) => (letter === 'A' ? 'eh' : letter)).join(' ');
  const camel = word.replace(/([a-z\d])([A-Z])/g, '$1 $2');
  return camel === word ? word : camel.split(' ').map(sayPart).join(' ');
}

function sayMoney(minus, sign, whole, cents) {
  const { one, many, cent, cents: plural } = MONEY[sign];
  const change = Number(cents ?? 0);
  const main = `${minus ? 'minus ' : ''}${whole} ${whole === '1' ? one : many}`;
  return change ? `${main} and ${change} ${change === 1 ? cent : plural}` : main;
}

/** One caption word -> what the voice says for it. */
export function spoken(word) {
  const core = word.replace(/^[^\p{L}\p{N}$€£#@/.~-]+|[^\p{L}\p{N}%)]+$/gu, '').replace(/[`*"()[\]{}]/g, '');
  if (!core) return '';
  const money = core.match(/^(-?)([$€£])([\d,]+)(?:\.(\d\d))?$/);
  if (money) return sayMoney(...money.slice(1));
  if (core === '24/7') return '24 7';
  if (/^\d+\/\d+$/.test(core)) return core.replace('/', ' of ');
  if (/^-\d/.test(core)) return `minus ${spoken(core.slice(1))}`;
  // a real path is said by its last part; "read/write" is said in full
  const steps = core.split('/').filter(Boolean);
  const last = steps.at(-1) ?? '';
  const startsLikePath = /^(\.{0,2}|~|[a-z]+:)\/|^[\w-]+(\.[\w-]+)+\//i.test(core);
  const isPath = startsLikePath || steps.length > 2 || /\.[a-z]\w{0,4}$/i.test(last);
  if (steps.length > 1 && !isPath) return steps.map(spoken).join(' ');
  if (/^v?[\d.,]+[a-z%]*$/i.test(last)) return sayPart(last);
  const sayName = (name) =>
    name
      .split(/[-_#@]+/)
      .filter(Boolean)
      .map(sayPart)
      .join(' ');
  return last.split('.').filter(Boolean).map(sayName).join(' dot ');
}

/** Split narration into caption words with their spoken form and the pause that follows each. */
export function tokenize(text) {
  const words = [];
  const written = text.replace(/\s+[-–—]\s+/g, ' — ').split(/\s+/);
  for (const word of written.filter(Boolean)) {
    const say = spoken(word);
    if (say) {
      const pause = word.match(/([,;:.!?…—])["')\]`*]*$/)?.[1] ?? '';
      words.push({ text: word.replace(/[`*]/g, ''), say, pause });
    } else if (words.length) words.at(-1).pause ||= word.match(/[—–,;:.!?…]/)?.[0] ?? '';
  }
  return words;
}
