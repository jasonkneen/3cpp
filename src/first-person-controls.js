import { Vector3 } from "./math.js";
import { Controls } from "./controls.js";

// Ground-level WASD walk with mouse look driven by pointer offset from the
// element's centre (not pointer-lock); same field names as three's old
// FirstPersonControls, update(delta) moves and turns the camera.
export class FirstPersonControls extends Controls {
  movementSpeed = 1;
  lookSpeed = 0.005;
  lookVertical = true;
  autoForward = false;
  heightSpeed = false;
  heightCoef = 1;
  heightMin = 0;
  heightMax = 1;
  constrainVertical = false;
  verticalMin = 0;
  verticalMax = Math.PI;
  mouseDragOn = false;
  activeLook = true;
  moveState = {
    up: 0,
    down: 0,
    left: 0,
    right: 0,
    forward: 0,
    back: 0,
  };
  constructor(object, domElement = null) {
    super(object, domElement);
    this._lon = 0;
    this._lat = 0;
    this._mx = 0.5;
    this._my = 0.5;
    if (domElement) this.connect(domElement);
  }
  connect(element) {
    super.connect(element);
    const controller = new AbortController();
    this._abort = controller;
    const on = (name, fn) =>
      element.addEventListener(name, fn, { signal: controller.signal });
    on("pointerdown", () => (this.mouseDragOn = true));
    on("pointerup", () => (this.mouseDragOn = false));
    on("pointermove", (e) => {
      const rect = element.getBoundingClientRect();
      this._mx = (e.clientX - rect.left) / rect.width;
      this._my = (e.clientY - rect.top) / rect.height;
    });
    element.ownerDocument.addEventListener("keydown", (e) => this._key(e, 1), {
      signal: controller.signal,
    });
    element.ownerDocument.addEventListener("keyup", (e) => this._key(e, 0), {
      signal: controller.signal,
    });
  }
  disconnect() {
    this._abort?.abort();
  }
  _key(e, v) {
    const m = this.moveState;
    switch (e.code) {
      case "KeyW":
      case "ArrowUp":
        m.forward = v;
        break;
      case "KeyS":
      case "ArrowDown":
        m.back = v;
        break;
      case "KeyA":
      case "ArrowLeft":
        m.left = v;
        break;
      case "KeyD":
      case "ArrowRight":
        m.right = v;
        break;
      case "KeyR":
        m.up = v;
        break;
      case "KeyF":
        m.down = v;
        break;
    }
  }
  lookAt(x, y, z) {
    const target = x?.isVector3 ? x : new Vector3(x, y, z);
    this.object.lookAt(target);
    this._setOrientation();
    return this;
  }
  _setOrientation() {
    const te = this.object.matrix.elements;
    const direction = new Vector3(-te[8], -te[9], -te[10]).normalize();
    this._lon = (Math.atan2(direction.x, -direction.z) * 180) / Math.PI;
    this._lat = (Math.asin(direction.y) * 180) / Math.PI;
  }
  update(delta = 0) {
    if (!this.enabled) return;
    const m = this.moveState,
      actualSpeed = delta * this.movementSpeed;
    if (m.forward || this.autoForward) this.object.translateZ(-actualSpeed);
    if (m.back) this.object.translateZ(actualSpeed);
    if (m.left) this.object.translateX(-actualSpeed);
    if (m.right) this.object.translateX(actualSpeed);
    if (m.up) this.object.translateY(actualSpeed);
    if (m.down) this.object.translateY(-actualSpeed);
    if (this.heightSpeed) {
      const y = Math.min(
        Math.max(this.object.position.y, this.heightMin),
        this.heightMax,
      );
      this.object.position.y = y;
    }
    if (this.activeLook) {
      this._lon += (this._mx - 0.5) * this.lookSpeed * 200;
      if (this.lookVertical)
        this._lat -= (this._my - 0.5) * this.lookSpeed * 200;
    }
    this._lat = Math.max(-85, Math.min(85, this._lat));
    const phi = ((90 - this._lat) * Math.PI) / 180,
      theta = (this._lon * Math.PI) / 180;
    const targetPosition = new Vector3()
      .copy(this.object.position)
      .add(
        new Vector3(
          Math.sin(phi) * Math.sin(theta),
          Math.cos(phi),
          Math.sin(phi) * Math.cos(theta),
        ),
      );
    this.object.lookAt(targetPosition);
    this.dispatchEvent({ type: "change" });
  }
}
