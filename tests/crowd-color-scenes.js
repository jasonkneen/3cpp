// Instance colors used by vertex-animation shaders, including the same
// material shared by an untinted mesh and a colored crowd.
export async function measure(T,backend,grab) {
  const r=new T[backend]({preserveDrawingBuffer:true,antialias:false});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const g=new T.PlaneGeometry(1,2);
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const m=new T.ShaderMaterial({
    vertexShader:`varying vec3 vTint;
      void main() {
        vTint=vec3(1.);
        #ifdef USE_INSTANCING_COLOR
          vTint=instanceColor;
        #endif
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:"varying vec3 vTint; void main(){ gl_FragColor=vec4(vTint,1.); }",
  });
  const crowd=new T.InstancedMesh(g,m,2);
  crowd.setMatrixAt(0,new T.Matrix4().makeTranslation(-.5,0,0));
  crowd.setMatrixAt(1,new T.Matrix4().makeTranslation(.5,0,0));
  crowd.instanceMatrix.needsUpdate=true;
  crowd.frustumCulled=false;
  scene.add(crowd);
  const out={};
  function draw() {
    r.render(scene,camera);
    const pixels=grab(r,32);
    return [8,24].flatMap(x=>pixels.slice(4*(512+x),4*(512+x)+4));
  }
  try {
    out.initial=draw();
    crowd.setColorAt(0,new T.Color(1,0,.25));
    crowd.setColorAt(1,new T.Color(0,.5,1));
    crowd.instanceColor.needsUpdate=true;
    out.instanced=draw();
    crowd.setColorAt(1,new T.Color(.25,.5,0));
    crowd.instanceColor.needsUpdate=true;
    out.changed=draw();
    const chunk=new T.ShaderMaterial({
      vertexShader:`#include <color_pars_vertex>
        void main(){
          #include <color_vertex>
          gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
        }`,
      fragmentShader:`#include <color_pars_fragment>
        void main(){
          vec4 diffuseColor=vec4(1.);
          #include <color_fragment>
          gl_FragColor=vec4(diffuseColor.rgb*diffuseColor.a,1.);
        }`,
    });
    crowd.material=chunk;
    out.chunks=draw();
    g.setAttribute("color",new T.BufferAttribute(new Uint8Array(Array(4).fill([128,255,0,128]).flat()),4,true));
    chunk.vertexColors=true;
    chunk.needsUpdate=true;
    out.rgba=draw();
    g.setAttribute("color",new T.BufferAttribute(new Uint8Array(Array(4).fill([255,128,64]).flat()),3,true));
    chunk.needsUpdate=true;
    out.rgb=draw();
    const hook=new T.MeshBasicMaterial();
    hook.onBeforeCompile=shader=>{
      shader.vertexShader=shader.vertexShader.replace("#include <color_pars_vertex>",
        "#include <color_pars_vertex>\nvarying vec3 crowdTint;")
        .replace("#include <color_vertex>",`#include <color_vertex>
          crowdTint=vec3(1.);
          #ifdef USE_INSTANCING_COLOR
            crowdTint=instanceColor.bgr;
          #endif`);
      shader.fragmentShader=shader.fragmentShader.replace("#include <color_pars_fragment>",
        "#include <color_pars_fragment>\nvarying vec3 crowdTint;")
        .replace("#include <color_fragment>","#include <color_fragment>\ndiffuseColor.rgb=crowdTint;");
    };
    crowd.material=hook;
    out.hooks=draw();
    crowd.material=m;
    crowd.instanceColor=null;
    out.reset=draw();
    hook.dispose();chunk.dispose();
    return out;
  } finally { crowd.dispose();m.dispose();g.dispose();r.dispose(); }
}

// Exercise the full path together. An instanced, mapped material adds an
// animation fetch to the stock vertex shader and drops the CPU pixels as
// soon as they have reached the device.
export async function animated(T,backend,grab) {
  const r=new T[backend]({preserveDrawingBuffer:true,antialias:false});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setClearColor(0x000000,1);
  const pose=new T.DataTexture(new Float32Array([
    0,.5,0,1, 0,-.5,0,1, 0,-.5,0,1, 0,.5,0,1,
  ]),2,2,T.RGBAFormat,T.FloatType);
  pose.needsUpdate=true;
  let uploads=0;
  pose.onUpdate=()=>{uploads++;pose.image.data=null;};
  const atlas=new T.DataTexture(new Uint8Array([255,128,64,255]),1,1);
  atlas.needsUpdate=true;
  const g=new T.PlaneGeometry(.8,.8);
  g.setAttribute("actorID",new T.InstancedBufferAttribute(new Float32Array([0,1]),1));
  const m=new T.MeshBasicMaterial({map:atlas});
  const frame={value:0};
  m.onBeforeCompile=shader=>{
    shader.uniforms.pose={value:pose};
    shader.uniforms.poseFrame=frame;
    shader.vertexShader="uniform sampler2D pose; uniform float poseFrame; attribute float actorID;\n"+
      shader.vertexShader.replace("#include <begin_vertex>",
        "#include <begin_vertex>\ntransformed += texelFetch(pose,ivec2(int(actorID),int(poseFrame)),0).xyz;");
  };
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const crowd=new T.InstancedMesh(g,m,2);
  crowd.frustumCulled=false;
  for (let i=0;i<2;i++) crowd.setMatrixAt(i,new T.Matrix4().makeTranslation(i-.5,0,0));
  crowd.setColorAt(0,new T.Color(1,0,.5));
  crowd.setColorAt(1,new T.Color(0,1,1));
  crowd.instanceColor.needsUpdate=crowd.instanceMatrix.needsUpdate=true;
  scene.add(crowd);
  const draw=()=>{
    r.render(scene,camera);
    const data=grab(r,32);
    return [8,24].flatMap(y=>[8,24].flatMap(x=>data.slice((32*y+x)*4,(32*y+x)*4+3)));
  };
  try {
    r.initTexture(pose);
    const first=draw();
    frame.value=1;
    const next=draw();
    frame.value=0;
    const again=draw();
    if (uploads!==1 || pose.image.data!==null) throw Error("Animation texture upload count "+uploads);
    return {first,next,again};
  } finally {
    pose.dispose();atlas.dispose();crowd.dispose();m.dispose();g.dispose();r.dispose();
  }
}
