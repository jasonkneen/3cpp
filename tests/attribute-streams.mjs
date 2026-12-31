import {compareScenes} from "./gpu-reference.mjs";

const warm=[2,128,2,1], first=[255,0,0,255,0,255,255,255], live=[0,255,0,255,0,0,0,255];
await compareScenes("attribute-streams",{
  first,clean:first,shared:first,warm,second:warm,
  edited:[255,255,0,255,0,255,255,255],dirty:[3,192,2,1],
  both:live,changed:[4,256,2,2],live,retained:[4,256,2,2],
  disposed:[4,256,1,2],rebound:live,fresh:[5,320,2,3],released:[5,320,0,3],
},{reference:false,tolerance:0,print:!!process.env.PRINT_ATTRIBUTES});
