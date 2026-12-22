import * as T from "three";
import { stage } from "../stage.js";

const { scene, camera, renderer, run } = stage({
  fov: 30,
  position: [12.5, 11, 17],
  target: [0, 0.2, 0],
  exposure: 0.62,
  bloom: [0.18, 0.5, 1.6],
  orbit: { minDistance: 10, maxDistance: 34, maxPolarAngle: 1.35 },
  shadows: true,
});
scene.background = new T.Color(0xd9d2c5);
scene.fog = new T.Fog(0xd9d2c5, 30, 62);

const W = 256, H = 128, sky = new Float32Array(W * H * 4);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const v = (y + 0.5) / H, u = (x + 0.5) / W;
    const box = Math.abs(u - 0.3) < 0.09 && Math.abs(v - 0.75) < 0.1 ? 9 : 0;
    const k = 0.35 + 0.75 * Math.max(0, v - 0.4) + box;
    sky.set([k, k * 0.96, k * 0.9, 1], 4 * (y * W + x));
  }
const room = new T.DataTexture(sky, W, H);
room.mapping = T.EquirectangularReflectionMapping;
room.needsUpdate = true;
scene.environment = room;
scene.environmentIntensity = 0.75;

const sun = new T.DirectionalLight(0xfff1dc, 3.4);
sun.position.set(-7, 11, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 34 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.radius = 2.5;
sun.shadow.normalBias = 0.03;
scene.add(sun);

const floor = new T.Mesh(
  new T.PlaneGeometry(160, 160),
  new T.MeshStandardMaterial({ color: 0xcfc6b6, roughness: 0.85 }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -1.6;
floor.receiveShadow = true;
scene.add(floor);

// 21 by 21 tiles, each a spring that hears its four neighbours.
const N = 21, count = N * N, STEP = 0.56;
const tiles = new T.InstancedMesh(
  new T.RoundedBoxGeometry(0.5, 1.7, 0.5, 2, 0.08),
  new T.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.12 }),
  count,
);
tiles.castShadow = tiles.receiveShadow = true;
tiles.frustumCulled = false;
scene.add(tiles);
const height = new Float32Array(count), speed = new Float32Array(count), pull = new Float32Array(count);
const matrix = new T.Matrix4(), colour = new T.Color();
const low = new T.Color(0x0e3f4f), mid = new T.Color(0xd9cbb2), high = new T.Color(0xe0461f);

function push(cx, cz, amount, radius) {
  for (let i = 0; i < count; i++) {
    const dx = (i % N) - cx, dz = Math.floor(i / N) - cz;
    speed[i] += amount * Math.exp(-(dx * dx + dz * dz) / radius);
  }
}
const ray = new T.Raycaster(), pointer = new T.Vector2(), plane = new T.Plane(new T.Vector3(0, 1, 0), 0), hit = new T.Vector3();
let hovering = false;
renderer.domElement.addEventListener("pointermove", (e) => {
  pointer.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
  hovering = true;
});
renderer.domElement.addEventListener("pointerleave", () => (hovering = false));

let next = 0.2, drop = 0, owed = 0;
const drops = [[5, 6], [15, 13], [10, 10], [4, 16], [17, 4], [12, 18]];
const TICK = 1 / 120;
function tick() {
  for (let i = 0; i < count; i++) {
    const x = i % N, z = Math.floor(i / N), h = height[i];
    // A missing neighbour mirrors this tile, so ripples bounce off the edge.
    const around =
      (x ? height[i - 1] : h) + (x < N - 1 ? height[i + 1] : h) + (z ? height[i - N] : h) + (z < N - 1 ? height[i + N] : h);
    pull[i] = 34 * (around - 4 * h) - 1.6 * h - 0.42 * speed[i];
  }
  for (let i = 0; i < count; i++) {
    speed[i] += pull[i] * TICK;
    height[i] += speed[i] * TICK;
  }
}
run((t, dt) => {
  if (t > next) {
    const [x, z] = drops[drop++ % drops.length];
    push(x, z, drop % 2 ? 15 : -13, 7);
    next = t + 2.4;
  }
  if (hovering) {
    ray.setFromCamera(pointer, camera);
    if (ray.ray.intersectPlane(plane, hit))
      push(hit.x / STEP + (N - 1) / 2, hit.z / STEP + (N - 1) / 2, -34 * dt, 3);
  }
  for (owed += dt; owed >= TICK; owed -= TICK) tick();
  for (let i = 0; i < count; i++) {
    const h = Math.max(-0.75, Math.min(1.5, height[i]));
    tiles.setMatrixAt(i, matrix.makeTranslation(((i % N) - (N - 1) / 2) * STEP, h - 0.7, (Math.floor(i / N) - (N - 1) / 2) * STEP));
    const k = Math.min(1, Math.abs(h) * 1.7);
    tiles.setColorAt(i, colour.copy(mid).lerp(h > 0 ? high : low, k));
  }
  tiles.instanceMatrix.needsUpdate = true;
  tiles.instanceColor.needsUpdate = true;
});
