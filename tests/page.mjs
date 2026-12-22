// Runs a function from one of the scene modules in this folder in a page of its
// own. Anything the page complains about is added to `failures`.
import { resolve } from "node:path";
export async function inPage(browser, server, failures, module, run, backend) {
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
  await page.goto(
    "http://127.0.0.1:" + server.address().port + "/gl-matrix.LICENSE",
  );
  const got = await page.evaluate(
    async ({ module, run, backend }) => {
      // WebGPU reports its errors late, so wait for each device to finish.
      const devices = [],
        open = globalThis.GPUAdapter?.prototype.requestDevice;
      if (open)
        GPUAdapter.prototype.requestDevice = async function (...args) {
          devices.push(await open.apply(this, args));
          return devices.at(-1);
        };
      const T = await import("/3cpp.js");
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
    { module, run, backend },
  );
  await page.close();
  for (const text of said)
    failures.push(backend + " console: " + text.slice(0, 400));
  return got;
}
