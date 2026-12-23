import { Vector3 } from "./math.js";
import { Euler } from "./core.js";
import { Controls } from "./controls.js";

const halfPi = Math.PI / 2;
// Mouse-look FPS rig, same contract as three's PointerLockControls:
// lock()/unlock() drive the browser's Pointer Lock API, moveForward/
// moveRight translate on the camera's horizontal plane.
export class PointerLockControls extends Controls {
  isLocked = false;
  minPolarAngle = 0;
  maxPolarAngle = Math.PI;
  pointerSpeed = 1;
  constructor(object, domElement = null) {
    super(object, domElement);
    if (domElement) this.connect(domElement);
  }
  connect(element) {
    super.connect(element);
    const controller = new AbortController();
    this._abort = controller;
    const on = (name, fn) =>
      element.ownerDocument.addEventListener(name, fn, {
        signal: controller.signal,
      });
    on("mousemove", (e) => this._onMove(e));
    on("pointerlockchange", () => {
      this.isLocked = element.ownerDocument.pointerLockElement === element;
      this.dispatchEvent({ type: this.isLocked ? "lock" : "unlock" });
    });
    on("pointerlockerror", () => {});
  }
  disconnect() {
    this._abort?.abort();
  }
  _onMove(e) {
    if (!this.enabled || !this.isLocked) return;
    const camera = this.object;
    const euler = new Euler(0, 0, 0, "YXZ").setFromQuaternion(
      camera.quaternion,
    );
    euler.y -= e.movementX * 0.002 * this.pointerSpeed;
    euler.x -= e.movementY * 0.002 * this.pointerSpeed;
    euler.x = Math.max(
      halfPi - this.maxPolarAngle,
      Math.min(halfPi - this.minPolarAngle, euler.x),
    );
    camera.quaternion.setFromEuler(euler);
    this.dispatchEvent({ type: "change" });
  }
  getObject() {
    return this.object;
  }
  getDirection(v) {
    return v.set(0, 0, -1).applyQuaternion(this.object.quaternion);
  }
  moveForward(distance) {
    this.object.position.addScaledVector(
      new Vector3(0, 0, -1)
        .applyQuaternion(this.object.quaternion)
        .setY(0)
        .normalize(),
      distance,
    );
  }
  moveRight(distance) {
    this.object.position.addScaledVector(
      new Vector3(1, 0, 0)
        .applyQuaternion(this.object.quaternion)
        .setY(0)
        .normalize(),
      distance,
    );
  }
  lock(unadjustedMovement = false) {
    this.domElement.requestPointerLock({ unadjustedMovement });
  }
  unlock() {
    this.domElement.ownerDocument.exitPointerLock();
  }
}
