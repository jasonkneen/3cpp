// Render targets, passes and probes, for tests/framebuffer.mjs. Returns pixels
// for it to check, and throws at anything else that is wrong.
// Reads the bound target or canvas, counting rows from the bottom, and any
// WebGL error.
export function reader(r) {
  if (r.backend.isWebGPUBackend) {
    const copy = new OffscreenCanvas(1, 1).getContext("2d", {
      willReadFrequently: true,
    });
    return {
      error: () => 0,
      async pixel(x, y) {
        const target = r.getRenderTarget();
        if (target)
          return Array.from(
            await r.readRenderTargetPixelsAsync(
              target,
              x,
              target.height - 1 - y,
              1,
              1,
            ),
          );
        const { height } = r.domElement;
        copy.clearRect(0, 0, 1, 1);
        copy.drawImage(r.domElement, x, height - 1 - y, 1, 1, 0, 0, 1, 1);
        const [red, green, blue, alpha] = copy.getImageData(0, 0, 1, 1).data;
        // Undoes the division by alpha that reading a 2D canvas does.
        return [red, green, blue]
          .map((v) => Math.round((v * alpha) / 255))
          .concat(alpha);
      },
    };
  }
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
export async function targets(T, backend) {
  const r = new T[backend]();
  await r.init?.();
  const { pixel, error } = reader(r);
  const target = new T.WebGLRenderTarget(64, 64);
  r.setDrawingBufferSize(32, 32, 2);
  r.setRenderTarget(target);
  r.setClearColor(0xff0000);
  r.clear();
  const a = await pixel(32, 32);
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
  const b = await pixel(16, 32),
    c = await pixel(48, 32);
  target.setSize(12, 12);
  r.setRenderTarget(target);
  r.setClearColor(0x00ff00);
  r.clear();
  r.clearDepth();
  const d = await pixel(4, 4);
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
  const out = await pixel(32, 32);
  const output = new T.OutputPass();
  composer.addPass(output);
  composer.render();
  const displayed = await pixel(32, 32);
  if (displayed[2] !== 255 || displayed[0] !== 0)
    throw Error("Output pass lost the sampled color: " + displayed);
  r.toneMapping = T.ACESFilmicToneMapping;
  composer.render();
  const mapped = await pixel(32, 32);
  if (mapped[2] === 255 || mapped[2] < 100)
    throw Error("ACES output invalid: " + mapped);
  // The rest of this fixture tests unmodified target values. A canvas draw
  // now honors the renderer's ACES setting even outside the composer.
  r.toneMapping = T.NoToneMapping;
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
  // This used to be (0.3, 0.3, 0.85) against a 500x-bright source, back
  // when two compounding bugs (a soft-knee high-pass that crushed bright
  // HDR peaks ~500x before they ever reached the blur, and a composite
  // scale that divided by 3 instead of multiplying) made the whole chain
  // roughly 4500x weaker than real three's. Those parameters now legitimately
  // saturate both near and far once the bugs are fixed, matching exactly
  // what three itself renders for that scene (confirmed via a standalone
  // three-vs-engine pixel comparison, not committed) - so they no longer
  // exercise a meaningful near/far gradient. These milder parameters do,
  // confirmed against real three to the same single-pixel (rounding)
  // tolerance as the rest of this scene: near 197, far 69.
  const bloom = new T.UnrealBloomPass(new T.Vector2(64, 64), 0.1, 0.05, 0.95);
  r.setRenderTarget(hdr);
  const bright = new T.Mesh(
    new T.PlaneGeometry(1, 2).translate(-0.5, 0, 0),
    new T.MeshBasicMaterial({ color: new T.Color(2, 2, 2) }),
  );
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 1, 3);
  flat.position.z = 2;
  r.setClearColor(0);
  r.render(bright, flat);
  bloom.render(r, null, hdr);
  pass.renderToScreen = true;
  pass.render(r, null, hdr);
  const near = (await pixel(33, 32))[0],
    far = (await pixel(62, 32))[0];
  if (error() || near <= far || Math.abs(near - 197) > 2 || Math.abs(far - 69) > 2)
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
  const smooth = await pixel(32, 32);
  metal.roughness = 1;
  r.render(scene, cam);
  const rough = await pixel(32, 32);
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
      const got = await pixel(32, 32);
      if (want.some((x, i) => Math.abs(x - got[i]) > 2))
        throw Error(`A ${name} target came back as ${got}, not ${want}`);
    }
    // Losing its texture first must not stop the engine.
    kind.texture.dispose();
    r.setRenderTarget(kind);
    r.setRenderTarget(null);
    kind.dispose();
  }
  // A target can be read without smoothing: one red pixel beside a blue one.
  const pair = new T.WebGLRenderTarget(2, 1);
  pair.texture.minFilter = pair.texture.magFilter = T.NearestFilter;
  r.setRenderTarget(pair);
  r.setClearColor(0x0000ff);
  r.clear();
  pair.scissorTest = true;
  pair.scissor.set(0, 0, 1, 1);
  r.setRenderTarget(pair);
  r.setClearColor(0xff0000);
  r.clear();
  r.setRenderTarget(null);
  sheet.clear();
  sheet.add(
    new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.MeshBasicMaterial({ map: pair.texture }),
    ),
  );
  r.render(sheet, straight);
  const beside = [await pixel(30, 32), await pixel(33, 32)];
  if (String(beside) !== "255,0,0,255,0,0,255,255")
    throw Error("A target was smoothed: " + beside);
  pair.dispose();
  r.render(solid, straight);
  if ((await pixel(32, 32))[1] !== 255) throw Error("Drawing stopped");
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
    await r.init?.();
    r.setSize(32, 32);
    const { pixel } = reader(r);
    const between = async () => {
      r.render(scene, camera);
      let n = 0;
      for (let y = 0; y < 32; y++)
        for (let x = 0; x < 32; x++) {
          const [level] = await pixel(x, y);
          n += level > 20 && level < 235;
        }
      return n;
    };
    const first = await between(),
      target = new T.WebGLRenderTarget(8, 8);
    r.setRenderTarget(target);
    r.render(scene, camera);
    r.setRenderTarget(null);
    out[antialias ? "smooth" : "stepped"] = [first, await between()];
    target.dispose();
    r.dispose();
  }
  for (const alpha of [false, true]) {
    const r = new T[backend]({ alpha, preserveDrawingBuffer: true });
    await r.init?.();
    r.setSize(8, 8);
    r.setClearColor(0xff0000, 0.5);
    r.clear();
    out[alpha ? "clear" : "solid"] = await reader(r).pixel(4, 4);
    r.dispose();
  }
  return out;
}
// Targets with several samples a pixel: how many pixels are part covered, and
// the middle one, where the nearer square must hide the other.
export async function samples(T, backend) {
  const r = new T[backend](),
    size = 64;
  await r.init?.();
  r.setSize(size, size);
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 5;
  const square = (color, z, turn) => {
    const mesh = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshBasicMaterial({ color }),
    );
    mesh.position.z = z;
    mesh.rotation.z = turn;
    scene.add(mesh);
  };
  // The nearer one is drawn first, so only depth can keep it in front.
  square(0xffffff, 1, 0.3);
  square(0x0000ff, 0, 0.3);
  const read = async (target) => {
    const out = new Uint8Array(size * size * 4);
    if (r.backend.isWebGPUBackend)
      return r.readRenderTargetPixelsAsync(target, 0, 0, size, size);
    r.readRenderTargetPixels(target, 0, 0, size, size, out);
    return out;
  };
  const got = {};
  for (const [name, options] of Object.entries({
    one: {},
    four: { samples: 4 },
    stencil: { samples: 4, stencilBuffer: true },
    depth: { samples: 4, depthTexture: new T.DepthTexture(size, size) },
  })) {
    const target = new T.WebGLRenderTarget(size, size, options);
    r.setRenderTarget(target);
    r.render(scene, camera);
    // Reading must leave the target ready for more drawing.
    await read(target);
    r.render(scene, camera);
    const pixels = await read(target);
    let part = 0;
    for (let i = 0; i < pixels.length; i += 4)
      if (pixels[i] > 0 && pixels[i] < 255) part++;
    const middle = 4 * (size * (size / 2) + size / 2);
    got[name] = [part, ...pixels.slice(middle, middle + 4)];
    r.setRenderTarget(null);
    target.dispose();
  }
  got.error = r.backend.isWebGPUBackend ? 0 : (r.getContext()?.getError() ?? 0);
  r.dispose();
  return got;
}
// A chain made only of built-in passes (no scene's own Pass/ShaderPass, and
// for now no RenderPass, which still has no frame.hpp scene-render entry to
// call into and so still runs as JS) must cost one call into the engine,
// however many built-in passes it chains: counts backend.composePasses
// invocations across one composer.render() of Bloom then OutputPass.
export async function oneCall(T, backend) {
  const r = new T[backend]();
  await r.init?.();
  r.setSize(8, 8);
  const composer = new T.EffectComposer(r);
  composer.addPass(new T.UnrealBloomPass(new T.Vector2(8, 8), 1, 0.5, 0.8));
  composer.addPass(new T.OutputPass());
  let calls = 0;
  if (typeof r.backend.composePasses !== "function")
    throw Error("No engine-driven composePasses on this backend");
  const real = r.backend.composePasses.bind(r.backend);
  r.backend.composePasses = (...args) => {
    calls++;
    return real(...args);
  };
  composer.render();
  r.dispose();
  return calls;
}
// Counts backend.composePasses calls the same way oneCall does, but for a
// RenderPass+OutputPass chain: RenderPass is JS-only (no frame.hpp scene-
// render entry to call into yet) and Output is engine-driven, so this must
// cost exactly one engine call, not two (one that runs Output, not an extra
// one that only finds RenderPass and immediately returns).
export async function renderOutputCall(T, backend) {
  const r = new T[backend]();
  await r.init?.();
  r.setSize(8, 8);
  const composer = new T.EffectComposer(r);
  composer.addPass(new T.RenderPass(new T.Scene(), new T.PerspectiveCamera()));
  composer.addPass(new T.OutputPass());
  let calls = 0;
  const real = r.backend.composePasses.bind(r.backend);
  r.backend.composePasses = (...args) => {
    calls++;
    return real(...args);
  };
  composer.render();
  r.dispose();
  return calls;
}
// A chain with no built-in pass at all must cost zero engine calls.
export async function zeroCall(T, backend) {
  const r = new T[backend]();
  await r.init?.();
  r.setSize(8, 8);
  const composer = new T.EffectComposer(r);
  composer.addPass(new T.RenderPass(new T.Scene(), new T.PerspectiveCamera()));
  let calls = 0;
  const real = r.backend.composePasses.bind(r.backend);
  r.backend.composePasses = (...args) => {
    calls++;
    return real(...args);
  };
  composer.render();
  r.dispose();
  return calls;
}
// FXAA on a flat field finds no edge to smooth, so it must be a no-op: a
// cheap, solid-color sanity check for the engine's own FXAA kind that
// doesn't need pixel-level knowledge of the algorithm itself to verify.
export async function fxaa(T, backend) {
  const r = new T[backend]();
  await r.init?.();
  r.setSize(8, 8);
  const { pixel } = reader(r);
  r.setClearColor(0x804020);
  const composer = new T.EffectComposer(r);
  composer.addPass(new T.RenderPass(new T.Scene(), new T.PerspectiveCamera()));
  composer.addPass(new T.FXAAPass());
  composer.addPass(new T.OutputPass());
  composer.render();
  const out = await pixel(4, 4);
  r.dispose();
  return out;
}
// Ported projects predate three/addons' own FXAAPass class and commonly
// still write `new ShaderPass(FXAAShader)` directly: that idiom must also
// reach the engine's FXAA kind, not silently fall back to running as JS.
// Same flat-field no-op check as fxaa(), but counts composePasses calls too
// (and manually sets the resolution uniform, the way code using this older
// idiom always had to - there's no FXAAPass.setSize to do it automatically).
export async function fxaaShaderPass(T, backend) {
  const r = new T[backend]();
  await r.init?.();
  r.setSize(8, 8);
  const { pixel } = reader(r);
  r.setClearColor(0x804020);
  const composer = new T.EffectComposer(r);
  composer.addPass(new T.RenderPass(new T.Scene(), new T.PerspectiveCamera()));
  const fxaaPass = new T.ShaderPass(T.FXAAShader);
  fxaaPass.uniforms.resolution.value.set(1 / 8, 1 / 8);
  composer.addPass(fxaaPass);
  composer.addPass(new T.OutputPass());
  let calls = 0;
  const real = r.backend.composePasses.bind(r.backend);
  r.backend.composePasses = (...args) => {
    calls++;
    return real(...args);
  };
  composer.render();
  const out = await pixel(4, 4);
  r.dispose();
  return { out, calls };
}
// cheap, solid-color sanity check for the engine's own SMAA kind, matching
// fxaa()'s: on a flat field, the edges fragment's own discard means every
// pixel keeps whatever was already in that target, the weights pass finds
// no edge at all, and the blend stage's low-weight-sum branch passes tColor
// straight through - so a flat field should round-trip exactly, same as
// FXAA. Counts composePasses calls too (needsSwap=true costs the same
// single call a RenderPass+Output chain does once Output joins the chain).
export async function smaa(T, backend) {
  const r = new T[backend]();
  await r.init?.();
  r.setSize(8, 8);
  const { pixel } = reader(r);
  r.setClearColor(0x804020);
  const composer = new T.EffectComposer(r);
  composer.addPass(new T.RenderPass(new T.Scene(), new T.PerspectiveCamera()));
  const smaaPass = new T.SMAAPass();
  await Promise.all([smaaPass._areaTexture.ready, smaaPass._searchTexture.ready]);
  composer.addPass(smaaPass);
  composer.addPass(new T.OutputPass());
  let calls = 0;
  const real = r.backend.composePasses.bind(r.backend);
  r.backend.composePasses = (...args) => {
    calls++;
    return real(...args);
  };
  composer.render();
  const out = await pixel(4, 4);
  r.dispose();
  return { out, calls };
}

// A hard diagonal split with HDR values above 1 on one side: a Custom pass
// (no isOutputPass/isFXAAPass/UnrealBloomPass marker), so it always runs as
// JS regardless of whether the engine chain is in use, and so seeds exactly
// the same input for both sides of compareChain's A/B comparison below.
function diagonalSource(T) {
  return new T.ShaderPass({
    uniforms: {},
    vertexShader:
      "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position,1.);}",
    fragmentShader: `
varying vec2 vUv;
void main(){
  float hi = step(vUv.x, vUv.y);
  vec3 bright = vec3(2.5, 1.8, 0.3);
  vec3 dark = vec3(0.05, 0.02, 0.9);
  gl_FragColor = vec4(mix(dark, bright, hi), 1.0);
}`,
  });
}
// A Custom pass that actually reads tDiffuse and rotates its channels
// (r,g,b -> g,b,r), so running it after an engine segment only matches
// running it without one if what the engine wrote is actually what gets
// read back - diagonalSource on its own writes the same fixed image
// whatever came before it, which would make a comparison using only that
// pass pass even if a buffer got dropped or an engine segment's output
// went somewhere else entirely.
function channelRotateSource(T) {
  return new T.ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader:
      "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position,1.);}",
    fragmentShader: `
uniform sampler2D tDiffuse;
varying vec2 vUv;
void main(){
  vec4 c = texture2D(tDiffuse, vUv);
  gl_FragColor = vec4(c.g, c.b, c.r, c.a);
}`,
  });
}
// EffectComposer.render() used to fall back to this loop itself whenever a
// backend had no engine-driven composePasses (every backend binds one now,
// so src/passes.js no longer carries this path at all). Kept here only as
// the A/B tests' "JS" reference side, run explicitly instead of through
// composer.render(): proves the engine path matches what this loop would
// have drawn, the same comparison the deleted runtime fallback let these
// tests make before.
function renderPassesAsJS(composer, delta = 0) {
  const r = composer.renderer;
  for (const [i, pass] of composer.passes.entries()) {
    if (!pass.enabled) continue;
    pass.renderToScreen = composer.renderToScreen && composer.isLastEnabledPass(i);
    pass.render(r, composer.writeBuffer, composer.readBuffer, delta, false);
    if (pass.needsSwap) composer.swapBuffers();
  }
}
// Renders a whole batch of chains twice at n x n - once through the engine,
// once through renderPassesAsJS's pure-JS loop for every pass - and returns
// each config's largest per-channel difference across every pixel. Proves
// the engine path actually matches the JS path it replaces, not just that
// it runs. One renderer (so one WebGL context) per side, reused across
// every config: a browser caps how many contexts it keeps alive even once
// each is disposed, and compareOutputModes alone has 14 configs.
async function compareChains(T, backend, configs, n = 8) {
  async function run(useEngine) {
    const r = new T[backend]();
    await r.init?.();
    r.setSize(n, n);
    // Exposure is never A/B'd otherwise: the default of 1 makes None and
    // Linear tone mapping identical once written to an SDR target (see
    // effectsChangePixels), so compareOutputModes's mode comparisons would
    // never actually exercise exposure's own multiply on either side.
    r.toneMappingExposure = 2;
    const { pixel } = reader(r);
    const out = {};
    for (const { key, addPasses } of configs) {
      const composer = new T.EffectComposer(r);
      composer.addPass(diagonalSource(T));
      // await: SMAAPass's own lookup textures decode asynchronously (see
      // lookup() in effects.js), and the JS fallback side actually samples
      // them - without this, that side could render before they're ready
      // and look wrong for a reason that has nothing to do with the engine.
      await addPasses(T, composer);
      if (useEngine) composer.render();
      else renderPassesAsJS(composer);
      const rows = [];
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) rows.push(await pixel(x, y));
      out[key] = rows;
      composer.dispose();
    }
    r.dispose();
    return out;
  }
  const withEngine = await run(true);
  const withoutEngine = await run(false);
  const diffs = {};
  for (const { key } of configs) {
    let maxDiff = 0;
    for (let i = 0; i < withEngine[key].length; i++)
      for (let c = 0; c < withEngine[key][i].length; c++)
        maxDiff = Math.max(
          maxDiff,
          Math.abs(withEngine[key][i][c] - withoutEngine[key][i][c]),
        );
    diffs[key] = maxDiff;
  }
  return diffs;
}
// Output's own six real tone-mapping modes, srgb on and off: the engine
// path and the JS path it replaces must land on the same pixels for every
// one of them, not just the one mode framebuffer()'s other checks exercise.
export async function compareOutputModes(T, backend) {
  const configs = [];
  for (let mode = 0; mode <= 6; mode++)
    for (const srgb of [true, false])
      configs.push({
        key: `${mode}/${srgb}`,
        addPasses: (T, composer) => {
          composer.renderer.toneMapping = mode;
          composer.renderer.outputColorSpace = srgb ? "srgb" : "srgb-linear";
          composer.addPass(new T.OutputPass());
        },
      });
  return compareChains(T, backend, configs);
}
// Bloom and FXAA together, feeding an OutputPass, same A/B comparison. 32x32,
// not 8x8: Bloom's blur kernels and FXAA's edge search both need more than a
// couple of texels of room to actually do anything.
export async function compareBloomFXAA(T, backend) {
  const diffs = await compareChains(
    T,
    backend,
    [
      {
        key: "bloomFXAA",
        addPasses: (T, composer) => {
          composer.addPass(new T.UnrealBloomPass(new T.Vector2(32, 32), 1, 0.5, 0.8));
          composer.addPass(new T.FXAAPass());
          composer.addPass(new T.OutputPass());
        },
      },
    ],
    32,
  );
  return diffs.bloomFXAA;
}
// SMAA alone feeding an OutputPass, same A/B comparison. 64x64: its search
// passes walk up to SMAA_MAX_SEARCH_STEPS (8) texels looking for the far
// edge of each line, so a tiny target would clip every search against its
// own border on both sides equally and never actually exercise them.
// Known, understood divergence at tolerance level (see framebuffer.mjs):
// the engine's SMAA uploads its area/search lookup textures via
// dataTexture(), matching real three's own SMAAPass.js (minFilter =
// LinearFilter, generateMipmaps = false for area; NearestFilter for
// search) exactly. The JS reference side (effects.js's lookup(), through
// renderPassesAsJS -> backend.texture()) can't currently express that:
// backend.texture() always calls glGenerateMipmap and always samples
// GL_LINEAR_MIPMAP_LINEAR unless NearMin is set - there's no `how` bit
// for "linear, no mips" - so lookup()'s own generateMipmaps = false is
// silently ignored and it samples a mipped level the engine correctly
// doesn't. Flagged to textures as a pre-existing protocol gap. The diff
// this produces is a single diagonal pixel's worth at a hard HDR edge
// (+16/+17 of 255 in R, verified with a per-pixel diff grid), never
// elsewhere - not engine imprecision, and not something this test should
// mask by comparing against the reference three.js would actually produce.
export async function compareSMAA(T, backend) {
  const diffs = await compareChains(
    T,
    backend,
    [
      {
        key: "smaa",
        addPasses: async (T, composer) => {
          const smaa = new T.SMAAPass();
          await Promise.all([smaa._areaTexture.ready, smaa._searchTexture.ready]);
          composer.addPass(smaa);
          composer.addPass(new T.OutputPass());
        },
      },
    ],
    64,
  );
  return diffs.smaa;
}
// An interleaved chain - Custom, Bloom, Custom, FXAA, Custom, Output - the
// same A/B comparison again: no other test here runs a scene's own pass
// after an engine-driven segment, which is where stale target or viewport
// state left behind by composePasses would show up.
export async function compareInterleaved(T, backend) {
  const diffs = await compareChains(
    T,
    backend,
    [
      {
        key: "interleaved",
        addPasses: (T, composer) => {
          composer.addPass(new T.UnrealBloomPass(new T.Vector2(32, 32), 1, 0.5, 0.8));
          composer.addPass(channelRotateSource(T));
          composer.addPass(new T.FXAAPass());
          composer.addPass(channelRotateSource(T));
          composer.addPass(new T.OutputPass());
        },
      },
    ],
    32,
  );
  return diffs.interleaved;
}
// Proves each pass actually does something, not just that engine and JS
// agree on whatever it computes (which could be true of two no-ops): reads
// a handful of representative pixels at 32x32 with and without each pass
// (or mode) in the chain and asserts at least one of them changes.
export async function effectsChangePixels(T, backend) {
  const samples = [
    [0, 0],
    [8, 8],
    [16, 16],
    [24, 24],
    [31, 31],
    [4, 28],
  ];
  async function render(addPasses) {
    const r = new T[backend]();
    await r.init?.();
    r.setSize(32, 32);
    // NoToneMapping and LinearToneMapping at the default exposure of 1 are
    // mathematically identical once written to an SDR target: both just end
    // up clamped to [0,1] (None implicitly on write, Linear explicitly in
    // the shader, which is a no-op once already in range), the same way two
    // real renderers would be. A non-1 exposure is what actually tells them
    // apart, and gives every other mode more room to diverge too.
    r.toneMappingExposure = 2;
    const { pixel } = reader(r);
    const composer = new T.EffectComposer(r);
    composer.addPass(diagonalSource(T));
    await addPasses(T, composer);
    composer.render();
    const out = [];
    for (const [x, y] of samples) out.push(await pixel(x, y));
    r.dispose();
    return out;
  }
  function differs(a, b) {
    return a.some((row, i) => row.some((v, c) => v !== b[i][c]));
  }
  const base = await render((T, composer) => composer.addPass(new T.OutputPass()));
  const withFXAA = await render((T, composer) => {
    composer.addPass(new T.FXAAPass());
    composer.addPass(new T.OutputPass());
  });
  const withSMAA = await render(async (T, composer) => {
    const smaa = new T.SMAAPass();
    await Promise.all([smaa._areaTexture.ready, smaa._searchTexture.ready]);
    composer.addPass(smaa);
    composer.addPass(new T.OutputPass());
  });
  const withBloom = await render((T, composer) => {
    composer.addPass(new T.UnrealBloomPass(new T.Vector2(32, 32), 1, 0.5, 0.8));
    composer.addPass(new T.OutputPass());
  });
  const results = {
    fxaa: differs(base, withFXAA),
    smaa: differs(base, withSMAA),
    bloom: differs(base, withBloom),
  };
  for (let mode = 1; mode <= 6; mode++)
    results[`mode${mode}`] = differs(
      base,
      await render((T, composer) => {
        composer.renderer.toneMapping = mode;
        composer.addPass(new T.OutputPass());
      }),
    );
  results.srgb = differs(
    await render((T, composer) => {
      composer.renderer.outputColorSpace = "srgb-linear";
      composer.addPass(new T.OutputPass());
    }),
    base,
  );
  return results;
}
// passes.hpp caches its quad mesh and programs keyed by context id, because
// its own GL/WebGPU objects are only as current as the context that made
// them. cpp/web.cpp, webgpu.cpp and metal.hpp all hand out ids from a
// counter that only ever grows (webgpu.cpp/metal.hpp's own ++serial;
// web.cpp's emscripten_webgl_create_context never reuses a destroyed
// handle's number either), so an id can never actually recur - the keying
// turned out to matter for a different reason (two renderers alive at
// once, proven by the context=0 regression test), not this one. Still
// disposes one renderer and makes a fresh one of the same kind right after,
// in the same page, and checks the second renders a built-in chain exactly
// as correctly as a first one ever would - a weaker but real sanity check
// that nothing about dispose() leaves the engine side confused for whoever
// gets the next (new, not reused) id.
export async function disposeThenRecreate(T, backend) {
  async function once() {
    const r = new T[backend]();
    await r.init?.();
    r.setSize(8, 8);
    r.setClearColor(0x804020);
    const composer = new T.EffectComposer(r);
    composer.addPass(new T.RenderPass(new T.Scene(), new T.PerspectiveCamera()));
    composer.addPass(new T.OutputPass());
    composer.render();
    const out = await reader(r).pixel(4, 4);
    r.dispose();
    return out;
  }
  const first = await once();
  const second = await once();
  return { first, second };
}
// The brief requires speed not to drop: times a Bloom+FXAA+Output chain
// through the engine against the same chain run through renderPassesAsJS
// (the pure-JS loop it replaces), at a size big enough that a render
// actually takes measurable time. Returns the ratio (engine time / JS
// time) rather than asserting a hard bound itself - wall-clock timing on
// a shared machine is noisy enough that the caller should judge it with a
// generous margin, not this function.
export async function timeEngineVsJS(T, backend) {
  async function run(useEngine, iterations) {
    const r = new T[backend]();
    await r.init?.();
    r.setSize(128, 128);
    const composer = new T.EffectComposer(r);
    composer.addPass(diagonalSource(T));
    composer.addPass(new T.UnrealBloomPass(new T.Vector2(128, 128), 1, 0.5, 0.8));
    composer.addPass(new T.FXAAPass());
    composer.addPass(new T.OutputPass());
    const once = () => (useEngine ? composer.render() : renderPassesAsJS(composer));
    once(); // warm up: first-use shader compiles shouldn't count
    const start = performance.now();
    for (let i = 0; i < iterations; i++) once();
    const elapsed = performance.now() - start;
    r.dispose();
    return elapsed;
  }
  const iterations = 20;
  const engineTime = await run(true, iterations);
  const jsTime = await run(false, iterations);
  return { engineTime, jsTime, ratio: engineTime / jsTime };
}
