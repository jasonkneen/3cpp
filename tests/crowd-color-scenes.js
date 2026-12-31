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
