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
