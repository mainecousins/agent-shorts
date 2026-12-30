// Script in, video out. Everything that does not need another part's result runs at the same time as it.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { setup, CACHE } from './home.mjs';
import { parse, fill } from './script.mjs';
import { openVoice, wav } from './voice.mjs';
import { runCommand, readDiff, readCode, parseSteps, recordWeb, waitForServer, stop, plainText } from './capture.mjs';
import { TEMPO, buildTimeline, mixVoice } from './timeline.mjs';
import { buildEdit, mixSound } from './edit.mjs';
import { launch, serve } from './browser.mjs';
import { resolveLook } from './look.mjs';
import { addFilm } from './recent.mjs';
import { remember } from './review.mjs';
import { score } from './music.mjs';

const run = (cmd, args) =>
  new Promise((ok, no) =>
    execFile(cmd, args.map(String), { windowsHide: true, maxBuffer: 64e6 }, (error, stdout, stderr) =>
      error ? no(new Error(`${cmd}: ${(stderr || error.message).trim().slice(-300)}`)) : ok(stdout),
    ),
  );
const tenths = (x) => Math.round(x * 10) / 10;
/** Marks a promise that is awaited later: until then its failure must not end the process. */
const later = (promise) => {
  promise.catch(() => {});
  return promise;
};

export async function make({ src, cwd, out, size, music, tempo, sheet, keep, log = () => {} }) {
  const script = parse(src, { ...(size && { size }), ...(music && { music }), ...(tempo && { tempo }) }),
    { cfg } = script,
    shots = script.visuals.map((v) => readShot(v, cwd)); // mistakes in the script stop it here, before anything slow starts
  await chooseSettings(cfg, cwd, log);

  const dir = fs.mkdtempSync(path.join(CACHE, keep ? 'keep-' : `work-${process.pid}-`)),
    job = { ...script, shots, cwd, dir, log, keep, recordings: [], checks: [], warnings: [], took: {} };
  try {
    job.voice = openVoice(cfg);
    speakPlainLines(job);
    job.web = await openServer(job);
    job.browser = later(launch());
    const stages = cfg.sizes.map((_, i) => later(openStage(job, i)));
    await collectEvidence(job);
    lap(job, 'evidence');
    const voices = await collectVoices(job);
    lap(job, 'voice');

    const films = await Promise.all(cfg.sizes.map((kind, i) => film(job, kind, stages[i], voices, sheet)));
    return deliver(job, films, { src, out, sheet });
  } finally {
    job.voice?.close();
    if (job.server) await stop(job.server); // its port is free again when we answer
    job.browser?.then(
      (browser) => browser.end(),
      () => {},
    ); // not awaited: when a mistake ends this early, Playwright stops a Chrome that is still starting
    job.web?.close();
  }
}

/** For --keep: the seconds each part took. Evidence and voice run side by side, so both count from the start. */
const lap = (job, part, since = 0) => {
  job.took[part] = tenths((performance.now() - since) / 1000);
};

// ---- the script

/** What each kind of visual needs from disk. The ones that run something wait for collectEvidence. */
const READ = {
  web(v) {
    const [url, ...steps] = v.arg.split(/\s+\|\s+/);
    v.url = url.trim();
    v.steps = steps.length ? parseSteps(steps.join(' | '), v.line) : [];
  },
  then(v) {
    v.steps = parseSteps(v.arg, v.line);
  },
  card(v) {
    v.items = v.arg.split(/\s*\|\s*/).filter(Boolean);
    const titled = /:$/.test(v.items[0] ?? '');
    if (v.items.length > (titled ? 7 : 6)) throw new Error('a card holds 6 short points at most');
  },
  diff: async (v, cwd) => headed(await readDiff(v.arg, cwd)),
  code: (v, cwd) => headed(readCode(v.arg, cwd)),
  image: (v, cwd) => onePicture(v, cwd),
  slide: (v, cwd) => onePicture(v, cwd),
  compare(v, cwd) {
    const files = pictures(v, cwd);
    if (files.length !== 2) throw new Error('[compare before.png after.png] needs two pictures');
    return { files: files.map(existing), head: 'Before and after' };
  },
  clip(v, cwd) {
    const [, name, from, to] = v.arg.match(/^(.*?)(?:\s+([\d.]+)-([\d.]+))?$/),
      clip = path.resolve(cwd, name);
    if (!fs.existsSync(clip)) throw new Error(`no video at ${name}`);
    return { clip, from: Number(from ?? 0), to: to ? Number(to) : Infinity, head: path.basename(clip) };
  },
  focus(v) {
    if (v.arg === 'all') return { box: null };
    const box = v.arg.split(/[\s,]+/).map(Number),
      [left, top, width, height] = box;
    if (box.length !== 4 || !(left >= 0 && top >= 0 && width > 0 && height > 0 && left + width <= 100 && top + height <= 100))
      throw new Error(
        '[focus left top width height] takes four numbers in % of the slide, for example [focus 5 50 40 30], or [focus all]',
      );
    return { box: box.map((x) => x / 100) };
  },
};
const headed = (shot) => ({ ...shot, head: shot.name });
const pictures = (v, cwd) => {
  const whole = fs.existsSync(path.resolve(cwd, v.arg)); // a name may hold spaces
  return (whole ? [v.arg] : v.arg.split(/\s+(?:\|\s+)?/)).map((f) => path.resolve(cwd, f));
};
const existing = (file) => {
  if (!fs.existsSync(file)) throw new Error(`no picture at ${file}`);
  return file;
};
const onePicture = (v, cwd) => {
  const [file] = pictures(v, cwd).map(existing);
  return { files: [file], head: path.basename(file) };
};

/** What a visual shows, or a promise of it, or null when it has to run first. A mistake names its line. */
function readShot(v, cwd) {
  const explain = (e) => {
    throw /^line \d/.test(e.message) ? e : new Error(`line ${v.line}: ${e.message}`);
  };
  try {
    const shot = READ[v.kind]?.(v, cwd) ?? null;
    return shot instanceof Promise ? later(shot.catch(explain)) : shot;
  } catch (e) {
    return explain(e);
  }
}

/** What the script leaves open comes from the presenter, then from the defaults. */
async function chooseSettings(cfg, cwd, log) {
  const look = await resolveLook(cfg.look, cwd, log);
  cfg.lookData = look;
  cfg.voice ||= look.voice || 'af_heart';
  cfg.music ??= look.music ?? true;
  cfg.tempo ??= look.tempo ?? 'balanced';
  cfg.speed = Math.min(1.6, Math.max(0.6, cfg.speed * TEMPO[cfg.tempo].speed));
  cfg.sizes ??= [cfg.tempo === 'fast' ? 'tall' : 'wide'];
  cfg.set = look.set || ['#c6cff8', '#a7b4ee'];
  await setup(cfg.voice, log);
}

// ---- the voice

const RESULT = /\{\w+\}/; // {passed} and friends
const speak = (job, beat, text) => {
  beat.text = text;
  if (!text) return;
  const explain = (e) => {
    throw new Error(`line ${beat.line}: ${e.message}`);
  };
  beat.speech = later(job.voice.say(text).catch(explain));
};

/** Lines that quote a result wait for their run. Everything else is spoken while the evidence is recorded. */
function speakPlainLines(job) {
  for (const b of job.beats) {
    b.run = RESULT.test(b.say) ? job.visuals.findLastIndex((v, i) => i <= b.visual && /^run/.test(v.kind)) : -1;
    if (b.run < 0) speak(job, b, fill(b.say, null, b.line));
  }
}
function speakResults(job, i) {
  for (const b of job.beats.filter((x) => x.run === i)) {
    b.quotes = b.say.slice(0, b.say.search(RESULT)).split(/\s+/).length - 1;
    speak(job, b, fill(b.say, job.shots[i], b.line));
  }
}
async function collectVoices(job) {
  const voices = [];
  for (const b of job.beats) if (b.speech) b.voice = voices.push(await b.speech) - 1;
  job.voice.close();
  return voices;
}

// ---- the browser

/** Hands the stage its recordings and takes its films. */
const openServer = (job) =>
  serve({
    cap: (req, res, p) => {
      const [recording, frame] = p.split('/'),
        jpeg = job.recordings[recording]?.[frame];
      if (jpeg) res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpeg.length }).end(jpeg);
      else res.writeHead(404).end();
    },
    film: async (req, res, kind) => {
      if (!job.cfg.sizes.includes(kind)) return res.writeHead(404).end();
      await pipeline(req, fs.createWriteStream(path.join(folder(job, kind), 'stage.h264')));
      res.writeHead(200).end();
    },
  });

/** The page that draws. Resolves when it is ready for prepare(). */
async function openStage({ browser, web }, i) {
  const [context] = (await browser).contexts(),
    page = context.pages()[i] ?? (await context.newPage()),
    errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 400));
  });
  try {
    await page.goto(`${web.base}/stage/index.html?mode=show`);
    await page.waitForFunction('window.booted || window.failed', null, { timeout: 60000 });
  } catch (e) {
    throw new Error(`the stage did not start: ${errors.join('\n').slice(0, 500) || e.message.split('\n')[0]}`);
  }
  const failed = await page.evaluate('window.failed');
  if (failed) throw new Error(`stage: ${failed}`);
  return { page, errors };
}

// ---- the evidence

const PAGE = { wide: { width: 1040, height: 672 }, tall: { width: 760, height: 588 }, both: { width: 860, height: 664 } };

/**
 * Runs and records everything once, in the order of the script: each step can change what the next one sees, and for two
 * films a second visit to a page could find it changed by the first.
 */
async function collectEvidence(job) {
  const { visuals, shots } = job;
  for (const i of shots.keys()) shots[i] = await shots[i]; // before anything runs, as that could change the files
  if (job.cfg.server) await startServer(job);
  for (const [i, v] of visuals.entries()) {
    if (v.kind === 'run' || v.kind === 'run!') {
      shots[i] = await runShot(job, v);
      speakResults(job, i);
    } else if (v.kind === 'web') await webShots(job, i);
    else if (v.kind === 'clip') shots[i] = await clipShot(job, v, shots[i]);
    else if (shots[i]?.files) shots[i].images = shots[i].files.map((f) => job.web.share(f));
  }
  if (job.server) stop(job.server);
}

async function startServer(job) {
  const { server } = job.cfg,
    page = job.visuals.find((v) => v.kind === 'web')?.url;
  if (!page) throw new Error('server: is set, but there is no [web ...]');
  const { origin } = new URL(/^[a-z]+:\/\//i.test(page) ? page : `http://${page}`);
  job.server = await waitForServer(server, origin, job.cwd, job.log);
  if (!job.server)
    job.warnings.push(
      `something was already running at ${page}, so "${server}" was not started: this film shows what was running`,
    );
}

async function runShot({ cwd, log, checks, warnings }, v) {
  log(`running: ${v.arg}`);
  const expectFail = v.kind === 'run!',
    shot = await runCommand(v.arg, cwd, { expectFail });
  if (expectFail && shot.failed == null) {
    const said = shot.lines.map(([, text]) => plainText(text).trim()).filter(Boolean);
    warnings.push(
      `"${shot.cmd}" failed as asked, but no failing test was counted. Check it failed for the right reason: ${(said.at(-1) ?? '').slice(0, 120)}`,
    );
  }
  const counts = shot.failed ? `${shot.passed} passed, ${shot.failed} failed` : `${shot.passed} passed`;
  checks.push(`${shot.cmd}: ${shot.passed == null ? `exit ${shot.code}` : counts}, ${shot.seconds} s`);
  return shot;
}

/** Keeps the pictures of a recording for the stage. Returns [seconds, address] for each. */
function keepFrames(job, jpegs, times) {
  const id = job.recordings.push(jpegs) - 1;
  return times.map((t, k) => [t, `../cap/${id}/${k}`]);
}

/** One [web ...] and the [then ...] lines after it are one recording, cut into a part for each. */
async function webShots(job, i) {
  const { visuals, cfg, cwd } = job,
    v = visuals[i],
    size = PAGE[cfg.sizes.length > 1 ? 'both' : cfg.sizes[0]];
  let end = i + 1;
  while (visuals[end]?.kind === 'then') end++;
  job.log(`recording: ${v.url}`);
  const parts = visuals.slice(i, end).map((x) => x.steps),
    { url, frames, events, segs, notes } = await recordWeb(await job.browser, { url: v.url, parts, cwd, line: v.line, size });
  const moves = events.filter((e) => e.k === 'move'),
    shot = {
      frames: keepFrames(
        job,
        frames.map(([, jpeg]) => jpeg),
        frames.map(([t]) => Math.round(t * 1000) / 1000),
      ),
      points: [...frames.map(([t]) => t), ...events.flatMap((e) => (e.secs ? [e.t, e.t + e.secs] : [e.t]))],
      events,
      moves,
      cursor: moves.length > 0,
      vw: size.width,
      vh: size.height,
      head: url.replace(/^https?:\/\//, '').replace(/\/$/, ''),
    };
  segs.forEach((seg, n) => {
    job.shots[i + n] = { ...shot, seg };
  });
  for (const e of events)
    if (e.k === 'see') job.checks.push(`page shows "${e.text}"`);
    else if (e.k === 'not') job.checks.push(`page does not show "${e.text}"`);
  job.warnings.push(...notes);
}

async function clipShot(job, v, { clip, from, to, head }) {
  const { width: vw, height: vh } = PAGE.wide,
    fps = Math.min(30, job.cfg.fps),
    probe = ['-v', 'error', '-select_streams', 'v', '-show_entries', 'format=duration', '-of', 'csv=p=0', clip],
    seconds = Number(await run('ffprobe', probe).catch(() => NaN));
  if (!(seconds > 0)) throw new Error(`line ${v.line}: ${path.basename(clip)} is not a video`);
  if (!(Math.min(to, seconds) > from)) throw new Error(`line ${v.line}: the clip is only ${seconds.toFixed(1)} s long`);
  const dir = fs.mkdtempSync(path.join(job.dir, 'clip-')),
    box = `${vw * 1.5}:${vh * 1.5}`,
    fit = `fps=${fps},scale=${box}:force_original_aspect_ratio=decrease,pad=${box}:(ow-iw)/2:(oh-ih)/2:color=0x12152a`,
    part = ['-ss', String(from), '-to', String(Math.min(to, seconds, from + 60)), '-i', clip];
  await run('ffmpeg', ['-v', 'error', ...part, '-vf', fit, '-q:v', '2', path.join(dir, '%05d.jpg')]);
  const jpegs = fs
      .readdirSync(dir)
      .sort()
      .map((f) => fs.readFileSync(path.join(dir, f))),
    points = jpegs.map((_, k) => k / fps);
  return { frames: keepFrames(job, jpegs, points), points, seg: [0, points.at(-1)], vw, vh, cursor: false, head };
}

// ---- the film

const folder = ({ cfg, dir }, kind) => (cfg.sizes.length > 1 ? path.join(dir, kind) : dir);

/** Draws one size. Titles, effects and music are made while the stage draws. */
async function film(job, kind, stage, voices, sheet) {
  const { cfg, keep, took } = job,
    work = folder(job, kind),
    tl = buildTimeline({ ...job, cfg: { ...cfg, size: kind } }, voices, job.shots);
  if (tl.dur > 300) throw new Error(`this would be ${Math.round(tl.dur)} s long: cut it to under 5 minutes`);
  fs.mkdirSync(work, { recursive: true });
  const start = performance.now();
  job.log(`drawing ${tl.dur.toFixed(1)} s, ${kind === 'tall' ? '9:16' : '16:9'}`);
  fs.writeFileSync(path.join(work, 'voice.wav'), wav(mixVoice(tl, voices), 48000));
  const { graphics, sound } = buildEdit(tl);
  const tune = cfg.music ? score(tl) : null,
    mixing = later(mixSound(work, sound, tl, tune));
  tl.graphics = graphics;
  tl.film = `../film/${kind}`; // where the stage sends it
  if (tune) tl.pulse = tune.beats; // the presenter moves to it
  if (tl.look.vrmFile) tl.look = { ...tl.look, vrm: job.web.share(tl.look.vrmFile) };
  const { constantQuality } = await shoot(await stage, job, tl);
  lap(job, 'draw', start);
  await mixing;
  const video = path.join(work, 'final.mp4'),
    // an encoder without constant quality smears each new slide, so it gets a high bitrate and x264 packs the film again
    pack = tl.deck && !constantQuality,
    drawn = pack ? path.join(work, 'drawn.mp4') : video,
    colour = ['-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
    container = ['-video_track_timescale', cfg.fps * 512, '-movflags', '+faststart', '-y'];
  await run('ffmpeg', [
    ...['-v', 'error', '-r', cfg.fps, '-f', 'h264', '-i', path.join(work, 'stage.h264'), '-i', path.join(work, 'sound.m4a')],
    // the pictures are limited range already, only their label is Chrome's
    ...['-c', 'copy', '-bsf:v', 'h264_metadata=video_full_range_flag=0:transfer_characteristics=1', ...colour],
    ...['-t', tl.dur, ...container, drawn],
  ]);
  if (pack)
    await run('ffmpeg', [
      ...['-v', 'error', '-i', drawn, '-c:a', 'copy', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20'],
      ...['-g', cfg.fps * 4, '-pix_fmt', 'yuv420p', ...colour, ...container, video],
    ]);
  const picture = path.join(work, 'sheet.jpg');
  await Promise.all([checkFilm(video, tl), sheet && contactSheet(video, picture, tl)]);
  if (keep) fs.writeFileSync(path.join(work, 'timeline.json'), JSON.stringify({ ...tl, took }));
  return { kind, tl, video, picture };
}

/** A browser that froze never answers. This is far longer than the slowest film took on a busy PC. */
const inTime = (promise, seconds) =>
  new Promise((ok, no) => {
    const timer = setTimeout(
      () => no(new Error(`the browser stopped drawing (no film after ${Math.round(seconds)} s), try again`)),
      seconds * 1000,
    );
    promise.then(ok, no).finally(() => clearTimeout(timer));
  });

/** Has the stage draw the whole film. Only a missing or failing GPU encoder is worth a second try: a drawing error must be seen. */
async function shoot({ page, errors }, { log, cfg }, tl) {
  const limit = 120 + tl.dur * 20 * Math.max(1, cfg.fps / 30) * cfg.sizes.length,
    shootWith = (gpu) =>
      inTime(
        page.evaluate((hw) => window.film(hw), gpu),
        limit,
      );
  await inTime(
    page.evaluate((t) => window.prepare(t), tl),
    limit,
  );
  let shot = await shootWith(true);
  if (shot.unsupported) {
    log(`no GPU encoder (${shot.why || 'not offered'}), using the CPU`);
    shot = await shootWith(false);
  }
  if (shot.unsupported) throw new Error(`this browser cannot encode H.264 ${shot.why || ''}`);
  if (errors.length) throw new Error(`stage: ${errors[0].split('\n')[0]}`);
  return shot;
}

/** Never hand over a broken file. */
async function checkFilm(video, tl) {
  const { format, streams } = JSON.parse(
      await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', video]),
    ),
    picture = streams.find((s) => s.codec_type === 'video'),
    complete =
      streams.some((s) => s.codec_type === 'audio') &&
      picture?.width === tl.w &&
      Number(picture.nb_frames) >= tl.dur * tl.fps - 3 &&
      Math.abs(Number(format.duration) - tl.dur) <= 0.2;
  if (!complete)
    throw new Error(`the finished file looks wrong (${format.duration} s of ${tl.dur}, ${picture?.nb_frames} frames)`);
}

/** One small picture of the whole film, a cell per scene at the moment its result is up: how an agent checks its own video. */
async function contactSheet(video, file, tl) {
  const [columns, width] = tl.h > tl.w ? [6, 300] : [3, 512],
    most = 18;
  let times = tl.visuals
    .filter((v) => v.kind !== 'focus')
    .map((v) => {
      const stamp = tl.stamps.findLast((s) => s.t >= v.a && s.t < v.b);
      return stamp ? Math.min(stamp.until - 0.25, stamp.t + 0.5) : Math.max(v.a, v.b - 0.5);
    });
  if (times.length > most)
    times = Array.from({ length: most }, (_, i) => times[Math.round((i * (times.length - 1)) / (most - 1))]);
  const cells = times.map((_, i) => `[${i}:v]trim=end_frame=1,scale=${width}:-2[a${i}]`),
    offset = (n, side) => (n ? Array(n).fill(side).join('+') : '0'),
    layout = times.map((_, i) => `${offset(i % columns, 'w0')}_${offset(Math.floor(i / columns), 'h0')}`).join('|'),
    all = times.map((_, i) => `[a${i}]`).join(''),
    join = times.length > 1 ? `${all}xstack=inputs=${times.length}:fill=white:layout=${layout}` : '[a0]null';
  const inputs = times.flatMap((t) => ['-ss', t.toFixed(2), '-i', video]),
    graph = [...cells, join].join(';');
  await run('ffmpeg', ['-v', 'error', ...inputs, '-filter_complex', graph, '-frames:v', '1', '-q:v', '4', '-y', file]);
}

/** Puts the finished films where they were asked for, only when every one is good, and says what the agent needs to know. */
function deliver({ cwd, dir, keep, checks, warnings }, films, { src, out, sheet }) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const name = (kind) => (films.length > 1 ? out.replace(/\.mp4$/i, kind === 'tall' ? '-9x16.mp4' : '-16x9.mp4') : out),
    videos = films.map((f) => name(f.kind)),
    sheets = videos.map((v) => v.replace(/\.mp4$/i, '.jpg'));
  films.forEach(({ video, picture, tl }, i) => {
    fs.copyFileSync(video, videos[i]);
    remember(videos[i], tl, src, cwd);
    if (sheet) fs.copyFileSync(picture, sheets[i]);
  });
  try {
    addFilm([...videos, ...(sheet ? sheets : [])], keep && dir);
  } catch {
    /* another run got there first: the next film cleans up */
  }
  return {
    ...(films.length > 1 ? { videos } : { video: videos[0] }),
    ...(sheet && (films.length > 1 ? { sheets } : { sheet: sheets[0] })),
    seconds: tenths(films[0].tl.dur),
    checks,
    ...(warnings.length && { warnings }),
    ...(keep && { work: dir }),
  };
}
