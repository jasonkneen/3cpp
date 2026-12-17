import {
  Events,
  Group,
  Mesh,
  MeshBasicMaterial,
  BoxGeometry,
  TorusGeometry,
  ConeGeometry,
  Vector3,
  Quaternion,
  Matrix4,
  DoubleSide,
} from "./core.js";
import { Raycaster, Plane } from "./spatial.js";

const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
const colors = [0xff3653, 0x8adb00, 0x2c8fff];

// The Space viewer edits local nodes through a world-space translation or
// rotation handle. Preserve the node's parent transform throughout a drag.
export class TransformControls extends Events {
  enabled = true;
  dragging = false;
  size = 1;
  mode = "translate";
  helper = new Group();
  raycaster = new Raycaster();
  constructor(camera, dom) {
    super();
    this.camera = camera;
    this.dom = dom;
    this.helper.visible = false;
    this.handles = [];
    const add = (geometry, i, mode) => {
      const m = new Mesh(
        geometry,
        new MeshBasicMaterial({
          color: colors[i],
          depthTest: false,
          depthWrite: false,
          side: DoubleSide,
          transparent: true,
        }),
      );
      m.name = "XYZ"[i];
      m.userData.mode = mode;
      m.userData.axis = i;
      m.renderOrder = Infinity;
      this.handles.push(m);
      this.helper.add(m);
      return m;
    };
    for (let i = 0; i < 3; i++) {
      const axis = axes[i];
      const stem = add(new BoxGeometry(0.025, 0.95, 0.025), i, "translate");
      stem.position.copy(axis).multiplyScalar(0.475);
      stem.quaternion.setFromUnitVectors(axes[1], axis);
      const head = add(new ConeGeometry(0.055, 0.15, 12), i, "translate");
      head.position.copy(axis);
      head.quaternion.copy(stem.quaternion);
      const ring = add(new TorusGeometry(0.75, 0.017, 8, 64), i, "rotate");
      ring.quaternion.setFromUnitVectors(axes[2], axis);
    }
    this.setMode(this.mode);
    const update = this.helper.updateWorldMatrix.bind(this.helper);
    this.helper.updateWorldMatrix = (up, down) => {
      if (this.object) {
        const center = this.object.getWorldPosition(new Vector3());
        const distance = center.distanceTo(
          camera.getWorldPosition(new Vector3()),
        );
        const height = camera.isPerspectiveCamera
          ? 2 * distance * Math.tan((camera.fov * Math.PI) / 360)
          : camera.top - camera.bottom;
        this.helper.position.copy(center);
        this.helper.scale.setScalar(
          (height * this.size) / (7 * (camera.zoom || 1)),
        );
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
    for (const [type, fn] of Object.entries(this.listeners))
      dom.addEventListener(type, fn);
  }
  getHelper() {
    return this.helper;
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
  setRotationSnap(step) {
    this.snap = step;
  }
  setMode(mode) {
    if (!["translate", "rotate"].includes(mode))
      throw Error("Unsupported transform mode " + mode);
    this.mode = mode;
    for (const h of this.handles) h.visible = h.userData.mode === mode;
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
    this.visible = false;
    this.change();
    return this;
  }
  change() {
    this.dispatchEvent({ type: "change" });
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
    const axis = axes[hit.object.userData.axis],
      center = this.helper.position.clone();
    const eye = this.camera
      .getWorldPosition(new Vector3())
      .sub(center)
      .normalize();
    const normal =
      this.mode === "rotate"
        ? axis
        : eye.addScaledVector(axis, -eye.dot(axis)).normalize();
    const plane = new Plane().setFromNormalAndCoplanarPoint(normal, center);
    const start = ray.intersectPlane(plane, new Vector3());
    if (!start) return;
    const parent = this.object.parent?.matrixWorld ?? new Matrix4();
    const rotation = new Quaternion();
    parent.decompose(new Vector3(), rotation, new Vector3());
    this.drag = {
      id: e.pointerId,
      axis,
      center,
      plane,
      start,
      rotation,
      inverse: parent.clone().invert(),
      initial: this.object.quaternion.clone(),
    };
    this.dom.setPointerCapture(e.pointerId);
    this.dragging = true;
    this.dispatchEvent({ type: "dragging-changed", value: true });
    this.dispatchEvent({ type: "mouseDown", mode: this.mode });
  }
  move(e) {
    if (!this.dragging || !this.enabled || e.pointerId !== this.drag.id) return;
    const { axis, center, plane, start, rotation, inverse, initial } =
      this.drag;
    const next = this.ray(e).intersectPlane(plane, new Vector3());
    if (!next) return;
    if (this.mode === "translate") {
      this.object.position
        .copy(center)
        .addScaledVector(axis, next.sub(start).dot(axis))
        .applyMatrix4(inverse);
    } else {
      const a = start.clone().sub(center),
        b = next.sub(center);
      let angle = Math.atan2(
        axis.dot(new Vector3().crossVectors(a, b)),
        a.dot(b),
      );
      if (this.snap) angle = Math.round(angle / this.snap) * this.snap;
      this.object.quaternion
        .copy(rotation)
        .invert()
        .multiply(new Quaternion().setFromAxisAngle(axis, angle))
        .multiply(rotation)
        .multiply(initial);
    }
    this.object.updateMatrixWorld();
    this.change();
    this.dispatchEvent({ type: "objectChange" });
  }
  end(e) {
    if (!this.dragging || (e && e.pointerId !== this.drag.id)) return;
    this.dragging = false;
    if (this.dom.hasPointerCapture(this.drag.id))
      this.dom.releasePointerCapture(this.drag.id);
    this.dispatchEvent({ type: "mouseUp", mode: this.mode });
    this.dispatchEvent({ type: "dragging-changed", value: false });
  }
  dispose() {
    this.detach();
    for (const [type, fn] of Object.entries(this.listeners))
      this.dom.removeEventListener(type, fn);
    for (const m of this.handles) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
