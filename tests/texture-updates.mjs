import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as A from "../dist/3cpp.js";
import { textureRegions } from "../src/texture-regions.js";

function exercise(T) {
  const t = new T.Texture();
  const uvs = [], original = t.offset;
  t.setValues({offset:new T.Vector2(.1,-.2),repeat:new T.Vector2(1.2,2),
    center:new T.Vector2(.25,.75),rotation:Math.PI/3});
  assert.equal(t.offset,original);
  for (const mode of [T.RepeatWrapping,T.ClampToEdgeWrapping,T.MirroredRepeatWrapping]) {
    t.setValues({wrapS:mode,wrapT:mode});
    t.updateMatrix();
    for (const flipY of [true,false]) {
      t.flipY = flipY;
      for (const [x,y] of [[0,0],[-.7,1.4],[.5,.25],[1.3,-5]]) {
        const uv = new T.Vector2(x,y);
        assert.equal(t.transformUv(uv),uv);
        uvs.push(...uv.toArray());
      }
    }
  }
  t.mapping = T.CubeReflectionMapping;
  assert.deepEqual(t.transformUv(new T.Vector2(2,-3)).toArray(),[2,-3]);
  t.addUpdateRange(7,9);
  assert.deepEqual(t.updateRanges,[{start:7,count:9}]);
  assert.deepEqual(t.clone().updateRanges,[]);
  t.clearUpdateRanges();
  assert.equal(t.updateRanges.length,0);
  const source = new T.WebGLRenderTarget(9,5,{count:2,samples:4,depthTexture:new T.DepthTexture(9,5),
    wrapS:T.RepeatWrapping,anisotropy:3,stencilBuffer:true,resolveDepthBuffer:false});
  source.viewport.set(1,2,3,4);
  source.scissor.set(4,3,2,1);
  source.scissorTest = true;
  source.textures[1].name = "second";
  source.textures[1].type = T.HalfFloatType;
  const target = new T.WebGLRenderTarget().copy(source);
  assert.equal(target.texture,target.textures[0]);
  for (const [x,y] of [[source.depthTexture,target.depthTexture],...source.textures.map((v,i)=>[v,target.textures[i]])]) {
    assert.notEqual(x,y);
    assert.notEqual(x.source,y.source);
    assert.notEqual(x.image,y.image);
    assert.equal(y.renderTarget,target);
  }
  const state = [target.width,target.height,target.depth,target.samples,target.resolveDepthBuffer,
    target.scissorTest,target.stencilBuffer,...target.viewport.toArray(),...target.scissor.toArray(),
    target.texture.wrapS,target.texture.anisotropy,target.textures[1].name,target.textures[1].type];
  target.setSize(2,2);
  assert.equal(source.texture.image.width,9);
  assert.equal(source.depthTexture.image.width,9);
  return {uvs:uvs.map(n=>+n.toFixed(10)),state};
}
const actual = exercise(A);
if (process.env.THREE_BUILD) {
  const T = await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.module.js")));
  assert.deepEqual(actual,exercise(T));
  console.log("UV transforms, texture options and target copies match r"+T.REVISION);
}
for (const source of [new A.WebGL3DRenderTarget(8,6,4),new A.WebGLArrayRenderTarget(8,6,3),
  new A.WebGLCubeRenderTarget(8)]) {
  const target = source.clone();
  assert.equal(target.constructor,source.constructor);
  assert.equal(target.depth,source.depth);
  assert.notEqual(target.texture.image,source.texture.image);
  target.setSize(2,2,2);
  if (source.isWebGLCubeRenderTarget) {
    assert.equal(target.texture.image.length,6);
    for (const face of source.texture.image) assert.equal(face.width,8);
  } else assert.equal(source.texture.image.width,8);
}
const tex = new A.DataTexture(new Uint8Array(4*32*32),32,32);
tex.addUpdateRange(4*32+2,4*32*12-2);
tex.addUpdateRange(4*32*5,2);
tex.addUpdateRange(3,1);
const regions = textureRegions(tex,4,1);
assert.deepEqual(regions.map(({x,y,w,h})=>[x,y,w,h]),[[0,0,1,1],[0,1,32,12]]);
assert.equal(regions[1].data.buffer,tex.image.data.buffer);
tex.addUpdateRange(-1,1);
assert.throws(()=>textureRegions(tex,4,1),RangeError);
