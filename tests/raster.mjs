import { compareScenes } from "./gpu-reference.mjs";

const fg = [204,128,77], bg = [51,102,153];
const expected = {
  sameNever:bg, nearNever:bg, sameAlways:fg, nearAlways:fg, sameLess:bg, nearLess:fg,
  sameLessEqual:fg, nearLessEqual:fg, sameEqual:fg, nearEqual:bg, sameGreaterEqual:fg, nearGreaterEqual:bg,
  sameGreater:bg, nearGreater:bg, sameNotEqual:bg, nearNotEqual:fg,
  biased:fg, unbiased:bg, depthOnly:[0,0,0], hidden:bg,
  No:fg, Normal:[128,115,115], Additive:[153,166,191],
  premulNormal:[128,115,115], premulAdditive:[153,166,191],
  premulSubtractive:[31,77,130], premulMultiply:[46,77,99],
  Add:[255,230,230], Subtract:[153,26,0], ReverseSubtract:[0,0,77],
  Min:[51,102,77], Max:[204,128,153],
  colorA:[89,115,96], colorB:[166,108,115], alpha:[89,108,134], clear:[77,153,230],
};
await compareScenes("raster",expected,{print:process.env.PRINT_RASTER_PIXELS});
const faces={double:[128,0,64],mirror:[128,0,64],single:[64,0,128],
  back:[0,0,128],front:[128,0,0],fog:[0,128,0],clear:[128,0,0]};
for (const key of Object.keys(faces))
  faces[key+"Passes"]=[["double","mirror"].includes(key) ? 2 : 1,1,1,
    ["double","mirror","single"].includes(key) ? 2 : key==="back" ? 1 : 0];
await compareScenes("raster",faces,{measure:"sides",print:!!process.env.PRINT_RASTER_PIXELS,tolerance:1});
await compareScenes("raster",{disabled:[0,255,0],none:[255,0,0],full:[0,255,0]},
  {measure:"coverage",print:!!process.env.PRINT_RASTER_PIXELS,tolerance:0});
