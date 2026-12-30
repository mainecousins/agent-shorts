// Draws the film frame by frame (never in real time) and hands back H.264 straight from the GPU.
import { createStudio } from './studio.js';
import { createAvatar } from './avatar.js';
import { DEFAULT_LOOK } from './traits.js';
import { loadVRM } from './vrm.js';
import { direct } from './director.js';
import { drawPanel } from './panel.js';
import { clamp, lerp, smooth } from './util.js';
import { openDeck } from './slide.js';
import { drawGraphics } from './graphics.js';
import { openEncoder } from './encode.js';
import { camera, drawCaption, drawReactions, groups, progress, punches, rays, reactions } from './pop.js';

async function loadImage(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`could not load ${url}`);
  return createImageBitmap(await r.blob());
}

/** Adds playback helpers to a recording: which source moment, frame, cursor place and zoom belong to film time t. */
function prepareRecording(v) {
  const sourceTime = (t) => {
    const next = v.map.findIndex(([film]) => t <= film);
    if (next < 0) return v.map.at(-1)[1];
    if (next === 0) return v.map[0][1];
    const [t0, s0] = v.map[next - 1],
      [t1, s1] = v.map[next];
    return lerp(s0, s1, (t - t0) / Math.max(1e-6, t1 - t0));
  };
  v.at = sourceTime;
  const frameAt = (t) =>
    Math.max(
      0,
      v.frames.findLastIndex(([time]) => time <= sourceTime(t) + 1e-4),
    );
  const loading = new Map();
  const load = (k) => {
    if (!loading.has(k)) {
      const picture = loadImage(v.frames[k][1]);
      picture.catch(() => {}); // whoever waits for it sees the error
      loading.set(k, picture);
    }
    return loading.get(k);
  };
  /** Start loading what is needed soon. Only wait() frees pictures, so nothing is freed before it was drawn. */
  v.ahead = (t) => {
    load(frameAt(t));
  };
  v.wait = async (t) => {
    const now = frameAt(t);
    v.now = await load(now);
    for (const [k, picture] of loading)
      if (k < now) {
        loading.delete(k);
        picture.then(
          (x) => x.close(),
          () => {},
        );
      }
  };
  v.cursorAt = (source) => {
    let place = v.moves[0]?.from ?? [v.vw * 0.62, v.vh * 0.72];
    for (const m of v.moves) {
      if (source < m.t) break;
      const e = smooth((source - m.t) / m.secs);
      place = [lerp(m.from[0], m.to[0], e), lerp(m.from[1], m.to[1], e)];
    }
    return place;
  };
  v.zoomAt = (t) => {
    let zoom = [1, v.vw / 2, 0];
    for (const k of v.zoom) {
      if (t < k.t) break;
      const e = smooth((t - k.t) / 0.65);
      zoom = [lerp(zoom[0], k.z, e), lerp(zoom[1], k.x, e), lerp(zoom[2], k.y, e)];
    }
    return zoom;
  };
}

/** The set: a seamless sweep of colour. */
function paintSet(w, h, [top, bottom]) {
  const canvas = new OffscreenCanvas(w, h),
    g = canvas.getContext('2d'),
    sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, top);
  sky.addColorStop(1, bottom);
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  // a whisper of grain: without it, soft gradients turn into visible steps once compressed
  const image = g.getImageData(0, 0, w, h),
    { data } = image;
  let seed = 1;
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const grain = (((seed >>> 24) + ((seed >>> 16) & 255)) / 255) * 3 - 3;
    data[i] += grain;
    data[i + 1] += grain;
    data[i + 2] += grain;
  }
  g.putImageData(image, 0, 0);
  return createImageBitmap(canvas);
}

/** The soft pool of light behind the presenter. */
function paintGlow(g, { x, top, s }, strength) {
  const r = s * 2.4,
    y = top + s * 1.4,
    glow = g.createRadialGradient(x, y, r * 0.2, x, y, r);
  for (let i = 0; i <= 8; i++) glow.addColorStop(i / 8, `rgba(255,255,255,${strength * (1 - smooth(i / 8))})`);
  g.fillStyle = glow;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Compiling the presenter's shaders takes most of a second, once per browser: do it while the page still waits for its film. */
setTimeout(() => {
  const studio = createStudio(8, 8);
  studio.scene.add(createAvatar(DEFAULT_LOOK).root);
  studio.render();
  studio.renderer.dispose();
});

window.prepare = async (tl) => {
  const { w, h } = tl,
    canvas = new OffscreenCanvas(w, h),
    g = canvas.getContext('2d'), // see-through on purpose: on an opaque canvas text gets coloured edges, made for monitors
    bitrate = (tl.rate ?? 4e6) * ((w * h) / 2073600) * Math.sqrt(tl.fps / 30),
    opening = openEncoder(canvas, { fps: tl.fps, bitrate, hardware: true });
  opening.catch(() => {}); // film() sees the error
  await Promise.all(['700 40px Bric', '500 40px Bric', '20px JB'].map((f) => document.fonts.load(f)));
  const tall = h > w,
    fast = tl.tempo === 'fast',
    // the presenter's own picture: as wide as she reaches, down to the bottom edge
    stageW = tall ? w : 1240,
    stageH = tall ? 1500 : h,
    studio = createStudio(stageW, stageH, 1.5),
    avatar = tl.look?.vrm ? await loadVRM(tl.look.vrm) : createAvatar(tl.look);
  studio.scene.add(avatar.root);
  for (const v of tl.visuals) {
    if (v.frames) prepareRecording(v);
    if (v.images && v.kind !== 'slide') v.img = await Promise.all(v.images.map(loadImage));
  }
  const director = direct(tl),
    set = await paintSet(w, h, tl.set),
    dark = [1, 3].reduce((sum, k) => sum + parseInt(tl.set[0].slice(k, k + 2), 16), 0) < 230,
    screen = tall ? { x: 40, y: 150, w: 1000, h: 830 } : { x: 712, y: 74, w: 1160, h: 806 },
    deck = await openDeck(tl, loadImage),
    cuts = fast ? punches(tl) : [],
    faces = fast ? reactions(tl) : [],
    says = fast ? tl.beats.flatMap((b) => groups(b).map((c) => ({ ...c, x: b.cx, y: b.cy, mode: b.mode }))) : [];

  /** The fast tempo's zoom and shake, as [scale, x, y]. */
  const viewAt = (t, place, mode) => {
    const c = camera(tl, cuts, t),
      x = mode === 'panel' ? w * (tall ? 0.5 : 0.6) : place.x,
      y = mode === 'panel' ? h * 0.42 : place.top + place.s * 1.15;
    return [c.z, clamp(x + c.x - x * c.z, w - w * c.z, 0), clamp(y + c.y - y * c.z, h - h * c.z, 0)];
  };
  const drawPresenter = (t, place) => {
    avatar.pose(director.at(t));
    const top = h - stageH,
      distance = stageH / (2 * place.s * Math.tan((12 * Math.PI) / 180)),
      look = 1.2 + (place.top - top - stageH / 2) / place.s;
    studio.camera.position.set(0, look + 0.1, distance);
    studio.camera.lookAt(0, look, 0);
    studio.render();
    g.drawImage(studio.canvas, Math.round((place.x - stageW / 2) * 4) / 4, top, stageW, stageH);
  };
  const draw = async (t) => {
    const place = director.place(t),
      { mode } = tl.beats.find((b) => t < b.b) ?? tl.beats.at(-1),
      view = fast ? viewAt(t, place, mode) : [1, 0, 0];
    g.save();
    g.translate(view[1], view[2]);
    g.scale(view[0], view[0]);
    g.drawImage(set, 0, 0);
    if (fast) {
      const beat = tl.pulse?.findLast((x) => x <= t);
      rays(g, place.x, place.top + place.s * 1.2, t, w + h, dark, beat == null ? 0 : Math.max(0, 1 - (t - beat) / 0.3));
    }
    deck?.(g, t);
    paintGlow(g, place, dark ? 0.2 : 0.55);
    for (const v of tl.visuals)
      if (v.panel && v.kind !== 'slide' && v.kind !== 'focus' && t >= v.a && t < v.b) {
        if (v.frames) await v.wait(t - v.a);
        drawPanel(g, v, t, screen, tall, tl.tempo);
        if (v.frames) for (let k = 1; k < 5; k++) v.ahead(t - v.a + k / tl.fps);
      }
    drawPresenter(t, place);
    g.restore();
    if (fast) {
      drawReactions(g, tl, faces, t, place, mode, view);
      drawCaption(g, tl, says, t);
      progress(g, tl, t);
    }
    drawGraphics(g, tl.graphics, t);
  };

  window.film = async (hardware) => {
    let encoder = await opening;
    if (!hardware) {
      await encoder?.finish();
      encoder = await openEncoder(canvas, { fps: tl.fps, bitrate, hardware });
    }
    if (!encoder) return { unsupported: true };
    for (let i = 0; i < Math.round(tl.dur * tl.fps) && !encoder.failure(); i++) {
      await draw(i / tl.fps);
      await encoder.add(i);
    }
    const body = await encoder.finish();
    if (encoder.failure()) return { unsupported: true, why: String(encoder.failure().message) };
    const r = await fetch(tl.film, { method: 'POST', body });
    if (!r.ok) throw new Error('writing the film failed');
    return { constantQuality: encoder.constantQuality };
  };
};
