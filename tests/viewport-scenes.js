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
