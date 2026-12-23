// Known-answer checks for src/math.js's Color CSS-string parsing
// (setStyle/setColorName) and src/defaults.js's three-default patches,
// both ported from three@0.188.0 (MIT, see THREE-LICENSE). These are
// prototype-level patches to classes this repo doesn't own (core.js,
// resources.js), so a regression here is easy to introduce silently by
// another Object.assign happening to run after defaults.js and shadowing
// one of these values again - see math-extra.js's history for exactly that
// bug.
import "./engine.mjs";
import assert from "node:assert/strict";
import { Color, MathUtils } from "../src/math.js";
import {
  MeshBasicMaterial,
  MeshStandardMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshToonMaterial,
  MeshPhysicalMaterial,
  LineBasicMaterial,
  PointsMaterial,
  Scene,
  Texture,
  PointLight,
  SpotLight,
  Euler,
} from "../src/core.js";
import { ShaderMaterial } from "../src/resources.js";
import "../src/objects.js"; // wires up defaults.js's side effect

// --- Color CSS-string parsing ---
assert.deepEqual(new Color("red").toArray(), new Color(0xff0000).toArray());
assert.deepEqual(new Color("RED").toArray(), new Color(0xff0000).toArray());
assert.deepEqual(new Color("#f00").toArray(), new Color(0xff0000).toArray());
assert.deepEqual(new Color("#ff0000").toArray(), new Color(0xff0000).toArray());
assert.deepEqual(
  new Color("rgb(255, 0, 0)").toArray(),
  new Color(0xff0000).toArray(),
);
assert.deepEqual(
  new Color("rgb(100%, 0%, 0%)").toArray(),
  new Color(0xff0000).toArray(),
);
{
  const white = new Color("not-a-real-colour-name");
  assert.deepEqual(white.toArray(), [1, 1, 1]); // unparseable: leaves the field defaults untouched
}
{
  // Malformed numbers (two decimal points) must be rejected, not loosely
  // accepted - three's own rgb()/hsl() regexes use \d+(?:\.\d+)?|\.\d+ for
  // each number, not a bare [\d.]+ that would also match "1.2.3".
  const bad = new Color("rgb(1.2.3, 0, 0)");
  assert.deepEqual(bad.toArray(), [1, 1, 1]);
}

// --- defaults.js: per-class material defaults (not just MeshStandardMaterial) ---
for (const M of [MeshStandardMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshToonMaterial]) {
  const m = new M();
  assert.equal(m.wireframe, false, M.name + ".wireframe");
  assert.equal(m.flatShading, false, M.name + ".flatShading");
}
assert.equal(new MeshBasicMaterial().wireframe, false);
assert.equal(new MeshBasicMaterial().flatShading, undefined); // three doesn't give MeshBasicMaterial a flatShading default
for (const M of [MeshStandardMaterial, MeshLambertMaterial, MeshPhongMaterial])
  assert.equal(new M().bumpScale, 1, M.name + ".bumpScale");
assert.equal(new MeshToonMaterial().bumpScale, 1); // comes from defaults-cases.json, not the hand-written loop

for (const M of [MeshBasicMaterial, MeshStandardMaterial, MeshPhysicalMaterial, MeshToonMaterial, MeshLambertMaterial, MeshPhongMaterial, LineBasicMaterial, PointsMaterial])
  assert.equal(new M().fog, true, M.name + ".fog");
assert.equal(new ShaderMaterial().fog, false); // the one real exception

assert.equal(new ShaderMaterial().forceSinglePass, true);
assert.equal(new MeshBasicMaterial().forceSinglePass, false);

// MeshPhysicalMaterial.reflectivity is derived from ior; the others are plain fields.
assert.equal(
  new MeshPhysicalMaterial().reflectivity,
  MathUtils.clamp((2.5 * (1.5 - 1)) / (1.5 + 1), 0, 1),
);
assert.equal(new MeshBasicMaterial().reflectivity, 1);
assert.equal(new MeshLambertMaterial().reflectivity, 1);
assert.equal(new MeshPhongMaterial().reflectivity, 1);

assert.equal(new PointsMaterial().size, 1);
assert.equal(new PointsMaterial().sizeAttenuation, true);

// --- Scene ---
const scene = new Scene();
assert.equal(scene.background, null);
assert.equal(scene.environment, null);
assert.equal(scene.fog, null);
assert.equal(scene.environmentIntensity, 1);
assert.equal(scene.environmentRotation instanceof Euler, true);

// --- Texture ---
const tex = new Texture();
assert.equal(tex.anisotropy, 1);
assert.equal(tex.generateMipmaps, true);
assert.equal(tex.colorSpace, "");

// --- PointLight/SpotLight.power, derived from intensity ---
const pl = new PointLight(0xffffff, 2);
assert.equal(pl.power, 2 * 4 * Math.PI);
pl.power = 4 * Math.PI;
assert.equal(pl.intensity, 1);
const sl = new SpotLight(0xffffff, 3);
assert.equal(sl.power, 3 * Math.PI);

console.log("defaults known-answer checks passed");
