// One headless Chrome for everything: recording web pages and drawing the presenter.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fork, spawn } from 'node:child_process';
import { pipeline } from 'node:stream';
import { ROOT, HOME, CACHE, requireDep, browserChannel, leftovers } from './home.mjs';

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.vrm': 'model/gltf-binary',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/mp4',
  '.webm': 'video/webm',
};

/**
 * Chrome's profile and temporary files stay in our own cache, so nothing is left in the PC's temp folder. The profile of an
 * earlier run holds compiled shaders, which has the first picture ready a second sooner. Moving it makes it ours alone.
 */
function profile() {
  const folder = path.join(CACHE, `chrome-${process.pid}-${Date.now()}`);
  for (const used of leftovers('chrome'))
    try {
      fs.renameSync(path.join(CACHE, used), folder);
      return folder;
    } catch {
      /* still locked, or another run was faster */
    }
  fs.mkdirSync(folder);
  return folder;
}

/** Its own context, contexts()[0], keeps those shaders and starts with a blank page: good for the stage, not for pages to record. */
export async function launch() {
  // when we are gone it closes a browser that stayed open, and deletes the folders of this run and of crashed ones
  const guard = fork(path.join(ROOT, 'src', 'guard.mjs'), ['tidy'], {
    cwd: CACHE,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    detached: true,
    windowsHide: true,
  });
  guard.unref();
  guard.channel.unref();
  const { chromium } = requireDep('playwright-core'),
    folder = profile(),
    ours = process.listeners('exit');
  const context = await chromium.launchPersistentContext(folder, {
    channel: browserChannel(),
    headless: true,
    viewport: { width: 800, height: 450 },
    chromiumSandbox: process.platform !== 'linux' || process.getuid() !== 0, // Playwright turns Chrome's sandbox off unless told
    artifactsDir: folder,
    env: { ...process.env, TEMP: folder, TMP: folder, TMPDIR: folder },
    args: [
      '--ignore-gpu-blocklist',
      '--enable-gpu',
      ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--force-color-profile=srgb',
      '--hide-scrollbars',
      '--mute-audio',
    ],
  });
  const browser = context.browser(),
    cdp = await browser.newBrowserCDPSession(),
    { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  guard.send({ browser: processInfo.find((p) => p.type === 'browser').id });
  const crashed = () => guard.connected && guard.send({}); // Windows may give its number to another program
  browser.on('disconnected', crashed);
  /** Asks Chrome to shut down, which saves its shaders. Nobody waits for it: the guard makes sure that it is gone. */
  browser.end = () => {
    browser.off('disconnected', crashed);
    // Playwright would hold up the end of the program with taskkill, which takes a second at best
    for (const listener of process.listeners('exit')) if (!ours.includes(listener)) process.off('exit', listener);
    cdp.send('Browser.close').catch(() => {});
  };
  return browser;
}

/**
 * Serves the stage to our own browser on 127.0.0.1. Only the stage, three.js and files a video names are reachable,
 * and only with this run's random key, so no other page or program on the PC can read project files through it.
 */
export async function serve(handlers = {}) {
  const key = crypto.randomBytes(12).toString('hex'),
    files = new Map();
  const roots = {
    stage: path.join(ROOT, 'stage'),
    fonts: path.join(ROOT, 'assets', 'fonts'),
    dep: path.join(HOME, 'node_modules'),
  };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x'),
        [, k, kind, ...rest] = decodeURIComponent(url.pathname).split('/');
      if (k !== key) {
        res.writeHead(403).end();
        return;
      }
      res.setHeader('cache-control', 'no-store'); // or hundreds of MB of pictures end up in the profile we keep
      if (handlers[kind]) return await handlers[kind](req, res, rest.join('/'), url);
      let file;
      if (kind === 'file') file = files.get(rest[0]);
      else if (roots[kind]) {
        file = path.resolve(roots[kind], rest.join('/'));
        if (!file.startsWith(roots[kind] + path.sep)) file = null;
      }
      if (!file || !fs.existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      // a video player asks for pieces, or it cannot jump to a moment
      const size = fs.statSync(file).size,
        part = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? ''),
        from = part && (part[1] ? +part[1] : Math.max(0, size - +part[2])),
        to = part && (part[1] && part[2] ? Math.min(+part[2], size - 1) : size - 1);
      if (part && (from > to || from >= size)) {
        res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
        return;
      }
      res.writeHead(part ? 206 : 200, {
        'accept-ranges': 'bytes',
        ...(part && { 'content-range': `bytes ${from}-${to}/${size}` }),
        'content-security-policy':
          "connect-src 'self' data: blob:; img-src 'self' data: blob:; media-src 'self' data: blob:; form-action 'none'",
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'content-length': part ? to - from + 1 : size,
      });
      pipeline(fs.createReadStream(file, part ? { start: from, end: to } : {}), res, () => {}); // closes the file too when the browser stops listening
    } catch (e) {
      if (!res.headersSent) res.writeHead(500);
      res.end(String(e.message));
    }
  });
  await new Promise((ok, no) => {
    server.once('error', no);
    server.listen(0, '127.0.0.1', ok);
  });
  const base = `http://127.0.0.1:${server.address().port}/${key}`;
  return {
    base,
    /** Let the stage load one file from disk, returns its address. */
    share(file) {
      const id =
        crypto.createHash('sha1').update(path.resolve(file)).digest('hex').slice(0, 16) + path.extname(file).toLowerCase();
      files.set(id, path.resolve(file));
      return `../file/${id}`;
    },
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Opens a page in the person's own browser. */
export function openPage(url) {
  if (process.env.AGENT_SHORTS_NO_OPEN) return;
  const [c, a] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(c, a, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}
