// Match esbuild's text loaders for source-level Node tests. Browser and
// native tests still exercise the real bundled shaders.
import { readFileSync } from "node:fs";
import * as modules from "node:module";

export function load(url, context, nextLoad) {
  if (url.startsWith("file:") && url.endsWith(".ltc")) {
    const data=readFileSync(new URL(url),"base64");
    return {format:"module",shortCircuit:true,source:"export default "+JSON.stringify(data)};
  }
  if (url.startsWith("file:") && /\.(?:glsl|vert|frag)$/.test(url)) {
    const text = readFileSync(new URL(url), "utf8");
    return {format:"module", shortCircuit:true, source:"export default " + JSON.stringify(text)};
  }
  return nextLoad(url,context);
}

// Node 20/early 22 run loaders on a worker. The query prevents self-registration.
if (!import.meta.url.endsWith("?loader")) {
  if (modules.registerHooks) modules.registerHooks({load});
  else modules.register(import.meta.url + "?loader");
}
