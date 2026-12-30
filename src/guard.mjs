// Two small helpers that outlive the main process by a moment, so nothing is left behind however it ends:
//   guard.mjs run <command>   runs a command, and stops it and everything it started
//   guard.mjs tidy            closes the browser it was told about, then deletes the folders of runs that are over, all but one
//                             Chrome profile
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { CACHE, alive, leftovers, wipe } from './home.mjs';

const [, , job, command] = process.argv,
  windows = process.platform === 'win32';
for (const signal of ['SIGINT', 'SIGBREAK', 'SIGTERM', 'SIGHUP'])
  try {
    process.on(signal, () => {}); // Ctrl+C reaches us too: finish the job first
  } catch {
    /* not on this system */
  }

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Stops a program and everything it started. */
const kill = (pid) => {
  if (windows) spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
  else process.kill(-pid, 'SIGKILL');
};

function run() {
  const child = spawn(command, { shell: true, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
  child.on('error', () => process.exit(127));
  child.on('exit', (code) => process.exit(code ?? 1));
  return () => kill(windows ? child.pid : process.pid); // elsewhere the command is in our own group
}

let browser;
process.on('message', (told) => {
  ({ browser } = told);
});
/** Chrome gets three seconds to save its shaders and go. Now and then it stays, and would keep running for ever. */
async function closeBrowser() {
  for (let i = 0; i < 30 && alive(browser); i++) await wait(100);
  if (alive(browser)) kill(browser);
}

/** Windows can keep a folder locked for some seconds after its program was stopped, hence the many tries. */
async function tidy() {
  if (browser) await closeBrowser();
  const over = () => [...leftovers('work'), ...leftovers('chrome').slice(1)]; // the next run starts sooner with a used profile
  for (let i = 0; i < 10; i++) {
    await wait(250);
    for (const folder of over()) wipe(path.join(CACHE, folder));
    if (!over().length) break;
  }
}

const finish = job === 'run' ? run() : tidy;
process.on('disconnect', async () => {
  await finish();
  process.exit(1);
});
