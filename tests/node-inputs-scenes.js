export async function measure(T,backend,grab) {
  const S=T.TSL,r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const scene=new T.Scene(),geometry=new T.PlaneGeometry(2,2);
  const data=new Float32Array([.2,9,.2,9,.2,9,.2,9]);
  const stream=S.dynamicBufferAttribute(data,"float",2,0);
  geometry.setAttribute("oldName",new T.BufferAttribute(new Float32Array(4).fill(.91),1));
  geometry.setAttribute("newName",new T.BufferAttribute(new Float32Array(4).fill(.6),1));
  const attr=S.attribute("oldName","float").setAttributeName("newName");
  class Shared extends T.UniformNode {
    getUniformHash() { return "shared-weight"; }
  }
  const shared=new Shared(.4,"float").setPrecision("high");
  const alias=new Shared(.9,"float");
  const mat=new T.MeshBasicNodeMaterial({fragmentNode:S.vec4(attr,stream,shared.add(alias).mul(.5),1)});
  scene.add(new T.Mesh(geometry,mat));
  const draw=()=>{
    r.render(scene,camera);
    return grab(r,16).slice(544,548);
  };
  const first=draw();
  const buffer=stream.getObjectAttribute();
  const dynamic=[+((buffer.data ?? buffer).usage===T.DynamicDrawUsage)];
  for (let i=0;i<4;i++) data[2*i]=.8;
  (buffer.data ?? buffer).needsUpdate=true;
  shared.value=.2;
  const second=draw();
  mat.fragmentNode=S.vec4(S.attribute("newName","float"),S.attribute("basis","vec2"),1).context({
    getAttribute:name=>name==="basis" ? S.vec2(.4,.8) : null,
  });
  mat.needsUpdate=true;
  const contextual=draw();
  r.dispose();
  return {first,second,dynamic,contextual};
}
