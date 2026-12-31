// An oblique plane has a smooth, monotonic depth gradient. Reconstruct
// distances from the public depth texture and a second packed depth pass.
export async function measure(T,backend,grab) {
  const r=new T[backend]({preserveDrawingBuffer:true,antialias:false});
  await r.init?.();
  const n=64;
  r.setSize(n,n);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.PerspectiveCamera(55,1,.1,200);
  camera.position.set(0,2,4);
  camera.lookAt(0,0,-4);
  const scene=new T.Scene();
  const floor=new T.PlaneGeometry(200,200);
  const coords=floor.attributes.uv.clone();
  for(let i=0;i<coords.count;i++) coords.setXY(i,.5+floor.attributes.position.getY(i)/32,.5);
  floor.setAttribute("uv1",coords);
  const ramp=new T.DataTexture(new Uint8Array(256*4),256,1);
  ramp.channel=1;
  for(let i=0;i<256;i++) ramp.image.data.set([i,0,0,255],i*4);
  ramp.needsUpdate=true;
  const mat=new T.MeshStandardMaterial({aoMap:ramp,roughness:1});
  const mesh=new T.Mesh(floor,mat);
  mesh.rotation.x=-Math.PI/2;
  scene.add(mesh,new T.AmbientLight(0xffffff,Math.PI));
  const out={};
  function pixels(s,c) {
    r.render(s,c);
    const data=grab(r,n);
    return Array.from({length:16},(_,i)=>data[((63-i*2)*n+32)*4]);
  }
  const depth=new T.DepthTexture(n,n,T.UnsignedIntType);
  const target=new T.WebGLRenderTarget(n,n,{depthTexture:depth});
  const packed=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
  const screen=new T.Scene(),eye=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  eye.position.z=3;
  const plane=new T.PlaneGeometry(2,2);
  const read=new T.ShaderMaterial({
    uniforms:{zTex:{value:depth},packedTex:{value:target.texture},mode:{value:0}},
    fragmentShader:`
      #include <packing>
      uniform sampler2D zTex;
      uniform sampler2D packedTex;
      uniform float mode;
      float distanceAt(vec2 p) {
        float rawZ=texture2D(zTex,p).r;
        float packedZ=unpackRGBAToDepth(texture2D(packedTex,p));
        return -perspectiveDepthToViewZ(mode<.5?rawZ:packedZ,.1,200.);
      }
      void main() {
        vec2 p=gl_FragCoord.xy/64.;
        float z=distanceAt(p);
        gl_FragColor=vec4(z/10.,0.,0.,1.);
      }`,
  });
  const quad=new T.Mesh(plane,read);
  screen.add(quad);
  const u={direction:{value:new T.Vector2(.25,.5)},sun:{value:new T.Vector3(0,.25,0)},
    tint:{value:new T.Vector3(0,0,.2)},ambient:{value:.7}};
  const custom=new T.ShaderMaterial({
    uniforms:u,
    fragmentShader:`
      uniform vec2 direction;
      uniform vec3 sun;
      uniform vec3 tint;
      uniform float ambient;
      void main(){ gl_FragColor=vec4(direction.x,sun.g+tint.b,ambient,1.); }`,
  });
  const raw=new T.RawShaderMaterial({
    uniforms:{fog:{value:new T.Vector3(.4,.25,.1)},lights:{value:new T.Vector2(.75,.5)},
      sun:u.sun,tint:u.tint},
    vertexShader:`precision highp float;
      attribute vec3 position;
      void main(){gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`precision highp float;
      uniform vec3 fog;
      uniform vec2 lights;
      uniform vec3 sun;
      uniform vec3 tint;
      void main(){gl_FragColor=vec4(fog.x,lights.x,sun.g+tint.b,1.);}`,
  });
  try {
    out.baked=pixels(scene,camera);
    mat.aoMapIntensity=.5;
    out.half=pixels(scene,camera);
    r.setRenderTarget(target);
    r.setClearColor(0xffffff,1);
    scene.overrideMaterial=packed;
    r.render(scene,camera);
    r.setRenderTarget(null);
    out.depth=pixels(screen,eye);
    read.uniforms.mode.value=1;
    out.packed=pixels(screen,eye);
    quad.material=custom;
    r.render(screen,eye);
    out.custom=grab(r,n).slice(0,4);
    u.direction.value.x=.75; u.sun.value.y=.5; u.tint.value.z=.1; u.ambient.value=.25;
    r.render(screen,eye);
    out.changed=grab(r,n).slice(0,4);
    quad.material=raw;
    r.render(screen,eye);
    out.raw=grab(r,n).slice(0,4);
    return out;
  } finally {
    mat.dispose(); ramp.dispose(); floor.dispose(); read.dispose(); plane.dispose();
    raw.dispose();custom.dispose();packed.dispose(); target.dispose();r.dispose();
  }
}
