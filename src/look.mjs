// Who presents: the built-in character with your traits, a seeded one, or any VRM (files or CC0 gallery names).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HOME, ROOT, download, setup } from './home.mjs';
import { launch, serve, openPage } from './browser.mjs';
import { openVoice, wav } from './voice.mjs';
import { levels } from '../stage/mouth.js';
import { VOICES } from '../stage/traits.js';
import { writePage } from './page.mjs';

const SAVED = () => path.join(HOME, 'look.json');
const GALLERY = 'https://raw.githubusercontent.com/ToxSam/open-source-avatars/main/data';

/** Find an avatar by name in the opensourceavatars.com registry. Only CC0 collections, so videos need no credit line. */
async function fromGallery(name) {
  const dir = path.join(HOME, 'avatars'),
    safe = name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    file = path.join(dir, `${safe}.vrm`);
  if (fs.existsSync(file)) return file;
  const get = async (p) => {
    const r = await fetch(`${GALLERY}/${p}`);
    if (!r.ok) throw new Error(`avatar gallery answered ${r.status}`);
    return r.json();
  };
  for (const c of (await get('projects.json')).filter((p) => p.license === 'CC0' && p.is_public)) {
    const hit = (await get(c.avatar_data_file)).find((a) => a.name.toLowerCase() === name.toLowerCase() && /vrm/i.test(a.format));
    if (!hit) continue;
    if (!/^https:\/\//.test(hit.model_file_url)) throw new Error('that avatar has no safe download link');
    await download(hit.model_file_url, file, 10000);
    if (fs.readFileSync(file).toString('latin1', 0, 4) !== 'glTF') {
      fs.rmSync(file);
      throw new Error(`the download for "${name}" is broken right now, pick another avatar`);
    }
    return file;
  }
  throw new Error(`no CC0 avatar called "${name}", see opensourceavatars.com`);
}

/** The file of an avatar: one from this computer, or by name from the gallery. */
async function avatarFile(vrm, folder, log) {
  const mine = /\.vrm$/i.test(vrm);
  if (!mine) log('getting the avatar');
  const file = mine ? path.resolve(folder, vrm) : await fromGallery(vrm);
  if (!fs.existsSync(file)) throw new Error(`no avatar at ${vrm}`);
  return file;
}

const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const COLOR = { ok: isColor, use: 'a color like #8d5a3c' },
  FLAG = { ok: (v) => typeof v === 'boolean' };
const oneOf = (...names) => ({ ok: (v) => names.includes(v), use: `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` });
const TRAITS = {
  skin: COLOR,
  hairColor: COLOR,
  outfit: COLOR,
  trim: COLOR,
  eyes: COLOR,
  blush: COLOR,
  lips: COLOR,
  accent: COLOR,
  clip: oneOf('flower', 'bow'),
  hair: oneOf('curls', 'swoop', 'buns', 'spikes', 'short', 'long', 'bob', 'none'),
  voice: { ok: (v) => typeof v === 'string' && /^[a-z]{2}_[a-z]+$/.test(v) },
  tempo: oneOf('slow', 'balanced', 'fast'),
  headphones: FLAG,
  glasses: FLAG,
  lashes: FLAG,
  music: FLAG,
  set: { ok: (v) => Array.isArray(v) && v.length === 2 && v.every(isColor) },
  seed: { ok: Number.isInteger },
  vrm: { ok: (v) => typeof v === 'string' && v },
};
/** Refuse typos instead of quietly drawing the default. */
export function checkLook(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o))
    throw new Error('a look is a JSON object, for example {"skin":"#8d5a3c","hair":"buns"}');
  for (const [k, v] of Object.entries(o)) {
    if (!Object.hasOwn(TRAITS, k)) throw new Error(`look: no trait called "${k}", use: ${Object.keys(TRAITS).join(', ')}`);
    const { ok, use } = TRAITS[k];
    if (!ok(v)) throw new Error(`look: ${JSON.stringify(v)} does not work for "${k}"${use ? `, use ${use}` : ''}`);
  }
  return o;
}
const saved = (file = SAVED()) => {
  try {
    return checkLook(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new Error(`${file}: ${e.message}`);
  }
};
const OWN = path.join('.claude', 'agent-shorts.json');
const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b),
  isHome = (d) => same(path.resolve(d), path.resolve(os.homedir()));
/** The main folder of the repo, also from one of its worktrees. */
const repo = (cwd) => {
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel'], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status !== 0) return null;
  const [d, top] = r.stdout.trim().split(/\r?\n/);
  return path.resolve(path.basename(d) === '.git' ? path.dirname(d) : top);
};
/** A project can have its own presenter: .claude/agent-shorts.json there, in a folder above, or in the repo a worktree belongs to. */
export function projectLook(cwd) {
  for (let d = path.resolve(cwd); !isHome(d); d = path.dirname(d)) {
    const f = path.join(d, OWN);
    if (fs.existsSync(f)) return f;
    if (d === path.dirname(d)) break;
  }
  const main = repo(cwd),
    f = main && !isHome(main) && path.join(main, OWN);
  return f && fs.existsSync(f) ? f : null;
}

export async function resolveLook(spec, cwd, log = () => {}) {
  const own = spec ? null : projectLook(cwd);
  let o = spec ? {} : own ? saved(own) : saved();
  const seed = spec?.match(/^seed\s+(\d+)$/),
    vrm = spec?.match(/^vrm\s+(.+)$/);
  if (seed) o = { seed: +seed[1] };
  else if (vrm) o = { vrm: vrm[1] };
  else if (spec) {
    const f = path.resolve(cwd, spec);
    if (!fs.existsSync(f)) throw new Error(`look: use "seed 7", "vrm Name", or a .json file (no file ${spec})`);
    try {
      o = checkLook(JSON.parse(fs.readFileSync(f, 'utf8')));
    } catch (e) {
      throw new Error(`${spec}: ${e.message}`);
    }
  }
  if (spec || own)
    try {
      const { music, tempo } = saved();
      o = { ...(music != null && { music }), ...(tempo && { tempo }), ...o };
    } catch {
      /* only the saved look is broken, this one is not */
    }
  if (o.vrm) {
    const folder = own ? path.resolve(own, '../..') : cwd;
    o = { ...o, vrmFile: await avatarFile(o.vrm, folder, log) };
  }
  return o;
}

const HELLO = "Hi! I'm your agent. I'll show you what I changed, and prove that it works.";
/** What is not about the looks stays when the presenter changes. */
const rest = (o, ...more) =>
  Object.fromEntries(['voice', 'music', 'tempo', ...more].filter((k) => o[k] != null).map((k) => [k, o[k]]));
/** The look with what the flags ask for. */
function changed(o, flags) {
  if (flags.seed != null) {
    if (!/^\d+$/.test(flags.seed)) throw new Error('--seed needs a whole number');
    o = { ...rest(o), seed: +flags.seed };
  } else if (flags.vrm) o = { ...rest(o, 'set'), vrm: /\.vrm$/i.test(flags.vrm) ? path.resolve(flags.vrm) : flags.vrm };
  if (flags.set) {
    let traits;
    try {
      traits = JSON.parse(flags.set);
    } catch {
      throw new Error('--set needs JSON, for example --set \'{"hair":"buns","skin":"#8d5a3c"}\'');
    }
    checkLook(traits);
    if (traits.seed != null) o = rest(o, 'set');
    else if (Object.keys(traits).some((k) => !['voice', 'set', 'music', 'tempo'].includes(k))) delete o.vrm;
    o = { ...o, ...traits };
  }
  return o;
}
/** Four poses side by side, saved as a picture. */
async function takePicture(look, log) {
  const vrmFile = look.vrm && (await avatarFile(look.vrm, '.', log)),
    web = await serve(),
    b = await launch();
  try {
    const page = await b.newPage();
    await page.goto(`${web.base}/stage/index.html?mode=sheet`);
    await page.waitForFunction('window.booted || window.failed', null, { timeout: 60000 });
    const shown = { ...look, ...(vrmFile && { vrm: web.share(vrmFile) }) },
      cells = [
        {},
        { mouth: { jaw: 0.8, wide: 0.1 }, brow: 0.5, beatL: 1 },
        { wave: 1, waveT: 1.6, smile: 0.8, mouth: { jaw: 0.4, wide: 0.5 } },
        { point: 1, gaze: [0.8, 0], head: [0, 0.4, 0] },
      ].map((pose) => ({ ...pose, look: shown }));
    const png = await page.evaluate((c) => window.sheet(c, 4, 400, 460), cells),
      picture = path.join(HOME, 'look.png');
    fs.writeFileSync(picture, Buffer.from(png.split(',')[1], 'base64'));
    return picture;
  } finally {
    await b.end();
    web.close();
  }
}
/** `short look`: change and save the presenter, and return a picture of it. With --edit a person does it on a live page.
 *  In a project that has its own presenter it is that one; --project gives a project its own. */
export async function look(flags, log) {
  const chosen = flags.edit || flags.seed != null || flags.vrm || flags.set,
    cwd = path.resolve(flags.cwd || process.cwd()),
    own = projectLook(cwd),
    root = flags.project && repo(cwd),
    file = root ? path.join(root, OWN) : own || (flags.project ? path.join(cwd, OWN) : SAVED()),
    fresh = flags.project && !fs.existsSync(file);
  let o = saved(file);
  if (fresh && isHome(path.resolve(file, '../..')))
    throw new Error(
      '--project works in a project folder, and this is your home folder. Leave it out to change your usual presenter',
    );
  if (fresh) {
    const { voice } = saved();
    if (voice) o = { voice };
  }
  o = changed(o, flags);
  checkLook(o);
  await setup(o.voice || 'af_heart', log);
  if (fresh && !chosen) throw new Error('--project needs a look, for example --project --seed 7');
  const save = (x) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(checkLook(x), null, 1));
  };
  if (flags.page) return pack(o, flags.page, log);
  if (flags.edit) {
    o = await edit(o, save, log);
    if (!o) return { ok: false, error: 'closed without saving' };
  }
  const picture = await takePicture(o, log);
  if (chosen) save(o);
  return { ok: true, saved: !!chosen, look: o, ...(file !== SAVED() && { project: file }), picture };
}

const spoken = (s) => ({
  dur: s.dur,
  phones: s.phones,
  level: Array.from(levels(s.pcm, 24000), (v) => Math.round(v * 1e3) / 1e3),
});
/** `short look --page folder`: the editor as a folder to publish as a private claude.ai page. Every voice is made here first. */
async function pack({ vrm, ...now }, dir, log) {
  const dep = (f) => path.join(HOME, 'node_modules', 'three', f),
    files = {};
  for (const f of ['look', 'avatar', 'studio', 'director', 'mouth', 'util', 'tell', 'traits', 'dom'])
    files[`${f}.js`] = path.join(ROOT, 'stage', `${f}.js`);
  for (const f of ['three.module.js', 'three.core.js']) files[f] = dep(`build/${f}`);
  files['RoomEnvironment.js'] = dep('examples/jsm/environments/RoomEnvironment.js');
  for (const v of Object.keys(VOICES)) {
    log(`voice: ${v}`);
    await setup(v, log);
    const o = openVoice({ voice: v });
    try {
      const s = await o.say(HELLO);
      files[`voice-${v}.wav`] = Buffer.from(wav(s.pcm));
      files[`voice-${v}.json`] = Buffer.from(JSON.stringify(spoken(s)));
    } finally {
      o.close();
    }
  }
  return writePage(dir, {
    name: 'LOOK',
    title: 'Design your presenter',
    about:
      'A 3D character customizer. Change the skin, hair, eyes, clothes, background and voice of a talking presenter, shuffle for a new one, and send the look to Claude to use in videos.',
    data: { look: now },
    main: 'look.js',
    files,
    head: '\n<script type="importmap">{"imports":{"three":"./three.module.js","three/addons/environments/RoomEnvironment.js":"./RoomEnvironment.js"}}</script>',
  });
}

function edit(start, save, log) {
  return new Promise((done, fail) => {
    const voice = {};
    let web, timer;
    const end = (x) => {
      clearTimeout(timer);
      for (const v of Object.values(voice)) v.close();
      setTimeout(() => web.close(), 300);
      done(x);
    };
    const answer = (res, x) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(x));
    const look = async (req, res, p, url) => {
      try {
        if (p === 'now') return answer(res, start);
        if (p === 'avatar') {
          const n = url.searchParams.get('name');
          return answer(res, { url: web.share(/\.vrm$/i.test(n) ? n : await fromGallery(n)) });
        }
        if (p === 'say') {
          const v = url.searchParams.get('voice');
          if (!TRAITS.voice.ok(v)) throw new Error('no such voice');
          await setup(v, log);
          voice[v] ??= openVoice({ voice: v });
          const s = await voice[v].say(HELLO);
          return answer(res, { ...spoken(s), audio: `data:audio/wav;base64,${wav(s.pcm).toString('base64')}` });
        }
        if (p === 'save' && req.method === 'POST') {
          let t = '';
          for await (const c of req) t += c;
          const x = JSON.parse(t);
          save(x);
          answer(res, { ok: true });
          return end(x);
        }
        res.writeHead(404).end();
      } catch (e) {
        answer(res, { error: e.message });
      }
    };
    serve({ look }).then((w) => {
      web = w;
      const url = `${w.base}/stage/index.html?mode=look`;
      log(`your presenter: ${url}`);
      openPage(url);
      timer = setTimeout(() => end(null), 15 * 60e3);
    }, fail);
  });
}
