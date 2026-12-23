// ColorManagement's spaces and conversions, including one a project defines.
// Every number was read off three@0.188.
import "./engine.mjs";
import assert from "node:assert/strict";
import { Color, Matrix3, Vector3 } from "../src/core.js";
import { ColorManagement as M } from "../src/constants.js";
import "../src/math-extra.js";

function near(got, want, label) {
  got.forEach((x, i) =>
    assert.ok(
      Math.abs(x - want[i]) < 2e-6,
      `${label}[${i}]: got ${x}, expected ${want[i]}`,
    ),
  );
}
const color = () => Object.assign(new Color(), { r: 0.2, g: 0.5, b: 0.9 });
const into = (space) => M.colorSpaceToWorking(color(), space).toArray(),
  from = (space) => M.workingToColorSpace(color(), space).toArray();

near(into("srgb"), [0.033105, 0.214041, 0.787412], "sRGB in");
near(from("srgb"), [0.484535, 0.735361, 0.954688], "sRGB out");
near(into("srgb-linear"), [0.2, 0.5, 0.9], "already linear");
near(into(""), [0.2, 0.5, 0.9], "no colour space");

M.define({
  "display-p3": {
    primaries: [0.68, 0.32, 0.265, 0.69, 0.15, 0.06],
    transfer: "srgb",
    toXYZ: new Matrix3().set(
      ...[0.4865709, 0.2656677, 0.1982173],
      ...[0.2289746, 0.6917385, 0.0792869],
      ...[0, 0.0451134, 1.0439444],
    ),
    fromXYZ: new Matrix3().set(
      ...[2.4934969, -0.9313836, -0.4027108],
      ...[-0.829489, 1.7626641, 0.0236247],
      ...[0.0358458, -0.0761724, 0.9568845],
    ),
  },
});
near(into("display-p3"), [-0.007595, 0.221651, 0.847313], "P3 in");
near(from("display-p3"), [0.54031, 0.728763, 0.935302], "P3 out");
near(
  M._getMatrix(new Matrix3(), "display-p3", "srgb-linear").elements,
  [
    1.22494, -0.042057, -0.019638, -0.22494, 1.042057, -0.078636, 0, 0,
    1.098274,
  ],
  "P3 matrix",
);

assert.deepEqual(
  M.getLuminanceCoefficients(new Vector3()).toArray(),
  [0.2126, 0.7152, 0.0722],
);
assert.equal(M.getTransfer("srgb"), "srgb");
assert.equal(M.getTransfer(""), "linear");
assert.equal(M.getTransfer("srgb-linear"), "linear");
assert.equal(M.getToneMappingMode("srgb"), "standard");
assert.equal(M._getUnpackColorSpace(), "srgb");
assert.equal(M._getDrawingBufferColorSpace("srgb-linear"), "srgb");
// three compares these by identity to skip the matrices.
assert.equal(M.getPrimaries("srgb"), M.getPrimaries("srgb-linear"));

M.enabled = false;
near(into("srgb"), [0.2, 0.5, 0.9], "switched off");
M.enabled = true;
