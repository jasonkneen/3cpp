async function run(T,backend,grab,gl,diagnostics=false) {
  const r=new T[backend]({trackTimestamp:true,forceWebGL:gl,preserveDrawingBuffer:true});
  await r.init();
  r.setSize(128,128);
  const b=r.backend, S=T.TSL, result={}, render=[], compute=[];
  const supported=b.hasTimestamp;
  if (supported!==b.trackTimestamp) throw Error("Incorrect timestamp capability");
  class Monitor extends T.InspectorBase {
    beginRender(uid) { render.push(uid); }
    beginCompute(uid) { compute.push(uid); }
  }
  r.inspector=new Monitor();
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.01,10);
  camera.position.z=2;
  const geometry=new T.PlaneGeometry(2,2);
  const mat=new T.MeshBasicMaterial({color:0xff0000,depthTest:false});
  for (let i=0;i<48;i++) scene.add(new T.Mesh(geometry,mat));
  const unused=await r.resolveTimestampsAsync();
  result.empty=[+(unused===undefined),+!b.hasTimestampQuery("r:unknown:f0"),
    +!b.getTimestampFrames("compute").length];
  r.render(scene,camera);
  r.render(scene,camera);
  const pixels=grab(r,128);
  result.pixel=pixels.slice(4*8200,4*8200+3);
  const first=await r.resolveTimestampsAsync("render");
  const valid=(n)=>Number.isFinite(n) && n>=0;
  const checks=(type,ids,duration)=>{
    if (!supported) {
      if (duration!==undefined || b.getTimestampFrames(type).length)
        throw Error("Unsupported timestamps returned a duration");
      return [1,1,1,1,1];
    }
    const frames=b.getTimestampFrames(type);
    const last=ids.filter(uid=>uid.endsWith(":f"+frames.at(-1)));
    return [+valid(duration),+(duration===r.info[type].timestamp),
      +(ids.every(uid=>b.hasTimestampQuery(uid) && valid(b.getTimestamp(uid)))),
      +(new Set(ids.map(uid=>uid.split(":f").at(-1))).size===frames.length),
      +(last.length>0 && last.reduce((n,uid)=>n+b.getTimestamp(uid),0)===duration)];
  };
  result.render=checks("render",render,first);
  result.ids=[+(render.length===2 && render[0]!==render[1]),
    +(!supported || b.getTimestampUID(scene)===render[1])];
  const old=render.splice(0);
  let nested=true;
  scene.onBeforeRender=()=>{
    if (nested) {nested=false;r.render(scene,camera);}
  };
  r.render(scene,camera);
  grab(r,128);
  const second=await r.resolveTimestampsAsync();
  result.nested=checks("render",render,second);
  result.replaced=[+(render.length===2),+!b.hasTimestampQuery(old[0]),
    +(!supported || b.getTimestampFrames("render").length===1)];
  let kernels;
  if (!gl) {
    const storage=new T.StorageBufferAttribute(65536,1);
    const buffer=S.storage(storage,"float",65536);
    const fill=S.Fn(()=>buffer.element(S.instanceIndex).assign(S.float(S.instanceIndex)))().compute(65536);
    const update=S.Fn(()=>buffer.element(S.instanceIndex).addAssign(2))().compute(65536);
    const list=[fill,update];
    r.compute(fill);
    r.compute(list);
    result.value=[new Float32Array(await r.getArrayBufferAsync(storage))[20]];
    kernels=await r.resolveTimestampsAsync("compute");
    result.compute=checks("compute",compute,kernels);
    result.computeId=[+(compute.length===2),+(!supported || b.getTimestampUID(list)===compute[1]),
      +(!supported || b.hasTimestampQuery(render[0]))];
    fill.dispose(); update.dispose();
  }
  b.trackTimestamp=false;
  r.render(scene,camera);
  result.off=[+(await r.resolveTimestampsAsync()===undefined),+!b.hasTimestampQuery(render.at(-1))];
  geometry.dispose(); mat.dispose(); r.dispose();
  if (diagnostics) return {supported,first,second,kernels,result};
  return result;
}
export const measure=(T,b,g)=>run(T,b,g,false);
export const fallback=(T,b,g)=>run(T,b,g,true);
export const raw=(T,b,g)=>run(T,b,g,false,true);
export const rawGL=(T,b,g)=>run(T,b,g,true,true);

export const descriptor=T=>passTimes(T,false);
export const descriptorGL=T=>passTimes(T,true);
async function passTimes(T,forceWebGL) {
  const r=new T.WebGPURenderer({trackTimestamp:true,forceWebGL});
  await r.init();
  const b=r.backend,uid="r:direct:f0",out={};
  const {device,gl}=b;
  try {
    const desc={timestampWrites:"stale"};
    const track=b.trackTimestamp;
    b.trackTimestamp=false;
    b.initTimestampQuery("render",uid,desc);
    out.off=[+(desc.timestampWrites===undefined)];
    b.trackTimestamp=track;
    const ids=[uid,"r:next:f0"];
    let descriptorValid=true;
    const encoder=device?.createCommandEncoder();
    const texture=device?.createTexture({size:[32,32],format:"rgba8unorm",usage:GPUTextureUsage.RENDER_ATTACHMENT});
    for (const [i,id] of ids.entries()) {
      b.initTimestampQuery("render",id,desc);
      if (device) {
        const writes=desc.timestampWrites;
        descriptorValid &&=track ? writes.beginningOfPassWriteIndex===2*i && writes.endOfPassWriteIndex===2*i+1 :
          writes===undefined;
        desc.colorAttachments=[{view:texture.createView(),loadOp:"clear",storeOp:"store",clearValue:[1,0,0,1]}];
        encoder.beginRenderPass(desc).end();
      } else {
        if (gl) gl.clear(gl.COLOR_BUFFER_BIT);
        else r.clear();
        b.prepareTimestampBuffer("render",id);
      }
    }
    if (device) device.queue.submit([encoder.finish()]);
    const duration=await r.resolveTimestampsAsync("render");
    out.direct=[+descriptorValid,+(track ? Number.isFinite(duration) && duration>=0 : duration===undefined),
      +ids.every(id=>b.hasTimestampQuery(id)===track),+(!track || duration===ids.reduce((n,id)=>n+b.getTimestamp(id),0))];
    if (device) {
      const mixed={};
      const scene=new T.Scene(),camera=new T.Camera();
      r.render(scene,camera);
      const engine=b.getTimestampUID(scene);
      b.initTimestampQuery("render",uid,mixed);
      mixed.colorAttachments=desc.colorAttachments;
      const more=device.createCommandEncoder();
      more.beginRenderPass(mixed).end();
      device.queue.submit([more.finish()]);
      const time=await r.resolveTimestampsAsync();
      if (track && (!b.hasTimestampQuery(engine) || !b.hasTimestampQuery(uid) ||
          time!==b.getTimestamp(engine)+b.getTimestamp(uid))) throw Error("Missing mixed GPU samples");
      texture.destroy();
    }
    return out;
  } finally { r.dispose(); }
}
