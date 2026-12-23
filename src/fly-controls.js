import { Quaternion, Vector3 } from "./math.js";
import { Controls } from "./controls.js";

// Six-degrees-of-freedom flight, ported from three's examples/jsm/controls/
// FlyControls.js: WASD + R/F move, arrows pitch/yaw, Q/E roll; left/right
// mouse button (or always, if dragToLook) pitches/yaws toward the pointer.
// update(delta) applies translateX/Y/Z then one small-angle quaternion
// built straight from the rotation vector - not a sequence of rotateX/Y/Z
// Euler calls, which would compose rotations in a different order.
const EPS = 0.000001;

export class FlyControls extends Controls {
  movementSpeed = 1;
  rollSpeed = 0.005;
  dragToLook = false;
  autoForward = false;
  constructor(object, domElement = null) {
    super(object, domElement);
    this._moveState = {
      up: 0,
      down: 0,
      left: 0,
      right: 0,
      forward: 0,
      back: 0,
      pitchUp: 0,
      pitchDown: 0,
      yawLeft: 0,
      yawRight: 0,
      rollLeft: 0,
      rollRight: 0,
    };
    this._moveVector = new Vector3();
    this._rotationVector = new Vector3();
    this._lastQuaternion = new Quaternion();
    this._lastPosition = new Vector3();
    this._status = 0;
    this._onKeyDown = (e) => this._handleKeyDown(e);
    this._onKeyUp = (e) => this._handleKeyUp(e);
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onPointerDown = (e) => this._handlePointerDown(e);
    this._onPointerUp = (e) => this._handlePointerUp(e);
    this._onPointerCancel = () => this._handlePointerCancel();
    this._onContextMenu = (e) => this.enabled && e.preventDefault();
    if (domElement !== null) this.connect(domElement);
  }
  connect(element) {
    super.connect(element);
    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    this.domElement.addEventListener("pointermove", this._onPointerMove);
    this.domElement.addEventListener("pointerdown", this._onPointerDown);
    this.domElement.addEventListener("pointerup", this._onPointerUp);
    this.domElement.addEventListener("pointercancel", this._onPointerCancel);
    this.domElement.addEventListener("contextmenu", this._onContextMenu);
    this.domElement.style.touchAction = "none";
  }
  disconnect() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    this.domElement.removeEventListener("pointermove", this._onPointerMove);
    this.domElement.removeEventListener("pointerdown", this._onPointerDown);
    this.domElement.removeEventListener("pointerup", this._onPointerUp);
    this.domElement.removeEventListener("pointercancel", this._onPointerCancel);
    this.domElement.removeEventListener("contextmenu", this._onContextMenu);
    this.domElement.style.touchAction = "";
  }
  dispose() {
    this.disconnect();
  }
  update(delta) {
    if (!this.enabled) return;
    const object = this.object;
    const moveMult = delta * this.movementSpeed;
    const rotMult = delta * this.rollSpeed;
    object.translateX(this._moveVector.x * moveMult);
    object.translateY(this._moveVector.y * moveMult);
    object.translateZ(this._moveVector.z * moveMult);
    const tmpQuaternion = new Quaternion(
      this._rotationVector.x * rotMult,
      this._rotationVector.y * rotMult,
      this._rotationVector.z * rotMult,
      1,
    ).normalize();
    object.quaternion.multiply(tmpQuaternion);
    if (
      this._lastPosition.distanceToSquared(object.position) > EPS ||
      8 * (1 - this._lastQuaternion.dot(object.quaternion)) > EPS
    ) {
      this.dispatchEvent({ type: "change" });
      this._lastQuaternion.copy(object.quaternion);
      this._lastPosition.copy(object.position);
    }
  }
  _updateMovementVector() {
    const s = this._moveState;
    const forward = s.forward || (this.autoForward && !s.back) ? 1 : 0;
    this._moveVector.x = -s.left + s.right;
    this._moveVector.y = -s.down + s.up;
    this._moveVector.z = -forward + s.back;
  }
  _updateRotationVector() {
    const s = this._moveState;
    this._rotationVector.x = -s.pitchDown + s.pitchUp;
    this._rotationVector.y = -s.yawRight + s.yawLeft;
    this._rotationVector.z = -s.rollRight + s.rollLeft;
  }
  _getContainerDimensions() {
    if (this.domElement != document)
      return {
        size: [this.domElement.offsetWidth, this.domElement.offsetHeight],
        offset: [this.domElement.offsetLeft, this.domElement.offsetTop],
      };
    return { size: [window.innerWidth, window.innerHeight], offset: [0, 0] };
  }
  _handleKeyDown(event) {
    if (event.altKey || !this.enabled) return;
    const s = this._moveState;
    switch (event.code) {
      case "ShiftLeft":
      case "ShiftRight":
        this.movementSpeedMultiplier = 0.1;
        break;
      case "KeyW":
        s.forward = 1;
        break;
      case "KeyS":
        s.back = 1;
        break;
      case "KeyA":
        s.left = 1;
        break;
      case "KeyD":
        s.right = 1;
        break;
      case "KeyR":
        s.up = 1;
        break;
      case "KeyF":
        s.down = 1;
        break;
      case "ArrowUp":
        s.pitchUp = 1;
        break;
      case "ArrowDown":
        s.pitchDown = 1;
        break;
      case "ArrowLeft":
        s.yawLeft = 1;
        break;
      case "ArrowRight":
        s.yawRight = 1;
        break;
      case "KeyQ":
        s.rollLeft = 1;
        break;
      case "KeyE":
        s.rollRight = 1;
        break;
    }
    this._updateMovementVector();
    this._updateRotationVector();
  }
  _handleKeyUp(event) {
    if (!this.enabled) return;
    const s = this._moveState;
    switch (event.code) {
      case "ShiftLeft":
      case "ShiftRight":
        this.movementSpeedMultiplier = 1;
        break;
      case "KeyW":
        s.forward = 0;
        break;
      case "KeyS":
        s.back = 0;
        break;
      case "KeyA":
        s.left = 0;
        break;
      case "KeyD":
        s.right = 0;
        break;
      case "KeyR":
        s.up = 0;
        break;
      case "KeyF":
        s.down = 0;
        break;
      case "ArrowUp":
        s.pitchUp = 0;
        break;
      case "ArrowDown":
        s.pitchDown = 0;
        break;
      case "ArrowLeft":
        s.yawLeft = 0;
        break;
      case "ArrowRight":
        s.yawRight = 0;
        break;
      case "KeyQ":
        s.rollLeft = 0;
        break;
      case "KeyE":
        s.rollRight = 0;
        break;
    }
    this._updateMovementVector();
    this._updateRotationVector();
  }
  _handlePointerDown(event) {
    if (!this.enabled) return;
    if (this.dragToLook) this._status++;
    else {
      if (event.button === 0) this._moveState.forward = 1;
      else if (event.button === 2) this._moveState.back = 1;
      this._updateMovementVector();
    }
  }
  _handlePointerMove(event) {
    if (!this.enabled) return;
    if (!this.dragToLook || this._status > 0) {
      const container = this._getContainerDimensions();
      const halfWidth = container.size[0] / 2;
      const halfHeight = container.size[1] / 2;
      this._moveState.yawLeft =
        -(event.pageX - container.offset[0] - halfWidth) / halfWidth;
      this._moveState.pitchDown =
        (event.pageY - container.offset[1] - halfHeight) / halfHeight;
      this._updateRotationVector();
    }
  }
  _handlePointerUp(event) {
    if (!this.enabled) return;
    if (this.dragToLook) {
      this._status--;
      this._moveState.yawLeft = this._moveState.pitchDown = 0;
    } else {
      if (event.button === 0) this._moveState.forward = 0;
      else if (event.button === 2) this._moveState.back = 0;
      this._updateMovementVector();
    }
    this._updateRotationVector();
  }
  _handlePointerCancel() {
    if (!this.enabled) return;
    if (this.dragToLook) {
      this._status = 0;
      this._moveState.yawLeft = this._moveState.pitchDown = 0;
    } else {
      this._moveState.forward = 0;
      this._moveState.back = 0;
      this._updateMovementVector();
    }
    this._updateRotationVector();
  }
}
