import { compareScenes } from "./gpu-reference.mjs";

const red=[255,0,0,255],empty=[0,0,0,0];
const common={opaque:red,discard:empty,transparent:[64,0,0,64],unblended:[255,0,0,64]};
await compareScenes("opaque",{...common,edge:red},{tolerance:0});
await compareScenes("opaque",{
  ...common,edge:empty,opacityNode:red,cut:empty,output:[0,255,0,191],fragment:[0,0,255,128],
},{measure:"nodes",reference:"WebGPURenderer",tolerance:0});
