export async function measure(T,backend,grab) {
  const r=new T[backend]({preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const scene=new T.Scene(), capture=new T.PMREMGenerator(r);
  const before=new T.WebGLCubeRenderTarget(16,{generateMipmaps:true});
  const geometry=new T.BoxGeometry(10,10,10);
  const blue="void main(){gl_FragColor=vec4(.25,.5,1.,1.);}";
  const sky=new T.Mesh(geometry,new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,vertexShader:undefined,fragmentShader:blue,
  }));
  sky.frustumCulled=false;
  scene.add(sky);
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const out={}, reader=new T.ShaderMaterial({
    uniforms:{env:{value:null}},
    fragmentShader:`uniform samplerCube env;
      void main(){gl_FragColor=textureLod(env,vec3(0.,0.,1.),0.);}`,
  });
  const plane=new T.PlaneGeometry(2,2), screen=new T.Scene().add(new T.Mesh(plane,reader));
  function filter(name) {
    r.setRenderTarget(before,4,1);
    const target=capture.fromScene(scene,0,.1,20);
    try {
      out[name+"State"]=[+(r.getRenderTarget()===before),r.getActiveCubeFace(),r.getActiveMipmapLevel()];
      r.setRenderTarget(null);
      reader.uniforms.env.value=target.texture;
      r.render(screen,camera);
      out[name]=grab(r,16).slice(544,548);
    } finally { target.dispose(); }
  }
  try {
    filter("defaultVertex");
    // A stage can also be cleared later by a shader factory or hot reload.
    sky.material.vertexShader="void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }";
    sky.material.fragmentShader=undefined;
    sky.material.needsUpdate=true;
    filter("defaultFragment");
    return out;
  } finally {
    sky.material.dispose(); geometry.dispose(); reader.dispose(); plane.dispose();
    capture.dispose();before.dispose();r.dispose();
  }
}
