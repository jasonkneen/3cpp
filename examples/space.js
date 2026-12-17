import * as THREE from "three";
import { createSurfaceRover } from "../../space/src/models/surfaceRover.js";

const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
renderer.setSize(960, 640, false);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0c162a);
const camera = new THREE.PerspectiveCamera(34, 1.5, 0.1, 100);
camera.position.set(7.6, 5, -8.4);
camera.lookAt(0, 1.55, 0);
const key = new THREE.DirectionalLight(0xffedd6, 3.8);
key.position.set(4, 7, -5);
scene.add(key, new THREE.AmbientLight(0xc5deff, 1.8));
const rover = createSurfaceRover({ bake: true });
scene.add(rover.group);
const platform = new THREE.Mesh(
  new THREE.CylinderGeometry(4, 4.1, 0.22, 96),
  new THREE.MeshStandardMaterial({ color: 0x334660 }),
);
platform.position.y = -0.115;
scene.add(platform);
const edge = new THREE.Mesh(
  new THREE.TorusGeometry(3.9, 0.018, 8, 128),
  new THREE.MeshBasicMaterial({ color: 0x64e2ff }),
);
edge.rotation.x = Math.PI / 2;
scene.add(edge);
function draw(ms) {
  const elapsed = ms / 1000;
  rover.group.rotation.y = elapsed * 0.21;
  rover.update({
    elapsed,
    travel: elapsed * 1.4,
    speed: 1.4,
    steering: 0.26 * Math.sin(elapsed),
    braking: Math.cos(elapsed) < 0,
  });
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(draw);
// Fixed pose for testing live lamp uniforms independently of wheel motion.
function rear(braking, reverse) {
  camera.position.set(0, 1.7, 7.8);
  camera.lookAt(0, 1.3, 0);
  rover.group.rotation.y = 0;
  rover.update({
    braking,
    speed: reverse ? -1 : 0,
    travel: 0,
    elapsed: 0,
    steering: 0,
  });
  renderer.render(scene, camera);
}
globalThis.demo = { renderer, scene, camera, draw, rover, rear };
