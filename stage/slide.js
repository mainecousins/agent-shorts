// A deck: each slide fills most of the picture, the presenter stands small beside it, and a soft light shows the part being talked about.
import { clamp, lerp, smooth, snap } from './util.js';

const slideRect = (tall) => (tall ? { x: 40, y: 170, w: 1000, h: 563 } : { x: 324, y: 28, w: 1560, h: 878 });
const FULL = [0, 0, 1, 1],
  EDGE = '#12102a',
  /** Pictures are kept a little larger than shown, for the closer look at a lit part. */
  OVERSIZE = 1.2;

/** An arch with four lobes and a point at the top and bottom: the next slide opens through it. */
function arch(g, x, y, size) {
  const curve = (...points) => g.bezierCurveTo(...points.flatMap(([px, py]) => [x + px * size, y + py * size]));
  g.beginPath();
  g.moveTo(x, y - 1.36 * size);
  curve([0.06, -1.08], [0.52, -1], [0.56, -0.64]);
  curve([0.92, -0.58], [1, -0.26], [1, 0]);
  curve([1, 0.26], [0.92, 0.58], [0.56, 0.64]);
  curve([0.52, 1], [0.06, 1.08], [0, 1.36]);
  curve([-0.06, 1.08], [-0.52, 1], [-0.56, 0.64]);
  curve([-0.92, 0.58], [-1, 0.26], [-1, 0]);
  curve([-1, -0.26], [-0.92, -0.58], [-0.56, -0.64]);
  curve([-0.52, -1], [-0.06, -1.08], [0, -1.36]);
  g.closePath();
}

/** The slides of a film in order. A focus belongs to the slide before it. */
function listSlides(tl) {
  const slides = [];
  for (const [i, v] of tl.visuals.entries()) {
    if (v.kind === 'slide') {
      const follows = ['slide', 'focus'].includes(tl.visuals[i - 1]?.kind);
      slides.push({ a: v.a, b: v.b, url: v.images[0], looks: [], follows });
    } else if (v.kind === 'focus') {
      slides.at(-1).b = v.b;
      slides.at(-1).looks.push({ t: v.a, box: v.box });
    }
  }
  return slides;
}

/** A picture of another shape than the slide's place is shown whole, with bars. Its lit boxes move along. */
function addBars(slide, picture, R) {
  const shape = picture.width / picture.height / (R.w / R.h);
  if (Math.abs(shape - 1) <= 0.04) return picture;
  const canvas = new OffscreenCanvas(Math.round(R.w * OVERSIZE), Math.round(R.h * OVERSIZE)),
    { width, height } = canvas,
    g = canvas.getContext('2d'),
    w = Math.min(1, shape),
    h = Math.min(1, 1 / shape),
    x = (1 - w) / 2,
    y = (1 - h) / 2;
  g.fillStyle = EDGE;
  g.fillRect(0, 0, width, height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(picture, x * width, y * height, w * width, h * height);
  picture.close();
  for (const look of slide.looks)
    if (look.box) look.box = [x + look.box[0] * w, y + look.box[1] * h, look.box[2] * w, look.box[3] * h];
  return createImageBitmap(canvas);
}

async function loadSlide(slide, load, R) {
  const picture = await addBars(slide, await load(slide.url), R),
    k = Math.max(R.w / picture.width, R.h / picture.height) * OVERSIZE;
  if (k >= 1) return picture;
  const smaller = await createImageBitmap(picture, {
    resizeWidth: Math.round(picture.width * k),
    resizeHeight: Math.round(picture.height * k),
    resizeQuality: 'high',
  });
  picture.close();
  return smaller;
}

/** Specks that hide the steps a dark gradient would show once compressed. */
function paintGrain(w, h) {
  const canvas = new OffscreenCanvas(w, h),
    g = canvas.getContext('2d'),
    image = g.createImageData(w, h),
    { data } = image;
  let seed = 7;
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const speck = seed >>> 24;
    data[i] = data[i + 1] = data[i + 2] = speck & 1 ? 255 : 0;
    data[i + 3] = (speck >> 1) % 5;
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

/** The room around a slide: the slide itself, far out of focus. */
function paintRoom(picture, grain) {
  const { width: w, height: h } = grain,
    small = new OffscreenCanvas(w / 8, h / 8),
    s = small.getContext('2d'),
    room = new OffscreenCanvas(w, h),
    g = room.getContext('2d');
  s.filter = 'blur(14px)';
  s.drawImage(picture, -30, -30, w / 8 + 60, h / 8 + 60);
  g.imageSmoothingQuality = 'high';
  g.drawImage(small, 0, 0, w, h);
  g.fillStyle = 'rgba(12,10,28,.38)';
  g.fillRect(0, 0, w, h);
  g.drawImage(grain, 0, 0);
  return room;
}

/** Which part of a slide is lit at t, and how dark the rest is (0 to 1). */
function lightAt(slide, t) {
  let box = FULL,
    dim = 0;
  for (const look of slide.looks) {
    const e = smooth((t - look.t) / 0.6);
    if (e <= 0) break;
    const to = look.box ?? FULL;
    box = box.map((x, i) => lerp(x, to[i], e));
    dim = lerp(dim, look.box ? 1 : 0, e);
  }
  return { box, dim };
}

/** Loads the pictures and hands back a painter for the film. */
export async function openDeck(tl, load) {
  const { w, h } = tl,
    tall = h > w,
    R = slideRect(tall),
    centre = [R.x + R.w / 2, R.y + R.h / 2],
    slides = listSlides(tl);
  if (!slides.length) return null;
  await Promise.all(
    slides.map(async (slide) => {
      slide.picture = await loadSlide(slide, load, R);
    }),
  );
  const grain = paintGrain(w, h),
    veil = new OffscreenCanvas(Math.ceil(R.w / 4), Math.ceil(R.h / 4)),
    veilG = veil.getContext('2d'),
    roomOf = (slide) => (slide.room ??= paintRoom(slide.picture, grain));

  const slidePath = (g) => {
    g.beginPath();
    g.roundRect(R.x, R.y, R.w, R.h, 20);
  };
  /** Darkens everything but one box, given in parts of the slide's place. */
  const drawVeil = (g, x, y, bw, bh, dim) => {
    const { width, height } = veil;
    veilG.globalCompositeOperation = 'copy';
    veilG.filter = 'none';
    veilG.fillStyle = `rgba(9,8,24,${0.6 * dim})`;
    veilG.fillRect(0, 0, width, height);
    veilG.globalCompositeOperation = 'destination-out';
    veilG.filter = 'blur(5px)';
    veilG.fillStyle = '#000';
    veilG.beginPath();
    veilG.roundRect(x * width - 4, y * height - 4, bw * width + 8, bh * height + 8, 12);
    veilG.fill();
    g.drawImage(veil, R.x, R.y, R.w, R.h);
  };
  const drawSlide = (g, { picture }, { box, dim }) => {
    const [x, y, bw, bh] = box,
      // a touch closer to the lit part, but still inside the margins of a slide, so no title is cut
      zoom = 1 + dim * clamp(Math.min(0.95 / bw, 0.95 / bh) - 1, 0, 0.05),
      part = 1 / zoom,
      left = clamp(x + bw / 2 - part / 2, 0, 1 - part),
      top = clamp(y + bh / 2 - part / 2, 0, 1 - part),
      k = Math.max(R.w / picture.width, R.h / picture.height),
      cw = R.w / k,
      ch = R.h / k;
    g.imageSmoothingQuality = 'high';
    g.drawImage(
      picture,
      (picture.width - cw) / 2 + left * cw,
      (picture.height - ch) / 2 + top * ch,
      cw * part,
      ch * part,
      ...[R.x, R.y, R.w, R.h],
    );
    if (dim > 0.01) drawVeil(g, (x - left) * zoom, (y - top) * zoom, bw * zoom, bh * zoom, dim);
  };
  /** The next slide opens through a growing arch. */
  const drawChange = (g, before, slide, light, e) => {
    drawSlide(g, before, lightAt(before, slide.a - 0.001));
    const size = R.w * (0.04 + 1.25 * e * e);
    g.save();
    g.globalAlpha = clamp(e * 8);
    arch(g, ...centre, size);
    g.clip();
    drawSlide(g, slide, light);
    g.restore();
    g.globalAlpha = clamp(e * 8) * (1 - e);
    arch(g, ...centre, size);
    g.lineWidth = 7;
    g.strokeStyle = '#efe6ff';
    g.stroke();
  };

  /** Everything that decides how the deck looks at t. */
  const stateAt = (t) => {
    const i = slides.findIndex((d) => t >= d.a && t < d.b);
    if (i < 0) return null;
    const slide = slides[i],
      last = !slides[i + 1]?.follows && slide.b < tl.dur - 0.01;
    return {
      i,
      change: smooth((t - slide.a) / 0.75),
      gone: last ? smooth((t - slide.b + 0.35) / 0.35) : 0,
      come: slide.follows ? 1 : snap((t - slide.a) / 0.7),
      light: lightAt(slide, t),
    };
  };
  const paint = (g, { i, change, gone, come, light }) => {
    const slide = slides[i],
      before = slide.follows ? slides[i - 1] : null,
      show = (before ? 1 : clamp(come * 1.4)) * (1 - gone),
      scale = lerp(0.92, 1, come) - gone * 0.04;
    for (const other of slides) if (other !== slide && other !== before) other.room = null;
    if (before && change < 1) g.drawImage(roomOf(before), 0, 0);
    g.globalAlpha = before ? change : change * (1 - gone);
    g.drawImage(roomOf(slide), 0, 0);
    g.save();
    g.globalAlpha = show;
    g.translate(centre[0] + (1 - come) * 120, centre[1]);
    g.scale(scale, scale);
    g.translate(-centre[0], -centre[1]);
    g.save();
    g.shadowColor = 'rgba(4,3,16,.6)';
    g.shadowBlur = 46;
    g.shadowOffsetY = 14;
    g.fillStyle = EDGE;
    slidePath(g);
    g.fill();
    g.restore();
    slidePath(g);
    g.clip();
    if (before && change < 1) drawChange(g, before, slide, light, change);
    else drawSlide(g, slide, light);
    g.restore();
    // where we are in the deck
    g.globalAlpha = show * 0.82;
    g.font = '700 30px Bric';
    g.textAlign = 'center';
    g.fillStyle = '#fff';
    g.fillText(`${i + 1} / ${slides.length}`, tall ? 540 : 164, tall ? 110 : 76);
    g.textAlign = 'left';
    g.globalAlpha = 1;
  };

  return (g, t) => {
    const state = stateAt(t);
    if (state) paint(g, state);
  };
}
