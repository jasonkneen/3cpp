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
  CanvasTexture,
  DataTexture,
  PointLight,
  SpotLight,
  Euler,
} from "../src/core.js";
import { ShaderMaterial } from "../src/resources.js";
import "../src/objects.js"; // wires up defaults.js's side effect
import "../src/math-extra.js"; // wires up Color.prototype.getHSL/getRGB/getStyle/offsetHSL/lerpHSL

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

// --- Color's colour-space arguments (setRGB/setHSL/setHex/getHex/getHSL/
// getRGB/getStyle/offsetHSL/lerpHSL) ---
// Expected numbers read directly off real three@0.188's Color with
// THREE.ColorManagement.enabled left at its default (true), by toggling
// only the colorSpace argument itself - never off a different three
// version's source, which can differ in unrelated ways (see legacy-color.mjs
// for the lesson this was learned from).
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-5, msg + `: ${a} != ${b}`);
{
  // setRGB: an explicit "srgb" source linearises; an explicit "srgb-linear"
  // source (same as the working space) is a no-op.
  let c = new Color().setRGB(0.5, 0.5, 0.7, "srgb");
  [0.214041, 0.214041, 0.447988].forEach((v, i) =>
    near(c.toArray()[i], v, "setRGB(...,'srgb')"),
  );
  c = new Color().setRGB(0.5, 0.5, 0.7, "srgb-linear");
  assert.deepEqual(c.toArray(), [0.5, 0.5, 0.7]);

  // setHex: default is "srgb" (linearises); "srgb-linear" takes the hex as
  // already linear and leaves it alone.
  c = new Color().setHex(0x7f7fb3, "srgb-linear");
  [0.498039, 0.498039, 0.701961].forEach((v, i) =>
    near(c.toArray()[i], v, "setHex(...,'srgb-linear')"),
  );
  c = new Color().setHex(0x7f7fb3);
  [0.212231, 0.212231, 0.450786].forEach((v, i) =>
    near(c.toArray()[i], v, "setHex default"),
  );

  // setHSL: default is the working space ("srgb-linear", a no-op); an
  // explicit "srgb" source linearises the HSL->RGB result.
  c = new Color().setHSL(0.6, 0.5, 0.5, "srgb");
  [0.050876, 0.170645, 0.522522].forEach((v, i) =>
    near(c.toArray()[i], v, "setHSL(...,'srgb')"),
  );

  // getHex: default "srgb" gamma-encodes back to the original hex;
  // "srgb-linear" returns the raw working-space value instead.
  c = new Color(0x7f7fb3);
  assert.equal(c.getHex(), 0x7f7fb3);
  assert.equal(c.getHex("srgb-linear"), 0x363673);

  // getHSL/getRGB: default reads back the (linear) working-space value;
  // an explicit "srgb" target converts to gamma-encoded values first.
  let hsl = {};
  c.getHSL(hsl, "srgb-linear");
  near(hsl.h, 0.666667, "getHSL linear h");
  near(hsl.s, 0.359803, "getHSL linear s");
  near(hsl.l, 0.331508, "getHSL linear l");
  let rgb = {};
  c.getRGB(rgb, "srgb");
  near(rgb.r, 0.498045, "getRGB srgb r");
  near(rgb.b, 0.701965, "getRGB srgb b");
  let c2 = new Color(0.212231, 0.212231, 0.450786);
  c2.getHSL(hsl, "srgb");
  near(hsl.h, 0.666667, "getHSL srgb h");
  near(hsl.s, 0.254903, "getHSL srgb s");
  near(hsl.l, 0.600005, "getHSL srgb l");

  // getStyle: "srgb" (the default) prints rgb(...); any other colour space
  // prints a CSS Color Module 4 color(...) string instead.
  assert.equal(c.getStyle(), "rgb(127,127,179)");
  assert.equal(c.getStyle("srgb-linear"), "color(srgb-linear 0.212 0.212 0.451)");

  // lerpHSL: a gray endpoint (zero saturation) has no hue of its own and
  // must borrow the other color's hue, not spin through whatever h a gray
  // happens to store - this was a real bug (now fixed) before this test.
  const lerped = new Color(0, 0, 0).lerpHSL(new Color(1, 0, 0), 0.5);
  [0.375, 0.125, 0.125].forEach((v, i) => near(lerped.toArray()[i], v, "lerpHSL black->red@0.5"));

  // offsetHSL has no colour-space argument in three; just hue/sat/light deltas.
  const offset = new Color(1, 0, 0).offsetHSL(0.1, 0, 0);
  [1, 0.6, 0].forEach((v, i) => near(offset.toArray()[i], v, "offsetHSL +0.1 hue"));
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
{
  const m = new MeshPhongMaterial({specular:0x893214, shininess:9});
  assert.equal(m.specular.getHex(),0x893214);
  const copy = m.clone();
  copy.specular.set(0);
  assert.equal(m.toJSON().specular,0x893214);
  assert.equal(m.toJSON().shininess,9);
  assert.equal(new MeshPhongMaterial().fromJSON(m.toJSON()).specular.getHex(),0x893214);
}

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
// Options in three's order. What is left out keeps its default, which for a
// data texture means nearest filters.
const optioned = new CanvasTexture(null, 300, 1000, 1002, 1003, 1004);
assert.deepEqual(
  ["wrapS", "wrapT", "magFilter", "minFilter", "flipY", "version"].map(
    (name) => optioned[name],
  ),
  [1000, 1002, 1003, 1004, true, 1],
);
const data = new DataTexture(null, 1, 1, undefined, undefined, 300, 1000);
assert.deepEqual(
  ["wrapS", "wrapT", "magFilter", "minFilter", "format", "flipY"].map(
    (name) => data[name],
  ),
  [1000, 1001, 1003, 1003, 1023, false],
);

// --- PointLight/SpotLight.power, derived from intensity ---
const pl = new PointLight(0xffffff, 2);
assert.equal(pl.power, 2 * 4 * Math.PI);
pl.power = 4 * Math.PI;
assert.equal(pl.intensity, 1);
const sl = new SpotLight(0xffffff, 3);
assert.equal(sl.power, 3 * Math.PI);

console.log("defaults known-answer checks passed");
