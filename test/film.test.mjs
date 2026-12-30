// Makes real films and checks the finished files. About half a minute. Run with: npm run test:film
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { ROOT, CACHE, wipe } from '../src/home.mjs';
import { launch } from '../src/browser.mjs';
import { parseSteps, recordWeb } from '../src/capture.mjs';
import { direct } from '../stage/director.js';
import { camera, punches } from '../stage/pop.js';

process.env.AGENT_SHORTS_KEEP = 'all'; // or these films push out the user's own
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'short film ')),
  short = (...a) => {
    const r = spawnSync('node', [path.join(ROOT, 'short.mjs'), ...a], { cwd: dir, encoding: 'utf8', input: a.input });
    return { code: r.status, ...JSON.parse(r.stdout) };
  };
/** The same without waiting, for films that can be made side by side. */
const start = (...a) =>
  new Promise((ok) =>
    execFile('node', [path.join(ROOT, 'short.mjs'), ...a], { cwd: dir, encoding: 'utf8' }, (e, out) =>
      ok({ code: e ? e.code : 0, ...JSON.parse(out) }),
    ),
  );
const freePort = () =>
  new Promise((ok) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
const sound = (f, rate, ...more) => {
  const b = raw('-i', f, '-ac', '1', '-ar', String(rate), ...more, '-f', 'f32le', '-');
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)));
};
const raw = (...a) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', ...a], { maxBuffer: 1e9 });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
};
const kept = [];
test.after(() => {
  for (const d of [dir, ...kept]) wipe(d);
});

/** How well the lips of a finished film match its sound. The fast camera zooms and shakes, so the window follows the mouth. */
function lips(r) {
  const tl = JSON.parse(fs.readFileSync(path.join(r.work, 'timeline.json'))),
    W = 250,
    H = 150,
    X = 960 - 200,
    Y = 687 - 150,
    dir3 = direct(tl),
    cuts = tl.tempo === 'fast' ? punches(tl) : null,
    keep = (v, a, b) => Math.min(b, Math.max(a, v));
  // pixels where the mouth is that are not skin (teeth, tongue, dark) = how far it is open
  const px = raw('-i', r.video, '-vf', `crop=400:300:${X}:${Y},format=rgb24`, '-f', 'rawvideo', '-'),
    n = px.length / (400 * 300 * 3),
    open = Array.from({ length: n }, (_, f) => {
      const t = f / tl.fps,
        q = dir3.place(t),
        c = cuts ? camera(tl, cuts, t) : { z: 1, x: 0, y: 0 },
        fy = q.top + q.s * 1.15,
        tx = keep(q.x + c.x - q.x * c.z, 1920 - 1920 * c.z, 0),
        ty = keep(fy + c.y - fy * c.z, 1080 - 1080 * c.z, 0);
      let k = 0;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const u = Math.round(tx + (960 - W / 2 + x) * c.z) - X,
            v = Math.round(ty + (612 + y) * c.z) - Y;
          if (u < 0 || v < 0 || u > 399 || v > 299) continue;
          const i = (f * 300 * 400 + v * 400 + u) * 3;
          if (px[i] < 90 || px[i + 2] > px[i + 1] * 0.86) k++;
        }
      return k;
    });
  assert.equal(n, Math.round(tl.dur * tl.fps));
  // the finished sound, less the music that is known to be in it: this is about the voice
  const au = sound(r.video, 24000),
    music = sound(path.join(r.work, 'music.wav'), 24000);
  music.forEach((x, i) => {
    au[i] -= x;
  });
  const loud = open.map((_, f) => {
    let e = 0;
    const a = Math.round((f / tl.fps) * 24000),
      z = Math.min(au.length, a + 800);
    for (let i = a; i < z; i++) e += au[i] ** 2;
    return Math.sqrt(e / 800);
  });
  const match = (one, two, lag) => {
      const x = [],
        y = [];
      for (let f = 8; f < n - 8; f++) {
        x.push(one[f - lag]);
        y.push(two[f]);
      }
      const m = (v) => v.reduce((a, b) => a + b, 0) / v.length,
        mx = m(x),
        my = m(y);
      let a = 0,
        b = 0,
        c = 0;
      x.forEach((v, i) => {
        a += (v - mx) * (y[i] - my);
        b += (v - mx) ** 2;
        c += (y[i] - my) ** 2;
      });
      return a / Math.sqrt(b * c);
    },
    corr = (lag) => match(open, loud, lag),
    plan = match(
      open,
      open.map((_, f) => dir3.at(f / tl.fps).mouth.jaw),
      0,
    );
  const lags = Array.from({ length: 13 }, (_, i) => i - 6),
    best = lags.reduce((a, b) => (corr(b) > corr(a) ? b : a)); // positive: lips lead the sound
  // every M, B and P must show closed lips on at least one frame
  const top = [...open].sort((a, b) => b - a)[Math.floor(n * 0.08)];
  let hit = 0,
    all = 0;
  for (const b of tl.beats)
    for (const p of b.phones || [])
      if ('pbm'.includes(p.p)) {
        all++;
        const f0 = Math.floor((b.sa + p.a - 0.06) * tl.fps),
          f1 = Math.ceil((b.sa + p.b) * tl.fps);
        if (Math.min(...open.slice(f0, f1 + 1)) < top * 0.16) hit++;
      }
  console.log(
    `${tl.tempo}: lips lead sound by ${best} frame(s), match ${corr(best).toFixed(2)}, follows the plan ${plan.toFixed(2)}, ${hit}/${all} closures visible, ${tl.dur.toFixed(1)} s`,
  );
  // fast speech is flatter, so its loudness says less about the mouth
  assert.ok(best >= 0 && best <= 2, `lips and sound are ${best} frames apart`);
  assert.ok(corr(best) > (tl.tempo === 'fast' ? 0.28 : 0.36), `weak match ${corr(best).toFixed(2)}`);
  assert.ok(plan > 0.9, `the picture does not follow the planned lips: ${plan.toFixed(2)}`);
  assert.ok(all >= 14);
  assert.equal(hit, all, `${hit} of ${all} lip closures are visible`);
  return tl.dur;
}
// always the standard presenter: the window and the colours below are made for it, not for the one saved on this PC
fs.writeFileSync(path.join(dir, 'plain.json'), '{}');
const LIPS =
    "look: plain.json\nvoice: af_heart\nMy mom may buy a big blue map.\nBob put paper boats in Papa's pool, and everybody laughed.",
  wide = ['--keep', '--quiet', '--music', 'on', '--size', '16:9'];

test('lipsync: measured in the finished file, from its pixels and its sound', () => {
  fs.writeFileSync(path.join(dir, 'lips.md'), LIPS);
  const r = short('lips.md', ...wide, '--tempo', 'balanced');
  assert.equal(r.code, 0, r.error);
  kept.push(r.work);
  lips(r);
});

test('lipsync: as good at a slow and a fast tempo', async () => {
  fs.writeFileSync(path.join(dir, 'pace.md'), LIPS);
  const [slow, fast] = await Promise.all(['slow', 'fast'].map((t) => start('pace.md', `${t}.mp4`, ...wide, '--tempo', t)));
  for (const x of [slow, fast]) {
    assert.equal(x.code, 0, x.error);
    kept.push(x.work);
  }
  assert.ok(lips(slow) > lips(fast) * 1.25);
});

test('the file plays everywhere: H.264, standard colour, AAC, ready to stream, sane loudness', () => {
  const f = path.join(dir, 'lips.mp4'),
    i = JSON.parse(
      spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f], { encoding: 'utf8' }).stdout,
    ),
    [v, a] = ['video', 'audio'].map((k) => i.streams.find((s) => s.codec_type === k));
  assert.deepEqual(
    [v.codec_name, v.pix_fmt, v.color_range, v.color_space, v.width, v.height, v.r_frame_rate, a.codec_name, a.sample_rate],
    ['h264', 'yuv420p', 'tv', 'bt709', 1920, 1080, '30/1', 'aac', '48000'],
  );
  const b = fs.readFileSync(f);
  assert.ok(b.indexOf('moov') < b.indexOf('mdat'));
  assert.ok(Math.abs(v.duration - a.duration) < 0.1);
  const l = spawnSync('ffmpeg', ['-i', f, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { encoding: 'utf8' }).stderr,
    m = JSON.parse(l.slice(l.lastIndexOf('{'), l.lastIndexOf('}') + 1));
  assert.ok(m.input_i > -21 && m.input_i < -13, `loudness ${m.input_i}`);
  assert.ok(m.input_tp < -0.5, `peak ${m.input_tp}`);
});

test('music: on the beat, and really gone when it is off', async () => {
  fs.writeFileSync(path.join(dir, 'tune.md'), 'Hi.\n[card Two: | One | Two]\n[me]\nBye.');
  const r = await Promise.all(
    ['on', 'off'].map((m) =>
      start('tune.md', `${m}.mp4`, '--keep', '--quiet', '--music', m, '--tempo', 'balanced', '--size', '16:9'),
    ),
  );
  for (const x of r) {
    assert.equal(x.code, 0, x.error);
    kept.push(x.work);
  }
  const tl = JSON.parse(fs.readFileSync(path.join(r[0].work, 'timeline.json')));
  const [on, off] = r.map((x) => sound(x.video, 48000)),
    db = (x, a, b) => {
      let e = 1e-12;
      for (let i = (a * 48000) | 0; i < b * 48000; i++) e += x[i] ** 2;
      return 10 * Math.log10(e / ((b - a) * 48000));
    };
  const v = tl.visuals[1],
    a = v.a + 0.7,
    b = v.b - 0.4;
  assert.ok(b - a > 0.5);
  assert.ok(db(on, a, b) > -36, `music ${db(on, a, b)}`);
  // only the soft ticks of the card are left
  assert.ok(db(off, a, b) < db(on, a, b) - 15, `without ${db(off, a, b)}`);
  assert.equal(fs.existsSync(path.join(r[1].work, 'music.wav')), false);
  for (const x of tl.visuals) assert.ok(Math.min(...tl.pulse.map((p) => Math.abs(p - x.a))) < 0.002);
});

test('a claim that is not true makes no video', () => {
  fs.writeFileSync(path.join(dir, 'page.html'), '<h1>Total: $45</h1>');
  fs.writeFileSync(path.join(dir, 'lie.md'), 'It says fifty.\n[web page.html | see Total: $50]\nSee?');
  const r = short('lie.md', '--quiet');
  assert.equal(r.code, 1);
  assert.match(r.error, /line 2: .*expected to see "Total: \$50", but it never appeared/);
  assert.ok(!fs.existsSync(path.join(dir, 'lie.mp4')));
});

test('a page that reacts on a timer is given its time', async () => {
  fs.writeFileSync(
    path.join(dir, 'save.html'),
    `<button onclick="setTimeout(() => localStorage.setItem('saved', 'yes'), 300)">Save</button>`,
  );
  fs.writeFileSync(
    path.join(dir, 'list.html'),
    `<h1></h1><script>document.querySelector('h1').textContent = localStorage.saved ? 'One saved' : 'Empty'</script>`,
  );
  const browser = await launch(),
    parts = [parseSteps('click Save | goto /list.html | see One saved', 1)],
    record = () => recordWeb(browser, { url: 'save.html', parts, cwd: dir, line: 1, size: { width: 760, height: 588 } });
  try {
    await Promise.all([record(), record(), record()]);
  } finally {
    browser.end();
  }
});

test('when a film fails, the port of its server is free as soon as it answers', async () => {
  const port = await freePort();
  fs.writeFileSync(
    path.join(dir, 'hello.js'),
    `require('http').createServer((q, s) => s.end('Hello')).listen(${port}, '127.0.0.1');`,
  );
  fs.writeFileSync(path.join(dir, 'port.md'), `server: node hello.js\n[web localhost:${port}/ | click Nope]\nHello.`);
  const r = await start('port.md', '--quiet');
  assert.match(r.error, /could not find "Nope"/);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`));
});

test('killed halfway: your server, the running command and the work folder are all gone', async () => {
  const at = (f) => path.join(dir, f),
    beat = (f) => {
      try {
        return Date.now() - Number(fs.readFileSync(at(f), 'utf8'));
      } catch {
        return Infinity;
      }
    },
    port = await freePort();
  const tick = (f) => `setInterval(() => require('fs').writeFileSync('${f}', String(Date.now())), 150);`,
    wait = (ms) => new Promise((r) => setTimeout(r, ms));
  fs.writeFileSync(
    at('server.js'),
    `${tick('server.beat')} require('http').createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end('<h1>Hello</h1>'); }).listen(${port}, '127.0.0.1');`,
  );
  fs.writeFileSync(at('slow.js'), tick('slow.beat'));
  fs.writeFileSync(
    at('kill.md'),
    `server: node server.js\n[web localhost:${port}/ | see Hello]\nHello.\n[run node slow.js]\nSlow.`,
  );
  const p = spawn(process.execPath, [path.join(ROOT, 'short.mjs'), 'kill.md'], { cwd: dir });
  let said = '';
  for (const o of [p.stdout, p.stderr])
    o.on('data', (d) => {
      said += d;
    });
  const running = () => beat('slow.beat') < 1000 && beat('server.beat') < 1000;
  let both = false; // remembered: on a busy PC the next beat can be late
  for (let i = 0; i < 800 && p.exitCode === null && !(both = running()); i++) await wait(150);
  assert.ok(both, `both should be running first, the film said: ${said}`);
  p.kill('SIGKILL');
  const left = () => fs.readdirSync(CACHE).filter((f) => f.startsWith(`work-${p.pid}-`)),
    stopped = () => beat('server.beat') > 2000 && beat('slow.beat') > 2000;
  for (let i = 0; i < 50 && !(stopped() && !left().length); i++) await wait(150);
  assert.ok(beat('server.beat') > 2000, 'the server is still running');
  assert.ok(beat('slow.beat') > 2000, 'the command is still running');
  assert.deepEqual(left(), []);
});
