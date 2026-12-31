import {compareScenes} from "./gpu-reference.mjs";
await compareScenes("surface-maps",{
  reference:[100,65,27],roughDiffuse:[90,57,24],roughPacked:[97,63,26],
  coating:[101,65,28],coatNormal:[175,130,76],tinted:[91,57,22],
  film:[100,65,27],fabric:[100,64,27],brushed:[93,59,24],mixed:[97,58,42],
  baked:[96,68,28],basicBaked:[3,3,2],normal:[177,146,244],packedRG:[115,75,32],
  objectSpace:[109,177,244],bump:[73,128,243],invertedBump:[151,127,253],
  secondUV:[14,229,47],alphaTest:[0,0,0],
},{print:!!process.env.PRINT_SURFACE});
