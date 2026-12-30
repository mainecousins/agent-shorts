// Narration -> audio with the exact time of every phoneme and word. Lines are cached, so re-renders are instant.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fork } from 'node:child_process';
import { CACHE, ROOT } from './home.mjs';

export const RATE = 24000;
const TIMEOUT = 180000;
const WORKER = path.join(ROOT, 'src', 'voice-worker.mjs');
const hash = (...parts) => parts.reduce((h, part) => h.update(part), crypto.createHash('sha1')).digest('hex');
// any change to how speech is made must miss the old cache
const VERSION = hash(fs.readFileSync(WORKER), fs.readFileSync(path.join(ROOT, 'src', 'words.mjs'))).slice(0, 8);

function readLine(file) {
  const now = new Date();
  for (const ext of ['json', 'f32']) fs.utimesSync(`${file}.${ext}`, now, now); // keep used entries alive
  const { buffer, byteOffset, length } = fs.readFileSync(`${file}.f32`);
  return {
    ...JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')),
    pcm: new Float32Array(buffer.slice(byteOffset, byteOffset + length)),
  };
}

/** A voice that loads at the first new line and stays loaded. Call close() when done. */
export function openVoice({ voice = 'af_heart', speed = 1 } = {}) {
  const jobs = []; // {resolve, reject} by id
  const made = new Map(); // cache file -> promise, so a line that comes twice is spoken once
  let worker = null,
    complaints = '';

  const failAll = (error) => {
    for (const job of jobs) job.reject(error); // does nothing to finished ones
  };
  const start = () => {
    const child = fork(WORKER, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    child.stderr.on('data', (text) => {
      complaints = (complaints + text).slice(-300);
    });
    child.on('message', ({ id, error }) => (error ? jobs[id].reject(new Error(`voice: ${error}`)) : jobs[id].resolve()));
    child.on('error', failAll);
    child.on('exit', (code) => {
      worker = null;
      failAll(new Error(`voice process stopped (${code}): ${complaints}`));
    });
    return child;
  };
  const make = (text, out) =>
    new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error(`voice took over 3 minutes on "${text.slice(0, 40)}"`)), TIMEOUT).unref();
      worker ??= start();
      worker.send({ id: jobs.push({ resolve, reject }) - 1, text, voice, speed, out });
    });

  return {
    async say(text) {
      const file = path.join(CACHE, `voice-${hash(JSON.stringify([VERSION, text, voice, speed])).slice(0, 20)}`);
      if (!made.has(file) && !fs.existsSync(`${file}.json`)) made.set(file, make(text, file));
      await made.get(file);
      return readLine(file);
    },
    close() {
      worker?.removeAllListeners('exit');
      worker?.kill('SIGKILL');
      worker = null;
    },
  };
}

/** Loudness of speech only (quiet parts skipped), in dBFS. */
export function speechLevel(pcm) {
  const size = 1200,
    energies = [];
  for (let start = 0; start + size <= pcm.length; start += size) {
    let energy = 0;
    for (let i = start; i < start + size; i++) energy += pcm[i] * pcm[i];
    energies.push(energy / size);
  }
  const gate = 0.01 * Math.max(...energies, 1e-9);
  const loud = energies.filter((energy) => energy > gate);
  return 10 * Math.log10(loud.reduce((a, b) => a + b, 0) / Math.max(1, loud.length) + 1e-12);
}

export function wav(pcm, rate = RATE) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + pcm.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), 44 + i * 2);
  return b;
}
