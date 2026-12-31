export async function measure(T,backend,grab) {
  const S=T.TSL,r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(90,1,.1,20);
  const g=new T.BufferGeometry();
  // The right vertex projects to x=3 but has three times the clip w.
  g.setAttribute("position",new T.Float32BufferAttribute([-1,-1,-1,9,-3,-3,-1,3,-1],3));
  g.setAttribute("weight",new T.Float32BufferAttribute([0,1,0],1));
  const w=S.attribute("weight","float");
  const material=new T.MeshBasicNodeMaterial();
  scene.add(new T.Mesh(g,material));
  const result={};
  for (const sampling of [null,"center","centroid","sample"]) {
    const perspective=S.varying(w,"vPerspective").setInterpolation("perspective",sampling);
    const linear=S.varying(w,"vLinear").setInterpolation("linear",sampling);
    const flat=S.varying(w.mul(.5).add(.25),"vConstant").setInterpolation("flat");
    material.fragmentNode=S.vec4(perspective,linear,flat,1);
    material.needsUpdate=true;
    r.render(scene,camera);
    const image=grab(r,16);
    for (const x of [1,8,14]) {
      const offset=(8*16+x)*4;
      result[(sampling ?? "default")+x]=image.slice(offset,offset+4);
    }
  }
  g.dispose();
  material.dispose();
  r.dispose();
  return result;
}
