import * as T from "three";
import { groundHeight } from "./vale.js";
// Short-lived local projectiles for the flight controls test range.
export function createOrdnance(scene, ship) {
  const shots = [];
  let laser = 0,
    missile = 0;
  const spawn = (x, heavy) => {
    let shot = shots.find((s) => !s.mesh.visible && s.heavy === heavy);
    if (!shot) {
      const mesh = new T.Mesh(
        new T.BoxGeometry(
          heavy ? 0.26 : 0.085,
          heavy ? 0.26 : 0.085,
          heavy ? 1.5 : 4,
        ),
        new T.MeshBasicMaterial({ color: heavy ? 0xff9638 : 0x8dffff }),
      );
      scene.add(mesh);
      shot = { mesh, heavy, velocity: new T.Vector3() };
      shots.push(shot);
    }
    const m = shot.mesh;
    m.visible = true;
    m.quaternion.copy(ship.quaternion);
    m.position
      .set(x, -0.22, -4)
      .applyQuaternion(m.quaternion)
      .add(ship.position);
    shot.velocity.set(0, 0, heavy ? -48 : -135).applyQuaternion(m.quaternion);
    shot.life = heavy ? 3 : 1.4;
  };
  return (dt, active, fire, launch) => {
    laser -= dt;
    missile -= dt;
    if (active && fire && laser <= 0) {
      laser = 0.13;
      spawn(-2, false);
      spawn(2, false);
    }
    if (active && launch && missile <= 0) {
      missile = 0.8;
      spawn(0, true);
    }
    for (const shot of shots) {
      if (!shot.mesh.visible) continue;
      const p = shot.mesh.position;
      p.addScaledVector(shot.velocity, dt);
      shot.life -= dt;
      if (!active || shot.life <= 0 || p.y < groundHeight(p.x, p.z))
        shot.mesh.visible = false;
    }
  };
}
