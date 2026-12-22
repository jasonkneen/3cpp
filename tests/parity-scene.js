import * as THREE from "three";
const renderer = new THREE.WebGLRenderer({
  antialias: false,
  preserveDrawingBuffer: true,
});
renderer.setSize(960, 640, false);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene(),
  camera = new THREE.PerspectiveCamera(42, 1.5, 0.1, 100);
camera.position.z = 10;
scene.background = new THREE.Color(0x080f25);
const sun = new THREE.DirectionalLight(0xfff4dd, 3.4);
sun.position.set(-3, 5, 4);
scene.add(sun, new THREE.AmbientLight(0xc2dcff, 1.45));
const system = new THREE.Group();
scene.add(system);
const knot = new THREE.Mesh(
  new THREE.TorusKnotGeometry(1.32, 0.43, 300, 36),
  new THREE.MeshStandardMaterial({
    color: 0x29e2d8,
    roughness: 0.52,
    metalness: 0.32,
  }),
);
system.add(knot);
const gold = new THREE.MeshBasicMaterial({ color: 0xffc560 });
const sphere = new THREE.SphereGeometry(1, 32, 20);
const orbits = [];
for (let i = 0; i < 3; i++) {
  const orbit = new THREE.Group();
  system.add(orbit);
  orbits.push(orbit);
  orbit.rotation.x = 1.05;
  orbit.rotation.order = "ZXY";
  orbit.rotation.z = (i * Math.PI) / 3;
  const r = 3.22;
  orbit.add(new THREE.Mesh(new THREE.TorusGeometry(r, 0.012, 8, 192), gold));
  const ball = new THREE.Mesh(
    sphere,
    new THREE.MeshStandardMaterial({
      color: [0xff5740, 0xffb72e, 0xfef7dd][i],
    }),
  );
  ball.scale.setScalar(0.28);
  orbit.add(ball);
}
let seed = 113;
function rand() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
const stars = new THREE.BufferGeometry();
const xyz = [];
for (let i = 0; i < 900; i++)
  xyz.push(rand() * 22 - 11, rand() * 16 - 8, -6 - rand() * 4);
stars.setAttribute("position", new THREE.Float32BufferAttribute(xyz, 3));
scene.add(
  new THREE.Points(
    stars,
    new THREE.PointsMaterial({
      size: 1,
      sizeAttenuation: false,
      color: 0x94b0e3,
    }),
  ),
);
function draw(ms) {
  const t = ms * 0.0004;
  knot.rotation.set(0.25 + t, t, 0.18 + t * 0.3);
  orbits.forEach((o, i) => {
    const phase = t * (1 + i * 0.2) + i * 2.4 + 0.5;
    o.children[1].position.set(
      3.22 * Math.cos(phase),
      3.22 * Math.sin(phase),
      0,
    );
  });
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(draw);
globalThis.demo = { draw, renderer, scene, camera };
