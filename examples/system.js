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
  function move(height, yaw, speed, v, dt, landing) {
    position.copy(bodies[current].center).addScaledVector(up, radius + height);
    drift
      .set(-Math.sin(yaw) * speed, v, -Math.cos(yaw) * speed)
      .applyQuaternion(frame);
    if (landing) drift.set(0, v, 0);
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
    // Keep the pilot and camera inertial in vacuum. Ease into the local
    // horizon together through the upper atmosphere, independent of roll.
    local(radial, drift);
    transport.setFromUnitVectors(vertical, drift);
    frame.premultiply(transport.invert()).normalize();
    transport.setFromUnitVectors(up, radial);
    east.applyQuaternion(transport).normalize();
    up.copy(radial);
    south.crossVectors(east, up).normalize();
    east.crossVectors(up, south).normalize();
    if (landing) frame.slerp(identity, 1 - Math.exp(-dt * 3));
    else if (altitude < 300) frame.identity();
    else if (altitude < 1800)
      frame.slerp(
        identity,
        1 -
          Math.exp(-dt * 5 * (1 - T.MathUtils.smoothstep(altitude, 300, 1800))),
      );
    return altitude;
  }
  const vertical = new T.Vector3(0, 1, 0),
    identity = new T.Quaternion();
  return {
    reset,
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
