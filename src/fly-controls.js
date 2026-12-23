import { Controls } from "./controls.js";

const keyMap = {
  KeyW: "forward",
  KeyS: "back",
  KeyA: "left",
  KeyD: "right",
  KeyR: "up",
  KeyF: "down",
  KeyQ: "rollLeft",
  KeyE: "rollRight",
  ArrowUp: "pitchUp",
  ArrowDown: "pitchDown",
  ArrowLeft: "yawLeft",
  ArrowRight: "yawRight",
};
// Six-degrees-of-freedom flight: WASD + R/F move, arrows pitch/yaw, Q/E
// roll; right mouse drag (or always, if dragToLook) pitches/yaws by drag
// delta. Same field names and update(delta) contract as three's.
export class FlyControls extends Controls {
  movementSpeed = 1;
  rollSpeed = 0.005;
  dragToLook = false;
  autoForward = false;
  constructor(object, domElement = null) {
    super(object, domElement);
    this._move = {};
    this._mouseActive = false;
    this._mx = 0;
    this._my = 0;
    if (domElement) this.connect(domElement);
  }
  connect(element) {
    super.connect(element);
    const controller = new AbortController();
    this._abort = controller;
    const on = (name, fn, opts) =>
      element.ownerDocument.addEventListener(name, fn, {
        signal: controller.signal,
        ...opts,
      });
    on("keydown", (e) => this._key(e, true));
    on("keyup", (e) => this._key(e, false));
    element.addEventListener(
      "pointerdown",
      (e) => {
        this._mouseActive = true;
        this._mx = (e.clientX / element.clientWidth) * 2 - 1;
        this._my = (e.clientY / element.clientHeight) * 2 - 1;
      },
      { signal: controller.signal },
    );
    element.addEventListener(
      "pointerup",
      () => {
        this._mouseActive = false;
      },
      { signal: controller.signal },
    );
    element.addEventListener(
      "pointermove",
      (e) => {
        if (this.dragToLook && !this._mouseActive) return;
        this._mx = (e.clientX / element.clientWidth) * 2 - 1;
        this._my = (e.clientY / element.clientHeight) * 2 - 1;
      },
      { signal: controller.signal },
    );
    element.addEventListener("contextmenu", (e) => e.preventDefault(), {
      signal: controller.signal,
    });
  }
  disconnect() {
    this._abort?.abort();
  }
  _key(e, down) {
    const field = keyMap[e.code];
    if (field) this._move[field] = down;
  }
  update(delta = 0) {
    if (!this.enabled) return;
    const m = this._move,
      speed = delta * this.movementSpeed;
    if (m.forward || this.autoForward) this.object.translateZ(-speed);
    if (m.back) this.object.translateZ(speed);
    if (m.left) this.object.translateX(-speed);
    if (m.right) this.object.translateX(speed);
    if (m.up) this.object.translateY(speed);
    if (m.down) this.object.translateY(-speed);
    const roll = delta * this.rollSpeed;
    this.object.rotateZ(
      roll * ((m.rollLeft ? 1 : 0) - (m.rollRight ? 1 : 0)) * 60 -
        (!this.dragToLook || this._mouseActive ? this._mx * roll * 60 : 0),
    );
    this.object.rotateX(
      (!this.dragToLook || this._mouseActive ? -this._my * roll * 60 : 0) +
        roll * 60 * ((m.pitchDown ? 1 : 0) - (m.pitchUp ? 1 : 0)),
    );
    this.object.rotateY(
      roll * 60 * ((m.yawLeft ? 1 : 0) - (m.yawRight ? 1 : 0)),
    );
    this.dispatchEvent({ type: "change" });
  }
}
