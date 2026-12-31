import assert from "node:assert/strict";
import * as S from "../dist/3cpp-tsl.js";
import {compareScenes} from "./gpu-reference.mjs";

const params={palette:{mix:[.25,.5]},bias:.1};
const base=S.reference$1("bias","float",params);
assert.ok(base instanceof S.ReferenceBaseNode);
assert.equal(base.getValueFromReference(),.1);
base.update();
params.bias=.7;
base.update();
assert.equal(base.node.value,.7);
const palette=S.reference("palette.mix","float",params);
assert.ok(palette.element(1) instanceof S.ReferenceElementNode);
assert.equal(palette.setup().count,2);
assert.throws(()=>S.referenceAttribute("missing","vec3").setup({object:{}}),/missing/);

const expected={};
function mesh(tag,object,attribute,matrix) {
  const shared=tag.startsWith("edit") ?
    {colors:[204,153,102],weights:[77,178,51],image:[224,160,96],fixed:[128,191,255]} :
    {colors:[51,77,102],weights:[26,128,229],image:[16,32,64],fixed:[128,255,64]};
  for (const [name,value] of Object.entries({object,data:object,attribute,matrix,...shared}))
    expected[tag+name]=value;
}
mesh("A",[255,64,128],[128,255,64],[64,128,255]);
mesh("B",[128,191,255],[255,128,191],[191,255,128]);
mesh("editA",[191,255,128],[128,191,255],[255,128,191]);
mesh("editB",[153,128,102],[153,77,229],[191,255,128]);
await compareScenes("reference",expected,{
  reference:"WebGPURenderer",print:!!process.env.PRINT_REFERENCE,tolerance:1,
});
