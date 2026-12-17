import * as T from "three";
import { createManeuverCamera } from "../../space/src/game/flightManeuvers.js";
import { advance, radius, seaLevel, height as elevation } from "./planet.js";
import { groundHeight } from "./vale.js";
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const up = new T.Vector3(0, 1, 0),
  right = new T.Vector3(1, 0, 0),
  back = new T.Vector3(0, 0, 1);

// Flight uses Space's pilot inputs. Throttle persists after key-up and pitch
// directs thrust relative to the local horizon. At idle the vertical jets
// follow stick input so the pilot can climb or descend from a hover.
export function createFlight(ship, camera, orbit, keys, pad, system) {
  const craft = ship.group,
    offset = new T.Vector3();
  let yaw = 0,
    height = 0,
    speed = 0,
    v = 0,
    landing = false,
    active = false;
  const chase = createManeuverCamera();
  const rest = new T.Vector3(0, 5.25, 21),
    boom = new T.Camera(),
    target = new T.Vector3(),
    axisX = new T.Vector3(),
    axisY = new T.Vector3(),
    axisZ = new T.Vector3(),
    basis = new T.Matrix4();
  // Pitch and steering are horizon-relative, even halfway through a barrel roll.
  const heading = new T.Quaternion();
  const tilt = new T.Quaternion();
  const nose = new T.Vector3();
  let chaseLag = 0,
    cameraLift = 0;
  function horizon(angle = pitch) {
    if (system)
      return heading
        .copy(system.frame)
        .multiply(tilt.setFromAxisAngle(right, angle - pitch));
    heading
      .setFromAxisAngle(up, yaw)
      .multiply(tilt.setFromAxisAngle(right, angle));
    return heading;
  }
  let maneuver,
    cameraPitch = 0,
    steering = false;
  let launching = false,
    pitch = 0,
    roll = 0,
    bank = 0,
    throttle = 0,
    gearInhibited = false,
    stoppedFor = 0,
    gear = true;
  let settle = 0,
    approach = null;
  // Search for a patch that fits both the undercarriage and the rover.
  // Only the approach vector moves the planet, never the candidate probes.
  function landingZone() {
    let best = Infinity,
      choice;
    for (let i = 0; i < (system ? 2900 : 1300); i++) {
      const distance =
          i < 1300 ? 7 * Math.sqrt(i) : 252 + (i - 1300) ** 2 * 0.006,
        angle = i * 2.39996323;
      if (distance * 0.00085 >= best) break;
      const chord = radius * Math.sin(distance / radius);
      const x = -Math.sin(angle) * chord,
        z = -Math.cos(angle) * chord;
      // Over open ocean, fly to the nearest dry region first and then
      // evaluate the actual feet in the new tangent frame.
      if (distance > 250) {
        const bed =
          elevation(x, z) + radius * (1 - Math.cos(distance / radius));
        if (bed < seaLevel + 14) continue;
        return choice ?? { distance, angle, survey: true };
      }
      const gear = elevation(x - 10, z - 14),
        rover = elevation(x, z - 3);
      if (system) {
        // Height includes curvature. Reject the ocean even far from the origin.
        const sea = seaLevel + radius * (Math.cos(distance / radius) - 1);
        if (Math.min(gear, rover, elevation(x, z)) < sea + 5) continue;
      }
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
    cameraLift = chaseLag = 0;
    orbit.clearMotion();
    // Orbit input operates in the chase frame, independent of the rendered pose.
    orbit.object = boom;
    orbit.target.set(0, 0, 0);
    orbit.minDistance = 15;
    orbit.maxDistance = 55;
    boom.position.copy(rest);
    cameraPitch = clamp(pitch, -1.1, 1.1);
    chase.reset(horizon(cameraPitch), Math.hypot(speed, v));
    maneuver = chase.update(0);
  }
  function board() {
    if (system) system.frame.setFromAxisAngle(up, yaw);
    ship.liftoff();
    gear = false;
    ship.setLandingGear(false);
    settle = 0;
    approach = null;
    active = true;
    landing = false;
    launching = true;
    gearInhibited = false;
    stoppedFor = 0;
    height = craft.position.y;
    speed = v = bank = roll = throttle = pitch = 0;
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
    // The stick always wins over a held bumper, even at partial deflection.
    const turn = Number(keys.has("d")) - Number(keys.has("a")) || pad.turn;
    const flatYaw = turn ? 0 : pad.yaw;
    const rise = Number(keys.has("s")) - Number(keys.has("w")) + pad.pitch;
    // A deliberate pitch command returns control immediately, including in orbit.
    if (landing && rise !== 0) {
      landing = false;
      approach = null;
      stoppedFor = 0;
    }
    steering = !landing && (turn !== 0 || flatYaw !== 0);
    // Bank is separate from pilot roll. Use the commanded bank for the
    // turn rate so reversing the stick never steers in the old direction.
    const targetBank = landing ? 0 : (-turn * Math.PI) / 4;
    bank += (targetBank - bank) * (1 - Math.exp(-7 * dt));
    const levelTurn = !landing && !launching && rise === 0 && steering;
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
      // A positive gamepad Y always means pull up in the local horizon frame.
      const pitchStep = clamp(rise, -1, 1) * 1.55 * dt;
      const turnStep = (Math.tan(targetBank) - flatYaw) * 1.1 * dt;
      if (system) {
        system.steer(turnStep, pitchStep, height);
        chaseLag = clamp(chaseLag - pitchStep, -0.44, 0.44);
      } else {
        pitch = clamp(pitch + pitchStep, -1.45, 1.45);
        yaw += turnStep;
      }
      roll -= clamp(twist, -1, 1) * 2.4 * dt;
      roll = Math.atan2(Math.sin(roll), Math.cos(roll));
    }
    const cruise = Math.min(2000, 36 + alt * 0.65);
    const wanted = landing || stop ? 0 : (boost ? 1.85 : throttle) * cruise;
    speed +=
      (wanted * (system ? 1 : Math.cos(pitch)) - speed) *
      (1 - Math.exp(-dt * (stop ? 6 : 3)));
    if (!system) advance(yaw, (speed * dt * radius) / (radius + height));
    if (landing && alt < 300 && Math.abs(speed) < 2) {
      approach ??= landingZone();
      if (!approach) {
        landing = false;
        v = 0;
        return;
      }
      const distance = Math.min(
        approach.distance,
        dt *
          Math.min(
            system ? (approach.survey ? 640 : 125) : 65,
            8 + approach.distance * 2,
          ),
      );
      advance(approach.angle, distance);
      approach.distance -= distance;
      if (
        system &&
        !approach.distance &&
        (approach.survey ||
          Math.min(elevation(-10, -14), elevation(0, 0)) < seaLevel + 2)
      )
        approach = null;
    }

    if (alt >= 14 || landing || stop || rise < 0 || pad.lift < 0)
      launching = false;
    const reposition =
      landing && alt < 300 && (!approach || approach.distance > 0);
    const verticalThrust =
      (system ? 0 : wanted * Math.sin(pitch)) +
      (stop ? 0 : clamp(rise, -1, 1) * 12 * (1 - clamp(wanted / 16, 0, 1)));
    const vertical = reposition
      ? clamp(((approach?.distance > 350 ? 200 : 35) - alt) * 2, -40, 80)
      : landing
        ? gear && stoppedFor >= 1.3
          ? -Math.min(2.5, 0.65 + alt * 0.3)
          : clamp((7 - alt) * 0.85, -2400, 6)
        : launching
          ? Math.max(10, verticalThrust)
          : verticalThrust;
    if (!system && levelTurn && !pad.lift) v = 0;
    else if (pad.lift && !landing)
      v +=
        ((levelTurn ? 0 : verticalThrust) + pad.lift * 24 - v) *
        (1 - Math.exp(-dt * 6));
    else v += (vertical - v) * (1 - Math.exp(-dt * 6));
    const next = system
      ? system.move(height, speed, v, dt, landing, yaw)
      : height + dt * v;
    if (system) {
      nose.set(0, 0, -1).applyQuaternion(system.frame);
      pitch = Math.asin(clamp(nose.y, -1, 1));
      chaseLag *= Math.exp(-4 * dt);
    }
    const floor = groundHeight(-10, -14);
    height = clamp(
      next,
      floor + (reposition && system ? 8 : landing ? 0 : launching ? 2 : 4),
      system ? Infinity : 16500,
    );
    if (
      (!system && height === 16500 && v > 0) ||
      (!landing && height - floor <= 4 && v < 0)
    )
      v = 0;
    // Wait for a real hover. Autoland brakes at seven metres, then waits
    // for the one-second extension before commanding the final descent.
    const finalDescent = landing && gear && !reposition;
    const stopped =
      !launching &&
      !reposition &&
      height - floor <= 10 &&
      Math.abs(speed) < 0.25 &&
      (Math.abs(v) < 0.25 || finalDescent);
    stoppedFor = stopped ? stoppedFor + dt : 0;
    if (!stopped) gearInhibited = false;
    gear = !gearInhibited && stoppedFor >= 0.3;
    ship.setLandingGear(gear);
    if (
      landing &&
      gear &&
      stoppedFor >= 1.3 &&
      approach &&
      !reposition &&
      height - floor < 9
    ) {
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
      .copy(horizon())
      .multiply(new T.Quaternion().setFromAxisAngle(back, roll + bank));
    // Track heading exactly. Pitch alone has chase lag. The boom cannot
    // cross the vertical on a steep dive and reverse the screen axes.
    cameraPitch +=
      (clamp(pitch, -1.1, 1.1) - cameraPitch) * (1 - Math.exp(-3 * dt));
    maneuver = chase.update(dt, {
      speed: Math.hypot(speed, v),
      pitch: landing ? 0 : rise,
      yaw: 0,
    });
  }
  function follow(dt = 0) {
    orbit.update();
    if (
      !system &&
      steering &&
      boom.position.z < boom.position.length() * 0.65
    ) {
      orbit.clearMotion();
      boom.position.copy(rest);
    }
    const orientation = horizon(system ? pitch + chaseLag : cameraPitch);
    const { lookOffset } = maneuver;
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
    const freeY = p.y;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const floor = groundHeight(
        origin.x + t * offset.x,
        origin.z + t * offset.z,
      );
      p.y = Math.max(p.y, origin.y + (floor + 1 - origin.y) / t);
    }
    if (system) {
      // Keep hard clearance going up, ease off a crest on the way down.
      cameraLift = Math.max(p.y - freeY, cameraLift * Math.exp(-dt * 6));
      p.y = freeY + cameraLift;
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
    const frameTime = dt;
    while (dt > 1e-6 && active) {
      const d = Math.min(0.025, dt);
      step(d);
      dt -= d;
    }
    if (active) follow(frameTime);
  }
  return {
    reset,
    startOrbit() {
      board();
      ship.stowGear();
      height = 4900;
      launching = false;
      craft.position.y = height;
      follow();
    },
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
      if (system && landing) {
        // Level for touchdown around the pilot’s current bearing.
        nose.set(0, 0, -1).applyQuaternion(system.frame);
        if (Math.hypot(nose.x, nose.z) > 0.001)
          yaw = Math.atan2(-nose.x, -nose.z);
        else {
          axisX.copy(right).applyQuaternion(system.frame);
          yaw = Math.atan2(-axisX.z, axisX.x);
        }
      }
      launching = false;
      gearInhibited = false;
      stoppedFor = 0;
    },
    toggleGear() {
      if (!landing && stoppedFor >= 0.3) gearInhibited = !gearInhibited;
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
