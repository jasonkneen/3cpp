import * as T from "three";
import {
  createCoordinatedTurn,
  createManeuverCamera,
} from "../../space/src/game/flightManeuvers.js";
import { advance, radius, height as elevation } from "./planet.js";
import { groundHeight } from "./vale.js";
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const up = new T.Vector3(0, 1, 0),
  right = new T.Vector3(1, 0, 0),
  back = new T.Vector3(0, 0, 1);

// Flight uses Space's pilot inputs. Throttle persists after key-up and pitch
// directs thrust relative to the local horizon. At idle the vertical jets
// follow stick input so the pilot can climb or descend from a hover.
export function createFlight(ship, camera, orbit, keys, pad) {
  const craft = ship.group,
    offset = new T.Vector3();
  let yaw = 0,
    height = 0,
    speed = 0,
    v = 0,
    landing = false,
    active = false;
  const turns = createCoordinatedTurn(),
    chase = createManeuverCamera();
  const rest = new T.Vector3(0, 5.25, 21),
    boom = new T.Camera(),
    target = new T.Vector3(),
    axisX = new T.Vector3(),
    axisY = new T.Vector3(),
    axisZ = new T.Vector3(),
    basis = new T.Matrix4();
  let maneuver;
  let launching = false,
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
    // Orbit input operates in the chase frame, independent of the rendered pose.
    orbit.object = boom;
    orbit.target.set(0, 0, 0);
    orbit.minDistance = 15;
    orbit.maxDistance = 55;
    boom.position.copy(rest);
    chase.reset(craft.quaternion, Math.hypot(speed, v));
    maneuver = chase.update(0);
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
    speed = v = roll = throttle = pitch = 0;
    turns.reset();
    recenter();
  }
  function park() {
    active = false;
    orbit.object = camera;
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
    const levelTurn =
      !landing && !launching && rise === 0 && (turn !== 0 || pad.trim !== 0);
    const twist = Number(keys.has("e")) - Number(keys.has("q")) + pad.roll;
    const boost = keys.has("shift") || pad.boost;
    const stop = keys.has("x");
    const alt = Math.max(0, height - groundHeight(-10, -14));
    const rates = turns.update(
      dt,
      landing ? {} : { pitch: rise, yaw: turn, roll: twist, yawTrim: pad.trim },
    );
    if (landing) {
      throttle = 0;
      pitch *= Math.exp(-dt * 5);
      roll *= Math.exp(-dt * 5);
    } else {
      throttle = stop ? 0 : clamp(throttle + change * dt * 0.65, 0, 1);
      pitch = clamp(pitch + rates.pitch * dt, -1.45, 1.45);
      // Hold altitude as soon as the pilot steers sideways. Ease the nose
      // back separately so a previous climb cannot feed thrust into the turn.
      if (levelTurn) {
        pitch *= Math.exp(-dt * 8);
        if (Math.abs(pitch) < 0.001) pitch = 0;
      }
      roll += rates.roll * dt;
      roll = Math.atan2(Math.sin(roll), Math.cos(roll));
      yaw += dt * rates.yaw;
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
    if (alt >= 14 || landing || stop || rise < 0) launching = false;
    const reposition =
      landing && alt < 300 && (!approach || approach.distance > 0);
    const verticalThrust =
      wanted * Math.sin(pitch) +
      (stop ? 0 : clamp(rise, -1, 1) * 12 * (1 - clamp(wanted / 16, 0, 1)));
    const vertical = reposition
      ? clamp((35 - alt) * 2, -40, 22)
      : landing
        ? -Math.min(2400, 2 + alt * 0.72)
        : launching
          ? Math.max(10, verticalThrust)
          : verticalThrust;
    if (levelTurn) v = 0;
    else v += (vertical - v) * (1 - Math.exp(-dt * 6));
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
    craft.position.set(-10, height, -14);
    craft.quaternion
      .setFromAxisAngle(up, yaw)
      .multiply(new T.Quaternion().setFromAxisAngle(right, pitch))
      .multiply(new T.Quaternion().setFromAxisAngle(back, roll));
    maneuver = chase.update(dt, {
      shipOrientation: craft.quaternion,
      speed: Math.hypot(speed, v),
      pitch: landing ? 0 : rise,
      yaw: landing ? 0 : turn,
    });
  }
  function follow() {
    orbit.update();
    const { orientation, lookOffset } = maneuver;
    // Space's rest anchor (6 back, 1.5 up) scaled for this 12 m Arrow.
    const scale = 3.5;
    offset
      .copy(boom.position)
      .addScaledVector(maneuver.offset, scale)
      .applyQuaternion(orientation);
    camera.position.copy(craft.position).add(offset);
    const p = camera.position;
    // Lift the boom enough to clear the whole sight line over a crest.
    const origin = craft.position;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const floor = groundHeight(
        origin.x + t * offset.x,
        origin.z + t * offset.z,
      );
      p.y = Math.max(p.y, origin.y + (floor + 1 - origin.y) / t);
    }
    const manual = T.MathUtils.smoothstep(boom.position.distanceTo(rest), 0, 9);
    // Bound the framing offset in screen angle even when terrain lifts
    // the camera or braking shortens the boom.
    target
      .set(lookOffset.x, 1.4 + lookOffset.y, 0)
      .multiplyScalar((p.distanceTo(origin) * (1 - manual)) / 15)
      .applyQuaternion(orientation)
      .add(origin);
    axisZ.subVectors(p, target).normalize();
    axisY.copy(up).applyQuaternion(orientation);
    if (Math.abs(axisY.dot(axisZ)) > 0.9999)
      axisY.copy(back).applyQuaternion(orientation);
    axisX.crossVectors(axisY, axisZ).normalize();
    axisY.crossVectors(axisZ, axisX).normalize();
    camera.quaternion.setFromRotationMatrix(
      basis.makeBasis(axisX, axisY, axisZ),
    );
  }
  function update(dt) {
    if (settle > 0) {
      settle = Math.max(0, settle - dt);
      return;
    }
    while (dt > 1e-6 && active) {
      const d = Math.min(0.025, dt);
      step(d);
      dt -= d;
    }
    if (active) follow();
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
