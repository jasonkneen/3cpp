import packing from "./shaders/packing.glsl";
import { Texture, DataTexture } from "./render-target.js";
import { withNodes, withPointNodes } from "./node-mixin.js";
import { serializeMaterial, serializeObject } from "./serialize.js";
export { Texture, DataTexture, Source, TextureSource, RGBAFormat, UnsignedByteType, LinearFilter,
  LinearMipmapLinearFilter, LinearMipmapNearestFilter, NearestFilter, NearestMipmapNearestFilter,
  NearestMipmapLinearFilter, UVMapping, ClampToEdgeWrapping } from "./render-target.js";
import { Box3, Sphere, Layers, Vector4, baseRaycast, meshRaycast } from "./spatial.js";
import { mat4 } from "gl-matrix";
import {
  Vector2,
  Vector3,
  Color,
  Frustum,
  Matrix4,
  Matrix3,
  Quaternion,
  MathUtils,
} from "./math.js";
import {
  BufferAttribute,
  InstancedBufferAttribute,
  BufferGeometry,
  Events,
} from "./geometry.js";
import { native } from "./native.js";
import { RedFormat, FloatType } from "./constants.js";
export * from "./math.js";
export * from "./geometry.js";

// Object3D's own transform and placement live in a cpp3::Node record (see
// cpp/nodes3d.hpp), not in plain fields: C++ walks parent/child links it
// already has and writes every matrixWorld in one call, so no JavaScript
// loop ever copies objects to the renderer. Standalone Vector3/Quaternion/
// Matrix4 (temporaries used for maths, "new Vector3()" and the like) are
// untouched -- only the ones an Object3D owns are backed.
const heap = native.heap;
const NodeFlag = {
  Shown: 1,
  Culled: 2,
  CastsShadow: 4,
  TakesShadow: 8,
  OwnMatrix: 16,
  WorldUpdates: 32,
  HookMatrix: 256,
  HookCompose: 1024,
  QuatStale: 2048,
};
// world.hpp's field order, read once so this file never hardcodes it.
const NODE = (() => {
  const words = 18,
    p = native.wasm._malloc(words * 4);
  native.wasm._nodeLayout(p);
  const raw = Array.from(heap().u32.subarray(p / 4, p / 4 + words));
  native.wasm._free(p);
  return {
    position: raw[1] / 8,
    quaternion: raw[2] / 8,
    scale: raw[3] / 8,
    matrix: raw[4] / 8,
    world: raw[5] / 8,
    renderOrder: raw[6] / 8,
    flags: raw[8] / 4,
    parent: raw[10] / 4,
    first: raw[14] / 4,
    after: raw[15] / 4,
    euler: raw[16] / 8,
    order: raw[17] / 4,
  };
})();
// Euler.set's six accepted orders, matching cpp/world.hpp's EulerOrder.
const EULER_ORDERS = ["XYZ", "XZY", "YXZ", "YZX", "ZXY", "ZYX"];
// x/y/z(/w) over three or four doubles, in place of a Vector3/Quaternion's
// own plain fields: assigning x/y/z still goes through set(), since neither
// class declares them as its own fields. These live on the PROTOTYPE of a
// small subclass, not installed per instance with Object.defineProperties:
// an accessor added to one instance at a time gives every instance its own
// hidden class (confirmed slower by measurement, see bench5-compare.mjs in
// scratch) -- a shared prototype accessor over a per-instance `_p3` index
// keeps every backed vector on the same shape, the way a plain field would.
// `_p3` isn't set until after the base constructor's default `set(0,0,0)`
// runs, so these have to tolerate reading/writing before it exists.
function vecGetX() {
  return this._p3 === undefined ? 0 : heap().f64[this._p3];
}
function vecSetX(v) {
  if (this._p3 !== undefined) heap().f64[this._p3] = v;
}
function vecGetY() {
  return this._p3 === undefined ? 0 : heap().f64[this._p3 + 1];
}
function vecSetY(v) {
  if (this._p3 !== undefined) heap().f64[this._p3 + 1] = v;
}
function vecGetZ() {
  return this._p3 === undefined ? 0 : heap().f64[this._p3 + 2];
}
function vecSetZ(v) {
  if (this._p3 !== undefined) heap().f64[this._p3 + 2] = v;
}
function vecGetW() {
  return this._p3 === undefined ? 0 : heap().f64[this._p3 + 3];
}
function vecSetW(v) {
  if (this._p3 !== undefined) heap().f64[this._p3 + 3] = v;
}
class NodeVector3 extends Vector3 {}
Object.defineProperties(NodeVector3.prototype, {
  x: { configurable: true, get: vecGetX, set: vecSetX },
  y: { configurable: true, get: vecGetY, set: vecSetY },
  z: { configurable: true, get: vecGetZ, set: vecSetZ },
});
// JSON.stringify() only sees OWN properties, and x/y/z live on the
// prototype now (see above) -- toJSON() is the one hook JSON.stringify
// respects for exactly this case, so a plain Vector3's output shape is
// restored there. Plain object spread ({...v}) has no such hook and still
// won't see x/y/z; nothing outside this file spreads a position/scale/
// quaternion directly today, and reintroducing per-instance accessors to
// cover that would undo the whole speed fix above for a case that isn't
// actually used.
NodeVector3.prototype.toJSON = function () {
  return { isVector3: true, x: this.x, y: this.y, z: this.z };
};
class NodeQuaternion extends Quaternion {}
// The quaternion was just written: it is the fresh side of the pair now, so
// the record no longer derives it from euler, and rotation, if anyone has
// used it, resolves from this quaternion the next time it's read.
function quatMarkFresh(q) {
  if (q._flagsIdx === undefined) return;
  heap().u32[q._flagsIdx] &= ~NodeFlag.QuatStale;
  if (q._ownerEuler) q._ownerEuler._stale = true;
}
const quatPart = (get, set) => ({
  configurable: true,
  get,
  set(v) {
    set.call(this, v);
    quatMarkFresh(this);
  },
});
Object.defineProperties(NodeQuaternion.prototype, {
  x: quatPart(vecGetX, vecSetX),
  y: quatPart(vecGetY, vecSetY),
  z: quatPart(vecGetZ, vecSetZ),
  w: quatPart(vecGetW, vecSetW),
});
// Quaternion's own set()/toArray()/identity() touch x/y/z/w one at a time
// (Object.assign, an array literal...), which setFromEuler alone calls
// around two dozen times for one rotation.y write -- fine at native field
// speed, not fine at one heap() round trip per field. These collapse each
// call back down to a single heap() touch, matching how they're used.
function quatSet(x, y, z, w) {
  if (this._p3 === undefined)
    return Quaternion.prototype.set.call(this, x, y, z, w);
  const f = heap().f64,
    p = this._p3;
  f[p] = x;
  f[p + 1] = y;
  f[p + 2] = z;
  f[p + 3] = w;
  quatMarkFresh(this);
  return this;
}
function quatToArray() {
  if (this._p3 === undefined) return [this.x, this.y, this.z, this.w];
  const f = heap().f64,
    p = this._p3;
  return [f[p], f[p + 1], f[p + 2], f[p + 3]];
}
function quatIdentity() {
  return quatSet.call(this, 0, 0, 0, 1);
}
NodeQuaternion.prototype.set = quatSet;
NodeQuaternion.prototype.toArray = quatToArray;
NodeQuaternion.prototype.identity = quatIdentity;
// Same reasoning as NodeVector3.prototype.toJSON above.
NodeQuaternion.prototype.toJSON = function () {
  return { isQuaternion: true, x: this.x, y: this.y, z: this.z, w: this.w };
};
function backVector(isQuat, p3) {
  const v = isQuat ? new NodeQuaternion() : new NodeVector3();
  v._p3 = p3;
  return v;
}
// `elements`, cached until the heap grows out from under it: callers that
// write it index by index (compose, copy, fromArray...) then see the same
// live array every time instead of a fresh subarray per write. Same reasons
// as above for keeping the accessor functions shared, not per-instance.
function matGetElements() {
  const h = heap();
  if (this._matBuf !== h.buffer) {
    this._matCache = h.f64.subarray(this._matP3, this._matP3 + 16);
    this._matBuf = h.buffer;
  }
  return this._matCache;
}
function matSetElements(a) {
  heap().f64.set(a, this._matP3);
  this._matBuf = undefined;
}
function backMatrix(p3) {
  const m = new Matrix4();
  m._matP3 = p3;
  return Object.defineProperty(m, "elements", {
    configurable: true,
    get: matGetElements,
    set: matSetElements,
  });
}
// Property descriptors for fields that live in a C++ record (world.hpp). Put
// them on a class's prototype, never on an instance: accessors made for each
// object give each its own hidden class, which is very slow. `baseField` names
// the field that holds the record's address, in f64 units for a scalar or a
// vector and in u32 units for a flag. heap() is read each time because the
// memory can move when it grows.
function backedScalar(baseField, offset) {
  return {
    configurable: true,
    get() {
      return heap().f64[this[baseField] + offset];
    },
    set(v) {
      heap().f64[this[baseField] + offset] = v;
    },
  };
}
// Lazily builds (and caches on `cacheField`) a NodeVector3/NodeQuaternion
// the same way matrix/matrixWorld already do, so a record with many
// vector fields doesn't pay to construct all of them on every allocation
// -- only the ones a script actually reads or writes.
function backedVector(cacheField, baseField, offset, isQuat = false) {
  return {
    configurable: true,
    get() {
      return (this[cacheField] ??= backVector(
        isQuat,
        this[baseField] + offset,
      ));
    },
  };
}
// Every walk reads `visible` for every object, so the field has its own name
// here: looked up through a variable it costs several times as much.
function backFlag(bit) {
  return {
    configurable: true,
    get() {
      return !!(heap().u32[this._pu32 + NODE.flags] & bit);
    },
    set(v) {
      const u = heap().u32,
        i = this._pu32 + NODE.flags;
      u[i] = v ? u[i] | bit : u[i] & ~bit;
    },
  };
}
// Freed when the handle is collected: scenes drop objects without disposing
// them, and C++ would otherwise leak the record forever.
const nodes = new FinalizationRegistry((id) => native.wasm._nodeFree(id));
// A simple counter, unique for the life of the process, unlike a freed and
// reused node id. A uuid is made only when first read -- building thousands
// of objects a frame shouldn't pay for a string nobody asked for.
let nextObjectId = 0;
// Objects with their own updateWorldMatrix or updateMatrixWorld (a subclass
// method, or one assigned on the instance, as src/transform.js does): C++
// stops its native walk at one of these and leaves its subtree for JavaScript
// to drive. Kept by WeakRef so marking one hooked never keeps it alive.
const hookedObjects = new Set();
function markHooked(obj) {
  const u = heap().u32,
    i = obj._pu32 + NODE.flags;
  if (u[i] & NodeFlag.HookMatrix) return;
  u[i] |= NodeFlag.HookMatrix;
  hookedObjects.add(new WeakRef(obj));
}
// Only the outermost: each drives its own subtree, and the hooks in it.
function hooksUnder(root) {
  const found = [],
    u = heap().u32;
  for (const ref of hookedObjects) {
    const obj = ref.deref();
    if (!obj) {
      hookedObjects.delete(ref);
      continue;
    }
    if (obj === root) continue;
    for (let p = obj.parent; p; p = p.parent) {
      if (p === root) {
        found.push(obj);
        break;
      }
      if (u[p._pu32 + NODE.flags] & NodeFlag.HookMatrix) break;
    }
  }
  return found;
}
// Overridable the same way updateWorldMatrix is (see below): a node with its
// own updateMatrix must run that instead of C++'s compose(), while still
// reporting matrixAutoUpdate as whatever the user actually set it to.
function baseUpdateMatrix() {
  native.wasm._nodeCompose(this._id);
  this.matrixWorldNeedsUpdate = true;
}
const matrixHookedObjects = new Set();
function markMatrixHooked(obj) {
  const u = heap().u32,
    i = obj._pu32 + NODE.flags;
  u[i] |= NodeFlag.HookCompose;
  matrixHookedObjects.add(new WeakRef(obj));
}
// Includes root itself, unlike hooksUnder: there's no separate dispatch
// point that already reaches a hooked root's own updateMatrix.
function hooksMatrixUnder(root) {
  const found = [];
  for (const ref of matrixHookedObjects) {
    const obj = ref.deref();
    if (!obj) {
      matrixHookedObjects.delete(ref);
      continue;
    }
    if (obj === root) {
      found.push(obj);
      continue;
    }
    for (let p = obj.parent; p; p = p.parent)
      if (p === root) {
        found.push(obj);
        break;
      }
  }
  return found;
}
// Every live camera, so matrixWorldInverse can be refreshed after a walk
// composes matrixWorld for the whole tree in C++: Node has no camera-aware
// inverse of its own yet (Camera isn't backed onto world.hpp's Camera
// record), so this is done here, once per walk, not once per camera found.
const cameraObjects = new Set();
function markCamera(obj) {
  cameraObjects.add(new WeakRef(obj));
}
function refreshCameraInverses(root) {
  for (const ref of cameraObjects) {
    const obj = ref.deref();
    if (!obj) {
      cameraObjects.delete(ref);
      continue;
    }
    for (let p = obj; p; p = p.parent)
      if (p === root) {
        obj.matrixWorldInverse.copy(obj.matrixWorld).invert();
        break;
      }
  }
}
// The default placement step, reachable through the accessor below so a
// hook can still call its original behaviour after overriding it.
// Direct children mutation (push, splice, sort, a swap by index...) bypasses
// add()/remove(), so C++'s own sibling list can drift from this array; three
// honours it anyway, so it's reconciled here, right before a walk needs the
// native order, rather than on every mutation -- most scenes never bypass
// add()/remove(), so that path has to stay the cheap one.
function reconcileChildren(obj, u) {
  const kids = obj.children;
  let nativeId = u[obj._pu32 + NODE.first],
    i = 0;
  for (; i < kids.length; i++) {
    if (kids[i]._id !== nativeId) break;
    nativeId = u[kids[i]._pu32 + NODE.after];
  }
  if (i === kids.length && nativeId === 0) return u; // already matches in order
  let c = u[obj._pu32 + NODE.first];
  while (c) {
    const next = u[native.wasm._nodeAddress(c) / 4 + NODE.after];
    native.wasm._nodeDetach(c);
    c = next;
  }
  for (const child of kids) native.wasm._nodeAttach(obj._id, child._id);
  return heap().u32;
}
// Most objects are leaves on both sides, and need no more than that check.
// Attaching can move the engine's memory, so a view of it is passed along.
function reconcileSubtree(obj, u = heap().u32) {
  u = reconcileChildren(obj, u);
  for (const child of obj.children)
    if (child.children.length || u[child._pu32 + NODE.first])
      u = reconcileSubtree(child, u);
  return u;
}
// `whole` is ours: set when updateMatrixWorld started the walk, the only one
// that reaches other objects' own updateMatrixWorld, as in three.
function baseUpdateWorldMatrix(up, down, whole = false) {
  if (up) this.parent?.updateWorldMatrix(true, false);
  if (down) {
    reconcileSubtree(this);
    for (const hook of hooksMatrixUnder(this)) hook.updateMatrix();
    native.wasm._worldUpdate(this._id);
    for (const hook of hooksUnder(this))
      if (whole && hook.updateMatrixWorld !== baseUpdateMatrixWorld)
        hook.updateMatrixWorld(true);
      else hook.updateWorldMatrix(false, true, whole);
    refreshCameraInverses(this);
  } else {
    if (heap().u32[this._pu32 + NODE.flags] & NodeFlag.HookCompose)
      this.updateMatrix();
    native.wasm._nodePlace(this._id);
  }
  if (this.isCamera) this.matrixWorldInverse.copy(this.matrixWorld).invert();
}
function baseUpdateMatrixWorld() {
  this.updateWorldMatrix(false, true, true);
}
export { DynamicDrawUsage } from "./constants.js";
export const DoubleSide = 2,
  BackSide = 1,
  FrontSide = 0,
  SRGBColorSpace = "srgb",
  RepeatWrapping = 1000,
  NoColorSpace = "";
const colorInterface = `
#if defined(USE_COLOR) || defined(USE_COLOR_ALPHA) || defined(USE_INSTANCING_COLOR)
varying vec4 vColor;
#endif
`;
export const ShaderChunk = {
  packing,
  color_pars_vertex: colorInterface,
  color_pars_fragment: colorInterface,
  color_vertex: `
#if defined(USE_COLOR_ALPHA)
  vColor = color;
#elif defined(USE_COLOR)
  vColor = vec4(color,1.);
#elif defined(USE_INSTANCING_COLOR)
  vColor = vec4(1.);
#endif
#ifdef USE_INSTANCING_COLOR
  vColor.rgb = instanceColor * vColor.rgb;
#endif
`,
  color_fragment: `
#if defined(USE_COLOR_ALPHA) || defined(USE_COLOR)
  diffuseColor = vColor * diffuseColor;
#endif
`,
  // Directions, for shaders that include Three's helpers.
  common: `
vec3 transformDirection( in vec3 dir, in mat4 matrix ) {
  return normalize( ( matrix * vec4( dir, 0.0 ) ).xyz );
}
vec3 inverseTransformDirection( in vec3 dir, in mat4 matrix ) {
  return normalize( ( vec4( dir, 0.0 ) * matrix ).xyz );
}
`,
  cube_vert: `
varying vec3 vWorldDirection;
#include <common>
void main() {
  vWorldDirection = transformDirection( position, modelMatrix );
  #include <begin_vertex>
  #include <project_vertex>
  gl_Position.z = gl_Position.w;
}
`,
  shadowmap_vertex: "shadowWorldNormal * directionalLightShadows[ i ].shadowNormalBias",
  // The sun with its shadow, then every other light the draw sends. Built-in
  // materials include this text as it stands, so edits here reach them all.
  lights_fragment_begin: `
vec3 geometryPosition = - vViewPosition;
vec3 geometryNormal = normal;
vec3 geometryViewDir = V;
vec3 geometryClearcoatNormal = vec3( 0.0 );
#ifdef USE_CLEARCOAT
  geometryClearcoatNormal = sCoatN;
#endif
IncidentLight directLight;
DirectionalLight directionalLight = directionalLights[ 0 ];
getDirectionalLightInfo( directionalLight, directLight );
float sunLight = 1.0;
/*sun_shadow*/
directLight.color *= sunLight;
RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
for ( int i = 0; i < int( coating.w ); i ++ ) {
  int k = i * 4;
  vec4 source = lights[ k ], power = lights[ k + 1 ], axis = lights[ k + 2 ], params = lights[ k + 3 ];
  /*extended_lights*/
  if ( source.w == 0.0 ) {
    indirect += mix( axis.xyz, power.xyz, 0.5 + 0.5 * dot( normal, source.xyz ) );
    continue;
  }
  vec3 delta = source.xyz + vViewPosition;
  float dist = length( delta ), atten = 1.0;
  if ( source.w == 3.0 ) {
    directionalLight = DirectionalLight( source.xyz, power.rgb * PI );
    getDirectionalLightInfo( directionalLight, directLight );
  } else {
    directLight.direction = delta / max( dist, 0.00001 );
    directLight.color = power.rgb * PI;
    atten = 1.0 / max( pow( dist, params.y ), 0.01 );
    if ( power.w > 0.0 ) atten *= pow( max( 0.0, 1.0 - pow( dist / power.w, 4.0 ) ), 2.0 );
    if ( source.w == 2.0 ) atten *= smoothstep( axis.w, params.x, dot( directLight.direction, axis.xyz ) );
  }
  /*light_shadow*/
  directLight.color *= atten;
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
}
#if defined( RE_IndirectDiffuse )
  vec3 iblIrradiance = vec3( 0.0 );
  vec3 irradiance = indirect * PI;
#endif
#if defined( RE_IndirectSpecular )
  vec3 radiance = vec3( 0.0 );
  vec3 clearcoatRadiance = vec3( 0.0 );
#endif
`,
  // The engine samples these maps itself, unless a hook replaces the include
  // with an edited copy. It then defines the names below for that copy.
  map_fragment: `
#ifdef USE_MAP
  diffuseColor *= texture2D( map, vMapUv );
#endif
`,
  roughnessmap_fragment: `
float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  roughnessFactor *= texture2D( roughnessMap, vRoughnessMapUv ).g;
#endif
`,
  normal_fragment_maps: `
#ifdef USE_NORMALMAP_OBJECTSPACE
  normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  normal = normalize( normalMatrix * normal ) * faceDirection;
#elif defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  #if defined( USE_PACKED_NORMALMAP )
    mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
  #endif
  mapN.xy *= normalScale;
  normal = normalize( tbn * mapN );
#endif
`,
  metalnessmap_fragment: `
float metalnessFactor = metalness;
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
  isEuler = true;
  setFromQuaternion(q, order = this.order, update = true) {
    return this.setFromRotationMatrix(
      new Matrix4().makeRotationFromQuaternion(q),
      order,
      update,
    );
  }
  setFromRotationMatrix(m, order = this.order, update = true) {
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
    return this.set(...angles, order, update);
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
  set(x, y, z, order = this.order ?? "XYZ", update = true) {
    this._x = x;
    this._y = y;
    this._z = z;
    this._order = order;
    if (update) this.q.setFromEuler(this);
    this._onChangeCallback?.();
    return this;
  }
  onChange(fn) {
    this._onChangeCallback = fn;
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
      this._onChangeCallback?.();
    },
  });
// Object3D's own rotation: x/y/z/order write straight into euler/order in
// the native record and flag the quaternion stale, with no trigonometry
// and no call across to C++ at all -- place() (nodes3d.hpp) is the only
// thing that ever turns that into a quaternion, and only once, the next
// time something actually reads or writes quaternion. The other
// direction (quaternion written directly) leaves this._stale for the
// getters below to catch and resolve through the existing, unhurried
// setFromQuaternion path -- rotation is read far less often than it's
// written in a moving scene, so it can afford to be the slow side.
class NodeEuler extends Euler {}
function eulerStale(euler) {
  if (!euler._stale) return;
  euler._stale = false;
  euler.setFromQuaternion(euler.q, eulerGetOrder.call(euler), false);
  // set() has just called the quaternion stale, but here it is the source:
  // deriving it back from these angles would lose its length and its sign.
  heap().u32[euler._flagsIdx] &= ~NodeFlag.QuatStale;
}
function eulerMarkFresh(euler) {
  euler._stale = false;
  heap().u32[euler._flagsIdx] |= NodeFlag.QuatStale;
}
function eulerGetX() {
  if (this._p3 === undefined) return this._x ?? 0;
  eulerStale(this);
  return heap().f64[this._p3];
}
function eulerSetX(v) {
  if (this._p3 === undefined) {
    this._x = v;
    this.q.setFromEuler(this);
    this._onChangeCallback?.();
    return;
  }
  eulerStale(this);
  heap().f64[this._p3] = v;
  eulerMarkFresh(this);
  this._onChangeCallback?.();
}
function eulerGetY() {
  if (this._p3 === undefined) return this._y ?? 0;
  eulerStale(this);
  return heap().f64[this._p3 + 1];
}
function eulerSetY(v) {
  if (this._p3 === undefined) {
    this._y = v;
    this.q.setFromEuler(this);
    this._onChangeCallback?.();
    return;
  }
  eulerStale(this);
  heap().f64[this._p3 + 1] = v;
  eulerMarkFresh(this);
  this._onChangeCallback?.();
}
function eulerGetZ() {
  if (this._p3 === undefined) return this._z ?? 0;
  eulerStale(this);
  return heap().f64[this._p3 + 2];
}
function eulerSetZ(v) {
  if (this._p3 === undefined) {
    this._z = v;
    this.q.setFromEuler(this);
    this._onChangeCallback?.();
    return;
  }
  eulerStale(this);
  heap().f64[this._p3 + 2] = v;
  eulerMarkFresh(this);
  this._onChangeCallback?.();
}
function eulerGetOrder() {
  if (this._pu32order === undefined) return this._order ?? "XYZ";
  return EULER_ORDERS[heap().u32[this._pu32order]];
}
function eulerSetOrder(v) {
  if (this._pu32order === undefined) {
    this._order = v;
    this.q.setFromEuler(this);
    this._onChangeCallback?.();
    return;
  }
  eulerStale(this);
  heap().u32[this._pu32order] = EULER_ORDERS.indexOf(v);
  eulerMarkFresh(this);
  this._onChangeCallback?.();
}
Object.defineProperties(NodeEuler.prototype, {
  x: { configurable: true, get: eulerGetX, set: eulerSetX },
  y: { configurable: true, get: eulerGetY, set: eulerSetY },
  z: { configurable: true, get: eulerGetZ, set: eulerSetZ },
  order: { configurable: true, get: eulerGetOrder, set: eulerSetOrder },
});
NodeEuler.prototype.set = function (
  x,
  y,
  z,
  order = this.order ?? "XYZ",
  update = true,
) {
  if (this._p3 === undefined)
    return Euler.prototype.set.call(this, x, y, z, order, update);
  const f = heap().f64,
    p = this._p3;
  f[p] = x;
  f[p + 1] = y;
  f[p + 2] = z;
  heap().u32[this._pu32order] = EULER_ORDERS.indexOf(order);
  eulerMarkFresh(this);
  if (update) this._onChangeCallback?.();
  return this;
};
// position.euler/order plus quaternion's reverse link, both addressed off
// the owning Object3D's own node base (baseP3/basePu32) so writing either
// side can reach the other's staleness flag without walking back through
// the object.
function backEuler(baseP3, basePu32, q) {
  // q is linked afterwards: the constructor writes its zero angles to the
  // quaternion it is given, which would wipe what this one already holds.
  const e = new NodeEuler();
  e.q = q;
  e._p3 = baseP3 + NODE.euler;
  e._pu32order = basePu32 + NODE.order;
  e._flagsIdx = basePu32 + NODE.flags;
  q._flagsIdx = basePu32 + NODE.flags;
  q._ownerEuler = e;
  // Whatever quaternion already holds (identity on a fresh node, or
  // something written directly before rotation was ever touched) is the
  // truth until the first real read, which resolves it the normal way
  // instead of assuming a brand new record always starts at (0,0,0).
  e._stale = true;
  return e;
}
export class Object3D extends Events {
  localToWorld(v) {
    this.updateWorldMatrix(true, false);
    return v.applyMatrix4(this.matrixWorld);
  }
  worldToLocal(v) {
    this.updateWorldMatrix(true, false);
    return v.applyMatrix4(this.matrixWorld.clone().invert());
  }
  setRotationFromAxisAngle(axis, angle) {
    this.quaternion.setFromAxisAngle(axis, angle);
  }
  setRotationFromEuler(euler) {
    this.quaternion.setFromEuler(euler);
  }
  setRotationFromMatrix(m) {
    this.quaternion.setFromRotationMatrix(m);
  }
  setRotationFromQuaternion(q) {
    this.quaternion.copy(q);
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
  // Allocated first: everything below addresses into this record.
  _id = native.wasm._nodeAlloc();
  _addr = native.wasm._nodeAddress(this._id);
  _p3 = this._addr / 8;
  _pu32 = this._addr / 4;
  id = nextObjectId++;
  get uuid() {
    return (this._uuid ??= MathUtils.generateUUID());
  }
  set uuid(v) {
    this._uuid = v;
  }
  isObject3D = true;
  type = "Object3D";
  name = "";
  children = [];
  parent = null;
  userData = {};
  layers = new Layers();
  up = Object3D.DEFAULT_UP.clone();
  animations = [];
  // false by default, like three: it's set true by updateMatrix() (below and
  // in the pivot hook) and only read back, never consumed to skip work here
  // -- the native walk always recomposes every matrix every frame, with or
  // without this flag, so leaving it unread costs nothing real.
  matrixWorldNeedsUpdate = false;
  static = false;
  // position/scale/quaternion/rotation, like matrix/matrixWorld below, are
  // built only the first time something actually reads them: creating
  // thousands of objects a frame (the _create benchmark never touches any
  // of these) shouldn't pay for four sub-objects nobody asked for, and
  // nothing here needs them constructed any earlier -- the native record
  // backing them already exists the moment _addr does.
  // Freed when this handle is collected, however the scene dropped it.
  _registered = nodes.register(this, this._id, this);
  // Marks this one hooked (see hookedObjects above) if its own prototype, or
  // an instance assignment below, already gave it its own matrix walk.
  _hooked =
    (this.updateWorldMatrix !== baseUpdateWorldMatrix ||
      this.updateMatrixWorld !== baseUpdateMatrixWorld) &&
    markHooked(this);
  _matrixHooked =
    this.updateMatrix !== baseUpdateMatrix && markMatrixHooked(this);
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
    this.pivot = source.pivot !== null ? source.pivot.clone() : null;
    this.matrix.copy(source.matrix);
    this.matrixWorld.copy(source.matrixWorld);
    this.matrixAutoUpdate = source.matrixAutoUpdate;
    this.matrixWorldAutoUpdate = source.matrixWorldAutoUpdate;
    this.matrixWorldNeedsUpdate = source.matrixWorldNeedsUpdate;
    this.visible = source.visible;
    this.renderOrder = source.renderOrder;
    this.frustumCulled = source.frustumCulled;
    this.castShadow = source.castShadow;
    this.receiveShadow = source.receiveShadow;
    this.static = source.static;
    this.animations = source.animations.slice();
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
      native.wasm._nodeAttach(this._id, node._id);
      node.dispatchEvent({ type: "added" });
      this.dispatchEvent({ type: "childadded", child: node });
    }
    return this;
  }
  remove(...nodes) {
    for (const node of nodes) {
      const i = this.children.indexOf(node);
      if (i < 0) continue;
      this.children.splice(i, 1);
      node.parent = null;
      native.wasm._nodeDetach(node._id);
      node.dispatchEvent({ type: "removed" });
      this.dispatchEvent({ type: "childremoved", child: node });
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
    return this.getObjectByProperty("name", name);
  }
  getObjectById(id) {
    return this.getObjectByProperty("id", id);
  }
  getObjectByProperty(name, value) {
    if (this[name] === value) return this;
    for (const c of this.children) {
      const found = c.getObjectByProperty(name, value);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  getObjectsByProperty(name, value, result = []) {
    if (this[name] === value) result.push(this);
    for (const c of this.children) c.getObjectsByProperty(name, value, result);
    return result;
  }
  applyMatrix4(m) {
    if (this.matrixAutoUpdate) this.updateMatrix();
    this.matrix.premultiply(m);
    this.matrix.decompose(this.position, this.quaternion, this.scale);
    if (this.pivot !== null) {
      // the matrix maps the pivot to position + pivot, see updateMatrix()
      this.position.copy(this.pivot).applyMatrix4(this.matrix).sub(this.pivot);
    }
    return this;
  }
  updateMatrix() {
    this.matrix.compose(this.position, this.quaternion, this.scale);
    this.matrixWorldNeedsUpdate = true;
  }
  getWorldPosition(out) {
    this.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(this.matrixWorld);
  }
  // Matches three.js exactly: world-space eye/target (not local position,
  // so a parented object still looks the right way), cameras and lights
  // facing -Z at the target the way their view/shadow matrices need, every
  // other kind of object facing +Z at it instead, and -- since the result
  // above is a world-space orientation but quaternion is local -- the
  // parent's own world rotation divided back out before it's stored.
  lookAt(...args) {
    const target = args[0]?.isVector3 ? args[0] : new Vector3(...args);
    const parent = this.parent;
    this.updateWorldMatrix(true, false);
    const position = new Vector3().setFromMatrixPosition(this.matrixWorld);
    const m = new Matrix4();
    if (this.isCamera || this.isLight) m.lookAt(position, target, this.up);
    else m.lookAt(target, position, this.up);
    this.quaternion.setFromRotationMatrix(m);
    if (parent) {
      const parentQuat = new Quaternion();
      parent.matrixWorld.decompose(new Vector3(), parentQuat, new Vector3());
      this.quaternion.premultiply(parentQuat.invert());
    }
    return this;
  }
  applyQuaternion(q) {
    this.quaternion.premultiply(q);
    return this;
  }
  rotateOnWorldAxis(axis, angle) {
    this.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, angle));
    return this;
  }
  // Reparents object while preserving its world transform, exactly as
  // three.js's own attach does: undo this object's world matrix, redo the
  // child's old parent's, so the net transform the child ends up with
  // (relative to its new parent, me) looks the same from outside as before.
  attach(object) {
    this.updateWorldMatrix(true, false);
    const m = this.matrixWorld.clone().invert();
    if (object.parent !== null) {
      object.parent.updateWorldMatrix(true, false);
      m.multiply(object.parent.matrixWorld);
    }
    object.applyMatrix4(m);
    object.removeFromParent();
    this.add(object);
    object.updateWorldMatrix(false, true);
    return this;
  }
  traverseAncestors(f) {
    const parent = this.parent;
    if (parent !== null) {
      f(parent);
      parent.traverseAncestors(f);
    }
  }
  onBeforeRender() {}
  onAfterRender() {}
  intersectsFrustum() { return true; }
  onBeforeShadow() {}
  onAfterShadow() {}
  // frustumCulled, up and the two derived matrices above stay plain: nothing
  // in world.hpp's Node backs them yet.
  frustumCulled = true;
  toJSON(meta) { return serializeObject(this,meta); }
  // Every new object's own `up` starts as a clone of this (see the field
  // above) -- projects set it once, globally, before creating objects.
  static DEFAULT_UP = new Vector3(0, 1, 0);
  // Deprecated in three itself (r188): reading/writing these warns there but
  // no longer changes anything, even in real three -- matrixAutoUpdate and
  // matrixWorldAutoUpdate are per-object flags now. Accepted here too, so a
  // project that still touches them doesn't throw; not worth a warning for
  // a three.js-side deprecation that has no effect on this engine either.
  static DEFAULT_MATRIX_AUTO_UPDATE = true;
  static DEFAULT_MATRIX_WORLD_AUTO_UPDATE = true;
}
// Matches three: a no-op by default, left for Mesh/Points/Line to override
// with the real geometric test. Set on the prototype, not as a class field:
// a class field would become an own property on every instance (set during
// Object3D's share of the constructor chain), which would shadow any
// subclass's own `raycast()` method -- exactly the override this exists to
// detect. On the prototype, every untouched instance still resolves to this
// exact `baseRaycast` reference, so Raycaster can tell "really overridden"
// from "inherited default" with one `!==` and keep its C++ fast path for
// ordinary meshes, while a subclass method (or an instance assignment like
// `mesh.raycast = () => {}`) correctly takes priority over it.
Object3D.prototype.raycast = baseRaycast;
Object.defineProperties(Object3D.prototype, {
  visible: backFlag(NodeFlag.Shown),
  castShadow: backFlag(NodeFlag.CastsShadow),
  receiveShadow: backFlag(NodeFlag.TakesShadow),
  matrixAutoUpdate: backFlag(NodeFlag.OwnMatrix),
  matrixWorldAutoUpdate: backFlag(NodeFlag.WorldUpdates),
  renderOrder: backedScalar("_p3", NODE.renderOrder),
  position: backedVector("_position", "_p3", NODE.position),
  scale: backedVector("_scale", "_p3", NODE.scale),
  // Resolved first every time, in the one call nodeResolveQuaternion makes
  // cheap once rotation.x/y/z hasn't touched euler since: a no-op read of
  // the flag in C++ when nothing is stale, and the trig conversion
  // (nodes3d.hpp's resolveQuaternion, the same one place() already uses)
  // only when it is.
  quaternion: {
    configurable: true,
    get() {
      native.wasm._nodeResolveQuaternion(this._id);
      if (this._quaternion === undefined) {
        this._quaternion = backVector(true, this._p3 + NODE.quaternion);
        this._quaternion._flagsIdx = this._pu32 + NODE.flags;
      }
      return this._quaternion;
    },
  },
  // Built from (and cross-linked to) whichever quaternion already exists,
  // lazily getting one if this is the first of the pair anyone's touched.
  rotation: {
    configurable: true,
    get() {
      return (this._rotation ??= backEuler(
        this._p3,
        this._pu32,
        this.quaternion,
      ));
    },
  },
  normalMatrix: {
    configurable: true,
    get() {
      return (this._normalMatrix ??= new Matrix3());
    },
  },
  modelViewMatrix: {
    configurable: true,
    get() {
      return (this._modelViewMatrix ??= new Matrix4());
    },
  },
  // Some helpers (CameraHelper, the *LightHelpers) deliberately alias this
  // to another object's matrixWorld, with matrixAutoUpdate turned off, so
  // their own world transform tracks that object's live current value.
  // Reads give back the exact object assigned, same as a plain field would;
  // keeping the native record in step with it reuses the updateMatrix hook
  // below, since the same "run instead of compose()" need is just a copy
  // this time, not a C++ callback -- recognisable here because it's set
  // through this setter, not landed yet because something else wrote it.
  matrix: {
    configurable: true,
    get() {
      return "_matrixAlias" in this
        ? this._matrixAlias
        : (this._matrix ??= backMatrix(this._p3 + NODE.matrix));
    },
    set(m) {
      this._matrixAlias = m;
      this.updateMatrix = function () {
        heap().f64.set(m.elements, this._p3 + NODE.matrix);
      };
    },
  },
  matrixWorld: {
    configurable: true,
    get() {
      return (this._matrixWorld ??= backMatrix(this._p3 + NODE.world));
    },
  },
  // null by default (no offset); setting one installs a JS updateMatrix
  // that composes exactly like three's, then re-centres the translation on
  // the pivot (matches Object3D.js's own formula). That's a per-instance
  // updateMatrix assignment, so it goes through the existing hook below and
  // only this object pays for leaving C++'s fast compose() -- every object
  // that never touches .pivot is untouched.
  pivot: {
    configurable: true,
    get() {
      return this._pivot ?? null;
    },
    set(p) {
      this._pivot = p;
      if (p !== null && !this._pivotHooked) {
        this._pivotHooked = true;
        this.updateMatrix = function () {
          this.matrix.compose(this.position, this.quaternion, this.scale);
          const pv = this._pivot;
          if (pv !== null) {
            const te = this.matrix.elements;
            te[12] += pv.x - te[0] * pv.x - te[4] * pv.y - te[8] * pv.z;
            te[13] += pv.y - te[1] * pv.x - te[5] * pv.y - te[9] * pv.z;
            te[14] += pv.z - te[2] * pv.x - te[6] * pv.y - te[10] * pv.z;
          }
          this.matrixWorldNeedsUpdate = true;
        };
      }
    },
  },
  // Reachable through the getter so an instance override (as
  // src/transform.js assigns on a helper) can still call the original.
  updateWorldMatrix: {
    configurable: true,
    get() {
      return this._uwm ?? baseUpdateWorldMatrix;
    },
    set(fn) {
      this._uwm = fn;
      markHooked(this);
    },
  },
  updateMatrixWorld: {
    configurable: true,
    get() {
      return this._umw ?? baseUpdateMatrixWorld;
    },
    set(fn) {
      this._umw = fn;
      markHooked(this);
    },
  },
  updateMatrix: {
    configurable: true,
    get() {
      return this._um ?? baseUpdateMatrix;
    },
    set(fn) {
      this._um = fn;
      markMatrixHooked(this);
    },
  },
});
export class Scene extends Object3D {
  type = "Scene";
  isScene = true;
  backgroundRotation = new Euler();
  backgroundIntensity = 1;
  backgroundBlurriness = 0;
}
export class Group extends Object3D {
  type = "Group";
  isGroup = true;
}
export class BundleGroup extends Group {
  isBundleGroup = true;
  type = "BundleGroup";
  static = true;
  version = 0;
  set needsUpdate(value) { if (value===true) this.version++; }
}
export class ClippingGroup extends Group {
  isClippingGroup = true;
  clippingPlanes = [];
  enabled = true;
  clipIntersection = false;
  clipShadows = false;
  copy(source,recursive = true) {
    super.copy(source,recursive);
    this.clippingPlanes = source.clippingPlanes.map(plane => plane.clone());
    this.enabled = source.enabled;
    this.clipIntersection = source.clipIntersection;
    this.clipShadows = source.clipShadows;
    return this;
  }
}
export class Camera extends Object3D {
  type = "Camera";
  coordinateSystem = 2000;
  _reversedDepth = false;
  get reversedDepth() { return this._reversedDepth; }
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
      "_reversedDepth",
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
  _camera = markCamera(this);
}
export class PerspectiveCamera extends Camera {
  type = "PerspectiveCamera";
  zoom = 1;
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
  getViewBounds(distance,minimum,maximum) {
    const corner = new Vector3();
    for (const [sign,target] of [[-1,minimum],[1,maximum]]) {
      corner.set(sign,sign,.5).applyMatrix4(this.projectionMatrixInverse);
      target.set(corner.x,corner.y).multiplyScalar(-distance/corner.z);
    }
  }
  getViewSize(distance,target) {
    const minimum = new Vector2();
    this.getViewBounds(distance,minimum,target);
    return target.sub(minimum);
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
    if (this.filmOffset) left += this.near*this.filmOffset/this.getFilmWidth();
    this.projectionMatrix.makePerspective(
      left, left+w, top, top-h, this.near, this.far,
      this.coordinateSystem, this.reversedDepth,
    );
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
export class OrthographicCamera extends Camera {
  type = "OrthographicCamera";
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
    this.projectionMatrix.makeOrthographic(
      left, right, top, bottom, this.near, this.far,
      this.coordinateSystem, this.reversedDepth,
    );
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
// Shadow consumers see normalized texture coordinates. The shared raster
// shaders require a separate -w..w clip matrix until perspective division.
const pointFaces = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
export class LightShadow {
  map = null;
  mapPass = null;
  mapType = 1009;
  matrix = new Matrix4();
  _clipMatrix = new Matrix4();
  _frustum = new Frustum();
  _frameExtents = new Vector2(1,1);
  _viewports = [new Vector4(0,0,1,1)];
  mapSize = new Vector2(512,512);
  intensity = 1;
  bias = 0;
  biasNode = null;
  normalBias = 0;
  radius = 1;
  blurSamples = 8;
  autoUpdate = true;
  needsUpdate = false;
  constructor(camera) {
    this.camera = camera;
  }
  getCamera() { return this.camera; }
  getFrameExtents() { return this._frameExtents; }
  getViewportCount() { return this._viewports.length; }
  getViewport(index) { return this._viewports[index]; }
  getFrustum() { return this._frustum; }
  updateMatrices(light,face=0) {
    const camera = this.camera;
    const position = light.getWorldPosition(camera.position);
    const target = new Vector3();
    if (light.isPointLight) {
      const dir = pointFaces[face];
      if (!dir) throw RangeError("Invalid point shadow face");
      const vertical = face===2 || face===3;
      camera.up.set(0,vertical ? 0 : 1,vertical ? 1 : 0);
      target.fromArray(dir).add(position);
    } else light.target.getWorldPosition(target);
    if (light.isSpotLight) {
      camera.fov = 360/Math.PI*light.angle*(this.focus ?? 1);
      if (light.isProjectorLight) this.aspect=light.projectionAspect();
      camera.aspect = this.mapSize.x/this.mapSize.y*(this.aspect ?? 1);
    }
    if (light.isPointLight || light.isSpotLight) camera.far = light.distance || camera.far;
    camera.updateProjectionMatrix?.();
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    const clip = this._clipMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth);
    const zeroToOne = camera.coordinateSystem===2001 || camera.reversedDepth;
    this.matrix.set(.5,0,0,.5, 0,.5,0,.5, 0,0,zeroToOne?1:.5,zeroToOne?0:.5, 0,0,0,1).multiply(clip);
    if (zeroToOne) {
      const m = clip.elements, sign = camera.reversedDepth ? -1 : 1;
      for (let i=0; i<16; i+=4) m[i+2] = sign*(2*m[i+2]-m[i+3]);
    }
  }
  copy(source) {
    this.camera = source.camera?.clone();
    this.mapSize.copy(source.mapSize);
    for (const key of ["intensity","bias","biasNode","normalBias","radius","blurSamples","mapType",
      "autoUpdate","needsUpdate","focus","aspect","isDirectionalLightShadow","isSpotLightShadow",
      "isPointLightShadow"])
      if (key in source) this[key] = source[key];
    return this;
  }
  clone() { return new this.constructor().copy(this); }
  toJSON() {
    const c = this.camera, camera = c.toJSON().object;
    delete camera.matrix;
    for (const key of ["name","castShadow","receiveShadow","visible","frustumCulled","renderOrder","static","matrixAutoUpdate"])
      camera[key] = c[key];
    const data = {mapSize:this.mapSize.toArray(),camera};
    for (const key of ["intensity","bias","normalBias","radius","blurSamples","mapType","focus","aspect"])
      if (key in this) data[key] = this[key];
    return data;
  }
  dispose() {
    this.map?.dispose();
    this.mapPass?.dispose();
  }
}
export class Light extends Object3D {
  static registerNode(node) { this.prototype._lightNode=node; }
  _createShadowMaterial() { return new NodeMaterial(); }
  type = "Light";
  isLight = true;
  constructor(color, intensity = 1) {
    super();
    this.color = new Color(color);
    this.intensity = intensity;
  }
  copy(source, recursive) {
    super.copy(source, recursive);
    this.color.copy(source.color);
    this.intensity = source.intensity;
    // Its own target, as Three does: whoever clones a light places both.
    if (source.target) this.target = source.target.clone();
    if (source.shadow) this.shadow = source.shadow.clone();
    return this;
  }
  dispose() {
    this.shadow?.dispose();
    this.dispatchEvent({ type: "dispose" });
  }
}
export class AmbientLight extends Light {
  type = "AmbientLight";
  isAmbientLight = true;
}
export class DirectionalLight extends Light {
  type = "DirectionalLight";
  isDirectionalLight = true;
  shadow = Object.assign(new LightShadow(new OrthographicCamera(-5,5,5,-5,.5,500)),
    {isDirectionalLightShadow:true});
  target = new Object3D();
  constructor(...args) {
    super(...args);
    this.position.y = 1;
  }
}
export class Material extends Events {
  id = nextObjectId++;
  get uuid() {
    return (this._uuid ??= MathUtils.generateUUID());
  }
  set uuid(v) {
    this._uuid = v;
  }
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
  type = "Material";
  constructor({ color, emissive = 0, ...opts } = {}) {
    super();
    this.color = new Color(color);
    this.emissive = new Color(emissive);
    this.emissiveIntensity = 1;
    Object.assign(this, opts);
  }
  copy(source) {
    for (const [key,value] of Object.entries(source)) {
      if (["id","_uuid","uuid","version"].includes(key) || key.startsWith("is")) continue;
      if (key === "userData") this.userData = JSON.parse(JSON.stringify(value));
      else if (value?.isColor || value?.isVector2 || value?.isVector3 || value?.isVector4 ||
          value?.isEuler || value?.isMatrix3 || value?.isMatrix4)
        this[key] = value.clone();
      else if (key === "clippingPlanes" && value) this[key] = value.map(plane => plane.clone());
      else if (Array.isArray(value)) this[key] = value.slice();
      else this[key] = value;
    }
    return this;
  }
  clone() { return new this.constructor().copy(this); }
  fromJSON(json, textures = {}) {
    const types = {v2:Vector2,v3:Vector3,v4:Vector4,m3:Matrix3,m4:Matrix4};
    const get = id => textures instanceof Map ? textures.get(id) :
      Object.hasOwn(textures,id) ? textures[id] : null;
    for (const [key,value] of Object.entries(json)) {
      if (["metadata","type","id","version","inputNodes","nodes","textures","images","__proto__","constructor","prototype"].includes(key) ||
          key.startsWith("is") || typeof this[key] === "function") continue;
      if (key === "uniforms") {
        this.uniforms = Object.fromEntries(Object.entries(value).map(([name,u]) => {
          const Type = Object.hasOwn(types,u.type) && types[u.type];
          const v = u.type === "t" ? get(u.value) : u.type === "c" ? new Color(u.value) :
            Type ? new Type().fromArray(u.value) : u.value;
          return [name,{value:v}];
        }));
      } else if (typeof value === "string" && /^(?:map|matcap|.*Map)$/.test(key))
        this[key] = get(value);
      else if (this[key]?.isColor) this[key].set(value);
      else if (Array.isArray(value) && this[key]?.fromArray) this[key].fromArray(value);
      else if (key === "normalScale" || key === "clearcoatNormalScale")
        this[key] = Array.isArray(value) ? new Vector2().fromArray(value) : new Vector2(value,value);
      else if (key === "vertexColors") this[key] = !!value;
      else this[key] = value;
    }
    return this;
  }
  // Colours and vectors keep their own object, and take the new value.
  setValues(values = {}) {
    for (const [key, value] of Object.entries(values)) {
      const now = this[key];
      if (value === undefined)
        console.warn(`3cpp: no value was given for the material's ${key}`);
      else if (now?.isColor) now.set(value);
      else if (
        value?.constructor === now?.constructor &&
        (now?.isVector2 || now?.isVector3 || now?.isEuler)
      )
        now.copy(value);
      else this[key] = value;
    }
  }
  onBeforeCompile() {}
  onBeforeRender() {}
  customProgramCacheKey() {
    return this.onBeforeCompile.toString();
  }
  set needsUpdate(v) {
    if (v) this.version++;
  }
  toJSON(meta) { return serializeMaterial(this,meta); }
}
export class MeshBasicMaterial extends Material {
  type = "MeshBasicMaterial";
  isMeshBasicMaterial = true;
  constructor({ envMapRotation, ...opts } = {}) {
    super(opts);
    this.envMapRotation = envMapRotation?.clone() ?? new Euler();
  }
}
export class MeshNormalMaterial extends Material {
  type = "MeshNormalMaterial";
  isMeshNormalMaterial = true;
  constructor(opts) {
    super({normalMap:null,normalScale:new Vector2(1,1),bumpMap:null,bumpScale:1,
      displacementMap:null,displacementScale:1,displacementBias:0,
      flatShading:false,fog:false,wireframe:false,wireframeLinewidth:1,...opts});
  }
}
export class MeshMatcapMaterial extends Material {
  type = "MeshMatcapMaterial";
  isMeshMatcapMaterial = true;
  constructor(opts) {
    super({matcap:null,map:null,normalMap:null,normalScale:new Vector2(1,1),
      bumpMap:null,bumpScale:1,alphaMap:null,displacementMap:null,displacementScale:1,
      displacementBias:0,flatShading:false,fog:true,...opts});
  }
}
export class ShadowMaterial extends Material {
  type = "ShadowMaterial";
  isShadowMaterial = true;
  constructor(opts = {}) {
    super({ color: 0x000000, transparent: true, fog: true, ...opts });
  }
}
export class MeshStandardMaterial extends Material {
  type = "MeshStandardMaterial";
  isMeshStandardMaterial = true;
  constructor(opts) {
    super({ roughness: 1, metalness: 0, ...opts });
  }
}
export class MeshPhysicalMaterial extends MeshStandardMaterial {
  type = "MeshPhysicalMaterial";
  isMeshPhysicalMaterial = true;
  get iridescenceThicknessMinimum() { return this.iridescenceThicknessRange[0]; }
  set iridescenceThicknessMinimum(value) { this.iridescenceThicknessRange[0] = value; }
  get iridescenceThicknessMaximum() { return this.iridescenceThicknessRange[1]; }
  set iridescenceThicknessMaximum(value) { this.iridescenceThicknessRange[1] = value; }
  constructor({ sheenColor, specularColor, attenuationColor, ...opts } = {}) {
    super({
      diffuseRoughness: 0,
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
  type = "MeshToonMaterial";
  isMeshToonMaterial = true;
  _createOutlineMaterial() { return new NodeMaterial({side:BackSide}); }
}
export class NodeMaterial extends withNodes(Material) {
  type = "NodeMaterial";
  constructor(opts) { super({ lights:false, ...opts }); }
  static [Symbol.hasInstance](value) {
    return this === NodeMaterial ? !!value?.isNodeMaterial && !value.isNodeMaterialInstance : super[Symbol.hasInstance](value);
  }
}
export class ShadowNodeMaterial extends withNodes(ShadowMaterial) {
  type = "ShadowNodeMaterial";
  isShadowNodeMaterial = true;
  constructor(opts) { super({lights:true,...opts}); }
}
export class MeshBasicNodeMaterial extends withNodes(MeshBasicMaterial) {
  type = "MeshBasicNodeMaterial";
  isMeshBasicNodeMaterial = true;
}
export class MeshNormalNodeMaterial extends withNodes(MeshNormalMaterial) {
  type = "MeshNormalNodeMaterial";
  isMeshNormalNodeMaterial = true;
}
export class MeshMatcapNodeMaterial extends withNodes(MeshMatcapMaterial) {
  type = "MeshMatcapNodeMaterial";
  isMeshMatcapNodeMaterial = true;
}
export class MeshStandardNodeMaterial extends withNodes(MeshStandardMaterial) {
  type = "MeshStandardNodeMaterial";
  isMeshStandardNodeMaterial = true;
}
export class MeshPhysicalNodeMaterial extends withNodes(MeshPhysicalMaterial) {
  type = "MeshPhysicalNodeMaterial";
  isMeshPhysicalNodeMaterial = true;
  get useClearcoat() { return this.clearcoat>0 || this.clearcoatNode!=null; }
  get useDiffuseRoughness() { return this.diffuseRoughness>0 || this.diffuseRoughnessNode!=null; }
  get useIridescence() { return this.iridescence>0 || this.iridescenceNode!=null; }
  get useSheen() { return this.sheen>0 || this.sheenNode!=null; }
  get useAnisotropy() { return this.anisotropy>0 || this.anisotropyNode!=null; }
  get useTransmission() { return this.transmission>0 || this.transmissionNode!=null; }
  get useDispersion() { return this.dispersion>0 || this.dispersionNode!=null; }
  get useRetroreflection() { return this.retroreflectivity>0 || this.retroreflectivityNode!=null; }
}
export class MeshToonNodeMaterial extends withNodes(MeshToonMaterial) {
  type = "MeshToonNodeMaterial";
  isMeshToonNodeMaterial = true;
}
export class MeshLambertMaterial extends Material {
  type = "MeshLambertMaterial";
  isMeshLambertMaterial = true;
}
export class MeshPhongMaterial extends Material {
  type = "MeshPhongMaterial";
  isMeshPhongMaterial = true;
  constructor({ specular = 0x111111, shininess = 30, ...opts } = {}) {
    super(opts);
    this.specular = new Color(specular);
    this.shininess = shininess;
  }
}
export class LineBasicMaterial extends Material {
  type = "LineBasicMaterial";
  isLineBasicMaterial = true;
}
export class PointsMaterial extends Material {
  type = "PointsMaterial";
  isPointsMaterial = true;
}
export class MeshLambertNodeMaterial extends withNodes(MeshLambertMaterial) {
  type = "MeshLambertNodeMaterial";
  isMeshLambertNodeMaterial = true;
}
export class MeshPhongNodeMaterial extends withNodes(MeshPhongMaterial) {
  type = "MeshPhongNodeMaterial";
  isMeshPhongNodeMaterial = true;
  constructor(opts) {
    super(opts);
    this.specularNode ??= null;
    this.shininessNode ??= null;
  }
}
export class LineBasicNodeMaterial extends withNodes(LineBasicMaterial) {
  type = "LineBasicNodeMaterial";
  isLineBasicNodeMaterial = true;
}
export class PointsNodeMaterial extends withPointNodes(PointsMaterial) {
  type = "PointsNodeMaterial";
  isPointsNodeMaterial = true;
}
class Drawable extends Object3D {
  intersectsFrustum(frustum) { return frustum.intersectsObject(this); }
  copy(source, recursive = true) {
    super.copy(source, recursive);
    this.geometry = source.geometry;
    this.morphTargetInfluences = source.morphTargetInfluences?.slice();
    this.morphTargetDictionary = source.morphTargetDictionary && {...source.morphTargetDictionary};
    this.material = Array.isArray(source.material)
      ? source.material.slice()
      : source.material;
    return this;
  }
  constructor(geometry, material) {
    super();
    this.geometry = geometry;
    this.material = material;
    this.updateMorphTargets();
  }
  // Fills morphTargetDictionary/morphTargetInfluences from the geometry's
  // morphAttributes, so a loader's morph tracks (named ".morphTargetInfluences[x]")
  // have something to bind to. Safe to call again if morphAttributes changes.
  updateMorphTargets() {
    const keys = Object.keys(this.geometry.morphAttributes);
    if (!keys.length) return;
    const first = this.geometry.morphAttributes[keys[0]];
    if (!first) return;
    this.morphTargetInfluences = [];
    this.morphTargetDictionary = {};
    first.forEach((attr, i) => {
      this.morphTargetInfluences.push(0);
      this.morphTargetDictionary[attr.name || String(i)] = i;
    });
  }
}
export class Mesh extends Drawable {
  type = "Mesh";
  // Matches three.js: a geometry- or material-less Mesh is still usable
  // (raycast, render, clone...) instead of throwing the moment something
  // reads a property of an undefined material.
  constructor(
    geometry = new BufferGeometry(),
    material = new MeshBasicMaterial(),
  ) {
    super(geometry, material);
  }
  // CPU-side vertex read with the current morph (but not skin) state baked
  // in -- used for raycasting and bounding volumes, not for rendering
  // (which blends morphs on the GPU instead). SkinnedMesh adds skinning
  // in its own override, same as three's.
  getVertexAttribute(name, i, out) {
    const g = this.geometry,
      morph = g.morphAttributes[name],
      influences = this.morphTargetInfluences;
    out.fromBufferAttribute(g.attributes[name], i);
    if (!morph || !influences) return out;
    const sum = new out.constructor().setScalar(0),
      next = new out.constructor();
    morph.forEach((attr, m) => {
      const influence = influences[m];
      if (!influence) return;
      next.fromBufferAttribute(attr, i);
      sum.addScaledVector(
        g.morphTargetsRelative ? next : next.sub(out),
        influence,
      );
    });
    return out.add(sum);
  }
  getVertexPosition(i, out) {
    return this.getVertexAttribute("position", i, out);
  }
  isMesh = true;
}
// The field-shadowing trap class fields fall into (see raycast's own
// comment above Object3D.prototype.raycast = baseRaycast): assigned on the
// prototype, after the class closes, not as a class field.
Mesh.prototype.raycast = meshRaycast;
export class Points extends Drawable {
  type = "Points";
  constructor(
    geometry = new BufferGeometry(),
    material = new PointsMaterial(),
  ) {
    super(geometry, material);
  }
  isPoints = true;
}
export class Line extends Drawable {
  type = "Line";
  constructor(
    geometry = new BufferGeometry(),
    material = new LineBasicMaterial(),
  ) {
    super(geometry, material);
  }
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
  type = "LineLoop";
  isLineLoop = true;
}
export class LineSegments extends Line {
  type = "LineSegments";
  isLineSegments = true;
}
export class InstancedMesh extends Mesh {
  // Around every copy when last asked for. Call computeBoundingBox() again
  // after moving them.
  boundingBox = null;
  copy(source, recursive = true) {
    super.copy(source, recursive);
    this.boundingBox = source.boundingBox?.clone() ?? null;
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
  // Unlike a plain Mesh, each instance can have its own morph weights, so
  // there's no single shared morphTargetInfluences to fill in here - the
  // weights live per-instance in morphTexture instead (set via setMorphAt).
  updateMorphTargets() {}
  setMorphAt(i, object) {
    const influences = object.morphTargetInfluences,
      stride = influences.length + 1; // the base influence, then every weight
    this.morphTexture ??= new DataTexture(
      new Float32Array(stride * this.count),
      stride,
      this.count,
      RedFormat,
      FloatType,
    );
    const sum = influences.reduce((a, b) => a + b, 0),
      base = this.geometry.morphTargetsRelative ? 1 : 1 - sum,
      at = stride * i;
    this.morphTexture.image.data[at] = base;
    this.morphTexture.image.data.set(influences, at + 1);
    this.morphTexture.needsUpdate = true;
    return this;
  }
  getMorphAt(i, object) {
    const influences = object.morphTargetInfluences,
      stride = influences.length + 1,
      at = stride * i + 1; // skip the base influence this method doesn't report
    for (let j = 0; j < influences.length; j++)
      influences[j] = this.morphTexture.image.data[at + j];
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
export class CanvasTexture extends Texture {
  isCanvasTexture = true;
  constructor(canvas, ...options) {
    super(canvas, ...options);
    this.needsUpdate = true;
  }
}
export class Fog {
  name = "";
  isFog = true;
  clone() { return new this.constructor(this.color,this.near,this.far); }
  toJSON() { return {type:"Fog",name:this.name,color:this.color.getHex(),near:this.near,far:this.far}; }
  constructor(color, near = 1, far = 1000) {
    this.color = new Color(color);
    this.near = near;
    this.far = far;
  }
}
export const REVISION = "3cpp-0.1",
  MirroredRepeatWrapping = 1002;
export class ExternalTexture extends Texture {
  isExternalTexture = true;
  constructor(handle) {
    super();
    this.sourceTexture = handle;
  }
}
export class LOD extends Object3D {
  type = "LOD";
  isLOD = true;
  levels = [];
  autoUpdate = true;
  _currentLevel = 0;
  copy(source) {
    super.copy(source,false);
    this.clear();
    this.levels = [];
    for (const {object,distance,hysteresis} of source.levels)
      this.addLevel(object.clone(),distance,hysteresis);
    this.autoUpdate = source.autoUpdate;
    this._currentLevel = 0;
    return this;
  }
  addLevel(object, distance = 0, hysteresis = 0) {
    this.levels.push({ object, distance:Math.abs(distance), hysteresis });
    this.levels.sort((a,b)=>a.distance-b.distance);
    this.add(object);
    return this;
  }
  removeLevel(distance) {
    const i = this.levels.findIndex(level=>level.distance===distance);
    if (i<0) return false;
    const [level] = this.levels.splice(i,1);
    this.remove(level.object);
    this._currentLevel = Math.max(0,Math.min(this._currentLevel,this.levels.length-1));
    return true;
  }
  getCurrentLevel() { return this._currentLevel; }
  _level(distance) {
    for (let i=1; i<this.levels.length; ++i) {
      const level = this.levels[i];
      const threshold = level.distance * (level.object.visible ? 1-level.hysteresis : 1);
      if (distance<threshold) return i-1;
    }
    return this.levels.length-1;
  }
  getObjectForDistance(distance) {
    return this.levels[this._level(distance)]?.object ?? null;
  }
  raycast(raycaster,hits) {
    const position = new Vector3().setFromMatrixPosition(this.matrixWorld);
    this.getObjectForDistance(raycaster.ray.origin.distanceTo(position))?.raycast(raycaster,hits);
  }
  update(camera) {
    if (!this.levels.length) return;
    const distance = this.getWorldPosition(new Vector3()).distanceTo(
      camera.getWorldPosition(new Vector3()),
    )/(camera.zoom ?? 1);
    this._currentLevel = this._level(distance);
    this.levels.forEach(({object},i)=>object.visible=i===this._currentLevel);
  }
}
export class HemisphereLight extends Light {
  type = "HemisphereLight";
  isHemisphereLight = true;
  constructor(sky, ground, intensity) {
    super(sky, intensity);
    this.groundColor = new Color(ground);
    this.position.y = 1;
  }
  copy(source, recursive) {
    super.copy(source, recursive);
    this.groundColor.copy(source.groundColor);
    return this;
  }
}
const localShadow = (fov) =>
  new LightShadow(new PerspectiveCamera(fov, 1, 0.5, 500));
export class PointLight extends Light {
  type = "PointLight";
  isPointLight = true;
  shadow = Object.assign(localShadow(90),{isPointLightShadow:true});
  constructor(color, intensity = 1, distance = 0, decay = 2) {
    super(color, intensity);
    Object.assign(this, { distance, decay });
  }
  copy(source, recursive) {
    super.copy(source, recursive);
    const { distance, decay } = source;
    return Object.assign(this, { distance, decay });
  }
  // In lumens.
  get power() {
    return this.intensity * 4 * Math.PI;
  }
  set power(power) {
    this.intensity = power / (4 * Math.PI);
  }
}
export class SpotLight extends PointLight {
  type = "SpotLight";
  isSpotLight = true;
  map = null;
  isPointLight = false;
  shadow = Object.assign(localShadow(50),{isSpotLightShadow:true,focus:1,aspect:1});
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
  copy(source, recursive) {
    super.copy(source, recursive);
    const { angle, penumbra, map, colorNode } = source;
    return Object.assign(this, { angle, penumbra, map, colorNode });
  }
  get power() {
    return this.intensity * Math.PI;
  }
  set power(power) {
    this.intensity = power / Math.PI;
  }
}
export class FogExp2 {
  name = "";
  isFogExp2 = true;
  toJSON() { return {type:"FogExp2",name:this.name,color:this.color.getHex(),density:this.density}; }
  constructor(color, density = 0.00025) {
    this.color = new Color(color);
    this.density = density;
  }
  clone() {
    return new FogExp2(this.color, this.density);
  }
}
