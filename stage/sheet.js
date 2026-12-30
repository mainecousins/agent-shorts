// Pose and mouth sheet, for looking at the character while changing it.
import { createStudio } from './studio.js';
import { createAvatar } from './avatar.js';
import { SHUT } from './mouth.js';
import { loadVRM } from './vrm.js';

const REST = {
  smile: 0.5,
  blink: 0,
  gaze: [0, 0],
  brow: 0,
  frown: 0,
  wideEyes: 0,
  head: [0, 0, 0],
  lean: 0,
  turn: 0,
  sway: 0,
  bounce: 0,
  breath: 0,
  point: 0,
  beatL: 0,
  beatR: 0,
  thumb: 0,
  lift: 0,
  wave: 0,
  waveT: 0,
};

/** One picture with a cell for each { look, and any part of a pose }. Cells may also set a name, and the camera's height y and distance d. */
async function sheet(cells, columns, width, height) {
  const out = document.createElement('canvas');
  out.width = columns * width;
  out.height = Math.ceil(cells.length / columns) * height;
  const g = out.getContext('2d');
  g.fillStyle = '#b9c5f4';
  g.fillRect(0, 0, out.width, out.height);
  g.font = '16px sans-serif';
  const studio = createStudio(width, height, 2);
  let avatar, shown;
  for (const [i, { look = {}, name = '', y = -0.75, d = 11, mouth, ...pose }] of cells.entries()) {
    const key = JSON.stringify(look);
    if (key !== shown) {
      if (avatar) studio.scene.remove(avatar.root);
      avatar = look.vrm ? await loadVRM(look.vrm) : createAvatar(look);
      studio.scene.add(avatar.root);
      shown = key;
    }
    avatar.pose({ ...REST, ...pose, mouth: { ...SHUT, ...mouth } });
    studio.frame(0, y, d);
    studio.render();
    const left = (i % columns) * width,
      top = Math.floor(i / columns) * height;
    g.drawImage(studio.canvas, left, top, width, height);
    g.fillStyle = '#171a2b';
    g.fillText(name, left + 8, top + 20);
  }
  return out.toDataURL('image/png');
}

export default function () {
  window.sheet = sheet;
}
