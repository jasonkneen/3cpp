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
