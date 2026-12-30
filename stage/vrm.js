// Any VRM avatar (for example the CC0 ones from opensourceavatars.com) behind the same pose() as the built-in presenter.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { clamp } from './util.js';

export async function loadVRM(url) {
  const loader = new GLTFLoader();
  loader.register((p) => new VRMLoaderPlugin(p));
  const gltf = await loader.loadAsync(url),
    vrm = gltf.userData.vrm;
  if (!vrm) throw new Error('that file is not a VRM avatar');
  VRMUtils.rotateVRM0(vrm);
  const X = vrm.expressionManager,
    H = vrm.humanoid,
    bone = (n) => H.getNormalizedBoneNode(n);
  const has = (n) => {
    const e = X?.getExpression(n);
    return !!e && (e.binds ?? e._binds ?? []).length > 0;
  };
  if (!has('aa')) throw new Error('this avatar has no mouth shapes, so it cannot lipsync: pick another one');
  const oneBlink = has('blink');
  vrm.scene.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = o.receiveShadow = true;
      o.frustumCulled = false;
    }
  });
  // size it so head and hips land where the built-in presenter's do
  vrm.scene.updateMatrixWorld(true);
  const pos = (n) => bone(n).getWorldPosition(new THREE.Vector3()),
    head = pos('head'),
    hips = pos('hips'),
    box = new THREE.Box3().setFromObject(vrm.scene);
  const face = (head.y + box.max.y) / 2,
    k = 3.3 / Math.max(0.2, face - hips.y);
  const root = new THREE.Group();
  root.add(vrm.scene);
  root.scale.setScalar(Math.min(k, 2.3 / Math.max(0.1, box.max.y - head.y)));
  root.position.y = -0.1 - face * root.scale.y;
  // VRM 0 files face the other way, so x and z flip inside the model
  const f = vrm.meta?.metaVersion === '0' ? -1 : 1,
    V = (x, y, z) => new THREE.Vector3(x, y, z),
    L = THREE.MathUtils.lerp;
  const rot = (n, x, y, z) => bone(n)?.rotation.set(x * f, y, z * f);
  const curl = (side, c) => {
    for (const g of ['Index', 'Middle', 'Ring', 'Little'])
      for (const j of ['Proximal', 'Intermediate', 'Distal']) rot(`${side}${g}${j}`, 0, 0, (side === 'left' ? -1 : 1) * c);
  };
  /** Point an arm: upper arm and forearm as directions, x positive to the viewer's right. */
  const arm = (side, up, fore) => {
    const local = (d) => V(d.x * f, d.y, d.z * f).normalize(),
      rest = V((side === 'left' ? 1 : -1) * f, 0, 0),
      a = bone(side + 'UpperArm'),
      b = bone(side + 'LowerArm');
    const qa = new THREE.Quaternion().setFromUnitVectors(rest, local(up)),
      qb = new THREE.Quaternion().setFromUnitVectors(rest, local(fore));
    a?.quaternion.copy(qa);
    b?.quaternion.copy(qa.invert().multiply(qb));
  };
  const POSE = {
    rest: [V(0.3, -0.95, 0.05), V(0.02, -0.85, 0.45)],
    beat: [V(0.34, -0.9, 0.15), V(-0.2, 0.22, 0.95)],
    point: [V(0.62, -0.72, 0.35), V(0.85, 0.52, 0.25)],
    thumb: [V(0.24, -0.9, 0.35), V(-0.12, 0.75, 0.65)],
    wave: [V(0.5, -0.82, 0.3), V(0.05, 0.95, 0.3)],
  };
  return {
    root,
    pose(p) {
      const m = p.mouth,
        jaw = m.jaw * (1 - m.press),
        spread = Math.max(0, m.wide),
        pucker = Math.max(0, -m.wide),
        set = (n, v) => has(n) && X.setValue(n, clamp(v));
      const amp = clamp(jaw * 1.35 + (m.press ? 0 : 0.12 * (spread + pucker)));
      // the avatar's vowels share the mouth: what the others leave goes to 'aa'
      const oh = has('oh') ? pucker * clamp(jaw * 1.6) : 0,
        ou = has('ou') ? pucker * (1 - clamp(jaw * 1.6)) : 0,
        ee = has('ee') ? spread * 0.6 : 0,
        ih = has('ih') ? spread * 0.4 : 0;
      set('oh', amp * oh);
      set('ou', Math.max(jaw > 0.02 ? 0.35 : 0, amp) * ou);
      set('ee', amp * ee);
      set('ih', amp * ih);
      set('aa', amp * Math.max(0, 1 - oh - ou - ee - ih) + m.fv * 0.12);
      if (oneBlink) set('blink', p.blink);
      else {
        set('blinkLeft', p.blink);
        set('blinkRight', p.blink);
      }
      set('happy', Math.max(0, p.smile - 0.55) * 0.5 * (1 - amp));
      set('lookRight', p.gaze[0]);
      set('lookLeft', -p.gaze[0]);
      rot('neck', p.head[0] * 0.4, p.head[1] * 0.4, p.head[2] * 0.4);
      rot('head', p.head[0] * 0.6, p.head[1] * 0.6, p.head[2] * 0.6);
      rot('spine', p.lean, p.turn, p.sway);
      rot('chest', -p.breath * 0.015, 0, 0);
      // the figure's left arm is on the viewer's right, next to the panel
      for (const [side, sx, mixes] of [
        ['left', 1, { beat: p.beatR, point: p.point }],
        ['right', -1, { beat: p.beatL, thumb: p.thumb, wave: p.wave }],
      ]) {
        const [upper, fore] = POSE.rest.map((d) => d.clone());
        upper.x += p.breath * 0.01;
        for (const n in mixes) {
          upper.lerp(POSE[n][0], mixes[n]);
          fore.lerp(POSE[n][1], mixes[n]);
        }
        if (mixes.wave) fore.x += 0.35 * Math.sin(p.waveT) * mixes.wave;
        upper.x *= sx;
        fore.x *= sx;
        arm(side, upper, fore);
        curl(side, L(0.4, mixes.thumb > 0.1 ? 1.5 : 0.12, Math.max(...Object.values(mixes))));
      }
      vrm.scene.position.y = p.bounce;
      vrm.update(0);
    },
  };
}
