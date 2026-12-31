// The public node entry must share the renderer’s shader and scene state.
const entry = "/3cpp-tsl.js";

export async function measure(T, backend, grab) {
  const S = globalThis.__metal ? globalThis.__publicTSL : await import(entry);
  if (S.NodeMaterial!==T.NodeMaterial || S.Node!==T.Node)
    throw Error("TSL and the renderer must share constructors");
  const r = new T[backend]();
  const n = 257, delta = S.uniform(3);
  const data = new T.StorageBufferAttribute(n+1,1);
  data.array.fill(-1);
  const buffer = S.storage(data, "float", n+1), i = S.instanceIndex;
  let init = 0;
  const fill = S.Fn(() => {
    buffer.element(i).assign(S.float(i).mul(delta));
  })().compute(n).onInit(() => init++);
  const update = S.Fn(() => { buffer.element(i).addAssign(delta); })().compute(n,[32]);
  const inspection=[];
  let current;
  class Monitor extends S.InspectorBase {
    beginCompute(id,nodes) {
      current=id;
      inspection.push(nodes===fill ? 1 : nodes[1]===update ? 3 : 0);
    }
    inspect(node) { if (node.node===delta && node.getName()==="delta") inspection.push(2); }
    finishCompute(id) { inspection.push(+(id===current)*4); }
  }
  S.inspect(delta,"delta");
  const oldInspector=r.inspector;
  r.inspector=new Monitor();
  await r.computeAsync(fill);
  delta.value = 2;
  r.compute([fill, update]);
  r.inspector=oldInspector;
  const read = new Float32Array(await r.getArrayBufferAsync(data));
  const result = {
    backend:r.backend.isWebGPUBackend ? "webgpu" : r.backend.isMetalBackend ? "metal" : null, init,
    inspection,length:read.length, guard:read[n],
    wrong:read.slice(0,n).findIndex((v,j) => v !== 2*j+2),
    partial:Array.from(new Float32Array(await r.getArrayBufferAsync(data,null,4*255,8))),
  };
  // Use exact Uint32 readback, including high bits that cannot round-trip
  // through a float uniform or a framebuffer color.
  const words = S.attributeArray(3,"uvec4");
  const pack = S.Fn(() => {
    const bytes = S.pack4xI8(S.ivec4(127,-1,-128,0));
    const mask = S.pack4xU8Clamp(S.uvec4(0,1,255,500));
    const pair = S.packSnorm2x16(S.vec2(-1,1));
    const floats = S.packUnorm2x16(S.vec2(1,0));
    words.element(0).assign(S.uvec4(bytes,mask,pair,floats));
    words.element(1).assign(S.uvec4(
      S.dot4I8Packed(bytes,bytes),S.dot4U8Packed(mask,mask),
      S.countOneBits(S.uint(0xffffffff)),S.countLeadingZeros(S.uint(0))));
    words.element(2).assign(S.uvec4(
      S.unpackSnorm2x16(pair).x.floatBitsToUint(),S.unpackUnorm2x16(floats).x.floatBitsToUint(),
      S.unpackSnorm4x8(S.packSnorm4x8(S.vec4(0,-1,.5,1))).y.floatBitsToUint(),
      S.uintBitsToFloat(S.uint(0x3e800000)).floatBitsToInt()));
  })().compute(1);
  r.compute(pack);
  result.packed = Array.from(new Uint32Array(await r.getArrayBufferAsync(words.value)));
  words.value.dispose();
  pack.dispose();
  const values = S.attributeArray(4,"float");
  const scale = S.wgslFn("fn doubleIndex(i:u32) -> f32 { let x = f32(i); return x*2.0; }");
  const addOne = S.glslFn("float offsetIndex(float v){return v+1.0;}");
  const nativeFunctions = S.Fn(() => {
    values.element(i).assign(addOne(scale(i)));
  })().compute(4);
  r.compute(nativeFunctions);
  result.functions = Array.from(new Float32Array(await r.getArrayBufferAsync(values.value)));
  values.value.dispose();
  nativeFunctions.dispose();
  // Two groups, the second padded. Inactive lanes still reach the
  // barriers, contribute zero in shared memory and never write externally.
  const lane = S.invocationLocalIndex, group = S.workgroupId.x;
  const scratch = S.workgroupArray("uint",8), sum = S.workgroupArray("uint",1).toAtomic();
  const swaps = S.attributeArray(16,"uint"), totals = S.attributeArray(3,"uint").toAtomic();
  const swap = S.Fn(() => {
    scratch.element(lane).assign(i.add(S.uint(1)));
    S.If(lane.equal(S.uint(0)),()=>{ S.atomicStore(sum.element(0),0); });
    S.workgroupBarrier();
    S.atomicAdd(sum.element(0),scratch.element(lane));
    S.atomicAdd(totals.element(2),1);
    swaps.element(i).assign(scratch.element(S.uint(7).sub(lane)));
    S.workgroupBarrier();
    S.If(lane.equal(S.uint(0)),()=>{
      S.atomicStore(totals.element(group),S.atomicLoad(sum.element(0)));
    });
    S.storageBarrier();
  })().compute(13,[8]);
  r.compute(swap);
  result.swaps = Array.from(new Uint32Array(await r.getArrayBufferAsync(swaps.value)));
  result.totals = Array.from(new Uint32Array(await r.getArrayBufferAsync(totals.value)));
  const signed = S.attributeArray(1,"int").toAtomic(), old = S.attributeArray(9,"int");
  const modify = S.Fn(() => {
    const p = signed.element(0);
    S.atomicStore(p,7);
    const original = S.atomicSub(p,12);
    old.element(0).assign(original);
    old.element(1).assign(original);
    old.element(2).assign(S.atomicMin(p,-8));
    old.element(3).assign(S.atomicMax(p,17));
    old.element(4).assign(S.atomicOr(p,8));
    old.element(5).assign(S.atomicAnd(p,15));
    old.element(6).assign(S.atomicXor(p,3));
    old.element(7).assign(S.atomicAdd(p,42));
    old.element(8).assign(S.atomicLoad(p));
  })().compute(1);
  r.compute(modify);
  result.atomics = Array.from(new Int32Array(await r.getArrayBufferAsync(old.value)));
  for (const v of [modify,swap,old.value,signed.value,totals.value,swaps.value]) v.dispose();
  // A vec3 and trailing float occupy the same 16-byte slot. Read the
  // records in another dispatch and check the original binary stride.
  const Particle = S.struct({pos:"vec3",mass:"float",speed:"vec2",tag:"uint",life:"float"},"Particle");
  const records = S.attributeArray(3,Particle);
  const packedInput = S.buffer(new Float32Array([1,2,3,4,5,6]),"vec2",3);
  const makeRecords = S.Fn(()=>{
    const scale = S.array([S.float(3),S.float(7),S.float(11)]).toVar();
    scale.element(2).addAssign(2);
    const pair = packedInput.element(i);
    const value = Particle(S.vec3(pair,1),scale.element(i),pair.mul(2),i,S.float(4));
    records.element(i).assign(value);
  })().compute(3);
  const mutate = S.Fn(()=>{
    const particle = records.element(i);
    particle.get("pos").addAssign(S.vec3(particle.get("speed"),S.float(particle.get("tag"))));
    particle.get("mass").mulAssign(particle.get("life"));
  })().compute(3);
  r.compute([makeRecords,mutate]);
  const raw = await r.getArrayBufferAsync(records.value);
  result.records = Array.from(new Float32Array(raw),(v,j)=> j%8 === 6 ? new Uint32Array(raw)[j] : v);
  packedInput.value[0] = 9;
  r.compute(makeRecords);
  result.changedBuffer = new Float32Array(await r.getArrayBufferAsync(records.value))[0];
  for (const v of [makeRecords,mutate,records.value]) v.dispose();
  const control = S.attributeArray(6,"int");
  const branch = S.Fn(()=>{
    S.If(i.equal(S.uint(5)),()=>{ S.Return(); });
    const total = S.int(0).toVar();
    S.Switch(i)
      .Case(0,1,()=>{ S.Loop({start:4},({i})=>{total.addAssign(i);}); })
      .Case(2,()=>{
        S.Loop({end:8,update:({i})=>i.addAssign(2)},({i})=>{
          S.If(i.equal(2),()=>{S.Continue();});
          total.addAssign(i);
        });
      })
      .Case(3,()=>{
        S.Loop(total.lessThan(5),()=>{total.increment();});
        const prev = S.decrement(total);
        total.addAssign(prev);
      })
      .Default(()=>{
        S.Loop(()=>{
          const next = S.incrementBefore(total);
          S.If(next.greaterThan(2),()=>{S.Break();});
        });
      });
    control.element(i).assign(total);
  })().compute(6);
  r.compute(branch);
  result.control = Array.from(new Int32Array(await r.getArrayBufferAsync(control.value)));
  control.value.dispose();
  branch.dispose();
  const frameEvents = [], ticks = S.attributeArray(2,"uint");
  const tick = S.Fn(()=>{
    S.OnBeforeFrameUpdate(()=>frameEvents.push(1));
    S.OnFrameUpdate(()=>frameEvents.push(2));
    S.OnObjectUpdate(f=>frameEvents.push(f.compute===tick ? 3 : 0));
    S.OnAfterObjectUpdate(()=>frameEvents.push(4));
    ticks.element(0).assign(S.frameId);
    ticks.element(1).assign(S.time.greaterThanEqual(S.deltaTime).select(S.uint(1),S.uint(0)));
  })().compute(1);
  r.compute([tick,tick]);
  const tickA = new Uint32Array(await r.getArrayBufferAsync(ticks.value));
  r.compute(tick);
  const tickB = new Uint32Array(await r.getArrayBufferAsync(ticks.value));
  result.timing = [tickA[0]>0,tickB[0]-tickA[0],tickB[1],...frameEvents];
  tick.dispose();
  ticks.value.dispose();
  const kind = S.uniform(0,"int"), noise = S.attributeArray(3,"float");
  const dynamicNoise = S.Fn(()=>{
    const p = S.vec2(-1.327,3.591);
    noise.element(S.uint(kind)).assign(S.mx_unifiednoise2d(kind,p));
  })().compute(1);
  for (kind.value=0;kind.value<3;kind.value++) r.compute(dynamicNoise);
  result.noise = Array.from(new Float32Array(await r.getArrayBufferAsync(noise.value)),v=>Math.round(v*255));
  dynamicNoise.dispose();
  noise.value.dispose();
  const size = 48;
  r.setSize(size,size);
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z = 5;
  function pixels(mesh) {
    r.render(new T.Scene().add(mesh),camera);
    const rgba = grab(r,size);
    return [.25,.75].map(f => {
      const start = 4*(size*size/2+f*size);
      return rgba.slice(start,start+3);
    });
  }
  const g = new T.PlaneGeometry(.45,.45);
  const positions = S.attributeArray(g.attributes.position.count,"vec3");
  const input = S.storage(new T.StorageBufferAttribute(g.attributes.position.array,3),"vec3").toReadOnly();
  const shift = S.uniform(-.5);
  const move = S.Fn(() => {
    positions.element(i).assign(input.element(i).add(S.vec3(shift,0,0)));
  })().compute(4);
  const m = new T.MeshBasicNodeMaterial();
  m.positionNode = positions.toAttribute();
  m.colorNode = S.vec3(1,0,0);
  const sprite = new T.Mesh(g,m);
  r.compute(move);
  result.left = pixels(sprite);
  shift.value = .5;
  r.compute(move);
  result.right = pixels(sprite);
  result.hostUnchanged = positions.value.array.every(v => v === 0);
  const packed = new Float32Array(await r.getArrayBufferAsync(positions.value));
  result.positions = packed.length === 12 && packed.every((v,j) =>
    Math.abs(v - g.attributes.position.array[j] - (j%3 === 0 ? .5 : 0)) < 1e-6);
  const dest = new ArrayBuffer(20);
  result.range = await r.getArrayBufferAsync(positions.value, dest, 8,20) === dest &&
    new Float32Array(dest).every((v,j) => v === packed[j+2]);
  const dst = new T.StorageTexture(2,2);
  dst.minFilter = dst.magFilter = T.NearestFilter;
  const store = S.Fn(() => {
    const x = S.float(S.globalId.x);
    S.textureStore(dst,S.globalId.xy,S.vec4(S.float(1).sub(x),x,0,1));
    S.textureBarrier();
  })().compute([2,2],[1,1]);
  r.compute(store);
  const panel = new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicNodeMaterial());
  panel.material.colorNode = S.texture(dst).rgb;
  result.image = pixels(panel);
  const dst2 = new T.StorageTexture(2,2);
  dst2.minFilter = dst2.magFilter = T.NearestFilter;
  const copy = S.Fn(() => {
    const v = S.textureLoad(dst,S.globalId.xy);
    S.textureStore(dst2,S.globalId.xy,v.bgra);
  })().compute([1,1],[2,2]);
  r.compute(copy);
  panel.material = new T.MeshBasicMaterial({map:dst2});
  result.load = pixels(panel);
  const atlas = new T.StorageArrayTexture(2,2,2);
  const fillLayers = S.Fn(() => {
    const z = S.float(S.globalId.z);
    S.textureStore(atlas,S.globalId.xyz,S.vec4(0,z,S.float(1).sub(z),1));
  })().compute([2,2,2],[1,1,1]);
  r.compute(fillLayers);
  panel.material = new T.MeshBasicNodeMaterial();
  panel.material.colorNode = S.textureLoad(atlas,S.ivec3(0,0,S.uv().x.mul(2))).rgb;
  result.layers = pixels(panel);
  // Every scene-backed TSL class must use the same C++ handle space.
  const quad=new S.QuadMesh(new S.NodeMaterial({fragmentNode:S.vec4(0,1,0,1)}));
  const target=new S.CubeRenderTarget(4);
  r.setRenderTarget(target,3);
  quad.render(r);
  const pixel=await r.readRenderTargetPixelsAsync(target,2,2,1,1,0,3);
  result.publicTSL=[+(quad instanceof T.Mesh),+(target instanceof T.CubeRenderTarget),
    ...pixel.slice(0,3)];
  r.setRenderTarget(null);
  quad.material.dispose();
  quad.dispose();
  target.dispose();
  await r.waitForGPU();
  atlas.dispose();
  fillLayers.dispose();
  for (const resource of [dst,dst2,move,data,positions.value,fill]) resource.dispose();
  r.dispose();
  return result;
}
