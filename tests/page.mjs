// Runs a function from one of the scene modules in this folder in a page of its
// own. Anything the page complains about is added to `failures`.
import { resolve } from "node:path";
export async function inPage(browser, server, failures, module, run, backend, reference = null) {
  const page = await browser.newPage();
  const said = new Set();
  page.on("pageerror", (e) => said.add(e.message));
  page.on(
    "console",
    (m) => ["error", "warning"].includes(m.type()) && said.add(m.text()),
  );
  await page.route("**/*-scenes.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      path: resolve("tests" + new URL(route.request().url()).pathname),
    }),
  );
  // Both programs evaluate the same raw coefficient table in the LTC test.
  if (reference && module==="panel-scenes")
    await page.route("**/ggx.ltc",route=>route.fulfill({path:resolve("src/data/ggx.ltc")}));
  // The external reference is confined to a separate test page. Never copy it
  // into dist, expose it on the HTTP server or import it in the engine.
  if (reference) await page.route(/\/three\.(?:webgpu|tsl|core|module)\.js$/, route =>
    route.fulfill({ contentType:"text/javascript", path:resolve(reference,
      new URL(route.request().url()).pathname.slice(1)) }));
  await page.goto(
    "http://127.0.0.1:" + server.address().port + "/gl-matrix.LICENSE",
  );
  // Reference addons are served only inside this isolated comparison page.
  // A Three.js installation with just the build directory remains optional.
  const lines=reference && module==="wide-scenes";
  if (lines) {
    const libs="/three."+ (backend==="WebGPURenderer" ? "webgpu" : "module")+".js";
    await page.addScriptTag({type:"importmap",content:JSON.stringify({imports:{
      three:libs,"three/webgpu":"/three.webgpu.js","three/tsl":"/three.tsl.js",
    }})});
    await page.route(/\/reference\/lines\/(?:webgpu\/)?(?:Line2|LineGeometry|LineSegmentsGeometry|LineSegments2|LineMaterial)\.js$/,
      route=>route.fulfill({contentType:"text/javascript",path:resolve(reference,"../examples/jsm",
        new URL(route.request().url()).pathname.slice("/reference/".length))}));
  }
  const got = await page.evaluate(
    async ({ module, run, backend, compare }) => {
      // WebGPU reports its errors late, so wait for each device to finish.
      const devices = [],
        open = globalThis.GPUAdapter?.prototype.requestDevice;
      if (open)
        GPUAdapter.prototype.requestDevice = async function (...args) {
          devices.push(await open.apply(this, args));
          return devices.at(-1);
        };
      const reference = backend === "WebGLRenderer" ? "/three.module.js" : "/three.webgpu.js";
      let T = await import(compare ? reference : "/3cpp.js");
      if (compare && module==="wide-scenes") {
        const files=["LineGeometry","LineSegmentsGeometry",...(backend==="WebGPURenderer" ?
          ["webgpu/Line2","webgpu/LineSegments2"] : ["Line2","LineSegments2","LineMaterial"])];
        T=Object.assign({},T,...await Promise.all(files.map(file=>import("/reference/lines/"+file+".js"))));
      }
      if (compare && T.REVISION !== "187") throw Error("Expected Three.js r187 for the reference comparison");
      const all = await import("/" + module + ".js");
      const grab = (r, size) => {
        const copy = document.createElement("canvas");
        copy.width = copy.height = size;
        const context = copy.getContext("2d");
        context.drawImage(r.domElement, 0, 0);
        return Array.from(context.getImageData(0, 0, size, size).data);
      };
      const result = await all[run](T, backend, grab);
      await Promise.all(devices.map((d) => d.queue.onSubmittedWorkDone()));
      return result;
    },
    { module, run, backend, compare:!!reference },
  );
  await page.close();
  for (const text of said)
    failures.push(backend + " console: " + text.slice(0, 400));
  return got;
}
