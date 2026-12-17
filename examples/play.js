import { createSystem } from "./system.js";
import { createAtmosphere } from "../../space/src/atmosphere.js";
import { createOrdnance } from "./ordnance.js";
import { controller } from "./controller.js";
import * as T from "three";
import { createShip } from "./ship.js";
import { createFlight } from "./flight.js";
import { home, earth } from "./planet.js";
import { createWalker } from "./boots.js";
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

const system =
  new URLSearchParams(location.search).get("mode") === "flight"
    ? createSystem()
    : null;
const renderer = new T.WebGLRenderer({ antialias: true });
document.body.append(renderer.domElement);
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(59, 1, 0.16, system ? 250000 : 60000);
const composer = system && new T.EffectComposer(renderer);
const dust = system && createAtmosphere();
const antialias = system && new T.ShaderPass(T.FXAAShader);
if (system) {
  document.body.classList.add("system");
  document.title = "Space / Flight";
  document.querySelector("header small").textContent =
    "Flight   /   Local system";
  scene.add(dust.group);
  composer.addPass(new T.RenderPass(scene, camera));
  composer.addPass(
    new T.UnrealBloomPass(
      new T.Vector2(innerWidth, innerHeight),
      0.3,
      0.3,
      0.85,
    ),
  );
  composer.addPass(antialias);
}
function draw() {
  if (!system) return renderer.render(scene, camera);
  dust.update(0, elapsed);
  composer.render();
}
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
  composer?.setSize(innerWidth, innerHeight);
  antialias?.uniforms.resolution.value.set(1 / innerWidth, 1 / innerHeight);
}
resize();
addEventListener("resize", resize);
const key = new T.DirectionalLight(0xffebcc, 4);
key.position.set(-5, 7, -3);
const rover = createSurfaceRover({ bake: true }),
  eva = createSurfaceExplorer();
const walkPose = createWalker(eva, surfaceQuery);
const ship = createShip();
scene.add(ship.group);
const weapons = createOrdnance(scene, ship.group);
eva.group.name = "survey-explorer";
scene.add(
  key,
  new T.HemisphereLight(0xd7eeff, 0xf4a879, 1.35),
  new T.AmbientLight(0xc5deff, 0.8),
  rover.group,
  eva.group,
);
// Submit the traversal meshes before launch so their first GPU upload
// does not block the landing-to-rover handoff.
if (system) {
  const target = new T.WebGLRenderTarget(16, 16);
  camera.position.set(0, 3, 10);
  camera.lookAt(new T.Vector3());
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  target.dispose();
}
const $ = (id) => document.getElementById(id);
const discoveries = new Set();
const t = createSurfaceTraversal({
    surfaceScale: 1,
    hasDiscovery: (id) => discoveries.has(id),
  }),
  keys = new Set();
let credits = 0,
  auto = false,
  previous,
  elapsed = 0,
  messageUntil = 0;
const pad = controller(orbit, press);
const flight = createFlight(ship, camera, orbit, keys, pad.input, system);
function reset() {
  home();
  system?.reset();
  flight.reset();
  discoveries.clear();
  credits = 0;
  deploy();
  if (system) flight.startOrbit();
}
function deploy() {
  orbit.maxDistance = 27;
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
  auto = false;
  messageUntil = 0;
  keys.clear();
}
reset();
const view = t.getView(),
  updateVale = addVale(scene, camera, view, ship.group, renderer, key, system);
function press(k, fromPad = false) {
  if (!fromPad) keys.add(k);
  if (k === "r") reset();
  if (k === "b" && !flight.active) {
    auto = false;
    flight.board();
    return;
  }
  if (flight.active) {
    if (k === "l") flight.land();
    if (k === "n") flight.toggleGear();
    if (k === "c") flight.recenter();
    return;
  }
  if (k === "c") cameraMode = null;
  if (!system && k === "f") auto = !auto && !!t.getView().activeSurvey;
  else auto = false;
  if (k === "e") {
    const result = t.surfaceAction({ surfaceQuery });
    if (result.reward) {
      credits += result.reward;
      discoveries.add(result.siteId);
    }
    if (!result.ok || result.reward) {
      $("notice").textContent = result.ok
        ? result.label + "  +" + result.reward + " CR"
        : "Move closer to the rover or a sample";
      messageUntil = elapsed + 2;
    }
  }
}
const arrowKeys = ["arrowup", "arrowdown", "arrowleft", "arrowright"];
const keyName = (e) => e.key.toLowerCase();
addEventListener("keydown", (e) => {
  if (
    !e.repeat &&
    !e.metaKey &&
    !e.ctrlKey &&
    [
      "w",
      "a",
      "s",
      "d",
      "shift",
      " ",
      "r",
      "c",
      "e",
      "f",
      "b",
      "l",
      "q",
      "x",
      "n",
      "m",
      ...arrowKeys,
    ].includes(keyName(e))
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
  const step = Math.max(-dt * 2.5, Math.min(dt * 2.5, angle));
  walk.copy(forward).applyAxisAngle(up, step).normalize();
  // Keep the traversal's acceleration and obstacle handling while turning
  // the actor independently of the camera, including a full reversal on S.
  const aligned = Math.max(0, Math.cos(angle - step));
  t.carryEva(position, walk, up, frame.speed * aligned);
  const requestedTurn = input.turn;
  input.turn = 0;
  input.forward =
    aligned * Math.min(1, Math.hypot(input.forward, requestedTurn));
}
function tick(dt) {
  const frame = t.getFrame(),
    site = t.getView().activeSurvey;
  const input = {
    forward:
      Number(keys.has("w") || keys.has("arrowup") || keys.has("arrowright")) -
        Number(
          keys.has("s") || keys.has("arrowdown") || keys.has("arrowleft"),
        ) || pad.input.forward,
    turn: Number(keys.has("d")) - Number(keys.has("a")) || pad.input.turn,
    boost: keys.has("shift") || pad.input.boost,
    brake: keys.has("x") || keys.has(" ") || pad.input.brake,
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
  if (system) {
    $("credits").textContent = "Surface";
    $("samples").textContent = "Parked";
    $("notice").textContent = driving
      ? "E · Walk    /    B · Fly"
      : "E · Board rover    /    B · Fly";
    buttons[0].lastChild.textContent = driving ? "Drive" : "Walk";
    buttons[6].textContent = driving ? "E · Exit" : "E · Board";
    return;
  }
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
  pad.poll(dt, flight.active);
  if (pad.input.forward || pad.input.turn || pad.input.brake) auto = false;
  if (document.body.classList.contains("pad"))
    $("pad").textContent = flight.active
      ? `LS Turn / pull up  ·  LB RB Yaw  ·  RS ${pad.input.maneuverMode ? "2 Roll / lift" : "1 Camera"}  ·  R3 Switch  ·  RT / LT Throttle  ·  B Boost  ·  A Fire  ·  X Missile  ·  D-pad down Land`
      : "LS Move   ·   RS Look   ·   A " +
        (t.getView().mode === "rover" ? "Exit" : "Collect / Board") +
        "   ·   X Fly   ·   B Boost";
  if (flight.active) {
    flight.update(dt);
    if (!flight.active) deploy();
  }
  weapons(
    dt,
    flight.active,
    keys.has(" ") || pad.input.fire,
    keys.has("m") || pad.input.missile,
  );
  document.body.classList.toggle("flight", flight.active);
  rover.group.visible = !flight.active;
  eva.group.visible = false;
  if (flight.active) {
    ship.update(elapsed, Math.min(1, 0.28 + flight.speed / 80));
    updateVale(true, flight.landing || flight.settled);
    draw();
    $("marker").hidden = true;
    $("mode").textContent = "Arrow";
    $("speed").textContent = Math.round(flight.speed);
    $("credits").textContent =
      flight.altitude > 1300 ? "Low orbit" : "Altitude";
    $("samples").textContent =
      Math.round(flight.altitude).toLocaleString("en-US") + " m";
    $("notice").textContent = flight.settled
      ? "Touchdown"
      : flight.landing
        ? flight.gear
          ? "Autoland  ·  Gear down"
          : "Autoland  ·  Approach"
        : flight.altitude < 20 && flight.throttle === 0
          ? document.body.classList.contains("pad")
            ? "RT for throttle  ·  Pull back to climb"
            : "Arrow up for throttle  ·  S pitches up"
          : "";
    buttons[0].lastChild.textContent = "Pitch";
    $("instruments").textContent =
      "Throttle " +
      flight.throttle +
      "%   /   Pitch " +
      flight.pitch +
      "°   /   Gear " +
      (flight.gear ? "down" : "up");
    for (const b of buttons)
      b.classList.toggle("active", keys.has(b.dataset.key));
    return;
  }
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
    braking: driving && (keys.has(" ") || pad.input.brake),
  });
  eva.group.visible = !driving;
  if (!driving) walkPose(view, frame, elapsed);
  ship.update(elapsed, 0);
  follow(frame, driving);
  updateVale();
  draw();
  hud(frame, driving);
});

if (earth && !system) {
  document.title = "Space • Terra | 3cpp";
  document.querySelector("header strong").textContent = "Terra";
}
