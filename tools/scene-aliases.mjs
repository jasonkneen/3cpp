import { fileURLToPath } from "node:url";

const source=name=>fileURLToPath(new URL("../src/"+name+".js",import.meta.url));
export const sceneAliases={
  "three/tsl":source("tsl-runtime"),
  "three/webgpu":source("index"),
  three:source("index"),
};
