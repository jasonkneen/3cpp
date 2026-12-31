import { Events, Group, PerspectiveCamera, Vector3 } from "./core.js";
import { ArrayCamera } from "./cameras.js";
import { Vector4 } from "./spatial.js";

function space(velocity = false) {
  const group = new Group();
  group.matrixAutoUpdate = false;
  group.visible = false;
  if (velocity) {
    group.linearVelocity = new Vector3();
    group.angularVelocity = new Vector3();
    group.hasLinearVelocity = group.hasAngularVelocity = false;
  }
  return group;
}

function transform(group, pose) {
  if (!group) return;
  group.visible = !!pose;
  if (group.linearVelocity) {
    group.hasLinearVelocity = !!pose?.linearVelocity;
    group.hasAngularVelocity = !!pose?.angularVelocity;
    if (group.hasLinearVelocity) group.linearVelocity.copy(pose.linearVelocity);
    if (group.hasAngularVelocity) group.angularVelocity.copy(pose.angularVelocity);
  }
  if (!pose) return;
  group.matrix.fromArray(pose.transform.matrix);
  group.matrix.decompose(group.position,group.quaternion,group.scale);
  group.matrixWorldNeedsUpdate = true;
}

export class WebXRController {
  _hand = null;
  _grip = null;
  _targetRay = null;
  getHandSpace() {
    return this._hand ??= Object.assign(space(),{
      joints:Object.create(null),inputState:{pinching:false},
    });
  }
  getTargetRaySpace() { return this._targetRay ??= space(true); }
  getGripSpace() { return this._grip ??= Object.assign(space(true),{eventsEnabled:false}); }
  dispatchEvent(event) {
    this._targetRay?.dispatchEvent(event);
    this._grip?.dispatchEvent(event);
    this._hand?.dispatchEvent(event);
    return this;
  }
  _getHandJoint(hand, input) {
    if (!hand.joints[input.jointName]) {
      const joint = space();
      joint.name = input.jointName;
      hand.joints[input.jointName] = joint;
      hand.add(joint);
    }
    return hand.joints[input.jointName];
  }
  connect(input) {
    if (this._hand && input?.hand)
      for (const joint of input.hand.values()) this._getHandJoint(this._hand,joint);
    return this.dispatchEvent({type:"connected",data:input});
  }
  disconnect(input) {
    this.dispatchEvent({type:"disconnected",data:input});
    this.update(null,null,null);
    return this;
  }
  update(input, frame, reference) {
    const active = input && frame && frame.session?.visibilityState !== "visible-blurred" &&
      frame.session?.visibilityState !== "hidden";
    const hand = this._hand, grip = this._grip, ray = this._targetRay;
    if (hand) {
      hand.visible = false;
      for (const joint of hand.children) joint.visible = false;
      if (active && input.hand) {
        for (const source of input.hand.values()) {
          const joint = this._getHandJoint(hand,source);
          const pose = frame.getJointPose(source,reference);
          transform(joint,pose);
          if (pose) {
            joint.jointRadius = pose.radius;
            hand.visible = true;
          }
        }
      }
      const finger = hand.joints["index-finger-tip"], thumb = hand.joints["thumb-tip"];
      // Separate enter and release distances prevent noisy pose estimates
      // at the boundary from generating a sequence of spurious taps.
      const distance = finger?.visible && thumb?.visible ?
        finger.position.distanceTo(thumb.position) : Infinity;
      const was = hand.inputState.pinching;
      const pinching = distance <= (was ? .025 : .015);
      if (was !== pinching) {
        hand.inputState.pinching = pinching;
        if (input) this.dispatchEvent({type:pinching ? "pinchstart" : "pinchend",
          handedness:input.handedness});
      }
    }
    let gripPose = null;
    if (active && input.gripSpace && (grip || ray)) gripPose = frame.getPose(input.gripSpace,reference);
    transform(grip,gripPose);
    if (gripPose && grip?.eventsEnabled) grip.dispatchEvent({type:"gripUpdated",data:input});
    if (ray) {
      const aim = active && input.targetRaySpace ? frame.getPose(input.targetRaySpace,reference) : null;
      transform(ray,aim ?? gripPose);
      if (ray.visible) this.dispatchEvent({type:"move"});
    }
    return this;
  }
}

const inputEvents = ["select","selectstart","selectend","squeeze","squeezestart","squeezeend"];

export class XRManager extends Events {
  enabled = false;
  isPresenting = false;
  cameraAutoUpdate = true;
  constructor(renderer) {
    super();
    this.renderer = renderer;
    this.camera = new ArrayCamera();
    this.camera.matrixAutoUpdate = false;
    this.controllers = [];
    this.sources = [];
    this.scale = 1;
    this.foveation = 1;
    this.referenceType = "local-floor";
    this.generation = 0;
  }
  _controller(i) {
    if (!Number.isInteger(i) || i < 0) throw RangeError("Invalid controller index");
    return this.controllers[i] ??= new WebXRController();
  }
  getController(i) { return this._controller(i).getTargetRaySpace(); }
  getControllerGrip(i) { return this._controller(i).getGripSpace(); }
  getHand(i) { return this._controller(i).getHandSpace(); }
  getSession() { return this.session ?? null; }
  getFrame() { return this.frame ?? null; }
  getCamera() { return this.camera; }
  getBaseLayer() { return this.layer ?? null; }
  getReferenceSpace() { return this.override ?? this.reference ?? null; }
  getEnvironmentBlendMode() { return this.session?.environmentBlendMode; }
  getFoveation() { return this.layer?.fixedFoveation ?? this.foveation; }
  setFoveation(value) {
    this.foveation = value;
    if (this.layer && "fixedFoveation" in this.layer) this.layer.fixedFoveation = value;
  }
  setFramebufferScaleFactor(scale) { this.scale = scale; }
  setReferenceSpaceType(type) { this.referenceType = type; }
  setReferenceSpace(space) { this.override = space; }
  _change = ({added = [],removed = []}) => {
    for (const source of removed) {
      const i = this.sources.indexOf(source);
      if (i < 0) continue;
      this.controllers[i].disconnect(source);
      this.sources[i] = null;
    }
    for (const source of added) {
      if (this.sources.includes(source)) continue;
      let i = this.sources.indexOf(null);
      if (i < 0) i = this.sources.length;
      this.sources[i] = source;
      this._controller(i).connect(source);
    }
  };
  _input = event => {
    const i = this.sources.indexOf(event.inputSource);
    if (i < 0) return;
    const c = this.controllers[i];
    if (event.frame) c.update(event.inputSource,event.frame,this.getReferenceSpace());
    c.dispatchEvent({type:event.type,data:event.inputSource});
  };
  _end = () => {
    ++this.generation;
    const session = this.session;
    if (!session) return;
    const r = this.renderer;
    session.removeEventListener("end",this._end);
    session.removeEventListener("inputsourceschange",this._change);
    for (const name of inputEvents) session.removeEventListener(name,this._input);
    this._change({removed:this.sources.filter(Boolean)});
    this.sources.length = 0;
    this.camera.cameras.length = 0;
    this.frame = this.reference = this.override = this.layer = this.session = null;
    this.isPresenting = false;
    if (this.saved) {
      const {width,height,ratio,viewport} = this.saved;
      r.setDrawingBufferSize(width,height,ratio);
      r.setViewport(viewport);
      this.saved = null;
    }
    r.setAnimationLoop(r.loop);
    this.dispatchEvent({type:"sessionend"});
  };
  async setSession(session) {
    if (session && session === this.session) return;
    this._end();
    if (!session) return;
    const version = this.generation, r = this.renderer;
    const inline = session.mode === "inline" || session.isImmersive === false;
    let layer = session.renderState?.baseLayer ?? null;
    const webgl = r.isWebGLRenderer || r.backend.isWebGLBackend;
    if (!layer && !inline && typeof XRWebGLLayer === "function" && webgl) {
      const gl = r.getContext();
      await gl.makeXRCompatible?.();
      if (version !== this.generation) return;
      layer = new XRWebGLLayer(session,gl,{alpha:true,depth:true,
        antialias:!!gl.getContextAttributes()?.antialias,framebufferScaleFactor:this.scale});
      session.updateRenderState({baseLayer:layer});
    }
    if (!inline && !layer)
      throw Error("Immersive XR presentation requires a WebGL2 XRWebGLLayer");
    if (layer?.framebuffer && !webgl)
      throw Error("A WebGL XR framebuffer requires the WebGL2 renderer");
    let reference;
    try { reference = await session.requestReferenceSpace(inline ? "viewer" : this.referenceType); }
    catch (error) {
      if (inline || this.referenceType !== "local-floor") throw error;
      reference = await session.requestReferenceSpace("local");
    }
    if (version !== this.generation) return;
    this.reference = reference;
    this.layer = layer;
    this.session = session;
    this.isPresenting = true;
    this.setFoveation(this.foveation);
    if (layer?.framebufferWidth && layer.framebufferHeight) {
      this.saved = {width:r.width,height:r.height,ratio:r.ratio,viewport:r.viewport.clone()};
      r.setDrawingBufferSize(layer.framebufferWidth,layer.framebufferHeight,1);
    }
    session.addEventListener("end",this._end);
    session.addEventListener("inputsourceschange",this._change);
    for (const name of inputEvents) session.addEventListener(name,this._input);
    this._change({added:session.inputSources});
    r.setAnimationLoop(r.loop);
    this.dispatchEvent({type:"sessionstart"});
  }
  _begin(frame) {
    this.frame = frame;
    const reference = this.getReferenceSpace();
    for (const [i,input] of this.sources.entries())
      if (input) this.controllers[i].update(input,frame,reference);
    const pose = frame.getViewerPose?.(reference), eyes = this.camera.cameras;
    if (!pose) { eyes.length = 0; return; }
    transform(this.camera,pose);
    eyes.length = pose.views.length;
    for (const [i,view] of pose.views.entries()) {
      const eye = eyes[i] ??= new PerspectiveCamera();
      eye.matrixAutoUpdate = false;
      eye.layers.enable(i+1);
      eye.projectionMatrix.fromArray(view.projectionMatrix);
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
      eye._pose = view.transform.matrix;
      transform(eye,view);
      const rect = this.layer?.getViewport(view);
      eye.viewport = rect ? new Vector4(rect.x,rect.y,rect.width,rect.height) : undefined;
    }
    if (eyes.length) {
      this.camera.projectionMatrix.copy(eyes[0].projectionMatrix);
      this.camera.projectionMatrixInverse.copy(eyes[0].projectionMatrixInverse);
    }
  }
  updateCamera(camera) {
    if (!this.session) return;
    const state = this.session.renderState;
    if (state && (state.depthNear !== camera.near || state.depthFar !== camera.far))
      this.session.updateRenderState({depthNear:camera.near,depthFar:camera.far});
    camera.parent?.updateWorldMatrix(true,false);
    for (const eye of this.camera.cameras) {
      eye.near = camera.near;
      eye.far = camera.far;
      eye.matrix.fromArray(eye._pose);
      if (camera.parent) eye.matrix.premultiply(camera.parent.matrixWorld);
      eye.matrix.decompose(eye.position,eye.quaternion,eye.scale);
      eye.matrixWorldNeedsUpdate = true;
    }
  }
  _finish() {
    this.frame = null;
    const layer = this.layer;
    if (!layer?.framebuffer || !this.camera.cameras.length) return;
    // The engine owns the drawing buffer. Resolve directly into the headset
    // layer on the GPU while the XR frame is still active.
    const r = this.renderer, gl = r.getContext();
    const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const scissor = gl.isEnabled(gl.SCISSOR_TEST);
    try {
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,layer.framebuffer);
      gl.blitFramebuffer(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,
        0,0,layer.framebufferWidth,layer.framebufferHeight,gl.COLOR_BUFFER_BIT,gl.NEAREST);
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw);
      if (scissor) gl.enable(gl.SCISSOR_TEST);
      r.backend.forget?.();
    }
  }
  dispose() { this._end(); super.dispose(); }
}
