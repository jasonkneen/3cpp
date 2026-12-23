// Compatibility shims for projects built against three before r152/r155,
// when ColorManagement defaulted off and lighting used a different
// intensity scale. See skills/port-threejs/references/ported-projects.md's
// "three version defaults" section for the exact versions and formulas this
// follows - found by diffing three's own published source, not guessed.
//
// setCompat({ legacyColorManagement, legacyLights }) is the one entry point
// a bundler plugin calls once it detects an old three version; the two
// flags are independent since they flip at different releases (r152 and
// r155). legacyColorManagement is fully wired here (it only touches
// ColorManagement.enabled and Color's own parsing, both pure JS). legacyLights
// is NOT YET wired to rendering - the ambient/hemisphere light-intensity
// scale and point/spot falloff formula it should flip live in
// src/renderer.js's render() (every light type is packed as `intensity /
// Math.PI`, not three's own `* scaleFactor` form) and in the generated
// shaders, both outside this file's reach. Flipping the flag here records
// the project's intent but has no effect yet; reported to frame/shaders.
import { Texture, SRGBColorSpace, NoColorSpace } from "./core.js";
import { ColorManagement, LinearEncoding, sRGBEncoding } from "./constants.js";

const warned = new Set();
function warnOnce(message) {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(message);
}

// Texture.encoding, replaced by .colorSpace at r152. Mapping matches three's
// own deprecation shim exactly (LinearEncoding maps to NoColorSpace, not
// LinearSRGBColorSpace - a texture with no explicit management, same as an
// untouched 3cpp texture's default).
Object.defineProperty(Texture.prototype, "encoding", {
  configurable: true,
  get() {
    warnOnce("THREE.Texture: Property .encoding has been replaced by .colorSpace.");
    return this.colorSpace === SRGBColorSpace ? sRGBEncoding : LinearEncoding;
  },
  set(encoding) {
    warnOnce("THREE.Texture: Property .encoding has been replaced by .colorSpace.");
    this.colorSpace = encoding === sRGBEncoding ? SRGBColorSpace : NoColorSpace;
  },
});

export function setCompat({ legacyColorManagement, legacyLights } = {}) {
  if (legacyColorManagement !== undefined)
    ColorManagement.enabled = !legacyColorManagement;
  if (legacyLights)
    console.warn(
      "3cpp: legacyLights is accepted but not yet honoured - light intensity still " +
        "uses the current (r155+) physically-correct scale. See src/legacy.js.",
    );
}
