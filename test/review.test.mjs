// Uses the review page like a person, both ways it can be opened. About 15 seconds. Run with: npm run test:review
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, wipe } from '../src/home.mjs';
import { launch } from '../src/browser.mjs';
import { pack, remember } from '../src/review.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'short review ')),
  SHOTS = process.env.SHOTS,
  films = [
    ['a-16x9.mp4', 640, 360, 440],
    ['a-9x16.mp4', 360, 640, 660],
  ].map(([n, w, h, hz]) => {
    const f = path.join(dir, n);
    assert.equal(
      spawnSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `testsrc2=s=${w}x${h}:r=30:d=6`,
        '-f',
        'lavfi',
        '-i',
        `sine=${hz}:d=6`,
        '-pix_fmt',
        'yuv420p',
        '-c:v',
        'libx264',
        '-g',
        '60',
        '-c:a',
        'aac',
        f,
      ]).status,
      0,
    );
    remember(
      f,
      {
        w: w * 3,
        h: h * 3,
        beats: [
          { a: 0, b: 3, line: 1, text: 'Hello.', mode: 'solo' },
          { a: 3, b: 6, line: 3, text: 'I ran it.', mode: 'panel' },
        ],
        visuals: [
          { a: 0, b: 3, line: 1, kind: 'me', arg: '' },
          { a: 3, b: 6, line: 2, kind: 'run', arg: 'npm test' },
        ],
      },
      'Hello.\n[run npm test]\nI ran it.',
      dir,
    );
    return f;
  });
const browser = await launch();
test.after(async () => {
  await browser.end();
  wipe(dir);
});
const start = (list = films) =>
  new Promise((ok, no) => {
    const p = spawn(process.execPath, [path.join(ROOT, 'short.mjs'), 'review', ...list], {
      env: { ...process.env, AGENT_SHORTS_NO_OPEN: '1' },
    });
    let out = '',
      err = '';
    const end = new Promise((r) =>
      p.on('exit', (code) => {
        r({ code, ...(out && JSON.parse(out)) });
        no(new Error(err));
      }),
    );
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.stderr.on('data', (d) => {
      err += d;
      const m = /http:\S+/.exec(err);
      if (m) ok({ p, url: m[0], end });
    });
  });
const open = async (url, size = { width: 1280, height: 760 }, before) => {
  const page = await (await browser.newContext({ viewport: size })).newPage();
  page.bad = [];
  page.on('console', (m) => m.type() === 'error' && page.bad.push(m.text()));
  page.on('pageerror', (e) => page.bad.push(String(e)));
  if (before) await page.addInitScript(before);
  await page.goto(url);
  await ready(page);
  return page;
};
const ready = (page) => page.waitForFunction(() => window.ready && document.querySelector('video').readyState > 1),
  state = (page) =>
    page.evaluate(() => {
      const v = document.querySelector('video');
      return { t: v.currentTime, paused: v.paused };
    });
/** Serves a packed page the way a website would. Returns its address. */
const host = async (t, folder) => {
  const types = { '.html': 'text/html', '.js': 'text/javascript' };
  const web = http.createServer((q, s) => {
    const f = path.join(folder, path.basename(q.url) || 'index.html');
    if (!fs.existsSync(f)) return s.writeHead(q.url === '/favicon.ico' ? 204 : 404).end();
    s.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise((ok) => web.listen(0, '127.0.0.1', ok));
  t.after(() => {
    web.closeAllConnections();
    web.close();
  });
  return `http://127.0.0.1:${web.address().port}/`;
};
/** Does something, and waits until the page has stored a draft with `text` in it. */
const stored = async (page, text, act) => {
  const saved = page.waitForResponse((r) => r.url().endsWith('/review/draft') && r.request().postData().includes(text));
  await act();
  await saved;
};
const point = async (page, x, y, x2, y2) => {
  const f = await page.locator('.frame').boundingBox(),
    at = (a, b) => [f.x + f.width * a, f.y + f.height * b];
  await page.mouse.move(...at(x, y));
  await page.mouse.down();
  if (x2) await page.mouse.move(...at(x2, y2), { steps: 5 });
  await page.mouse.up();
};
const seek = async (page, t) => {
    await page.evaluate((v) => {
      const i = document.querySelector('.bar input');
      i.value = v;
      i.dispatchEvent(new Event('input'));
    }, t);
    await page.waitForFunction((v) => {
      const e = document.querySelector('video');
      return !e.seeking && Math.abs(e.currentTime - v) < 0.05;
    }, t);
  },
  snap = (page, n) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${n}.png`) });

test('on this computer: pause, point, draw a box, edit, undo, close and come back, send', async () => {
  let run = await start(),
    page = await open(run.url);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.4);
  await point(page, 0.5, 0.5);
  assert.equal((await state(page)).paused, true);
  assert.equal(await page.locator('.write').count(), 0, 'the click that pauses does not start a note');
  await seek(page, 4);
  await point(page, 0.7, 0.3);
  await page.keyboard.type('Bigger text');
  await snap(page, 'spot');
  await page.keyboard.press('Enter');
  await point(page, 0.1, 0.3, 0.3, 0.8);
  await page.keyboard.type('Add glasses');
  await snap(page, 'box');
  await page.locator('.write').getByRole('button', { name: 'Add', exact: true }).click();
  await seek(page, 1);
  await page.keyboard.press('c');
  await page.keyboard.type('Too slow');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Edit comment 2' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(', please');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Delete comment 1' }).click();
  assert.equal(await page.locator('li.n').count(), 2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await point(page, 0.5, 0.5);
  await stored(page, 'Half a tho', () => page.keyboard.type('Half a tho'));
  await snap(page, 'three');
  run.p.kill();
  await run.end;
  run = await start();
  const old = page;
  page = await open(run.url);
  assert.equal(await page.locator('li.n').count(), 3);
  assert.equal(await page.locator('.write textarea').inputValue(), 'Half a tho');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '9:16' }).click();
  await page.waitForFunction(() => {
    const v = document.querySelector('video');
    return v.readyState > 1 && v.videoHeight > v.videoWidth;
  });
  await point(page, 0.5, 0.8);
  await page.keyboard.type('Move up');
  await page.keyboard.press('Enter');
  await page.getByLabel('Comment on the whole video').fill('Nice');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Slower voice');
  await page.locator('aside').getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Edit whole-video comment 1' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' one');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.keyboard.type('Never added');
  assert.equal(await page.locator('.thumb canvas').count(), 4);
  await snap(page, 'tall');
  await page.getByRole('button', { name: 'Send all 7 comments' }).click();
  await page.waitForFunction(() => window.sent);
  const r = await run.end;
  assert.equal(r.code, 0);
  assert.deepEqual(
    r.notes.map((n) => [n.note, n.video, n.at, n.line]),
    [
      ['Too slow', '16:9', '0:01.00', 1],
      ['Bigger text, please', '16:9', '0:04.00', 3],
      ['Add glasses', '16:9', '0:04.00', 3],
      ['Move up', '9:16', '0:00.00', 1],
    ],
  );
  assert.match(r.notes[1].where, /^screen \[run\], 70% 30%$/);
  assert.match(r.notes[2].where, /^presenter, 10% 30% to 30% 80%$/);
  assert.equal(r.notes[1].showing, '[run npm test]');
  assert.deepEqual(r.overall, ['Nice one', 'Slower voice', 'Never added']);
  assert.equal(r.pictures.length, 2);
  for (const f of r.pictures) assert.ok(fs.statSync(f).size > 5000);
  assert.equal(fs.readFileSync(r.script, 'utf8'), 'Hello.\n[run npm test]\nI ran it.');
  if (SHOTS) fs.copyFileSync(r.pictures[0], path.join(SHOTS, 'marked.jpg'));
  assert.deepEqual(page.bad, []);
  assert.deepEqual(
    old.bad.filter((e) => !/ERR_CONNECTION_REFUSED/.test(e)),
    [],
  );
});

test('as a claude.ai page: notes go out as one comment that wakes the agent, on a phone too', async (t) => {
  const out = path.join(dir, 'page'),
    p = pack(films, out);
  assert.deepEqual(p.files.map((f) => f.as).sort(), fs.readdirSync(out).sort());
  assert.doesNotMatch(
    fs.readFileSync(path.join(out, 'index.html'), 'utf8'),
    /[\\/]short review /,
    'no path from this PC is published',
  );
  assert.throws(() => pack(films, dir), /already holds other files/);
  const url = await host(t, out);
  const claude = () => {
    window.posted = [];
    window.can = 'available';
    const add = (kind) => async (a, b) => {
      if (window.refuse) throw { code: window.refuse, message: 'no' };
      window.posted.push([kind, a, b]);
      return { threadId: 'T', commentId: 'C' };
    };
    window.claude = {
      use: async (n) =>
        n === 'comments'
          ? {
              anchorFor: async () => ({ path: 'x', x: 1, y: 1 }),
              canSendToClaude: async () => window.can,
              create: add('create'),
              reply: add('reply'),
              sendToClaude: add('claude'),
            }
          : null,
    };
  };
  const page = await open(url, { width: 390, height: 780 }, claude);
  await page.locator('.bar').scrollIntoViewIfNeeded();
  await seek(page, 4);
  await point(page, 0.2, 0.5);
  await page.keyboard.type('Add glasses');
  await snap(page, 'phone');
  await page.keyboard.press('Enter');
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
    'nothing sticks out on a phone',
  );
  await page.reload();
  await ready(page);
  assert.equal(await page.locator('li.n').count(), 1, 'notes survive a reload');
  await page.evaluate(() => {
    window.refuse = 'consent_required';
  });
  const send = page.getByRole('button', { name: 'Send 1 comment' });
  await send.click();
  await page.getByText('were not sent').waitFor();
  await page.evaluate(() => {
    window.refuse = null;
  });
  await send.click();
  await page.waitForFunction(() => window.sent);
  await snap(page, 'sent');
  const posted = await page.evaluate(() => window.posted);
  assert.equal(posted.length, 1);
  assert.equal(posted[0][0], 'claude');
  assert.match(
    posted[0][1].text,
    /^1\. 0:04\.00 \| 16:9 \| presenter, 20% 50% \| \[run npm test\] \| line 3 "I ran it\."\n {3}Add glasses$/,
  );
  await page.reload();
  await ready(page);
  assert.equal(await page.locator('li.n').count(), 0);
  await page.evaluate(() => {
    window.can = 'no_session';
  });
  await page.getByRole('button', { name: 'Looks good, no changes' }).click();
  await page.waitForFunction(() => window.sent);
  assert.deepEqual(await page.evaluate(() => [window.posted[0][0], window.posted[0][1].text]), [
    'create',
    'Looks good, no changes.',
  ]);
  assert.match(await page.locator('.done').innerText(), /not connected right now/);
  assert.deepEqual(page.bad, []);
});

test('nothing written is lost, and the pictures show the moment of each note', async () => {
  const own = path.join(dir, 'own.mp4');
  fs.copyFileSync(films[0], own);
  let run = await start([own]),
    page = await open(run.url);
  const add = async (t, text) => {
      await seek(page, t);
      await page.keyboard.press('c');
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
    },
    count = () => page.locator('li.n').count();
  await add(1, 'one');
  await page.reload();
  await ready(page);
  assert.equal(await count(), 1, 'a note is kept at once');
  await add(5.5, 'two');
  await add(3, 'three');
  await page.getByRole('button', { name: 'Edit comment 2' }).click();
  await page.keyboard.type(' more');
  await page.getByRole('button', { name: 'Delete comment 2' }).click();
  assert.equal(await page.locator('.write').count(), 0);
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.equal(await count(), 3);
  await seek(page, 4.5);
  await point(page, 0.5, 0.95);
  await page.keyboard.insertText('long line of text '.repeat(30));
  const c = await page.locator('.write').boundingBox();
  assert.ok(c.y >= 0 && c.y + c.height <= 760, 'Add stays in the window');
  assert.equal(await page.getByRole('button', { name: 'Send all 4 comments' }).count(), 1);
  await page.getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.write').count(), 0);
  const other = await open(run.url);
  await page.getByLabel('Comment on the whole video').fill('x');
  await page.getByText('open in another tab').waitFor();
  await other.close();
  await page.reload();
  await ready(page);
  await seek(page, 4.5);
  await page.keyboard.press('c');
  await stored(page, '"half"', () => page.keyboard.type('half'));
  run.p.kill();
  await run.end;
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', films[0], '-t', '5.8', '-c', 'copy', own]).status, 0); // a new version, with notes not sent yet
  run = await start([own]);
  page = await open(run.url);
  assert.equal(await count(), 0);
  await page.getByText('Not sent yet').waitFor();
  await page.getByRole('button', { name: 'Add them here' }).click();
  assert.equal(await count(), 4);
  await page.getByRole('button', { name: 'Send all 4 comments' }).click();
  const r = await run.end;
  assert.deepEqual(
    r.notes.map((n) => n.note),
    ['one', 'three', 'half', 'two'],
  );
  const raw = (...a) =>
    spawnSync('ffmpeg', ['-v', 'error', ...a, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 1e8 }).stdout;
  for (const [i, t] of [1, 3, 4.5, 5.5].entries()) {
    const want = raw('-ss', String(t - 0.001), '-i', own, '-frames:v', '1', '-vf', 'scale=800:450'),
      near = raw('-ss', String(t - 0.5), '-i', own, '-frames:v', '1', '-vf', 'scale=800:450'),
      got = raw('-i', r.pictures[0], '-vf', `crop=800:450:${(i % 2) * 800}:${Math.floor(i / 2) * 490 + 40}`),
      diff = (a, b) => a.reduce((s, v, k) => s + Math.abs(v - b[k]), 0) / a.length;
    assert.equal(got.length, want.length);
    assert.ok(
      diff(got, want) < diff(got, near) * 0.5,
      `picture ${i + 1} shows its own moment (${diff(got, want).toFixed(1)}, half a second off is ${diff(got, near).toFixed(1)})`,
    );
  }
});

test('as a claude.ai page: a half failed send goes on, and other folders are left alone', async (t) => {
  const out = path.join(dir, 'page2'),
    mine = path.join(dir, 'mine');
  fs.mkdirSync(mine);
  fs.writeFileSync(path.join(mine, 'review.js'), 'MY CODE');
  assert.throws(() => pack(films, mine), /other files/);
  assert.equal(fs.readFileSync(path.join(mine, 'review.js'), 'utf8'), 'MY CODE');
  pack([films[0]], out);
  pack([films[1]], out);
  assert.equal(fs.readdirSync(out).filter((f) => /^film-/.test(f)).length, 1);
  pack(
    [
      path.join(
        out,
        fs.readdirSync(out).find((f) => /^film-/.test(f)),
      ),
    ],
    out,
  );
  assert.equal(fs.readdirSync(out).filter((f) => /^film-/.test(f)).length, 1);
  const page = await open(await host(t, out), undefined, () => {
    window.posted = [];
    const add = (kind) => async (a) => {
      if (window.posted.length === 1 && !window.failed1) {
        window.failed1 = true;
        throw { code: 'upstream_error', message: 'busy' };
      }
      window.posted.push(kind);
      return { threadId: 'T' };
    };
    window.claude = {
      use: async () => ({
        anchorFor: async () => ({}),
        canSendToClaude: async () => 'available',
        create: add('create'),
        reply: add('reply'),
        sendToClaude: add('claude'),
      }),
    };
  });
  await page.keyboard.press('c');
  await page.keyboard.insertText('word '.repeat(2000));
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Send 1 comment' }).click();
  await page.getByText('Not everything was sent').waitFor();
  await page.getByRole('button', { name: 'Send 1 comment' }).click();
  await page.waitForFunction(() => window.sent);
  assert.deepEqual(await page.evaluate(() => window.posted), ['create', 'reply', 'claude']);
});
