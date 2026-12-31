import { fileURLToPath } from "node:url";
import { addonBindings, addonMap } from "./port-notes.mjs";

const source=name=>fileURLToPath(new URL("../src/"+name+".js",import.meta.url));
export const sceneAliases={
  "three/tsl":source("tsl-runtime"),
  "three/webgpu":source("index"),
  three:source("index"),
};

// Native scenes must share the exact same constructors, heap and device as
// the conditional engine entry. Re-exporting from dist would load browser WASM.
export const sceneImports={
  name:"3cpp-scene-imports",
  setup(build) {
    build.onResolve({filter:/^three(?:\/|$)/},({path})=>{
      if (Object.hasOwn(sceneAliases,path)) return {path:sceneAliases[path]};
      const addon=path.match(/^three\/(?:addons|examples\/jsm)\/(.+)$/)?.[1].replace(/\.js$/,"");
      if (addon && Object.hasOwn(addonMap,addon)) return {path:addon,namespace:"3cpp-addon"};
      return {errors:[{text:"No native 3cpp module for "+path}]};
    });
    build.onLoad({filter:/.*/,namespace:"3cpp-addon"},({path})=>({
      contents:`export { ${addonBindings(path)} } from "three";`,
    }));
  },
};
