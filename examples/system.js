import * as T from "three";
import { globe, radius, selectClimate } from "./planet.js";

// Metres in a fixed solar frame. Physics and rendering both use the same
// nearest-body tangent frame. No load, teleport or velocity reset on handoff.
const bodies = [
  { name: "Aster Vale", center: new T.Vector3() },
  { name: "Terra", center: new T.Vector3(0, 20500, -48000) },
  { name: "Rime", center: new T.Vector3(37500, 14000, -25000) },
];
export function createSystem() {
  const position = new T.Vector3(),
    radial = new T.Vector3();
  const east = globe.east.value,
    up = globe.zenith.value,
    south = globe.south.value;
  const frame = new T.Quaternion(),
    transport = new T.Quaternion();
  const drift = new T.Vector3();
  const sun = new T.Vector3();
  const light = new T.Vector3(-0.51, 0.19, -1).normalize();
  const shifts = bodies.map(() => new T.Vector3());
  let current = 0;
  function local(v, out) {
    return out.set(v.dot(east), v.dot(up), v.dot(south));
  }
  function select(i) {
    current = i;
    selectClimate(i === 1);
    globe.biome.value = i;
    document.querySelector("header strong").textContent = bodies[i].name;
  }
  function sync() {
    local(light, sun);
    bodies.forEach(({ center }, i) =>
      local(drift.subVectors(center, bodies[current].center), shifts[i]),
    );
  }
  function reset() {
    select(0);
    frame.identity();
    sync();
  }
  const right = new T.Vector3(1, 0, 0);
  const axis = new T.Vector3();
  const rotation = new T.Quaternion();
  function steer(turn, pull, height) {
    // The unbanked pilot frame owns both the nose and the direction of
    // travel. Never derive steering from the rolled visual mesh.
    axis.copy(vertical).applyQuaternion(frame);
    const alignment = axis.y;
    const influence =
      (1 - T.MathUtils.smoothstep(height, 400, 2200)) *
      T.MathUtils.smoothstep(Math.abs(alignment), 0.12, 0.6);
    axis
      .multiplyScalar(1 - influence)
      .addScaledVector(vertical, Math.sign(alignment) * influence)
      .normalize();
    frame
      .premultiply(rotation.setFromAxisAngle(axis, turn))
      .multiply(rotation.setFromAxisAngle(right, pull))
      .normalize();
  }
  function move(height, speed, v, dt, landing, bearing) {
    position.copy(bodies[current].center).addScaledVector(up, radius + height);
    drift.set(0, 0, -speed).applyQuaternion(frame);
    drift.y += v;
    if (landing) drift.set(0, v, 0);
    const driftY = drift.y;
    position
      .addScaledVector(east, dt * drift.x)
      .addScaledVector(up, dt * drift.y)
      .addScaledVector(south, dt * drift.z);
    let nearest = current;
    for (let i = 0; i < bodies.length; i++)
      if (
        position.distanceToSquared(bodies[i].center) <
        position.distanceToSquared(bodies[nearest].center)
      )
        nearest = i;
    if (nearest !== current) select(nearest);
    radial.subVectors(position, bodies[current].center);
    const altitude = radial.length() - radius;
    radial.normalize();
    // Cancel only this step's tangent rotation in vacuum. In low flight
    // follow curvature without ever pulling an existing attitude to level.
    local(radial, drift);
    transport.setFromUnitVectors(vertical, drift);
    const inertial = T.MathUtils.smoothstep(altitude, 400, 2200);
    frame
      .premultiply(transport.invert().slerp(identity, 1 - inertial))
      .normalize();
    transport.setFromUnitVectors(up, radial);
    east.applyQuaternion(transport).normalize();
    up.copy(radial);
    south.crossVectors(east, up).normalize();
    east.crossVectors(up, south).normalize();
    if (landing)
      frame.slerp(
        rotation.setFromAxisAngle(vertical, bearing),
        1 - Math.exp(-dt * 3),
      );
    // A tangent Euler step adds a speed-dependent climb. Integrate
    // radial speed exactly in surface flight, retaining the inertial
    // straight-line trajectory in space.
    return altitude + (height + driftY * dt - altitude) * (1 - inertial);
  }
  const vertical = new T.Vector3(0, 1, 0),
    identity = new T.Quaternion();
  return {
    reset,
    steer,
    move,
    sync,
    frame,
    shifts,
    sun,
    get current() {
      return current;
    },
    bodies,
  };
}
