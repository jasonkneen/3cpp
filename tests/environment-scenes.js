export const asynchronous=(T,backend,grab)=>measure(T,backend,grab,true);
export async function measure(T,backend,grab,asyncFilter=false) {
  const r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(96,96);
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z = 3;
  const render = (body,texture,cube=false)=>{
    const s = new T.Scene();
    const mat = new T.ShaderMaterial({
      uniforms:{env:{value:texture}},
      fragmentShader:"uniform "+(cube ? "samplerCube" : "sampler2D")+" env;\nvoid main(){"+body+"}",
    });
    const mesh = new T.Mesh(new T.PlaneGeometry(2,2),mat);
    s.add(mesh);
    r.render(s,camera);
    const pixels = grab(r,96);
    mat.dispose();
    mesh.geometry.dispose();
    return Array.from({length:6},(_,i)=>{
      const j = 4*(96*48+8+16*i);
      return pixels.slice(j,j+3);
    }).flat();
  };
  const room = new T.Scene();
  const directions = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  const colors = [0xff0000,0x00ff00,0x0000ff,0xffff00,0xff00ff,0x00ffff];
  for (const [i,dir] of directions.entries()) {
    const box = new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial({color:colors[i]}));
    box.position.set(...dir).multiplyScalar(2);
    room.add(box);
  }
  const result = {};
  const capture = new T.WebGLCubeRenderTarget(32);
  const eye = new T.CubeCamera(.1,10,capture);
  eye.update(r,room);
  result.directions = render(`
    float n = floor(gl_FragCoord.x/16.);
    float side = mod(n,2.)==0. ? 1. : -1.;
    vec3 d = n<2. ? vec3(side,0.,0.) : n<4. ? vec3(0.,side,0.) : vec3(0.,0.,side);
    gl_FragColor = textureCube(env,d);`,capture.texture,true);
  const generator = new T.PMREMGenerator(r);
  generator.compileEquirectangularShader();
  generator.compileCubemapShader();
  const data = new Float32Array(64*32*4);
  const texture = new T.DataTexture(data,64,32,T.RGBAFormat,T.FloatType);
  texture.mapping = T.EquirectangularReflectionMapping;
  const change = (a,b,c)=>{
    for (let i=0; i<data.length; i+=4) data.set([a,b,c,1],i);
    texture.needsUpdate = true;
  };
  change(2,1,.5);
  const before = new T.WebGLRenderTarget(4,4);
  r.setRenderTarget(before);
  const target = generator.fromEquirectangular(texture);
  if (!target.isRenderTarget || r.getRenderTarget()!==before) throw Error("Environment changed destination");
  r.setRenderTarget(null);
  if (!target.texture.isPMREMTexture || !target.texture.isCubeTexture) throw Error("Expected a filtered cube");
  result.layout = [target.width,...target.texture.mipmaps.map(m=>m.width)];
  const sample = "gl_FragColor=vec4(textureLod(env,vec3(0.,0.,1.),floor(gl_FragCoord.x/16.)).rgb*.5,1.);";
  result.hdr = render(sample,target.texture,true);
  change(.5,2,1);
  const updated = asyncFilter ? await generator.fromEquirectangularAsync(texture,target) : generator.fromEquirectangular(texture,target);
  if (updated!==target) throw Error("Expected target reuse");
  result.refresh = render(sample,updated.texture,true);
  const faces = directions.map(()=>new T.DataTexture(new Uint8Array(16*16*4).fill(255),16,16));
  const cube = new T.CubeTexture(faces);
  cube.needsUpdate = true;
  const filtered = asyncFilter ? await generator.fromCubemapAsync(cube) : generator.fromCubemap(cube);
  result.cubemap = render(sample,filtered.texture,true);
  const empty = new T.Scene();
  empty.background = new T.Color(.25,.75,.5);
  const blurred = asyncFilter ? await generator.fromSceneAsync(empty,.1) : generator.fromScene(empty,.1);
  result.blur = render(sample,blurred.texture,true);
  const halfFaces = directions.map(()=>new T.DataTexture(
    new Uint16Array(16*16*4).fill(0x4000),16,16,T.RGBAFormat,T.HalfFloatType));
  const hdrCube = new T.CubeTexture(halfFaces);
  hdrCube.type = T.HalfFloatType;
  hdrCube.needsUpdate = true;
  const direct = "gl_FragColor=vec4(textureLod(env,vec3(1.,0.,0.),0.).rgb*.375,1.);";
  result.half = render(direct,hdrCube,true).slice(0,3);
  const floatFaces = directions.map(()=>new T.DataTexture(
    new Float32Array(16*16*4).fill(3),16,16,T.RGBAFormat,T.FloatType));
  const floatCube = new T.CubeTexture(floatFaces);
  floatCube.type = T.FloatType;
  floatCube.minFilter = floatCube.magFilter = T.NearestFilter;
  floatCube.generateMipmaps = false;
  floatCube.needsUpdate = true;
  result.float = render(direct.replace(".375",".125"),floatCube,true).slice(0,3);
  for (const o of [floatCube,hdrCube,blurred,filtered,cube,texture,target,before,generator,capture]) o.dispose();
  r.dispose();
  return result;
}

// An application may render its own filtered cube, such as a blend between day
// and night, face by face and level by level, and light a scene with it.
export async function blended(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(16,16);
  const generator=new T.PMREMGenerator(r);
  const surroundings=(up,side)=>{
    const s=new T.Scene();
    s.background=new T.Color(...side);
    const roof=new T.Mesh(new T.BoxGeometry(6,.1,6),new T.MeshBasicMaterial({color:new T.Color(...up)}));
    roof.position.y=1.5;
    s.add(roof);
    return generator.fromScene(s,0,.1,100,{size:256});
  };
  const day=surroundings([.2,.4,.9],[.9,.5,.2]),night=surroundings([.1,.1,.3],[.2,.1,.1]);
  function filteredCube(size,levels) {
    const rt=new T.WebGLCubeRenderTarget(size,{type:T.HalfFloatType,colorSpace:T.LinearSRGBColorSpace,
      minFilter:T.LinearMipmapLinearFilter,generateMipmaps:false,depthBuffer:false});
    for (let i=0;i<levels;i++) rt.texture.mipmaps.push({width:size>>i,height:size>>i});
    rt.texture.isPMREMTexture=true;
    return rt;
  }
  const levels=day.texture.mipmaps.length;
  const target=filteredCube(day.width,levels);
  const m=new T.ShaderMaterial({
    uniforms:{day:{value:day.texture},night:{value:night.texture},weight:{value:1},lod:{value:0}},
    vertexShader:T.ShaderChunk.cube_vert,
    fragmentShader:`uniform samplerCube day;uniform samplerCube night;uniform float weight;uniform float lod;
      varying vec3 vWorldDirection;
      void main(){vec3 d=normalize(vWorldDirection);
        gl_FragColor=mix(textureLod(night,d,lod),textureLod(day,d,lod),weight);}`,
    side:T.BackSide,blending:T.NoBlending,depthTest:false,depthWrite:false,toneMapped:false,
  });
  const box=new T.Mesh(new T.BoxGeometry(5,5,5),m),eye=new T.CubeCamera(1,10,target);
  function blend(weight) {
    m.uniforms.weight.value=weight;
    for (let lod=0;lod<levels;lod++) {
      const size=target.width>>lod;
      m.uniforms.lod.value=lod;
      // Only Three's WebGPU renderer scales the viewport to the level itself.
      if (backend==="WebGLRenderer") target.viewport.set(0,0,size,size);
      eye.activeMipmapLevel=lod;
      eye.update(r,box);
    }
    target.viewport.set(0,0,target.width,target.height);
    r.setRenderTarget(null);
  }
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const wall=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshStandardMaterial({roughness:1}));
  scene.add(wall);
  const result={levels:[levels]};
  function light(name,texture) {
    scene.environment=texture;
    for (const [side,x] of [["front",0],["up",-Math.PI/4]]) {
      wall.rotation.x=x;
      for (const [finish,roughness,metalness] of [["Rough",1,0],["Metal",.2,1]]) {
        Object.assign(wall.material,{roughness,metalness});
        r.render(scene,camera);
        result[name+side+finish]=grab(r,16).slice((8*16+8)*4,(8*16+8)*4+3);
      }
    }
  }
  light("day",day.texture);
  blend(1);
  light("copy",target.texture);
  blend(.25);
  light("dusk",target.texture);
  for (const o of [day,night,target,m,box.geometry,generator]) o.dispose();
  r.dispose();
  return result;
}

// Without automatic clearing, as in a composed frame, no face may be hidden
// behind what another face drew.
export async function facesUncleared(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(6,6);
  r.autoClear=false;
  const s=new T.Scene();
  const colors=[0xff0000,0x00ff00,0x0000ff,0xffff00,0xff00ff,0x00ffff];
  // Each side is further away than the one captured before it.
  for (let i=0;i<6;i++) {
    const side=new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial({color:colors[i]}));
    side.position.setComponent(i>>1,(i%2 ? -1 : 1)*(3+6*i));
    side.scale.setScalar(3+10*i);
    side.scale.setComponent(i>>1,1);
    s.add(side);
  }
  const target=new (T.WebGLCubeRenderTarget ?? T.CubeRenderTarget)(16);
  new T.CubeCamera(.1,100,target).update(r,s);
  r.setRenderTarget(null);
  const m=new T.ShaderMaterial({uniforms:{env:{value:target.texture}},depthTest:false,
    fragmentShader:`uniform samplerCube env;
    void main(){
      float n=floor(gl_FragCoord.x),side=mod(n,2.)==0. ? 1. : -1.;
      vec3 d=n<2. ? vec3(side,0.,0.) : n<4. ? vec3(0.,side,0.) : vec3(0.,0.,side);
      gl_FragColor=vec4(textureCube(env,d).rgb,1.);
    }`});
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  r.clear();
  r.render(new T.Scene().add(new T.Mesh(new T.PlaneGeometry(2,2),m)),camera);
  const pixels=grab(r,6);
  const result={};
  for (let i=0;i<6;i++) result["face"+i]=pixels.slice(4*(18+i),4*(18+i)+3);
  target.dispose();
  r.dispose();
  return result;
}
