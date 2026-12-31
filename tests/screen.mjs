import { compareScenes } from "./gpu-reference.mjs";
const options = {print:!!process.env.PRINT_SCREEN,reference:"WebGPURenderer",tolerance:1};
await compareScenes("screen",{
  screen:[20,108,128],size:[163,163,163],coord:[84,108,163],origin:[0,0,64],
  uv:[147,108,128],pixel:[179,108,191],clip:[211,108,72],project:[243,108,255],
  screenInset:[44,108,128],sizeInset:[163,163,122],coordInset:[92,108,102],originInset:[32,48,64],
  uvInset:[143,96,128],pixelInset:[131,60,191],clipInset:[207,96,72],projectInset:[239,96,255],
  depth:[72,72,128],rebuild:[52,147,191],sky:[255,0,84],fog:[128,142,64],
  parallax:[146,140,178],log:[160,64,128],ortho:[183,156,128],perspective:[15,154,128],
  depthPerspective:[240,72,6],rebuildPerspective:[52,147,191],skyPerspective:[255,0,84],
  fogPerspective:[128,142,64],parallaxPerspective:[146,140,178],logPerspective:[160,64,128],
  orthoPerspective:[183,156,128],perspectivePerspective:[15,154,128],
},options);
await compareScenes("screen",{
  farLeft:[0,255,0],farRight:[0,255,0],nearLeft:[255,0,0],nearRight:[0,255,0],
  fogLeft:[191,32,64],fogRight:[0,255,0],recoveredLeft:[165,127,249],
  recoveredRight:[128,128,255],edge15:[165,127,249],edge16:[128,128,255],
},{...options,measure:"depthPass"});
