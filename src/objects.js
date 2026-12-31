// Side effect only: patches three's missing default property values onto
// core.js's/resources.js's material/light/texture/scene classes (see
// defaults.js). LineDashedMaterial/SpriteMaterial below inherit these
// through their prototype chain (LineBasicMaterial/MeshBasicMaterial), so
// defaults.js never needs to import from this file - no import cycle.
import "./defaults.js";
import { withNodes } from "./node-mixin.js";
import {
  Object3D,
  Group,
  LineSegments,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  Color,
  Vector3,
  Vector2,
  BoxGeometry,
  PlaneGeometry,
  ConeGeometry,
  Float32BufferAttribute,
  BufferGeometry,
  EdgesGeometry,
} from "./core.js";
const lines = (p, color) =>
  new LineSegments(
    new BufferGeometry().setAttribute(
      "position",
      new Float32BufferAttribute(p, 3),
    ),
    new LineBasicMaterial({ color }),
  );
export class LineDashedMaterial extends LineBasicMaterial {
  type = "LineDashedMaterial";
  isLineDashedMaterial = true;
  constructor(opts = {}) {
    super({ dashSize: 3, gapSize: 1, scale: 1, ...opts });
  }
}
export class SpriteMaterial extends MeshBasicMaterial {
  type = "SpriteMaterial";
  isSpriteMaterial = true;
  constructor(opts = {}) {
    super({ transparent: true, rotation: 0, sizeAttenuation: true, ...opts });
  }
}
export class LineDashedNodeMaterial extends withNodes(LineDashedMaterial) {
  type = "LineDashedNodeMaterial";
  isLineDashedNodeMaterial = true;
  constructor(opts) {
    super({lights:false,dashOffset:0,offsetNode:null,dashScaleNode:null,
      dashSizeNode:null,gapSizeNode:null,...opts});
  }
}
export class SpriteNodeMaterial extends withNodes(SpriteMaterial) {
  type = "SpriteNodeMaterial";
  isSpriteNodeMaterial = true;
  constructor(opts) {
    super({lights:false,rotationNode:null,scaleNode:null,...opts});
  }
  get sizeAttenuation() { return this._useSizeAttenuation ?? true; }
  set sizeAttenuation(value) {
    if (value!==this.sizeAttenuation) this.needsUpdate=true;
    this._useSizeAttenuation=value;
  }
}
export class Sprite extends Mesh {
  intersectsFrustum(frustum) { return frustum.intersectsSprite(this); }
  type = "Sprite";
  isSprite = true;
  count = 1;
  center = new Vector2(0.5, 0.5);
  constructor(material = new SpriteMaterial()) {
    super(new PlaneGeometry(1, 1), material);
  }
}
export class GridHelper extends LineSegments {
  type = "GridHelper";
  constructor(size = 10, divisions = 10, center = 0x444444, other = 0x888888) {
    const p = [],
      colors = [],
      s = size / 2;
    for (let i = 0; i <= divisions; i++) {
      const x = (size * i) / divisions - s;
      p.push(-s, 0, x, s, 0, x, x, 0, -s, x, 0, s);
      const c = new Color(i * 2 === divisions ? center : other);
      for (let j = 0; j < 4; j++) colors.push(...c.toArray());
    }
    super(
      new BufferGeometry()
        .setAttribute("position", new Float32BufferAttribute(p, 3))
        .setAttribute("color", new Float32BufferAttribute(colors, 3)),
      new LineBasicMaterial({ vertexColors: true }),
    );
  }
}
export class Box3Helper extends LineSegments {
  type = "Box3Helper";
  constructor(box, color = 0xffff00) {
    super(
      new EdgesGeometry(new BoxGeometry()),
      new LineBasicMaterial({ color }),
    );
    this.box = box;
  }
  updateWorldMatrix(up, down, whole) {
    this.box.getCenter(this.position);
    this.box.getSize(this.scale);
    super.updateWorldMatrix(up, down, whole);
  }
}
export class SkeletonHelper extends LineSegments {
  type = "SkeletonHelper";
  constructor(root) {
    const bones = [];
    root.traverse((n) => {
      if (n.isBone && n.parent?.isBone) bones.push(n);
    });
    super(
      new BufferGeometry().setAttribute(
        "position",
        new Float32BufferAttribute(new Float32Array(bones.length * 6), 3),
      ),
      new LineBasicMaterial({vertexColors:true,depthTest:false,depthWrite:false,
        toneMapped:false,transparent:true}),
    );
    this.root = root;
    this.bones = bones;
    this.isSkeletonHelper = true;
    this.geometry.setAttribute("color",new Float32BufferAttribute(new Float32Array(bones.length*6),3));
    this.setColors(new Color(0x0000ff),new Color(0x00ff00));
    this.frustumCulled = false;
  }
  setColors(child,parent) {
    const colors = this.geometry.attributes.color;
    for (let i=0; i<colors.count; i+=2) {
      colors.setXYZ(i,child.r,child.g,child.b);
      colors.setXYZ(i+1,parent.r,parent.g,parent.b);
    }
    colors.needsUpdate = true;
    return this;
  }
  updateWorldMatrix(up, down, whole) {
    super.updateWorldMatrix(up, down, whole);
    const p = this.geometry.attributes.position,
      m = this.matrixWorld.clone().invert();
    let i = 0;
    for (const bone of this.bones)
      for (const o of [bone, bone.parent])
        new Vector3()
          .setFromMatrixPosition(o.matrixWorld)
          .applyMatrix4(m)
          .toArray(p.array, 3 * i++);
    p.needsUpdate = true;
  }
}
export class ArrowHelper extends Group {
  type = "ArrowHelper";
  constructor(
    dir = new Vector3(0, 0, 1),
    origin = new Vector3(),
    length = 1,
    color = 0xffff00,
    h,
    w,
  ) {
    super();
    this.line = lines([0, 0, 0, 0, 1, 0], color);
    this.cone = new Mesh(
      new ConeGeometry(0.5, 1, 8),
      new MeshBasicMaterial({ color }),
    );
    this.add(this.line, this.cone);
    this.position.copy(origin);
    this.setDirection(dir);
    this.setLength(length, h, w);
  }
  setDirection(dir) {
    this.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir);
  }
  setLength(l, h = 0.2 * l, w = 0.2 * h) {
    this.line.scale.y = Math.max(0, l - h);
    this.cone.scale.set(w, h, w);
    this.cone.position.y = l - h / 2;
  }
  setColor(c) {
    this.line.material.color.set(c);
    this.cone.material.color.set(c);
  }
  dispose() {
    for (const o of this.children) {
      o.geometry.dispose();
      o.material.dispose();
    }
    super.dispose();
  }
}
export { BatchedMesh } from "./batched-mesh.js";
