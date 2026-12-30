#!/usr/bin/env node
// short script.md [out.mp4]   narrated, lip-synced walkthrough video from a short script
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setup, ROOT, pruneCache } from './src/home.mjs';
import { make } from './src/make.mjs';
import { nameDiffs } from './src/script.mjs';

const HELP = `short <script.md | -> [out.mp4] [--size 16:9|9:16|both] [--tempo slow|balanced|fast] [--music on|off] [--sheet] [--quiet] [--cwd dir]   make the video ("-" reads the script from stdin)
short review <video.mp4 ...>                          open a page to comment on the video; prints the comments when they are sent
short review <video.mp4 ...> --page folder            the same page as a folder to publish as a private claude.ai page, for another device
short setup                                          get everything ready (first run does this by itself)
short look [--edit | --seed N | --vrm name | --set json]   see and change your presenter
short look --project ...                             the same, for one project only (the folder you are in, or --cwd)
short look --page folder                             the editor as a folder to publish as a private claude.ai page
short install                                        teach Claude Code this tool in every project
Prints one line of JSON. Script format: ${path.join(ROOT, 'SKILL.md')}, everything else: REFERENCE.md next to it`;

const SWITCHES = ['sheet', 'keep', 'quiet', 'edit', 'project', 'help'],
  VALUES = ['cwd', 'size', 'tempo', 'music', 'seed', 'vrm', 'set', 'page'];

const finish = (result, code = result.ok ? 0 : 1) => {
  fs.writeSync(1, JSON.stringify(result) + '\n');
  process.exit(code);
};

function readArgs() {
  const options = { help: { type: 'boolean', short: 'h' } };
  for (const name of SWITCHES) options[name] ??= { type: 'boolean' };
  for (const name of VALUES) options[name] = { type: 'string' };
  try {
    return parseArgs({ options, allowPositionals: true });
  } catch (e) {
    const usage = [...SWITCHES.map((s) => `--${s}`), ...VALUES.map((v) => `--${v} <value>`)].join(' ');
    return finish({ ok: false, error: `${e.message.split(/[.\n]/)[0]}. Options: ${usage}` }, 2);
  }
}

/** Copies the skill for Claude Code, with the full path of this tool in its commands. */
function install() {
  const dir = path.join(os.homedir(), '.claude', 'skills', 'agent-shorts'),
    command = `node "${path.join(ROOT, 'short.mjs').replaceAll('\\', '/')}"`;
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ['SKILL.md', 'REFERENCE.md']) {
    const text = fs.readFileSync(path.join(ROOT, name), 'utf8');
    fs.writeFileSync(path.join(dir, name), text.replaceAll('node short.mjs', command));
  }
  return { ok: true, installed: path.join(dir, 'SKILL.md') };
}

async function film(from, to, flags, log) {
  const file = from === '-' ? null : path.resolve(from);
  if (file && !fs.existsSync(file)) throw new Error(`no script at ${from}. To pipe one in, use "-" as its name`);
  const out = path.resolve(to || (file ? file.replace(/\.[^.\\/]+$/, '') + '.mp4' : 'short.mp4'));
  if (!/\.mp4$/i.test(out)) throw new Error(`the output must be an .mp4, not ${path.basename(out)}`);
  const cwd = path.resolve(flags.cwd || '.'),
    { size, music, tempo, sheet, keep } = flags,
    { src, diff } = nameDiffs(fs.readFileSync(file ?? 0, 'utf8'), cwd);
  const made = await make({ src, cwd, out, size, music, tempo, sheet, keep, log });
  pruneCache();
  return { ok: true, ...made, ...(diff && { diff }), took: Math.round(performance.now() / 100) / 10 };
}

async function main([command, ...rest], flags) {
  const log = (s) => {
    if (!flags.quiet) process.stderr.write(`${s}\n`);
  };
  if (flags.cwd && !fs.statSync(flags.cwd, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`no folder at ${flags.cwd}`);
  if (command === 'setup') {
    await setup('af_heart', log);
    return { ok: true, ready: true };
  }
  if (command === 'install') return install();
  if (command === 'look') {
    const { look } = await import('./src/look.mjs');
    return look(flags, log);
  }
  if (command === 'review') {
    if (!rest.length) throw new Error('which video? short review out.mp4');
    const { review, pack } = await import('./src/review.mjs');
    return flags.page ? pack(rest, flags.page) : review(rest, log);
  }
  return film(command, rest[0], flags, log);
}

const { values: flags, positionals } = readArgs();
if (flags.help || !positionals.length) {
  console.log(HELP);
  process.exit(flags.help ? 0 : 2);
}
try {
  finish(await main(positionals, flags));
} catch (e) {
  finish({ ok: false, error: e.message });
}
