// ThreeBrowser Studio fixture. The scene compiler comes from the sibling
// Studio checkout and receives THREE and TSL as arguments, so the same source
// drives stock Three.js (WebGPU) and 3cpp. "studio-backend" is an import-map key.
import { compileSceneDocument } from "../../ThreeBrowserStudio/src/runtime/scene-compiler.mjs";
import { parseProjectPack } from "../../ThreeBrowserStudio/src/core/project-pack.mjs";
import {
  createStudioEvidenceTarget,
  withStudioOutputTarget,
} from "../../ThreeBrowserStudio/src/viewport/render-state.mjs";
import { unpadWebGpuReadbackRows } from "../../ThreeBrowserStudio/src/viewport/readback-layout.mjs";
import { THREE, TSL, createRenderer, label } from "studio-backend";

const width = 960,
  height = 640;
const demo = (globalThis.demo = { ready: false, error: null, label });
try {
  const name = new URLSearchParams(location.search).get("scene");
  if (!name) throw Error("Pass ?scene=<pack name>");
  const text = await (await fetch("./scenes/" + name + ".json")).text();
  const pack = parseProjectPack(text);
  const renderer = await createRenderer();
  // Mirrors Studio's applyStudioRenderState and presentCompiledLayer.
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x0d1118, 1);
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  document.body.appendChild(renderer.domElement);
  const compiled = compileSceneDocument({
    THREE,
    TSL,
    project: pack.document ?? pack,
    aspect: width / height,
  });
  const scene = new THREE.Scene();
  scene.background = compiled.background ?? null;
  scene.backgroundNode = compiled.backgroundNode ?? null;
  scene.environment = compiled.environment ?? null;
  scene.fog = compiled.fog ?? null;
  scene.add(compiled.root);
  // A pack may leave the active camera unset; its first camera stands in.
  let camera = compiled.activeCamera;
  if (!camera)
    compiled.root.traverse((o) => {
      if (o.isCamera) camera ??= o;
    });
  if (!camera) throw Error("Scene has no camera");
  Object.assign(demo, {
    renderer,
    scene,
    camera,
    compiled,
    diagnostics: (compiled.diagnostics ?? []).map(
      (d) =>
        d.severity +
        ":" +
        (d.code === "runtime_compile_failed" ? d.message : d.code),
    ),
  });
  demo.draw = async () => {
    scene.updateMatrixWorld(true);
    if (renderer.renderAsync) await renderer.renderAsync(scene, camera);
    else renderer.render(scene, camera);
  };
  // Copy the presented frame in the same task as the draw so both backends
  // are read back through the identical 2D canvas path.
  demo.capture = async () => {
    await demo.draw();
    const copy = document.createElement("canvas");
    copy.width = width;
    copy.height = height;
    const context = copy.getContext("2d", { willReadFrequently: true });
    context.drawImage(renderer.domElement, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    let rgb = "";
    for (let i = 0; i < data.length; i += 4)
      rgb += String.fromCharCode(data[i], data[i + 1], data[i + 2]);
    return { rgb: btoa(rgb), png: copy.toDataURL("image/png").split(",")[1] };
  };
  // Studio's evidence capture: the frame is drawn to an output target and
  // read back, as src/viewport/frame-capture.mjs does.
  demo.evidence = async () => {
    scene.updateMatrixWorld(true);
    const target = createStudioEvidenceTarget(THREE, width, height);
    await withStudioOutputTarget(renderer, target, async () => {
      renderer.clear(true, true, true);
      renderer.render(scene, camera);
    });
    const data = unpadWebGpuReadbackRows(
      await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height),
      width,
      height,
    );
    target.dispose();
    const copy = document.createElement("canvas");
    copy.width = width;
    copy.height = height;
    copy
      .getContext("2d")
      .putImageData(
        new ImageData(new Uint8ClampedArray(data), width, height),
        0,
        0,
      );
    let rgb = "";
    for (let i = 0; i < data.length; i += 4)
      rgb += String.fromCharCode(data[i], data[i + 1], data[i + 2]);
    return { rgb: btoa(rgb), png: copy.toDataURL("image/png").split(",")[1] };
  };
  // Stock compiles pipelines asynchronously; wait for them, then draw a few
  // frames before capture.
  scene.updateMatrixWorld(true);
  // Stock cannot parse the WGSL it writes for a few node modes. A catalogue
  // sphere whose pipeline never arrives is hidden, and is reported as having
  // no reference rather than failing its neighbours.
  if (renderer.compileAsync && name.startsWith("catalog-")) {
    const spheres = [];
    scene.traverse((o) => o.isMesh && spheres.push(o));
    await Promise.all(
      spheres.map((mesh) =>
        Promise.race([
          renderer.compileAsync(mesh, camera, scene),
          new Promise((_, reject) => setTimeout(reject, 60000)),
        ]).catch(() => (mesh.visible = false)),
      ),
    );
  } else if (renderer.compileAsync)
    await Promise.race([
      renderer.compileAsync(scene, camera),
      new Promise((_, reject) =>
        setTimeout(() => reject(Error("Pipelines did not compile")), 100000),
      ),
    ]);
  for (let i = 0; i < 4; i++) {
    await demo.draw();
    await new Promise((r) => requestAnimationFrame(r));
  }
  const info = renderer.info.render;
  demo.stats = {
    calls: info.drawCalls ?? info.calls,
    triangles: info.triangles,
  };
  demo.ready = true;
} catch (error) {
  demo.error = String(error?.stack ?? error);
  console.error(demo.error);
}
