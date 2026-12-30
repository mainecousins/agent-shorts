// Real evidence for the video: runs the command, reads the diff, drives the page. Nothing here is mocked,
// and anything that fails stops the video.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { once } from 'node:events';
import { execFile, fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Output and code end up in a video, so blank out anything that looks like a credential.
const DOTS = '••••••',
  NAME = String.raw`(?:api[_-]?key|access[_-]?key(?:[_-]?id)?|private[_-]?key|secret[_-]?key|client[_-]?secret|auth[_-]?token|token|secret|passw(?:or)?d|passphrase|pwd)`;
/** Does this value look like real data, not like code or a message in a form? */
const real = (v, name) =>
  v.length >= 6 &&
  (!/^[\d._]+$/.test(v) || /passw|pwd/i.test(name)) &&
  !/^[A-Z]?[a-z]+[!.?:]?$/.test(v) &&
  !/^[\^~<>=]*v?\d+(\.\d+)+/.test(v) &&
  !/^(process|import|os|env|config|self|this|req|props|opts|options|params|data|body|form|user|state)\b[.[]/.test(v) &&
  !/[(){}[\]<>]|=>|\?\.|^[$@&!]|^[\w$]+(\.[A-Za-z_$][\w$]*)+;?$/.test(v) &&
  !/^[A-Z][A-Z_]+$|^(true|false|null|undefined|None|string|number|boolean)\b/.test(v) &&
  /[A-Za-z\d]/.test(v) &&
  !(/\s/.test(v) && !v.split(/\s+/).some((w) => /\p{L}/u.test(w) && /\d/.test(w)));
const env = (name) => /^[A-Z][A-Z_]*=$/.test(name),
  jumble = (v) => v.length >= 16 && (v.match(/[a-z][A-Z]/g) || []).length / v.length > 0.2;
const SECRETS = [
  [
    /(?<![\w-])(?:sk|pk|rk)[-_](?=[\w-]*\d)[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|npm_\w{30,}|hf_[A-Za-z]{20,}|whsec_\w{16,}|GOCSPX-[\w-]{16,}|ya29\.[\w-]{16,}|SG\.[\w-]{12,}\.[\w-]{12,}|xox[abeprs]-[\w-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[\w-]{30,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/g,
    (m) => m.slice(0, 4) + DOTS,
  ],
  [/(hooks\.slack\.com\/services\/|discord(?:app)?\.com\/api\/webhooks\/)[\w/-]+/g, (_, a) => a + DOTS],
  [/(\b[a-z][a-z\d+.-]{1,20}:\/\/[^\s:/@]{0,200}:)[^\s@/]+(?=@)/gi, (_, a) => a + DOTS], // user:password@host
  [
    /(\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+|\bbearer\s+(?=[\w.~+/-]*\d))[\w.~+/=-]{12,}/gi,
    (_, a) => a + DOTS,
  ],
  [/(\b(?:set-)?cookie["']?\s*:\s*)(.+)/gi, (_, a, v) => a + v.replace(/=[^\s;"',]{6,}/g, `=${DOTS}`)],
  [
    /(\s--(?:password|passwd|token|secret|api-?key|auth-?token|access-?token)[ =])(?:"[^"]+"|'[^']+'|[^\s-]\S{5,})/gi,
    (_, a) => a + DOTS,
  ],
  [/(\s(?:-u|--user)[ =]?["']?[^\s:"']+:)(?!\d+(?:\s|$))[^\s"']{4,}/g, (_, a) => a + DOTS], // curl -u name:password
  [
    /(\b[A-Z][A-Z\d_]*_KEY["']?\s*[:=]\s*["'`]?)([^\s"'`,;]{8,})/g,
    (m, a, v) => (real(v, a) && (/\d/.test(v) || jumble(v)) ? a + DOTS : m),
  ],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----.*/g, () => `-----BEGIN PRIVATE KEY----- ${DOTS}`],
  [/^(\s*["']?)[A-Za-z0-9+/]{60,}={0,2}(?=(?:\\n)?["'+,\s]*$)/g, (_, a) => a + DOTS], // body of a key file
  [
    new RegExp(String.raw`(${NAME}["']?\s*[:=]\s*)(["'\x60])((?:(?!\2).){6,}?)\2`, 'gi'),
    (m, a, q, v) => ((/\d|[^\w\s]/.test(v) && real(v, a)) || jumble(v) || (env(a) && /\s/.test(v)) ? a + q + DOTS + q : m),
  ], // key: "value"
  [
    new RegExp(String.raw`(${NAME}\s*[:=]\s*)([^\s"'\x60,;]{6,})`, 'gi'),
    (m, a, v) =>
      (env(a) && !/^[$\d]|[(){}<>[\]]/.test(v)) ||
      jumble(v) ||
      (real(v, a) && !/^[A-Za-z_$]+$/.test(v)) ||
      (/^[a-z]{12,}$/.test(v) && /passw|secret/i.test(a))
        ? a + DOTS
        : m,
  ], // key=value, key: value
];
const MAX = 2000; // nothing beyond this could be drawn
export const plainText = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
/** Colour codes can sit inside a secret, so look at the bare text. Only a line that hides something loses its colour. */
export const mask = (line) => {
  const s = line.length > MAX ? line.slice(0, MAX) : line,
    bare = plainText(s),
    m = SECRETS.reduce((t, [re, to]) => t.replace(re, to), bare);
  return m === bare ? s : m;
};
const maskAll = (s) => s.split('\n').map(mask).join('\n');

/** Runs a command through guard.mjs, so it ends when we do, however we end. */
const shell = (cmd, cwd) =>
  fork(fileURLToPath(new URL('./guard.mjs', import.meta.url)), ['run', cmd], {
    cwd,
    windowsHide: true,
    detached: true,
    execArgv: [],
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      ...process.env,
      FORCE_COLOR: '1',
      CLICOLOR_FORCE: '1',
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      NODE_TEST_CONTEXT: undefined,
    },
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Ends a command and everything it started: guard.mjs does it. Wait for this only when what it held, like a port, must be free. */
export const stop = async (p) => {
  if (p.connected) p.disconnect();
  if (p.exitCode === null && p.signalCode === null) await Promise.race([once(p, 'exit'), sleep(3000)]);
};

const sum = (s, re) => {
  let v = null;
  for (const m of s.matchAll(re)) v = (v ?? 0) + Number(m[1] ?? m[2]);
  return v;
};
const last = (s, re) => {
  let v = null;
  for (const m of s.matchAll(re)) v = Number(m[1] ?? m[2]);
  return v;
};
const END = String.raw`(?=\s*(?:$|[,;(.=|]|in\b|found\b))`;
/** Pass and fail counts from the summary of any common test runner. Unknown output gives null, never a guess. */
export function testCounts(out) {
  const s = plainText(out)
    .replace(/\r/g, '')
    .replace(/^[\w@/.-]+:[\w:.-]+: /gm, ''); // turbo and friends put "package:task: " in front
  const of = (p, f) => ({ passed: Math.max(0, p ?? 0), failed: f ?? 0, total: Math.max(0, p ?? 0) + (f ?? 0) });
  const lines = (re) => {
      const l = s.split('\n').filter((x) => re.test(x));
      return l.length ? l.join('\n') : null;
    },
    n = (l, re) => sum(l, re) ?? 0;
  let l =
    lines(/^\s*Tests:?\s+.*\d+ (?:passed|failed)/) ?? // jest, vitest: they also count files, so only the Tests line. One per package
    lines(/^test result: .*\d+ passed/) ?? // cargo: one per crate
    lines(/^=*\s*(?:\d+ \w+, )*\d+ (?:passed|failed|errors?)(?:, \d+ \w+)* in [\d.:]+/) ?? // pytest
    lines(/^\W*(?:ok|FAILED)? *\| \d+ passed.*\| \d+ failed/); // deno
  if (l) return of(n(l, /(\d+) passed/g), n(l, /(\d+) (?:failed|errors?\b)/g));
  l = lines(/\bFailed:\s*\d+, (?:Passed|succeeded):\s*\d+/i);
  if (l) return of(n(l, /(?:Passed|succeeded):\s*(\d+)/gi), n(l, /Failed:\s*(\d+)/gi)); // dotnet
  l =
    lines(/^(?:\[\w+\] )?Tests run: \d+/)
      ?.split('\n')
      .pop() ?? lines(/^Tests: \d+, Assertions: \d+/);
  if (l) {
    const f = n(l, /(?:Failures|Errors): (\d+)/g);
    return of(n(l, /Tests(?: run)?: (\d+)/g) - f - n(l, /(?:Skipped|Incomplete): (\d+)/g), f);
  } // maven, phpunit
  l = lines(/^Ran \d+ tests? in |^(?:OK|FAILED) \(/);
  if (l && /^Ran/m.test(l)) {
    const f = n(l, /(?:failures|errors)=(\d+)/g);
    return of(n(l, /^Ran (\d+)/gm) - f - n(l, /skipped=(\d+)/g), f);
  } // unittest
  l = lines(/^\W*(?:Executed )?\d+ (?:examples?|runs|tests?), (?:\d+ assertions?, )?(?:with )?\d+ failures?/);
  if (l) {
    const f = n(l, /(\d+) (?:failures?|errors?)/g);
    return of(n(l, /(\d+) (?:examples?|runs|tests?),/g) - f - n(l, /(\d+) (?:pending|skips?|skipped|excluded)/g), f);
  } // rspec, minitest, exunit, xctest
  l = lines(/^OK \(\d+ tests?,/);
  if (l) return of(n(l, /\((\d+) tests?/g), 0);
  l = lines(/^\s*[#ℹ]\s*(?:pass|fail)\s+\d+\s*$/) ?? lines(/^\s*\d+ (?:passing|failing)\b/);
  if (l) return of(n(l, /pass\s+(\d+)|(\d+) passing/g), n(l, /fail\s+(\d+)|(\d+) failing/g)); // node, tap, mocha
  l = lines(/^\[ +(?:PASSED|FAILED) +\] \d+ tests?/);
  if (l) return of(n(l, /PASSED +\] (\d+)/g), n(l, /FAILED +\] (\d+)/g)); // googletest
  const at = String.raw`(?:^[\s=]*(?:All )?|, *)(\d+) (?:tests? |specs? )?`,
    p = last(s, new RegExp(`${at}pass(?:ed|ing)?${END}`, 'gm')),
    f = last(s, new RegExp(`${at}fail(?:ed|ing|ures?)?${END}`, 'gm'));
  if (p != null || f > 0) return p == null ? { passed: null, failed: f, total: null } : of(p, f); // a lone "0 failures" proves nothing
  l = lines(/^--- (?:PASS|FAIL)/);
  if (l) return of((l.match(/PASS/g) || []).length, (l.match(/FAIL/g) || []).length); // go
  return { passed: null, failed: null, total: null };
}
/** A summary line that admits a failure, from any tool, for when the exit code says all is well. */
const admits = (bare) =>
  bare
    .split('\n')
    .slice(-60)
    .find((l) =>
      new RegExp(
        String.raw`^\W*(?:Found |FAILED,? |\S+: )?(?:\d+ [\w ]{1,20}, )*[1-9]\d* (?:tests? |specs? )?(?:failed|failing|failures?|errors?)${END}|^\W*(?:Tests|Failures|Errors|Failed)\b.*\b(?:Failures|Errors|Failed): *[1-9]|^\W*Failures: *[1-9]`,
        'i',
      ).test(l),
    );
const NEVER_RAN =
  /is not recognized as (?:an internal or external command|the name of a cmdlet)|command not found|unknown switch|cannot find the (?:path|file|drive) specified|MODULE_NOT_FOUND[^]*requireStack: \[\]|can't open file|^sh: .*(?:not found|No such file)|: No such file or directory$|python[\w.]*(?:\.exe)?: No module named|^fatal: not a git repository|^Could not find '|npm (?:error|ERR!) code (?:ENOENT|E404|EUSAGE)|npm (?:error|ERR!) (?:npx )?canceled|^No tests? (?:files? )?found/im;

/** Runs a command to its end. Resolves to its exit code, how long it took, and its output as [second, text] pieces. */
const execute = (cmd, cwd, timeout) =>
  new Promise((ok, no) => {
    const start = performance.now(),
      clock = () => (performance.now() - start) / 1000,
      p = shell(cmd, cwd),
      output = [];
    let timedOut = false,
      ended;
    const timer = setTimeout(() => {
      timedOut = true;
      stop(p);
    }, timeout);
    for (const stream of [p.stdout, p.stderr]) {
      const decoder = new TextDecoder();
      stream.on('data', (d) => output.push([clock(), decoder.decode(d, { stream: true })]));
    }
    const done = (code) => {
      clearTimeout(timer);
      p.stdout.destroy();
      p.stderr.destroy();
      if (timedOut) no(new Error(`"${cmd}" was still running after ${timeout / 1000} s`));
      else ok({ code, seconds: ended ?? clock(), output });
    };
    p.on('error', (e) => {
      clearTimeout(timer);
      no(new Error(`could not run "${cmd}": ${e.message}`));
    });
    // a background program the command left behind can hold its output open for ever, so do not wait for that
    p.on('exit', (code) => {
      ended = clock();
      setTimeout(done, 400, code);
    });
    p.on('close', done);
  });

/** Lines with the moment each one appeared. A carriage return rewrites the line, as in a terminal. */
function terminalLines(output) {
  const lines = [];
  let line = '',
    at = 0;
  const end = () => {
    lines.push([at, line.replace(/\r$/, '').split('\r').pop()]);
    line = '';
  };
  for (const [t, text] of output)
    for (const c of text) {
      if (!line) at = t;
      if (c === '\n') end();
      else line += c;
    }
  if (line) end();
  while (lines.length && !plainText(lines.at(-1)[1]).trim()) lines.pop();
  return lines.map(([t, text]) => [Math.round(t * 1000) / 1000, mask(text)]);
}

/** Stops the video when a command did not do what the script claims: pass, or for [run! ...] fail for a real reason. */
function checkResult(cmd, code, text, counts, expectFail) {
  const tail = maskAll(text.split('\n').slice(-12).join('\n')),
    hidden = 'A pipe or "|| true" hides the real result';
  if (expectFail) {
    const missing =
      [126, 127, 9009].includes(code) ||
      NEVER_RAN.test(text) ||
      (/^\s*(?:npm|pnpm|yarn)\b/.test(cmd) && /Unknown command:|Missing script:/.test(text));
    if (!counts.failed && missing)
      throw new Error(`[run! ${cmd}] did not fail for the right reason, it could not run at all:\n${tail}`);
    if (code === 0) throw new Error(`[run! ${cmd}] should fail, but it passed (exit 0)`);
    return;
  }
  if (code !== 0)
    throw new Error(
      `"${cmd}" failed (exit ${code}), so no video was made. Fix it, or use [run! ...] to show a failure on purpose.\n${tail}`,
    );
  if (counts.failed)
    throw new Error(
      `"${cmd}" ended with exit 0, but its output says ${counts.failed} failed, so no video was made. ${hidden}: run the tests on their own.\n${tail}`,
    );
  const lie = counts.failed == null && admits(text);
  if (lie)
    throw new Error(
      `"${cmd}" ended with exit 0, but its output says "${mask(lie.trim())}", so no video was made. ${hidden}: run it on its own.`,
    );
  if (counts.total === 0) throw new Error(`"${cmd}" ran no tests at all, so there is nothing to show.\n${tail}`);
}

export async function runCommand(cmd, cwd, { expectFail = false, timeout = 300000 } = {}) {
  const { code, seconds, output } = await execute(cmd, cwd, timeout),
    text = output.map(([, s]) => s).join(''),
    counts = testCounts(text);
  checkResult(cmd, code, plainText(text).trim(), counts, expectFail);
  return {
    cmd: mask(cmd),
    code,
    seconds: seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds),
    lines: terminalLines(output),
    ...counts,
  };
}

const git = (cwd, ...args) =>
  new Promise((ok) =>
    execFile('git', ['-c', 'core.quotepath=off', ...args], { cwd, maxBuffer: 64e6, windowsHide: true }, (error, stdout, stderr) =>
      ok({ failed: !!error, stdout, stderr }),
    ),
  );
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** "file", "file @ ref" or "old.js new.js" -> rows of a unified diff. */
export async function readDiff(arg, cwd) {
  const at = arg.match(/^(.+?)\s+@\s+(\S+)$/),
    files = arg.split(/\s+/);
  if (!at && files.length === 2 && files.every((f) => fs.existsSync(path.resolve(cwd, f)))) {
    const { stdout } = await git(cwd, 'diff', '--no-index', '--no-color', '--no-ext-diff', '-U3', '--', ...files);
    return diffRows(files[1], stdout);
  }
  const [name, ref] = at ? at.slice(1) : [arg];
  return diffRows(name, await diffSince(name, ref, cwd));
}

async function diffSince(name, ref, cwd) {
  if (ref?.startsWith('-')) throw new Error(`"${ref}" is not a git ref`);
  const [repo, head] = await Promise.all([
    git(cwd, 'rev-parse', '--git-dir'),
    ref ? null : git(cwd, 'rev-parse', '--verify', '-q', 'HEAD'),
  ]);
  if (repo.failed)
    throw new Error(`[diff ${ref ? `${name} @ ${ref}` : name}] needs a git repo, or two files: [diff old.js new.js]`);
  const base = ref ?? (head.failed ? EMPTY_TREE : 'HEAD'),
    range = /\.\.|\^!$/.test(base), // a range is history: what is on disk now has no say
    exists = fs.existsSync(path.resolve(cwd, name)),
    untracked = async () => (await git(cwd, 'ls-files', '--error-unmatch', '--', name)).failed;
  const paths = [name];
  if (range || (exists && (await git(cwd, 'cat-file', '-e', `${base}:./${name.replaceAll('\\', '/')}`)).failed)) {
    const was = await nameBefore(name, base, cwd);
    if (was) paths.unshift(`:/${was}`);
    else if (!range && (await untracked())) {
      const moved = await diffFromTwin(name, base, cwd);
      if (moved != null) return moved;
    }
  }
  const diff = await git(cwd, 'diff', '-M', '--no-color', '--no-ext-diff', '-U3', base, '--', ...paths);
  if (diff.failed) throw new Error(`git diff: ${diff.stderr.trim().split('\n')[0]}`);
  if (diff.stdout) return diff.stdout;
  if (!exists) throw new Error(`no file ${name}`);
  if (!range && (await untracked())) {
    const nothing = process.platform === 'win32' ? 'NUL' : '/dev/null',
      { stdout } = await git(cwd, 'diff', '--no-index', '--no-color', '-U3', '--', nothing, name);
    if (stdout) return stdout;
  }
  throw new Error(
    `no changes in ${name} since ${base === 'HEAD' ? 'the last commit' : base}. Already committed? Use [diff ${name} @ HEAD~1], or [diff ${name} @ abc123~1..abc123] for one commit`,
  );
}

/** The name a file had at `base`, when git knows that it was renamed since. */
async function nameBefore(name, base, cwd) {
  const [prefix, renames] = await Promise.all([
      git(cwd, 'rev-parse', '--show-prefix'),
      git(cwd, 'diff', '-M', '--name-status', '--diff-filter=R', base),
    ]),
    here = prefix.stdout.trim() + path.posix.normalize(name.replaceAll('\\', '/'));
  return renames.stdout
    .split('\n')
    .map((l) => l.split('\t'))
    .find(([, , now]) => now === here)?.[1];
}

/** Moved without telling git: compares with the deleted file that shares most lines with it, if any does. */
async function diffFromTwin(name, base, cwd) {
  const now = new Set(fs.readFileSync(path.resolve(cwd, name), 'utf8').split(/\r?\n/)),
    deleted = (await git(cwd, 'diff', '--name-only', '--diff-filter=D', base)).stdout
      .split('\n')
      .filter((f) => f && path.extname(f) === path.extname(name));
  let best = { shared: 0.5 };
  for (const f of deleted.slice(0, 200)) {
    const lines = (await git(cwd, 'show', `${base}:${f}`)).stdout.split(/\r?\n/),
      shared = lines.filter((l) => now.has(l)).length / Math.max(lines.length, now.size);
    if (shared > best.shared) best = { shared, text: lines.join('\n') };
  }
  if (best.text == null) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'short-')),
    old = path.join(dir, 'old');
  try {
    fs.writeFileSync(old, best.text);
    const how = ['--no-index', '--no-color', '--no-ext-diff', '--ignore-cr-at-eol', '-U3'];
    return (await git(cwd, 'diff', ...how, '--', old, name)).stdout;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function diffRows(name, diff) {
  const rows = [];
  let before = 0,
    after = 0;
  for (const l of diff.split('\n')) {
    const hunk = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/),
      text = l.slice(1);
    if (hunk) {
      before = +hunk[1];
      after = +hunk[2];
      if (rows.length) rows.push({ k: '~' });
    } else if (!before && !after)
      continue; // the head of a file's diff
    else if (l[0] === '+') rows.push({ k: '+', n: after++, s: text });
    else if (l[0] === '-') rows.push({ k: '-', n: before++, s: text });
    else if (l[0] === ' ') {
      rows.push({ k: ' ', n: after++, s: text });
      before++;
    } else if (l.startsWith('diff ')) before = after = 0;
  }
  if (!rows.length) throw new Error(`${name}: nothing to show (binary file, or only a rename)`);
  const count = (k) => rows.filter((r) => r.k === k).length;
  return {
    name,
    add: count('+'),
    del: count('-'),
    rows: rows.map((r) => ({ ...r, s: r.s && mask(r.s.replace(/\r$/, '').replaceAll('\t', '  ')) })),
  };
}

export function readCode(arg, cwd) {
  const m = arg.match(/^(.*?)(?::(\d+)(?:-(\d+))?)?$/),
    file = path.resolve(cwd, m[1]);
  if (!fs.existsSync(file)) throw new Error(`no file ${m[1]}`);
  const all = fs.readFileSync(file, 'utf8').split(/\r?\n/),
    from = m[2] ? +m[2] : 1,
    to = Math.min(all.length, m[3] ? +m[3] : m[2] ? from + 17 : 24);
  if (from > all.length) throw new Error(`${m[1]} has only ${all.length} lines`);
  return {
    name: m[1],
    rows: all.slice(from - 1, to).map((s, i) => ({ k: ' ', n: from + i, s: mask(s.replaceAll('\t', '  ')) })),
  };
}

// ---- web pages

export function parseSteps(arg, line) {
  const VERBS = ['click', 'type', 'press', 'see', 'not', 'wait', 'scroll', 'hover', 'goto', 'select'];
  return arg.split(/\s+\|\s+/).map((s) => {
    const m = s.trim().match(/^(\w+)\s+(.+)$/);
    if (!m || !VERBS.includes(m[1])) throw new Error(`line ${line}: unknown step "${s}", use: ${VERBS.join(', ')}`);
    if (['type', 'select'].includes(m[1]) && !/\s=\s/.test(m[2]))
      throw new Error(`line ${line}: write it as "${m[1]} Field = value"`);
    return { do: m[1], arg: m[2] };
  });
}
const isCss = (s) => /^[#.[]|^css=|>>|^\w+[#.[]/.test(s);
/** Everything on the page that shows these words: text, fields that hold them, and frames. "Node.js" and ".env" are words as well as selectors. */
async function seen(page, s) {
  const out = [],
    bare = s.replace(/^css=/, '');
  for (const f of page.frames())
    try {
      const text = f.getByText(bare),
        css =
          isCss(s) &&
          (await f
            .locator(s)
            .count()
            .then(
              () => true,
              () => false,
            ));
      out.push(
        ...(await (css ? (s.startsWith('css=') ? f.locator(s) : text.or(f.locator(s))) : text)
          .filter({ visible: true })
          .elementHandles()),
      );
      const fields = f
        .locator('input:not([type=password]):not([type=checkbox]):not([type=radio]), textarea, select')
        .filter({ visible: true });
      if (!s.startsWith('css='))
        for (const h of await fields.elementHandles())
          if (
            await h.evaluate(
              (n, w) => (n.tagName === 'SELECT' ? (n.selectedOptions[0]?.text ?? '') : n.value).toLowerCase().includes(w),
              bare.toLowerCase(),
            )
          )
            out.push(h);
    } catch {
      /* a frame that just went away */
    }
  return out;
}
/** Brings one of them into the viewer's sight, scrolling only when none is there already. */
async function show(page, s, always) {
  const end = Date.now() + 8000,
    { width, height } = page.viewportSize();
  let first = 0,
    moved = false;
  const look = async (h, opt) => {
    const r = await h.evaluate(reveal, { text: s, ...opt }).catch(() => null);
    if (!r) return null;
    if ((await h.ownerFrame()) !== page.mainFrame()) {
      if (!opt.peek) await h.scrollIntoViewIfNeeded().catch(() => {});
      const b = await h.boundingBox();
      if (!b) return null;
      r.box = [b.x, b.y, b.width, b.height];
      r.shown &&= b.x < width && b.x + b.width > 0 && b.y >= -2 && Math.min(b.y + b.height, b.y + 40) <= height + 2;
    }
    moved ||= r.moved;
    return r.shown ? { ...r, moved } : null;
  };
  for (;;) {
    const all = (await seen(page, s)).slice(0, 12);
    if (all.length) first ||= Date.now();
    if (!always)
      for (const h of all) {
        const r = await look(h, { peek: true });
        if (r) return r;
      }
    const late = Date.now() > end || (first && Date.now() > first + 2500);
    if (all.length && (late || Date.now() > first + 300))
      for (const h of all) {
        const r = await look(h, { always });
        if (r) return r;
      }
    if (late)
      throw new Error(
        first
          ? `"${s}" is on the page, but the viewer could not see it: it is hidden or cut off`
          : `expected to see "${s}", but it never appeared`,
      );
    await page.waitForTimeout(120);
  }
}

const EDITABLE =
  'input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]:not([contenteditable=false])';
async function find(page, name, verb) {
  // the exact name first, so "Save" never lands on "Save as draft"; a real control before words that only look like one
  const typing = verb === 'type' || verb === 'select',
    ways = [],
    ok = (l) => (typing ? l.and(page.locator(EDITABLE)) : l),
    words = (exact) => page.getByText(name, { exact });
  const controls = (exact) =>
    [
      ...(typing
        ? ['textbox', 'combobox', 'searchbox', 'spinbutton']
        : ['button', 'link', 'tab', 'checkbox', 'radio', 'menuitem', 'option', 'switch']
      ).map((r) => page.getByRole(r, { name, exact })),
      page.getByLabel(name, { exact }),
      page.getByPlaceholder(name, { exact }),
    ].map((l) => [ok(l)]);
  if (
    isCss(name) &&
    (await page
      .locator(name)
      .count()
      .then(
        () => true,
        () => false,
      ))
  )
    ways.push([page.locator(name)]);
  ways.push(...controls(true));
  if (!typing) ways.push([words(true), 'pointer']);
  ways.push(...controls(false));
  if (!typing) ways.push([words(true)], [words(false)]);
  const end = Date.now() + 6000;
  for (;;) {
    for (const [w, pointer] of ways) {
      const l = w.filter({ visible: true }).first();
      if (
        (await l.count()) &&
        (!pointer || (await l.evaluate((n) => getComputedStyle(n).cursor === 'pointer').catch(() => false)))
      )
        return l;
    }
    if (Date.now() > end) throw new Error(`could not find "${name}" on the page`);
    await page.waitForTimeout(80);
  }
}

const TYPES = {
  '.html': 'text/html',
  '.htm': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
};
/** A plain file gets a tiny web server while it is filmed: modules and fetch do not work from file://. */
async function serveFolder(root, home) {
  root = fs.realpathSync(root);
  home = fs.realpathSync(home);
  let host;
  const srv = http.createServer((req, res) => {
    const no = (c) => res.writeHead(c).end(),
      [at, query = ''] = req.url.split(/(?=[?#])/);
    let f;
    if (req.headers.host !== host) return no(403); // no other site
    // a built page asks for /assets/app.js and means its own folder
    for (const base of [root, home])
      try {
        f = fs.realpathSync(path.resolve(base, '.' + decodeURIComponent(at)));
        break;
      } catch {
        /* try the next */
      }
    if (!f || (!f.startsWith(root + path.sep) && f !== root)) return no(404);
    const within = f.startsWith(home) ? home : root;
    if (
      path
        .relative(within, f)
        .split(path.sep)
        .some((x) => x.startsWith('.'))
    )
      return no(403); // no .env or .git
    if (fs.statSync(f).isDirectory()) {
      if (!at.endsWith('/')) return res.writeHead(302, { location: `${at.replace(/^\/+/, '/')}/${query}` }).end();
      f = path.join(f, 'index.html');
      if (!fs.existsSync(f)) return no(404);
    }
    res.writeHead(200, {
      'content-type': `${TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream'}${/\.(html?|m?js|css|json|txt)$/i.test(f) ? '; charset=utf-8' : ''}`,
    });
    fs.createReadStream(f)
      .on('error', () => res.destroy())
      .pipe(res);
  });
  await new Promise((ok, no) => {
    srv.once('error', no);
    srv.listen(0, '127.0.0.1', ok);
  });
  host = `127.0.0.1:${srv.address().port}`;
  return {
    base: `http://${host}`,
    close: () => {
      srv.closeAllConnections();
      srv.close();
    },
  };
}

/**
 * Runs in the page. Scrolls smoothly by `px`, or until the words themselves are in sight (not just the box around them),
 * moving whatever really scrolls: a panel, the page, or both. Says where the words are and whether a viewer can see them.
 */
async function reveal(el, { text, px, always, peek }) {
  const root = document.scrollingElement,
    own = (n) => n !== root && (n !== document.body || getComputedStyle(document.documentElement).overflowY !== 'visible'), // else the page scrolls for it
    scrolls = (n) => own(n) && n.scrollHeight > n.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(n).overflowY);
  const glide = (box, dy) =>
    new Promise((ok) => {
      const y0 = box.scrollTop,
        t0 = performance.now(),
        f = () => {
          const u = Math.min(1, (performance.now() - t0) / 700);
          box.scrollTo({ top: y0 + dy * u * u * (3 - 2 * u), behavior: 'instant' });
          if (u < 1) requestAnimationFrame(f);
          else ok();
        };
      f();
    });
  if (text == null) {
    const big = [...document.querySelectorAll('*')]
      .filter(scrolls)
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    const box = root.scrollHeight > root.clientHeight + 4 ? root : (big ?? root),
      y = box.scrollTop;
    await glide(box, px);
    return { moved: Math.abs(box.scrollTop - y) > 1 };
  }
  // the words may run across several elements: "<b>Total:</b> $40"
  const range = document.createRange(),
    walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT),
    want = text.toLowerCase().replace(/\s+/g, ' ').trim(),
    spots = [];
  let all = '',
    hit = null;
  for (let n; (n = walk.nextNode());)
    for (let i = 0; i < n.data.length; i++) {
      const c = /\s/.test(n.data[i]) ? ' ' : n.data[i].toLowerCase();
      if (c === ' ' && (!all || all.endsWith(' '))) continue;
      all += c[0];
      spots.push([n, i]);
    }
  const i = all.indexOf(want);
  if (i >= 0 && want) {
    range.setStart(...spots[i]);
    const [n, k] = spots[i + want.length - 1];
    range.setEnd(n, k + 1);
    hit = range;
  }
  const rect = () => {
    if (!hit) range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    return r.width ? r : el.getBoundingClientRect();
  };
  const me = hit ? hit.startContainer.parentElement : el,
    up = [],
    clips = [];
  let pos = '';
  for (let n = hit ? me : el.parentElement; n; n = n.parentElement) {
    // a fixed or absolute box is not cut off by everything around it
    const c = getComputedStyle(n),
      holds = c.transform !== 'none' || c.filter !== 'none' || (pos === 'absolute' && c.position !== 'static');
    up.push(n);
    if (holds) pos = '';
    if (!pos && own(n) && /hidden|clip|auto|scroll/.test(c.overflowY + c.overflowX)) clips.push(n);
    if (!pos && /fixed|absolute/.test(c.position)) pos = c.position;
  }
  const view = (n) => {
    if (n === root) return { top: 0, left: 0, right: innerWidth, bottom: innerHeight };
    const r = n.getBoundingClientRect();
    return { top: r.top, left: r.left, right: r.right, bottom: r.bottom };
  };
  const inside = (n) => {
    const r = rect(),
      v = view(n);
    return (
      r.width > 0 &&
      r.top >= v.top - 2 &&
      Math.min(r.bottom, r.top + 40) <= v.bottom + 2 &&
      r.left < v.right - 4 &&
      r.right > v.left + 4
    );
  };
  let moved = false;
  if (!peek)
    for (const n of [...up.filter(scrolls), root])
      if (always || !inside(n)) {
        const v = view(n),
          r = rect(),
          dy = r.top - v.top - (v.bottom - v.top) * 0.35;
        if (Math.abs(dy) > 2) {
          const y = n.scrollTop;
          await glide(n, dy);
          moved ||= n.scrollTop !== y;
        }
      }
  const r = rect();
  return {
    moved,
    shown: me.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && [...clips, root].every(inside),
    box: [r.x, r.y, r.width, r.height],
  };
}

/** What a [web ...] line means: an address, or a file that gets its own little server while it is filmed. */
async function openSite(url, cwd, line) {
  const [asked] = url.split(/[?#]/);
  if (/^[a-z]+:\/\//i.test(url)) return { target: url };
  if (/^localhost|^[\w.-]+:\d+/.test(url)) return { target: `http://${url}` };
  const file = path.resolve(cwd, asked);
  if (!fs.existsSync(file)) throw new Error(`line ${line}: no page at ${url}`);
  const inside = path.relative(cwd, file),
    root = inside.startsWith('..') || path.isAbsolute(inside) ? path.dirname(file) : cwd,
    folder = await serveFolder(root, path.dirname(file)),
    at = path.relative(root, file).split(path.sep).map(encodeURIComponent).join('/');
  return { target: `${folder.base}/${at}${url.slice(asked.length)}`, folder };
}

const LOADED = 500; // ms without any loading: the page is complete
/** Remembers what the page says and does: its errors, a refused address, and when it last loaded something. */
function watch(page) {
  const seenErrors = [],
    logged = [],
    loading = new Set(),
    w = {
      notes: [],
      refused: null,
      last: 0,
      stir: () => (w.last = performance.now()),
      loaded: () => !loading.size && performance.now() - w.last > LOADED,
      trouble: () => seenErrors[0] ?? logged[0],
      allNotes: () =>
        [
          ...new Set([
            ...w.notes,
            ...seenErrors.slice(0, 1).map((e) => `page error: ${e}`),
            ...logged.slice(0, 1).map((e) => `the page logged: ${e}`),
          ]),
        ].map((x) => mask(x).slice(0, 200)),
    };
  page.on('pageerror', (e) => seenErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon\.ico/.test(m.location().url)) logged.push(m.text());
  });
  page.on('request', (q) => {
    loading.add(q);
    w.stir();
  });
  for (const over of ['requestfinished', 'requestfailed'])
    page.on(over, (q) => {
      loading.delete(q);
      w.stir();
    });
  page.on('response', (q) => {
    if (q.status() >= 400 && q.request().isNavigationRequest() && q.frame() === page.mainFrame()) {
      w.refused = `it answered ${q.status()} ${q.statusText()}`.trim();
      w.notes.push(`${shown(q.url(), '')} answered ${q.status()}`);
    }
  });
  return w;
}

const JPEG = { type: 'jpeg', quality: 92, scale: 'device' };
/** Films every change the page paints. */
async function openCamera(page, size) {
  const cdp = await page.context().newCDPSession(page),
    frames = [],
    start = performance.now();
  const now = () => (performance.now() - start) / 1000;
  cdp.on('Page.screencastFrame', (f) => {
    frames.push([now(), Buffer.from(f.data, 'base64')]);
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  // the first frame is a plain screenshot: a page that never changes sends no frames at all
  frames.push([0, await page.screenshot(JPEG)]);
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 92,
    maxWidth: size.width * 1.5,
    maxHeight: size.height * 1.5,
    everyNthFrame: 1,
  });
  return {
    now,
    frames,
    async close() {
      await cdp.send('Page.stopScreencast').catch(() => {});
      frames.push([now(), await page.screenshot(JPEG)]);
    },
  };
}
/** The mouse of the film: moves like a hand, and writes down where it went. */
function openHand(page, { now }, events, size) {
  const hand = { at: [size.width * 0.62, size.height * 0.72] };
  const move = async (to) => {
    const from = hand.at,
      d = Math.hypot(to[0] - from[0], to[1] - from[1]),
      secs = Math.min(0.75, 0.28 + d / 1800),
      t = now();
    events.push({ t, k: 'move', from, to, secs });
    for (let u = 0; u < 1; u = (now() - t) / secs) {
      const e = u * u * (3 - 2 * u);
      await page.mouse.move(from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e);
      await sleep(16);
    }
    await page.mouse.move(...to);
    hand.at = to;
  };
  /** Where it is, once it stopped moving. */
  const settle = async (target, name) => {
    let box = await target.boundingBox();
    for (let i = 0; i < 12; i++) {
      await sleep(50);
      const next = await target.boundingBox(),
        still = box && next && Math.hypot(box.x - next.x, box.y - next.y) < 1;
      box = next;
      if (still) break;
    }
    if (!box) throw new Error(`"${name}" is not visible`);
    return box;
  };
  const scrolled = () =>
    page.evaluate(() => [scrollY, ...[...document.querySelectorAll('*')].map((n) => n.scrollTop).filter(Boolean)].join());
  /** Finds the thing with this name and brings the mouse to it. */
  hand.aim = async (name, verb) => {
    const target = await find(page, name, verb),
      t = now(),
      was = await scrolled();
    await target.hover({ trial: true, timeout: 6000 }).catch(() => target.scrollIntoViewIfNeeded()); // brings it out from under sticky bars, too
    if ((await scrolled()) !== was) events.push({ t, k: 'scroll' });
    let box = await settle(target, name);
    for (let i = 0; i < 3; i++) {
      await move([box.x + Math.min(box.width / 2, 260), box.y + box.height / 2]);
      const next = await settle(target, name),
        still = Math.hypot(box.x - next.x, box.y - next.y) < 2;
      box = next;
      if (still) break;
    } // it moved while we were on our way
    return { target, box: rounded([box.x, box.y, box.width, box.height]) };
  };
  return hand;
}
const rounded = (box) => box.map(Math.round);

/** What each verb of a [web ...] line does. The pauses are real: pages also react on timers. `note` writes down an event for the edit. */
const DO = {
  async click(name, { page, hand, note }) {
    const { target, box } = await hand.aim(name, 'click');
    await target.click({ trial: true });
    note({ k: 'click', at: hand.at, box });
    await page.mouse.down();
    await sleep(70);
    await page.mouse.up();
    await sleep(450);
  },
  async hover(name, { hand }) {
    await hand.aim(name, 'click');
    await sleep(500);
  },
  async type(arg, film) {
    await fillIn(arg, 'type', film, async (target, text) => {
      await target.click();
      await target.fill('');
      await target.pressSequentially(text, { delay: Math.min(55, 900 / text.length) });
    });
  },
  async select(arg, film) {
    await fillIn(arg, 'select', film, (target, option) =>
      target.selectOption({ label: option }).catch(() => target.selectOption(option)),
    );
  },
  async press(key, { page, note }) {
    note({ k: 'key', key });
    await page.keyboard.press(key);
    await sleep(400);
  },
  async goto(to, { page, note, open }) {
    note({ k: 'scroll' });
    await open(new URL(to, page.url()).href, { waitUntil: 'load' });
    await sleep(300);
  },
  async wait(secs) {
    await sleep(Math.min(20, Number(secs.replace(/s$/, '')) || 0) * 1000);
  },
  async scroll(to, { page, note }) {
    const px = Number(to);
    note({ k: 'scroll' });
    if (!Number.isFinite(px)) await show(page, to, true);
    else if (!(await page.locator('body').evaluate(reveal, { px })).moved)
      throw new Error('nothing on the page scrolls that way');
    await sleep(150);
  },
  async see(text, { page, now, note }) {
    const t = now(),
      { moved, box } = await show(page, text);
    if (moved) note({ t, k: 'scroll' });
    await sleep(200);
    note({ k: 'see', text, box: rounded(box) });
    await sleep(500);
  },
  async not(text, { page, note }) {
    await sleep(400);
    if ((await seen(page, text)).length) throw new Error(`"${text}" should not be there, but it is`);
    note({ k: 'not', text });
  },
};
/** "Field = value", for type and select. */
async function fillIn(arg, verb, { hand, note }, put) {
  const k = arg.search(/\s=\s/),
    { target, box } = await hand.aim(arg.slice(0, k).trim(), verb);
  note({ k: 'click', at: hand.at, box });
  await put(target, arg.slice(k).replace(/^\s*=\s*/, ''));
  await sleep(250);
}

/**
 * Drives a page and records it. `parts` is a list of step lists: one per [web]/[then] line, so each can be
 * matched to its own narration.
 */
export async function recordWeb(browser, { url, parts, cwd, line, size }) {
  const { target, folder } = await openSite(url, cwd, line);
  const ctx = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 1.5,
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    acceptDownloads: false,
  });
  try {
    const page = await ctx.newPage(),
      watched = watch(page),
      claims = parts.flat().some((s) => s.do === 'see'),
      said = () => (watched.trouble() ? `. The page logged: ${mask(watched.trouble()).slice(0, 200)}` : '');
    page.setDefaultTimeout(8000);
    // an error page is only worth filming when the script says so
    const check = () => {
      if (watched.refused && !claims) throw new Error(watched.refused);
    };
    const open = async (to, opt) => {
      await page.goto(to, opt).catch((e) => {
        check();
        throw e;
      });
      check();
    };
    try {
      await open(target, { waitUntil: 'load', timeout: 20000 });
    } catch (e) {
      throw new Error(
        /ERR_CONNECTION_REFUSED/.test(e.message)
          ? `line ${line}: nothing is running at ${url}. Start it, or let the video do it with a first line like "server: npm run dev"`
          : `line ${line}: could not open ${url}: ${e.message.split('\n')[0]}`,
      );
    }
    await page.evaluate(() => document.fonts?.ready).catch(() => {});
    watched.stir();
    for (const end = Date.now() + 2500; Date.now() < end && !watched.loaded();) await sleep(20);

    const events = [],
      segs = [],
      camera = await openCamera(page, size),
      { now } = camera,
      note = (e) => events.push({ t: now(), ...e }),
      film = { page, now, note, open, hand: openHand(page, camera, events, size) };
    for (const steps of parts) {
      const start = now();
      await sleep(350);
      for (const step of steps) {
        try {
          await DO[step.do](step.arg, film);
          check();
        } catch (e) {
          throw new Error(
            `line ${line}: browser step "${step.do} ${step.arg}" failed, so no video was made. ${e.message.split('\n')[0]}${said()}`,
          );
        }
      }
      await sleep(350);
      segs.push([start, now()]);
    }
    const blank = await page
      .evaluate(
        () => !document.body?.innerText.trim() && !document.querySelector('img, svg, canvas, video, iframe, input, button'),
      )
      .catch(() => false);
    if (blank && watched.trouble()) throw new Error(`line ${line}: ${url} stayed blank, so no video was made${said()}`);
    if (blank) watched.notes.push(`${url} shows no text or pictures`);
    await camera.close();
    return {
      url: folder ? url : shown(page.url(), url),
      frames: camera.frames,
      events,
      segs,
      notes: watched.allNotes(),
      size,
    };
  } finally {
    await ctx.close().catch(() => {});
    folder?.close();
  }
}
/** The address bar: a page can redirect to a link with a login token in it, so only show a query the script itself wrote. */
const shown = (now, asked) => mask(/[?#]/.test(asked) ? now : now.split(/[?#]/)[0]);

export async function waitForServer(cmd, url, cwd, log = () => {}) {
  const up = async () => {
    try {
      await fetch(url, { signal: AbortSignal.timeout(1500) });
      return true;
    } catch {
      return false;
    }
  };
  if (await up()) return null;
  log('starting your server');
  const p = shell(cmd, cwd);
  let out = '';
  for (const s of [p.stdout, p.stderr])
    s.on('data', (d) => {
      out = (out + d).slice(-2000);
    });
  const end = Date.now() + 60000;
  while (Date.now() < end) {
    if (await up()) return p;
    if (p.exitCode != null) throw new Error(`server "${cmd}" stopped before ${url} answered:\n${mask(out).slice(-500)}`);
    await sleep(100);
  }
  stop(p);
  throw new Error(`server "${cmd}" did not answer at ${url} within 60 s`);
}
