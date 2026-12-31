export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL,camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const scene=new T.Scene(),material=new T.MeshBasicNodeMaterial({color:0x00ff00});
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),material);
  scene.add(mesh);
  const pass=S.pass(scene,camera).setMRT(S.mrt({
    output:S.output,mask:S.vec4(S.output.r,0,0,1),
  }));
  const target=pass.renderTarget;
  const color=pass.getTextureNode(),mask=pass.getTextureNode("mask");
  const last=pass.getPreviousTextureNode("mask");
  const fixed=pass.getTexture("output"),a=pass.getTexture("mask"),b=pass.getPreviousTexture("mask");
  const check=()=>[+(pass.renderTarget===target),+(color.value===fixed),
    +(mask.value===a),+(last.value===b),+(pass.getTexture("mask")===mask.value),
    +(target.textures[1]===mask.value),+(pass.getPreviousTexture("mask")===last.value)];
  const result={};
  pass.toggleTexture("output");
  result.untouched=check();
  pass.toggleTexture("mask");
  result.swapped=check();
  pass.toggleTexture("mask");
  const post=new T.RenderPipeline(r,S.vec4(mask.r,color.g,last.r,1));
  post.outputColorTransform=false;
  const frame=(v,name)=>{
    material.color.setRGB(v,1,0);
    r.inspector?.nodeFrame.update();
    post.render();
    result[name]=check();
    const data=grab(r,32);
    if (name!=="first") result[name+"Pixels"]=data.slice(2112,2116);
  };
  frame(.2,"first");
  frame(.4,"second");
  frame(.6,"third");
  frame(.8,"fourth");
  post.dispose();
  pass.dispose();
  mesh.geometry.dispose();
  material.dispose();
  r.dispose();
  return result;
}

export async function resources(T,backend) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  const camera=new T.PerspectiveCamera();
  const pass=T.TSL.pass(new T.Scene(),camera);
  const color=pass.getTextureNode(),previous=pass.getPreviousTextureNode();
  const current=pass.getTextureNode("depth"),old=pass.getPreviousTextureNode("depth");
  const start=r.info.memory.textures,initial=current.value;
  const ids=new Set();
  let correct=true;
  for (let i=0;i<24;i++) {
    pass.updateBefore({renderer:r});
    ids.add(r.targetIds(pass.renderTarget).frame);
    correct&&=pass.renderTarget.texture===color.value && previous.value!==color.value &&
      pass.renderTarget.depthTexture===current.value && (i%2 ? current : old).value===initial;
  }
  const count=r.info.memory.textures-start;
  pass.setSize(8,8);
  const resized=r.info.memory.textures-start;
  pass.updateBefore({renderer:r});
  pass.dispose();
  const freed=r.info.memory.textures-start;
  r.dispose();
  return {state:[+correct,ids.size,count,resized,freed]};
}
