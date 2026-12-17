import {
  createGameMissileVisual,
  createMissileTrail,
  updateMissileTrail,
  projectileGeometry,
  projectileGlowGeometry,
  projectileMaterials,
  projectileGlowMaterials,
} from "../../space/src/models/weaponVisuals.js";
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
      const mesh = new T.Group();
      const visual = heavy
        ? createGameMissileVisual().group
        : new T.Mesh(projectileGeometry, projectileMaterials.pulse[0]);
      if (!heavy) {
        visual.name = "pulse-bolt";
        visual.add(
          new T.Mesh(projectileGlowGeometry, projectileGlowMaterials.pulse),
        );
      }
      visual.rotation.x = -Math.PI / 2;
      mesh.add(visual);
      scene.add(mesh);
      shot = {
        mesh,
        heavy,
        velocity: new T.Vector3(),
        visualScale: 1,
        ...(heavy ? createMissileTrail(scene) : {}),
      };
      shots.push(shot);
    }
    const m = shot.mesh;
    if (heavy) {
      shot.trailSamples.length = 0;
      shot.trail.visible = true;
    }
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
    projectileMaterials.pulse[0].uniforms.time.value += dt;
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
      if (shot.heavy) {
        shot.trail.visible = shot.mesh.visible;
        if (shot.trail.visible) updateMissileTrail(shot, p, dt);
      }
    }
  };
}
