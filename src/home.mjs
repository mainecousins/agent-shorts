// The heavy parts (voice model, speech runtime, browser driver) live once per user in ~/.agent-shorts,
// so the tool itself stays small and nothing big lands in a synced project folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import module from 'node:module';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOME = process.env.AGENT_SHORTS_HOME || path.join(os.homedir(), '.agent-shorts');
const at = (...p) => path.join(HOME, ...p);

// Pinned, so a video made today and one made next year come out the same.
const DEPS = {
  'onnxruntime-node': '1.31.1',
  phonemizer: '1.2.1',
  'playwright-core': '1.66.1',
  three: '0.188.0',
  '@pixiv/three-vrm': '3.7.0',
};
const HF =
  'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX-timestamped/resolve/dd4401a9add81ac692d20e240d22ec9dda82cc29';
export const MODEL = at('model', 'kokoro-q8.onnx');
export const TOKENS = at('model', 'tokenizer.json');
export const voiceFile = (v) => at('model', 'voices', `${v}.bin`);
export const AF = at(process.platform === 'win32' ? 'af.exe' : 'af');
export const CACHE = at('cache');
module.enableCompileCache?.(path.join(CACHE, 'compiled')); // the browser driver is 7 MB of code

export const requireDep = (name) => module.createRequire(at('package.json'))(name);
const depDir = (name) => path.join(HOME, 'node_modules', ...name.split('/'));

export async function download(url, file, minBytes = 1, sha) {
  if (fs.existsSync(file) && fs.statSync(file).size >= minBytes) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const r = await fetch(url);
  if (!r.ok) throw new Error(`download failed (${r.status}): ${url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < minBytes) throw new Error(`download too small (${buf.length} bytes): ${url}`);
  if (sha && crypto.createHash('sha256').update(buf).digest('hex') !== sha)
    throw new Error(`the download is not the file that was expected: ${url}`);
  const tmp = `${file}.${process.pid}.part`; // never leave a half file that looks finished
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
  return file;
}

function installDeps(log) {
  const ok = Object.entries(DEPS).every(([n, v]) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(depDir(n), 'package.json'))).version === v;
    } catch {
      return false;
    }
  });
  if (ok) return;
  log('installing runtime (once)');
  fs.writeFileSync(at('package.json'), JSON.stringify({ name: 'agent-shorts-home', private: true, dependencies: DEPS }, null, 1));
  const r = spawnSync('npm install --omit=dev --no-audit --no-fund --ignore-scripts --loglevel=error', {
    cwd: HOME,
    shell: true,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`npm install failed: ${(r.stderr || r.stdout || '').trim().slice(-400)}`);
  // onnxruntime ships every platform's binaries; keep ours
  const bin = path.join(depDir('onnxruntime-node'), 'bin');
  for (const napi of fs.existsSync(bin) ? fs.readdirSync(bin) : []) {
    for (const plat of fs.readdirSync(path.join(bin, napi))) {
      const d = path.join(bin, napi, plat);
      if (plat !== process.platform) fs.rmSync(d, { recursive: true, force: true });
      else
        for (const arch of fs.readdirSync(d))
          if (arch !== process.arch) fs.rmSync(path.join(d, arch), { recursive: true, force: true });
    }
  }
}

function installAf(log) {
  const src = path.join(ROOT, 'vendor', 'af');
  const stamp = at('af.version');
  const want = fs.readFileSync(path.join(src, 'VERSION'), 'utf8').trim();
  if (fs.existsSync(AF) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === want) return;
  if (process.platform === 'win32' && process.arch === 'x64') fs.copyFileSync(path.join(src, 'af-win-x64.exe'), AF);
  else {
    log('building andrewframes (once)');
    try {
      execFileSync('sh', [path.join(src, 'build-rustc.sh'), AF], { stdio: 'pipe' });
    } catch (e) {
      throw new Error(`could not build andrewframes, install rustc from https://rustup.rs: ${String(e.stderr || e).slice(-300)}`);
    }
  }
  fs.writeFileSync(stamp, want);
}

/** Is this program there to run? Looks, instead of starting it. */
const onPath = (name) => {
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  return (process.env.PATH ?? '')
    .split(path.delimiter)
    .some((dir) => dir && fs.existsSync(path.join(dir.replaceAll('"', ''), file)));
};

/** Make sure everything is on disk. About 5 ms when it already is. */
export async function setup(voice, log = () => {}) {
  fs.mkdirSync(CACHE, { recursive: true });
  if (!onPath('ffmpeg') || !onPath('ffprobe')) throw new Error('ffmpeg is not on PATH, install it first');
  installDeps(log);
  installAf(log);
  if (!fs.existsSync(MODEL)) log('downloading the voice, 92 MB (once)');
  await Promise.all([
    download(`${HF}/onnx/model_quantized.onnx`, MODEL, 90e6, 'c0c02b3299fd97c34ea92a98e6d41eaa1a739c8f77bf685aac34bd7b34c1132c'),
    download(`${HF}/tokenizer.json`, TOKENS, 1000, '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34'),
    download(`${HF}/voices/${voice}.bin`, voiceFile(voice), 522240).catch((e) => {
      throw new Error(
        /404/.test(e.message) ? `no voice called "${voice}", try af_heart, am_michael, bf_emma or bm_george` : e.message,
      );
    }),
  ]);
}

/** Chrome or Edge: Playwright's own Chromium cannot encode H.264. */
export function browserChannel() {
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const has = (...rel) => pf.some((p) => fs.existsSync(path.join(p, ...rel)));
  if (process.platform === 'win32') {
    if (has('Google', 'Chrome', 'Application', 'chrome.exe')) return 'chrome';
    if (has('Microsoft', 'Edge', 'Application', 'msedge.exe')) return 'msedge';
    throw new Error('needs Chrome or Edge installed');
  }
  return 'chrome';
}

/** Windows can keep a finished program's folder locked for a moment. What stays is only temporary files. */
export const wipe = (dir) => {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* still locked */
  }
};

export const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
/** Folders in the cache called kind-pid-something, whose program is over. */
export const leftovers = (kind) =>
  fs.readdirSync(CACHE).filter((f) => {
    const [, pid] = f.match(`^${kind}-(\\d+)-`) ?? [];
    return pid && !alive(Number(pid));
  });

/** Drops what nobody used for two weeks, but no script and no note of which films are ours. */
export function pruneCache(days = 14) {
  const old = Date.now() - days * 864e5;
  for (const f of fs.readdirSync(CACHE)) {
    if (/^(review-script|made)-/.test(f)) continue;
    const p = path.join(CACHE, f);
    try {
      if (fs.statSync(p).mtimeMs < old) fs.rmSync(p, { recursive: true, force: true });
    } catch {
      /* another run got there first */
    }
  }
}
