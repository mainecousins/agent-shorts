// Only the newest films stay on disk. Their scripts stay (review.mjs saves them), so an older one can be made again.
import fs from 'node:fs';
import path from 'node:path';
import { CACHE, wipe } from './home.mjs';

const KEEP = 3,
  JUST_MADE = 10 * 60e3; // ms: films of several sessions can be finished at once, and each must still be sent
/** Every film we know of, newest first: its files, its --keep folder, and the record that says so. */
const list = () =>
  fs
    .readdirSync(CACHE)
    .filter((f) => /^made-.*\.json$/.test(f))
    .flatMap((f) => {
      const record = path.join(CACHE, f);
      try {
        return [{ record, at: fs.statSync(record).mtimeMs, ...JSON.parse(fs.readFileSync(record, 'utf8')) }];
      } catch {
        return []; // another run is writing or deleting it
      }
    })
    .sort((a, b) => b.at - a.at);
const look = (f) => {
  const s = fs.statSync(f, { throwIfNoEntry: false });
  return s && { file: f, size: s.size, time: s.mtimeMs };
};
/** Still the file we wrote? One that was moved, edited or written over is not ours to delete. */
const ours = (x) => {
  const now = look(x.file);
  return now?.size === x.size && now.time === x.time;
};

/** Writes down a new film (all its files, and its --keep folder), then deletes the ones that are too old. */
export function addFilm(files, work) {
  if (process.env.AGENT_SHORTS_KEEP === 'all') return;
  const name = `made-${Date.now()}-${process.pid}.json`;
  fs.writeFileSync(path.join(CACHE, name), JSON.stringify({ files: files.map(look), work }));
  dropOld();
}
/** A film that is being reviewed counts as new again. */
export function stillWanted(film) {
  const now = new Date();
  for (const { record, files } of list()) if (files.some((x) => x.file === film)) fs.utimesSync(record, now, now);
}

function dropOld() {
  let kept = 0;
  for (const { record, at, files, work } of list()) {
    const left = files.filter(ours);
    if (left.length && (++kept <= KEEP || Date.now() - at < JUST_MADE)) continue;
    try {
      for (const x of left) fs.unlinkSync(x.file);
    } catch {
      continue; // it is being played: the next film tries again
    }
    if (work) wipe(work);
    fs.rmSync(record, { force: true });
  }
}
