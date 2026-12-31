// Opaque geometry on two depth planes, then a transparent layer reading
// the partially drawn frame. Check both Y orientations on every backend.
export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL, {vec2,vec3,vec4,screenUV}=S, values={};
  const camera=new T.OrthographicCamera(-1,1,1,-1,1,9);
  camera.position.z=5;
  const scene=new T.Scene(), plane=new T.PlaneGeometry(2,2);
  const top=new T.Mesh(plane,new T.MeshBasicMaterial({color:0xff0000}));
  const bottom=new T.Mesh(plane,new T.MeshBasicMaterial({color:0x0000ff}));
  top.scale.y=bottom.scale.y=.5;
  top.position.set(0,.5,2);
  bottom.position.set(0,-.5,-2);
  const opposite=vec2(screenUV.x,screenUV.y.oneMinus());
  const color=S.viewportTexture();
  const depth=S.viewportDepthTexture();
  const probes=[
    ["live",color.rgb],["other",color.sample(opposite).rgb],
    ["deep",vec3(depth,S.viewportDepthTexture(opposite),S.viewportLinearDepth)],
    ["safe",vec3(S.viewportSafeUV(opposite),0)],
    ["shared",S.viewportSharedTexture().rgb],
    ["mip",S.viewportMipTexture(vec2(.5),S.float(3)).rgb],
    ["opaque",S.viewportOpaqueMipTexture(opposite).rgb],
    ["texel",color.load(S.ivec2(S.screenCoordinate)).rgb],
  ];
  let output=probes.at(-1)[1];
  for (let i=probes.length-2;i>=0;i--)
    output=screenUV.x.lessThan((i+1)/probes.length).select(probes[i][1],output);
  const m=new T.MeshBasicNodeMaterial({transparent:true,depthTest:false,depthWrite:false});
  m.fragmentNode=vec4(output,1);
  const overlay=new T.Mesh(plane,m);
  scene.add(overlay,top,bottom);
  async function frame(size,tag,target=null) {
    r.setSize(size,size);
    r.setRenderTarget(target);
    r.render(scene,camera);
    let data, bottomFirst=false, stride=size;
    if (!target) data=grab(r,size);
    else if (backend==="WebGPURenderer") {
      data=await r.readRenderTargetPixelsAsync(target,0,0,size,size);
      stride=data.length/(size*4);
    } else {
      data=new Uint8Array(4*size*size);
      r.readRenderTargetPixels(target,0,0,size,size,data);
      bottomFirst=true;
    }
    r.setRenderTarget(null);
    for (const [label,y] of [["Top",size/4],["Bottom",3*size/4]]) {
      probes.forEach(([key],i)=>{
        const k=4*((bottomFirst ? size-y-1 : y)*stride+Math.floor((i+.5)*size/probes.length));
        values[tag+key+label]=Array.from(data.slice(k,k+3));
      });
    }
  }
  await frame(32,"");
  top.material.color.setHex(0x00ff00);
  await frame(16,"small");
  const target=new T.RenderTarget(32,32);
  await frame(32,"target",target);
  target.setSize(16,16);
  await frame(16,"resized",target);
  target.dispose();
  r.dispose();
  return values;
}

// Check the renderer API without using viewport nodes. WebGPU rectangles
// count rows from the top, WebGL from the bottom. Both samples below
// intentionally select the same strip of the image.
export async function copies(T,backend,grab) {
  const r=new T[backend]({antialias:true,stencil:true,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL, values={}, gpu=backend==="WebGPURenderer";
  const camera=new T.OrthographicCamera(-1,1,1,-1,1,9);
  camera.position.z=5;
  const scene=new T.Scene(), plane=new T.PlaneGeometry(2,2);
  for (const [y,z,color] of [[.5,2,0xff0000],[-.5,-2,0x0000ff]]) {
    const mesh=new T.Mesh(plane,new T.MeshBasicMaterial({color}));
    mesh.scale.y=.5;
    mesh.position.set(0,y,z);
    scene.add(mesh);
  }
  const m=new T.MeshBasicNodeMaterial(), quad=new T.QuadMesh(m);
  const target=new T.RenderTarget(32,32,{samples:4,stencilBuffer:true});
  const color=new T.FramebufferTexture(8,8), depth=new T.DepthTexture(8,8);
  const present=(tag,node)=>{
    m.fragmentNode=S.vec4(node,1);
    m.needsUpdate=true;
    r.setRenderTarget(null);
    quad.render(r);
    const data=grab(r,32);
    for (const [side,x,y] of [["Top",8,8],["Bottom",8,24],["Right",24,8]]) {
      const k=4*(32*y+x);
      // A partial copy starts at the destination's native origin.
      const label=!gpu && tag.endsWith("Part") && side!=="Right" ?
        (side==="Top" ? "Bottom" : "Top") : side;
      values[tag+label]=data.slice(k,k+3);
    }
  };
  for (const [key,source] of [["window",null],["target",target]]) {
    r.setRenderTarget(source);
    r.render(scene,camera);
    const rect=new T.Vector2(6.8,gpu ? 3.7 : 21.4);
    r.copyFramebufferToTexture(color,rect);
    r.copyFramebufferToTexture(depth,rect);
    const read=S.texture(color), range=S.texture(depth);
    present(key,S.vec3(read.r,range,read.b));
    r.setRenderTarget(source);
    r.render(scene,camera);
    // Replace just the first four rows and columns of the destination.
    const part=new T.Vector4(5,gpu ? 20 : 8,4,4);
    r.copyFramebufferToTexture(color,part);
    r.copyFramebufferToTexture(depth,part);
    present(key+"Part",S.vec3(read.r,range,read.b));
  }
  present("pass",S.texture(target.texture).rgb);
  present("coords",S.vec3(S.uv(),0));
  const before=r.info.memory.textures;
  color.dispose();
  depth.dispose();
  values.released=[before-r.info.memory.textures];
  target.dispose();
  quad.dispose?.();
  r.dispose();
  return values;
}
