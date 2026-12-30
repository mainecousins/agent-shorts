// The presenter, built entirely in code: a smooth vinyl figure whose mouth is a real opening in the head
// (cut in the shader) with teeth, a tongue and a moving jaw behind it.
import * as THREE from 'three';
import { DEFAULT_LOOK, lookFromSeed } from './traits.js';
import { rng, lerp, smooth } from './util.js';

// the head is a slightly squared-off ellipsoid: its half width, height and depth, and how square it is
const A = 1.02,
  B = 0.93,
  C = 0.9,
  N = 2.35;
const EYE = { x: 0.37, y: 0.1 },
  MOUTH_Y = -0.4;
/** z of the head's front surface at (x, y) */
const front = (x, y) => C * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(x / A), N) - Math.pow(Math.abs(y / B), N)), 1 / N);

/** distance from the middle of the head to its surface, in units of |(x, y, z)| */
const reach = (x, y, z) =>
  Math.pow(Math.pow(Math.abs(x / A), N) + Math.pow(Math.abs(y / B), N) + Math.pow(Math.abs(z / C), N), -1 / N);

const vinyl = (color, o = {}) =>
  new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.5,
    clearcoat: 0.25,
    clearcoatRoughness: 0.45,
    sheen: 0.35,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(color).lerp(new THREE.Color('#fff'), 0.5),
    ...o,
  });
const cloth = (color) =>
  new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.88,
    sheen: 1,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(color).lerp(new THREE.Color('#fff'), 0.35),
  });
const mesh = (g, m, cast = true) => {
  const x = new THREE.Mesh(g, m);
  x.castShadow = cast;
  x.receiveShadow = true;
  return x;
};

function headGeometry() {
  const g = new THREE.SphereGeometry(1, 128, 96),
    p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const r = reach(x, y, z);
    p.setXYZ(i, x * r, y * r, z * r);
  }
  g.computeVertexNormals();
  // the sphere's seam gets two different normals: average it by using the exact gradient instead
  const n = g.attributes.normal,
    v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const s = (q, a) => (Math.sign(q) * Math.pow(Math.abs(q / a), N - 1)) / a;
    v.set(s(p.getX(i), A), s(p.getY(i), B), s(p.getZ(i), C)).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

const FACE_VERT = /* glsl */ `
uniform vec4 uMouth; uniform vec4 uFace; varying vec3 vFace;
vec3 facePos(vec3 p){
  float f = smoothstep(.1,.6,p.z);
  float low = smoothstep(${(MOUTH_Y + 0.06).toFixed(3)}, ${(MOUTH_Y - 0.3).toFixed(3)}, p.y);
  p.y -= uFace.y * .13 * low * smoothstep(-.7,.5,p.z);                                       // jaw drops
  p.x *= 1. - uFace.y * .05 * low;
  vec2 m = (p.xy - vec2(0., ${MOUTH_Y.toFixed(3)})) / vec2(.3,.24);
  p.z += f * uFace.z * .1 * exp(-dot(m,m));                                                // pucker pushes the lips out
  vec2 c = (vec2(abs(p.x),p.y) - vec2(.5,-.2)) / .22; p.z += f * uFace.x * .05 * exp(-dot(c,c)); // cheeks lift in a smile
  return p; }`;
const FACE_FRAG = /* glsl */ `
uniform vec4 uMouth; uniform vec4 uFace; uniform vec3 uBlush; uniform vec4 uLips; varying vec3 vFace;
// Exact distance to the mouth outline: x = signed distance (negative inside), y = distance to the lip line, zw = direction outward.
vec4 mouthField(vec2 p){
  float W = uMouth.x, best = 1e9, line = 1e9; vec2 dir = vec2(0.,1.), a1, a2;
  for (int i = 0; i <= 18; i++) {
    float q = 3.14159265 * float(i) / 18., x = -cos(q), e = sin(q); e *= e;
    float mid = uFace.x * (.11 * x*x - .03), k = pow(e + 1e-5, uMouth.w);
    vec2 b1 = vec2(x*W, mid + uMouth.y*k), b2 = vec2(x*W, mid - uMouth.z*k);
    if (i > 0) {
      vec2 g = b1-a1, h = p-a1 - g*clamp(dot(p-a1,g)/dot(g,g),0.,1.); float l = length(h); if (l < best) { best = l; dir = h/max(l,1e-4); }
      g = b2-a2; h = p-a2 - g*clamp(dot(p-a2,g)/dot(g,g),0.,1.); l = length(h); if (l < best) { best = l; dir = h/max(l,1e-4); }
    }
    a1 = b1; a2 = b2;
  }
  float x = p.x / W, inside = -1.;
  if (abs(x) < 1.) { float k = pow(1.-x*x, uMouth.w), mid = uFace.x * (.11 * x*x - .03); if (p.y < mid + uMouth.y*k && p.y > mid - uMouth.z*k) inside = 1.; }
  return vec4(-inside * best, best, dir);
}`;

function headMaterial(look, uniforms) {
  const m = vinyl(look.skin);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${FACE_VERT}`)
      .replace('#include <begin_vertex>', 'vec3 transformed = facePos(position); vFace = transformed;')
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        { vec3 t1 = normalize(cross(objectNormal, vec3(.0,1.,.001))), t2 = cross(objectNormal, t1); float e = .01; vec3 q = facePos(position);
          objectNormal = normalize(cross(facePos(position + t1*e) - q, facePos(position + t2*e) - q)); if (dot(objectNormal, normal) < 0.) objectNormal = -objectNormal; }`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${FACE_FRAG}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float lip = 0.; vec4 vMouthN = vec4(1.); vec2 mp = vFace.xy - vec2(0., ${MOUTH_Y.toFixed(3)});
        if (vFace.z > 0.) {
          vec4 md = mouthField(mp); vMouthN = md;
          float open = uMouth.y + uMouth.z;
          if (md.x < 0. && open > .012) discard;
          lip = smoothstep(.062, .012, md.x);
          vec3 lipC = mix(mix(diffuseColor.rgb, uBlush, .5), uLips.rgb, uLips.a);
          diffuseColor.rgb = mix(diffuseColor.rgb, lipC, lip * (.75 + .2 * uLips.a));
          diffuseColor.rgb *= 1. - .72 * smoothstep(.013, .004, open > .012 ? md.x : md.y);     // crease where the lips meet
          vec2 b = (vec2(abs(vFace.x), vFace.y) - vec2(.62,-.17)) / vec2(.2,.15);
          diffuseColor.rgb = mix(diffuseColor.rgb, uBlush, .38 * exp(-dot(b,b) * 1.3));
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (vFace.z > 0.) { // round the lips over so the opening has thickness
          float roll = smoothstep(.075,.035,vMouthN.x) * (1.-2.*smoothstep(.035,.0,vMouthN.x));
          normal = normalize(normal - (viewMatrix * vec4(vMouthN.zw * roll * .5, 0., 0.)).xyz); }`,
      );
  };
  return m;
}

/** A soft tube through three points, updated in place: sleeves that bend without a rig. */
class Sleeve {
  static LENGTHS = 20;
  static SIDES = 18;
  dir = new THREE.Vector3();
  constructor(mat, shoulderRadius, cuffRadius) {
    this.radii = [shoulderRadius, cuffRadius];
    const { LENGTHS, SIDES } = Sleeve,
      g = new THREE.BufferGeometry(),
      n = (LENGTHS + 1) * (SIDES + 1),
      idx = [];
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    for (let i = 0; i < LENGTHS; i++)
      for (let j = 0; j < SIDES; j++) {
        const a = i * (SIDES + 1) + j,
          b = a + SIDES + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    g.setIndex(idx);
    this.mesh = mesh(g, mat);
    this.mesh.frustumCulled = false;
  }
  /** Bends the sleeve from shoulder to hand by way of the elbow. `dir` is then the way the forearm points. */
  update(shoulder, elbow, hand) {
    const { position, normal } = this.mesh.geometry.attributes,
      [r0, r1] = this.radii,
      center = new THREE.Vector3(),
      along = this.dir,
      u = new THREE.Vector3(),
      v = new THREE.Vector3(),
      viewer = new THREE.Vector3(0, 0, 1),
      out = new THREE.Vector3();
    let k = 0;
    for (let i = 0; i <= Sleeve.LENGTHS; i++) {
      const f = i / Sleeve.LENGTHS;
      center
        .set(0, 0, 0)
        .addScaledVector(shoulder, (1 - f) ** 2)
        .addScaledVector(elbow, 2 * f * (1 - f))
        .addScaledVector(hand, f * f);
      along
        .set(0, 0, 0)
        .addScaledVector(shoulder, f - 1)
        .addScaledVector(elbow, 1 - 2 * f)
        .addScaledVector(hand, f)
        .normalize();
      u.crossVectors(viewer, along).normalize();
      v.crossVectors(along, u);
      const r = r0 + (r1 - r0) * f + 0.018 * Math.sin(f * 16) * f; // faint folds near the cuff
      for (let j = 0; j <= Sleeve.SIDES; j++, k++) {
        const angle = (j / Sleeve.SIDES) * Math.PI * 2;
        out.set(0, 0, 0).addScaledVector(u, Math.cos(angle)).addScaledVector(v, Math.sin(angle));
        normal.setXYZ(k, out.x, out.y, out.z);
        position.setXYZ(k, center.x + out.x * r, center.y + out.y * r, center.z + out.z * r);
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
  }
}

function makeHand(mat, cuffMat, side) {
  const g = new THREE.Group(),
    palm = mesh(new THREE.SphereGeometry(0.185, 32, 24), mat);
  palm.scale.set(0.95, 1.05, 0.62);
  palm.position.y = -0.14;
  g.add(palm);
  const cuff = mesh(new THREE.TorusGeometry(0.155, 0.06, 16, 32), cuffMat);
  cuff.rotation.x = Math.PI / 2;
  g.add(cuff);
  const fingers = [-1, 0, 1].map((i) => {
    const knuckle = new THREE.Group(),
      joint = new THREE.Group();
    knuckle.position.set(i * 0.108, -0.25, 0);
    knuckle.rotation.z = i * 0.13;
    const lower = mesh(new THREE.CapsuleGeometry(0.058, 0.1, 8, 16), mat),
      upper = mesh(new THREE.CapsuleGeometry(0.055, 0.09, 8, 16), mat);
    lower.position.y = -0.05;
    joint.position.y = -0.11;
    upper.position.y = -0.05;
    joint.add(upper);
    knuckle.add(lower, joint);
    g.add(knuckle);
    return [knuckle, joint];
  });
  const thumb = new THREE.Group();
  thumb.position.set(-side * 0.15, -0.1, 0.03);
  const thumbTip = mesh(new THREE.CapsuleGeometry(0.06, 0.13, 8, 16), mat);
  thumbTip.position.y = -0.08;
  thumb.add(thumbTip);
  g.add(thumb);
  // the index finger is the one on the thumb's side
  const index = side > 0 ? 0 : 2;
  return {
    g,
    /** 0..1 each: how curled the fingers are, how much the index finger points, how much the thumb is up. */
    set(curl, point, up) {
      fingers.forEach(([knuckle, joint], i) => {
        const bend = lerp(curl, i === index ? 0 : 1, point) * (1 - up) + up;
        knuckle.rotation.x = -bend * 1.35;
        joint.rotation.x = -bend * 1.6;
      });
      thumb.rotation.z = -side * (0.75 + up * 0.85 - point * 0.35);
      thumb.rotation.x = -0.3 * (1 - up) - point * 0.5;
    },
  };
}

/** A cap that follows the skull itself, so skin can never poke through. Its edge is a hairline: high in front, over the ears, low at the back. */
function hairCap(mat, thick, brow = 0.9) {
  const RING = 96,
    ROWS = 40,
    pos = [0, B * (1 + thick), 0],
    idx = [];
  for (let i = 1; i <= ROWS; i++)
    for (let j = 0; j < RING; j++) {
      const f = i / ROWS,
        q = (j / RING) * Math.PI * 2,
        c = Math.cos(q),
        th = f * lerp(1.42, c > 0 ? brow : 2.05, smooth(Math.abs(c))),
        x = Math.sin(th) * Math.sin(q),
        y = Math.cos(th),
        z = Math.sin(th) * c,
        k = reach(x, y, z) * (0.985 + (thick + 0.015) * Math.sqrt(1 - Math.pow(f, 10)));
      pos.push(x * k, y * k, z * k);
      const a = 1 + (i - 1) * RING + j,
        n = 1 + (i - 1) * RING + ((j + 1) % RING);
      if (i === 1) idx.push(0, a, n);
      if (i < ROWS) idx.push(a, a + RING, n, n, a + RING, n + RING);
    }
  const d = new THREE.BufferGeometry();
  d.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  d.setIndex(idx);
  d.computeVertexNormals();
  return mesh(d, mat);
}
function blob(into, mat, at, size, scale = [1, 1, 1], turn = 0) {
  const m = mesh(new THREE.SphereGeometry(size, 28, 20), mat);
  m.position.set(...at);
  m.scale.set(...scale);
  m.rotation.z = turn;
  into.add(m);
}
/** A soft strand along a curve, thick in the middle of its life and rounded off at the tip. */
function strand(into, mat, pts, r0, r1) {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))),
    SEG = 40,
    SIDES = 18,
    d = new THREE.TubeGeometry(c, SEG, 1, SIDES),
    p = d.attributes.position,
    n = d.attributes.normal,
    o = new THREE.Vector3();
  for (let i = 0, k = 0; i <= SEG; i++) {
    const u = i / SEG;
    c.getPointAt(u, o);
    const w = lerp(r0, r1, u) * Math.sqrt(Math.max(0, 1 - Math.pow(u, 7))) * Math.min(1, 0.55 + u * 3);
    for (let j = 0; j <= SIDES; j++, k++) p.setXYZ(k, o.x + n.getX(k) * w, o.y + n.getY(k) * w, o.z + n.getZ(k) * w);
  }
  d.computeVertexNormals();
  into.add(mesh(d, mat));
}

/** Hair that hangs beside the face. `far` is how far down: 1 is over the shoulders. */
function longHair(g, mat, far) {
  const hang = new THREE.Group(),
    on = (x, y, o = 0.05) => [x, y, front(x, y) + o];
  g.add(hairCap(mat, 0.09), hang);
  g.userData.hang = hang;
  // behind the face: one soft mass with strands over it, so the edge is not a plain oval
  const back = mesh(new THREE.SphereGeometry(1, 48, 36), mat);
  back.scale.set(1.12, 0.62 + 0.72 * far, 0.5);
  back.position.set(0, -0.1 - 0.52 * far, -0.6); // well behind the mouth, which is open to the inside of the head
  hang.add(back);
  for (const s of [-1, 1]) {
    for (const [a, z, r, w] of [
      [1.0, 0.1, 0.23, 0.1],
      [0.98, -0.2, 0.26, 0.05],
      [0.8, -0.55, 0.27, 0],
    ])
      strand(
        hang,
        mat,
        [
          [s * 0.8, 0.55, z * 0.6],
          [s * (a + 0.1), 0.05, z],
          [s * (a + 0.13), -0.45, z + 0.02],
          [s * (a - 0.02 + w), -0.5 - 0.55 * far, z + 0.1],
          [s * (a + 0.06), -0.62 - 1.0 * far, z + 0.14 + w],
        ],
        r,
        r * 0.5,
      );
    // and one in front of the shoulder
    strand(
      hang,
      mat,
      [
        [s * 0.86, 0.42, 0.42],
        [s * 1.04, 0.05, 0.36],
        [s * 1.05, -0.42, 0.36],
        [s * 0.95, -0.52 - 0.33 * far, 0.36],
        [s * 1.06, -0.58 - 0.66 * far, 0.38],
        [s * 0.96, -0.64 - 0.98 * far, 0.4],
      ],
      0.17,
      0.1,
    );
  }
  // the fringe parts a little off the middle and sweeps to both sides
  for (const [y, o, r] of [
    [0.84, 0.03, 0.17],
    [0.79, 0.06, 0.15],
    [0.74, 0.08, 0.13],
  ])
    strand(
      g,
      mat,
      [on(0.3, 0.87, -0.02), on(-0.02, y, o), on(-0.42, y - 0.1, o), on(-0.76, y - 0.36, o + 0.02), [-1.0, y - 0.78, 0.42]],
      r,
      r * 0.62,
    );
  for (const [y, o, r] of [
    [0.8, 0.03, 0.17],
    [0.68, 0.06, 0.15],
  ])
    strand(
      g,
      mat,
      [on(0.24, 0.88, -0.02), on(0.46, y, o), on(0.72, y - 0.2, o), on(0.9, y - 0.46, o + 0.03), [1.03, y - 0.78, 0.4]],
      r,
      r * 0.62,
    );
}

function curlyHair(g, mat, headphones) {
  const random = rng(7);
  g.add(hairCap(mat, 0.035, 0.82));
  for (let i = 0; i < 170; i++) {
    const y = 1 - (i / 169) * 1.1,
      q = i * 2.39996,
      s = Math.sqrt(Math.max(0, 1 - y * y)),
      d = new THREE.Vector3(Math.cos(q) * s, y, Math.sin(q) * s);
    const overFace = d.z > 0.05 && d.y < 0.4 + d.z * 0.32,
      overEars = d.y < 0.34 && Math.abs(d.x) > 0.7;
    if (overFace || overEars) continue;
    const k = 1.02 + random() * 0.13,
      size = 0.115 + random() * 0.1,
      at = new THREE.Vector3(d.x * A * k, d.y * B * k + 0.03, d.z * C * k),
      sx = 1 + random() * 0.35,
      sz = 1 + random() * 0.2,
      rz = random() * 3;
    if (headphones && Math.abs(at.z) < 0.1 + size * sz) {
      // the hair fills the space under the band, and the band stays on top
      const k = (1.14 - size * sx) / Math.hypot(at.x, at.y);
      at.multiplyScalar(d.y > 0.3 ? k : Math.min(1, k));
    }
    blob(g, mat, at.toArray(), size, [sx, 1, sz], rz);
  }
}

/** A sunflower of cones, rooted inside the cap and leaning back a little. */
function spikyHair(g, mat) {
  for (let i = 0; i < 46; i++) {
    const y = 1 - (i / 45) * 0.95,
      q = i * 2.39996,
      w = Math.sqrt(1 - y * y),
      d = new THREE.Vector3(Math.cos(q) * w, y, Math.sin(q) * w);
    if ((d.z > 0.3 && d.y < 0.66) || (Math.abs(d.x) > 0.75 && d.y < 0.25)) continue;
    const m = mesh(new THREE.ConeGeometry(0.23, 0.5, 24), mat),
      k = reach(d.x, d.y, d.z) * 1.16;
    m.position.copy(d).multiplyScalar(k);
    m.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      d
        .clone()
        .add(new THREE.Vector3(0.12, 0.45, -0.1))
        .normalize(),
    );
    g.add(m);
  }
}

function makeHair(look, mat) {
  const g = new THREE.Group();
  if (look.hair === 'long') longHair(g, mat, 1);
  else if (look.hair === 'bob') longHair(g, mat, 0.42);
  else if (look.hair === 'curls') curlyHair(g, mat, look.headphones);
  else if (look.hair !== 'none') g.add(hairCap(mat, look.hair === 'short' ? 0.1 : 0.075));
  if (look.hair === 'swoop') {
    for (const [at, size, turn] of [
      [[-0.5, 0.74, 0.56], 0.34, -0.5],
      [[-0.18, 0.84, 0.62], 0.38, -0.32],
      [[0.2, 0.87, 0.58], 0.38, -0.12],
      [[0.55, 0.73, 0.48], 0.32, 0.35],
    ])
      blob(g, mat, at, size, [1.35, 0.72, 0.8], turn);
    blob(g, mat, [-0.2, 1.02, 0.2], 0.42, [1.5, 0.6, 1.2], -0.15);
  } else if (look.hair === 'buns') {
    blob(g, mat, [-0.72, 0.86, -0.05], 0.36);
    blob(g, mat, [0.72, 0.86, -0.05], 0.36);
    blob(g, mat, [-0.4, 0.75, 0.56], 0.3, [1.25, 0.66, 0.7], 0.35);
    blob(g, mat, [0, 0.77, 0.62], 0.3, [1.25, 0.92, 0.7]);
    blob(g, mat, [0.4, 0.75, 0.56], 0.3, [1.25, 0.66, 0.7], -0.35);
  } else if (look.hair === 'spikes') spikyHair(g, mat);
  return g;
}

function addClip(head, look) {
  const c = new THREE.Group(),
    x = 0.7,
    y = 0.6,
    z = front(x, y),
    n = new THREE.Vector3(x, y, z + 0.35).normalize();
  c.position.set(x, y, z).addScaledVector(n, 0.24);
  c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  c.scale.setScalar(1.15);
  head.add(c);
  const paint = vinyl(look.trim, { roughness: 0.4 });
  if (look.clip === 'flower') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3,
        p = mesh(new THREE.SphereGeometry(0.115, 24, 18), paint);
      p.scale.set(1, 0.82, 0.42);
      p.position.set(Math.cos(a) * 0.125, Math.sin(a) * 0.125, 0);
      p.rotation.z = a;
      c.add(p);
    }
    const m = mesh(new THREE.SphereGeometry(0.075, 20, 16), vinyl('#ffcf5a'));
    m.position.z = 0.05;
    m.scale.z = 0.7;
    c.add(m);
  } else {
    for (const s of [-1, 1]) {
      const p = mesh(new THREE.SphereGeometry(0.17, 28, 20), paint);
      p.scale.set(1.1, 0.78, 0.45);
      p.position.x = s * 0.17;
      p.rotation.z = s * 0.28;
      c.add(p);
    }
    const m = mesh(new THREE.SphereGeometry(0.075, 20, 16), paint);
    m.position.z = 0.06;
    c.add(m);
  }
}

const TEETH_Z = front(0, MOUTH_Y) - 0.075;
/** The inside of the mouth. Lit flat and dark, so depth reads at any size. */
function addMouth(head) {
  const inside = new THREE.Group();
  inside.position.set(0, MOUTH_Y, 0);
  head.add(inside);
  const cave = new THREE.Mesh(
    new THREE.SphereGeometry(1, 40, 28),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader:
        'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader:
        'varying vec3 p; void main(){ gl_FragColor = vec4(mix(vec3(.07,.008,.018), vec3(.27,.035,.055), smoothstep(-.9,.9,p.z)), 1.); }',
    }),
  );
  // as big as fits: right up to the back of the skin, so no angle sees past it
  const points = cave.geometry.attributes.position,
    size = [0.6, 0.42, 0.47],
    offset = [0, -0.02, 0.42];
  for (let i = 0; i < points.count; i++) {
    const w = [
        points.getX(i) * size[0] + offset[0],
        points.getY(i) * size[1] + offset[1] + MOUTH_Y,
        points.getZ(i) * size[2] + offset[2],
      ],
      k = Math.min(1, reach(...w) * 0.97);
    points.setXYZ(
      i,
      (w[0] * k - offset[0]) / size[0],
      (w[1] * k - offset[1] - MOUTH_Y) / size[1],
      (w[2] * k - offset[2]) / size[2],
    );
  }
  cave.scale.set(...size);
  cave.position.set(...offset);
  inside.add(cave);
  const enamel = new THREE.MeshStandardMaterial({
    color: '#fffaf2',
    roughness: 0.25,
    emissive: '#fff4e6',
    emissiveIntensity: 0.22,
  });
  // a rounded band of teeth just behind the lips, wide enough to pass both corners of any mouth, from any side
  const TALL = 0.12,
    band = new THREE.BoxGeometry(0.96, TALL, 0.07, 48, 6, 2),
    q = band.attributes.position;
  for (let i = 0; i < q.count; i++) {
    const x = q.getX(i),
      y = q.getY(i),
      e = Math.abs(y) / (TALL / 2);
    q.setXYZ(i, x, y, q.getZ(i) * (1 - 0.35 * e * e) + front(x, MOUTH_Y) - front(0, MOUTH_Y) - 0.22 * x * x);
  }
  band.computeVertexNormals();
  const teeth = new THREE.Mesh(band, enamel);
  teeth.position.z = TEETH_Z;
  inside.add(teeth);
  const tongue = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 32, 24),
    new THREE.MeshStandardMaterial({ color: '#e0546a', roughness: 0.4, emissive: '#7a1626', emissiveIntensity: 0.35 }),
  );
  tongue.scale.set(1, 0.42, 0.95);
  inside.add(tongue);
  return { teeth, tongue };
}

/** One eye: s is -1 for the one on the viewer's left, 1 for the other. */
function addEye(head, look, skin, s) {
  const g = new THREE.Group();
  g.position.set(s * EYE.x, EYE.y, front(EYE.x, EYE.y) - 0.075);
  g.rotation.y = s * 0.2;
  g.scale.set(0.92, 1.14, 0.62);
  if (look.lashes) g.scale.multiplyScalar(1.1);
  head.add(g);
  const white = mesh(
    new THREE.SphereGeometry(0.225, 48, 36),
    new THREE.MeshPhysicalMaterial({ color: '#fffdfa', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 }),
    false,
  );
  g.add(white);
  const iris = new THREE.Group();
  g.add(iris);
  const cap = (r, th, mat) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 48, 20, 0, Math.PI * 2, 0, th).rotateX(Math.PI / 2), mat);
    iris.add(m);
    return m;
  };
  const col = new THREE.Color(look.eyes),
    wet = { roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 };
  cap(0.2262, 0.68, new THREE.MeshPhysicalMaterial({ color: col.clone().multiplyScalar(0.45), ...wet }));
  cap(0.2275, 0.6, new THREE.MeshPhysicalMaterial({ color: col, emissive: col, emissiveIntensity: 0.25, ...wet }));
  cap(0.2288, 0.37, new THREE.MeshPhysicalMaterial({ color: '#0b0a10', ...wet }));
  const glints = [],
    glint = (r, x, y) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
      m.position.set(x, y, Math.sqrt(0.229 ** 2 - x * x - y * y));
      m.scale.z = 0.12;
      g.add(m);
      glints.push(m);
    };
  glint(0.04, -0.062 + s * 0.008, 0.085);
  glint(0.018, 0.066, -0.06);
  const lidG = new THREE.SphereGeometry(0.24, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2),
    top = mesh(lidG, skin, false),
    bot = mesh(lidG, skin, false);
  g.add(top, bot);
  const lash = new THREE.Mesh(
    new THREE.TorusGeometry(0.241, look.lashes ? 0.021 : 0.0125, 10, 48, Math.PI).rotateX(-Math.PI / 2).rotateY(Math.PI),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(look.hairColor).multiplyScalar(0.55), roughness: 0.7 }),
  );
  top.add(lash);
  if (look.lashes)
    for (const [q, l] of [
      [0.12, 0.1],
      [0.42, 0.115],
      [0.74, 0.1],
    ]) {
      // three flicks at the outer corner, longest in the middle
      const a = s > 0 ? q : Math.PI - q,
        dir = new THREE.Vector3(Math.cos(a), 0.42, Math.sin(a) * 0.8).normalize(),
        f = new THREE.Mesh(new THREE.ConeGeometry(0.02, l, 12), lash.material);
      f.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      f.position.set(Math.cos(a) * 0.241, 0, Math.sin(a) * 0.241).addScaledVector(dir, l * 0.42);
      top.add(f);
    }
  return { iris, top, bot, s, glints };
}

function addBrow(head, look, hairM, s) {
  const c = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.17, -0.02, 0),
    new THREE.Vector3(0, 0.035, 0.012),
    new THREE.Vector3(0.17, -0.02, -0.02),
  ]);
  const thick = look.lashes ? 0.026 : 0.036,
    m = mesh(new THREE.TubeGeometry(c, 24, thick, 12), hairM, false),
    g = new THREE.Group();
  g.add(m);
  for (const x of [-0.17, 0.17]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(thick, 14, 10), hairM);
    e.position.set(x, -0.02, x > 0 ? -0.02 : 0);
    g.add(e);
  }
  head.add(g);
  return { g, s };
}

function addGlasses(head) {
  const m = new THREE.MeshPhysicalMaterial({ color: '#1b1d29', roughness: 0.3, clearcoat: 1 });
  for (const s of [-1, 1]) {
    const t = mesh(new THREE.TorusGeometry(0.31, 0.032, 14, 56), m);
    t.position.set(s * 0.39, 0.08, 0.93);
    t.rotation.y = s * 0.2;
    head.add(t);
    const side = new THREE.CatmullRomCurve3(
      [
        [0.69, 0.12, 0.87],
        [0.93, 0.12, 0.62],
        [1.05, 0.11, 0.3],
        [1.09, 0.08, -0.02],
      ].map(([x, y, z]) => new THREE.Vector3(s * x, y, z)),
    );
    head.add(mesh(new THREE.TubeGeometry(side, 32, 0.026, 12), m));
  }
  const b = mesh(new THREE.CapsuleGeometry(0.026, 0.1, 6, 10), m);
  b.rotation.z = Math.PI / 2;
  b.position.set(0, 0.12, 1.0);
  head.add(b);
}

function addHeadphones(head, look) {
  const m = vinyl(look.trim, { roughness: 0.35, clearcoat: 0.8 }),
    pad = cloth('#2a2b3a'),
    band = mesh(new THREE.TorusGeometry(1.2, 0.062, 16, 72, Math.PI), m);
  band.scale.set(0.98, 0.99, 1.5);
  band.position.y = 0.02;
  head.add(band);
  for (const s of [-1, 1]) {
    const c = mesh(new THREE.CylinderGeometry(0.27, 0.3, 0.16, 40), m);
    c.rotation.z = (-s * Math.PI) / 2;
    c.position.set(s * 1.19, -0.02, 0);
    head.add(c);
    const q = mesh(new THREE.TorusGeometry(0.22, 0.09, 16, 40), pad);
    q.rotation.y = Math.PI / 2;
    q.position.set(s * 1.08, -0.02, 0);
    head.add(q);
    const d = mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.02, 32), vinyl(look.outfit));
    d.rotation.z = Math.PI / 2;
    d.position.set(s * 1.275, -0.02, 0);
    head.add(d);
  }
}

/** The hoodie, up to the shoulders. */
function addTorso(body, skin, outfit, trim) {
  const profile = [
    [0, -2.1],
    [0.72, -2.1],
    [0.8, -1.95],
    [0.8, -1.4],
    [0.76, -0.9],
    [0.68, -0.45],
    [0.52, -0.18],
    [0.34, -0.05],
    [0, -0.02],
  ].map((point) => new THREE.Vector2(...point));
  const torso = mesh(new THREE.LatheGeometry(new THREE.SplineCurve(profile).getPoints(60), 64), outfit);
  torso.scale.z = 0.74;
  torso.position.y = -0.96;
  body.add(torso);
  const neck = mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.4, 32), skin);
  neck.position.y = -0.98;
  body.add(neck);
  const hood = mesh(new THREE.TorusGeometry(0.43, 0.15, 20, 56), outfit);
  hood.rotation.x = Math.PI / 2 - 0.22;
  hood.scale.set(1.12, 0.98, 1);
  hood.position.set(0, -1.1, -0.04);
  body.add(hood);
  const hoodBack = mesh(new THREE.SphereGeometry(0.5, 32, 24), outfit);
  hoodBack.scale.set(1.15, 0.7, 0.6);
  hoodBack.position.set(0, -1.2, -0.42);
  body.add(hoodBack);
  for (const s of [-1, 1]) {
    const c = mesh(new THREE.CapsuleGeometry(0.026, 0.34, 6, 12), trim);
    c.position.set(s * 0.17, -1.48, 0.5);
    c.rotation.set(-0.12, 0, s * 0.06);
    body.add(c);
    const k = mesh(new THREE.SphereGeometry(0.043, 14, 10), trim);
    k.position.set(s * 0.182, -1.68, 0.53);
    body.add(k);
  }
  return torso;
}

function addArm(body, skin, outfit, trim, s) {
  const sleeve = new Sleeve(outfit, 0.235, 0.165),
    hand = makeHand(skin, trim, s),
    wrist = mesh(new THREE.SphereGeometry(0.172, 28, 20), outfit),
    shoulder = mesh(new THREE.SphereGeometry(0.245, 32, 24), outfit);
  shoulder.position.set(s * 0.57, -1.36, 0);
  body.add(sleeve.mesh, hand.g, wrist, shoulder);
  return { s, sleeve, hand, wrist, shoulder: shoulder.position };
}

const v = (x, y, z) => new THREE.Vector3(x, y, z),
  DOWN = v(0, -1, 0),
  UP = v(0, 1, 0),
  HALF_TURN = new THREE.Quaternion(1, 0, 0, 0);
function poseArm({ s, sleeve, hand, wrist, shoulder }, p) {
  // the arm on the viewer's right is next to the screen, so it points; the other one waves and gives a thumbs up
  const [point, beat, thumb, wave] = s > 0 ? [p.point, p.beatR, 0, 0] : [0, p.beatL, p.thumb, p.wave],
    at = v(s * 0.72, -2.5, 0.52),
    elbow = v(s * 1.12, -2.1, 0.02),
    aim = v(-s * 0.45, -0.75, 0.5);
  const toward = (toHand, toElbow, toAim, k) => {
    at.lerp(toHand, k);
    elbow.lerp(toElbow, k);
    aim.lerp(toAim, k);
  };
  toward(v(s * 0.62, -1.98, 0.86), v(s * 1.16, -2.12, 0.2), v(-s * 0.25, 0.5, 0.75), beat);
  toward(v(1.12, -1.34, 0.8), v(1.0, -2.05, 0.5), v(1, 0.22, 0.12), point);
  toward(v(-1.06, -1.4 + 0.34 * p.lift, 0.82), v(-1.22, -2.12 + 0.2 * p.lift, 0.15), v(0.9, 0.1, 0.35), thumb);
  toward(v(-1.12 + 0.05 * Math.sin(p.waveT), -0.84, 0.72), v(-1.26, -1.78, 0.35), aim, wave);
  sleeve.update(shoulder, elbow, at);
  hand.g.position.copy(at);
  wrist.position.copy(at).addScaledVector(sleeve.dir, -0.07);
  // aim the fingers, then roll the palm: toward the viewer when open, away when pointing
  const turn = hand.g.quaternion.setFromUnitVectors(DOWN, aim.normalize());
  // a raised hand is turned from its own upright pose: turning it all the way from hanging down would make it spin
  if (wave > 0) {
    const upright = v(-0.12 + 0.3 * Math.sin(p.waveT), 1, 0.1).normalize();
    turn.slerp(new THREE.Quaternion().setFromUnitVectors(UP, upright).multiply(HALF_TURN), wave);
  }
  hand.set(0.42 - 0.3 * beat - 0.4 * wave, point, thumb);
}

export function createAvatar(traits) {
  const look = { ...DEFAULT_LOOK, ...(traits.seed != null && lookFromSeed(traits.seed)), ...traits };
  look.blush ??= '#' + new THREE.Color(look.skin).lerp(new THREE.Color('#e0304a'), 0.4).getHexString();
  const root = new THREE.Group(),
    body = new THREE.Group(),
    head = new THREE.Group();
  root.add(body);
  body.add(head);
  const uniforms = {
    uMouth: { value: new THREE.Vector4(0.3, 0, 0, 0.6) },
    uFace: { value: new THREE.Vector4(0.4, 0, 0, 0) },
    uBlush: { value: new THREE.Color(look.blush) },
    uLips: { value: new THREE.Vector4(...new THREE.Color(look.lips ?? '#000000').toArray(), look.lips ? 1 : 0) },
  };
  const skin = vinyl(look.skin),
    hairM = vinyl(look.hairColor, { roughness: 0.82, clearcoat: 0, sheen: 0.8 }),
    outfit = cloth(look.outfit),
    trim = cloth(look.trim);

  // head
  const skull = mesh(headGeometry(), headMaterial(look, uniforms));
  head.add(skull);
  const nose = mesh(new THREE.SphereGeometry(0.075, 24, 18), skin, false);
  nose.scale.set(1.15, 0.85, 0.8);
  nose.position.set(0, -0.13, front(0, -0.13) + 0.025);
  head.add(nose);
  for (const s of [-1, 1]) {
    const e = mesh(new THREE.SphereGeometry(0.2, 28, 20), skin);
    e.scale.set(0.5, 1, 0.8);
    e.position.set(s * 1.0, -0.02, -0.02);
    head.add(e);
  }
  const hair = makeHair(look, hairM),
    hang = hair.userData.hang;
  head.add(hair);
  if (look.clip) addClip(head, look);
  const { teeth, tongue } = addMouth(head),
    eyes = [-1, 1].map((s) => addEye(head, look, skin, s)),
    brows = [-1, 1].map((s) => addBrow(head, look, hairM, s));
  if (look.glasses) addGlasses(head);
  if (look.headphones) addHeadphones(head, look);
  const torso = addTorso(body, skin, outfit, trim),
    arms = [-1, 1].map((s) => addArm(body, skin, outfit, trim, s));

  return {
    root,
    /** Everything the presenter can do, as numbers. */
    pose(p) {
      const { jaw, wide, press, fv, tongue: tongueUp } = p.mouth,
        spread = Math.max(0, wide),
        pucker = Math.max(0, -wide);
      // half the mouth's width, and how far its upper and lower lip are from the line between its corners
      const width = 0.27 * (1 + 0.32 * spread - 0.56 * pucker) * (1 + 0.1 * p.smile) * (1 - 0.12 * jaw),
        upper = jaw * (0.085 + 0.13 * pucker) * (1 - fv) + fv * 0.035,
        lower = jaw * (0.3 - 0.06 * pucker) * (1 - fv * 0.9) * (1 - 0.2 * spread - 0.12 * pucker) + fv * 0.012;
      uniforms.uMouth.value.set(width, upper, lower, 0.62 + 0.1 * spread - 0.14 * pucker);
      uniforms.uFace.value.set(p.smile * (1 - 0.95 * pucker), jaw * (1 - press), pucker * 0.9 + press * 0.25, 0);
      teeth.position.y = Math.max(0.012, upper - 0.012) + 0.02 - fv * 0.02 + pucker * 0.09;
      teeth.position.z = TEETH_Z - pucker * 0.12;
      tongue.position.set(
        0,
        -lower * 0.86 - 0.03 - pucker * 0.07 + tongueUp * (lower * 0.7 + 0.02),
        TEETH_Z - 0.24 + tongueUp * 0.08,
      );

      const lid = Math.min(1, Math.max(0, p.blink)),
        squint = 0.1 * p.smile;
      for (const e of eyes) {
        for (const g of e.glints) g.visible = lid < 0.35;
        e.iris.rotation.set(-p.gaze[1] * 0.42, p.gaze[0] * 0.5 - e.s * 0.12, 0);
        e.top.rotation.x = lerp(-0.84 + squint - p.wideEyes * 0.2, 0.62, lid);
        e.bot.rotation.x = Math.PI - lerp(-1.02 + squint * 1.8, -0.56, lid);
      }
      for (const b of brows) {
        const y = 0.44 + p.brow * 0.1 - lid * 0.02,
          x = b.s * 0.38;
        b.g.position.set(x, y, front(x, y) + 0.02);
        b.g.rotation.set(-0.35, b.s * 0.38, b.s * (-0.06 - p.brow * 0.1 + p.frown * 0.35));
      }

      head.rotation.set(p.head[0], p.head[1], p.head[2]);
      head.position.set(p.head[1] * 0.06, p.head[0] * -0.03 + p.breath * 0.012, p.head[0] * 0.06);
      // long hair keeps hanging down when the head tilts
      hang?.rotation.set(-p.head[0] * 0.6, -p.head[1] * 0.35, -p.head[2] * 0.8 - p.sway);
      body.rotation.set(p.lean, p.turn, p.sway);
      body.position.y = p.bounce;
      torso.scale.x = 1 + p.breath * 0.008;
      for (const arm of arms) poseArm(arm, p);
    },
  };
}
