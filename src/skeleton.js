import { Object3D, Mesh, Matrix4, Vector3, DataTexture, RGBAFormat, MathUtils } from "./core.js";
import { FloatType } from "./constants.js";
import { engine, values } from "./engine.js";
import { Box3, Sphere, Vector4 } from "./spatial.js";

export class Bone extends Object3D {
  type = "Bone";
  isBone = true;
}
export class Skeleton {
  uuid = MathUtils.generateUUID();
  boneTexture = null;
  previousBoneTexture = null;
  previousBoneMatrices = null;
  constructor(bones = [], inverses = []) {
    this.bones = bones.slice();
    this.boneInverses = inverses.length
      ? inverses.slice()
      : bones.map((b) => b.matrixWorld.clone().invert());
    if (bones.length !== this.boneInverses.length)
      throw Error("Missing inverse bind matrix");
    this.boneMatrices = new Float32Array(bones.length * 16);
  }
  init() {
    this.dispose();
    this.boneMatrices = new Float32Array(this.bones.length * 16);
    if (!this.boneInverses.length) this.calculateInverses();
    if (this.bones.length !== this.boneInverses.length)
      throw Error("Missing inverse bind matrix");
  }
  update() {
    const offset = new Matrix4(), identity = new Matrix4();
    for (let i = 0; i < this.bones.length; ++i) {
      offset.multiplyMatrices(this.bones[i]?.matrixWorld ?? identity, this.boneInverses[i]);
      offset.toArray(this.boneMatrices, i * 16);
    }
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
  computeBoneTexture() {
    const size = Math.max(4, Math.ceil(Math.sqrt(this.bones.length * 4) / 4) * 4);
    const data = new Float32Array(size * size * 4);
    data.set(this.boneMatrices.subarray(0, data.length));
    this.dispose();
    this.boneMatrices = data;
    this.boneTexture = new DataTexture(data, size, size, RGBAFormat, FloatType);
    this.boneTexture.needsUpdate = true;
    return this;
  }
  dispose() {
    this._computeBones?.dispose();
    this._computeBones=null;
    this.boneTexture?.dispose();
    this.boneTexture = this.previousBoneTexture = this.previousBoneMatrices = null;
  }
  toJSON() {
    return {
      metadata: { version: 4.6, type: "Skeleton", generator: "Skeleton.toJSON" },
      uuid: this.uuid,
      bones: this.bones.map(b => b.uuid),
      boneInverses: this.boneInverses.map(m => m.toArray()),
    };
  }
  fromJSON(json, bones) {
    this.uuid = json.uuid;
    this.bones = json.bones.map(id => bones[id] ?? new Bone());
    this.boneInverses = json.boneInverses.map(m => new Matrix4().fromArray(m));
    this.init();
    return this;
  }
  getBoneByName(name) {
    return this.bones.find((b) => b.name === name);
  }
  // Takes how the bones stand now as the pose they were bound in.
  calculateInverses() {
    this.boneInverses = this.bones.map((b) =>
      b ? b.matrixWorld.clone().invert() : new Matrix4(),
    );
  }
  // Puts the bones back as they were bound.
  pose() {
    this.bones.forEach((bone, i) =>
      bone?.matrixWorld.copy(this.boneInverses[i]).invert(),
    );
    for (const bone of this.bones) {
      if (!bone) continue;
      if (bone.parent?.isBone)
        bone.matrix
          .copy(bone.parent.matrixWorld)
          .invert()
          .multiply(bone.matrixWorld);
      else bone.matrix.copy(bone.matrixWorld);
      bone.matrix.decompose(bone.position, bone.quaternion, bone.scale);
    }
  }
  clone() {
    return new Skeleton(this.bones, this.boneInverses);
  }
}

export class SkinnedMesh extends Mesh {
  type = "SkinnedMesh";
  isSkinnedMesh = true;
  bindMatrix = new Matrix4();
  bindMatrixInverse = new Matrix4();
  bindMode = "attached";
  // Around the mesh as posed when they were last asked for. Nothing updates
  // them as it moves: call the two methods below again.
  boundingBox = null;
  boundingSphere = null;
  bind(skeleton, bindMatrix) {
    this.skeleton = skeleton;
    if (!bindMatrix) {
      // The bones are often inside the mesh and may never have been updated.
      this.updateMatrixWorld(true);
      skeleton.calculateInverses();
    }
    this.bindMatrix.copy(bindMatrix ?? this.matrixWorld);
    this.bindMatrixInverse.copy(this.bindMatrix).invert();
  }
  copy(source, recursive) {
    super.copy(source, recursive);
    this.bind(source.skeleton, source.bindMatrix);
    this.bindMode = source.bindMode;
    this.boundingBox = source.boundingBox?.clone() ?? null;
    this.boundingSphere = source.boundingSphere?.clone() ?? null;
    return this;
  }
  pose() {
    this.skeleton.pose();
  }
  normalizeSkinWeights() {
    const { skinWeight } = this.geometry.attributes,
      v = new Vector4();
    for (let i = 0; i < skinWeight.count; i++) {
      v.fromBufferAttribute(skinWeight, i);
      const sum = Math.abs(v.x) + Math.abs(v.y) + Math.abs(v.z) + Math.abs(v.w);
      // A vertex that follows nothing would collapse, so it follows its first
      // bone.
      if (sum) v.multiplyScalar(1 / sum);
      else v.set(1, 0, 0, 0);
      skinWeight.setXYZW(i, v.x, v.y, v.z, v.w);
    }
  }
  computeBoundingBox() {
    const b = this.#bounds();
    this.boundingBox ??= new Box3();
    this.boundingBox.min.fromArray(b, 0);
    this.boundingBox.max.fromArray(b, 3);
  }
  computeBoundingSphere() {
    const b = this.#bounds();
    this.boundingSphere ??= new Sphere();
    this.boundingSphere.center.fromArray(b, 6);
    this.boundingSphere.radius = b[9];
  }
  #bounds() {
    const { position, skinIndex, skinWeight } = this.geometry.attributes,
      n = position.count,
      out = new Float64Array(10);
    let points = values(position, 3, Float64Array);
    if (this.morphTargetInfluences?.some(Boolean)) {
      const v = new Vector3();
      points = new Float64Array(3 * n);
      for (let i = 0; i < n; i++)
        super.getVertexAttribute("position", i, v).toArray(points, 3 * i);
    }
    const fits = engine.skinBounds(
      points,
      values(skinIndex, 4, Uint32Array, n),
      values(skinWeight, 4, Float64Array, n),
      n,
      this.#matrices(),
      this.skeleton.bones.length,
      out,
    );
    if (!fits) throw Error("Skin joint outside its skeleton");
    return out;
  }
  palette() {
    const n = this.skeleton.bones.length,
      matrices = new Float32Array(16 * n);
    engine.palette(this.#matrices(), n, matrices);
    return matrices;
  }
  // From world space back to the mesh, wherever it was moved since binding.
  // A detached mesh stays where it was bound, whatever its own transform.
  #unbind() {
    return this.bindMatrixInverse
      .copy(this.bindMode === "detached" ? this.bindMatrix : this.matrixWorld)
      .invert();
  }
  // The mesh's own two matrices, then each bone's, as cpp/maths.hpp's palette()
  // takes them.
  #matrices() {
    const { bones, boneInverses } = this.skeleton;
    const n = bones.length,
      given = new Float64Array(32 * (n + 1));
    given.set(this.#unbind().elements);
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
    return given;
  }
  // CPU-side position (bind-pose -> skinned), on top of Mesh's own morph
  // blending: used for raycasting and bounding volumes, not rendering (the
  // GPU does both, from the palette() matrices above, each frame).
  getVertexAttribute(name, i, out) {
    super.getVertexAttribute(name, i, out);
    if (name !== "position" && name !== "normal" && name !== "tangent")
      return out;
    // A direction (normal/tangent) must skip the bind matrix's translation,
    // same as three's own _direction.set(x, y, z, 0).
    const asDirection = name !== "position",
      v4 = new Vector4(out.x, out.y, out.z, asDirection ? 0 : 1);
    this.applyBoneTransform(i, v4);
    return out.set(v4.x, v4.y, v4.z);
  }
  applyBoneTransform(i, target) {
    const g = this.geometry,
      skinIndex = new Vector4().fromBufferAttribute(g.attributes.skinIndex, i),
      skinWeight = new Vector4().fromBufferAttribute(
        g.attributes.skinWeight,
        i,
      ),
      base = target.clone().applyMatrix4(this.bindMatrix),
      sum = new Vector4().setScalar(0);
    for (let j = 0; j < 4; j++) {
      const weight = skinWeight.getComponent(j);
      if (!weight) continue;
      const bone = skinIndex.getComponent(j);
      sum.addScaledVector(
        base
          .clone()
          .applyMatrix4(this.skeleton.boneInverses[bone])
          .applyMatrix4(this.skeleton.bones[bone].matrixWorld),
        weight,
      );
    }
    sum.w = base.w; // the homogeneous coordinate must survive the blend unchanged
    return target
      .set(sum.x, sum.y, sum.z, sum.w)
      .applyMatrix4(this.#unbind());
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
