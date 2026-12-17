import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { serve } from "../tools/serve.mjs";
import { once } from "node:events";
const server = serve();
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 500));
  });
  await page.goto(
    "http://127.0.0.1:" + server.address().port + "/gl-matrix.LICENSE",
  );
  const results = await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const r = new T.WebGLRenderer();
    const gl = r.getContext();
    const target = new T.WebGLRenderTarget(64, 64);
    const pixel = (x, y) => {
      const buf = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      return Array.from(buf);
    };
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
    if (gl.getError()) throw Error("Postprocessing GL error");
    for (const effect of post) effect.dispose();
    const cube = new T.WebGLCubeRenderTarget(16);
    const probe = new T.CubeCamera(0.1, 100, cube);
    const room = new T.RoomEnvironment();
    probe.update(r, room);
    if (r.getRenderTarget() !== null || gl.getError())
      throw Error("Cube rendering failed");
    room.dispose();
    cube.dispose();
    output.dispose();
    pass.dispose();
    composer.dispose();
    const plane = new T.PlaneGeometry().toNonIndexed();
    const welded = T.mergeVertices(plane);
    if (welded.attributes.position.count !== 4 || welded.index.count !== 6)
      throw Error("Vertex welding failed");
    r.dispose();
    return [a, b, c, d, out, gl.getError()];
  });
  assert.deepEqual(results, [
    [255, 0, 0, 255],
    [255, 0, 0, 255],
    [0, 0, 255, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
    0,
  ]);
} finally {
  await browser?.close();
  server.close();
}
