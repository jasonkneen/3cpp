import * as T from "three";
import { createSurfaceContact } from "../../space/src/game/surfaceContact.js";
import {
  createSurfaceTraversal,
  SURFACE_TRAVERSAL_TUNING,
} from "../../space/src/game/surfaceTraversal.js";
import {
  createSurfaceRover,
  SURFACE_ROVER_WHEEL_STATIONS,
} from "../../space/src/models/surfaceRover.js";
import { createSurfaceExplorer } from "../../space/src/models/surfaceExplorer.js";
import { surfaceQuery, addVale, groundHeight } from "./vale.js";

const renderer = new T.WebGLRenderer({ antialias: true });
document.body.append(renderer.domElement);
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(59, 1, 0.08, 500);
const orbit = new T.OrbitControls(camera, renderer.domElement);
orbit.enablePan = false;
orbit.enableDamping = true;
orbit.dampingFactor = 0.22;
orbit.rotateSpeed = 0.65;
orbit.maxDistance = 27;
orbit.maxPolarAngle = Math.PI * 0.535;
const contact = createSurfaceContact({
  surfaceScale: 1,
  stations: SURFACE_ROVER_WHEEL_STATIONS,
  clearanceScale: SURFACE_TRAVERSAL_TUNING.roverClearanceScale,
});
let cameraMode,
  lastYaw = 0,
  roverTravel = 0,
  steer = 0;
function follow(frame, driving) {
  const yaw = Math.atan2(-frame.forward.x, -frame.forward.z);
  const offset = camera.position.clone().sub(orbit.target);
  orbit.target.copy(frame.position);
  orbit.target.y += driving ? 1.12 : 0.98;
  orbit.minDistance = driving ? 4.25 : 1.75;
  const cameraModeChanged = cameraMode !== frame.mode;
  if (cameraModeChanged) {
    orbit.clearMotion();
    offset.set(0, driving ? 2.5 : 1.45, driving ? 10 : 5.4);
    lastYaw = 0;
    cameraMode = frame.mode;
  }
  if (driving || cameraModeChanged)
    offset.applyAxisAngle(new T.Vector3(0, 1, 0), yaw - lastYaw);
  lastYaw = yaw;
  camera.position.copy(orbit.target).add(offset);
  orbit.update();
  const p = camera.position;
  p.y = Math.max(p.y, groundHeight(p.x, p.z) + 0.35);
  camera.lookAt(orbit.target);
}
function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
resize();
addEventListener("resize", resize);
const key = new T.DirectionalLight(0xffebcc, 4);
key.position.set(-5, 7, -3);
const rover = createSurfaceRover({ bake: true }),
  eva = createSurfaceExplorer();
eva.group.name = "survey-explorer";
scene.add(key, new T.AmbientLight(0xc5deff, 1.9), rover.group, eva.group);
const $ = (id) => document.getElementById(id);
const t = createSurfaceTraversal({ surfaceScale: 1 }),
  keys = new Set();
let credits = 0,
  auto = false,
  previous,
  elapsed = 0,
  messageUntil = 0;
function reset() {
  cameraMode = null;
  roverTravel = steer = 0;
  t.reset();
  t.deploy({
    surfaceQuery,
    contact: true,
    shipPosition: new T.Vector3(0, 1, 0),
    shipOrientation: new T.Quaternion(),
  });
  t.surfaceAction({ surfaceQuery });
  credits = 0;
  auto = false;
  messageUntil = 0;
  keys.clear();
}
reset();
const view = t.getView(),
  updateVale = addVale(scene, camera, view);
function press(k) {
  keys.add(k);
  if (k === "r") reset();
  if (k === "c") cameraMode = null;
  if (k === "f") auto = !auto && !!t.getView().activeSurvey;
  else auto = false;
  if (k === "e") {
    const result = t.surfaceAction({ surfaceQuery });
    if (result.reward) credits += result.reward;
    if (!result.ok || result.reward) {
      $("notice").textContent = result.ok
        ? result.label + "  +" + result.reward + " CR"
        : "Move closer to the rover or a sample";
      messageUntil = elapsed + 2;
    }
  }
}
const aliases = {
  arrowup: "w",
  arrowdown: "s",
  arrowleft: "a",
  arrowright: "d",
};
const keyName = (e) => aliases[e.key.toLowerCase()] ?? e.key.toLowerCase();
addEventListener("keydown", (e) => {
  if (
    !e.repeat &&
    !e.metaKey &&
    !e.ctrlKey &&
    ["w", "a", "s", "d", "shift", " ", "r", "c", "e", "f"].includes(keyName(e))
  ) {
    e.preventDefault();
    press(keyName(e));
  }
});
addEventListener("keyup", (e) => keys.delete(keyName(e)));
addEventListener("blur", () => {
  keys.clear();
  auto = false;
});
const buttons = document.querySelectorAll("button");
for (const b of buttons) {
  b.onpointerdown = (e) => {
    b.setPointerCapture(e.pointerId);
    press(b.dataset.key);
  };
  b.onlostpointercapture = () => keys.delete(b.dataset.key);
  b.onclick = (e) => {
    if (e.detail === 0) {
      press(b.dataset.key);
      keys.delete(b.dataset.key);
    }
  };
}
const delta = new T.Vector3(),
  target = new T.Vector3();
function bearing(frame, site) {
  delta.subVectors(site.position, frame.position);
  const f = frame.forward;
  return Math.atan2(delta.z * f.x - delta.x * f.z, delta.dot(f));
}
const walk = new T.Vector3(),
  right = new T.Vector3();
function walkRelativeToCamera(frame, input, dt) {
  const { forward, up, position } = frame;
  walk.subVectors(orbit.target, camera.position);
  walk.y = 0;
  walk.normalize();
  right.set(-walk.z, 0, walk.x);
  walk.multiplyScalar(input.forward).addScaledVector(right, input.turn);
  walk.addScaledVector(up, -walk.dot(up)).normalize();
  const angle = Math.atan2(
    right.crossVectors(forward, walk).dot(up),
    forward.dot(walk),
  );
  const step = Math.max(-dt * 10, Math.min(dt * 10, angle));
  walk.copy(forward).applyAxisAngle(up, step).normalize();
  // Keep the traversal's acceleration and obstacle handling while turning
  // the actor independently of the camera, including a full reversal on S.
  const aligned = Math.max(0, Math.cos(angle - step));
  t.carryEva(position, walk, up, frame.speed * aligned);
  input.turn = 0;
  input.forward = aligned;
}
function tick(dt) {
  const frame = t.getFrame(),
    site = t.getView().activeSurvey;
  const input = {
    forward: Number(keys.has("w")) - Number(keys.has("s")),
    turn: Number(keys.has("d")) - Number(keys.has("a")),
    boost: keys.has("shift"),
    brake: keys.has(" "),
  };
  if (!auto && frame.mode === "eva" && (input.forward || input.turn))
    walkRelativeToCamera(frame, input, dt);
  if (auto && site) {
    const angle = bearing(frame, site),
      d = delta.length(),
      driving = frame.mode === "rover";
    if (d < (driving ? 1.72 : 2.55)) {
      auto = false;
      input.brake = true;
    } else {
      input.turn = Math.max(-1, Math.min(1, angle * 3));
      input.forward =
        !driving && Math.abs(angle) > 0.35 ? 0 : Math.min(1, d / 7);
      input.boost = true;
    }
  }
  const before = frame.travel;
  const next = t.update({ surfaceQuery, dt, input });
  if (next.mode === "rover") {
    roverTravel += next.travel - before;
    steer = next.steering;
  }
}
function hud(frame, driving) {
  $("mode").textContent = frame.mode;
  $("speed").textContent = Math.abs(frame.speed).toFixed(1);
  $("credits").textContent = credits + " credits";
  $("samples").textContent =
    view.surveySites.filter((s) => s.collected).length + " / 2 samples";
  const site = view.activeSurvey;
  if (view.surveysComplete)
    $("notice").textContent =
      "Survey complete  ·  " + credits + " credits  ·  R to replay";
  else if (elapsed >= messageUntil) $("notice").textContent = "";
  for (const b of buttons)
    b.classList.toggle(
      "active",
      b.dataset.key === "f" ? auto : keys.has(b.dataset.key),
    );
  buttons[0].lastChild.textContent = driving ? "Drive" : "Walk";
  buttons[6].textContent =
    "E · " +
    (driving
      ? "Exit"
      : site && frame.position.distanceTo(site.position) <= 3
        ? "Collect"
        : "Board");
  const marker = $("marker");
  marker.hidden = !site;
  if (site) {
    const d = frame.position.distanceTo(site.position);
    target.copy(site.position);
    target.y += 3;
    target
      .applyMatrix4(camera.matrixWorldInverse)
      .applyMatrix4(camera.projectionMatrix);
    const x = target.z > 1 ? -(Math.sign(target.x) || 1) : target.x;
    marker.style.left =
      Math.min(Math.max((innerWidth * (1 + x)) / 2, 86), innerWidth - 86) +
      "px";
    marker.style.top =
      Math.min(
        Math.max((innerHeight * (1 - target.y)) / 2, 150),
        innerHeight * 0.63,
      ) + "px";
    marker.textContent =
      (x < -0.92 ? "‹ " : "") +
      site.kind.toUpperCase() +
      "  ·  " +
      Math.round(d) +
      " m" +
      (x > 0.92 ? " ›" : "");
  }
  view.surveySites.forEach((s, i) => {
    const dot = $("radar").children[i],
      a = bearing(frame, s),
      r = Math.min(45, delta.length() * 0.68);
    dot.hidden = s.collected;
    dot.style.left = 50 + r * Math.sin(a) + "%";
    dot.style.top = 50 - r * Math.cos(a) + "%";
  });
}
renderer.setAnimationLoop((ms) => {
  let dt = Math.min(0.2, (ms - (previous ?? ms)) / 1000);
  previous = ms;
  elapsed += dt;
  while (dt > 0) {
    const step = Math.min(0.025, dt);
    tick(step);
    dt -= step;
  }
  const frame = t.getFrame(),
    driving = frame.mode === "rover";
  t.getView();
  contact.place(
    surfaceQuery,
    view.roverPosition,
    view.roverForward,
    view.roverUp,
    elapsed,
    rover.group,
    0,
    steer,
  );
  rover.update({
    elapsed,
    suspension: contact.suspension,
    groundHeights: contact.supportHeights,
    travel: roverTravel,
    steering: steer,
    speed: driving ? view.speed : 0,
    driving,
    braking: driving && keys.has(" "),
  });
  eva.group.visible = !driving;
  if (!driving) {
    eva.group.position.copy(view.evaPosition).addScaledVector(view.evaUp, -0.1);
    eva.group.quaternion.copy(view.evaOrientation);
    eva.update({
      elapsed,
      moving: frame.moving,
      speed: frame.speed,
      forwardSpeed: view.evaForwardSpeed,
      rightSpeed: view.evaRightSpeed,
    });
  }
  follow(frame, driving);
  updateVale();
  renderer.render(scene, camera);
  hud(frame, driving);
});
