import {compareScenes} from "./gpu-reference.mjs";

const flat=[255,255],state=[1,1,1,1,75],normal=[128,241,184,255],off=[255,32];
await compareScenes("ambient-pass",{
  composite:[151,113,76,204,153,102],offscreen:[151,113,76,204,153,102],
  ssaoFlat:flat,ssaoState:state,ssaoNormal:normal,ssaoOff:off,
  ssaoContact:[172,204,211,221,235,238,235,251,255,245,247,255,255,254,255,255,255,255,255,255,255,255,255,255],
  blur:[189,216,234,242,248,251,253,254],depth:[240,243],
  saoFlat:flat,saoState:state,saoNormal:normal,saoOff:off,
  saoContact:[192,200,210,220,231,239,244,248,251,253,254,254,255,255,255,255,255,255,255,255,255,255,255,255],
},{reference:false,tolerance:2,print:!!process.env.PRINT_AO});

const clear=[255,0,255,0,255,0,255,0];
await compareScenes("ambient-pass",{sphere:clear,spiral:clear},
  {measure:"distance",reference:false,tolerance:0,print:!!process.env.PRINT_AO});
