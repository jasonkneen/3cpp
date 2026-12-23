// Default property values three sets that 3cpp's classes (core.js, storage's
// file) don't, so project code that reads them before ever setting them
// (`material.size *= 2`) gets three's real default instead of undefined.
// Added as prototype defaults, never as instance fields: a class that
// already assigns its own default (e.g. DataTexture's generateMipmaps)
// still shadows these with its own value, and nothing here touches core.js.
// Ported from three@0.188.0 (MIT, see THREE-LICENSE).
import {
  Material,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  MeshBasicMaterial,
  MeshPhongMaterial,
  LineBasicMaterial,
  PointsMaterial,
  Scene,
  Texture,
  PointLight,
  SpotLight,
} from "./core.js";
import { MathUtils } from "./math.js";

// --- Material (every material inherits these) ---
Object.assign(Material.prototype, {
  blending: 1, // NormalBlending
  toneMapped: true,
  fog: true,
});

// --- MeshStandardMaterial (and MeshPhysicalMaterial/MeshToonNodeMaterial etc, which extend it) ---
Object.assign(MeshStandardMaterial.prototype, {
  flatShading: false,
  wireframe: false,
  envMapIntensity: 1,
  bumpScale: 1,
});

// MeshPhysicalMaterial's reflectivity is derived from ior, not a plain
// field: reading it before ior is set gives three's documented default of
// 0.5 only because ior's own default is 1.5.
Object.defineProperty(MeshPhysicalMaterial.prototype, "reflectivity", {
  configurable: true,
  get() {
    return MathUtils.clamp((2.5 * (this.ior - 1)) / (this.ior + 1), 0, 1);
  },
  set(reflectivity) {
    this.ior = (1 + 0.4 * reflectivity) / (1 - 0.4 * reflectivity);
  },
});

Object.assign(MeshBasicMaterial.prototype, { reflectivity: 1 });
Object.assign(MeshPhongMaterial.prototype, { shininess: 30 });
Object.assign(LineBasicMaterial.prototype, { linewidth: 1 });
Object.assign(PointsMaterial.prototype, { size: 1, sizeAttenuation: true });

// --- Scene ---
Object.assign(Scene.prototype, { environmentIntensity: 1 });

// --- Texture ---
Texture.DEFAULT_ANISOTROPY = 1;
Object.assign(Texture.prototype, {
  anisotropy: 1,
  generateMipmaps: true,
  colorSpace: "", // NoColorSpace
});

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
