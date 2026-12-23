// Default property values three sets that 3cpp's classes (core.js,
// resources.js: storage's/parts' files) don't, so project code that reads
// one before ever setting it (`material.size *= 2`) gets three's real
// default instead of undefined. Added as prototype defaults, never as
// instance fields: a class that already assigns its own default (e.g.
// DataTexture's own unpackAlignment) still shadows these with its own
// value, and nothing here touches core.js/resources.js themselves.
//
// defaults-cases.json holds the bulk of this: for every three class with a
// 3cpp equivalent, every own property that's a primitive or null in a fresh
// three instance but undefined in a fresh 3cpp one (see
// scratchpad/compat/gen-defaults.mjs, not committed, for how it was
// produced). Object-valued defaults (a Color, Vector2, Euler) need their own
// per-instance accessor below instead, since copying a single shared object
// onto a prototype would let one material's edit leak into every other.
// Ported from three@0.188.0 (MIT, see THREE-LICENSE).
import {
  Material,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  MeshBasicMaterial,
  MeshToonMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  LineBasicMaterial,
  PointsMaterial,
  Scene,
  Texture,
  PointLight,
  SpotLight,
  Euler,
  CanvasTexture,
  DataTexture,
  ExternalTexture,
  Fog,
  FogExp2,
} from "./core.js";
import { ShaderMaterial, DepthTexture, Data3DTexture } from "./resources.js";
import { MathUtils, Color, Vector2 } from "./math.js";
// A JSON import attribute, not readFileSync: this module is also bundled
// into the browser build (esbuild 0.28 understands this syntax and inlines
// the JSON as a plain object; node:fs doesn't exist in that target).
import cases from "./defaults-cases.json" with { type: "json" };

// A prototype default that doesn't become an own enumerable property on
// every instance (Object.assign would), so `for...in` and spread over a
// material/texture/scene don't suddenly pick up ~20 extra keys.
function defineDefault(Klass, key, value) {
  if (!Klass) return;
  // Don't clobber an accessor (power, reflectivity, blendColor, ...)
  // defined below, whichever runs first.
  for (let p = Klass.prototype; p; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, key);
    if (d) {
      if (d.get || d.set) return;
      break; // an own plain value at this level: fine to override further down the chain
    }
  }
  Object.defineProperty(Klass.prototype, key, {
    value,
    enumerable: false,
    writable: true,
    configurable: true,
  });
}
function defineDefaults(Klass, obj) {
  for (const [key, value] of Object.entries(obj)) defineDefault(Klass, key, value);
}
// A lazily-created, per-instance, mutable object default (three itself
// assigns a fresh instance in its constructor; this is the prototype-only
// equivalent, since nothing here may touch core.js's/resources.js's actual
// constructors).
function defineLazyObject(Klass, key, create) {
  if (!Klass) return;
  const backing = "_" + key;
  Object.defineProperty(Klass.prototype, key, {
    configurable: true,
    get() {
      return (this[backing] ??= create());
    },
    set(v) {
      this[backing] = v;
    },
  });
}

const classesByName = {
  Material,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  MeshBasicMaterial,
  MeshToonMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  LineBasicMaterial,
  PointsMaterial,
  Texture,
  ShaderMaterial,
  CanvasTexture,
  DataTexture,
  Data3DTexture,
  DepthTexture,
  ExternalTexture,
  SpotLight,
};

// --- Material (these really are on three's own base Material) ---
defineDefaults(Material, {
  blending: 1, // NormalBlending
  toneMapped: true,
  // Render-state properties 3cpp's renderer doesn't act on yet (no custom
  // blend equations, stencil test, clipping planes or polygon offset), but
  // still given three's real defaults so reading one doesn't give undefined.
  alphaHash: false,
  blendSrc: 204, // SrcAlphaFactor
  blendDst: 205, // OneMinusSrcAlphaFactor
  blendEquation: 100, // AddEquation
  blendSrcAlpha: null,
  blendDstAlpha: null,
  blendEquationAlpha: null,
  blendAlpha: 0,
  depthFunc: 3, // LessEqualDepth
  stencilWriteMask: 0xff,
  stencilFunc: 519, // AlwaysStencilFunc
  stencilRef: 0,
  stencilFuncMask: 0xff,
  stencilFail: 7680, // KeepStencilOp
  stencilZFail: 7680,
  stencilZPass: 7680,
  stencilWrite: false,
  clippingPlanes: null,
  clipIntersection: false,
  clipShadows: false,
  shadowSide: null,
  colorWrite: true,
  precision: null,
  polygonOffset: false,
  polygonOffsetFactor: 0,
  polygonOffsetUnits: 0,
  dithering: false,
  alphaToCoverage: false,
  premultipliedAlpha: false,
  forceSinglePass: false,
  allowOverride: true,
});
defineLazyObject(Material, "blendColor", () => new Color(0, 0, 0));

// fog isn't on three's base Material: every concrete material sets its own
// (mostly true; ShaderMaterial is the one real exception, false).
for (const Klass of [
  MeshBasicMaterial,
  MeshStandardMaterial, // MeshPhysicalMaterial inherits it
  MeshToonMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  LineBasicMaterial,
  PointsMaterial,
])
  defineDefault(Klass, "fog", true);
defineDefault(ShaderMaterial, "fog", false);

// wireframe/flatShading aren't on three's base Material either - only the
// mesh materials that actually shade a surface have them (MeshBasicMaterial
// has wireframe but not flatShading; LineBasicMaterial/PointsMaterial have
// neither).
for (const Klass of [MeshStandardMaterial, MeshToonMaterial, MeshLambertMaterial, MeshPhongMaterial])
  defineDefaults(Klass, { wireframe: false, flatShading: false });
defineDefault(MeshBasicMaterial, "wireframe", false);

// bumpScale: not on MeshBasicMaterial in three (MeshToonMaterial's comes
// from defaults-cases.json below, since three does give it one).
for (const Klass of [MeshStandardMaterial, MeshLambertMaterial, MeshPhongMaterial])
  defineDefault(Klass, "bumpScale", 1);

// envMapIntensity: not on MeshBasicMaterial or MeshToonMaterial in three.
for (const Klass of [MeshStandardMaterial, MeshLambertMaterial, MeshPhongMaterial])
  defineDefault(Klass, "envMapIntensity", 1);

// ShaderMaterial is the one material three defaults to forceSinglePass =
// true (every other material inherits Material's own false).
defineDefault(ShaderMaterial, "forceSinglePass", true);

// MeshPhysicalMaterial's reflectivity is derived from ior, not a plain
// field: reading it before ior is set gives three's documented default of
// 0.5 only because ior's own default is 1.5. (MeshBasicMaterial/
// MeshLambertMaterial/MeshPhongMaterial's reflectivity, by contrast, really
// is a plain field - see defaults-cases.json.)
Object.defineProperty(MeshPhysicalMaterial.prototype, "reflectivity", {
  configurable: true,
  get() {
    return MathUtils.clamp((2.5 * (this.ior - 1)) / (this.ior + 1), 0, 1);
  },
  set(reflectivity) {
    this.ior = (1 + 0.4 * reflectivity) / (1 - 0.4 * reflectivity);
  },
});

defineDefault(MeshBasicMaterial, "reflectivity", 1);
defineDefault(MeshPhongMaterial, "shininess", 30);
defineLazyObject(MeshPhongMaterial, "specular", () => new Color(0x111111));
defineDefault(LineBasicMaterial, "linewidth", 1);
defineDefaults(PointsMaterial, { size: 1, sizeAttenuation: true });

// normalScale/envMapRotation: object-valued, so each gets its own lazy
// per-instance default rather than a shared prototype value.
for (const Klass of [MeshStandardMaterial, MeshPhysicalMaterial, MeshToonMaterial, MeshLambertMaterial, MeshPhongMaterial])
  defineLazyObject(Klass, "normalScale", () => new Vector2(1, 1));
for (const Klass of [MeshBasicMaterial, MeshStandardMaterial, MeshPhysicalMaterial, MeshLambertMaterial, MeshPhongMaterial])
  defineLazyObject(Klass, "envMapRotation", () => new Euler());

// --- Scene: three sets these to null/new Euler() until something is assigned ---
defineLazyObject(Scene, "environmentRotation", () => new Euler());
defineLazyObject(Scene, "backgroundRotation", () => new Euler());
defineDefaults(Scene, {
  background: null,
  environment: null,
  fog: null,
  overrideMaterial: null,
  environmentIntensity: 1,
});

// --- Texture ---
Texture.DEFAULT_ANISOTROPY = 1;
defineDefaults(Texture, { anisotropy: 1, generateMipmaps: true, colorSpace: "" /* NoColorSpace */, name: "" });
defineDefault(Fog, "name", "");
defineDefault(FogExp2, "name", "");

// --- PointLight/SpotLight.power, derived from intensity ---
Object.defineProperty(PointLight.prototype, "power", {
  configurable: true,
  // Luminous power (lm) = 4π × luminous intensity (cd) for an isotropic source.
  get() {
    return this.intensity * 4 * Math.PI;
  },
  set(power) {
    this.intensity = power / (4 * Math.PI);
  },
});
Object.defineProperty(SpotLight.prototype, "power", {
  configurable: true,
  // By convention, luminous power (lm) = π × luminous intensity (cd) for a spotlight.
  get() {
    return this.intensity * Math.PI;
  },
  set(power) {
    this.intensity = power / Math.PI;
  },
});

// --- Everything else: the generated primitive/null-only diff fixture ---
for (const [name, props] of Object.entries(cases)) defineDefaults(classesByName[name], props);
