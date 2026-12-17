import * as T from "three";
import { advance, radius, height as elevation } from "./planet.js";
import { groundHeight } from "./vale.js";
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const up = new T.Vector3(0, 1, 0),
  right = new T.Vector3(1, 0, 0),
  back = new T.Vector3(0, 0, 1);

// Flight uses Space's pilot inputs. Throttle persists after key-up and pitch
// directs thrust relative to the local horizon. Only takeoff and landing
// use vertical jets independently of the thrust vector.
export function createFlight(ship, camera, orbit, keys, pad) {
  const craft = ship.group,
    offset = new T.Vector3();
  let yaw = 0,
    height = 0,
    speed = 0,
    v = 0,
    bank = 0,
    landing = false,
    active = false;
  let lastTilt = 0,
    launching = false,
    pitch = 0,
    roll = 0,
    throttle = 0,
    gearOverride = null,
    gear = true;
  let settle = 0,
    approach = null;
  // Search for a patch that fits both the undercarriage and the rover.
  // Only the approach vector moves the planet, never the candidate probes.
  function landingZone() {
    let best = Infinity,
      choice;
    for (let i = 0; i < 1300; i++) {
      const distance = 7 * Math.sqrt(i),
        angle = i * 2.39996323;
      const x = -Math.sin(angle) * distance,
        z = -Math.cos(angle) * distance;
      const gear = elevation(x - 10, z - 14),
        rover = elevation(x, z - 3);
      let span = 0;
      for (const sign of [-1, 1]) {
        for (const dx of [-1, 1]) {
          span = Math.max(
            span,
            Math.abs(elevation(x - 10 + dx * 2, z - 14 + sign * 3) - gear),
            Math.abs(elevation(x + dx * 2, z - 3 + sign * 2) - rover),
          );
        }
      }
      const score = span + distance * 0.00085;
      if (score < best) {
        best = score;
        choice = { distance, angle };
      }
      if (best < 0.16) break;
    }
    return choice;
  }
  function recenter() {
    orbit.clearMotion();
    orbit.target.copy(craft.position);
    orbit.minDistance = 10;
    orbit.maxDistance = 55;
    offset.set(0, 5, 21).applyAxisAngle(up, yaw);
    camera.position.copy(orbit.target).add(offset);
    lastTilt = 0;
  }
  function board() {
    ship.liftoff();
    settle = 0;
    approach = null;
    active = true;
    landing = false;
    launching = true;
    gearOverride = null;
    height = craft.position.y;
    speed = v = bank = roll = throttle = pitch = 0;
    recenter();
  }
  function park() {
    active = false;
    landing = false;
    launching = false;
    gear = true;
    ship.setLandingGear(true);
    craft.rotation.set(0, yaw, 0);
    ship.place(-10, -14, groundHeight);
  }
  function reset() {
    yaw = 0;
    settle = 0;
    approach = null;
    park();
    ship.touchdown(false);
  }
  function step(dt) {
    const change =
      Number(keys.has("arrowup") || keys.has("arrowright")) -
      Number(keys.has("arrowdown") || keys.has("arrowleft")) +
      pad.throttle;
    const turn = Number(keys.has("d")) - Number(keys.has("a")) + pad.turn;
    const rise = Number(keys.has("s")) - Number(keys.has("w")) + pad.pitch;
    const twist = Number(keys.has("e")) - Number(keys.has("q")) + pad.roll;
    const boost = keys.has("shift") || pad.boost;
    const stop = keys.has("x");
    const alt = Math.max(0, height - groundHeight(-10, -14));
    if (landing) {
      throttle = 0;
      pitch *= Math.exp(-dt * 5);
      roll *= Math.exp(-dt * 5);
    } else {
      throttle = stop ? 0 : clamp(throttle + change * dt * 0.65, 0, 1);
      pitch = clamp(pitch + rise * dt * 1.16, -1.45, 1.45);
      roll -= twist * dt * 2.2;
      roll = Math.atan2(Math.sin(roll), Math.cos(roll));
      yaw -= dt * (turn * 1.32 + pad.trim * 0.52);
    }
    const cruise = Math.min(2000, 36 + alt * 0.65);
    const wanted = landing || stop ? 0 : (boost ? 1.85 : throttle) * cruise;
    speed +=
      (wanted * Math.cos(pitch) - speed) * (1 - Math.exp(-dt * (stop ? 6 : 3)));
    advance(yaw, (speed * dt * radius) / (radius + height));
    if (landing && alt < 300 && Math.abs(speed) < 2) {
      approach ??= landingZone();
      const distance = Math.min(
        approach.distance,
        dt * Math.min(65, 8 + approach.distance * 2),
      );
      advance(approach.angle, distance);
      approach.distance -= distance;
    }
    const floor = groundHeight(-10, -14);
    if (alt >= 14 || landing || stop) launching = false;
    const reposition =
      landing && alt < 300 && (!approach || approach.distance > 0);
    const vertical = reposition
      ? clamp((35 - alt) * 2, -40, 22)
      : landing
        ? -Math.min(2400, 2 + alt * 0.72)
        : launching
          ? Math.max(10, wanted * Math.sin(pitch))
          : wanted * Math.sin(pitch);
    v += (vertical - v) * (1 - Math.exp(-dt * 6));
    height = clamp(
      height + dt * v,
      floor + (landing ? 0 : launching ? 2 : 4),
      16500,
    );
    if (
      (height === 16500 && v > 0) ||
      (!landing && height - floor <= 4 && v < 0)
    )
      v = 0;
    gear = landing || (gearOverride ?? alt < 12);
    ship.setLandingGear(gear);
    if (landing && approach && !reposition && height - floor < 9) {
      craft.rotation.set(0, yaw, 0);
      const gearY = ship.place(-10, -14, groundHeight);
      height = Math.max(gearY, height);
      if (height <= gearY + 0.03) {
        park();
        ship.touchdown();
        settle = 1.25;
        return;
      }
    }
    bank += ((landing ? 0 : -turn * 0.34) - bank) * (1 - Math.exp(-dt * 5));
    craft.position.set(-10, height, -14);
    craft.quaternion
      .setFromAxisAngle(up, yaw)
      .multiply(new T.Quaternion().setFromAxisAngle(right, pitch))
      .multiply(new T.Quaternion().setFromAxisAngle(back, bank + roll));
  }
  function follow(previousYaw) {
    offset.subVectors(camera.position, orbit.target);
    orbit.target.copy(craft.position);
    offset.applyAxisAngle(up, yaw - previousYaw);
    const tilt = Math.min(
      1.26,
      Math.acos(radius / (radius + Math.max(0, height))) * 0.94,
    );
    const side = new T.Vector3(offset.z, 0, -offset.x).normalize();
    offset.applyAxisAngle(side, lastTilt - tilt);
    lastTilt = tilt;
    camera.position.copy(orbit.target).add(offset);
    orbit.update();
    const p = camera.position;
    p.y = Math.max(p.y, groundHeight(p.x, p.z) + 1);
    camera.lookAt(orbit.target);
  }
  function update(dt) {
    if (settle > 0) {
      settle = Math.max(0, settle - dt);
      return;
    }
    const initial = yaw;
    while (dt > 1e-6 && active) {
      const d = Math.min(0.025, dt);
      step(d);
      dt -= d;
    }
    if (active) follow(initial);
  }
  return {
    reset,
    board,
    recenter,
    update,
    get active() {
      return active || settle > 0;
    },
    get settled() {
      return settle > 0;
    },
    get landing() {
      return landing;
    },
    land() {
      if (settle) return;
      approach = null;
      landing = !landing;
      launching = false;
      gearOverride = null;
    },
    toggleGear() {
      if (!landing) gearOverride = !gear;
    },
    get altitude() {
      if (settle) return 0;
      return Math.max(0, height - groundHeight(-10, -14));
    },
    get speed() {
      if (settle) return 0;
      return Math.hypot(speed, v);
    },
    get throttle() {
      return Math.round(throttle * 100);
    },
    get pitch() {
      return Math.round((pitch * 180) / Math.PI);
    },
    get gear() {
      return gear;
    },
  };
}
