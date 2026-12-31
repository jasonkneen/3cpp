// Compare the builder output with bytes submitted independently by a render.
// Capturing at the public browser API includes the C++ and Naga transforms.
function record(gpu,submissions) {
  const prototype=(gpu ? GPUDevice : WebGL2RenderingContext).prototype;
  const method=gpu ? "createShaderModule" : "shaderSource";
  const next=prototype[method];
  prototype[method]=function(...args) {
    submissions.push(gpu ? args[0].code : args[1]);
    return next.apply(this,args);
  };
  return ()=>prototype[method]=next;
}
export async function measure(T,backend,grab) {
  const results={};
  for (const gpu of [true,false]) {
    const prefix=gpu ? "wgsl" : "glsl";
    const r=new T.WebGPURenderer({forceWebGL:!gpu,preserveDrawingBuffer:true});
    await r.init();
    r.outputColorSpace=T.LinearSRGBColorSpace;
    r.setSize(32,32);
    const S=T.TSL;
    const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
    camera.position.z=2;
    const tint=S.uniform(new T.Color(.25,.5,.75));
    const material=new T.MeshBasicNodeMaterial({colorNode:tint,positionNode:S.positionLocal.mul(.9)});
    const geometry=new T.PlaneGeometry(2,2),mesh=new T.Mesh(geometry,material);
    const scene=new T.Scene().add(mesh);
    const submitted=[];
    const restore=record(gpu,submitted);
    try {
      const b=r.backend.createNodeBuilder(mesh,r);
      b.scene=scene;b.camera=camera;
      let yields=0;
      const built=await b.buildAsync(()=>yields++);
      const Class=gpu ? T.WGSLNodeBuilder : T.GLSLNodeBuilder;
      results[prefix+"Builder"]=[+(b instanceof Class),+(b instanceof T.NodeBuilder),+(built===b),+(yields>0),
        +(b.object===mesh),+(b.material===material),+(b.geometry===geometry),+(b.renderer===r),
        +b.nodes.includes(tint),+b.uniforms.fragment.some(u=>u.node===tint),
        +b.getAttributesArray().some(a=>a.name==="position"),+!!b.getHash(),
        +(r.nodeFrame.scene===null),r.info.programs.length,submitted.length];
      const draw=()=>{
        r.render(scene,camera);
        return grab(r,32).slice(2112,2116);
      };
      results[prefix+"Initial"]=draw();
      results[prefix+"Source"]=[+submitted.includes(b.vertexShader),+submitted.includes(b.fragmentShader),
        +(gpu ? b.vertexShader.includes("@vertex") : b.vertexShader.includes("#version 300 es")),
        +(gpu ? b.fragmentShader.includes("@fragment") : b.fragmentShader.includes("#version 300 es"))];
      const old=b.getHash();
      tint.value.setRGB(1,0,0);
      results[prefix+"Live"]=draw();
      material.colorNode=S.vec3(0,1,0);
      material.needsUpdate=true;
      b.build();
      results[prefix+"New"]=draw();
      results[prefix+"Rebuild"]=[+(old!==b.getHash()),+submitted.includes(b.fragmentShader),
        +!b.uniforms.fragment.some(u=>u.node===tint)];
    } finally {
      restore();
      geometry.dispose();material.dispose();r.dispose();
    }
  }
  return results;
}

export async function kernels(T,backend) {
  const r=new T[backend](),S=T.TSL;
  await r.init();
  const gpu=!!r.backend.isWebGPUBackend;
  const data=new T.StorageBufferAttribute(4,1);
  data.array.fill(-7);
  const buffer=S.storage(data,"float",4);
  let count=0;
  const k=S.Fn(()=>buffer.element(S.instanceIndex).assign(S.float(S.instanceIndex).add(2)))()
    .compute(4).onInit(()=>count++);
  const submitted=[];
  const restore=gpu ? record(true,submitted) : ()=>{};
  try {
    const b=r.backend.createNodeBuilder(k,r);
    const result={};
    b.build();
    result.source=[+!!b.computeShader,+(b.computeShader.includes(gpu?"@compute":"local_size_x")),
      +b.resources.some(entry=>entry.node===buffer),count,submitted.length];
    await r.compileComputeAsync(k);
    await r.compileComputeAsync([k]);
    const read=async()=>Array.from(new Float32Array(await r.getArrayBufferAsync(data)));
    result.compiled=[+(!gpu || submitted.includes(b.computeShader)),count,r.info.compute.calls,...await read()];
    r.compute(k);
    result.executed=[count,r.info.compute.calls,...await read()];
    return result;
  } finally { restore();k.dispose();data.dispose();r.dispose(); }
}

export async function targets(T,backend) {
  const r=new T[backend]({antialias:false});
  await r.init?.();
  r.setSize(8,8);
  const mesh=new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicNodeMaterial());
  const b=r.backend.createNodeBuilder?.(mesh,r) ?? new T.NodeBuilder(mesh,r);
  const plane=b.createRenderTarget(5,3,{depthBuffer:false});
  const cube=b.createCubeRenderTarget(8,{generateMipmaps:false,depthBuffer:false});
  const colors=[0xff0000,0x00ff00,0x0000ff,0xffff00,0x00ffff,0xff00ff];
  const draw=(t,face,color)=>{
    r.setRenderTarget(t,face);
    r.setClearColor(color,1);
    r.clear();
  };
  async function read(t,face=0) {
    const bytes=r.isWebGPURenderer ? await r.readRenderTargetPixelsAsync(t,2,1,1,1,0,face) :
      await r.readRenderTargetPixelsAsync(t,2,1,1,1,new Uint8Array(4),face);
    return Array.from(bytes.slice(0,4));
  }
  draw(plane,0,0xffffff);
  for (const [i,color] of colors.entries()) draw(cube,i,color);
  r.setRenderTarget(null);
  const result={plane:await read(plane),faces:[]};
  for (let i=0;i<6;i++) result.faces.push(...await read(cube,i));
  cube.setSize(4);
  draw(cube,5,0xff0000);
  r.setRenderTarget(null);
  result.resized=await read(cube,5);
  mesh.geometry.dispose();
  mesh.material.dispose();
  plane.dispose();
  cube.dispose();
  r.dispose();
  return result;
}
