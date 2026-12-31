import { compareScenes } from "./gpu-reference.mjs";

const print=!!process.env.PRINT_ENVMAP_PIXELS;
await compareScenes("envmap",{
  multiply:[102,0,153],mix:[255,0,255],partial:[140,96,179],add:[166,128,217],
  specular:[140,96,179],turn:[255,0,0],reverse:[0,255,0],refract:[0,255,255],
  equirect:[67,128,189],positive:[208,32,64],negative:[8,96,160],off:[102,128,153],
  MeshLambertMaterial:[178,64,204],MeshLambertMaterialMap:[121,112,166],
  MeshPhongMaterial:[178,64,204],MeshPhongMaterialMap:[121,112,166],
},{print});
