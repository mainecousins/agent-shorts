import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { execFileSync, fork, spawn, spawnSync } from 'node:child_process';
import { ROOT, wipe } from '../src/home.mjs';
import { parse, fill, nameDiffs } from '../src/script.mjs';
import { spoken, tokenize } from '../src/words.mjs';
import { mask, testCounts, runCommand, readDiff, readCode, parseSteps } from '../src/capture.mjs';
import { TEMPO, pace, buildTimeline } from '../src/timeline.mjs';
import { captions, buildEdit, textWidth } from '../src/edit.mjs';
import { compile, mouthAt, CLOSED } from '../stage/mouth.js';
import { checkLook, look, projectLook, resolveLook } from '../src/look.mjs';
import { score, render, stereo } from '../src/music.mjs';
import { rng } from '../stage/util.js';
import { camera, groups, punches } from '../stage/pop.js';
import { wrap } from '../stage/panel.js';
import { clean, tidy } from '../src/review.mjs';
import { lookFromSeed } from '../stage/traits.js';
import { draftOf, labels, letter, report, spot, unsent } from '../stage/notes.js';

const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'short test '));
  t.after(() => wipe(d));
  return d;
};
/** git in a folder, as somebody. Returns what it prints. */
const gitIn =
  (cwd) =>
  (...a) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

test('script: title, settings, visuals and lines', () => {
  const s = parse('# Hi there\nsize: tall\nHello.\n// a note\n[diff a.js]\nOne.\nTwo.\n[me]\nBye.');
  assert.equal(s.title, 'Hi there');
  assert.equal(s.cfg.size, 'tall');
  assert.deepEqual(
    s.beats.map((b) => [b.say, s.visuals[b.visual].kind]),
    [
      ['Hello.', 'me'],
      ['One.', 'diff'],
      ['Two.', 'diff'],
      ['Bye.', 'me'],
    ],
  );
});
test('script: a line that looks like a setting later on is still speech', () =>
  assert.equal(parse('Hello.\nspeed: it is twice as fast now.').beats[1].say, 'speed: it is twice as fast now.'));
test('script: mistakes name the line', () => {
  for (const [src, re] of [
    ['Hi\n[vidoe x]', /line 2: unknown visual "vidoe"/],
    ['[run]', /line 1: \[run\] needs/],
    ['[then click A]', /line 1: \[then/],
    ['[slide a.png]\n[me]\n[focus all]', /line 3: \[focus/],
    ['[run]', /for example \[run npm test\]/],
    ['', /empty/],
    ['size: big\nHi', /16:9, 9:16 or both/],
    ['[diff a\nHi', /line 1: .*end with \]/],
    ['speed: 9\nHi', /speed must be/],
  ])
    assert.throws(() => parse(src), re, src);
});
test('script: results are filled in, never invented', () => {
  assert.equal(fill('{passed} of {total}', { passed: 4, total: 5 }, 1), '4 of 5');
  assert.throws(() => fill('{passed} pass', null, 3), /line 3: \{passed\} needs a \[run/);
  assert.throws(() => fill('{passed} pass', { passed: null, cmd: 'x' }, 3), /could not read/);
});

test('script: a bare [diff] shows the last edit, uncommitted or else committed', async (t) => {
  const dir = tmp(t),
    git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'pipe' });
  const edit = (file, text, at) => {
    fs.writeFileSync(path.join(dir, file), text);
    fs.utimesSync(path.join(dir, file), at, at);
  };
  const shown = () => nameDiffs('Hi.\r\n[diff]\r\nBye.', dir);
  assert.throws(shown, /--cwd/, 'not a repo');
  git('init', '-q');
  edit('a.js', 'one\n', 1000);
  edit('my cart.js', 'one\n', 1000);
  git('add', '-A');
  git('commit', '-qm', '1');
  edit('a.js', 'two\n', 2000);
  edit('my cart.js', 'two\n', 3000);
  edit('cart.test.js', 'new\n', 4000);
  assert.deepEqual(shown(), { src: 'Hi.\r\n[diff my cart.js]\r\nBye.', diff: 'my cart.js' });
  git('add', '-A');
  git('commit', '-qm', '2');
  const { diff } = shown();
  assert.equal(diff, 'my cart.js @ HEAD~1..HEAD');
  assert.equal((await readDiff(diff, dir)).add, 1);
  edit('brand-new.js', 'new\n', 500);
  assert.equal(shown().diff, 'brand-new.js');
  assert.deepEqual(nameDiffs('[diff a.js]', dir), { src: '[diff a.js]' }, 'a named file is left alone');
});
test('a browser that does not close by itself is closed after the run', async (t) => {
  const home = tmp(t),
    running = (p) => p.exitCode === null && p.signalCode === null,
    stubborn = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
  t.after(() => stubborn.kill());
  fs.mkdirSync(path.join(home, 'cache'));
  const guard = fork(path.join(ROOT, 'src', 'guard.mjs'), ['tidy'], {
    env: { ...process.env, AGENT_SHORTS_HOME: home },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  guard.send({ browser: stubborn.pid });
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(running(stubborn), 'not while the run goes on');
  guard.disconnect();
  await once(guard, 'exit');
  assert.ok(!running(stubborn) || (await once(stubborn, 'exit')));
});
test('only the last three films stay, and nothing that is not ours any more is deleted', (t) => {
  const home = tmp(t),
    cache = path.join(home, 'cache'),
    out = path.join(home, 'out');
  for (const d of [cache, out]) fs.mkdirSync(d);
  const has = (...names) => names.map((n) => fs.existsSync(path.join(out, n)));
  /** Each step is a run of its own, like the real thing. `ago` makes the earlier films that many minutes old. */
  const step = (code, ago = 60) => {
    for (const f of fs.readdirSync(cache).filter((n) => n.startsWith('made-'))) {
      const at = fs.statSync(path.join(cache, f)).mtimeMs / 1000 - ago * 60;
      fs.utimesSync(path.join(cache, f), at, at);
    }
    const r = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import fs from 'node:fs';
      const { addFilm, stillWanted } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'recent.mjs')).href)});
      const { pruneCache } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'home.mjs')).href)});
      const film = (...names) => { for (const n of names) fs.writeFileSync(n, 'film ' + n); addFilm(names.map((n) => process.cwd() + ${JSON.stringify(path.sep)} + n)); };
      ${code}`,
      ],
      { cwd: out, encoding: 'utf8', env: { ...process.env, AGENT_SHORTS_HOME: home, AGENT_SHORTS_KEEP: '' } },
    );
    assert.equal(r.status, 0, r.stderr);
  };
  step(`film('1-16x9.mp4', '1-9x16.mp4', '1.jpg')`);
  step(`film('2.mp4')`);
  step(`film('3.mp4')`);
  assert.deepEqual(has('1-16x9.mp4', '1-9x16.mp4', '1.jpg', '2.mp4', '3.mp4'), [true, true, true, true, true]);
  step(`film('4.mp4')`);
  assert.deepEqual(has('1-16x9.mp4', '1-9x16.mp4', '1.jpg', '2.mp4', '3.mp4', '4.mp4'), [false, false, false, true, true, true]);
  step(`film('4.mp4')`); // the same name again is one film, not two
  assert.deepEqual(has('2.mp4', '3.mp4', '4.mp4'), [true, true, true]);
  fs.appendFileSync(path.join(out, '2.mp4'), ' edited by the user');
  fs.renameSync(path.join(out, '3.mp4'), path.join(out, 'mine.mp4'));
  for (const n of [5, 6, 7]) step(`film('${n}.mp4')`);
  assert.deepEqual(has('2.mp4', 'mine.mp4', '4.mp4', '5.mp4', '6.mp4', '7.mp4'), [true, true, false, true, true, true]);
  step(`stillWanted(process.cwd() + ${JSON.stringify(path.sep)} + '5.mp4'); film('8.mp4')`);
  assert.deepEqual(has('5.mp4', '6.mp4', '7.mp4', '8.mp4'), [true, false, true, true], 'a film under review stays');
  for (const n of ['a', 'b', 'c', 'd']) step(`film('${n}.mp4')`, 0);
  assert.deepEqual(has('a.mp4', 'b.mp4', 'c.mp4', 'd.mp4'), [true, true, true, true], 'several made in the same minutes');
  const old = new Date(Date.now() - 30 * 864e5);
  for (const f of ['review-script-x.md', 'voice-x.f32']) {
    fs.writeFileSync(path.join(cache, f), 'x');
    fs.utimesSync(path.join(cache, f), old, old);
  }
  step('pruneCache()');
  assert.deepEqual(
    ['review-script-x.md', 'voice-x.f32'].map((f) => fs.existsSync(path.join(cache, f))),
    [true, false],
    'scripts are kept',
  );
});
test('code: spaces at the end of a line take no extra row', () => {
  const rows = (s) => wrap(s, 19, 3).map((parts) => parts.map(([text]) => text).join(''));
  assert.equal(rows('const a = b;      ').length, 1);
  assert.equal(rows('=.ab//   a ,foo;b   ').length, 1);
  assert.deepEqual(rows('const total = price * quantity;'), ['const total = ', '    price * quantit', '    y;']);
});
test('command line: a mistake answers with the fix, and install copies both guides', (t) => {
  const home = tmp(t),
    tool = path.join(import.meta.dirname, '..', 'short.mjs'),
    short = (...args) => {
      const r = spawnSync(process.execPath, [tool, ...args], {
        encoding: 'utf8',
        env: { ...process.env, USERPROFILE: home, HOME: home },
      });
      return { code: r.status, ...JSON.parse(r.stdout) };
    };
  for (const [args, code, re] of [
    [['a.md', '--sise', '9:16'], 2, /--sise.*--size <value>/],
    [['a.md', '--cwd', '--sheet'], 2, /--cwd/],
    [['nope.md'], 1, /no script at nope\.md.*"-"/],
    [['review'], 1, /which video/],
  ]) {
    const r = short(...args);
    assert.deepEqual([r.ok, r.code], [false, code], args.join(' '));
    assert.match(r.error, re);
  }
  const { ok, installed } = short('install');
  assert.ok(ok);
  for (const name of ['SKILL.md', 'REFERENCE.md']) {
    const text = fs.readFileSync(path.join(path.dirname(installed), name), 'utf8');
    assert.ok(text.includes(tool.replaceAll('\\', '/')) && !text.includes('node short.mjs'), name);
  }
});
test('voice: developer words are said the way people say them', () => {
  for (const [w, s] of [
    ['src/auth.js', 'auth dot J S'],
    ['14/14', '14 of 14'],
    ['320ms', '320 milliseconds'],
    ['npm', 'N P M'],
    ['getUserName', 'get User Name'],
    ['$40.50', '40 dollars and 50 cents'],
    ['$1', '1 dollar'],
    ['$1,200.00', '1,200 dollars'],
    ['read/write', 'read write'],
    ['TCP/IP', 'T C P I P'],
    ['-5', 'minus 5'],
    ['404s', '4 oh 4 s'],
    ['30s', '30 seconds'],
    ['https://github.com/a/b', 'b'],
    ['`v2.1`', 'version 2.1'],
  ])
    assert.equal(spoken(w), s, w);
  const t = tokenize('Fixed - it `works`, now.');
  assert.deepEqual(
    t.map((x) => [x.text, x.pause]),
    [
      ['Fixed', '—'],
      ['it', ''],
      ['works,', ','],
      ['now.', '.'],
    ],
  );
});

test('lips: every M, B and P fully closes on screen, wherever the frames fall', () => {
  const vowels = ['ɑ', 'i', 'u', 'æ', 'O', 'A'],
    dur = 0.075;
  for (const c of CLOSED)
    for (const v of vowels)
      for (const w of vowels)
        for (let shift = 0; shift < 1 / 30; shift += 0.004) {
          const ph = [v, c, w].map((p, i) => ({ p, a: 0.3 + i * dur * 1.3, b: 0.3 + (i + 1) * dur * 1.3, s: 2 })),
            seg = compile(ph);
          let best = 0,
            jaw = 1;
          for (let f = 0; f < 30; f++) {
            const m = mouthAt(seg, f / 30 + shift, 1);
            best = Math.max(best, m.press);
            if (m.press > 0.97) jaw = Math.min(jaw, m.jaw);
          }
          assert.ok(
            best > 0.97 && jaw < 0.03,
            `${v}${c}${w} shift ${shift.toFixed(3)}: press ${best.toFixed(2)} jaw ${jaw.toFixed(2)}`,
          );
        }
});
test('lips: shapes differ the way they should', () => {
  const at = (p) => mouthAt(compile([{ p, a: 0, b: 0.3, s: 0 }]), 0.12, 0.8);
  assert.ok(at('ɑ').jaw > at('i').jaw * 2);
  assert.ok(at('i').wide > 0.5);
  assert.ok(at('u').wide < -0.6);
  assert.ok(at('f').fv > 0.9);
  assert.ok(at('l').tongue > 0.5);
  assert.equal(mouthAt([], 1, 1).jaw, 0);
});

test('proof: counts are read from common test runners', () => {
  const counts = [
    // node
    ['ℹ tests 14\nℹ pass 14\nℹ fail 0', 14, 0],
    // jest
    ['Test Suites: 2 passed, 2 total\nTests:       1 failed, 12 passed, 13 total\nTime: 3 s', 12, 1],
    // vitest
    [' Test Files  3 passed (3)\n      Tests  27 passed (27)', 27, 0],
    // pytest
    ['==== 3 failed, 20 passed, 1 skipped in 1.32s ====', 20, 3],
    // mocha
    ['  8 passing (12ms)\n  1 failing', 8, 1],
    // cargo
    ['test result: ok. 31 passed; 0 failed; 0 ignored', 31, 0],
    // go
    ['--- PASS: TestA (0.00s)\n--- PASS: TestB (0.00s)\nok  	x	0.1s', 2, 0],
    // playwright
    ['  5 passed (3.2s)', 5, 0],
    // ansi
    ['\x1b[1mTests:\x1b[0m \x1b[32m6 passed\x1b[39m, 6 total', 6, 0],
    // cargo two crates
    ['test result: ok. 3 passed; 0 failed\ntest result: ok. 4 passed; 0 failed', 7, 0],
    // dotnet
    ['Passed!  - Failed:     0, Passed:    45, Skipped:     0, Total:    45', 45, 0],
    // unittest
    ['Ran 9 tests in 0.004s\n\nOK', 9, 0],
    // rspec
    ['12 examples, 2 failures', 10, 2],
    // phpunit
    ['OK (5 tests, 9 assertions)', 5, 0],
    // minitest
    ['8 runs, 20 assertions, 1 failures, 0 errors, 0 skips', 7, 1],
    // bun
    [' 5 pass\n 0 fail', 5, 0],
    // playwright fail
    ['  1 failed\n    [chromium] a.spec.ts\n  4 passed (3.1s)', 4, 1],
    // a test name with a number
    ['✔ retries 3 failed logins\n20 passed in 1.1s', 20, 0],
    // unittest fail
    ['Ran 9 tests in 0.004s\n\nFAILED (failures=2, errors=1)', 6, 3],
    // and more ways to say it
    ['2 passed, 1 error in 0.50s', 2, 1],
    ['web:test: Tests:       1 failed, 12 passed, 13 total', 12, 1],
    ['ℹ pass 12\nℹ fail 2\nx\nℹ pass 5\nℹ fail 0', 17, 2],
    ['Tests: 5, Assertions: 9, Failures: 1.', 4, 1],
    ['Tests run: 5, Failures: 2', 3, 2],
    ['FAILED | 3 passed | 2 failed (5ms)', 3, 2],
    ['Test summary: total: 5, failed: 2, succeeded: 3', 3, 2],
    ['[  PASSED  ] 3 tests.\n[  FAILED  ] 2 tests, listed below:', 3, 2],
    ['12 examples, 0 failures, 3 pending', 9, 0],
    ['8 runs, 20 assertions, 0 failures, 0 errors, 2 skips', 6, 0],
    ['5 tests, 0 failures, 1 skipped', 4, 0],
    ['Ran 0 tests in 0.000s\n\nOK', 0, 0],
    ['===== 5 passed, 1 skipped in 0.12s =====', 5, 0],
    ['  3 passing (20ms)\n  1 failing', 3, 1],
    ['Tests:       12 passed, 12 total', 12, 0],
    ['Tests  2 failed | 5 passed (7)', 5, 2],
    ['OK (3 tests, 5 assertions)', 3, 0],
    ['test result: ok. 4 passed; 0 failed; 1 ignored', 4, 0],
    ['Failed!  - Failed:     1, Passed:     4, Skipped:     0, Total:     5', 4, 1],
  ];
  for (const [out, passed, failed] of counts) {
    const r = testCounts(out);
    assert.deepEqual([r.passed, r.failed], [passed, failed], out);
  }
  for (const x of ['built in 3 s', 'Found 0 errors. 0 failures', '0 failures']) assert.equal(testCounts(x).passed, null, x);
});
test('proof: a failing command stops the video, unless it is meant to fail', async (t) => {
  const d = tmp(t);
  fs.writeFileSync(path.join(d, 'bad.js'), 'console.log("boom"); process.exit(3)');
  fs.writeFileSync(path.join(d, 'ok.js'), 'console.log("fine")');
  fs.writeFileSync(path.join(d, 'hidden.js'), 'console.log("Tests: 2 failed, 5 passed, 7 total")');
  const failing = { expectFail: true },
    [bad, ok] = await Promise.all([
      runCommand('node bad.js', d, failing),
      runCommand('node ok.js', d),
      assert.rejects(runCommand('node hidden.js', d), /output says 2 failed/),
      assert.rejects(runCommand('no-such-program --x', d, failing), /could not run at all/),
      assert.rejects(runCommand('npm tset', d, failing), /could not run at all/),
      assert.rejects(runCommand('node bad.js', d), /failed \(exit 3\), so no video was made[\s\S]*boom/),
      assert.rejects(runCommand('node ok.js', d, failing), /should fail, but it passed/),
    ]);
  assert.equal(bad.code, 3);
  assert.equal(ok.lines[0][1], 'fine');
});
test('proof: a command that hangs is stopped', async (t) => {
  const d = tmp(t);
  fs.writeFileSync(path.join(d, 'h.js'), 'setInterval(()=>{},1e3)');
  await assert.rejects(runCommand('node h.js', d, { timeout: 900 }), /still running/);
});
test('secrets never reach the screen', () => {
  for (const s of [
    'sk-abcdefghijklmnop1234567890',
    'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'AKIAABCDEFGHIJKLMNOP',
    'API_KEY=supersecretvalue',
    'password: "hunter2hunter2"',
    'postgres://admin:hunter2pass@db.example.com/x',
    'Authorization: Bearer abcdef1234567890abcdef',
    '-----BEGIN RSA PRIVATE KEY-----',
    "  token: \u001b[32m'abcdefghij1234567890'\u001b[39m,",
    '\x1b[32mghp_abcdefghijklmnopqrstuvwxyz0123456789\x1b[39m',
    '"\x1b[34;1mpassword\x1b[0m": \x1b[32m"hunter22x"',
    'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    'DB_PASSWORD="hunter2 pass 9"',
    'password: hunter2&3xyz!',
    'password: correcthorsebattery',
    'Set-Cookie: session=abcdef1234567890',
    'Authorization: Bearer abcdefghijklmnopqrstuvwxyz',
    'whsec_abcdefghijklmnop1234',
    'GOCSPX-abcdefghijklmnop123',
    'https://hooks.slack.com/services/T000/B000/abcdef1234567890',
    `    ${'MIIEpAIBAAKCAQEA'.repeat(4)}`,
    `"${'MIIEpAIBAAKCAQEA'.repeat(4)}\\n" +`,
  ]) {
    const m = mask(s);
    assert.match(m, /••••/, s);
    assert.doesNotMatch(m, /supersecretvalue|hunter2|ghij|abcdef1234567890|wJalr|correcthorse|MIIE.*MIIE/, s);
  }
  for (const s of [
    'const token = getToken();',
    'password',
    'tokens: 1200',
    'task-list-of-things',
    "errors.password = 'Required!';",
    "passwordLabel: 'Password'",
    "password: 'Password is required.'",
    'const MAX_TOKENS = 100000;',
    'const TOKEN_EXPIRY = 3600000;',
    'const TOKEN_TYPES = Object.freeze({',
    'token: "string"',
    'tokenizer = "bert-base-2"',
    "tokenType: 'Bearer'",
    '.sk-fading-circle-container-inner {',
    '"csrf-token": "^2.0.1"',
    'const token = req.headers.token;',
    'const apiKey = process.env.API_KEY;',
    'token = user.sessionToken',
    '\x1b[32mok 12\x1b[0m',
  ])
    assert.equal(mask(s), s);
});

test('diff: changed, committed, new, deleted and plain files', async (t) => {
  const d = tmp(t),
    g = gitIn(d);
  g('init', '-q');
  fs.writeFileSync(path.join(d, 'a b.js'), 'one\ntwo\nthree\n');
  fs.writeFileSync(path.join(d, 'gone.js'), 'x\n');
  g('add', '-A');
  g('commit', '-qm', '1');
  await assert.rejects(readDiff('a b.js', d), /no changes in a b\.js/);
  fs.writeFileSync(path.join(d, 'a b.js'), 'one\n2\nthree\n');
  let r = await readDiff('a b.js', d);
  assert.deepEqual([r.add, r.del, r.rows.map((x) => x.k).join('')], [1, 1, ' -+ ']);
  assert.deepEqual(
    r.rows.map((x) => x.n),
    [1, 2, 2, 3],
  );
  g('commit', '-qam', '2');
  r = await readDiff('a b.js @ HEAD~1', d);
  assert.equal(r.add, 1);
  fs.writeFileSync(path.join(d, 'new.js'), 'n\n');
  r = await readDiff('new.js', d);
  assert.deepEqual([r.add, r.del], [1, 0]);
  g('add', '-A');
  g('commit', '-qm', '3');
  fs.writeFileSync(path.join(d, 'big.js'), Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n'));
  g('add', '-A');
  g('commit', '-qm', '4');
  g('mv', 'big.js', 'moved.js');
  await assert.rejects(readDiff('moved.js', d), /rename/);
  fs.appendFileSync(path.join(d, 'moved.js'), '\nmore');
  r = await readDiff('moved.js', d);
  assert.ok(r.add <= 2, `rename shown as +${r.add}`);
  fs.rmSync(path.join(d, 'gone.js'));
  r = await readDiff('gone.js', d);
  assert.deepEqual([r.add, r.del], [0, 1]);
  fs.writeFileSync(path.join(d, 'o.js'), 'a\n');
  fs.writeFileSync(path.join(d, 'n.js'), 'b\n');
  r = await readDiff('o.js n.js', d);
  assert.deepEqual([r.add, r.del, r.name], [1, 1, 'n.js']);
  await assert.rejects(readDiff('x @ --output=evil', d), /not a git ref/);
  await assert.rejects(readDiff('nope.js', d));
});
test('code: line ranges', (t) => {
  const d = tmp(t);
  fs.writeFileSync(path.join(d, 'a.js'), Array.from({ length: 50 }, (_, i) => `l${i + 1}`).join('\n'));
  const r = readCode('a.js:10-12', d);
  assert.deepEqual(
    r.rows.map((x) => [x.n, x.s]),
    [
      [10, 'l10'],
      [11, 'l11'],
      [12, 'l12'],
    ],
  );
  assert.throws(() => readCode('a.js:90', d), /only 50 lines/);
});
test('browser steps are checked before anything runs', () => {
  assert.deepEqual(parseSteps('type Email = a = b | click Log in', 1), [
    { do: 'type', arg: 'Email = a = b' },
    { do: 'click', arg: 'Log in' },
  ]);
  assert.throws(() => parseSteps('clik Save', 4), /line 4: unknown step/);
  assert.throws(() => parseSteps('type Email', 4), /Field = value/);
});

test('pacing: dead time is cut, order is kept', () => {
  const p = pace([1, 1.1, 9, 9.1], 0, 10, 20);
  assert.ok(p.length < 2.6);
  for (let i = 1; i < p.map.length; i++) assert.ok(p.map[i][0] >= p.map[i - 1][0] && p.map[i][1] >= p.map[i - 1][1]);
  assert.equal(p.map.at(-1)[1], 10);
});

const fakeVoice = (dur, words = ['Hello', 'there.']) => ({
  dur,
  pcm: new Float32Array(dur * 24000).fill(0.1),
  phones: [{ p: 'ɑ', a: 0.1, b: dur - 0.1, s: 2 }],
  words: words.map((text, i) => ({
    text,
    a: (i * dur) / words.length,
    b: ((i + 1) * dur) / words.length - 0.02,
    end: /\.$/.test(text) ? '.' : '',
  })),
});
const film = (src, voices, shots, extra) => {
  const s = parse(src);
  s.beats.forEach((b, i) => {
    b.text = b.say;
    if (b.say) b.voice = i;
  });
  Object.assign(s.cfg, { set: ['#c6cff8', '#a7b4ee'], lookData: {} }, extra);
  return buildTimeline(s, voices, shots);
};
test('timeline: scenes touch, never overlap, and a stamp only follows its result', () => {
  const run = {
      cmd: 'npm test',
      code: 0,
      seconds: 2,
      passed: 4,
      failed: 0,
      lines: [
        [0.1, 'a'],
        [1.9, 'b'],
      ],
    },
    tl = film(
      '# T\nHi.\n[run npm test]\nIt ran.\n[me]\nBye.',
      [1, 1, 1].map((x) => fakeVoice(x)),
      [null, run, null],
    );
  for (let i = 1; i < tl.beats.length; i++) assert.ok(Math.abs(tl.beats[i].a - tl.beats[i - 1].b) < 1e-6);
  const v = tl.visuals[1];
  assert.equal(tl.stamps[0].text, '4 passed');
  assert.ok(tl.stamps[0].t >= v.a + v.doneAt && tl.stamps[0].until <= v.b);
  assert.ok(tl.dur >= tl.beats.at(-1).b);
});
test('captions: fit the space and light each word once, in order', () => {
  const words = 'This is a rather long sentence that certainly does not fit on one line of captions at this size.'.split(' '),
    v = fakeVoice(6, words),
    tl = film(words.join(' '), [v], [null]),
    lines = captions(tl.beats[0], 46, 1040);
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(l.w <= 1040);
  assert.deepEqual(
    lines.flatMap((l) => l.words.map((w) => w.text)),
    words,
  );
  for (let i = 1; i < lines.length; i++) assert.ok(lines[i].a >= lines[i - 1].b - 1e-6);
  assert.ok(textWidth('iii', 40) < textWidth('WWW', 40));
});
test('graphics stay inside the frame and the film', () => {
  for (const size of ['wide', 'tall']) {
    const tl = film(`# A long title that needs several lines to fit\nsize: ${size}\nHi there.`, [fakeVoice(2)], [null]),
      { graphics } = buildEdit(tl);
    assert.deepEqual([...new Set(graphics.map((s) => s.kind))].sort(), ['line', 'rect', 'text']);
    for (const s of graphics) {
      const width = s.kind === 'text' ? textWidth(s.text, s.size) : (s.w ?? s.dx),
        left = s.x - { text: { left: 0, center: width / 2 }[s.align], rect: width / 2, line: 0 }[s.kind];
      assert.ok(left >= 0 && left + width <= tl.w && s.y > 0 && s.y < tl.h, JSON.stringify(s));
      assert.ok(s.from >= 0 && s.to <= tl.dur, JSON.stringify(s));
    }
  }
});
test('look: typos are refused', () => {
  assert.throws(() => checkLook({ skin: 'red' }), /color like/);
  assert.throws(() => checkLook({ hat: true }), /no trait called "hat"/);
  assert.throws(() => checkLook([]), /JSON object/);
  checkLook({ hair: 'buns', skin: '#8d5a3c', voice: 'am_puck', glasses: true, set: ['#ffffff', '#eeeeee'] });
});

test('size: 16:9, 9:16 or both, and the command line wins', () => {
  assert.equal(parse('Hi').cfg.sizes, null, 'follows the tempo');
  assert.deepEqual(parse('size: wide\nHi').cfg.sizes, ['wide']);
  assert.deepEqual(parse('size: 9:16\nHi').cfg.sizes, ['tall']);
  assert.deepEqual(parse('size: both\nHi').cfg.sizes, ['wide', 'tall']);
  assert.deepEqual(parse('size: 16:9\nHi', { size: '9:16' }).cfg.sizes, ['tall']);
});

test('more secrets, and more ordinary code', () => {
  const hide = [
    'SECRET_KEY=abc123def456ghi',
    'AWS_SECRET_KEY="abc123def456ghi"',
    'STRIPE_SECRET_KEY: abc123def456ghi',
    'secretKey: "abc123def456"',
    'OPENAI_KEY=abc123def456ghi',
    'ENCRYPTION_KEY=abc123def456ghi',
    'SUPABASE_SERVICE_ROLE_KEY=abc123def456ghi',
    '{"password":"12345678"}',
    'password=12345678',
    '"apiKey": "AbCdEfGhIjKlMnOp"',
    'Cookie: a=1; session=abcdef123456',
    'mytool --password hunter2pass',
    'mytool --token abcdef123456789',
    'curl -u admin:hunter2pass https://x.y',
    'DB_PASSWORD=hunter2pass',
  ];
  const keep = [
    'login({ password: hashedPassword, token: accessToken })',
    'const password = userPassword;',
    'const token = tokens[i];',
    'const token = match[1];',
    'token = next_token',
    'password: user?.password',
    'password: Option<String>,',
    'password: []byte',
    'token: AuthToken;',
    'api_key: Optional[str] = None',
    "error.password = 'Must be at least 8 characters'",
    "password: 'Passwörter stimmen nicht überein!'",
    "password: 'パスワードが一致しません'",
    "password: 'Пароли не совпадают!'",
    'docker run -u 1000:1000 img',
    'const PRIMARY_KEY = "user_id";',
    'max_tokens: 4096',
    'type="password"',
  ];
  for (const x of hide) assert.match(mask(x), /•/, x);
  for (const x of keep) assert.equal(mask(x), x);
});
test('review: a note knows what it points at and which line was spoken', () => {
  const s = film(
      '# T\nHi.\n[code a.js]\nLook here.\n[me]\nBye.',
      [1, 1, 1].map((x) => fakeVoice(x)),
      [null, { lines: ['a'], title: 'a.js', from: 1 }, null],
    ),
    info = { w: s.w, h: s.h, beats: s.beats, scenes: s.visuals.map((v) => ({ ...v, arg: v.arg ?? '' })) },
    mid = (i) => (s.beats[i].a + s.beats[i].b) / 2;
  assert.equal(spot(info, mid(1), 0.7, 0.4), 'screen [code]');
  assert.equal(spot(info, mid(1), 0.7, 0.904), 'caption');
  assert.equal(spot(info, mid(1), 0.15, 0.5), 'presenter');
  assert.equal(spot(info, mid(0), 0.7, 0.4), 'title');
  assert.equal(spot(info, mid(2), 0.5, 0.5), 'presenter');
  const rows = report(
    [
      { id: 'b', f: 0, t: mid(2), text: 'second' },
      { id: 'a', f: 0, t: mid(1), x: 0.6, y: 0.2, w: 0.2, h: 0.2, text: 'first' },
    ],
    [{ name: 'a.mp4', info }],
  );
  assert.deepEqual(
    rows.map((r) => [r.n, r.note, r.saying]),
    [
      [1, 'first', 'Look here.'],
      [2, 'second', 'Bye.'],
    ],
  );
  assert.match(rows[0].where, /^screen \[code\], 60% 20% to 80% 40%$/);
});
test('review: notes are cleaned, and long ones are split without losing a word', () => {
  assert.deepEqual(clean([{ id: 1, f: 9, t: -4, x: 3, y: 0.5, w: 9, h: NaN, text: ' hi ', evil: 1 }, { text: '  ' }], 2), [
    { id: '1', f: 1, t: 0, text: 'hi', x: 1, y: 0.5 },
  ]);
  const text = 'žluťoučký kůň 🐎 '.repeat(700).trim(),
    parts = letter([{ n: 1, at: '0:01.0', note: text }], ['All good\u0000']);
  assert.ok(parts.length > 3);
  for (const p of parts) assert.ok(new TextEncoder().encode(p).length <= 4096);
  assert.equal(
    parts
      .map((p) => p.replace(/^\(part.*\n/, ''))
      .join('')
      .replace(/\s/g, '')
      .includes(text.replace(/\s/g, '')),
    true,
  );
  assert.match(parts.at(-1), /Whole video: All good$/);
  assert.deepEqual(letter([], []), ['Looks good, no changes.']);
});
test('review: nothing private leaves in a scene description, and nothing is cut in silence', () => {
  assert.equal(
    tidy('web', 'localhost:3000/login?token=SECRETTOKEN&x=1 | type Password = hunter2 | click Really? yes | see Hi'),
    'localhost:3000/login | type Password = ... | click Really? yes | see Hi',
  );
  assert.doesNotMatch(tidy('run', 'curl -s --token abc123def456 https://api.test/v1'), /abc123/);
  assert.match(tidy('run', 'curl https://api.test/v1'), /https:\/\/api\.test\/v1/);
  assert.equal(tidy('image', 'C:\\Users\\me\\private client\\a.png'), 'a.png');
  assert.equal(tidy('web', '/home/me/x/page.html | see A'), 'page.html | see A');
  assert.equal(tidy('compare', 'demo/a.png demo/b.png'), 'demo/a.png demo/b.png');
  assert.throws(() => clean([{ text: 'x'.repeat(20001) }], 1), /20000 characters/);
  assert.throws(() => clean(Array(1001).fill({ text: 'a' }), 1), /1000/);
});
test('review: films get names that tell them apart, and unsent notes are carried on', () => {
  assert.deepEqual(labels(['a-16x9.mp4', 'a-9x16.mp4']), ['16:9', '9:16']);
  assert.deepEqual(labels(['old-16x9.mp4', 'new-16x9.mp4']), ['old-16x9.mp4', 'new-16x9.mp4']);
  assert.deepEqual(labels(['out.mp4', 'out.mp4']), ['1. out.mp4', '2. out.mp4']);
  assert.equal(unsent({ notes: [], overall: '' }), undefined);
  assert.deepEqual(draftOf({ notes: [], overall: 'from before' }).notes, [{ id: 'whole', all: true, text: 'from before' }]);
  assert.deepEqual(
    unsent({
      notes: [{ id: 'a', text: 'old' }],
      typing: { id: 'a', text: 'new' },
      left: { notes: [{ id: 'b', text: 'b' }], overall: 'all' },
    }),
    {
      notes: [
        { id: 'b', text: 'b' },
        { id: 'whole', all: true, text: 'all' },
        { id: 'a', text: 'new' },
      ],
    },
  );
  const film = {
    w: 1920,
    h: 1080,
    beats: [{ a: 0, b: 3, cap: [0.5, 2.4], text: 'Hi.', mode: 'solo' }],
    scenes: [{ a: 0, b: 3, kind: 'me' }],
  };
  assert.equal(spot(film, 1, 0.5, 0.9), 'caption');
  assert.equal(spot(film, 2.8, 0.5, 0.9), 'presenter');
  assert.equal(letter([{ n: 1, at: '0', note: 'می\u200cخواهم \u202ex' }], [])[0].endsWith('می\u200cخواهم x'), true);
});

/** A film with scenes of the given lengths: [kind, seconds, more]. Someone speaks in all but the last part of each. */
const filmOf = (list, title = 'T') => {
  let t = 0;
  const beats = [],
    visuals = [],
    stamps = [];
  for (const [kind, len, o = {}] of list) {
    visuals.push({ kind, a: t, b: t + len, continues: kind === 'then', ...o.v });
    if (!o.quiet)
      beats.push({ a: t, b: t + len, sa: t + 0.3, text: `${kind} ${len}`, words: [{ a: 0, b: Math.max(0.2, len - 0.7) }] });
    else beats.push({ a: t, b: t + len, sa: t, text: '' });
    if (o.stamp != null) stamps.push({ t: t + o.stamp, big: true, ok: o.ok ?? true, until: t + len });
    t += len;
  }
  return { title, dur: t + 0.9, beats, visuals, stamps };
};
test('music: scenes start on the beat, a result changes the harmony, and it ends after the last word', () => {
  const tl = filmOf([
      ['me', 2.9],
      ['diff', 4.7],
      ['run', 4.3, { stamp: 2.1 }],
      ['me', 2.6],
    ]),
    s = score(tl),
    near = (t) => Math.min(...s.beats.map((b) => Math.abs(b - t)));
  for (const v of tl.visuals) assert.ok(near(v.a) < 0.002, `${v.kind} at ${v.a} is ${near(v.a)} s off the beat`);
  const bar = s.bars.find((b) => Math.abs(b.t - 9.7) < 0.002);
  assert.equal(bar?.chord, 'G');
  assert.ok(s.notes.some((n) => n.kind === 'pluck' && Math.abs(n.t - 9.7) < 0.002));
  const word = tl.beats.at(-1).sa + 1.9,
    end = s.beats.at(-1);
  assert.ok(end > word && end < word + 0.3);
  assert.deepEqual(score(tl), s);
  assert.notDeepEqual(score({ ...tl, title: 'Another film' }).notes, s.notes);
  const bad = score(
    filmOf([
      ['me', 2.9],
      ['run!', 5, { stamp: 2.1, ok: false }],
      ['me', 2.6],
    ]),
  );
  assert.equal(bad.bars.find((b) => Math.abs(b.t - 5) < 0.002)?.chord, 'Em');
});
test('music: 400 random films keep an even beat', () => {
  const r = rng(3),
    kinds = ['me', 'diff', 'run', 'web', 'then', 'card', 'compare', 'image'];
  for (let i = 0; i < 400; i++) {
    const list = Array.from({ length: 1 + Math.floor(r() * 9) }, (_, k) => {
        const kind = k ? kinds[Math.floor(r() * 8)] : 'me',
          len = 1.2 + r() * 8;
        return [
          kind === 'then' && !k ? 'me' : kind,
          len,
          {
            quiet: r() < 0.15,
            ...(kind === 'run' && { stamp: Math.min(len - 0.3, 1 + r() * 3), ok: r() < 0.8 }),
            ...(kind === 'compare' && { v: { wipeAt: len * 0.4 } }),
          },
        ];
      }),
      tempo = ['balanced', 'slow', 'fast'][i % 3],
      tl = { ...filmOf(list, `film ${i}`), tempo },
      s = score(tl),
      why = `${tempo} ${JSON.stringify(list)}`,
      [lo, hi] = { slow: [48, 130], balanced: [60, 165], fast: [80, 215] }[tempo];
    for (const v of tl.visuals)
      if (!v.continues && v.a < s.beats.at(-1)) assert.ok(Math.min(...s.beats.map((b) => Math.abs(b - v.a))) < 0.002, why);
    for (let k = 1; k < s.beats.length; k++) {
      const bpm = 60 / (s.beats[k] - s.beats[k - 1]);
      assert.ok(bpm > lo && bpm < hi, `${bpm} ${why}`);
    }
    for (const x of tl.stamps)
      if (x.t < s.beats.at(-1) - 0.06)
        assert.equal(s.bars.find((b) => Math.abs(b.t - x.t) < 0.003)?.chord, x.ok ? 'G' : 'Em', `result at ${x.t} ${why}`); // every result is heard, exactly when it shows
    assert.ok(
      s.beats.at(-1) <= tl.dur - 0.4 && s.notes.every((n) => n.t >= 0 && n.t < tl.dur && n.v > 0 && (n.f == null || n.f > 40)),
      why,
    );
    assert.ok(
      s.bars.every((b) => b.n > 0),
      why,
    );
  }
});
test('music: plays on when there is much to see after the last word, and a film that ends on a failure does not end happily', () => {
  for (const tempo of ['slow', 'balanced', 'fast']) {
    const long = {
      ...filmOf([
        ['me', 3],
        ['web', 16],
      ]),
      tempo,
    };
    long.beats[1].words = [{ a: 0, b: 1.4 }];
    const s = score(long);
    assert.ok(s.beats.at(-1) > long.dur - 2.4);
    for (let t = 5; t < long.dur - 3; t++)
      assert.ok(
        s.notes.some((n) => n.kind !== 'pad' && n.t >= t && n.t < t + 1),
        `nothing happens at ${t}`,
      );
    const last = (ok) => {
      const f = {
          ...filmOf([
            ['me', 3],
            ['run!', 3.6, { stamp: 2.95, ok }],
          ]),
          tempo,
        },
        q = score(f);
      return q.notes.filter((n) => n.kind === 'pad').at(-1).f;
    };
    assert.notEqual(last(false), last(true));
  }
});
test('music: quiet under the voice, there between the words, and silent at the end', () => {
  const tl = filmOf([
      ['me', 3],
      ['web', 6, { quiet: true }],
      ['me', 3],
    ]),
    [L, R] = render(score(tl)),
    db = (a, b) => {
      let e = 0;
      for (let i = (a * 48000) | 0; i < b * 48000; i++) e += (L[i] ** 2 + R[i] ** 2) / 2;
      return 10 * Math.log10(e / ((b - a) * 48000));
    };
  assert.equal(L.length, Math.ceil(tl.dur * 48000));
  assert.ok(L.every(Number.isFinite) && R.every(Number.isFinite));
  assert.ok(db(1, 2.4) < -30, `${db(1, 2.4)} under the voice`);
  assert.ok(db(4.5, 8.5) > -30 && db(4.5, 8.5) > db(1, 2.4) + 7);
  assert.ok(Math.abs(L.at(-1)) < 0.001);
  assert.ok(
    L.some((x, i) => Math.abs(x - R[i]) > 0.001),
    'stereo',
  );
  assert.equal(stereo([L, R]).length, 44 + L.length * 4);
});
test('music: on, off, or as saved', () => {
  assert.equal(parse('music: off\nHi').cfg.music, false);
  assert.equal(parse('music: on\nHi').cfg.music, true);
  assert.equal(parse('Hi').cfg.music, null);
  assert.equal(parse('music: off\nHi', { music: 'on' }).cfg.music, true);
  assert.throws(() => parse('music: jazz\nHi'), /music must be on or off/);
  assert.deepEqual(checkLook({ music: false }), { music: false });
  assert.throws(() => checkLook({ music: 'off' }), /music/);
});

test('tempo: names, the saved choice, and the same script gets shorter as it gets faster', () => {
  for (const [w, x] of [
    ['slow', 'slow'],
    ['Detailed', 'slow'],
    ['balanced', 'balanced'],
    ['fast', 'fast'],
    ['TikTok', 'fast'],
    ['brainrot', 'fast'],
  ])
    assert.equal(parse(`tempo: ${w}\nHi`).cfg.tempo, x);
  assert.equal(parse('Hi').cfg.tempo, null);
  assert.throws(() => parse('tempo: warp\nHi'), /tempo must be slow, balanced or fast/);
  for (const k of ['tempo', 'music', 'size'])
    for (const v of ['constructor', '__proto__'])
      assert.throws(() => parse(`${k}: ${v}\nHi`), new RegExp(`line 1: ${k} must be .*not "${v}"`));
  assert.throws(
    () => parse('# T\nmusic: it now plays under every video, always.\nHi'),
    /line 2: music must be on or off, not "it now plays/,
  );
  assert.throws(() => parse('music: on\nHi', { music: 'jazz' }), /^Error: music must be on or off, not "jazz"/);
  assert.throws(() => checkLook({ tempo: 'quick' }), /use slow, balanced or fast/);
  const s = parse('# T\nHi there.\n[diff a]\nOne two three.\n[card A: | b | c]\n[me]\nBye?'),
    rows = Array.from({ length: 12 }, (_, i) => ({ k: i % 2 ? '+' : ' ', n: i, s: 'x' }));
  const film = (tempo, size = 'wide') => {
    const k = TEMPO[tempo].speed,
      voices = s.beats
        .filter((b) => b.say)
        .map((b) => ({
          dur: 1.2 / k,
          phones: [],
          words: b.say.split(' ').map((w, i, a) => ({
            text: w,
            a: (i * 1.2) / k / a.length,
            b: ((i + 0.9) * 1.2) / k / a.length,
            end: i === a.length - 1 ? '.' : '',
          })),
          pcm: new Float32Array(100),
        }));
    let v = 0;
    const vis = s.visuals.map((x) => ({ ...x, items: ['A:', 'b', 'c'] }));
    return buildTimeline(
      {
        title: 'T',
        cfg: { fps: 30, size, tempo, set: ['#c6cff8', '#a7b4ee'] },
        visuals: vis,
        beats: s.beats.map((b) => ({ ...b, text: b.say, voice: b.say ? v++ : undefined })),
      },
      voices,
      [null, { rows, name: 'a' }, null, null],
    );
  };
  const [slow, mid, fast] = ['slow', 'balanced', 'fast'].map((t) => film(t));
  assert.ok(slow.dur > mid.dur * 1.25 && mid.dur > fast.dur * 1.25, `${slow.dur} ${mid.dur} ${fast.dur}`);
  assert.ok(slow.visuals[1].b - slow.visuals[1].a > 6, 'time to read six new lines');
  for (const f of [slow, mid, fast, film('fast', 'tall')]) {
    const m = score(f);
    assert.ok(
      m.bpm >= { slow: 72, balanced: 92, fast: 124 }[f.tempo] && m.bpm <= { slow: 88, balanced: 112, fast: 144 }[f.tempo],
    );
    for (const v of f.visuals) assert.ok(Math.min(...m.beats.map((b) => Math.abs(b - v.a))) < 0.002);
    f.beats.forEach((b, i) => {
      if (i) assert.equal(b.a, f.beats[i - 1].b);
    });
  }
  assert.equal(
    buildEdit(fast).graphics.length < buildEdit(mid).graphics.length,
    true,
    'the fast captions are drawn on the stage',
  );
  const cuts = punches(fast);
  assert.ok(cuts.length > 3 && cuts.every((c, i) => !i || c.t > cuts[i - 1].t));
  for (let t = 0; t < fast.dur; t += 0.02) {
    const c = camera(fast, cuts, t);
    const on = fast.beats.find((b) => t < b.b);
    if (on?.mode === 'panel' && !fast.stamps.some((s) => s.big && t >= s.t && t < s.t + 0.5))
      assert.ok(1152 + (1872 - 1152) * c.z < 1910, 'the screen stays in the picture');
    assert.ok(c.z >= 1 && c.z < 1.4 && Math.abs(c.x) <= ((c.z - 1) * 1080) / 2 + 1);
  }
});
test('title: the presenter stays clear of it for as long as it shows', () => {
  const tl = film('# Title\nOne line.\nAnother line.\n[me]\nBye.', [fakeVoice(1), fakeVoice(1), fakeVoice(1)], [null, null]);
  assert.deepEqual(
    tl.beats.map((b) => b.mode),
    ['title', 'title', 'solo'],
  );
  assert.equal(tl.beats[1].b, tl.visuals[0].b);
});
test('tempo: fast captions show one to three words, each at its time', () => {
  const at = (l) => ({ sa: 1, b: 9, words: l.map(([text, a, b, end = '']) => ({ text, a, b, end })) }),
    g = groups(
      at([
        ['Now', 0, 0.2],
        ['price', 0.2, 0.5],
        ['is', 0.5, 0.6],
        ['multiplied', 0.6, 1.1],
        ['by', 1.1, 1.2],
        ['quantity.', 1.2, 1.8, '.'],
        ['It', 2.6, 2.8],
        ['works.', 2.8, 3, '.'],
      ]),
    );
  assert.deepEqual(
    g.map((x) => x.words.map((w) => w.text).join(' ')),
    ['Now price is', 'multiplied by', 'quantity.', 'It works.'],
  );
  g.forEach((x, i) => {
    assert.ok(x.a < x.b);
    if (i) assert.ok(x.a >= g[i - 1].b - 1e-9);
  });
});
test('checks: at every tempo each one has a label and an outline long enough to see', () => {
  const r = rng(11),
    least = { slow: 1.4, balanced: 0.9, fast: 0.7 },
    lastOne = { slow: 3, balanced: 2.2, fast: 1.3 };
  for (let i = 0; i < 300; i++) {
    const tempo = ['slow', 'balanced', 'fast'][i % 3],
      events = [],
      points = [];
    let t = 0.3 + r();
    const n = 1 + Math.floor(r() * 5);
    for (let k = 0; k < n; k++) {
      if (r() < 0.5) {
        events.push({ k: r() < 0.3 ? 'scroll' : 'click', t, at: [50, 50], box: [10, 20, 80, 30] });
        points.push(t);
        t += 0.1 + r() * 2;
      }
      events.push({ k: r() < 0.2 ? 'not' : 'see', t, text: `thing ${k}`, box: [10, 60, 90, 30] });
      t += r() < 0.3 ? 0 : 0.02 + r();
    }
    points.push(...Array.from({ length: Math.floor(r() * 30) }, () => r() * t));
    events.forEach((e) => {
      if (e.k === 'not') delete e.box;
    });
    const s = parse(`tempo: ${tempo}\n[web a.html]\nHello there.`);
    s.beats[0].text = 'Hello there.';
    s.beats[0].voice = 0;
    Object.assign(s.cfg, { size: i % 2 ? 'wide' : 'tall', set: ['#c6cff8', '#a7b4ee'] });
    const tl = buildTimeline(
        s,
        [fakeVoice(0.5 + r() * 6)],
        [null, { frames: [[0, 'a']], points, events, seg: [0, t], vw: 800, vh: 600 }],
      ),
      why = `${tempo} ${JSON.stringify(events.map((e) => [e.k, +e.t.toFixed(2)]))} ${JSON.stringify(tl.stamps)}`,
      checks = events.filter((e) => 'see not'.includes(e.k) && e.k !== 'scroll');
    assert.equal(tl.stamps.length, checks.length, why);
    tl.stamps.forEach((x, k) => {
      assert.ok(
        x.until - x.t >
          (k === checks.length - 1 && !events.some((e) => e.k === 'scroll') ? lastOne[tempo] : Math.min(least[tempo], 1.35)),
        why,
      );
      if (k) assert.ok(x.t >= tl.stamps[k - 1].until, why);
      assert.ok(x.until <= tl.visuals.at(-1).b, why);
    });
    for (const m of tl.visuals.at(-1).marks) assert.ok(m.end - m.t > 0.45, why);
    const p = tl.visuals.at(-1).map;
    for (let k = 1; k < p.length; k++) assert.ok(p[k][0] >= p[k - 1][0] && p[k][1] >= p[k - 1][1], why);
    assert.ok(p.at(-1)[0] < tl.visuals.at(-1).b - tl.visuals.at(-1).a + 0.01, why);
  }
});
test('tempo: no caption flashes by, and a capital letter does not turn a setting into speech', () => {
  const w = (text, a, b, end = '') => ({ text, a, b, end }),
    g = groups({
      sa: 0,
      b: 6,
      words: [w('Long', 0, 0.5, ','), w('and', 0.55, 0.65), w('electroencephalographically', 0.7, 2), w('big.', 2, 2.4, '.')],
    });
  for (const [i, x] of g.entries()) assert.ok((g[i + 1]?.a ?? x.b) - x.a >= 0.24, JSON.stringify(g));
  assert.equal(g.flatMap((x) => x.words.map((q) => q.text)).join(' '), 'Long and electroencephalographically big.');
  assert.equal(parse('Tempo: Fast\nMusic : OFF\nHi').cfg.tempo, 'fast');
  assert.equal(parse('Tempo: Fast\nMusic : OFF\nHi').cfg.music, false);
  assert.equal(parse('Music: it plays under every video.\nHi').beats.length, 2);
  assert.equal(parse('Speed: that was the problem.\nHi').beats.length, 2);
  assert.throws(() => checkLook({ tempo: ['fast'] }), /tempo/);
});

test('slides: a deck with lit parts keeps its order and its boxes', () => {
  const s = parse('[slide a.png]\nHi there.\n[focus 10 20 30 40]\nLook here.\n[focus all]\nAll of it.\n[slide b.png]\nNext one.');
  assert.deepEqual(
    s.visuals.map((v) => v.kind),
    ['me', 'slide', 'focus', 'focus', 'slide'],
  );
  assert.throws(() => parse('Hi.\n[focus 1 2 3 4]\nNo slide.'), /line 2: \[focus/);
  assert.throws(() => parse('[slide a.png]\nA.\n[me]\nB.\n[focus all]\nC.'), /line 5: \[focus/);
});
test('looks: the new traits are checked, and seeds never pick them', () => {
  checkLook({ hair: 'long', lashes: true, lips: '#d9507e', clip: 'flower', accent: '#7a4fd0' });
  checkLook({ hair: 'bob', clip: 'bow' });
  assert.throws(() => checkLook({ clip: 'hat' }), /flower or bow/);
  assert.throws(() => checkLook({ lashes: 'yes' }), /does not work/);
  for (let seed = 0; seed < 500; seed++) {
    const picked = checkLook(lookFromSeed(seed));
    assert.doesNotMatch(picked.hair, /long|bob/);
    assert.deepEqual(
      ['lashes', 'lips', 'clip'].filter((trait) => picked[trait]),
      [],
    );
  }
});
test('looks: a project can have its own presenter, in its folders and worktrees', async (t) => {
  const d = tmp(t),
    main = path.join(d, 'app'),
    sub = path.join(main, 'src', 'deep'),
    far = path.join(d, 'far'),
    g = gitIn(main);
  fs.mkdirSync(sub, { recursive: true });
  g('init', '-q');
  fs.writeFileSync(path.join(main, 'a.js'), '1\n');
  g('add', '-A');
  g('commit', '-qm', '1');
  assert.equal(projectLook(sub), null);
  const usual = await resolveLook('', sub);
  const file = path.join(main, '.claude', 'agent-shorts.json');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, '{"hair":"long","voice":"af_heart"}');
  g('worktree', 'add', '-q', far);
  const same = (a, b) => assert.equal(fs.realpathSync.native(a), fs.realpathSync.native(b));
  for (const at of [main, sub, far]) {
    same(projectLook(at), file);
    assert.equal((await resolveLook('', at)).hair, 'long');
  }
  assert.deepEqual(await resolveLook('seed 7', main).then((o) => [o.seed, o.hair]), [7, undefined]);
  assert.equal(projectLook(d), null);
  assert.deepEqual(await resolveLook('', d), usual);
  fs.writeFileSync(file, '{"hair":"wig"}');
  await assert.rejects(resolveLook('', sub), /agent-shorts\.json: look: "wig"/);
});
test('diff: one commit, when later work touched the same file', async (t) => {
  const d = tmp(t),
    f = path.join(d, 'a.js'),
    g = gitIn(d);
  g('init', '-q');
  fs.writeFileSync(f, 'one\n');
  g('add', '-A');
  g('commit', '-qm', '1');
  fs.writeFileSync(f, 'one\ntwo\n');
  fs.writeFileSync(path.join(d, 'new.js'), 'x\n');
  g('add', '-A');
  g('commit', '-qm', '2');
  const c = g('rev-parse', '--short', 'HEAD');
  fs.writeFileSync(f, 'one\ntwo\nthree\n');
  g('commit', '-qam', '3');
  fs.writeFileSync(f, 'zero\n');
  const r = await readDiff(`a.js @ ${c}~1..${c}`, d);
  assert.deepEqual([r.add, r.del, r.rows.find((x) => x.k === '+').s], [1, 0, 'two']);
  assert.deepEqual([(await readDiff(`new.js @ ${c}~1..${c}`, d)).add], [1]);
});
test('looks: --project stays inside its own repo, and refuses an empty look', async (t) => {
  const d = tmp(t),
    outer = path.join(d, 'app'),
    inner = path.join(outer, 'vendor', 'lib'),
    file = path.join(outer, '.claude', 'agent-shorts.json');
  fs.mkdirSync(inner, { recursive: true });
  gitIn(outer)('init', '-q');
  gitIn(inner)('init', '-q');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, '{"vrm":"me.vrm"}');
  fs.writeFileSync(path.join(outer, 'me.vrm'), 'x');
  await assert.rejects(
    look({ project: true, cwd: inner }, () => {}),
    /--project needs a look/,
  );
  await assert.rejects(
    look({ project: true, cwd: os.homedir() }, () => {}),
    /home folder|needs a look/,
  );
  assert.equal(fs.readFileSync(file, 'utf8'), '{"vrm":"me.vrm"}');
  assert.equal((await resolveLook('', inner)).vrmFile, path.join(outer, 'me.vrm'));
});
test('diff: one commit is history, whatever is on disk now', async (t) => {
  const d = tmp(t),
    g = gitIn(d),
    lines = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
  g('init', '-q');
  fs.writeFileSync(path.join(d, 'old.js'), lines + '\n');
  g('add', '-A');
  g('commit', '-qm', '1');
  g('mv', 'old.js', 'new.js');
  fs.appendFileSync(path.join(d, 'new.js'), 'more\n');
  g('commit', '-qam', '2');
  const c = g('rev-parse', '--short', 'HEAD');
  g('mv', 'new.js', 'newer.js');
  g('commit', '-qam', '3');
  let r = await readDiff(`new.js @ ${c}~1..${c}`, d);
  assert.deepEqual([r.add, r.del], [1, 0]);
  fs.writeFileSync(path.join(d, 'loose.js'), 'x\n');
  await assert.rejects(readDiff(`loose.js @ ${c}~1..${c}`, d), /no changes in loose\.js/);
});
