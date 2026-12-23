import { Vector2, Vector3, Matrix4 } from "./math.js";
import { Plane, Raycaster } from "./spatial.js";
import { Controls } from "./controls.js";

// Drags objects on a plane facing the camera, same contract as three's
// DragControls: dragstart/drag/dragend/hoveron/hoveroff events, enabled,
// transformGroup and recursive raycasting options.
export class DragControls extends Controls {
  recursive = true;
  transformGroup = false;
  constructor(objects, camera, domElement = null) {
    super(camera, domElement);
    this.objects = objects;
    this.raycaster = new Raycaster();
    this._plane = new Plane();
    this._offset = new Vector3();
    this._intersection = new Vector3();
    this._worldPosition = new Vector3();
    this._selected = null;
    this._hovered = null;
    if (domElement) this.connect(domElement);
  }
  connect(element) {
    super.connect(element);
    const controller = new AbortController();
    this._abort = controller;
    const on = (name, fn) =>
      element.addEventListener(name, fn, { signal: controller.signal });
    on("pointermove", (e) => this._onMove(e));
    on("pointerdown", (e) => this._onDown(e));
    on("pointerup", () => this._onUp());
    on("pointercancel", () => this._onUp());
  }
  disconnect() {
    this._abort?.abort();
  }
  getObjects() {
    return this.objects;
  }
  _pick(e) {
    const rect = this.domElement.getBoundingClientRect();
    const pointer = new Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.object);
    return this.raycaster.intersectObjects(this.objects, this.recursive);
  }
  _onDown(e) {
    if (!this.enabled) return;
    const hits = this._pick(e);
    if (!hits.length) return;
    let object = hits[0].object;
    if (this.transformGroup) object = this.objects[0];
    this._selected = object;
    this._plane.setFromNormalAndCoplanarPoint(
      this.object.getWorldDirection(this._plane.normal),
      this._worldPosition.setFromMatrixPosition(object.matrixWorld),
    );
    if (this.raycaster.ray.intersectPlane(this._plane, this._intersection))
      this._offset.copy(this._intersection).sub(this._worldPosition);
    this.domElement.style.cursor = "move";
    this.dispatchEvent({ type: "dragstart", object });
  }
  _onMove(e) {
    if (!this.enabled) return;
    const rect = this.domElement.getBoundingClientRect();
    const pointer = new Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.object);
    if (this._selected) {
      if (this.raycaster.ray.intersectPlane(this._plane, this._intersection)) {
        const target = this.transformGroup ? this.objects[0] : this._selected;
        const inverse = target.parent
          ? new Matrix4().copy(target.parent.matrixWorld).invert()
          : new Matrix4();
        target.position.copy(
          this._intersection.sub(this._offset).applyMatrix4(inverse),
        );
      }
      this.dispatchEvent({ type: "drag", object: this._selected });
      return;
    }
    const hits = this.raycaster.intersectObjects(this.objects, this.recursive);
    const hit = hits[0]?.object ?? null;
    if (hit !== this._hovered) {
      if (this._hovered)
        this.dispatchEvent({ type: "hoveroff", object: this._hovered });
      if (hit) this.dispatchEvent({ type: "hoveron", object: hit });
      this._hovered = hit;
      this.domElement.style.cursor = hit ? "pointer" : "auto";
    }
  }
  _onUp() {
    if (this._selected) {
      this.dispatchEvent({ type: "dragend", object: this._selected });
      this._selected = null;
      this.domElement.style.cursor = this._hovered ? "pointer" : "auto";
    }
  }
}
