import {Node,append} from "./tsl-core.js";

const eventTypes = {
  OBJECT:"object", MATERIAL:"material", FRAME:"frame", AFTER_OBJECT:"afterObject",
  BEFORE_OBJECT:"beforeObject", BEFORE_MATERIAL:"beforeMaterial", BEFORE_FRAME:"beforeFrame",
  BEFORE_RENDER_PIPELINE:"beforeRenderPipeline", AFTER_RENDER_PIPELINE:"afterRenderPipeline",
};
export class EventNode extends Node {
  constructor(eventType,callback) {
    super("void",[],s=>{
      if (eventType==="beforeRenderPipeline" || eventType==="afterRenderPipeline")
        (s.link.pipelineEvents ??= new Set()).add(this);
      return "";
    },true);
    this.eventType=eventType;
    this.callback=callback;
    this.isEventNode=true;
    if (eventType==="afterObject") this.updateAfterType="object";
    if (eventType==="beforeObject") this.updateBeforeType="object";
    if (eventType==="beforeMaterial") this.updateBeforeType="render";
    if (eventType==="beforeFrame") this.updateBeforeType="frame";
    if (eventType==="frame" || eventType==="object") this.updateType=eventType;
    if (eventType==="material") this.updateType="render";
  }
  update(frame) { this.callback(frame); }
  updateBefore(frame) { this.callback(frame); }
  updateAfter(frame) { this.callback(frame); }
}
Object.assign(EventNode,eventTypes);
const event = type => callback=>append(new EventNode(type,callback));
export const OnFrameUpdate = event("frame");
export const OnBeforeFrameUpdate = event("beforeFrame");
export const OnObjectUpdate = event("object");
export const OnBeforeObjectUpdate = event("beforeObject");
export const OnAfterObjectUpdate = event("afterObject");
export const OnMaterialUpdate = event("material");
export const OnBeforeMaterialUpdate = event("beforeMaterial");
export const OnBeforeRenderPipeline = event("beforeRenderPipeline");
export const OnAfterRenderPipeline = event("afterRenderPipeline");
