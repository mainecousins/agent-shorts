// `short review`: a page where a person pauses the film, points at things and writes notes. Send ends the command
// and prints the notes, so an agent that runs it in the background is woken with them and spends nothing while waiting.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CACHE, ROOT } from './home.mjs';
import { serve, openPage } from './browser.mjs';
import { mask } from './capture.mjs';
import { writePage } from './page.mjs';
import { stillWanted } from './recent.mjs';
import { NAMES, ROOM, draftOf, report, unsent, wholes } from '../stage/notes.js';

const sha = (x) => crypto.createHash('sha1').update(x).digest('hex').slice(0, 16);
const at = (kind, id, ext = 'json') => path.join(CACHE, `review-${kind}-${id}.${ext}`);
const read = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const write = (f, x) => {
  fs.mkdirSync(CACHE, { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(x));
  fs.renameSync(tmp, f);
};

/** Remember what is on screen when, so a note can say which script line it is about. Any other video works too, just without that. */
export function remember(video, tl, src, cwd) {
  const id = sha(fs.readFileSync(video)),
    script = at('script', sha(src), 'md');
  fs.writeFileSync(script, src);
  write(at('film', id), {
    w: tl.w,
    h: tl.h,
    cwd,
    script,
    beats: tl.beats.map(({ a, b, sa, line, text, mode, words: w, cx, cy, ch }) => ({
      a,
      b,
      line,
      text,
      mode,
      ...(cy && { cx, cy, ch }),
      ...(w?.length && { cap: [sa + w[0].a - 0.12, Math.min(b, sa + w.at(-1).b + 0.45)] }),
    })),
    scenes: tl.visuals.filter((v) => v.a != null).map(({ a, b, line, kind, arg }) => ({ a, b, line, kind, arg })),
  });
}

// the folders of a full path. In a command a space or a quote ends the path
const FOLDERS = /(?<![\w.:/\\])(?:[A-Za-z]:)?[\\/](?:[^\\/|"]*[\\/])+/g,
  FOLDERS_IN_COMMAND = /(?<![\w.:/\\])(?:[A-Za-z]:)?[\\/](?:[^\\/|"'\s]*[\\/])+/g;
/** What a scene shows, without what must not leave this PC: typed values, keys, addresses' parameters and private folders. */
export function tidy(kind, arg = '') {
  let s = String(arg);
  if (kind === 'web' || kind === 'then')
    s = s.replace(/(^|\|)(\s*type\s[^|=]*=)[^|]*/gi, '$1$2 ... ').replace(/[?#][^\s|=]*=[^\s|]*/g, '');
  return mask(s.replace(/^run/.test(kind) ? FOLDERS_IN_COMMAND : FOLDERS, '')).trim();
}

const num = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const words = (v) => {
  const s = String(v ?? '').trim();
  if (s.length > ROOM) throw new Error(`a comment can hold ${ROOM} characters, this one has ${s.length}`);
  return s;
};
/** Only what a note may hold, whatever the page sends. */
export function clean(notes, count) {
  if (!Array.isArray(notes)) throw new Error('no notes');
  if (notes.length > 1000) throw new Error('that is more than 1000 comments');
  return notes
    .map((n) => {
      if (n.all === true) return { id: String(n.id).slice(0, 40), all: true, text: words(n.text) };
      const o = { id: String(n.id).slice(0, 40), f: num(n.f, 0, count - 1) | 0, t: num(n.t, 0, 1e5) ?? 0, text: words(n.text) },
        x = num(n.x, 0, 1),
        y = num(n.y, 0, 1);
      if (x != null && y != null) {
        o.x = x;
        o.y = y;
        const w = num(n.w, 0, 1 - x),
          h = num(n.h, 0, 1 - y);
        if (w && h) {
          o.w = w;
          o.h = h;
        }
      }
      return o;
    })
    .filter((n) => n.text);
}

/** Marks a file as used, so the cache clean-up keeps it. */
const used = (f) => {
  try {
    const now = new Date();
    fs.utimesSync(f, now, now);
  } catch {
    /* not there */
  }
};
/** The films, with what is known about them. */
const open = (list) =>
  list.map((f) => {
    const file = path.resolve(f);
    if (!fs.existsSync(file)) throw new Error(`no video at ${f}`);
    if (!/\.(mp4|webm|mov|m4v)$/i.test(file)) throw new Error(`${f} is not a video a browser can play, use an .mp4`);
    const id = sha(fs.readFileSync(file)),
      info = read(at('film', id));
    if (info) {
      stillWanted(file);
      used(at('film', id));
      used(info.script);
      info.scenes = info.scenes.map((v) => ({ ...v, arg: tidy(v.kind, v.arg) }));
    }
    return { file, id, name: path.basename(file), info };
  });
const stamp = (list) =>
  list
    .map((f) => {
      try {
        const s = fs.statSync(f);
        return `${s.size} ${s.mtimeMs}`;
      } catch {
        return 'gone';
      }
    })
    .join();
const marks = (info) => (info?.scenes ?? []).map((v) => ({ a: v.a, b: v.b, name: NAMES[v.kind] ?? v.kind }));

/** `short review --page folder`: the same page as a folder to publish as a private claude.ai page, for a person on another device. */
export function pack(list, dir) {
  const films = open(list),
    name = (f) => `film-${f.id}${path.extname(f.file).toLowerCase()}`;
  for (const f of films)
    if (fs.statSync(f.file).size > 30e6)
      throw new Error(`${f.name} is over 30 MB, too big for a page. Make it shorter, or review it on this computer`);
  const data = {
      id: sha(films.map((f) => f.id).join()),
      films: films.map((f) => ({
        name: f.name,
        url: name(f),
        scenes: marks(f.info),
        info: f.info && { w: f.info.w, h: f.info.h, beats: f.info.beats, scenes: f.info.scenes },
      })),
    },
    one = films.find((f) => f.info)?.info;
  return {
    ...writePage(dir, {
      name: 'REVIEW',
      title: 'Review the video',
      about:
        'A video review page. Pause the video, click a spot or drag a box, write what should change, and send the comments to Claude.',
      data,
      main: 'review.js',
      old: /^film-[0-9a-f]{16}\.\w+$/,
      files: Object.fromEntries([
        ...films.map((f) => [name(f), f.file]),
        ...['review.js', 'notes.js', 'tell.js', 'dom.js', 'util.js'].map((f) => [f, path.join(ROOT, 'stage', f)]),
      ]),
    }),
    ...(one && { script: one.script, cwd: one.cwd }),
  };
}

const HOURS = 12; // how long the page waits for comments
export async function review(list, log) {
  const files = list.map((f) => path.resolve(f)),
    key = sha(files.join('|')),
    draftFile = at('draft', key),
    lastFile = at('last', key);
  let films,
    id,
    seen,
    draft,
    last,
    web,
    timer,
    sent = false,
    seat = 0;
  /** Reads the films again when they were replaced on disk. Notes that were not sent are never dropped. */
  const load = () => {
    seen = stamp(files);
    films = open(files);
    id = sha(films.map((f) => f.id).join());
    const kept = read(draftFile);
    draft = kept?.id === id ? { id, ...draftOf(kept) } : { id, notes: [], left: unsent(kept) };
    last = read(lastFile);
  };
  load();
  const body = async (req, max) => {
    const parts = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > max) throw new Error('that is too much to send');
      parts.push(c);
    }
    if (sent) throw new Error('these comments were already sent');
    const x = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (x.seat !== seat) throw new Error('This review is open in another tab or window. Go on there.');
    return x;
  };
  const savePictures = (urls) => {
    const out = [];
    for (const [i, url] of (Array.isArray(urls) ? urls : []).slice(0, 200).entries()) {
      const jpeg = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(url);
      if (!jpeg) continue;
      const file = at('notes', `${id}-${process.pid}-${i + 1}`, 'jpg');
      fs.writeFileSync(file, Buffer.from(jpeg[1], 'base64'));
      out.push(file);
    }
    return out;
  };
  /** Remembers what was sent for the next version, and returns it as the agent reads it. */
  const keep = (notes, pictures) => {
    const rows = report(notes, films),
      overall = wholes(notes),
      one = films.find((f) => f.info)?.info;
    write(lastFile, { id, notes: rows.map(({ at: when, note, video }) => ({ at: when, note, video })), overall });
    fs.rmSync(draftFile, { force: true });
    return {
      ok: true,
      approved: !notes.length,
      videos: files,
      ...(one && { script: one.script, cwd: one.cwd }),
      notes: rows,
      ...(overall.length && { overall }),
      ...(pictures.length && { pictures }),
      ...(stamp(files) !== seen && {
        warning: 'the video file was replaced while these comments were written, so they are about the version before',
      }),
    };
  };
  return new Promise((done, fail) => {
    const end = (r) => {
      clearTimeout(timer);
      setTimeout(() => {
        web.close();
        done(r);
      }, 250);
    };
    const handler = async (req, res, p) => {
      const answer = (x, code = 200) =>
        res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(x));
      try {
        if (p === 'now') {
          if (stamp(files) !== seen) load();
          return answer({
            seat: ++seat,
            films: films.map((f) => ({ name: f.name, url: web.share(f.file), scenes: marks(f.info) })),
            draft,
            last: last?.id === id ? null : last,
          });
        }
        if (req.method !== 'POST') return answer({ error: 'not found' }, 404);
        if (p === 'draft') {
          const x = await body(req, 5e7),
            left = x.left && { notes: clean(x.left.notes, films.length) };
          draft = {
            id,
            notes: clean(x.notes, films.length),
            whole: words(x.whole),
            typing: x.typing ? clean([x.typing], films.length)[0] : undefined,
            left,
          };
          write(draftFile, draft);
          return answer({ ok: true });
        }
        if (p === 'send') {
          const x = await body(req, 3e8),
            notes = clean(x.notes, films.length);
          if (!notes.length && !x.approved) throw new Error('write a comment first');
          sent = true;
          const result = keep(notes, savePictures(x.pictures));
          answer({ ok: true });
          return end(result);
        }
        answer({ error: 'not found' }, 404);
      } catch (e) {
        answer({ error: e.message }, 400);
      }
    };
    serve({ review: handler }).then((w) => {
      web = w;
      const url = `${w.base}/stage/index.html?mode=review`;
      log(`review page: ${url}`);
      openPage(url);
      timer = setTimeout(
        () =>
          end({
            ok: false,
            error: `nothing was sent in ${HOURS} hours. Comments already written are kept: run it again to go on`,
          }),
        HOURS * 3600e3,
      );
    }, fail);
  });
}
