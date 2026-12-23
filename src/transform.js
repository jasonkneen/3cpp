import {
  Events,
  Group,
  Mesh,
  MeshBasicMaterial,
  BoxGeometry,
  PlaneGeometry,
  TorusGeometry,
  ConeGeometry,
  Vector3,
  Quaternion,
  Matrix4,
  Color,
  DoubleSide,
} from "./core.js";
import { Raycaster, Plane } from "./spatial.js";

const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
const letters = "XYZ";
const identity = new Quaternion();

// The Space viewer edits local nodes through a world-space or local-space
// translate, rotate or scale handle. Preserve the node's parent transform
// throughout a drag. One screen-aligned "E" ring free-rotates about the
// camera's view axis; the three XY/YZ/ZX quads translate across a plane
// instead of a single axis. Scale is always applied in the object's own
// local axes, same as three (a world-space stretch isn't a thing a single
// object can represent).
export class TransformControls extends Events {
  object = null;
  enabled = true;
  dragging = false;
  size = 1;
  mode = "translate";
  space = "world";
  axis = null;
  showX = true;
  showY = true;
  showZ = true;
  showXY = true;
  showYZ = true;
  showXZ = true;
  showE = true;
  translationSnap = null;
  rotationSnap = null;
  scaleSnap = null;
  minX = -Infinity;
  maxX = Infinity;
  minY = -Infinity;
  maxY = Infinity;
  minZ = -Infinity;
  maxZ = Infinity;
  helper = new Group();
  raycaster = new Raycaster();
  // Same base-class fields three's Controls gives every control, even
  // though TransformControls keeps its own (camera, dom) constructor
  // and its own connect/disconnect rather than extending Controls.
  state = -1;
  keys = {};
  mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: null };
  touches = { ONE: null, TWO: null };
  constructor(camera, dom = null) {
    super();
    this.camera = camera;
    this.dom = null;
    this.helper.visible = false;
    this.handles = [];
    // Same default per-axis colors as three's real gizmo (setColors can
    // still override them).
    const baseColors = [0xff0000, 0x00ff00, 0x0000ff];
    this._colors = baseColors.slice();
    this._activeColor = 0xffff00;
    const add = (geometry, name, mode, axis, color, opacity = 1) => {
      const material = new MeshBasicMaterial({
        color,
        depthTest: false,
        depthWrite: false,
        side: DoubleSide,
        transparent: true,
        opacity,
      });
      const m = new Mesh(geometry, material);
      m.name = name;
      m.userData.mode = mode;
      m.userData.axis = axis;
      m.userData.baseColor = color;
      m.userData.baseOpacity = opacity;
      m.renderOrder = Infinity;
      this.handles.push(m);
      this.helper.add(m);
      return m;
    };
    for (let i = 0; i < 3; i++) {
      const axis = axes[i],
        name = letters[i],
        color = baseColors[i];
      // Same sizes as three's real gizmoTranslate/gizmoRotate/gizmoScale:
      // a thin 0.5-long line/line-equivalent with arrowheads (or scale
      // boxes) at both +-0.5, not one long stem to a single head.
      const stem = add(
        new BoxGeometry(0.015, 0.5, 0.015),
        name,
        "translate",
        i,
        color,
      );
      stem.quaternion.setFromUnitVectors(axes[1], axis);
      for (const sign of [1, -1]) {
        const head = add(
          new ConeGeometry(0.04, 0.1, 12),
          name,
          "translate",
          i,
          color,
        );
        head.position.copy(axis).multiplyScalar(0.5 * sign);
        head.quaternion.setFromUnitVectors(
          axes[1],
          sign > 0 ? axis : axis.clone().negate(),
        );
      }
      const ring = add(
        new TorusGeometry(0.5, 0.0075, 8, 64),
        name,
        "rotate",
        i,
        color,
      );
      ring.quaternion.setFromUnitVectors(axes[2], axis);
      const sStem = add(
        new BoxGeometry(0.015, 0.5, 0.015),
        name,
        "scale",
        i,
        color,
      );
      sStem.quaternion.setFromUnitVectors(axes[1], axis);
      for (const sign of [1, -1]) {
        const sHead = add(
          new BoxGeometry(0.08, 0.08, 0.08),
          name,
          "scale",
          i,
          color,
        );
        sHead.position.copy(axis).multiplyScalar(0.5 * sign);
      }
    }
    // Two-axis plane quads for translate: "XY" drags free in the XY plane.
    // Same positions/sizes as three's real gizmoTranslate.XY/YZ/XZ.
    for (const [a, b, name] of [
      [0, 1, "XY"],
      [1, 2, "YZ"],
      [2, 0, "ZX"],
    ]) {
      // Same look as three's real gizmo: each plane quad takes the color
      // of the one axis it doesn't contain (XY -> blue, YZ -> red,
      // ZX -> green), not a flat yellow.
      const quad = add(
        new PlaneGeometry(0.15, 0.15),
        name,
        "translate",
        [a, b],
        baseColors[3 - a - b],
        0.25,
      );
      quad.position
        .copy(axes[a])
        .multiplyScalar(0.15)
        .addScaledVector(axes[b], 0.15);
      quad.quaternion.setFromUnitVectors(
        new Vector3(0, 0, 1),
        axes[a].clone().cross(axes[b]),
      );
    }
    // Free 3-axis translate: a small white cube at the origin, same as
    // three's translate XYZ handle (an octahedron there; 3cpp has no
    // octahedron geometry primitive, so a cube stands in - same size,
    // same drag behaviour).
    add(
      new BoxGeometry(0.1, 0.1, 0.1),
      "XYZ",
      "translate",
      null,
      0xffffff,
      0.25,
    );
    // Two-axis plane quads for scale: same positions/colors as three's real
    // scaleXY/scaleYZ/scaleXZ, half the size of the translate ones.
    for (const [a, b, name] of [
      [0, 1, "XY"],
      [1, 2, "YZ"],
      [2, 0, "ZX"],
    ]) {
      const quad = add(
        new BoxGeometry(0.15, 0.15, 0.01),
        name,
        "scale",
        [a, b],
        baseColors[3 - a - b],
        0.5,
      );
      quad.position
        .copy(axes[a])
        .multiplyScalar(0.15)
        .addScaledVector(axes[b], 0.15);
      quad.quaternion.setFromUnitVectors(
        new Vector3(0, 0, 1),
        axes[a].clone().cross(axes[b]),
      );
    }
    // Uniform scale: a small white cube at the origin, same as three's
    // scaleXYZ handle.
    add(new BoxGeometry(0.1, 0.1, 0.1), "XYZ", "scale", null, 0xffffff, 0.25);
    // Screen-aligned free rotate: axis is computed from the eye each drag.
    add(
      new TorusGeometry(0.75, 0.0075, 8, 64),
      "E",
      "rotate",
      null,
      0x787878,
      0.7,
    );
    this.setMode(this.mode);
    const update = this.helper.updateWorldMatrix.bind(this.helper);
    this.helper.updateWorldMatrix = (up, down) => {
      if (this.object) {
        const center = this.object.getWorldPosition(new Vector3());
        const eyePos = camera.getWorldPosition(new Vector3());
        const distance = center.distanceTo(eyePos);
        const zoom = camera.zoom || 1;
        // Matches three's real TransformControlsGizmo.updateMatrixWorld()
        // factor exactly: a perspective camera's handles are sized off the
        // eye distance, capped so they don't blow up close-up; an
        // orthographic camera's off its frustum height instead.
        const factor = camera.isPerspectiveCamera
          ? distance *
            Math.min((1.9 * Math.tan((camera.fov * Math.PI) / 360)) / zoom, 7)
          : (camera.top - camera.bottom) / zoom;
        this.helper.position.copy(center);
        this.helper.scale.setScalar((factor * this.size) / 4);
        // Scale is always local - a world-axis stretch can't be expressed by
        // one object's transform. Translate/rotate follow this.space.
        const space = this.mode === "scale" ? "local" : this.space;
        if (space === "local") {
          const q = new Quaternion();
          this.object.matrixWorld.decompose(new Vector3(), q, new Vector3());
          this.helper.quaternion.copy(q);
        } else {
          this.helper.quaternion.copy(identity);
        }
        this._updateVisibility();
      }
      update(up, down);
    };
    this.listeners = {
      pointerdown: (e) => this.begin(e),
      pointermove: (e) => this.move(e),
      pointerup: (e) => this.end(e),
      pointercancel: (e) => this.end(e),
      lostpointercapture: (e) => this.end(e),
    };
    if (dom) this.connect(dom);
  }
  connect(element) {
    this.dom = element;
    for (const [type, fn] of Object.entries(this.listeners))
      element.addEventListener(type, fn);
  }
  disconnect() {
    if (!this.dom) return;
    for (const [type, fn] of Object.entries(this.listeners))
      this.dom.removeEventListener(type, fn);
  }
  getHelper() {
    return this.helper;
  }
  getRaycaster() {
    return this.raycaster;
  }
  // three's base Controls class calls this field domElement; this class
  // keeps the shorter `dom` it already had, and aliases the longer name.
  get domElement() {
    return this.dom;
  }
  set domElement(element) {
    this.dom = element;
  }
  get visible() {
    return this.helper.visible;
  }
  set visible(v) {
    this.helper.visible = v;
  }
  setSize(value) {
    this.size = value;
    this.change();
  }
  setSpace(space) {
    this.space = space;
    this.change();
  }
  setTranslationSnap(step) {
    this.translationSnap = step;
  }
  setRotationSnap(step) {
    this.rotationSnap = step;
  }
  setScaleSnap(step) {
    this.scaleSnap = step;
  }
  // xAxis/yAxis/zAxis/active accept anything Color's constructor does.
  setColors(xAxis, yAxis, zAxis, active) {
    this._colors = [xAxis, yAxis, zAxis].map((c) => new Color(c).getHex());
    if (active !== undefined) this._activeColor = new Color(active).getHex();
    for (const h of this.handles) {
      if (h.name === "E" || h.name.length === 2) continue; // E and plane quads keep their own tint
      h.material.color.set(this._colors[letters.indexOf(h.name)]);
    }
  }
  setMode(mode) {
    if (!["translate", "rotate", "scale"].includes(mode))
      throw Error("Unsupported transform mode " + mode);
    this.mode = mode;
    this._updateVisibility();
    this.change();
  }
  getMode() {
    return this.mode;
  }
  attach(object) {
    this.object = object;
    this.visible = true;
    this.change();
    return this;
  }
  detach() {
    this.end();
    this.object = null;
    this.axis = null;
    this.visible = false;
    this.change();
    return this;
  }
  reset() {
    if (!this.enabled || !this.dragging) return;
    this.object.position.copy(this.drag.positionStart);
    this.object.quaternion.copy(this.drag.quaternionStart);
    this.object.scale.copy(this.drag.scaleStart);
    this.object.updateMatrixWorld();
    this.change();
    this.dispatchEvent({ type: "objectChange" });
    this.drag.start.copy(this.drag.lastNext ?? this.drag.start);
  }
  change() {
    this.dispatchEvent({ type: "change" });
  }
  _updateVisibility() {
    for (const h of this.handles) {
      let visible = h.userData.mode === this.mode;
      if (visible && h.name === "E") visible = this.showE;
      else if (visible && h.name.length === 2) {
        // The two-axis translate plane quads have their own show flag,
        // same as three's showXY/showYZ/showXZ, as well as each axis's.
        visible =
          { XY: this.showXY, YZ: this.showYZ, ZX: this.showXZ }[h.name] &&
          h.name.split("").every((letter) => this["show" + letter]);
      } else if (visible) {
        if (h.name.includes("X")) visible &&= this.showX;
        if (h.name.includes("Y")) visible &&= this.showY;
        if (h.name.includes("Z")) visible &&= this.showZ;
      }
      h.visible = visible;
    }
  }
  ray(e) {
    const rect = this.dom.getBoundingClientRect();
    this.raycaster.setFromCamera(
      {
        x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
        y: 1 - ((e.clientY - rect.top) / rect.height) * 2,
      },
      this.camera,
    );
    return this.raycaster.ray;
  }
  // World-space direction of a gizmo-local axis, following this.helper's
  // current orientation (identity for world space, the object's own
  // rotation for local space and for every scale handle).
  _axisDir(axis) {
    return axis.clone().applyQuaternion(this.helper.quaternion);
  }
  begin(e) {
    if (
      this.dragging ||
      !this.enabled ||
      !this.visible ||
      !this.object ||
      e.button !== 0
    )
      return;
    this.helper.updateWorldMatrix(true, true);
    const ray = this.ray(e);
    const hit = this.raycaster.intersectObjects(
      this.handles.filter((h) => h.visible),
      false,
    )[0];
    if (!hit) return;
    const handle = hit.object,
      center = this.helper.position.clone();
    const eye = this.camera
      .getWorldPosition(new Vector3())
      .sub(center)
      .normalize();
    let axis, plane;
    if (handle.name === "E" || handle.name === "XYZ") {
      axis = eye.clone();
      plane = new Plane().setFromNormalAndCoplanarPoint(axis, center);
    } else if (Array.isArray(handle.userData.axis)) {
      const [a, b] = handle.userData.axis.map((i) => this._axisDir(axes[i]));
      axis = a.clone().cross(b).normalize();
      plane = new Plane().setFromNormalAndCoplanarPoint(axis, center);
    } else {
      axis = this._axisDir(axes[handle.userData.axis]);
      const normal =
        this.mode === "rotate"
          ? axis
          : eye.clone().addScaledVector(axis, -eye.dot(axis)).normalize();
      plane = new Plane().setFromNormalAndCoplanarPoint(normal, center);
    }
    const start = ray.intersectPlane(plane, new Vector3());
    if (!start) return;
    const parent = this.object.parent?.matrixWorld ?? new Matrix4();
    const parentRotation = new Quaternion();
    parent.decompose(new Vector3(), parentRotation, new Vector3());
    this.drag = {
      id: e.pointerId,
      handle,
      axis,
      twoAxis: Array.isArray(handle.userData.axis)
        ? handle.userData.axis
        : handle.name === "XYZ" && this.mode === "translate"
          ? true
          : null,
      center,
      plane,
      start,
      parentRotation,
      inverse: parent.clone().invert(),
      positionStart: this.object.position.clone(),
      quaternionStart: this.object.quaternion.clone(),
      scaleStart: this.object.scale.clone(),
      armLength: Math.max(1e-6, axis.dot(start.clone().sub(center))),
    };
    this.axis = handle.name;
    handle.material.color.set(this._activeColor);
    this.dom.setPointerCapture(e.pointerId);
    this.dragging = true;
    this.dispatchEvent({ type: "dragging-changed", value: true });
    this.dispatchEvent({ type: "mouseDown", mode: this.mode });
  }
  move(e) {
    if (!this.dragging || !this.enabled || e.pointerId !== this.drag.id) return;
    const d = this.drag;
    const next = this.ray(e).intersectPlane(d.plane, new Vector3());
    if (!next) return;
    d.lastNext = next.clone();
    if (this.mode === "translate") {
      const offset = d.twoAxis
        ? next.clone().sub(d.start)
        : d.axis.clone().multiplyScalar(next.clone().sub(d.start).dot(d.axis));
      this.object.position.copy(d.center).add(offset).applyMatrix4(d.inverse);
      if (this.translationSnap) {
        const s = this.translationSnap;
        this.object.position.set(
          Math.round(this.object.position.x / s) * s,
          Math.round(this.object.position.y / s) * s,
          Math.round(this.object.position.z / s) * s,
        );
      }
      this.object.position.set(
        Math.min(this.maxX, Math.max(this.minX, this.object.position.x)),
        Math.min(this.maxY, Math.max(this.minY, this.object.position.y)),
        Math.min(this.maxZ, Math.max(this.minZ, this.object.position.z)),
      );
    } else if (this.mode === "rotate") {
      const a = d.start.clone().sub(d.center),
        b = next.clone().sub(d.center);
      let angle = Math.atan2(
        d.axis.dot(new Vector3().crossVectors(a, b)),
        a.dot(b),
      );
      if (this.rotationSnap)
        angle = Math.round(angle / this.rotationSnap) * this.rotationSnap;
      const delta = new Quaternion().setFromAxisAngle(d.axis, angle);
      this.object.quaternion
        .copy(d.parentRotation)
        .invert()
        .multiply(delta)
        .multiply(d.parentRotation)
        .multiply(d.quaternionStart);
    } else {
      // scale: move the grabbed handle's distance from the center and
      // scale that axis (or, for a two-axis quad, each of its two axes
      // independently, or for the uniform XYZ handle, all three by the
      // same ratio) by the same ratio, same as three.
      const next_ = d.scaleStart.toArray();
      const snap = (v) =>
        this.scaleSnap
          ? Math.round(v / this.scaleSnap) * this.scaleSnap || this.scaleSnap
          : v;
      if (d.handle.name === "XYZ") {
        const startOffset = d.start.clone().sub(d.center);
        const nextOffset = next.clone().sub(d.center);
        const startLen = startOffset.length();
        let factor = startLen < 1e-9 ? 1 : nextOffset.length() / startLen;
        if (nextOffset.dot(startOffset) < 0) factor *= -1;
        factor = snap(factor);
        for (let i = 0; i < 3; i++) next_[i] *= factor;
      } else if (d.twoAxis) {
        for (const i of d.twoAxis) {
          const axisDir = this._axisDir(axes[i]);
          const s = axisDir.dot(d.start.clone().sub(d.center));
          const n = axisDir.dot(next.clone().sub(d.center));
          next_[i] *= snap(Math.abs(s) < 1e-9 ? 1 : n / s);
        }
      } else {
        const offset = next.clone().sub(d.start).dot(d.axis);
        const factor = snap(1 + offset / d.armLength);
        next_[d.handle.userData.axis] *= factor;
      }
      this.object.scale.fromArray(next_);
    }
    this.object.updateMatrixWorld();
    this.change();
    this.dispatchEvent({ type: "objectChange" });
  }
  end(e) {
    if (!this.dragging || (e && e.pointerId !== this.drag.id)) return;
    this.dragging = false;
    if (this.dom?.hasPointerCapture(this.drag.id))
      this.dom.releasePointerCapture(this.drag.id);
    const letter = this.drag.handle.name;
    if (letter !== "E" && letter.length === 1)
      this.drag.handle.material.color.set(
        this._colors[letters.indexOf(letter)],
      );
    else
      this.drag.handle.material.color.set(this.drag.handle.userData.baseColor);
    this.axis = null;
    this.dispatchEvent({ type: "mouseUp", mode: this.mode });
    this.dispatchEvent({ type: "dragging-changed", value: false });
  }
  dispose() {
    this.detach();
    this.disconnect();
    for (const m of this.handles) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
