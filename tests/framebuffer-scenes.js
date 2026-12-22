// Render targets, passes and probes, for tests/framebuffer.mjs. Returns pixels
// for it to check, and throws at anything else that is wrong.
// Reads the bound target or canvas, and any WebGL error.
export function reader(r) {
  const gl = r.getContext();
  return {
    error: () => gl?.getError() ?? 0,
    pixel(x, y) {
      if (!gl) return Array.from(r.backend.read(x, y, 1, 1));
      const buf = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      return Array.from(buf);
    },
  };
}
export async function targets(T) {
  const r = new T.WebGLRenderer();
  const { pixel, error } = reader(r);
  const target = new T.WebGLRenderTarget(64, 64);
  r.setDrawingBufferSize(32, 32, 2);
  r.setRenderTarget(target);
  r.setClearColor(0xff0000);
  r.clear();
  const a = pixel(32, 32);
  r.setRenderTarget(null);
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(50, 1, 0.1, 10);
  cam.position.z = 2;
  scene.add(
    new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.MeshBasicMaterial({ map: target.texture }),
    ),
  );
  r.setClearColor(0x0000ff);
  r.clear();
  r.setScissor(0, 0, 16, 32);
  r.setScissorTest(true);
  r.setViewport(0, 0, 32, 32);
  await r.compileAsync(scene, cam);
  r.render(scene, cam);
  const b = pixel(16, 32),
    c = pixel(48, 32);
  target.setSize(12, 12);
  r.setRenderTarget(target);
  r.setClearColor(0x00ff00);
  r.clear();
  r.clearDepth();
  const d = pixel(4, 4);
  target.dispose();
  r.resetState();
  const composer = new T.EffectComposer(r);
  const pass = new T.ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader:
      "varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader:
      "uniform sampler2D tDiffuse; varying vec2 vUv; void main(){gl_FragColor=texture2D(tDiffuse,vUv).bgra;}",
  });
  r.setScissorTest(false);
  r.setClearColor(0xff0000);
  composer.addPass(new T.RenderPass(new T.Scene(), cam));
  composer.addPass(pass);
  composer.render();
  const out = pixel(32, 32);
  const output = new T.OutputPass();
  composer.addPass(output);
  composer.render();
  const displayed = pixel(32, 32);
  if (displayed[2] !== 255 || displayed[0] !== 0)
    throw Error("Output pass lost the sampled color: " + displayed);
  r.toneMapping = T.ACESFilmicToneMapping;
  composer.render();
  const mapped = pixel(32, 32);
  if (mapped[2] === 255 || mapped[2] < 100)
    throw Error("ACES output invalid: " + mapped);
  for (let i = 0; i < 65536; i++) {
    if ((i & 0x7c00) === 0x7c00) continue;
    if (T.DataUtils.toHalfFloat(T.DataUtils.fromHalfFloat(i)) !== i)
      throw Error("Half float mismatch " + i);
  }
  const smaa = new T.SMAAPass();
  await Promise.all([smaa._areaTexture.ready, smaa._searchTexture.ready]);
  const post = [
    new T.BokehPass(scene, cam),
    new T.ShaderPass(T.FXAAShader),
    smaa,
  ];
  scene.children[0].material.map = null;
  scene.children[0].material.needsUpdate = true;
  for (const effect of post) composer.addPass(effect);
  composer.render();
  if (error()) throw Error("Postprocessing GL error");
  for (const effect of post) effect.dispose();
  // Model a bright planet next to a dark ship in a linear HDR frame.
  const hdr = new T.WebGLRenderTarget(64, 64, { type: T.HalfFloatType });
  const bloom = new T.UnrealBloomPass(new T.Vector2(64, 64), 0.3, 0.3, 0.85);
  r.setRenderTarget(hdr);
  const bright = new T.Mesh(
    new T.PlaneGeometry(1, 2).translate(-0.5, 0, 0),
    new T.MeshBasicMaterial({ color: new T.Color(500, 500, 500) }),
  );
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 1, 3);
  flat.position.z = 2;
  r.setClearColor(0);
  r.render(bright, flat);
  bloom.render(r, null, hdr);
  pass.renderToScreen = true;
  pass.render(r, null, hdr);
  const near = pixel(33, 32)[0],
    far = pixel(62, 32)[0];
  if (error() || near <= far || near > 78)
    throw Error("HDR bloom lost contrast " + JSON.stringify({ near, far }));
  hdr.dispose();
  bloom.dispose();
  const gear = scene.children[0];
  gear.onBeforeRender = () => gear.geometry.setDrawRange(0, 0);
  gear.onAfterRender = () => gear.geometry.setDrawRange(0, Infinity);
  r.render(scene, cam);
  if (gear.geometry.drawRange.count !== Infinity)
    throw Error("Culled landing gear retained an empty draw range");
  gear.onBeforeRender = gear.onAfterRender = () => {};
  const cube = new T.WebGLCubeRenderTarget(16);
  const probe = new T.CubeCamera(0.1, 100, cube);
  const room = new T.RoomEnvironment();
  probe.update(r, room);
  if (r.getRenderTarget() !== null || error())
    throw Error("Cube rendering failed");
  const pmrem = new T.PMREMGenerator(r);
  pmrem.compileCubemapShader();
  for (let face = 0; face < 6; face++) {
    r.setRenderTarget(cube, face);
    r.setClearColor(face === 4 ? 0xff0000 : 0x0000ff);
    r.clear();
  }
  r.setRenderTarget(null);
  const filtered = pmrem.fromCubemap(cube.texture);
  if (pmrem.fromCubemap(cube.texture, filtered) !== filtered)
    throw Error("Probe target was replaced");
  scene.environment = filtered.texture;
  const metal = new T.MeshStandardMaterial({
    roughness: 0,
    metalness: 1,
    color: 0xffffff,
  });
  scene.children[0].material = metal;
  r.setClearColor(0);
  r.render(scene, cam);
  const smooth = pixel(32, 32);
  metal.roughness = 1;
  r.render(scene, cam);
  const rough = pixel(32, 32);
  if (
    error() ||
    smooth[0] < 150 ||
    rough[0] >= smooth[0] ||
    rough[2] <= smooth[2]
  )
    throw Error("Unexpected probe pixels " + JSON.stringify({ smooth, rough }));
  pmrem.dispose();
  filtered.dispose();
  room.dispose();
  cube.dispose();
  output.dispose();
  pass.dispose();
  composer.dispose();
  // Every kind of target holds what was drawn and is sampled back.
  const solid = new T.Scene(),
    sheet = new T.Scene(),
    straight = new T.OrthographicCamera(-1, 1, 1, -1, 1, 3);
  straight.position.z = 2;
  solid.add(
    new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.MeshBasicMaterial({ color: 0x00ffff }),
    ),
  );
  const depth = (type) => {
    const texture = new T.DepthTexture(16, 16);
    texture.type = type;
    return texture;
  };
  const kinds = {
    half: { type: T.HalfFloatType },
    packed: { type: T.UnsignedInt101111Type, format: T.RGBFormat },
    stencil: { stencilBuffer: true },
    bare: { depthBuffer: false },
    depth24: { depthTexture: depth(T.UnsignedIntType) },
    depth32: { depthTexture: depth(T.FloatType) },
  };
  for (const [name, options] of Object.entries(kinds)) {
    const kind = new T.WebGLRenderTarget(16, 16, options);
    r.setRenderTarget(kind);
    r.render(solid, straight);
    r.setRenderTarget(null);
    for (const [map, want] of [
      [kind.texture, [0, 255, 255]],
      [kind.depthTexture, [188, 0, 0]],
    ]) {
      if (!map) continue;
      sheet.clear();
      sheet.add(
        new T.Mesh(new T.PlaneGeometry(2, 2), new T.MeshBasicMaterial({ map })),
      );
      r.render(sheet, straight);
      const got = pixel(32, 32);
      if (want.some((x, i) => Math.abs(x - got[i]) > 2))
        throw Error(`A ${name} target came back as ${got}, not ${want}`);
    }
    // Losing its texture first must not stop the engine.
    kind.texture.dispose();
    r.setRenderTarget(kind);
    r.setRenderTarget(null);
    kind.dispose();
  }
  r.render(solid, straight);
  if (pixel(32, 32)[1] !== 255) throw Error("Drawing stopped");
  const plane = new T.PlaneGeometry().toNonIndexed();
  const welded = T.mergeVertices(plane);
  if (welded.attributes.position.count !== 4 || welded.index.count !== 6)
    throw Error("Vertex welding failed");
  r.dispose();
  return [a, b, c, d, out, error()];
}
// A slanted edge is stepped without antialiasing and smooth with it, and stays
// so after drawing elsewhere. A clear canvas keeps its alpha only when asked.
export async function edges(T, backend) {
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 3),
    out = {};
  camera.position.z = 2;
  const sheet = new T.Mesh(
    new T.PlaneGeometry(2, 1),
    new T.MeshBasicMaterial(),
  );
  sheet.rotation.z = 0.3;
  scene.add(sheet);
  for (const antialias of [false, true]) {
    const r = new T[backend]({ antialias, preserveDrawingBuffer: true });
    r.setSize(32, 32);
    const { pixel } = reader(r);
    const between = () => {
      r.render(scene, camera);
      let n = 0;
      for (let y = 0; y < 32; y++)
        for (let x = 0; x < 32; x++) {
          const [level] = pixel(x, y);
          n += level > 20 && level < 235;
        }
      return n;
    };
    const first = between(),
      target = new T.WebGLRenderTarget(8, 8);
    r.setRenderTarget(target);
    r.render(scene, camera);
    r.setRenderTarget(null);
    out[antialias ? "smooth" : "stepped"] = [first, between()];
    target.dispose();
    r.dispose();
  }
  for (const alpha of [false, true]) {
    const r = new T[backend]({ alpha, preserveDrawingBuffer: true });
    r.setSize(8, 8);
    r.setClearColor(0xff0000, 0.5);
    r.clear();
    out[alpha ? "clear" : "solid"] = reader(r).pixel(4, 4)[3];
    r.dispose();
  }
  return out;
}
