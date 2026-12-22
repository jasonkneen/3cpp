import * as T from "three";
import { stage } from "../stage.js";

const { scene, run } = stage({
  fov: 32,
  position: [0, 2.3, 10.5],
  target: [0, 1.15, 0],
  exposure: 0.95,
  bloom: [0.55, 0.7, 1],
  orbit: { minDistance: 6, maxDistance: 15, maxPolarAngle: 1.5 },
  shadows: true,
});

// A photographer's light tent: soft boxes painted into a floating-point
// panorama, which 3cpp filters by roughness for every material.
const W = 512,
  H = 256,
  sky = new Float32Array(W * H * 4);
const boxes = [
  { u: 0.98, v: 0.7, w: 0.07, h: 0.14, c: [15, 13.5, 11.5] },
  { u: 0.5, v: 0.64, w: 0.035, h: 0.2, c: [6, 9, 15] },
  { u: 0.68, v: 0.7, w: 0.09, h: 0.08, c: [11, 9, 8] },
  { u: 0.86, v: 0.6, w: 0.018, h: 0.24, c: [16, 7, 4] },
];
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const v = (y + 0.5) / H,
      i = 4 * (y * W + x),
      up = Math.max(0, v - 0.45);
    const c = [0.05 + up * 0.32, 0.055 + up * 0.36, 0.075 + up * 0.5];
    for (const box of boxes) {
      const du = Math.abs((((x + 0.5) / W - box.u + 1.5) % 1) - 0.5) / box.w,
        dv = Math.abs(v - box.v) / box.h;
      const edge = Math.max(0, Math.min(1, (1 - Math.max(du, dv)) * 9));
      for (let k = 0; k < 3; k++) c[k] += box.c[k] * edge;
    }
    sky.set([...c, 1], i);
  }
const tent = new T.DataTexture(sky, W, H);
tent.mapping = T.EquirectangularReflectionMapping;
tent.needsUpdate = true;
scene.environment = tent;
scene.background = new T.Color(0x0b0d13);
scene.fog = new T.Fog(0x0b0d13, 13, 30);

const key = new T.DirectionalLight(0xfff0dd, 3.4);
key.position.set(-4, 8, 5);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.radius = 3;
key.shadow.normalBias = 0.02;
scene.add(key);

const physical = (o) => new T.MeshPhysicalMaterial(o);
function add(geometry, material, x, y, z, parent = scene) {
  const mesh = new T.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = !material.transmission;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
const floor = add(
  new T.CircleGeometry(40, 96),
  physical({ color: 0x1a1d26, roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
  0, 0, 0,
);
floor.rotation.x = -Math.PI / 2;

// Lit tubes behind the glass give it something to bend.
const tubes = new T.Group();
scene.add(tubes);
["#ff2a10", "#ff6a14", "#ffb45a", "#4cc3ff", "#1a5cff", "#4a22ff"].forEach((c, i) => {
  add(
    new T.CylinderGeometry(0.035, 0.035, 4.6, 20),
    new T.MeshStandardMaterial({ color: 0, emissive: c, emissiveIntensity: 2.6 }),
    (i - 2.5) * 0.78, 2.3, -2.6 - 0.35 * Math.cos((i - 2.5) * 0.6), tubes,
  ).castShadow = false;
});

const knot = add(
  new T.TorusKnotGeometry(0.86, 0.3, 320, 48),
  physical({ transmission: 1, roughness: 0.02, ior: 1.42, thickness: 0.65,
    attenuationColor: 0xbfe6ff, attenuationDistance: 2.4 }),
  0, 1.75, 0,
);
const plinth = physical({ color: 0x24262e, roughness: 0.5, metalness: 0.2 });
add(new T.CylinderGeometry(1.05, 1.1, 0.24, 96), plinth, 0, 0.12, 0);

const ring = [];
const sphere = new T.SphereGeometry(0.56, 96, 64);
[
  // Car paint, soap film, turned brass, frosted glass, velvet, dark chrome.
  { color: 0xb3121d, roughness: 0.42, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.03 },
  { color: 0x15161c, roughness: 0.12, metalness: 0.6, iridescence: 1, iridescenceIOR: 1.7, iridescenceThicknessRange: [100, 460] },
  { color: 0xe0a23c, roughness: 0.3, metalness: 1, anisotropy: 0.85 },
  { transmission: 1, roughness: 0.38, ior: 1.3, thickness: 0.5, attenuationColor: 0x7ee8c4, attenuationDistance: 0.9 },
  { color: 0x2a1450, roughness: 0.95, sheen: 1, sheenColor: 0xb98cff, sheenRoughness: 0.35 },
  { color: 0x9aa3b5, roughness: 0.06, metalness: 1 },
].forEach((o, i) => ring.push(add(sphere, physical(o), 0, 0.56, 0)));

run((t) => {
  knot.rotation.set(t * 0.16, t * 0.27, 0);
  knot.position.y = 1.78 + 0.06 * Math.sin(t * 0.9);
  ring.forEach((ball, i) => {
    const a = (i / ring.length) * 2 * Math.PI + 0.52 + t * 0.12;
    ball.position.set(2.75 * Math.cos(a), 0.56, 2.05 * Math.sin(a));
    ball.rotation.y = -t * 0.4;
  });
});
