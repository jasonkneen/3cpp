import { Object3D, Mesh, Matrix4 } from "./core.js";
import { engine } from "./engine.js";

export class Bone extends Object3D {
  isBone = true;
}
export class Skeleton {
  constructor(bones = [], inverses = []) {
    this.bones = bones.slice();
    this.boneInverses = inverses.length
      ? inverses.slice()
      : bones.map((b) => b.matrixWorld.clone().invert());
    if (bones.length !== this.boneInverses.length)
      throw Error("Missing inverse bind matrix");
  }
  getBoneByName(name) {
    return this.bones.find((b) => b.name === name);
  }
  clone() {
    return new Skeleton(this.bones, this.boneInverses);
  }
}

export class SkinnedMesh extends Mesh {
  isSkinnedMesh = true;
  bindMatrix = new Matrix4();
  bindMatrixInverse = new Matrix4();
  bind(skeleton, bindMatrix) {
    this.skeleton = skeleton;
    if (!bindMatrix) this.updateWorldMatrix(true, false);
    this.bindMatrix.copy(bindMatrix ?? this.matrixWorld);
    this.bindMatrixInverse.copy(this.bindMatrix).invert();
  }
  copy(source, recursive) {
    super.copy(source, recursive);
    this.bind(source.skeleton, source.bindMatrix);
    return this;
  }
  palette() {
    const { bones, boneInverses } = this.skeleton;
    const n = bones.length,
      given = new Float64Array(32 * (n + 1)),
      matrices = new Float32Array(16 * n);
    this.bindMatrixInverse.copy(this.matrixWorld).invert();
    given.set(this.bindMatrixInverse.elements);
    given.set(this.bindMatrix.elements, 16);
    // Copied by hand: filling from ordinary arrays is quicker this way.
    for (let i = 0, at = 32; i < n; i++, at += 32) {
      const world = bones[i].matrixWorld.elements,
        inverse = boneInverses[i].elements;
      for (let j = 0; j < 16; j++) {
        given[at + j] = world[j];
        given[at + 16 + j] = inverse[j];
      }
    }
    engine.palette(given, n, matrices);
    return matrices;
  }
}

// A plain recursive copy shares source skeletons. Remap by identity because
// imported character rigs can contain multiple nodes with the same name.
export function clone(source) {
  const target = source.clone(),
    copies = new Map();
  function pair(a, b) {
    copies.set(a, b);
    a.children.forEach((child, i) => pair(child, b.children[i]));
  }
  pair(source, target);
  for (const [node, copy] of copies) {
    if (!node.isSkinnedMesh) continue;
    const rig = node.skeleton.clone();
    rig.bones = rig.bones.map((bone) => {
      if (!copies.has(bone))
        throw Error("Skeleton joint outside cloned subtree");
      return copies.get(bone);
    });
    copy.bind(rig, node.bindMatrix);
  }
  return target;
}
