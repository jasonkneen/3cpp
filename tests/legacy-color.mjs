// Known-answer checks for src/legacy.js: ColorManagement.enabled = false
// must make Color take/print hex and CSS values as given, with no sRGB<->
// linear conversion. Expected numbers below were read directly off real
// three@0.188 (this repo's own baseline - see defaults.js) with
// THREE.ColorManagement.enabled set to false by hand, not off an actually
// installed old three version: an old three's own getHex/getHexString
// source has unrelated literal differences (r147 truncates via a bitwise
// `<< 16`; current three uses Math.round) that are not part of what the
// enabled flag itself does within the version 3cpp actually targets - see
// skills/port-threejs/references/ported-projects.md's "three version
// defaults" section for the flag's own history. Texture.encoding is three's
// pre-r152 name for colorSpace; checked against its own documented r152
// deprecation-shim mapping (also read off an installed old three, since
// that mapping function itself hasn't changed).
import "./engine.mjs";
import assert from "node:assert/strict";
import { Color } from "../src/math.js";
import { Texture, SRGBColorSpace, NoColorSpace } from "../src/core.js";
import { ColorManagement, LinearEncoding, sRGBEncoding } from "../src/constants.js";
import { setCompat } from "../src/legacy.js";

function near(got, want, label) {
  assert.ok(Math.abs(got - want) < 1e-4, `${label}: got ${got}, expected ${want}`);
}

// Modern (default) behaviour first: ColorManagement.enabled starts true.
assert.equal(ColorManagement.enabled, true);
near(new Color(0x808080).r, 0.2158, "modern hex gray is linearised");
assert.equal(new Color(0.5, 0.5, 0.5).getHexString(), "bcbcbc", "modern getHexString gamma-encodes");

setCompat({ legacyColorManagement: true });
assert.equal(ColorManagement.enabled, false, "legacyColorManagement:true disables ColorManagement");
try {
  near(new Color(0x808080).r, 0.5019607843137255, "legacy hex gray is taken as given");
  near(new Color("red").r, 1, "legacy named colour, r channel");
  near(new Color().setStyle("rgb(255,0,0)").r, 1, "legacy rgb() string");
  assert.equal(new Color(0.5, 0.5, 0.5).getHexString(), "808080", "legacy getHexString has no gamma encode");
  // setHSL's own CSS-string path (hsl()/hsla()) must respect the flag too,
  // not just the plain-rgb/hex paths - it was a separate convertSRGBToLinear()
  // call three doesn't make when ColorManagement is disabled.
  const hsl = new Color().setStyle("hsl(0, 100%, 50%)");
  near(hsl.r, 1, "legacy hsl() string, r channel");

  // Texture.encoding: three's own r152 deprecation-shim mapping.
  const t = new Texture();
  t.colorSpace = SRGBColorSpace;
  assert.equal(t.encoding, sRGBEncoding, "encoding getter, srgb colorSpace");
  t.colorSpace = NoColorSpace;
  assert.equal(t.encoding, LinearEncoding, "encoding getter, no colorSpace");
  t.encoding = sRGBEncoding;
  assert.equal(t.colorSpace, SRGBColorSpace, "encoding setter maps sRGBEncoding to SRGBColorSpace");
  t.encoding = LinearEncoding;
  assert.equal(t.colorSpace, NoColorSpace, "encoding setter maps LinearEncoding to NoColorSpace");
} finally {
  // Leave global state as every other test file expects it.
  setCompat({ legacyColorManagement: false });
}
assert.equal(ColorManagement.enabled, true, "setCompat(false) restores modern behaviour");
near(new Color(0x808080).r, 0.2158, "modern behaviour restored after legacy test");

console.log("Legacy colour-management and Texture.encoding checks passed");
