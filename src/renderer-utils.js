import { Color } from "./math.js";

// Keep user-owned textures, callbacks and nodes by identity. The renderer
// mutates its clear colour in place, so that value needs independent storage.
const fields = ["toneMapping","toneMappingExposure","outputColorSpace",
  "autoClear","autoClearColor","autoClearDepth","autoClearStencil","opaque","transparent"];

function saveRendererState(renderer,state={}) {
  for (const key of fields) state[key]=renderer[key];
  state.renderTarget=renderer.getRenderTarget();
  state.activeCubeFace=renderer.getActiveCubeFace();
  state.activeMipmapLevel=renderer.getActiveMipmapLevel();
  state.renderObjectFunction=renderer.getRenderObjectFunction();
  state.pixelRatio=renderer.getPixelRatio();
  state.mrt=renderer.getMRT();
  state.clearColor=renderer.getClearColor(state.clearColor ?? new Color());
  state.clearAlpha=renderer.getClearAlpha();
  state.clearDepth=renderer.getClearDepth();
  state.clearStencil=renderer.getClearStencil();
  state.scissorTest=renderer.getScissorTest();
  return state;
}
function resetRendererState(renderer,state) {
  const saved=saveRendererState(renderer,state);
  renderer.setMRT(null);
  renderer.setRenderObjectFunction(null);
  renderer.setClearColor(0,1);
  renderer.setClearDepth(1);
  renderer.setClearStencil(0);
  for (const key of fields.slice(3)) renderer[key]=true;
  return saved;
}
function restoreRendererState(renderer,state) {
  for (const key of fields) renderer[key]=state[key];
  renderer.setRenderTarget(state.renderTarget,state.activeCubeFace,state.activeMipmapLevel);
  renderer.setRenderObjectFunction(state.renderObjectFunction);
  if (renderer.getPixelRatio()!==state.pixelRatio) renderer.setPixelRatio(state.pixelRatio);
  renderer.setMRT(state.mrt);
  renderer.setClearColor(state.clearColor,state.clearAlpha);
  renderer.setClearDepth(state.clearDepth);
  renderer.setClearStencil(state.clearStencil);
  renderer.setScissorTest(state.scissorTest);
}
function saveSceneState(scene,state={}) {
  const {background,backgroundNode,overrideMaterial}=scene;
  return Object.assign(state,{background,backgroundNode,overrideMaterial});
}
function resetSceneState(scene,state) {
  const saved=saveSceneState(scene,state);
  scene.background=scene.backgroundNode=scene.overrideMaterial=null;
  return saved;
}
function restoreSceneState(scene,{background,backgroundNode,overrideMaterial}) {
  Object.assign(scene,{background,backgroundNode,overrideMaterial});
}
export const RendererUtils=Object.freeze({
  saveRendererState,resetRendererState,restoreRendererState,
  saveSceneState,resetSceneState,restoreSceneState,
  saveRendererAndSceneState(renderer,scene,state) {
    return saveSceneState(scene,saveRendererState(renderer,state));
  },
  resetRendererAndSceneState(renderer,scene,state) {
    return resetSceneState(scene,resetRendererState(renderer,state));
  },
  restoreRendererAndSceneState(renderer,scene,state) {
    restoreRendererState(renderer,state);
    restoreSceneState(scene,state);
  },
});
