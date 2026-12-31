const directions=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const colors=[[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255],[0,255,255]];
function image(T,color,width=16,height=16) {
  const rgba=Uint8Array.from([...color,255]);
  const pixels=new Uint8Array(width*height*4);
  for (let i=0;i<pixels.length;i+=4) pixels.set(rgba,i);
  const texture=new T.DataTexture(pixels,width,height);
  texture.minFilter=texture.magFilter=T.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}
async function setup(T,backend,grab) {
  const S=T.TSL,r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(16,16);
  const result={},camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const mat=new T.MeshBasicNodeMaterial(), mesh=new T.Mesh(new T.PlaneGeometry(2,2),mat);
  const scene=new T.Scene().add(mesh);
  const dir=S.uniform(new T.Vector3(0,0,1)),level=S.uniform(0);
  const cube=new T.CubeTexture(colors.map(c=>image(T,c)));
  cube.needsUpdate=true;
  const eq=image(T,[32,128,224],64,32);
  eq.mapping=T.EquirectangularReflectionMapping;
  function sample(key,node,axes=directions) {
    if (node) {
      mat.colorNode=node;
      mat.needsUpdate=true;
    }
    result[key]=axes.flatMap(d=>{
      dir.value.set(...d);
      r.inspector?.nodeFrame.update();
      r.render(scene,camera);
      const at=4*(16*8+8);
      return grab(r,16).slice(at,at+3);
    });
  }
  function dispose() {
    for (const o of [eq,cube,mat,mesh.geometry,r]) o.dispose();
  }
  return {S,r,mat,mesh,scene,cube,eq,dir,level,sample,dispose,result};
}

export async function measure(T,backend,grab) {
  const {S,r,mat,cube,eq,dir,level,sample,dispose,result}=await setup(T,backend,grab);
  sample("raw",S.cubeTexture(cube,dir).rgb);
  const point=[[0,0,1]];
  const probe=S.pmremTexture(cube,dir,level);
  sample("cube",probe);
  level.value=.5;
  sample("smooth",null);
  level.value=1;
  sample("rough",null);
  probe.value=eq;
  sample("eq",null,point);
  level.value=0;
  sample("sharp",null,point);
  eq.image.data.fill(255);
  eq.needsUpdate=true;
  eq.needsPMREMUpdate=true;
  sample("refresh",null,point);
  probe.value=cube;
  sample("restore",null,point);
  const generator=new T.PMREMGenerator(r);
  const filtered=generator.fromCubemap(cube);
  sample("prefiltered",S.pmremTexture(filtered.texture,dir,0));
  filtered.dispose();
  generator.dispose();
  probe.dispose();
  dispose();
  return result;
}

export async function maps(T,backend,grab) {
  const {S,r,mat,scene,cube,eq,dir,level,sample,dispose,result}=await setup(T,backend,grab);
  const point=[[0,0,1]];
  const data={getUV:()=>dir,forceUVContext:true,getTextureLevel:()=>level};
  const raw=new T.CubeMapNode(S.cubeTexture(cube));
  sample("map",S.context(raw,data));
  const converted=new T.CubeMapNode(S.texture(eq));
  sample("converted",S.context(converted,data),point);
  const filtered=S.pmremTexture(cube);
  level.value=.5;
  sample("context",S.context(filtered,data),point);
  level.value=0;
  scene.environmentRotation.y=Math.PI/2;
  sample("withoutSceneMap",S.context(filtered,{getUV:()=>dir,getTextureLevel:()=>level}),point);
  mat.envMapRotation.y=Math.PI/2;
  sample("material",null,point);
  mat.envMapRotation.y=0;
  scene.environment=cube;
  sample("scene",null,point);
  scene.environment=null;
  scene.environmentRotation.y=0;
  sample("paired",S.pmremTexture(cube,dir,0).add(S.pmremTexture(eq,dir,0)).mul(.5),point);
  raw.dispose();
  converted.dispose();
  filtered.dispose();
  dispose();
  return result;
}
