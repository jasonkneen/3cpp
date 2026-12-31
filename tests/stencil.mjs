import { compareScenes } from "./gpu-reference.mjs";

const left = [255,0,0,0,0,0], right = [0,0,0,255,0,0],
  zero = [0,0,0,0,0,0], red = [255,0,0,255,0,0];
const expected = {
  Never:zero, Less:zero, Equal:left, LessEqual:left, Greater:right, GreaterEqual:red,
  Always:red, NotEqual:right, Zero:left, Replace:left, Keep:left, Invert:left,
  Increment:left, Decrement:left, IncrementWrap:left, DecrementWrap:left,
  IncrementClamp:left, DecrementClamp:left, bits:left, preserved:[255,0,0,0,255,0],
  failed:left, zfail:left, colorOnly:[0,255,0,0,0,0], disabled:[0,0,255,0,0,255],
  scissor:right, stencilOnly:[0,255,0,0,255,0], target:left, msaa:left, packed:left,
  depthSample:[128,0,0,255,0,0],
};
await compareScenes("stencil",expected,{print:process.env.PRINT_STENCIL_PIXELS});
