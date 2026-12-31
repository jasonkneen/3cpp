import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import {compareScenes} from "./gpu-reference.mjs";
const S=T.TSL;
const b=new T.NodeBuilder(null,{backend:{isWebGLBackend:true}});
const a=S.uniformArray([new T.Matrix3().set(1,2,3,4,5,6,7,8,9)]);
assert(a instanceof T.BufferNode);
assert.equal(a.getInputType(b),"buffer");
assert.equal(a.getElementType(b),"mat3");
assert.equal(a.getPaddedType(b),"mat4");
a.setup(b);
assert.deepEqual([...a.value],[1,4,7,0,2,5,8,0,3,6,9,0,0,0,0,1]);
a.addUpdateRange(0,9);
assert.deepEqual(a.updateRanges,[{start:0,count:9}]);
a.clearUpdateRanges();
assert.equal(a.updateRanges.length,0);
const m=S.uniformArray([new T.Matrix2().set(1,2,3,4)]);
assert.equal(m.getPaddedType(b),"vec4");
b.renderer.backend.isWebGLBackend=false;
assert.equal(m.getPaddedType(b),"mat2");
m.setup(b);
assert.deepEqual([...m.value],[1,3,2,4]);
for (const [type,Type] of [["uint",Uint32Array],["int",Int32Array],["float",Float32Array]]) {
  const data=S.uniformArray([7,2],type);
  data.setup(b);
  assert(data.value instanceof Type);
  data.array[1]=5;
  data.updateBuffer();
  assert.deepEqual([...data.value],[7,0,0,0,5,0,0,0]);
}
const print=!!process.env.PRINT_ARRAY;
await compareScenes("uniform-array",{
  scalar:[51,102,153],color:[51,153,204],ints:[51,102,153],small:[51,153,51],large:[102,153,204],
  scalarNext:[204,51,102],colorNext:[102,204,51],intsNext:[153,51,153],smallNext:[204,102,51],largeNext:[204,153,102],
  scalarEdit:[153,204,102],colorEdit:[204,153,51],intsEdit:[102,51,153],smallEdit:[153,102,51],largeEdit:[204,153,204],
},{reference:"WebGPURenderer",print,tolerance:0});
await compareScenes("uniform-array",{
  first:[5,21,1,0x80000004],edit:[10,8,6,0x80000004],
},{reference:"WebGPURenderer",print,measure:"kernel",compute:true,tolerance:0});
