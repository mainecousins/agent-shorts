// The review page: watch, pause, point at something, write what should change, send.
// It runs from `short review` on this computer, or as a private claude.ai page (window.REVIEW holds its data).
import { ROOM, clock, draftOf, isWhole, labels, letter, report, unsent, wholes } from './notes.js';
import { COMMENTS, plain, ready as wake, tell } from './tell.js';
import { el } from './dom.js';
import { clamp } from './util.js';

const FRAME = 1 / 30;

const CSS = `
:root{--ink:#171a2b;--deep:#12152a;--line:#2f3560;--hot:#d5461a;--pin:#ff6b35;--soft:#5a607f}
*{box-sizing:border-box} html,body{height:100%} [hidden]{display:none!important}
body{font:500 16px/1.4 Bric,system-ui,sans-serif;color:var(--ink);background:var(--deep);display:grid;grid-template-columns:minmax(0,1fr) 400px;overflow:hidden}
button,textarea{font:inherit;color:inherit} button{cursor:pointer} button:disabled{opacity:.5;cursor:default} :focus-visible{outline:3px solid #7f9bff;outline-offset:2px}
main{min-width:0;min-height:0;display:flex;flex-direction:column;gap:14px;padding:20px 24px 18px;color:#e7eaff}
.box{flex:1;min-height:0;container-type:size;display:grid;place-items:center}
.frame{position:relative;width:min(100cqw,100cqh*var(--ar));aspect-ratio:var(--ar);border-radius:10px;touch-action:none;user-select:none}
.frame video{position:absolute;inset:0;width:100%;height:100%;display:block;border-radius:10px;background:#000} .frame.paused{cursor:crosshair} .wait{position:absolute;inset:0;display:grid;place-items:center;color:#b9c0e6;pointer-events:none}
.pin{position:absolute;display:grid;place-items:center;width:34px;height:34px;margin:-36px 0 0 2px;border-radius:50% 50% 50% 4px;transform-origin:0 100%;border:3px solid #fff;background:var(--hot);color:#fff;font-weight:700;font-size:15px;line-height:1;padding:0;box-shadow:0 2px 10px rgba(10,12,30,.5)}
.pin.box{margin:-17px 0 0 -17px;border-radius:50%;transform-origin:center}
.area{position:absolute;border:3px solid var(--pin);border-radius:8px;box-shadow:0 0 0 2px rgba(10,12,30,.45),inset 0 0 0 2px rgba(10,12,30,.25);pointer-events:none}
.write{position:absolute;z-index:3;width:300px;background:#fff;color:var(--ink);border-radius:14px;padding:12px;box-shadow:0 14px 44px rgba(8,10,30,.5);display:flex;flex-direction:column;gap:10px;cursor:auto;user-select:auto;touch-action:auto}
textarea{width:100%;border:2px solid #c9cee2;border-radius:10px;padding:9px 11px;resize:none;background:#fff;field-sizing:content;min-height:76px;max-height:220px} textarea::placeholder{color:#686e8c;opacity:1}
.row{display:flex;gap:8px;align-items:center} .row .t{flex:1;color:var(--soft);font-variant-numeric:tabular-nums}
.go{height:44px;border:0;border-radius:11px;background:var(--hot);color:#fff;font-weight:700;padding:0 18px} .go:not(:disabled):hover{background:#bb3b13} .alt{height:44px;border:2px solid #c9cee2;border-radius:11px;background:#fff;font-weight:700;padding:0 14px} .alt:hover{border-color:var(--ink)}
.bar{position:relative;height:44px;touch-action:none} .bar input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.track{position:absolute;left:0;right:0;top:19px;height:8px;display:flex;gap:3px;pointer-events:none} .track i{background:#3a4170;border-radius:4px;overflow:hidden;min-width:2px} .track i b{display:block;height:100%;width:0;background:#c6cff8}
.head{position:absolute;top:13px;width:20px;height:20px;margin-left:-10px;border-radius:50%;background:#fff;pointer-events:none;box-shadow:0 1px 6px rgba(0,0,0,.4)} .bar input:focus-visible~.head{outline:3px solid #7f9bff;outline-offset:2px}
.mark{position:absolute;top:-9px;height:24px;min-width:24px;margin-left:-12px;border:2px solid var(--deep);border-radius:12px;background:var(--pin);color:var(--deep);font-weight:700;font-size:13px;line-height:1;padding:0 4px}
.ctl{display:flex;flex-wrap:wrap;gap:10px 12px;align-items:center} .ctl button,.tabs button{height:44px;min-width:44px;border:2px solid var(--line);border-radius:11px;background:transparent;color:#e7eaff;font-weight:700;padding:0 14px} .ctl button:hover,.tabs button:hover{border-color:#8791cc} .ctl .play{background:#e7eaff;color:var(--deep);border-color:#e7eaff;min-width:92px}
.ctl .t{font-variant-numeric:tabular-nums;min-width:112px} .ctl .hint{flex:1;min-width:220px;color:#b9c0e6} .tabs{display:flex;gap:8px} .tabs button[aria-pressed=true]{background:#e7eaff;color:var(--deep);border-color:#e7eaff}
aside{background:#fff;min-height:0;display:flex;flex-direction:column} .list{flex:1;min-height:0;overflow:auto;padding:24px 24px 12px;display:flex;flex-direction:column;gap:14px} h1{font-size:26px;line-height:1.1;margin:0} h2{font-size:16px;margin:10px 0 0} p{margin:0;color:var(--soft)}
ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px} li.n{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;border:2px solid #dfe2ee;border-radius:13px;padding:10px} li.n.whole{display:block;padding:10px 12px} li.n.on{border-color:var(--hot)}
.thumb{position:relative;width:128px;aspect-ratio:var(--ar);padding:0;border:0;border-radius:7px;background:#c9cee2;cursor:pointer;overflow:hidden;align-self:start} .thumb.tall{width:70px} .thumb canvas{position:absolute;inset:0;width:100%;height:100%} .thumb i{position:absolute;width:16px;height:16px;margin:-8px 0 0 -8px;border:3px solid var(--hot);border-radius:50%;box-shadow:0 0 0 2px #fff,inset 0 0 0 1px #fff} .thumb i.box{margin:0;border-radius:3px;min-width:8px;min-height:8px}
.n .top{display:flex;align-items:center;gap:6px} .n .act{display:flex;margin:4px 0 0 -7px} .n .jump{display:flex;gap:9px;align-items:center;flex:1;border:0;background:none;padding:4px 0;text-align:left;font-weight:700;font-variant-numeric:tabular-nums} .n .jump:hover{text-decoration:underline} .n .no{flex:none;width:26px;height:26px;border-radius:50%;background:var(--hot);color:#fff;display:grid;place-items:center;font-size:14px}
.n .sm{border:0;background:none;color:var(--soft);padding:6px 7px;border-radius:7px} .n .sm:hover{background:#eef0f7;color:var(--ink)} .n .tx{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:4px;color:var(--ink)}
.old li{color:var(--soft);overflow-wrap:anywhere} .old b{color:var(--ink);font-variant-numeric:tabular-nums}
.foot{border-top:2px solid #eceef6;padding:14px 24px 20px;display:flex;flex-direction:column;gap:10px} .foot textarea{min-height:46px;max-height:120px} .foot label{font-weight:700} .foot .go{flex:1} .foot .row textarea{flex:1} .foot .row .alt{align-self:end;height:46px} .send{border-top:2px solid #eceef6;margin:4px -24px 0;padding:14px 24px 0} #msg{color:var(--soft)} #msg.bad{color:#b3261e} #msg:empty{display:none} .online .foot{padding-bottom:64px} .old .alt{margin-top:10px}
.done{grid-column:1/-1;min-height:100dvh;margin:0;display:grid;place-content:center;justify-items:center;gap:12px;color:#e7eaff;text-align:center;padding:24px} .done p{color:#b9c0e6;max-width:34ch} .done h1{font-size:40px}
@media(max-width:900px){body{display:block;height:auto;overflow:auto} main{padding:10px 12px 12px;gap:8px} .box{flex:none;container-type:inline-size} .frame{width:min(100cqw,58dvh*var(--ar))} .write{position:static;width:100%} .ctl{gap:8px} .ctl button,.tabs button{padding:0 12px} .ctl .play{min-width:78px} .ctl .t{flex:1 0 auto;white-space:nowrap;text-align:right} .ctl .play~.t~button{flex:1 0 auto} .ctl .hint{order:9;flex-basis:100%;font-size:15px} .list{padding:20px 16px 12px;overflow:visible} .foot{padding:12px 16px 28px} .send{margin:4px -16px 0;padding:14px 16px 0} .n .sm{min-height:44px;padding:6px 10px}}
@media(prefers-reduced-motion:no-preference){.pin{animation:pop .18s ease-out} @keyframes pop{from{transform:scale(.4)}}}`;

const percent = (v) => `${v * 100}%`;
const spotStyle = (n) => `left:${percent(n.x)};top:${percent(n.y)};`;
const boxStyle = (n) => `${spotStyle(n)}width:${percent(n.w)};height:${percent(n.h)}`;

/** Frames of the films at any moment, one after another, from a second player nobody sees. */
function frameReader(films) {
  const player = el('video', { muted: true, preload: 'auto', playsInline: true });
  let loaded = null,
    queue = Promise.resolve();
  const happens = (event) =>
    new Promise((ok, fail) => {
      const late = setTimeout(() => {
        loaded = null;
        fail(new Error('the video did not answer'));
      }, 8000);
      player.addEventListener(
        event,
        () => {
          clearTimeout(late);
          ok();
        },
        { once: true },
      );
    });
  const show = async (f, t) => {
    if (loaded !== f) {
      const ready = happens('loadeddata');
      player.src = films[f].url;
      await ready;
      loaded = f;
    }
    if (Math.abs(player.currentTime - t) <= 1e-4) return;
    // the new frame comes a little after 'seeked'
    const there = happens('seeked'),
      drawn = new Promise((ok) => {
        player.requestVideoFrameCallback?.(ok);
        setTimeout(ok, 1500);
      });
    player.currentTime = t;
    await there;
    await drawn;
  };
  /** Calls use(player) once it shows film f at t. */
  return (f, t, use) => {
    const turn = queue.then(async () => {
      await show(f, t);
      return use(player);
    });
    queue = turn.catch(() => {});
    return turn;
  };
}

/** Marks a note on a picture: a numbered box, or a ring that leaves the thing itself visible. */
function drawMark(g, n, number, left, top, width, height) {
  const x = left + n.x * width,
    y = top + n.y * height;
  const circle = (radius, line, color) => {
    g.beginPath();
    g.arc(x, y, radius, 0, 7);
    g.lineWidth = line;
    g.strokeStyle = color;
    g.stroke();
  };
  if (!n.w) {
    circle(17, 5, '#ff2d00');
    circle(20, 1.5, '#fff');
    return;
  }
  g.lineWidth = 4;
  g.strokeStyle = '#ff6b35';
  g.strokeRect(x, y, n.w * width, n.h * height);
  circle(13, 2, '#fff');
  g.fillStyle = '#d5461a';
  g.fill();
  g.fillStyle = '#fff';
  g.font = '700 15px Bric';
  g.textAlign = 'center';
  g.fillText(String(number), x, y + 1);
}
const PER_PICTURE = 8,
  CAPTION = 40;
/** Pictures of the exact frames the notes are about, with their marks on them. */
async function markedPictures(films, notes, frameAt) {
  const out = [];
  for (const f of films.keys()) {
    const mine = notes.map((n, i) => ({ n, number: i + 1 })).filter(({ n }) => n.f === f);
    if (!mine.length) continue;
    const shape = await frameAt(f, mine[0].n.t, (v) => v.videoHeight / v.videoWidth),
      tall = shape > 1,
      width = tall ? 420 : 800,
      height = Math.round(width * shape);
    for (let k = 0; k < mine.length; k += PER_PICTURE) {
      const part = mine.slice(k, k + PER_PICTURE),
        columns = Math.min(tall ? 4 : 2, part.length),
        picture = el('canvas', {
          width: columns * width,
          height: Math.ceil(part.length / columns) * (height + CAPTION),
        }),
        g = picture.getContext('2d');
      g.fillStyle = '#12152a';
      g.fillRect(0, 0, picture.width, picture.height);
      g.textBaseline = 'middle';
      for (const [i, { n, number }] of part.entries()) {
        const left = (i % columns) * width,
          top = Math.floor(i / columns) * (height + CAPTION);
        await frameAt(f, n.t, (v) => g.drawImage(v, left, top + CAPTION, width, height));
        g.font = '700 22px Bric';
        g.fillStyle = '#fff';
        g.textAlign = 'left';
        g.fillText(`${number}   ${clock(n.t)}`, left + 14, top + 21);
        if (n.x != null) drawMark(g, n, number, left, top + CAPTION, width, height);
      }
      out.push(picture.toDataURL('image/jpeg', 0.86));
    }
  }
  return out;
}

export default async function () {
  document.title = 'Review the video';
  document.documentElement.lang = 'en';
  document.head.append(el('style', { textContent: CSS }));
  const hold = el('p', { className: 'done', textContent: 'Getting the video' });
  document.body.append(hold);
  const link = window.REVIEW ? online(window.REVIEW) : local(),
    { films, draft, last } = await link.now();
  hold.remove();
  if (window.REVIEW) document.body.classList.add('online'); // claude.ai keeps its own button in that corner
  const names = labels(films.map((f) => f.name));
  const saved = draftOf(draft);
  let left = saved.left,
    notes = saved.notes,
    cur = 0,
    open = null,
    chosen = null,
    drag = null,
    busy = false;
  const film = () => films[cur],
    order = () => notes.filter((n) => !isWhole(n)).sort((a, b) => a.f - b.f || a.t - b.t),
    no = (n) => order().indexOf(n) + 1;

  const video = el('video', { playsInline: true, preload: 'auto' }),
    layer = el('div'),
    frame = el('div', { className: 'frame paused' }, video, layer),
    box = el('div', { className: 'box' }, frame);
  const seek = el('input', {
      type: 'range',
      min: 0,
      max: 1,
      step: 'any',
      value: 0,
      attr: { 'aria-label': 'Position in the video' },
    }),
    track = el('div', { className: 'track' }),
    head = el('div', { className: 'head' }),
    marks = el('div'),
    bar = el('div', { className: 'bar' }, seek, track, head, marks);
  const play = el('button', { className: 'play', type: 'button', textContent: 'Play' }),
    time = el('span', { className: 't' }),
    hint = el('span', { className: 'hint' }),
    mute = el('button', { type: 'button', textContent: 'Mute', attr: { 'aria-pressed': 'false' } });
  const step = (d, label, text) =>
    el('button', {
      type: 'button',
      textContent: text,
      onclick: () => go(video.currentTime + d),
      attr: { 'aria-label': label, title: label },
    });
  const tabs = films.length > 1 ? el('div', { className: 'tabs', attr: { role: 'group', 'aria-label': 'Which video' } }) : null,
    moment = el('button', {
      type: 'button',
      textContent: 'Comment here',
      onclick: () => write({ t: video.currentTime }),
      attr: { title: 'About this moment, not one spot (C)' },
    });
  const main = el(
    'main',
    {},
    tabs,
    box,
    bar,
    el(
      'div',
      { className: 'ctl' },
      play,
      step(-FRAME, 'One frame back', '‹'),
      step(FRAME, 'One frame on', '›'),
      time,
      moment,
      mute,
      hint,
    ),
  );
  const list = el('ol'),
    empty = el('p', { textContent: 'Pause the video, then click a spot or drag a box around it.' }),
    msg = el('p', { id: 'msg', attr: { role: 'status' } });
  const whole = el('textarea', {
      id: 'all',
      value: saved.whole ?? '',
      placeholder: 'What should change overall?',
      rows: 1,
      maxLength: ROOM,
    }),
    add = el('button', { className: 'alt', type: 'button', textContent: 'Add' }),
    send = el('button', { className: 'go', type: 'button' }),
    copy = el('button', { className: 'alt', type: 'button', textContent: 'Copy comments', hidden: true }),
    wholeHead = el('h2', { textContent: 'About the whole video' }),
    wholeList = el('ol');
  const past = (title, l, more) =>
    el(
      'div',
      { className: 'old' },
      el('h2', { textContent: title }),
      el(
        'ol',
        { attr: { style: 'margin-top:8px' } },
        ...l.notes.map((n) =>
          el('li', {}, el('b', { textContent: `${n.at ?? (isWhole(n) ? 'Whole video' : clock(n.t))} ` }), n.note ?? n.text),
        ),
        ...[l.overall ?? []]
          .flat()
          .filter(Boolean)
          .map((t) => el('li', {}, el('b', { textContent: 'Whole video ' }), t)),
      ),
      more,
    );
  const waiting =
    left &&
    past(
      'Not sent yet, from the version before',
      left,
      el('button', {
        className: 'alt',
        type: 'button',
        textContent: 'Add them here',
        onclick: () => {
          notes.push(
            ...left.notes.map((n) => ({
              ...n,
              id: crypto.randomUUID(),
              ...(!isWhole(n) && { f: Math.min(n.f, films.length - 1) }),
            })),
          );
          left = undefined;
          waiting.remove();
          store();
          paint();
        },
      }),
    );
  const old = last?.notes?.length || last?.overall?.length ? past('Your comments from last time', last) : null;
  const side = el(
    'aside',
    {},
    el(
      'div',
      { className: 'list' },
      el('h1', { textContent: 'Your comments' }),
      empty,
      list,
      wholeHead,
      wholeList,
      ...[waiting, old].filter(Boolean),
    ),
    el(
      'div',
      { className: 'foot' },
      el('label', { htmlFor: 'all', textContent: 'Comment on the whole video' }),
      el('div', { className: 'row' }, whole, add),
      el('div', { className: 'send' }, msg, el('div', { className: 'row' }, send, copy)),
    ),
  );
  document.body.append(main, side);

  const say = (t, bad) => {
    msg.textContent = t;
    msg.classList.toggle('bad', !!bad);
  };
  // a finished note is kept at once and typing a moment later, so closing the page loses nothing
  let timer = null,
    saving = Promise.resolve(),
    lost = false;
  const store = () => {
    clearTimeout(timer);
    timer = null;
    const text = open?.area.value,
      typing = text?.trim() ? { ...open.now, id: open.note?.id ?? '', f: open.f, text } : undefined;
    saving = link.draft(structuredClone({ notes, whole: whole.value, left, typing })).then(
      () => {
        if (lost) {
          lost = false;
          copy.hidden = true;
          say('');
        }
      },
      (e) => {
        lost = true;
        copy.hidden = false;
        say(e.plain ?? GONE, true);
      },
    );
  };
  const storeSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(store, 250);
  };
  addEventListener('pagehide', () => {
    if (timer) store();
  });
  copy.onclick = async () => {
    finish();
    addWhole();
    const t = [
      ...order().map(
        (n, i) =>
          `${i + 1}. ${films.length > 1 ? `${names[n.f]} ` : ''}${clock(n.t)}${n.x != null ? ` at ${Math.round(n.x * 100)}% ${Math.round(n.y * 100)}%` : ''}: ${n.text}`,
      ),
      ...wholes(notes).map((t) => `Whole video: ${t}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(t);
      say('Copied. Paste them in the chat.');
    } catch {
      say(t);
    }
  };

  // ---- playing
  const dur = () => video.duration || 0;
  const go = (t) => {
    video.pause();
    video.currentTime = clamp(t, 0, Math.max(0, dur() - 0.02));
  };
  const toggle = () => {
    if (video.paused) {
      finish();
      chosen = null;
      video.play();
    } else video.pause();
  };
  play.onclick = toggle;
  mute.onclick = () => {
    video.muted = !video.muted;
    mute.setAttribute('aria-pressed', video.muted);
    mute.textContent = video.muted ? 'Unmute' : 'Mute';
  };
  seek.oninput = () => {
    finish();
    chosen = null;
    go(+seek.value);
  };
  seek.onkeydown = (e) => {
    if (/^Arrow/.test(e.key)) e.preventDefault();
  };
  for (const k of ['play', 'pause', 'seeked', 'timeupdate', 'ended']) video.addEventListener(k, () => draw());
  video.addEventListener('error', () => say('This browser cannot play that video.', true));
  const choose = (i, t = 0) => {
    cur = i;
    const scenes = film().scenes;
    video.src = film().url;
    frame.style.setProperty('--ar', 16 / 9);
    video.onloadedmetadata = () => {
      frame.style.setProperty('--ar', video.videoWidth / video.videoHeight);
      seek.max = dur();
      const s = scenes.length ? scenes : [{ a: 0, b: dur(), name: '' }];
      track.replaceChildren(...s.map((v) => el('i', { attr: { style: `flex:${Math.max(0.01, v.b - v.a)} 0 0` } }, el('b'))));
      track.s = s;
      if (t) video.currentTime = t;
      paint();
      place();
    };
    paint();
  };
  const paintTabs = () =>
    tabs?.replaceChildren(
      ...films.map((f, i) =>
        el('button', {
          type: 'button',
          textContent: names[i],
          onclick: () => {
            finish();
            chosen = null;
            choose(i);
          },
          attr: { 'aria-pressed': i === cur },
        }),
      ),
    );

  /** Everything that moves with time: light enough to run on every frame. */
  let shown = '';
  const draw = () => {
    const t = video.currentTime,
      d = dur() || 1;
    seek.value = t;
    seek.setAttribute('aria-valuetext', clock(t));
    head.style.left = `${(t / d) * 100}%`;
    (track.s || []).forEach((v, i) => {
      track.children[i].firstChild.style.width = `${clamp((t - v.a) / (v.b - v.a)) * 100}%`;
    });
    time.textContent = `${clock(t)} / ${clock(dur())}`;
    play.textContent = video.paused ? (video.ended ? 'Play again' : 'Play') : 'Pause';
    frame.classList.toggle('paused', video.paused);
    hint.textContent = open ? '' : video.paused ? 'Click a spot, or drag a box, to comment.' : 'Click the video to pause.';
    const near = notes.filter(
        (n) =>
          !isWhole(n) &&
          n.f === cur &&
          n.x != null &&
          n !== open?.note &&
          (n === chosen || (video.paused ? Math.abs(n.t - t) < FRAME : t >= n.t - 0.1 && t < n.t + 1.6)),
      ),
      key = JSON.stringify([near.map((n) => [n.id, no(n), n.x, n.y, n.w, n.h]), open?.now, drag?.now]);
    if (key === shown) return;
    shown = key;
    layer.replaceChildren(
      ...near.flatMap((n) => shape(n, no(n), () => pick(n))),
      ...(open?.now?.x != null ? shape(open.now, open.note ? no(open.note) : '') : []),
      ...(drag?.now?.w ? shape(drag.now, null) : []),
    );
  };
  /** A note on the film: its box, if it has one, and a pin with its number unless that is null. */
  const shape = (n, number, onclick) => {
    const parts = n.w ? [el('div', { className: 'area', attr: { style: boxStyle(n) } })] : [];
    if (number == null) return parts;
    const className = n.w ? 'pin box' : 'pin',
      textContent = String(number),
      pin = onclick
        ? el('button', {
            className,
            textContent,
            type: 'button',
            onclick,
            attr: { style: spotStyle(n), 'aria-label': `Comment ${number}` },
          })
        : el('div', { className, textContent, attr: { style: `${spotStyle(n)}pointer-events:none` } });
    return [...parts, pin];
  };
  (function tick() {
    if (!video.paused) draw();
    requestAnimationFrame(tick);
  })();

  // ---- pointing: a click is a spot, a drag is a box
  const where = (e) => {
    const r = frame.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };
  frame.addEventListener('pointerdown', (e) => {
    if (e.button || e.target.closest('.write,.pin')) return;
    e.preventDefault();
    if (!video.paused) {
      video.pause();
      return;
    }
    finish();
    if (!video.readyState) return;
    const [x, y] = where(e);
    drag = { x, y, px: e.clientX, py: e.clientY, id: e.pointerId, now: null };
    frame.setPointerCapture(e.pointerId);
  });
  frame.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const [x, y] = where(e);
    drag.now =
      Math.hypot(e.clientX - drag.px, e.clientY - drag.py) > 8
        ? { x: Math.min(x, drag.x), y: Math.min(y, drag.y), w: Math.abs(x - drag.x), h: Math.abs(y - drag.y) }
        : null;
    draw();
  });
  frame.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    write({ t: video.currentTime, ...(d.now?.w > 0.004 && d.now.h > 0.004 ? d.now : { x: d.x, y: d.y }) });
  });
  frame.addEventListener('pointercancel', () => {
    drag = null;
    draw();
  });

  // ---- writing
  const write = (now, note) => {
    if (busy) return;
    finish();
    video.pause();
    chosen = note ?? null;
    const area = el('textarea', {
      value: note?.text ?? '',
      placeholder: 'What should change?',
      maxLength: ROOM,
      attr: { 'aria-label': `Comment at ${clock(now.t)}` },
    });
    const card = el(
      'div',
      { className: 'write' },
      area,
      el(
        'div',
        { className: 'row' },
        el('span', { className: 't', textContent: clock(now.t) }),
        el('button', { className: 'alt', type: 'button', textContent: 'Cancel', onclick: () => cancel() }),
        el('button', {
          className: 'go',
          type: 'button',
          textContent: note ? 'Save' : 'Add',
          onclick: () => {
            if (area.value.trim()) finish();
            else area.focus();
          },
        }),
      ),
    );
    area.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (area.value.trim()) finish();
      }
    };
    open = {
      now: now.x == null ? { t: now.t } : { t: now.t, x: now.x, y: now.y, ...(now.w && { w: now.w, h: now.h }) },
      note,
      area,
      card,
      f: note?.f ?? cur,
    };
    main.style.position = 'relative';
    box.after(card);
    place();
    draw();
    label();
    area.focus({ preventScroll: true });
    view(card);
    area.oninput = () => {
      place();
      label();
      storeSoon();
    };
  };
  /** On a phone the page scrolls: bring back the picture, and what belongs under it. */
  const view = (more) => {
    if (innerWidth > 900) return;
    box.scrollIntoView({ block: 'nearest' });
    more?.scrollIntoView({ block: 'nearest' });
  };
  /** Next to the spot and always inside the window, never on top of the thing itself. */
  const place = () => {
    if (!open || innerWidth <= 900) return;
    const r = frame.getBoundingClientRect(),
      m = main.getBoundingClientRect(),
      c = open.card.getBoundingClientRect(),
      n = open.now,
      x = r.left + (n.x ?? 0.5) * r.width,
      y = r.top + (n.y ?? 1) * r.height,
      x2 = x + (n.w ?? 0) * r.width,
      y2 = y + (n.h ?? 0) * r.height;
    let left,
      top = clamp(y - 24, m.top + 8, m.bottom - c.height - 8);
    if (n.x == null) {
      left = x - c.width / 2;
      top = y - c.height - 14;
    } else if (x2 + 28 + c.width < m.right - 8) left = x2 + 28;
    else if (x - 28 - c.width > m.left + 8) left = x - 28 - c.width;
    else {
      left = x - c.width / 2;
      top = y2 + 26 + c.height < m.bottom - 8 ? y2 + 26 : y - c.height - 26;
    }
    open.card.style.left = `${clamp(left, m.left + 8, Math.max(m.left + 8, m.right - c.width - 8)) - m.left}px`;
    open.card.style.top = `${clamp(top, m.top + 8, Math.max(m.top + 8, m.bottom - c.height - 8)) - m.top}px`;
  };
  addEventListener('resize', () => {
    place();
    paint();
  });
  const cancel = () => {
    open?.card.remove();
    open = null;
    store();
    label();
    draw();
    play.focus({ preventScroll: true });
  };
  /** Closes the note that is being written and keeps it. An empty one just goes away. */
  const finish = () => {
    if (!open) return;
    const { now, note, area, card, f } = open,
      text = area.value.trim();
    card.remove();
    open = null;
    if (text) {
      if (note) note.text = text;
      else {
        const n = { id: crypto.randomUUID(), f, ...now, text };
        if (f === cur && !video.seeking && Math.abs(video.currentTime - n.t) < 0.001) small(n, video);
        notes.push(n);
        chosen = n;
      }
    }
    store();
    paint();
    if (document.activeElement === document.body) play.focus({ preventScroll: true });
  };
  const pick = (n) => {
    finish();
    chosen = n;
    if (n.f !== cur) choose(n.f, n.t);
    else go(n.t);
    paint();
    view();
  };

  const paint = () => {
    paintTabs();
    const all = order();
    empty.hidden = all.length > 0;
    const acts = (n, name, onEdit) =>
      el(
        'div',
        { className: 'act' },
        el('button', {
          className: 'sm',
          type: 'button',
          textContent: 'Edit',
          onclick: onEdit,
          attr: { 'aria-label': `Edit ${name}` },
        }),
        el('button', {
          className: 'sm',
          type: 'button',
          textContent: 'Delete',
          onclick: () => remove(n),
          attr: { 'aria-label': `Delete ${name}` },
        }),
      );
    list.replaceChildren(
      ...all.map((n, i) =>
        el(
          'li',
          { className: `n${n === chosen ? ' on' : ''}` },
          thumb(n, i + 1),
          el(
            'div',
            {},
            el(
              'div',
              { className: 'top' },
              el(
                'button',
                {
                  className: 'jump',
                  type: 'button',
                  onclick: () => pick(n),
                  attr: { 'aria-label': `Go to comment ${i + 1} at ${clock(n.t)}` },
                },
                el('span', { className: 'no', textContent: i + 1 }),
                clock(n.t),
                films.length > 1 ? el('span', { textContent: names[n.f], attr: { style: 'color:var(--soft)' } }) : null,
              ),
            ),
            el('div', { className: 'tx', textContent: n.text }),
            acts(n, `comment ${i + 1}`, () => {
              pick(n);
              write(n, n);
            }),
          ),
        ),
      ),
    );
    const overall = notes.filter(isWhole);
    wholeHead.hidden = !overall.length;
    wholeList.replaceChildren(
      ...overall.map((n, i) =>
        el(
          'li',
          { className: 'n whole' },
          el('div', { className: 'tx', textContent: n.text }),
          acts(n, `whole-video comment ${i + 1}`, () => {
            addWhole();
            edit(n);
            whole.focus();
            label();
          }),
        ),
      ),
    );
    const here = all.filter((n) => n.f === cur && dur()),
      W = bar.clientWidth || 1,
      xs = [];
    here.forEach((n) => xs.push(Math.max((n.t / dur()) * W, (xs.at(-1) ?? -99) + 25)));
    for (let i = xs.length - 1, m = W + 10; i >= 0; i--, m -= 25) xs[i] = Math.min(xs[i], m);
    marks.replaceChildren(
      ...here.map((n, i) =>
        el('button', {
          className: 'mark',
          type: 'button',
          textContent: no(n),
          onclick: () => pick(n),
          attr: { style: `left:${(xs[i] / W) * 100}%`, 'aria-label': `Comment ${no(n)} at ${clock(n.t)}` },
        }),
      ),
    );
    label();
    shown = '';
    draw();
    if (innerWidth > 900) list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  const label = () => {
    const n = notes.length + (open && !open.note && open.area.value.trim() ? 1 : 0) + (!editing && whole.value.trim() ? 1 : 0);
    send.textContent = n > 1 ? `Send all ${n} comments` : n ? 'Send 1 comment' : 'Looks good, no changes';
  };
  // ---- comments on the whole video: as many as you like
  let editing = null;
  const edit = (n) => {
    editing = n;
    whole.value = n?.text ?? '';
    add.textContent = n ? 'Save' : 'Add';
  };
  const addWhole = () => {
    const text = whole.value.trim(),
      n = editing;
    edit(null);
    if (text) {
      if (n) n.text = text;
      else notes.push({ id: crypto.randomUUID(), all: true, text });
      store();
      paint();
      wholeList.lastChild?.scrollIntoView({ block: 'nearest' });
    } else label();
  };
  add.onclick = () => {
    addWhole();
    whole.focus({ preventScroll: true });
  };
  whole.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      addWhole();
    } else if (e.key === 'Escape' && editing) {
      edit(null);
      store();
      label();
    }
  };
  whole.oninput = () => {
    label();
    storeSoon();
  };
  const remove = (n) => {
    if (open?.note === n) cancel();
    if (editing === n) edit(null);
    const i = notes.indexOf(n);
    notes.splice(i, 1);
    if (chosen === n) chosen = null;
    store();
    paint();
    say('');
    const undo = el('button', {
      className: 'alt',
      type: 'button',
      textContent: 'Undo',
      onclick: () => {
        notes.splice(i, 0, n);
        store();
        paint();
        say('');
      },
    });
    msg.append('Comment deleted. ', undo);
    undo.focus();
  };

  // ---- the small pictures
  const frameAt = frameReader(films);
  /** The small picture beside a comment: the frame, with the spot or box on it. */
  const smalls = new Map(),
    small = (n, from) => {
      const w = 256,
        c = el('canvas', { width: w, height: Math.round((w * from.videoHeight) / from.videoWidth) });
      c.getContext('2d').drawImage(from, 0, 0, c.width, c.height);
      smalls.set(n.id, c);
      return c;
    };
  const thumb = (n, i) => {
    const b = el('button', {
        className: 'thumb',
        type: 'button',
        onclick: () => pick(n),
        attr: { 'aria-label': `Show comment ${i} on the video` },
      }),
      fit = (c) => {
        b.style.setProperty('--ar', c.width / c.height);
        b.classList.toggle('tall', c.height > c.width);
        b.prepend(c);
      };
    b.style.setProperty('--ar', 16 / 9);
    if (n.x != null)
      b.append(
        el('i', {
          className: n.w ? 'box' : '',
          attr: { style: n.w ? boxStyle(n) : spotStyle(n) },
        }),
      );
    const have = smalls.get(n.id);
    if (have instanceof HTMLCanvasElement) fit(have);
    else {
      if (!have)
        smalls.set(
          n.id,
          frameAt(n.f, n.t, (v) => small(n, v)).catch(() => {
            smalls.delete(n.id);
            return null;
          }),
        );
      smalls.get(n.id).then((c) => c && fit(c));
    }
    return b;
  };

  // ---- sending
  send.onclick = async () => {
    if (busy) return;
    finish();
    addWhole();
    busy = true;
    send.disabled = true;
    video.pause();
    if (timer) store();
    await saving;
    say('Sending');
    try {
      const told = await link.send({ notes }, () => markedPictures(films, order(), frameAt));
      document.body.replaceChildren(
        el(
          'div',
          { className: 'done', attr: { role: 'status' } },
          el('h1', { textContent: 'Sent' }),
          el('p', { textContent: told }),
        ),
      );
      window.sent = true;
    } catch (e) {
      busy = false;
      send.disabled = false;
      copy.hidden = false;
      say(e.plain ?? (e instanceof TypeError ? GONE : `That did not work: ${e.message}`), true);
    }
  };

  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open && !e.isComposing) {
      e.preventDefault();
      cancel();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('textarea') || busy) return;
    const k = e.key,
      button = e.target.closest?.('button');
    if (k === ' ' && !(button && button !== play)) {
      e.preventDefault();
      toggle();
    } else if (k === 'c' || k === 'C') {
      e.preventDefault();
      write({ t: video.currentTime });
    } else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      chosen = null;
      go(video.currentTime + (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? FRAME : 1));
    }
  });
  choose(saved.typing?.f ?? 0, saved.typing?.t);
  label();
  if (saved.typing) {
    // picks up mid-sentence
    const { id, f, text, ...now } = saved.typing;
    write(
      now,
      notes.find((n) => n.id === id),
    );
    open.area.value = text;
    place();
    label();
  }
  window.ready = true;
}

const DONE = 'Your agent has your comments and can start on them.',
  GOOD = 'Your agent knows the video is good.',
  GONE = 'This page is no longer connected to your agent. Copy your comments and paste them in the chat.';
/** On this computer: `short review` serves the page and is waiting for the notes. */
function local() {
  let seat;
  const post = async (p, x) => {
    const text = JSON.stringify({ ...x, seat }),
      r = await fetch(`../review/${p}`, { method: 'POST', body: text, keepalive: text.length < 15000 }),
      a = await r.json();
    if (a.error) throw plain(a.error);
    return a;
  };
  return {
    now: async () => {
      const x = await (await fetch('../review/now')).json();
      seat = x.seat;
      return x;
    },
    draft: (x) => post('draft', x),
    async send(x, pictures) {
      const some = x.notes.length;
      // the words matter more than the pictures
      await post('send', { ...x, approved: !some, pictures: await pictures().catch(() => []) });
      return `${some ? DONE : GOOD} You can close this page.`;
    },
  };
}
/** As a claude.ai page: notes wait in this browser, and go to the agent as a comment that wakes its chat. */
function online(data) {
  const seat = crypto.randomUUID(),
    box = {
      get: () => {
        try {
          return JSON.parse(localStorage.getItem('review')) ?? {};
        } catch {
          return {};
        }
      },
      set: (v) => {
        try {
          localStorage.setItem('review', JSON.stringify(v));
          return true;
        } catch {
          return false;
        }
      },
    };
  wake();
  const mine = () => {
    const kept = box.get();
    if (kept.seat && kept.seat !== seat) throw plain('This review is open in another tab or window. Go on there.');
    return kept;
  };
  return {
    async now() {
      const kept = box.get(),
        same = kept.id === data.id,
        draft = same ? (kept.draft ?? { notes: [] }) : { notes: [], left: unsent(kept.draft) },
        last = same ? kept.last : (kept.sent ?? kept.last);
      box.set({ id: data.id, seat, draft, last, sent: same ? kept.sent : undefined, going: same ? kept.going : undefined });
      // whole files, so that jumping to a moment works whatever the host allows
      const films = await Promise.all(
        data.films.map(async (f) => {
          const r = await fetch(f.url);
          if (!r.ok) throw new Error(`the video did not load (${r.status})`);
          return {
            ...f,
            url: `${URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: f.url.endsWith('.webm') ? 'video/webm' : 'video/mp4' }))}#t=0.001`,
          };
        }),
      );
      return { films, draft, last };
    },
    async draft(x) {
      box.set({ ...mine(), draft: x });
    },
    async send(x) {
      mine();
      const rows = report(x.notes, data.films),
        parts = letter(rows, wholes(x.notes)),
        key = parts.join('\n'),
        before = box.get().going,
        going = before?.key === key ? before : { key, thread: null, next: 0 };
      const woke = await tell(parts, document.querySelector('.frame'), COMMENTS, going, () => box.set({ ...box.get(), going }));
      box.set({
        id: data.id,
        seat,
        last: box.get().last,
        sent: { notes: rows.map(({ at, note }) => ({ at, note })), overall: wholes(x.notes) },
      });
      return woke
        ? `${x.notes.length ? DONE : GOOD} When there is a new version, this page shows it.`
        : 'Your comments are saved on this page, but your agent is not connected right now. Ask it in the chat to read them.';
    },
  };
}
