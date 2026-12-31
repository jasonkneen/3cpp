import { compareScenes } from "./gpu-reference.mjs";

const options={reference:"WebGPURenderer",print:!!process.env.PRINT_LIGHT_PIXELS};
await compareScenes("lighting",{
  initial:[102,82,61],custom:[76,61,46],ao:[38,31,23],animated:[13,10,8],
  context:[51,41,31],map:[26,20,15],override:[41,33,24],gi:[102,61,38],
  transparent:[102,82,61],sun:[128,82,54],renderer:[51,41,31],basic:[32,26,19],colored:[26,51,13],
},{...options,measure:"indirect"});
