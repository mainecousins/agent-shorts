// Runs in its own process: the ONNX runtime can hang Node on exit on Windows, so the parent just kills this one.
import fs from 'node:fs';
import os from 'node:os';
import { requireDep, MODEL, TOKENS, voiceFile } from './home.mjs';
import { tokenize } from './words.mjs';

const RATE = 24000;
const SECONDS_PER_UNIT = 600 / RATE; // the model counts durations in steps of 600 samples
// The model reports every sound 50 ms later than it is heard. Measured the same in four voices; test/film.test.mjs guards it.
const BIAS = 0.05;
const STYLE_SIZE = 256;
const MAX_SYMBOLS = 509;
const CHUNK_GAP = 0.22;
// espeak's phonemes -> the set Kokoro was trained on
const MAP = [
  ['ʔˌn̩', 'tᵊn'],
  ['ʔn̩', 'tᵊn'],
  ['ʔn', 'tn'],
  ['ʔ', 't'],
  ['aɪ', 'I'],
  ['aʊ', 'W'],
  ['dʒ', 'ʤ'],
  ['eɪ', 'A'],
  ['tʃ', 'ʧ'],
  ['ɔɪ', 'Y'],
  ['əl', 'ᵊl'],
  ['oʊ', 'O'],
  ['əʊ', 'O'],
  ['oːɹ', 'ɔɹ'],
  ['ɜːɹ', 'ɜɹ'],
  ['ɜː', 'ɜɹ'],
  ['ɪə', 'iə'],
  ['ʲ', ''],
  ['ɚ', 'əɹ'],
  ['r', 'ɹ'],
  ['x', 'k'],
  ['ɐ', 'ə'],
  ['ɬ', 'l'],
  ['ɾ', 'T'],
  ['ː', ''],
  ['g', 'ɡ'],
];
const toKokoro = (group) => {
  for (const [espeak, kokoro] of MAP) group = group.replaceAll(espeak, kokoro);
  return group === 'I' ? 'ˌI' : group;
};

const sum = (list) => list.reduce((total, x) => total + x, 0);

// A film waits for this and it lasts seconds: don't queue behind everything else that keeps the processor busy.
try {
  os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL);
} catch {
  /* only Windows lets everybody do this */
}
const { phonemize } = requireDep('phonemizer');
const ort = requireDep('onnxruntime-node');
const vocab = JSON.parse(fs.readFileSync(TOKENS, 'utf8')).model.vocab;
const loading = ort.InferenceSession.create(MODEL, {
  intraOpNumThreads: 8,
  interOpNumThreads: 1,
  logSeverityLevel: 3,
  // threads that spin while they wait burn as much processor time as the speech itself
  extra: { session: { intra_op: { allow_spinning: '0' } } },
});
loading.catch(() => {}); // the first line reports it

/** Text -> its phonemes in groups, for many texts in one call: espeak sets its voice up again for each call, the slow part. */
async function phonemeGroups(texts, lang) {
  const unique = [...new Set(texts)];
  let lines = await phonemize(unique.join('\n\n'), lang);
  // punctuation inside a text can split it over several lines, and then nothing lines up: ask one by one
  if (lines.length !== unique.length) {
    lines = [];
    for (const text of unique) lines.push((await phonemize(text, lang)).join(' '));
  }
  return new Map(unique.map((text, i) => [text, lines[i].split(/\s+/).filter(Boolean).map(toKokoro)]));
}

/** Text -> [{text, ph, pause}], phonemized clause by clause so linking and stress sound natural. */
async function toPhonemes(text, lang) {
  const words = tokenize(text);
  const clauses = [];
  words.forEach((word, i) => {
    if (!i || words[i - 1].pause) clauses.push([]);
    clauses.at(-1).push(word);
  });
  const sayAll = (clause) => clause.map((word) => word.say).join(' ');
  const groups = await phonemeGroups([...clauses.map(sayAll), ...words.map((word) => word.say)], lang);
  for (const clause of clauses) {
    const whole = groups.get(sayAll(clause));
    const alone = clause.map((word) => groups.get(word.say));
    // said together, words can merge ("of the"): then nobody knows whose group is whose, and each word is said as if alone
    const separable = whole.length === sum(alone.map((own) => own.length));
    let at = 0;
    clause.forEach((word, i) => {
      word.ph = (separable ? whole.slice(at, at + alone[i].length) : alone[i]).join(' ');
      at += alone[i].length;
    });
  }
  return words.filter((word) => word.ph);
}

/** Every symbol the model reads, with the index of its word, or -1 for pauses and spaces. */
function toSymbols(words) {
  const symbols = [];
  const add = (symbol, word) => vocab[symbol] != null && symbols.push({ symbol, word });
  words.forEach(({ ph, pause }, i) => {
    for (const symbol of ph) add(symbol, i);
    if (pause) add(pause, -1);
    if (i < words.length - 1) add(' ', -1);
  });
  return symbols;
}

async function runModel(symbols, style, speed) {
  const ids = [0, ...symbols.map(({ symbol }) => vocab[symbol]), 0];
  const row = Math.min(symbols.length, MAX_SYMBOLS) * STYLE_SIZE;
  const session = await loading;
  const { waveform, durations } = await session.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    style: new ort.Tensor('float32', style.slice(row, row + STYLE_SIZE), [1, STYLE_SIZE]),
    speed: new ort.Tensor('float32', [speed], [1]),
  });
  const pcm = waveform.data;
  const seconds = Array.from(durations.data, (units) => Math.max(1, Math.round(Number(units))) * SECONDS_PER_UNIT);
  if (Math.abs(sum(seconds) - pcm.length / RATE) > 0.03)
    throw new Error(`voice timing is off: ${sum(seconds)} vs ${pcm.length / RATE}`);
  return { pcm, seconds };
}

/** Lips part exactly when a P or B is heard: at the sharpest rise in loudness near it. */
function alignLips(phones, pcm) {
  const loudness = (time) => {
    const from = Math.max(0, Math.round((time - 0.0025) * RATE));
    let energy = 0;
    for (let i = from; i < from + 120 && i < pcm.length; i++) energy += pcm[i] * pcm[i];
    return Math.log10(energy / 120 + 1e-6);
  };
  for (const phone of phones) {
    if (phone.p !== 'p' && phone.p !== 'b') continue;
    let burst = 0,
      sharpest = 1;
    for (let t = phone.a - 0.015; t < phone.b + 0.06; t += 0.005) {
      const rise = (loudness(t) + loudness(t + 0.005) - loudness(t - 0.005) - loudness(t - 0.01)) / 2;
      if (rise > sharpest) {
        sharpest = rise;
        burst = t;
      }
    }
    if (burst) {
      phone.b = burst;
      phone.a = Math.min(phone.a, burst - 0.06);
    }
  }
}

async function synthesize(words, style, speed) {
  const symbols = toSymbols(words);
  const { pcm, seconds } = await runModel(symbols, style, speed);
  const phones = [];
  const spans = words.map(() => null);
  let end = seconds[0] - BIAS,
    stress = 0,
    markStart = null;
  symbols.forEach(({ symbol, word }, i) => {
    const start = end;
    end += seconds[i + 1];
    if (symbol === 'ˈ' || symbol === 'ˌ') {
      stress = symbol === 'ˈ' ? 2 : 1;
      markStart = start; // the mark's time belongs to the sound after it
      return;
    }
    const phone = { p: word < 0 ? ' ' : symbol, a: markStart ?? start, b: end, s: stress };
    stress = 0;
    markStart = null;
    phones.push(phone);
    if (word >= 0) spans[word] = [spans[word]?.[0] ?? phone.a, phone.b];
  });
  alignLips(phones, pcm);
  return {
    pcm,
    phones,
    words: words.map(({ text, pause }, i) => ({ text, a: spans[i]?.[0] ?? 0, b: spans[i]?.[1] ?? 0, end: pause })),
  };
}

/** Cut the silence around the speech, down to 50 ms before and 100 ms after. */
function trim({ pcm, phones, words }) {
  const gate = 0.012 * pcm.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0);
  let first = 0,
    last = pcm.length - 1;
  while (first < last && Math.abs(pcm[first]) < gate) first++;
  while (last > first && Math.abs(pcm[last]) < gate) last--;
  const from = Math.max(0, Math.trunc(first - 0.05 * RATE));
  const to = Math.min(pcm.length, Math.trunc(last + 0.1 * RATE));
  const shift = (time) => Math.min((to - from) / RATE, Math.max(0, time - from / RATE));
  const shiftAll = (list) => list.map((x) => ({ ...x, a: shift(x.a), b: shift(x.b) }));
  return { pcm: pcm.slice(from, to), phones: shiftAll(phones), words: shiftAll(words) };
}

/** The model takes about 500 symbols: split long narration at sentence ends, or anywhere if one sentence is endless. */
function toChunks(words) {
  const chunks = [];
  let length = 0,
    full = true;
  for (const word of words) {
    if (full) {
      chunks.push([]);
      length = 0;
    }
    chunks.at(-1).push(word);
    length += word.ph.length + 2;
    full = length > 420 || (length > 260 && /[.!?…]/.test(word.pause));
  }
  return chunks;
}

function readStyle(voice) {
  const { buffer, byteOffset, length } = fs.readFileSync(voiceFile(voice));
  return new Float32Array(buffer.slice(byteOffset, byteOffset + length));
}

async function speakLine({ text, voice, speed, out }) {
  const words = await toPhonemes(text, voice[0] === 'b' ? 'en-gb' : 'en-us');
  if (!words.length) throw new Error(`nothing to say in: "${text}"`);
  const style = readStyle(voice);
  const pieces = [],
    phones = [],
    spokenWords = [];
  let start = 0;
  const milliseconds = (time) => Math.round((time + start) * 1000) / 1000;
  const place = (list) => list.map((x) => ({ ...x, a: milliseconds(x.a), b: milliseconds(x.b) }));
  for (const chunk of toChunks(words)) {
    if (pieces.length) {
      pieces.push(new Float32Array(CHUNK_GAP * RATE));
      start += CHUNK_GAP;
    }
    const part = trim(await synthesize(chunk, style, speed));
    pieces.push(part.pcm);
    phones.push(...place(part.phones));
    spokenWords.push(...place(part.words));
    start += part.pcm.length / RATE;
  }
  const pcm = Buffer.concat(pieces.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
  fs.writeFileSync(`${out}.f32`, pcm);
  // written last: it marks the entry as complete
  fs.writeFileSync(`${out}.json`, JSON.stringify({ dur: pcm.length / 4 / RATE, phones, words: spokenWords }));
}

let queue = Promise.resolve();
process.on('message', (job) => {
  queue = queue
    .then(() => speakLine(job))
    .then(
      () => process.send({ id: job.id }),
      (e) => process.send({ id: job.id, error: e.message }),
    );
});
process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'));
