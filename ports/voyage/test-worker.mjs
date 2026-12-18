import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { forestWorker } from "./worker.mjs";
const original = await (
    await fetch("http://127.0.0.1:4774/assets/forest-worker-CXQOqSzC.js")
  ).text(),
  patched = await forestWorker(original);
console.log(original.length, patched.length);
const chrome = await chromium.launch({ channel: "chrome" });
try {
  const p = await chrome.newPage();
  p.on("pageerror", (e) => console.log(e.message));
  await p.route("**/*", (r) =>
    r.fulfill({ contentType: "text/html", body: "ok" }),
  );
  await p.goto("http://127.0.0.1:4774/");
  const worlds = JSON.parse(
    (
      await (
        await fetch("http://127.0.0.1:4774/assets/index-B3tbtvxh.js")
      ).text()
    )
      .slice(1524413, 1525126)
      .replaceAll("`", '"')
      .replace(/(\w+):/g, '"$1":')
      .replace("De", "0.544")
      .replaceAll(":.", ":0."),
  );
  const results = await p.evaluate(
    async ({ worlds, original, patched }) => {
      function runner(source) {
        const worker = new Worker(
          URL.createObjectURL(
            new Blob(
              [
                "try{" +
                  source +
                  "; const go=self.onmessage;self.onmessage=e=>{try{go(e)}catch(x){postMessage({error:x.message})}}}catch(x){postMessage({error:x.message})}",
              ],
              { type: "application/javascript" },
            ),
          ),
          { type: "module" },
        );
        return (request) =>
          new Promise((resolve, reject) => {
            worker.onmessage = (e) =>
              e.data.error ? reject(Error(e.data.error)) : resolve(e.data);
            worker.onerror = (e) => reject(Error(e.message));
            worker.postMessage({ request });
          });
      }
      const a = runner(original),
        b = runner(patched);
      let stats = [];
      for (const [body, world] of worlds.entries()) {
        for (const eye of [
          [0, 0, 6360.4],
          [6360.4, 0, 0],
          [0, -6360.4, 0],
        ]) {
          const [x, y] = await Promise.all([
            a({ body, world, eye }),
            b({ body, world, eye }),
          ]);
          let err = 0,
            count = 0;
          if (
            x.batches.length !== y.batches.length ||
            x.pixels.length !== y.pixels.length
          )
            throw Error("output shape");
          for (const [i, batch] of x.batches.entries()) {
            const other = y.batches[i];
            count += batch.count;
            if (other.count !== batch.count) throw Error("count");
            for (const key of Object.keys(batch))
              if (ArrayBuffer.isView(batch[key])) {
                if (batch[key].length !== other[key].length)
                  throw Error("buffer length");
                for (let j = 0; j < batch[key].length; j++)
                  err = Math.max(err, Math.abs(batch[key][j] - other[key][j]));
              }
          }
          stats.push({
            body,
            count,
            err,
            px: x.pixels.every((v, i) => v === y.pixels[i]),
          });
        }
      }
      return stats;
    },
    { worlds, original, patched },
  );
  console.table(results);
  assert(results.some((r) => r.count > 0));
  assert(results.every((r) => r.px && r.err < 1e-6));
} finally {
  await chrome.close();
}
