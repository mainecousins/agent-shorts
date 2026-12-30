// Camera, lights and the renderer around the presenter. Draws on a clear background: the set is painted in 2D behind it.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export function createStudio(w, h, scale = 1) {
  const r = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  });
  r.setPixelRatio(scale);
  r.setSize(w, h, false);
  r.setClearColor(0, 0);
  r.toneMapping = THREE.NeutralToneMapping;
  r.toneMappingExposure = 1.02;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(),
    pm = new THREE.PMREMGenerator(r);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.42;
  const camera = new THREE.PerspectiveCamera(24, w / h, 0.1, 60);
  scene.add(new THREE.HemisphereLight('#dfe6ff', '#c98f7a', 0.75));
  const key = new THREE.DirectionalLight('#fff1e2', 2.5);
  key.position.set(-3.2, 4.2, 6);
  key.target.position.set(0, -0.8, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 5;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.025;
  Object.assign(key.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -3.4, near: 1, far: 16 });
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight('#a9b8ff', 2.6);
  rim.position.set(4, 2.5, -3.5);
  scene.add(rim);
  const kick = new THREE.DirectionalLight('#ffd0dc', 0.9);
  kick.position.set(-4, 0.5, -2.5);
  scene.add(kick);
  return {
    renderer: r,
    scene,
    camera,
    canvas: r.domElement,
    /** Frame the figure: `y` is the height looked at, `d` the distance. */
    frame(x, y, d) {
      camera.position.set(x * 0.4, y + 0.12, d);
      camera.lookAt(x, y, 0);
    },
    render() {
      r.render(scene, camera);
    },
  };
}
