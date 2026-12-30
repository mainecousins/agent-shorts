// Live editor for your presenter: pick traits, hear the voice, save.
// It runs from `short look --edit` on this computer, or as a private claude.ai page (window.LOOK holds its data).
import { createStudio } from './studio.js';
import { createAvatar } from './avatar.js';
import { DEFAULT_LOOK, PICK, VOICES, lookFromSeed } from './traits.js';
import { LOOK, ready as wake, tell } from './tell.js';
import { direct } from './director.js';
import { el } from './dom.js';

const BACKGROUNDS = [
  ['#c6cff8', '#a7b4ee'],
  ['#ffd9c7', '#f6b79c'],
  ['#c9ecd9', '#9fd6bb'],
  ['#f6dcee', '#e3b3d4'],
  ['#ffe7a8', '#f5cd6b'],
  ['#d9dde6', '#b6bccb'],
  ['#3a3f66', '#22264a'],
];
const TEMPOS = {
  slow: 'Detailed, with time to read.',
  balanced: 'Clear and to the point.',
  fast: 'TikTok and Shorts style, vertical.',
};
const CSS = `
    :root{--ink:#171a2b;--hot:#d5461a;--soft:#5a607f}
    *{box-sizing:border-box} html,body{height:100%} body{font:500 16px/1.4 Bric,system-ui,sans-serif;color:var(--ink);background:linear-gradient(var(--s0),var(--s1)) fixed;display:grid;grid-template-columns:minmax(0,1fr) 400px;overflow:hidden}
    main{position:relative;min-height:0} canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
    aside{background:#fff;padding:28px 28px 24px;overflow:auto;display:flex;flex-direction:column;gap:20px}
    h1{font-size:28px;line-height:1.1;margin:0} fieldset{border:0;margin:0;padding:0} legend,label.t{display:block;font-weight:700;margin-bottom:8px;padding:0}
    .row{display:flex;flex-wrap:wrap;gap:8px} .sw{width:36px;height:36px;border-radius:50%;border:2px solid rgba(23,26,43,.14);cursor:pointer;padding:0} .any{position:relative;overflow:hidden;background:conic-gradient(#e5484d,#f5a524,#46a758,#3e9bff,#8e4ec6,#e5484d)} .any input{position:absolute;inset:-8px;width:200%;height:200%;opacity:0;cursor:pointer} .any:focus-within{outline:3px solid #3f63ff;outline-offset:2px} .sw[aria-pressed=true],.any.on{outline:3px solid var(--ink);outline-offset:2px}
    button,select,input[type=text]{font:inherit;color:inherit} .chip{border:2px solid #d9dcea;background:#fff;border-radius:10px;padding:6px 12px;cursor:pointer} .chip:hover{border-color:#aab0cc} .chip[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:#fff}
    select,input[type=text]{width:100%;min-width:0;height:44px;border:2px solid #d9dcea;border-radius:10px;background:#fff;padding:0 12px} :focus-visible{outline:3px solid #3f63ff;outline-offset:2px}
    .go{height:48px;border:0;border-radius:12px;background:var(--hot);color:#fff;font-weight:700;cursor:pointer;flex:1} .alt{height:48px;border:2px solid var(--ink);border-radius:12px;background:#fff;font-weight:700;cursor:pointer;padding:0 18px}
    .foot{position:sticky;bottom:-24px;background:#fff;padding:12px 28px 24px;margin:0 -28px -24px;display:flex;flex-wrap:wrap;gap:10px} .online .foot{padding-bottom:64px} p{margin:0;color:var(--soft)} #msg{flex-basis:100%} #msg:empty{display:none} #msg.bad{color:#b3261e} button:disabled{opacity:.55;cursor:default}
    @media(max-width:820px){body{grid-template-columns:1fr;grid-template-rows:42dvh minmax(0,1fr)} aside{padding:20px 18px 24px} .foot{margin:0 -18px -24px;padding-left:18px;padding-right:18px} .sw{width:40px;height:40px} .chip{min-height:44px}}`;

const capital = (word) => word[0].toUpperCase() + word.slice(1);
const sameColor = (a, b) => a?.toLowerCase() === b.toLowerCase();
const group = (title, choices, ...more) =>
  el(
    'fieldset',
    {},
    el('legend', { textContent: title }),
    Array.isArray(choices) ? el('div', { className: 'row' }, ...choices) : choices,
    ...more,
  );
const chip = (text, onclick, attr) => el('button', { className: 'chip', type: 'button', textContent: text, onclick, attr });
const swatch = (label, background, pressed, onclick) =>
  el('button', {
    className: 'sw',
    type: 'button',
    onclick,
    attr: { 'aria-label': label, 'aria-pressed': pressed, style: `background:${background}` },
  });
/** A film of nothing but the presenter, for the director. */
const soloFilm = (dur, beat) => ({
  w: 1920,
  h: 1080,
  dur,
  visuals: [],
  stamps: [],
  beats: [{ a: 0, mode: 'solo', text: '', ...beat }],
});

export default async function () {
  document.title = 'Your presenter';
  document.head.append(el('style', { textContent: CSS }));
  const link = window.LOOK ? online(window.LOOK) : local();
  let look = { voice: 'af_heart', ...(await link.now()) };
  const main = el('main'),
    side = el('aside'),
    msg = el('p', { id: 'msg', attr: { role: 'status' } });
  document.body.append(main, side);
  const studio = createStudio(800, 800, Math.min(2, devicePixelRatio));
  main.append(studio.canvas);
  const resize = () => {
    const { width, height } = main.getBoundingClientRect();
    studio.renderer.setSize(width, height, false);
    studio.camera.aspect = width / height;
    studio.camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();
  const say = (text, bad = false) => {
    msg.textContent = text;
    msg.classList.toggle('bad', bad);
  };

  /** Every trait of the built-in presenter, also those the look leaves out. */
  const traits = () => ({ ...DEFAULT_LOOK, ...(look.seed != null && lookFromSeed(look.seed)), ...look });
  let avatar,
    builds = 0;
  const build = async () => {
    const id = ++builds,
      [top, bottom] = look.set || BACKGROUNDS[0];
    document.body.style.setProperty('--s0', top);
    document.body.style.setProperty('--s1', bottom);
    let next;
    if (look.vrm) {
      say('Getting the avatar');
      try {
        next = await link.avatar(look.vrm);
      } catch (e) {
        delete look.vrm;
        paint();
        return say(e.message, true);
      }
      if (id !== builds) return; // the newest request wins
      say('');
    } else next = createAvatar(traits());
    if (avatar) {
      studio.scene.remove(avatar.root);
      avatar.root.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [o.material].flat()) m?.dispose();
      });
    }
    avatar = next;
    studio.scene.add(avatar.root);
  };

  const update = (changes) => {
    Object.assign(look, changes);
    link.keep?.(look);
  };
  /** Changing one trait turns a seed into the traits it stands for, and leaves a downloaded avatar. */
  const setTraits = (changes) => {
    if (look.seed != null) {
      look = traits();
      delete look.seed;
    }
    delete look.vrm;
    update(changes);
  };
  const change = (changes) => {
    setTraits(changes);
    paint();
    build();
  };
  const choose = (changes) => {
    update(changes);
    paint();
  };

  const colors = (title, trait) => {
    const now = traits()[trait];
    return group(title, [
      ...PICK[trait].map((color, i) =>
        swatch(`${title} ${i + 1}`, color, sameColor(now, color) && !look.vrm, () => change({ [trait]: color })),
      ),
      anyColor(title, trait, now),
    ]);
  };
  /** Any color at all. The row is not drawn again while the color picker is open, or it would close. */
  const anyColor = (title, trait, now) => {
    let wait;
    const own = !look.vrm && !PICK[trait].some((color) => sameColor(now, color));
    return el(
      'label',
      { className: `sw any${own ? ' on' : ''}`, title: 'Any color', attr: { style: own ? `background:${now}` : '' } },
      el('input', {
        type: 'color',
        value: now,
        oninput: ({ target }) => {
          cancelAnimationFrame(wait);
          wait = requestAnimationFrame(() => {
            setTraits({ [trait]: target.value });
            build();
          });
        },
        onchange: () => setTimeout(paint, 60),
        attr: { 'aria-label': `${title}, any color` },
      }),
    );
  };
  const voices = () =>
    el(
      'label',
      { className: 't' },
      'Voice',
      el(
        'select',
        {
          onchange: (e) => {
            update({ voice: e.target.value });
            speak();
          },
          attr: { style: 'margin-top:8px;font-weight:500' },
        },
        ...Object.entries(VOICES).map(([value, name]) =>
          el('option', { value, textContent: name, selected: look.voice === value }),
        ),
      ),
    );
  const freeAvatars = () => {
    const name = el('input', {
        type: 'text',
        value: look.vrm || '',
        placeholder: 'Avatar name',
        attr: { 'aria-label': 'Avatar name from opensourceavatars.com' },
      }),
      use = chip('Use', () => {
        if (!name.value.trim()) return;
        look.vrm = name.value.trim();
        build().then(paint);
      }),
      site = el('a', {
        href: 'https://opensourceavatars.com',
        target: '_blank',
        rel: 'noreferrer',
        textContent: 'opensourceavatars.com',
      });
    return group(
      'Or use a free 3D avatar',
      el('div', { className: 'row', attr: { style: 'flex-wrap:nowrap' } }, name, use),
      el('p', { attr: { style: 'margin-top:8px' } }, 'Type a name from ', site, '.'),
    );
  };
  const shuffle = () => {
    const { voice, set, music, tempo } = look;
    look = {
      seed: 1 + Math.floor(Math.random() * 99999),
      voice,
      set,
      ...(music != null && { music }),
      ...(tempo && { tempo }),
    };
    choose();
    build();
  };
  const paint = () => {
    const now = traits(),
      { tempo = 'balanced', music = true } = look,
      background = (look.set || BACKGROUNDS[0])[0],
      scrolled = side.scrollTop;
    side.replaceChildren(
      el('h1', { textContent: 'Your presenter' }),
      colors('Skin', 'skin'),
      group(
        'Hair',
        PICK.hair.map((hair) => chip(capital(hair), () => change({ hair }), { 'aria-pressed': now.hair === hair && !look.vrm })),
      ),
      colors('Hair color', 'hairColor'),
      colors('Hoodie', 'outfit'),
      colors('Eyes', 'eyes'),
      group(
        'Extras',
        ['headphones', 'glasses'].map((extra) =>
          chip(capital(extra), () => change({ [extra]: !now[extra] }), { 'aria-pressed': now[extra] && !look.vrm }),
        ),
      ),
      group(
        'Background',
        BACKGROUNDS.map((set, i) =>
          swatch(`Background ${i + 1}`, `linear-gradient(${set})`, background === set[0], () => {
            choose({ set });
            build();
          }),
        ),
      ),
      voices(),
      group(
        'Video tempo',
        Object.keys(TEMPOS).map((name) => chip(capital(name), () => choose({ tempo: name }), { 'aria-pressed': tempo === name })),
        el('p', { textContent: TEMPOS[tempo], attr: { style: 'margin-top:8px' } }),
      ),
      group(
        'Background music',
        [true, false].map((on) =>
          chip(on ? 'On' : 'Off', () => choose({ music: on }), {
            'aria-label': `Music ${on ? 'on' : 'off'}`,
            'aria-pressed': music === on,
          }),
        ),
      ),
      ...(link.avatar ? [freeAvatars()] : []),
      el(
        'div',
        { className: 'foot' },
        msg,
        el('button', { className: 'alt', type: 'button', textContent: 'Shuffle', onclick: shuffle }),
        el('button', { className: 'alt', type: 'button', textContent: 'Hear it', onclick: () => speak() }),
        el('button', { className: 'go', type: 'button', textContent: link.button, onclick: save }),
      ),
    );
    side.scrollTop = scrolled;
  };

  const audio = new Audio();
  let talk = null;
  const speak = async () => {
    say('Getting the voice');
    const wanted = look.voice;
    try {
      const { dur, phones, level, audio: src } = await link.say(wanted);
      if (wanted !== look.voice) return;
      audio.pause();
      audio.src = src;
      await audio.play();
      talk = { dur: dur + 1.2, ...direct(soloFilm(dur + 1.2, { b: dur + 0.4, sa: 0.1, hello: true, phones, level })) };
      say('');
    } catch (e) {
      if (e.name !== 'AbortError') say(e.name === 'NotAllowedError' ? 'Press Hear it again to play the sound.' : e.message, true);
    }
  };
  let sending = false;
  const save = async () => {
    if (sending) return;
    sending = true;
    say(link.busy);
    try {
      // what the page shows is what is sent
      say(await link.save({ ...look, music: look.music ?? true, tempo: look.tempo ?? 'balanced' }, main));
    } catch (e) {
      say(e.message, true);
    }
    sending = false;
  };

  if (window.LOOK) document.body.classList.add('online'); // claude.ai keeps its own button in the bottom corner
  paint();
  await build();
  const idle = direct(soloFilm(3600, { b: 3600, sa: 0 }));
  (function tick() {
    const spoken = audio.currentTime + 0.1;
    if (audio.ended || spoken >= talk?.dur) talk = null;
    // there is none yet when the saved avatar could not be loaded
    if (avatar) {
      avatar.pose(talk ? talk.at(spoken) : idle.at((performance.now() / 1000) % 3500));
      studio.frame(0, -0.62, innerWidth < 820 ? 9.5 : 10);
      studio.render();
    }
    requestAnimationFrame(tick);
  })();
  window.ready = true;
}

const answer = async (request) => {
  const x = await (await request).json();
  if (x.error) throw new Error(x.error);
  return x;
};
/** On this computer: `short look --edit` serves the page, makes the voice and saves. */
function local() {
  return {
    button: 'Save',
    busy: 'Saving',
    now: () => answer(fetch('../look/now')),
    say: (v) => answer(fetch(`../look/say?voice=${v}`)),
    async avatar(name) {
      const { url } = await answer(fetch(`../look/avatar?name=${encodeURIComponent(name)}`));
      return (await import('./vrm.js')).loadVRM(url);
    },
    async save(look) {
      await answer(fetch('../look/save', { method: 'POST', body: JSON.stringify(look) }));
      return 'Saved. Your next video uses this presenter. You can close this page.';
    },
  };
}
/** As a claude.ai page: the voices were made before, and the look goes to the agent, which saves it. */
function online(data) {
  const KEY = 'presenter',
    voices = {};
  wake();
  const get = async (file) => {
    const r = await fetch(file);
    if (!r.ok) throw new Error('That did not load. Check your connection.');
    return r;
  };
  const load = async (voice) => {
    const spoken = await (await get(`voice-${voice}.json`)).json(),
      sound = await (await get(`voice-${voice}.wav`)).arrayBuffer();
    return { ...spoken, audio: URL.createObjectURL(new Blob([sound], { type: 'audio/wav' })) };
  };
  return {
    button: 'Use this look',
    busy: 'Sending',
    now: async () => {
      const { music, tempo } = data.look;
      try {
        const kept = JSON.parse(localStorage.getItem(KEY)) ?? data.look;
        return { ...(music != null && { music }), ...(tempo && { tempo }), ...kept };
      } catch {
        return data.look;
      }
    },
    keep(look) {
      try {
        localStorage.setItem(KEY, JSON.stringify(look));
      } catch {
        /* private window: nothing is kept */
      }
    },
    say: (voice) =>
      (voices[voice] ??= load(voice).catch((e) => {
        delete voices[voice];
        throw e;
      })),
    async save(look, main) {
      const woke = await tell([`Use this look for my presenter:\n${JSON.stringify(look)}`], main, LOOK);
      return woke
        ? 'Sent. Your agent is setting it up, and your next video uses it.'
        : 'Your look is saved as a comment here, but your agent is not connected right now. Ask it in the chat to use it.';
    },
  };
}
