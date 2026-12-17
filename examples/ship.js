import { Box3, Vector3, MeshStandardMaterial } from "three";
import { createArrowShip } from "../../space/src/spaceshipArrow.js";

// Cache the lower envelope of the deployed gear. The template welds all
// struts and pads by material, so no per-pad object names are available.
function landingPoints(gear) {
  const low = new Box3().setFromObject(gear, true).min.y;
  const cells = new Map();
  const v = new Vector3();
  gear.traverse((node) => {
    if (!node.isMesh) return;
    const p = node.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.set(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(node.matrixWorld);
      if (v.y > low + 0.25) continue;
      const key = Math.round(v.x * 20) + ":" + Math.round(v.z * 20);
      if (!cells.has(key) || cells.get(key).y > v.y) cells.set(key, v.clone());
    }
  });
  return [...cells.values()];
}

export function createShip() {
  const ship = createArrowShip({ withNose: true, landingGear: true });
  const { group } = ship;
  // The Seeker template's plating shader requires aHull and a separate
  // lighting pipeline. Keep its PBR finish without changing the shared kit.
  const finishes = new Map();
  ship.gear.traverse((node) => {
    if (!node.isMesh || !node.material.defaultAttributeValues?.aHull) return;
    const { color, metalness, roughness, side } = node.material;
    if (!finishes.has(node.material))
      finishes.set(
        node.material,
        new MeshStandardMaterial({ color, metalness, roughness, side }),
      );
    node.material = finishes.get(node.material);
  });
  const bounds = new Box3().setFromObject(group, true);
  group.scale.multiplyScalar(12 / (bounds.max.z - bounds.min.z));
  group.updateMatrixWorld(true);
  const pads = landingPoints(ship.gear);

  function place(x, z, groundHeight) {
    const c = Math.cos(group.rotation.y);
    const s = Math.sin(group.rotation.y);
    let y = -Infinity;
    for (const pad of pads) {
      const h = groundHeight(
        x + c * pad.x + s * pad.z,
        z - s * pad.x + c * pad.z,
      );
      y = Math.max(y, h - pad.y);
    }
    group.position.set(x, y, z);
    return y;
  }

  return {
    ...ship,
    place,
    dispose() {
      for (const material of finishes.values()) material.dispose();
      finishes.clear();
      ship.dispose();
    },
  };
}
