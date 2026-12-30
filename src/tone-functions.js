// Use the same curve definitions for material output, programmatic graphs
// and OutputPass. The graph form needs a per-expression exposure, since two
// tone curves can appear in one shader with different arguments.
import source from "./shaders/tonemapping.glsl";
import * as C from "./constants.js";
export const toneName = Object.freeze({
  [C.LinearToneMapping]:"LinearToneMapping",
  [C.ReinhardToneMapping]:"ReinhardToneMapping",
  [C.CineonToneMapping]:"CineonToneMapping",
  [C.ACESFilmicToneMapping]:"ACESFilmicToneMapping",
  [C.AgXToneMapping]:"AgXToneMapping",
  [C.NeutralToneMapping]:"NeutralToneMapping",
});
export const toneShader = { code:source
  .replace(/\b([a-zA-Z]+ToneMapping)\(vec3 c\)/g, "node$1(vec3 c,float exposure)")
  .replace(/\b(RRTAndODTFit|agxDefaultContrastApprox|LINEAR_REC2020_TO_LINEAR_SRGB|LINEAR_SRGB_TO_LINEAR_REC2020)\b/g,"node$1") };
