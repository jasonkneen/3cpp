import { Vector2, Vector3, Quaternion } from "./math.js";
import { Controls } from "./controls.js";

// Free-form trackball orbit: drag rotates about an axis perpendicular to
// the drag direction (not locked to a polar axis like OrbitControls),
// middle-drag/wheel dollies, right-drag pans. Same field names as three's
// TrackballControls; staticMoving skips the easing step entirely.
export class TrackballControls extends Controls {
  target = new Vector3();
  rotateSpeed = 1;
  zoomSpeed = 1.2;
  panSpeed = 0.3;
  noRotate = false;
  noZoom = false;
  noPan = false;
  staticMoving = false;
  dynamicDampingFactor = 0.2;
  minDistance = 0;
  maxDistance = Infinity;
  constructor(object, domElement = null) {
    super(object, domElement);
    this._moveCurr = new Vector2();
    this._movePrev = new Vector2();
    this._lastAxis = new Vector3();
    this._lastAngle = 0;
    this._zoomStart = new Vector2();
    this._zoomEnd = new Vector2();
    this._panStart = new Vector2();
    this._panEnd = new Vector2();
    this._state = -1;
    if (domElement) this.connect(domElement);
  }
  connect(element) {
    super.connect(element);
    const controller = new AbortController();
    this._abort = controller;
    const on = (name, fn, opts) =>
      element.addEventListener(name, fn, {
        signal: controller.signal,
        ...opts,
      });
    const pos = (e) => {
      const rect = element.getBoundingClientRect();
      return new Vector2(
        (e.clientX - rect.left) / rect.width,
        (e.clientY - rect.top) / rect.height,
      );
    };
    on("pointerdown", (e) => {
      if (!this.enabled) return;
      this._state = e.button === 2 ? 2 : e.button === 1 ? 1 : 0;
      const p = pos(e);
      if (this._state === 0) {
        this._moveCurr.copy(p);
        this._movePrev.copy(p);
      }
      if (this._state === 1) {
        this._zoomStart.copy(p);
        this._zoomEnd.copy(p);
      }
      if (this._state === 2) {
        this._panStart.copy(p);
        this._panEnd.copy(p);
      }
      this.dispatchEvent({ type: "start" });
    });
    on("pointermove", (e) => {
      if (!this.enabled || this._state === -1) return;
      const p = pos(e);
      if (this._state === 0) {
        this._movePrev.copy(this._moveCurr);
        this._moveCurr.copy(p);
      }
      if (this._state === 1) this._zoomEnd.copy(p);
      if (this._state === 2) this._panEnd.copy(p);
    });
    on("pointerup", () => {
      this._state = -1;
      this.dispatchEvent({ type: "end" });
    });
    on("wheel", (e) => {
      if (!this.enabled || this.noZoom) return;
      e.preventDefault();
      this._zoomStart.y -= e.deltaY * 0.0005;
    });
    on("contextmenu", (e) => this.enabled && e.preventDefault());
  }
  disconnect() {
    this._abort?.abort();
  }
  handleResize() {}
  _rotateCamera() {
    const camera = this.object;
    const moveDirection = new Vector3(
      this._moveCurr.x - this._movePrev.x,
      this._moveCurr.y - this._movePrev.y,
      0,
    );
    let angle = moveDirection.length();
    if (!angle) return;
    const eye = camera.position.clone().sub(this.target);
    const eyeDirection = eye.clone().normalize();
    const objectUpDirection = camera.up.clone().normalize();
    const objectSidewaysDirection = objectUpDirection
      .clone()
      .cross(eyeDirection)
      .normalize();
    objectUpDirection.copy(eyeDirection).cross(objectSidewaysDirection);
    const moveDir = new Vector3()
      .copy(objectUpDirection)
      .multiplyScalar(-moveDirection.y)
      .add(objectSidewaysDirection.multiplyScalar(moveDirection.x));
    const axis = moveDir.clone().cross(eye).normalize();
    angle *= this.rotateSpeed;
    const quaternion = new Quaternion().setFromAxisAngle(axis, angle);
    eye.applyQuaternion(quaternion);
    camera.up.applyQuaternion(quaternion);
    this._lastAxis.copy(axis);
    this._lastAngle = angle;
    camera.position.copy(this.target).add(eye);
    camera.lookAt(this.target);
  }
  _zoomCamera() {
    const eye = this.object.position.clone().sub(this.target);
    const factor = 1 + (this._zoomEnd.y - this._zoomStart.y) * this.zoomSpeed;
    if (factor !== 1 && factor > 0) {
      eye.multiplyScalar(factor);
      const len = eye.length();
      if (len > this.maxDistance) eye.setLength(this.maxDistance);
      if (len < this.minDistance) eye.setLength(this.minDistance);
      this.object.position.copy(this.target).add(eye);
    }
    this._zoomStart.copy(this._zoomEnd);
  }
  _panCamera() {
    const change = this._panEnd.clone().sub(this._panStart);
    if (!change.lengthSq()) return;
    const eye = this.object.position.clone().sub(this.target);
    change.multiplyScalar(eye.length() * this.panSpeed);
    const pan = this.object.matrix.elements;
    const mouseX = new Vector3(pan[0], pan[1], pan[2]).multiplyScalar(
      -change.x,
    );
    const mouseY = new Vector3(pan[4], pan[5], pan[6]).multiplyScalar(change.y);
    const offset = mouseX.add(mouseY);
    this.target.add(offset);
    this.object.position.add(offset);
    this._panStart.copy(this._panEnd);
  }
  update() {
    if (!this.enabled) return;
    if (!this.noRotate) this._rotateCamera();
    if (!this.noZoom) this._zoomCamera();
    if (!this.noPan) this._panCamera();
    if (!this.staticMoving)
      this._movePrev.lerp(this._moveCurr, 1 - this.dynamicDampingFactor);
    this.dispatchEvent({ type: "change" });
  }
}
