// Numerical tests for the shared vertex, shadow, and framebuffer paths.
// Use one context for every case so that stale textures or uniforms show up.
export async function measure(T, backend, grab) {
  const r = new T[backend]({ antialias: false, preserveDrawingBuffer: true });
  await r.init?.();
  const size = 96, camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 5;
  r.setSize(size, size);
  r.setClearColor(0, 1);
  const tests = {};
  const basic = color => new T.MeshBasicMaterial({ color });
  const scene = (...items) => new T.Scene().add(...items);
  const frame = (s, ...locations) => {
    r.render(s, camera);
    const pixels = grab(r, size);
    return locations.map(([x,y]) => {
      const i = 4 * (Math.floor((1 - y) * size / 2) * size + Math.floor((1 + x) * size / 2));
      return pixels.slice(i, i + 3);
    });
  };
  const repeated = (g, vector) => new T.Float32BufferAttribute(
    Array.from({ length: g.attributes.position.count }, () => vector).flat(), vector.length,
  );
  const sample = [[-.5, 0], [.5, 0]];
  const run = (name, fn) => {
    try { tests[name] = fn(); }
    catch (e) { tests[name] = String(e.stack || e).slice(0, 450); }
    finally { r.setRenderTarget(null); }
  };
  run("cameraDepth", () => {
    const eye = camera.clone(), near = new T.Mesh(new T.PlaneGeometry(2,2),basic(0xff0000));
    const inside = new T.Mesh(near.geometry,basic(0x00ff00));
    const hidden = new T.Mesh(near.geometry,basic(0x0000ff));
    near.position.z = 4.96;
    hidden.position.z = 3;
    let culled = 0;
    hidden.intersectsFrustum = f=>{
      if (f.containsPoint(new T.Vector3())) ++culled;
      return false;
    };
    const colors = [];
    const source = scene(inside,near,hidden);
    for (const reverse of [false,true]) {
      eye.coordinateSystem = T.WebGPUCoordinateSystem;
      eye._reversedDepth = reverse;
      eye.updateProjectionMatrix();
      const before = eye.projectionMatrix.clone();
      r.render(source,eye);
      if (!eye.projectionMatrix.equals(before)) throw Error("camera matrix mutated");
      const i = 4*(size/2)*(size+1);
      colors.push(grab(r,size).slice(i,i+3));
    }
    return {colors,culled};
  });
  run("multiView", () => {
    const left = camera.clone(), right = camera.clone();
    left.viewport = new T.Vector4(0,0,48,96);
    right.viewport = new T.Vector4(48,0,48,96);
    left.layers.set(1);
    right.layers.set(2);
    const a = new T.Mesh(new T.PlaneGeometry(1,1),basic(0xff0000));
    const b = new T.Mesh(a.geometry,basic(0x00ff00));
    a.layers.set(1);
    b.layers.set(2);
    const source = scene(a,b), array = new T.ArrayCamera([left,right]);
    const start = r.info.render.frame;
    r.render(source,array);
    const colors = grab(r,size);
    const pixel = x=>colors.slice(4*(48*size+x),4*(48*size+x)+3);
    const calls = r.info.render.calls, frames = r.info.render.frame-start;
    const restored = frame(scene(new T.Mesh(new T.PlaneGeometry(2,2),basic(0xffffff))),...sample);
    return {calls,frames,views:[pixel(3),pixel(24),pixel(72),pixel(92)],restored};
  });
  run("loaded", () => {
    const tex = new T.DataTexture(new Uint8Array([255,0,0,255,0,255,0,255]),2,1);
    tex.needsUpdate = true;
    const mesh = new T.Mesh(new T.PlaneGeometry(2,1), new T.MeshBasicMaterial({map:tex}));
    const s = scene(mesh);
    s.updateMatrixWorld(true);
    const doc = JSON.parse(JSON.stringify(s));
    return frame(new T.ObjectLoader().parse(doc), ...sample);
  });
  for (const relative of [false, true]) run(relative ? "relative" : "absolute", () => {
    const g = new T.PlaneGeometry(.4, .5).translate(-.5, 0, 0);
    g.morphTargetsRelative = relative;
    const pos = g.attributes.position;
    const target = relative ? repeated(g, [1,0,0]) : pos.clone();
    if (!relative) for (let i=0; i<target.count; i++) target.setX(i, target.getX(i)+1);
    g.morphAttributes.position = [target];
    const mesh = new T.Mesh(g, basic(0xffffff)), s = scene(mesh);
    const render = weight => {
      mesh.morphTargetInfluences[0] = weight;
      return frame(s, ...sample);
    };
    const states = [render(0), render(1), render(0)];
    for (let i=0; i<target.count; i++) target.setX(i, target.getX(i)-1);
    target.needsUpdate = true;
    states.push(render(1));
    return states;
  });
  run("morphCopies", () => {
    const g = new T.PlaneGeometry(.4, .4).translate(-.5, 0, 0);
    g.morphTargetsRelative = true;
    g.morphAttributes.position = [repeated(g, [1,0,0])];
    const m = basic(0xffffff), copies = new T.InstancedMesh(g, m, 2);
    const mesh = new T.Mesh(g, m);
    for (let i=0; i<2; ++i) {
      copies.setMatrixAt(i, new T.Matrix4().makeTranslation(0, i-.5, 0));
      mesh.morphTargetInfluences[0] = i;
      copies.setMorphAt(i, mesh);
    }
    const result = frame(scene(copies), [-.5,-.5],[.5,-.5],[-.5,.5],[.5,.5]);
    return { result, calls:r.info.render.calls };
  });
  run("animated", () => {
    const g = new T.PlaneGeometry(.35, .35).translate(-.5, -.5, 0);
    g.morphTargetsRelative = true;
    g.morphAttributes.position = [repeated(g, [1,0,0])];
    g.setAttribute("skinWeight", repeated(g,[1,0,0,0]));
    g.setAttribute("skinIndex", repeated(g,[0,0,0,0]));
    const bone = new T.Bone(), mesh = new T.SkinnedMesh(g, basic(0xffffff));
    mesh.add(bone);
    mesh.bind(new T.Skeleton([bone]));
    const s = scene(mesh), positions = [[-.5,-.5],[.5,-.5],[.5,.5]];
    const key = r.backend.uploadPlanes ? "uploadPlanes" : "upload";
    const upload = r.backend[key];
    let uploads = 0;
    r.backend[key] = function(...args) { ++uploads; return upload.apply(this,args); };
    try {
      const rest = frame(s, ...positions);
      mesh.morphTargetInfluences[0] = 1;
      const morphed = frame(s, ...positions);
      bone.position.y = 1;
      const bent = frame(s, ...positions);
      return { rest, morphed, bent, uploads };
    } finally { r.backend[key] = upload; }
  });
  const quad = (fragmentShader, uniforms = {}) => scene(new T.Mesh(
    new T.PlaneGeometry(2,2), new T.ShaderMaterial({ fragmentShader, uniforms }),
  ));
  run("patches", () => {
    const texels = new Uint8Array(12*4);
    for (let i=0; i<12; ++i) texels.set([255,0,0,255],4*i);
    const tex = new T.DataTexture(texels,4,3);
    tex.flipY = true;
    tex.colorSpace = T.SRGBColorSpace;
    tex.needsUpdate = true;
    let uploads = 0;
    tex.onUpdate = t=>{ if (t===tex) ++uploads; };
    const source = quad(`uniform sampler2D patches;
      void main(){gl_FragColor=texelFetch(patches,ivec2(gl_FragCoord.xy/vec2(24.,32.)),0);}`,
      {patches:{value:tex}});
    const grid = [-.67,0,.67].flatMap(y=>[-.75,-.25,.25,.75].map(x=>[x,y]));
    frame(source,...grid);
    for (let i=0; i<12; ++i) texels.set([0,255,0,255],4*i);
    // Overlap in row 1, include a full row, invert rows and leave gaps.
    tex.addUpdateRange(16,20);
    tex.addUpdateRange(12,8);
    tex.addUpdateRange(40,4);
    tex.needsUpdate = true;
    const partial = frame(source,...grid);
    const pending = tex.updateRanges.length;
    tex.addUpdateRange(40,12);
    tex.needsUpdate = true;
    let rejected = 0;
    try { r.initTexture(tex); } catch (e) { rejected = Number(e instanceof RangeError); }
    tex.clearUpdateRanges();
    tex.needsUpdate = true;
    const full = frame(source,...sample);
    tex.dispose();
    return {partial,pending,full,uploads,rejected};
  });
  run("patchVolume", () => {
    const data = new Float32Array([1,0,0,1,0,0,1,0,0,1,0,0]);
    const tex = new T.Data3DTexture(data,2,1,2);
    tex.type = T.FloatType;
    tex.format = T.RGBFormat;
    tex.needsUpdate = true;
    const source = quad(`uniform sampler3D voxels;
      void main(){gl_FragColor=texelFetch(voxels,ivec3(gl_FragCoord.x/48.,0.,gl_FragCoord.y/48.),0);}`,
      {voxels:{value:tex}});
    const grid = [[-.5,-.5],[.5,-.5],[-.5,.5],[.5,.5]];
    frame(source,...grid);
    for (let i=0; i<4; ++i) data.set([0,0,1],3*i);
    tex.addUpdateRange(3,6);
    tex.needsUpdate = true;
    const result = frame(source,...grid);
    tex.dispose();
    return result;
  });
  run("anisotropy", () => {
    const tex = new T.DataTexture(new Uint8Array(16*16*4).fill(255),16,16);
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.anisotropy = 8;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    const output = frame(scene(new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({map:tex}))),[0,0]);
    const max = r.capabilities.getMaxAnisotropy();
    if (r.backend.textureHandle) {
      r.initTexture(tex);
      const gl = r.getContext(), ext = gl.getExtension("EXT_texture_filter_anisotropic");
      gl.bindTexture(gl.TEXTURE_2D,r.properties.get(tex).__webglTexture);
      if (ext && gl.getTexParameter(gl.TEXTURE_2D,ext.TEXTURE_MAX_ANISOTROPY_EXT)!==Math.min(max,8))
        throw Error("Anisotropy was not applied to the texture");
      r.resetState();
    }
    tex.dispose();
    return {output,active:Number(max>1)};
  });
  run("mrt", () => {
    const rt = new T.WebGLRenderTarget(8, 8, { count: 2, depthBuffer: false });
    r.setRenderTarget(rt);
    r.render(quad(`layout(location=1) out vec4 aux;
    void main(){gl_FragColor=vec4(1.,0.,0.,1.);aux=vec4(0.,1.,0.,1.);}`), camera);
    r.setRenderTarget(null);
    const output = quad(`uniform sampler2D a;
    uniform sampler2D b;
    void main(){gl_FragColor=gl_FragCoord.x<48.?texture(a,vec2(.5)):texture(b,vec2(.5));}`,
      {a:{value:rt.textures[0]},b:{value:rt.textures[1]}});
    const result = frame(output,...sample);
    rt.dispose();
    return result;
  });
  run("volume", () => {
    const rt = new T.WebGL3DRenderTarget(8, 8, 2, { depthBuffer: false });
    const plane = new T.Mesh(new T.PlaneGeometry(2,2), basic(0xff0000));
    const s = scene(plane);
    r.setRenderTarget(rt, 0); r.render(s, camera);
    plane.material.color.set(0x00ff00);
    r.setRenderTarget(rt, 1); r.render(s, camera);
    r.setRenderTarget(null);
    const output = quad(`uniform sampler3D volume;
    void main(){gl_FragColor=texture(volume,vec3(.5,.5,gl_FragCoord.x<48.?.25:.75));}`,
      {volume:{value:rt.texture}});
    const result = frame(output,...sample);
    rt.dispose();
    return result;
  });
  run("arrayLayers", () => {
    // An array with six layers still has integer layers, never cube directions.
    const data = new Uint8Array(6 * 4);
    data.set([255,0,0,255],0);
    data.set([0,255,0,255],20);
    const tex = new T.DataArrayTexture(data,1,1,6);
    tex.needsUpdate = true;
    const output = quad(`uniform sampler2DArray atlas;
      void main(){gl_FragColor=texture(atlas,vec3(.5,.5,gl_FragCoord.x<48.?0.:5.));}`,
      {atlas:{value:tex}});
    const first = frame(output,...sample);
    // Dirty both CPU entries but only upload layer 5. Layer 0 must stay red.
    data.fill(255);
    data.set([0,0,255,255],20);
    tex.addLayerUpdate(5);
    tex.needsUpdate = true;
    const changed = frame(output,...sample);
    const dirty = tex.layerUpdates.size;
    const S = T.TSL;
    const m = new T.NodeMaterial();
    m.fragmentNode = S.texture(tex).depth(S.uv().x.greaterThan(.5).select(5,0));
    const graph = frame(scene(new T.Mesh(new T.PlaneGeometry(2,2),m)),...sample);
    tex.dispose();
    return {first,changed,dirty,graph};
  });
  run("arrayTarget", () => {
    const rt = new T.WebGLArrayRenderTarget(8,8,6,{count:2,depthBuffer:false});
    const source = quad(`layout(location=1) out vec4 aux;
      uniform vec3 tint;
      void main(){gl_FragColor=vec4(tint,1.);aux=vec4(tint.grb,1.);}`,
      {tint:{value:new T.Vector3(1,0,0)}});
    r.setRenderTarget(rt,5); r.render(source,camera);
    source.children[0].material.uniforms.tint.value.set(0,0,1);
    r.setRenderTarget(rt,1); r.render(source,camera);
    r.setRenderTarget(null);
    const output = quad(`uniform sampler2DArray a;
      uniform sampler2DArray b;
      void main(){gl_FragColor=gl_FragCoord.x<48.?texelFetch(a,ivec3(4,4,1),0):texelFetch(b,ivec3(4,4,5),0);}`,
      {a:{value:rt.textures[0]},b:{value:rt.textures[1]}});
    const result = frame(output,...sample);
    rt.dispose();
    return result;
  });
  run("blocks", () => {
    const format = T.RGBA_S3TC_DXT1_Format;
    const block = color => new Uint8Array([color&255,color>>8,0,0,0,0,0,0]);
    const R = block(0xf800), G = block(0x07e0), B = block(0x001f);
    const mip = (data,n=4)=>({data,width:n,height:n});
    const tex = new T.CompressedTexture([mip(R),mip(G,2),mip(B,1)],4,4,format);
    tex.needsUpdate = true;
    const output = quad(`uniform sampler2D albedo;
      void main(){gl_FragColor=textureLod(albedo,vec2(.5),gl_FragCoord.x<48.?0.:1.);}`,
      {albedo:{value:tex}});
    const levels = frame(output,...sample);
    const direct = Number(r.resources.get(tex).slots.get("blocks").count.stored === format);
    const atlas = new T.CompressedArrayTexture([mip(new Uint8Array([...R,...B]))],4,4,2,format);
    atlas.needsUpdate = true;
    const layers = quad(`uniform sampler2DArray colors;
      void main(){gl_FragColor=texture(colors,vec3(.5,.5,gl_FragCoord.x<48.?0.:1.));}`,
      {colors:{value:atlas}});
    const first = frame(layers,...sample);
    atlas.mipmaps[0].data.set([...B,...G]);
    atlas.addLayerUpdate(1);
    atlas.needsUpdate = true;
    const changed = frame(layers,...sample);
    const cube = new T.CompressedCubeTexture([B,G,R,G,B,R].map(data=>({width:4,height:4,
      mipmaps:[mip(data)]})),format);
    cube.needsUpdate = true;
    const faces = frame(quad(`uniform samplerCube sky;
      void main(){gl_FragColor=texture(sky,vec3(gl_FragCoord.x<48.?1.:-1.,0.,0.));}`,
      {sky:{value:cube}}),...sample);
    const small = new T.CompressedTexture([mip(G,2)],2,2,format);
    small.needsUpdate = true;
    output.children[0].material.uniforms.albedo.value = small;
    const fallback = frame(output,sample[0]);
    for (const t of [tex,atlas,cube,small]) t.dispose();
    return {levels,direct,first,changed,faces,fallback};
  });
  run("lut", () => {
    const output = quad(`uniform float lookup[5]; uniform vec2 colors[2];
    void main(){int i=gl_FragCoord.x<48.?0:1;
      gl_FragColor=vec4(colors[i],lookup[2*i+2],1.);}`,
      { lookup:{value:new Float32Array([0,0,0,0,1])}, colors:{value:[new T.Vector2(1,0),new T.Vector2(0,1)]} });
    return frame(output, ...sample);
  });
  run("samplerScope", () => {
    const texture = new T.DataTexture(new Uint8Array([255,0,0,255]),1,1);
    texture.needsUpdate = true;
    const output = quad(`uniform highp sampler2D source;
      vec4 readPixel(sampler2D t, vec2 p){return texture(t,p);}
      vec4 lookup(sampler2D img){return readPixel(img,vec2(.5));}
      float scale(float t){return t*2.;}
      void main(){vec4 c=lookup(source);gl_FragColor=vec4(c.r,scale(.5),0.,1.);}`,
      {source:{value:texture}});
    return frame(output,[0,0]);
  });
  run("graph", () => {
    const S = T.TSL;
    const u = S.uniform(1), halves = S.varying(S.uv().x);
    const m = new T.NodeMaterial();
    m.userData.tint = 1;
    m.fragmentNode = S.Fn(() => {
      const pixel = S.vec3(0).toVar();
      S.If(halves.lessThan(.5), () => {
        pixel.r.assign(u);
      }).Else(() => {
        pixel.g.assign(S.materialReference("userData.tint","float"));
      });
      S.Loop(2, () => pixel.b.addAssign(.5));
      return S.vec4(pixel,1);
    })();
    const s = scene(new T.Mesh(new T.PlaneGeometry(2,2),m));
    const first = frame(s,...sample);
    const programs = r.info.programs.length;
    u.value = 0;
    m.userData.tint = 0;
    const second = frame(s,...sample);
    return { first, second, compiled:r.info.programs.length-programs };
  });
  run("coverage", () => {
    const mat = new T.MeshBasicMaterial({color:0xff0000,alphaHash:true,opacity:.5});
    const mesh = new T.Mesh(new T.PlaneGeometry(2,2),mat);
    const source = scene(mesh);
    const image = () => { r.render(source,camera); return grab(r,size); };
    const first = image(), second = image();
    let lit = 0;
    for (let i=0;i<first.length;i+=4) if (first[i]>0) lit++;
    const same = first.every((x,i)=>x===second[i]);
    mat.alphaHash = false;
    mat.dithering = true;
    mat.color.setRGB(.5,.5,.5);
    mat.opacity = 1;
    const samples = image().filter((_,i)=>i%4===0);
    const low = Math.min(...samples), high = Math.max(...samples);
    return {stable:+same,partial:+(lit>.3*size*size && lit<.7*size*size),
      dither:+(high>low && high-low<=2)};
  });
  run("toneMapping", () => {
    const mat = new T.MeshBasicMaterial({color:new T.Color().setRGB(.5,.25,.125)});
    const source = scene(new T.Mesh(new T.PlaneGeometry(2,2),mat));
    const srgb = frame(source,sample[0])[0];
    try {
      r.outputColorSpace = T.LinearSRGBColorSpace;
      const linear = frame(source,sample[0])[0];
      r.toneMapping = T.ReinhardToneMapping;
      const first = frame(source,sample[0])[0];
      const programs = r.info.programs.length;
      r.toneMappingExposure = 2;
      const second = frame(source,sample[0])[0];
      const compiled = r.info.programs.length-programs;
      mat.toneMapped = false;
      const bypass = frame(source,sample[0])[0];
      return {srgb,linear,first,second,compiled,bypass};
    } finally {
      r.outputColorSpace = T.SRGBColorSpace;
      r.toneMapping = T.NoToneMapping;
      r.toneMappingExposure = 1;
    }
  });
  run("graphFunctions", () => {
    const S = T.TSL, m = new T.MeshBasicNodeMaterial();
    m.outputColorTransform = false;
    const image = new T.DataTexture(new Uint8Array([51,102,204,255,153,51,102,255]),2,1);
    image.needsUpdate = true;
    const sampleMap = S.glslFn(
      "vec3 readTint(sampler2D tex,vec2 place){return texture(tex,place).rgb;}");
    const invert = S.glslFn("float invValue(float x){ return 1.0-x; }");
    const update = S.glslFn(
      "void setTint(inout vec3 rgb,float factor){rgb.r=invValue(rgb.r);rgb.g*=factor;}",[invert]);
    const gain = S.wgslFn(`fn brightness(v:vec3<f32>, factor:f32)->vec3f {
      let scaled = v * factor;
      let energy = dot(scaled,scaled);
      return select(scaled,vec3f(1.0),energy>2.0);
    }`);
    m.fragmentNode = S.Fn(() => {
      const rgb = sampleMap({place:S.uv(),tex:S.texture(image)}).toVar();
      update(rgb,S.expression("0.5","float"));
      return S.vec4(gain(rgb,.5),1);
    })();
    return frame(scene(new T.Mesh(new T.PlaneGeometry(2,2),m)),...sample);
  });
  run("graphMapping", () => {
    const S = T.TSL, m = new T.MeshBasicNodeMaterial();
    m.outputColorTransform = false;
    function color(r,g) {
      const t = new T.DataTexture(new Uint8Array([r,g,0,255]),1,1);
      t.needsUpdate = true;
      return S.texture(t);
    }
    const blend = S.triplanarTextures(color(255,0),color(0,255),null,1,S.positionLocal,S.vec3(1,3,0));
    const cap = S.vec3(S.matcapUV,S.shapeCircle(S.vec2(.5)));
    m.fragmentNode = S.vec4(S.uv().x.lessThan(.5).select(blend.rgb,cap),1);
    return frame(scene(new T.Mesh(new T.PlaneGeometry(2,2),m)),...sample);
  });
  run("graphMath", () => {
    const S = T.TSL, m = new T.MeshBasicNodeMaterial();
    m.outputColorTransform = false;
    const scale = S.mat3(2,0,0,0,3,0,0,0,4);
    const n = S.transformNormal(S.vec3(2,3,0),scale);
    const test = n.lengthSq().sub(1).abs().lessThan(.001)
      .and(S.vec3(1,2,3).greaterThan(0).all()).and(S.vec2(1,0).lessThan(1).any());
    const left = S.vec3(n.xy,scale.determinant().div(48));
    const right = S.vec3(S.float(-.125).cbrt().abs(),S.oscTriangle(.125),S.oscSine(.25));
    const v = S.uv().x.lessThan(.5).select(left,right);
    m.fragmentNode = S.vec4(test.select(v,S.vec3(0)),1);
    return frame(scene(new T.Mesh(new T.PlaneGeometry(2,2),m)),...sample);
  });
  run("graphUV", () => {
    const S = T.TSL, m = new T.MeshBasicNodeMaterial();
    m.outputColorTransform = false;
    const coord = S.rotateUV(S.vec2(.75,.5),S.HALF_PI);
    const row = S.spritesheetUV(S.vec2(2,4),S.vec2(.5),2);
    const sphere = S.equirectUV(S.equirectDirection(S.vec2(.3,.7)));
    const axis = S.rotate(S.vec3(1,0,0),S.vec3(S.HALF_PI,0,S.HALF_PI),"XYZ");
    const left = S.vec3(coord,axis.z), right = S.vec3(row,sphere.y);
    m.fragmentNode = S.vec4(S.uv().x.lessThan(.5).select(left,right),1);
    return frame(scene(new T.Mesh(new T.PlaneGeometry(2,2),m)),...sample);
  });
  run("graphBits", () => {
    const S = T.TSL, m = new T.MeshBasicNodeMaterial();
    m.outputColorTransform = false;
    const x = S.uv().x.lessThan(.5).select(S.uint(16),S.uint(0));
    const counts = S.vec3(x.countLeadingZeros(),x.countTrailingZeros(),x.countOneBits());
    const bits = S.vec3(.2,.5,.9).floatBitsToUint().uintBitsToFloat();
    const bytes = S.ivec4(-50,10,100,300).pack4xI8Clamp().unpack4xI8().toVec4();
    const right = S.vec3(S.unpackHalf2x16(S.packHalf2x16(S.vec2(.25,.75))),bytes.w.div(255));
    const left = S.unpackUnorm4x8(S.packUnorm4x8(S.vec4(bits,1))).xyz;
    const ok = x.greaterThan(0).select(
      counts.equal(S.vec3(27,4,1)), counts.equal(S.vec3(32,32,0)));
    m.fragmentNode = S.vec4(ok.select(x.greaterThan(0).select(left,right),S.vec3(0)),1);
    return frame(scene(new T.Mesh(new T.PlaneGeometry(2,2),m)),...sample);
  });
  run("graphTypes", () => {
    const S = T.TSL, m = new T.MeshBasicNodeMaterial();
    m.outputColorTransform = false;
    const mix = S.float(.25).mix(.1,.9);
    const step = S.float(.75).step(.5);
    const smooth = S.float(.25).smoothstep(0,1);
    const transform = S.mat4(0,2,0,10, 0,0,1,20, 1,0,0,30, 0,0,0,1);
    const axis = S.vec3(0,1,0).transformDirection(transform);
    const left = S.vec3(mix,step.mul(axis.x),smooth);
    const matrix = S.mat3(0,1,0, 0,0,1, 1,0,0);
    const limit = S.vec3(.5).lessThan(S.vec3(1,0,1));
    const edited = S.vec3(.6,.3,.4).setYZ(S.vec2(.1,.5)).flipR();
    const unit = matrix.transformDirection(S.vec4(4,0,0,.5));
    const right = limit.select(matrix.mul(edited),S.vec3(unit.z.mul(.2))).mul(unit.w);
    m.fragmentNode = S.vec4(S.uv().x.lessThan(.5).select(left,right),1);
    return frame(scene(new T.Mesh(new T.PlaneGeometry(2,2),m)),...sample);
  });
  run("graphTexture", () => {
    const S = T.TSL;
    const data = new T.DataTexture(new Uint8Array([255,0,0,255,0,255,0,255]),2,1);
    data.needsUpdate = true;
    const m = new T.NodeMaterial();
    const lookup = S.texture(data);
    const xy = S.ivec2(S.uv().mul(S.textureSize(lookup)));
    m.fragmentNode = S.textureLoad(lookup,xy);
    const s = scene(new T.Mesh(new T.PlaneGeometry(2,2),m));
    return frame(s,...sample);
  });
  run("textureTransforms", () => {
    const S = T.TSL;
    const tex = new T.DataTexture(new Uint8Array([255,0,0,255,0,255,0,255]),2,1);
    tex.needsUpdate = true;
    const uniform = S.uniformTexture(tex);
    const m = new T.NodeMaterial({fragmentNode:uniform});
    const quad = scene(new T.Mesh(new T.PlaneGeometry(2,2),m));
    const read = () => frame(quad,...sample);
    const a = read();
    tex.offset.x = .5;
    const b = read();
    const other = new T.DataTexture(new Uint8Array([0,255,0,255,255,0,0,255]),2,1);
    other.needsUpdate = true;
    uniform.value = other;
    const c = read();
    const target = new T.WebGLRenderTarget(size,size,{depthTexture:new T.DepthTexture(size,size)});
    r.setRenderTarget(target);
    frame(quad);
    r.setRenderTarget(null);
    const d = S.texture(target.depthTexture);
    m.fragmentNode = S.vec4(d.compare(.2),d.compare(.8),0,1);
    m.needsUpdate = true;
    const compared = read();
    target.dispose();
    tex.dispose();
    other.dispose();
    return [a,b,c,compared];
  });
  run("pipeline", () => {
    const S = T.TSL, m = basic(0xff0000);
    const src = scene(new T.Mesh(new T.PlaneGeometry(2,2),m));
    const pass = S.pass(src,camera).setResolutionScale(.5);
    pass.setMRT(S.mrt({output:S.output,normals:S.normalView}));
    const color = pass.getTextureNode(), normals = pass.getTextureNode("normals");
    const prev = pass.getPreviousTextureNode();
    const depth = pass.getLinearDepthNode();
    const show = S.Fn(() => {
      const sample = S.uv().x.lessThan(.5).select(color, normals);
      return S.vec4(sample.rgb,1);
    })();
    const post = new T.RenderPipeline(r, S.rtt(show,32,16));
    const render = () => {
      post.render();
      const pixels = grab(r,size);
      return [.25,.75].map(x => {
        const at = (size/2*size + size*x)*4;
        return pixels.slice(at,at+3);
      });
    };
    const first = render();
    post.outputNode = S.uv().x.lessThan(.5).select(prev,color);
    m.color.set(0x00ff00);
    const second = render();
    post.outputNode = S.vec4(depth.lessThan(.51).select(1,0),depth.greaterThan(.49).select(1,0),0,1);
    const linear = render();
    const width = pass.renderTarget.width;
    const restored = !r.getRenderTarget() && !r.getMRT();
    post.dispose(); pass.dispose();
    return {first, second, linear, width, restored:+restored};
  });
  run("areaProbe", () => {
    const panel = new T.RectAreaLight(0xff0000,1,2,2);
    panel.position.z = 1;
    const probe = new T.LightProbe();
    probe.sh.coefficients[0].set(0,Math.PI/.886227,0);
    const surface = new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshLambertMaterial());
    const s = scene(surface,panel,probe);
    const read = () => frame(s,[0,0])[0];
    const lit = read();
    panel.rotation.y = Math.PI;
    const back = read();
    probe.intensity = 0;
    return [lit,back,read()];
  });
  run("materials", () => {
    const loader = new T.MaterialLoader();
    const map = new T.DataTexture(new Uint8Array([255,0,0,255]),1,1);
    map.needsUpdate = true;
    loader.setTextures({cap:map});
    const sprite = new T.Mesh(new T.PlaneGeometry(1,1),loader.parse({type:"MeshNormalMaterial"}));
    const s = scene(sprite);
    const read = () => frame(s,[0,0])[0];
    const normal = read();
    sprite.material = loader.parse({type:"MeshMatcapMaterial",matcap:"cap"});
    const matcap = read();
    const color = new T.Uniform(new T.Vector4(1,0,0,1));
    const group = new T.UniformsGroup().setName("Paint").add(color);
    sprite.material = new T.RawShaderMaterial({
      vertexShader:`#version 300 es
        precision highp float;
        uniform mat4 projectionMatrix, modelViewMatrix;
        in vec3 position;
        void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`#version 300 es
        precision highp float;
        layout(std140) uniform Paint { vec4 tint; } paint;
        out vec4 pixel;
        void main(){pixel=paint.tint;}`,
      uniformsGroups:[group],
    });
    const first = read();
    color.value.set(0,1,0,1);
    const second = read();
    return {normal,matcap,first,second};
  });
  run("fxaa", () => {
    const S = T.TSL;
    const m = new T.MeshBasicNodeMaterial();
    m.fragmentNode = S.uv().x.add(S.uv().y).lessThan(1).select(S.vec4(1,0,0,1),S.vec4(0,1,0,1));
    const pass = S.pass(scene(new T.Mesh(new T.PlaneGeometry(2,2),m)),camera);
    const post = new T.RenderPipeline(r,T.fxaa(pass));
    post.render();
    const pixels = grab(r,size);
    const at = (x,y) => pixels.slice((y*size+x)*4,(y*size+x)*4+3);
    const edge = Array.from({length:5},(_,i) => at(48+i-2,48)).some(
      ([red,green]) => red > 0 && green > 0);
    post.dispose(); pass.dispose();
    return {left:at(10,48),right:at(88,48),edge:+edge};
  });
  run("cubeTarget", () => {
    const texture = new T.DataTexture(new Uint8Array([255,0,0,255,255,0,0,255]),2,1);
    texture.needsUpdate = true;
    const cube = new T.CubeRenderTarget(16);
    cube.fromEquirectangularTexture(r,texture);
    const m = new T.NodeMaterial({fragmentNode:T.TSL.cubeTexture(cube.texture,T.TSL.vec3(1,0,0))});
    const s = scene(new T.Mesh(new T.PlaneGeometry(2,2),m));
    const filled = frame(s,[0,0])[0];
    r.setClearColor(0x00ff00,1);
    cube.clear(r);
    r.setClearColor(0,1);
    const cleared = frame(s,[0,0])[0];
    texture.dispose(); cube.dispose();
    return [filled,cleared];
  });
  run("cascadeNode", () => {
    const receiver = new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshLambertNodeMaterial());
    receiver.receiveShadow = true;
    const caster = new T.Mesh(new T.BoxGeometry(.36,.38,.36),basic(0xffffff));
    caster.position.set(.5,0,1); caster.castShadow = true;
    const light = new T.DirectionalLight(0xffffff,Math.PI);
    light.position.set(1,0,1);
    light.castShadow = true;
    light.shadow.mapSize.set(256,256);
    light.shadow.camera.far = 20;
    light.shadow.shadowNode = new T.CSMShadowNode(light,{
      cascades:2, mode:"uniform",lightMargin:2,
    });
    const s = scene(receiver,caster,light,light.target);
    r.shadowMap.enabled = true;
    const read = () => frame(s,[-.5,0],[-.5,.65]);
    const near = read();
    caster.position.z -= 2; receiver.position.z -= 2;
    const far = read();
    caster.visible = false;
    const open = read();
    light.shadow.shadowNode.dispose();
    return {near,far,open};
  });
  run("cascade", () => {
    const receiver = new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshLambertMaterial());
    receiver.receiveShadow = true;
    const caster = new T.Mesh(new T.BoxGeometry(.36,.38,.36),basic(0xffffff));
    caster.position.set(.5,0,1); caster.castShadow = true;
    const s = scene(receiver,caster);
    r.shadowMap.enabled = true;
    const sun = new T.CSM({camera, parent:s, cascades:2, mode:"uniform", shadowMapSize:256,
      lightIntensity:Math.PI, lightDirection:new T.Vector3(-1,0,-1), lightMargin:2, lightFar:20});
    sun.setupMaterial(receiver.material);
    const read = () => frame(s, [-.5,0],[-.5,.65]);
    const near = read();
    caster.position.z -= 2; receiver.position.z -= 2;
    const far = read();
    caster.visible = false;
    const open = read();
    sun.remove(); sun.dispose();
    return {near,far,open};
  });
  r.dispose();
  return tests;
}
