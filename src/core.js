import { Box3, Sphere, Layers } from "./spatial.js";
import { mat4 } from "gl-matrix";
import {
  Vector2,
  Vector3,
  Color,
  Matrix4,
  Matrix3,
  Quaternion,
} from "./math.js";
import {
  BufferAttribute,
  InstancedBufferAttribute,
  Events,
} from "./geometry.js";
export * from "./math.js";
export * from "./geometry.js";
export const DoubleSide = 2,
  BackSide = 1,
  FrontSide = 0,
  SRGBColorSpace = "srgb",
  RGBAFormat = 1023,
  UnsignedByteType = 1009,
  DynamicDrawUsage = 35048,
  LinearFilter = 1006,
  LinearMipmapLinearFilter = 1008,
  RepeatWrapping = 1000,
  UVMapping = 300,
  ClampToEdgeWrapping = 1001,
  NoColorSpace = "";
export const ShaderChunk = {
  lights_fragment_begin: "",
  metalnessmap_fragment: `
#ifdef USE_METALNESSMAP
metalnessFactor *= texture2D( metalnessMap, vMetalnessMapUv ).b;
#endif
`,
  aomap_fragment: `
#ifdef USE_AOMAP
reflectedLight.indirectDiffuse *= mix(1.,texture2D( aoMap, vAoMapUv ).r,aoMapIntensity);
#endif
`,
};
export class Euler {
  setFromQuaternion(q, order = this.order) {
    return this.setFromRotationMatrix(
      new Matrix4().makeRotationFromQuaternion(q),
      order,
    );
  }
  setFromRotationMatrix(m, order = this.order) {
    const [i, j, k] = [...order].map((axis) => "XYZ".indexOf(axis));
    if (new Set([i, j, k]).size !== 3 || ![i, j, k].every((v) => v >= 0))
      throw RangeError("Invalid Euler order");
    const sign = (i + 1) % 3 === j ? 1 : -1;
    const at = (row, col) => m.elements[4 * col + row];
    const angles = [0, 0, 0];
    angles[j] = Math.asin(Math.max(-1, Math.min(1, sign * at(i, k))));
    if (Math.abs(at(i, k)) < 0.9999999) {
      angles[i] = Math.atan2(-sign * at(j, k), at(k, k));
      angles[k] = Math.atan2(-sign * at(i, j), at(i, i));
    } else angles[i] = Math.atan2(sign * at(k, j), at(j, j));
    return this.set(...angles, order);
  }
  constructor(x = 0, y = 0, z = 0, order = "XYZ", q = new Quaternion()) {
    this.q = q;
    this.set(x, y, z, order);
  }
  clone() {
    return new Euler(this.x, this.y, this.z, this.order);
  }
  copy(e) {
    return this.set(e.x, e.y, e.z, e.order);
  }
  fromArray(a) {
    return this.set(a[0], a[1], a[2], a[3] ?? this.order);
  }
  toArray(a = [], i = 0) {
    a[i] = this.x;
    a[i + 1] = this.y;
    a[i + 2] = this.z;
    a[i + 3] = this.order;
    return a;
  }
  equals(e) {
    return (
      e.x === this.x &&
      e.y === this.y &&
      e.z === this.z &&
      e.order === this.order
    );
  }
  set(x, y, z, order = this.order ?? "XYZ") {
    this._x = x;
    this._y = y;
    this._z = z;
    this._order = order;
    this.q.setFromEuler(this);
    return this;
  }
}
for (const k of ["x", "y", "z", "order"])
  Object.defineProperty(Euler.prototype, k, {
    get() {
      return this["_" + k];
    },
    set(v) {
      this["_" + k] = v;
      this.q.setFromEuler(this);
    },
  });
export class Object3D extends Events {
  localToWorld(v) {
    this.updateWorldMatrix(true, false);
    return v.applyMatrix4(this.matrixWorld);
  }
  worldToLocal(v) {
    this.updateWorldMatrix(true, false);
    return v.applyMatrix4(this.matrixWorld.clone().invert());
  }
  getWorldQuaternion(q) {
    this.updateWorldMatrix(true, false);
    this.matrixWorld.decompose(new Vector3(), q, new Vector3());
    return q;
  }
  getWorldScale(s) {
    this.updateWorldMatrix(true, false);
    this.matrixWorld.decompose(new Vector3(), new Quaternion(), s);
    return s;
  }
  getWorldDirection(v) {
    this.updateWorldMatrix(true, false);
    return v
      .setFromMatrixColumn(this.matrixWorld, 2)
      .normalize()
      .multiplyScalar(this.isCamera ? -1 : 1);
  }
  translateOnAxis(axis, distance) {
    this.position.addScaledVector(
      axis.clone().applyQuaternion(this.quaternion),
      distance,
    );
    return this;
  }
  translateX(distance) {
    return this.translateOnAxis(new Vector3(1, 0, 0), distance);
  }
  translateY(distance) {
    return this.translateOnAxis(new Vector3(0, 1, 0), distance);
  }
  translateZ(distance) {
    return this.translateOnAxis(new Vector3(0, 0, 1), distance);
  }
  rotateOnAxis(axis, angle) {
    this.quaternion.multiply(new Quaternion().setFromAxisAngle(axis, angle));
    return this;
  }
  rotateX(angle) {
    return this.rotateOnAxis(new Vector3(1, 0, 0), angle);
  }
  rotateY(angle) {
    return this.rotateOnAxis(new Vector3(0, 1, 0), angle);
  }
  rotateZ(angle) {
    return this.rotateOnAxis(new Vector3(0, 0, 1), angle);
  }
  isObject3D = true;
  type = this.constructor.name;
  name = "";
  children = [];
  parent = null;
  userData = {};
  layers = new Layers();
  visible = true;
  renderOrder = 0;
  frustumCulled = true;
  castShadow = false;
  receiveShadow = false;
  up = new Vector3(0, 1, 0);
  position = new Vector3();
  scale = new Vector3(1, 1, 1);
  quaternion = new Quaternion();
  rotation = new Euler(0, 0, 0, "XYZ", this.quaternion);
  matrix = new Matrix4();
  matrixWorld = new Matrix4();
  normalMatrix = new Matrix3();
  modelViewMatrix = new Matrix4();
  matrixAutoUpdate = true;
  matrixWorldAutoUpdate = true;
  clone(recursive = true) {
    const copy = this.isInstancedMesh
      ? new this.constructor(this.geometry, this.material, this.count)
      : new this.constructor();
    return copy.copy(this, recursive);
  }
  copy(source, recursive = true) {
    this.name = source.name;
    this.up.copy(source.up);
    this.position.copy(source.position);
    this.rotation.copy(source.rotation);
    this.quaternion.copy(source.quaternion);
    this.scale.copy(source.scale);
    this.matrix.copy(source.matrix);
    this.matrixWorld.copy(source.matrixWorld);
    this.matrixAutoUpdate = source.matrixAutoUpdate;
    this.matrixWorldAutoUpdate = source.matrixWorldAutoUpdate;
    this.visible = source.visible;
    this.renderOrder = source.renderOrder;
    this.frustumCulled = source.frustumCulled;
    this.castShadow = source.castShadow;
    this.receiveShadow = source.receiveShadow;
    this.layers.mask = source.layers.mask;
    this.userData = JSON.parse(JSON.stringify(source.userData));
    if (recursive) for (const child of source.children) this.add(child.clone());
    return this;
  }
  add(...nodes) {
    for (const node of nodes) {
      node.removeFromParent();
      node.parent = this;
      this.children.push(node);
    }
    return this;
  }
  remove(node) {
    const i = this.children.indexOf(node);
    if (i >= 0) {
      this.children.splice(i, 1);
      node.parent = null;
    }
    return this;
  }
  removeFromParent() {
    this.parent?.remove(this);
    return this;
  }
  clear() {
    for (const c of [...this.children]) this.remove(c);
    return this;
  }
  traverse(f) {
    f(this);
    for (const c of this.children) c.traverse(f);
  }
  traverseVisible(f) {
    if (this.visible) {
      f(this);
      for (const c of this.children) c.traverseVisible(f);
    }
  }
  getObjectByName(name) {
    if (name === this.name) return this;
    for (const c of this.children) {
      const n = c.getObjectByName(name);
      if (n) return n;
    }
  }
  applyMatrix4(m) {
    if (this.matrixAutoUpdate) this.updateMatrix();
    this.matrix.premultiply(m);
    this.matrix.decompose(this.position, this.quaternion, this.scale);
    return this;
  }
  updateMatrix() {
    this.matrix.compose(this.position, this.quaternion, this.scale);
  }
  updateMatrixWorld() {
    this.updateWorldMatrix(false, true);
  }
  updateWorldMatrix(up, down) {
    if (up) this.parent?.updateWorldMatrix(true, false);
    if (this.matrixAutoUpdate) this.updateMatrix();
    if (this.parent)
      this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
    else this.matrixWorld.copy(this.matrix);
    if (this.isCamera) this.matrixWorldInverse.copy(this.matrixWorld).invert();
    if (down) for (const c of this.children) c.updateWorldMatrix(false, true);
  }
  getWorldPosition(out) {
    this.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(this.matrixWorld);
  }
  lookAt(...args) {
    const target = args[0]?.isVector3 ? args[0] : new Vector3(...args);
    const m = new Matrix4();
    mat4.targetTo(
      m.elements,
      this.position.toArray(),
      target.toArray(),
      this.up.toArray(),
    );
    m.decompose(new Vector3(), this.quaternion, new Vector3());
    return this;
  }
  onBeforeRender() {}
  onAfterRender() {}
}
export class Scene extends Object3D {
  isScene = true;
  backgroundRotation = new Euler();
  backgroundIntensity = 1;
  backgroundBlurriness = 0;
}
export class Group extends Object3D {
  isGroup = true;
}
export class Camera extends Object3D {
  isCamera = true;
  copy(source, recursive = true) {
    super.copy(source, recursive);
    this.matrixWorldInverse.copy(source.matrixWorldInverse);
    this.projectionMatrix.copy(source.projectionMatrix);
    this.projectionMatrixInverse.copy(source.projectionMatrixInverse);
    for (const key of [
      "fov",
      "aspect",
      "near",
      "far",
      "zoom",
      "filmOffset",
      "focus",
      "filmGauge",
      "coordinateSystem",
      "left",
      "right",
      "top",
      "bottom",
    ])
      if (key in source) this[key] = source[key];
    this.view = source.view ? { ...source.view } : null;
    return this;
  }
  projectionMatrix = new Matrix4();
  projectionMatrixInverse = new Matrix4();
  matrixWorldInverse = new Matrix4();
}
export class PerspectiveCamera extends Camera {
  zoom = 1;
  coordinateSystem = 2000;
  filmOffset = 0;
  focus = 10;
  filmGauge = 35;
  view = null;
  // A 35mm-equivalent focal length, for code that thinks in camera lenses
  // instead of field of view.
  getFocalLength() {
    return (
      (0.5 * this.getFilmHeight()) / Math.tan((Math.PI / 180) * 0.5 * this.fov)
    );
  }
  setFocalLength(focalLength) {
    const slope = (0.5 * this.getFilmHeight()) / focalLength;
    this.fov = (180 / Math.PI) * 2 * Math.atan(slope);
    this.updateProjectionMatrix();
  }
  getFilmWidth() {
    return this.filmGauge * Math.min(this.aspect, 1);
  }
  getFilmHeight() {
    return this.filmGauge / Math.max(this.aspect, 1);
  }
  getEffectiveFOV() {
    return (
      (360 / Math.PI) *
      Math.atan(Math.tan((this.fov * Math.PI) / 360) / (this.zoom ?? 1))
    );
  }
  isPerspectiveCamera = true;
  clearViewOffset() {
    if (this.view) this.view.enabled = false;
    this.updateProjectionMatrix();
  }
  setViewOffset(fullWidth, fullHeight, offsetX, offsetY, width, height) {
    this.aspect = fullWidth / fullHeight;
    this.view = {
      enabled: true,
      fullWidth,
      fullHeight,
      offsetX,
      offsetY,
      width,
      height,
    };
    this.updateProjectionMatrix();
  }
  constructor(fov = 50, aspect = 1, near = 0.1, far = 2000) {
    super();
    Object.assign(this, { fov, aspect, near, far });
    this.updateProjectionMatrix();
  }
  updateProjectionMatrix() {
    const height =
        2 * this.near * Math.tan((this.getEffectiveFOV() * Math.PI) / 360),
      width = height * this.aspect;
    let left = -width / 2,
      top = height / 2,
      w = width,
      h = height;
    const v = this.view;
    if (v?.enabled) {
      left += (width * v.offsetX) / v.fullWidth;
      top -= (height * v.offsetY) / v.fullHeight;
      w *= v.width / v.fullWidth;
      h *= v.height / v.fullHeight;
    }
    mat4.frustum(
      this.projectionMatrix.elements,
      left,
      left + w,
      top - h,
      top,
      this.near,
      this.far,
    );
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
export class OrthographicCamera extends Camera {
  isOrthographicCamera = true;
  zoom = 1;
  view = null;
  constructor(
    left = -1,
    right = 1,
    top = 1,
    bottom = -1,
    near = 0.1,
    far = 2000,
  ) {
    super();
    Object.assign(this, { left, right, top, bottom, near, far });
    this.updateProjectionMatrix();
  }
  clearViewOffset() {
    if (this.view) this.view.enabled = false;
    this.updateProjectionMatrix();
  }
  // Ties this camera to a tile of a larger virtual frame: the owner of a
  // tiled render, or a view that must land at an exact pixel rect.
  setViewOffset(fullWidth, fullHeight, offsetX, offsetY, width, height) {
    this.view = {
      enabled: true,
      fullWidth,
      fullHeight,
      offsetX,
      offsetY,
      width,
      height,
    };
    this.updateProjectionMatrix();
  }
  updateProjectionMatrix() {
    const dx = (this.right - this.left) / (2 * this.zoom),
      dy = (this.top - this.bottom) / (2 * this.zoom),
      cx = (this.right + this.left) / 2,
      cy = (this.top + this.bottom) / 2;
    let left = cx - dx,
      right = cx + dx,
      top = cy + dy,
      bottom = cy - dy;
    const v = this.view;
    if (v?.enabled) {
      const scaleW = (this.right - this.left) / v.fullWidth / this.zoom,
        scaleH = (this.top - this.bottom) / v.fullHeight / this.zoom;
      left += scaleW * v.offsetX;
      right = left + scaleW * v.width;
      top -= scaleH * v.offsetY;
      bottom = top - scaleH * v.height;
    }
    mat4.ortho(
      this.projectionMatrix.elements,
      left,
      right,
      bottom,
      top,
      this.near,
      this.far,
    );
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
class Light extends Object3D {
  isLight = true;
  constructor(color, intensity = 1) {
    super();
    this.color = new Color(color);
    this.intensity = intensity;
  }
}
export class AmbientLight extends Light {
  isAmbientLight = true;
}
export class DirectionalLight extends Light {
  isDirectionalLight = true;
  shadow = {
    mapSize: new Vector2(512, 512),
    camera: new OrthographicCamera(-5, 5, 5, -5, 0.5, 500),
    matrix: new Matrix4(),
    bias: 0,
    normalBias: 0,
    radius: 1,
    intensity: 1,
    autoUpdate: true,
    needsUpdate: false,
    map: null,
    dispose() {
      this.map?.dispose();
    },
  };
  target = new Object3D();
  constructor(...args) {
    super(...args);
    this.position.y = 1;
  }
}
export class Material extends Events {
  isMaterial = true;
  visible = true;
  version = 0;
  transparent = false;
  depthTest = true;
  depthWrite = true;
  side = 0;
  alphaTest = 0;
  opacity = 1;
  vertexColors = false;
  userData = {};
  name = "";
  type = this.constructor.name;
  constructor({ color, emissive = 0, ...opts } = {}) {
    super();
    this.color = new Color(color);
    this.emissive = new Color(emissive);
    this.emissiveIntensity = 1;
    Object.assign(this, opts);
  }
  clone() {
    const m = new this.constructor(this);
    m.userData = { ...this.userData };
    return m;
  }
  onBeforeCompile() {}
  onBeforeRender() {}
  customProgramCacheKey() {
    return this.onBeforeCompile.toString();
  }
  set needsUpdate(v) {
    if (v) this.version++;
  }
}
export class MeshBasicMaterial extends Material {
  isMeshBasicMaterial = true;
  constructor({ envMapRotation, ...opts } = {}) {
    super(opts);
    this.envMapRotation = envMapRotation?.clone() ?? new Euler();
  }
}
export class MeshStandardMaterial extends Material {
  isMeshStandardMaterial = true;
  constructor(opts) {
    super({ roughness: 1, metalness: 0, ...opts });
  }
}
export class MeshPhysicalMaterial extends MeshStandardMaterial {
  isMeshPhysicalMaterial = true;
  constructor({ sheenColor, specularColor, attenuationColor, ...opts } = {}) {
    super({
      clearcoat: 0,
      clearcoatRoughness: 0,
      ior: 1.5,
      sheen: 0,
      sheenRoughness: 1,
      iridescence: 0,
      iridescenceIOR: 1.3,
      iridescenceThicknessRange: [100, 400],
      anisotropy: 0,
      anisotropyRotation: 0,
      transmission: 0,
      thickness: 0,
      attenuationDistance: Infinity,
      specularIntensity: 1,
      ...opts,
    });
    this.sheenColor = new Color(sheenColor ?? 0);
    this.specularColor = new Color(specularColor ?? 0xffffff);
    this.attenuationColor = new Color(attenuationColor ?? 0xffffff);
  }
}
export class MeshToonMaterial extends Material {
  isMeshToonMaterial = true;
}
// Node materials shade from graphs built with the TSL functions. A slot left
// null falls back to the matching material property.
const nodeSlots = [
  "colorNode",
  "opacityNode",
  "alphaTestNode",
  "normalNode",
  "positionNode",
  "emissiveNode",
  "roughnessNode",
  "metalnessNode",
  "iorNode",
  "clearcoatNode",
  "clearcoatRoughnessNode",
  "transmissionNode",
  "thicknessNode",
  "sheenNode",
  "sheenRoughnessNode",
  "specularIntensityNode",
  "specularColorNode",
  "anisotropyNode",
  "iridescenceNode",
  "iridescenceIORNode",
  "iridescenceThicknessNode",
];
const withNodes = (Base) =>
  class extends Base {
    isNodeMaterial = true;
    constructor(opts) {
      super(opts);
      for (const key of nodeSlots) this[key] ??= null;
    }
  };
export class MeshBasicNodeMaterial extends withNodes(MeshBasicMaterial) {}
export class MeshStandardNodeMaterial extends withNodes(MeshStandardMaterial) {}
export class MeshPhysicalNodeMaterial extends withNodes(MeshPhysicalMaterial) {}
export class MeshToonNodeMaterial extends withNodes(MeshToonMaterial) {}
export class MeshLambertMaterial extends Material {
  isMeshLambertMaterial = true;
}
export class MeshPhongMaterial extends Material {
  isMeshPhongMaterial = true;
}
export class LineBasicMaterial extends Material {
  isLineBasicMaterial = true;
}
export class PointsMaterial extends Material {
  isPointsMaterial = true;
}
class Drawable extends Object3D {
  copy(source, recursive = true) {
    super.copy(source, recursive);
    this.geometry = source.geometry;
    this.material = Array.isArray(source.material)
      ? source.material.slice()
      : source.material;
    return this;
  }
  constructor(geometry, material) {
    super();
    this.geometry = geometry;
    this.material = material;
  }
}
export class Mesh extends Drawable {
  getVertexPosition(i, out) {
    return out.fromBufferAttribute(this.geometry.attributes.position, i);
  }
  isMesh = true;
}
export class Points extends Drawable {
  isPoints = true;
}
export class Line extends Drawable {
  computeLineDistances() {
    const g = this.geometry;
    if (g.index) throw Error("Line distances require non-indexed geometry");
    const p = g.attributes.position,
      a = new Float32Array(p.count),
      v = new Vector3(),
      w = new Vector3();
    for (let i = 1; i < p.count; i++)
      a[i] =
        a[i - 1] +
        (this.isLineSegments && i % 2 === 0
          ? 0
          : v
              .fromBufferAttribute(p, i)
              .distanceTo(w.fromBufferAttribute(p, i - 1)));
    g.setAttribute("lineDistance", new BufferAttribute(a, 1));
    return this;
  }
  isLine = true;
}
export class LineLoop extends Line {
  isLineLoop = true;
}
export class LineSegments extends Line {
  isLineSegments = true;
}
export class InstancedMesh extends Mesh {
  copy(source, recursive = true) {
    super.copy(source, recursive);
    this.count = source.count;
    this.instanceMatrix = source.instanceMatrix.clone();
    this.instanceColor = source.instanceColor?.clone() ?? null;
    return this;
  }
  isInstancedMesh = true;
  constructor(g, m, count) {
    super(g, m);
    this.count = count;
    this.instanceMatrix = new InstancedBufferAttribute(
      new Float32Array(16 * count),
      16,
    );
    this.instanceColor = null;
    const identity = new Matrix4();
    for (let i = 0; i < count; i++) this.setMatrixAt(i, identity);
  }
  setMatrixAt(i, m) {
    m.toArray(this.instanceMatrix.array, i * 16);
  }
  getMatrixAt(i, m) {
    m.fromArray(this.instanceMatrix.array, i * 16);
  }
  setColorAt(i, c) {
    this.instanceColor ??= new InstancedBufferAttribute(
      new Float32Array(3 * this.count).fill(1),
      3,
    );
    c.toArray(this.instanceColor.array, i * 3);
  }
  getColorAt(i, c) {
    c.fromArray(this.instanceColor.array, i * 3);
  }
  computeBoundingBox() {
    const g = this.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const min = new Vector3().setScalar(Infinity),
      max = new Vector3().setScalar(-Infinity),
      m = new Matrix4();
    for (let i = 0; i < this.count; i++) {
      this.getMatrixAt(i, m);
      for (let j = 0; j < 8; j++) {
        const point = new Vector3();
        for (const [k, axis] of ["x", "y", "z"].entries())
          point[axis] = g.boundingBox[(j >> k) & 1 ? "max" : "min"][axis];
        point.applyMatrix4(m);
        for (const k of ["x", "y", "z"]) {
          min[k] = Math.min(min[k], point[k]);
          max[k] = Math.max(max[k], point[k]);
        }
      }
    }
    this.boundingBox = new Box3(min, max);
  }
  computeBoundingSphere() {
    const g = this.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    let radius = 0;
    const m = new Matrix4();
    for (let i = 0; i < this.count; i++) {
      this.getMatrixAt(i, m);
      radius = Math.max(
        radius,
        g.boundingSphere.center.clone().applyMatrix4(m).length() +
          g.boundingSphere.radius *
            Math.max(...mat4.getScaling([], m.elements)),
      );
    }
    this.boundingSphere = new Sphere(new Vector3(), radius);
  }
}
export class Texture extends Events {
  source = { data: null, version: 0 };
  get image() {
    return this.source.data;
  }
  set image(image) {
    this.source.data = image;
  }
  matrix = new Matrix3();
  channel = 0;
  mapping = UVMapping;
  rotation = 0;
  matrixAutoUpdate = true;
  updateMatrix() {
    const { x: u, y: v } = this.center,
      { x: s, y: t } = this.repeat,
      c = Math.cos(this.rotation),
      r = Math.sin(this.rotation);
    this.matrix.elements = [
      s * c,
      -t * r,
      0,
      s * r,
      t * c,
      0,
      u + this.offset.x - s * (c * u + r * v),
      v + this.offset.y + t * (r * u - c * v),
      1,
    ];
  }
  clone() {
    const out = Object.assign(new this.constructor(), this);
    for (const key of ["repeat", "center", "offset", "matrix"])
      out[key] = this[key].clone();
    out.userData = { ...this.userData };
    return out;
  }
  repeat = new Vector2(1, 1);
  offset = new Vector2();
  center = new Vector2();
  userData = {};
  isTexture = true;
  minFilter = LinearMipmapLinearFilter;
  magFilter = LinearFilter;
  wrapS = ClampToEdgeWrapping;
  wrapT = ClampToEdgeWrapping;
  version = 0;
  format = RGBAFormat;
  type = UnsignedByteType;
  flipY = true;
  constructor(image) {
    super();
    this.image = image;
  }
  set needsUpdate(v) {
    if (!v) return;
    this.version++;
    // Baked material clones share the image but have separate transforms.
    // Invalidate their GPU uploads when the loader replaces a placeholder.
    this.source.version = (this.source.version ?? 0) + 1;
  }
}
export class DataTexture extends Texture {
  minFilter = NearestFilter;
  magFilter = NearestFilter;
  generateMipmaps = false;
  flipY = false;
  isDataTexture = true;
  constructor(
    data,
    width,
    height,
    format = RGBAFormat,
    type = UnsignedByteType,
  ) {
    super({ data, width, height });
    Object.assign(this, { format, type });
  }
}
export class CanvasTexture extends Texture {}
export class Fog {
  isFog = true;
  constructor(color, near = 1, far = 1000) {
    this.color = new Color(color);
    this.near = near;
    this.far = far;
  }
}
export class ImageLoader {
  constructor(manager = DefaultLoadingManager) {
    this.manager = manager;
  }
  load(url, onLoad, onProgress, onError) {
    if (typeof Image === "undefined")
      throw Error("Native image loading unavailable");
    const img = new Image();
    url = this.manager.resolveURL(url);
    this.manager.itemStart(url);
    img.onload = () => {
      try {
        onLoad?.(img);
      } finally {
        this.manager.itemEnd(url);
      }
    };
    img.onerror = (e) => {
      try {
        this.manager.itemError(url);
        onError?.(e);
      } finally {
        this.manager.itemEnd(url);
      }
    };
    img.src = url;
    return img;
  }
  loadAsync(url) {
    return new Promise((ok, fail) => this.load(url, ok, null, fail));
  }
}
export class TextureLoader extends ImageLoader {
  load(url, onLoad, onProgress, onError) {
    const t = new Texture();
    super.load(
      url,
      (img) => {
        t.image = img;
        t.needsUpdate = true;
        onLoad?.(t);
      },
      onProgress,
      onError,
    );
    return t;
  }
}
export const REVISION = "3cpp-0.1",
  MirroredRepeatWrapping = 1002,
  NearestFilter = 1003,
  NearestMipmapNearestFilter = 1004,
  NearestMipmapLinearFilter = 1005,
  LinearMipmapNearestFilter = 1007;
export class ExternalTexture extends Texture {
  isExternalTexture = true;
  constructor(handle) {
    super();
    this.sourceTexture = handle;
  }
}
export class LOD extends Object3D {
  isLOD = true;
  levels = [];
  autoUpdate = true;
  addLevel(object, distance = 0) {
    this.levels.push({ object, distance: Math.abs(distance) });
    this.levels.sort((a, b) => a.distance - b.distance);
    this.add(object);
    return this;
  }
  update(camera) {
    const distance = this.getWorldPosition(new Vector3()).distanceTo(
      camera.getWorldPosition(new Vector3()),
    );
    let i = 0;
    while (
      i + 1 < this.levels.length &&
      distance >= this.levels[i + 1].distance
    )
      i++;
    this.levels.forEach(({ object }, j) => (object.visible = i === j));
  }
}
export class HemisphereLight extends Light {
  isHemisphereLight = true;
  constructor(sky, ground, intensity) {
    super(sky, intensity);
    this.groundColor = new Color(ground);
    this.position.y = 1;
  }
}
const localShadow = (fov) => ({
  mapSize: new Vector2(512, 512),
  camera: new PerspectiveCamera(fov, 1, 0.5, 500),
  matrix: new Matrix4(),
  bias: 0,
  normalBias: 0,
  radius: 1,
  intensity: 1,
  autoUpdate: true,
  needsUpdate: false,
});
export class PointLight extends Light {
  isPointLight = true;
  shadow = localShadow(90);
  constructor(color, intensity = 1, distance = 0, decay = 2) {
    super(color, intensity);
    Object.assign(this, { distance, decay });
  }
}
export class SpotLight extends PointLight {
  isSpotLight = true;
  isPointLight = false;
  shadow = localShadow(50);
  target = new Object3D();
  constructor(
    color,
    intensity = 1,
    distance = 0,
    angle = Math.PI / 3,
    penumbra = 0,
    decay = 2,
  ) {
    super(color, intensity, distance, decay);
    this.position.y = 1;
    Object.assign(this, { angle, penumbra });
  }
}
export class FogExp2 {
  isFogExp2 = true;
  constructor(color, density = 0.00025) {
    this.color = new Color(color);
    this.density = density;
  }
  clone() {
    return new FogExp2(this.color, this.density);
  }
}
class LoadingManager {
  loaded = 0;
  total = 0;
  itemStart(url) {
    if (this.total === this.loaded)
      this.onStart?.(url, this.loaded, this.total + 1);
    this.total++;
  }
  itemEnd(url) {
    this.loaded++;
    this.onProgress?.(url, this.loaded, this.total);
    if (this.loaded === this.total) this.onLoad?.();
  }
  itemError(url) {
    this.onError?.(url);
  }
  setURLModifier(fn) {
    this.modifier = fn;
    return this;
  }
  resolveURL(url) {
    return this.modifier?.(url) ?? url;
  }
}
export const DefaultLoadingManager = new LoadingManager();
