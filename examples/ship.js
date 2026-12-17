import {
  Box3,
  Vector3,
  MeshStandardMaterial,
  Group,
  Mesh,
  BufferGeometry,
  Float32BufferAttribute,
} from "three";
import { createArrowShip } from "../../space/src/spaceshipArrow.js";

// Seeker welds all four legs together by finish. Split the indexed hull
// template in its original model coordinates so every craft owns its rig.
const pinY = -4.9;
function makeLeg(gear, x, z, nose = false) {
  const pivot = new Group();
  pivot.position.set(nose ? 0 : x, pinY, z);
  pivot.rotation.y = nose ? Math.PI / 2 : 0;
  pivot.name = nose ? "nose-strut" : x < 0 ? "port-strut" : "starboard-strut";
  gear.add(pivot);
  return { pivot, x, z, side: Math.sign(x), patches: [], level: 0, stroke: 0 };
}

function splitSurface(source, leg, material) {
  const {
    index,
    attributes: { position: p, normal: n },
  } = source;
  const indices = [],
    positions = [],
    normals = [],
    slides = [],
    remap = new Map();
  for (let i = 0; i < index.count; i += 3) {
    const j = index.getX(i);
    if (
      Math.sign(p.getX(j)) !== leg.side ||
      Math.sign(p.getZ(j)) !== Math.sign(leg.z)
    )
      continue;
    for (let k = i; k < i + 3; k++) {
      const id = index.getX(k);
      if (!remap.has(id)) {
        remap.set(id, positions.length / 3);
        const x = p.getX(id) - leg.x,
          y = p.getY(id) - pinY;
        positions.push(x, y, p.getZ(id) - leg.z);
        normals.push(n.getX(id), n.getY(id), n.getZ(id));
        // Match the Seeker oleo wiper interval. The lower casting and pad
        // translate rigidly, and the piston disappears into its housing.
        const depth = x * leg.side * Math.sin(0.34) - y * Math.cos(0.34);
        slides.push(
          y < -8 ? 1 : Math.min(1, Math.max(0, (depth - 6.58) / 1.36)),
        );
      }
      indices.push(remap.get(id));
    }
  }
  if (!indices.length) return;
  const g = new BufferGeometry();
  const position = new Float32BufferAttribute(positions, 3);
  g.setAttribute("position", position);
  g.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  g.setIndex(indices);
  leg.pivot.add(new Mesh(g, material));
  leg.patches.push({
    g,
    position,
    rest: position.array.slice(),
    slides: new Float32Array(slides),
  });
}
function adjust(leg, stroke) {
  if (Math.abs(leg.stroke - stroke) < 1e-6) return;
  leg.stroke = stroke;
  for (const { g, position, rest, slides } of leg.patches) {
    for (let i = 0; i < slides.length; i++)
      position.array[3 * i + 1] = rest[3 * i + 1] + slides[i] * stroke;
    position.needsUpdate = true;
    g.boundingBox = g.boundingSphere = null;
  }
}
function landingPoints(leg) {
  const low = new Box3().setFromObject(leg.pivot, true).min.y;
  const v = new Vector3(),
    pads = [];
  for (const node of leg.pivot.children) {
    const p = node.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(node.matrixWorld);
      if (v.y <= low + 0.16) pads.push(v.clone());
    }
  }
  return pads;
}

export function createShip() {
  const ship = createArrowShip({ withNose: true, landingGear: true });
  const { group, gear } = ship;
  const source = gear.children.slice();
  gear.clear();
  const legs = [
    makeLeg(gear, 3.6, -16, true),
    makeLeg(gear, -10.2, 15),
    makeLeg(gear, 10.2, 15),
  ];
  // Retain the kit's PBR surfaces independently of the template's custom plating shader.
  const finishes = source.map((node) => {
    const { color, metalness, roughness, side } = node.material;
    const finish = new MeshStandardMaterial({
      color,
      metalness,
      roughness,
      side,
    });
    for (const leg of legs) splitSurface(node.geometry, leg, finish);
    return finish;
  });
  const bounds = new Box3().setFromObject(group, true);
  group.scale.multiplyScalar(12 / (bounds.max.z - bounds.min.z));
  group.updateMatrixWorld(true);
  const metres = gear.matrixWorld.elements[5];
  for (const leg of legs) leg.pads = landingPoints(leg);
  let floor = 0,
    grounded = false,
    impact = 0,
    previous,
    desired = 1,
    deployment = 1;
  function place(x, z, groundHeight) {
    const c = Math.cos(group.rotation.y),
      s = Math.sin(group.rotation.y);
    floor = -Infinity;
    for (const leg of legs) {
      leg.level = -Infinity;
      for (const pad of leg.pads) {
        const h = groundHeight(
          x + c * pad.x + s * pad.z,
          z - s * pad.x + c * pad.z,
        );
        leg.level = Math.max(leg.level, h - pad.y);
      }
      floor = Math.max(floor, leg.level);
    }
    group.position.set(x, floor, z);
    return floor;
  }
  function fold(open) {
    deployment = open;
    gear.visible = open > 0;
    const eased = open * open * (3 - 2 * open);
    // Each leg hinges inboard at the trunnion. The nose hinge is turned
    // through 90 degrees, so its foot travels aft into the fuselage.
    for (const leg of legs)
      leg.pivot.rotation.z = -leg.side * 1.91 * (1 - eased);
  }
  function seat() {
    // Damped compression returns to a small static load. Matching each
    // strut's vertical offset keeps the feet still while the hull settles.
    const travel =
      0.045 * (1 - Math.exp(-10 * impact)) +
      0.12 * Math.exp(1 - 7 * impact) * 7 * impact;
    group.position.y = floor - travel;
    for (const leg of legs)
      adjust(leg, Math.max(-1.25, (leg.level - group.position.y) / metres));
  }
  function touchdown(bounce = true) {
    grounded = true;
    impact = bounce ? 0 : 2;
    desired = 1;
    fold(1);
    seat();
  }
  function liftoff() {
    if (!grounded) return;
    grounded = false;
    group.position.y = floor;
    for (const leg of legs) adjust(leg, 0);
  }
  function setLandingGear(on) {
    if (!on) liftoff();
    desired = on ? 1 : 0;
  }
  function update(elapsed, power, scale) {
    ship.update(elapsed, power, scale);
    const dt = Math.max(0, elapsed - (previous ?? elapsed));
    previous = elapsed;
    if (grounded && impact < 2) {
      impact += dt;
      seat();
    }
    if (desired !== deployment) {
      const delta = dt / 0.95;
      fold(
        desired
          ? Math.min(1, deployment + delta)
          : Math.max(0, deployment - delta),
      );
    }
  }
  return {
    ...ship,
    place,
    update,
    touchdown,
    liftoff,
    setLandingGear,
    stowGear() {
      setLandingGear(false);
      fold(0);
    },
    dispose() {
      for (const leg of legs) for (const { g } of leg.patches) g.dispose();
      for (const material of finishes) material.dispose();
      ship.dispose();
    },
  };
}
