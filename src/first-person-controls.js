import { MathUtils, Vector3 } from "./math.js";
import { Controls } from "./controls.js";

// Ground-level walk with mouse-look, ported from three's examples/jsm/
// controls/FirstPersonControls.js (the version rewritten around r184 to
// ease toward a target velocity with dampingFactor, not three's much
// older absolute-pointer-position version). WASD/arrows drive along the
// camera's yaw in the world XZ plane, R/F climb world Y, and holding the
// pointer down looks and optionally drives forward/back by its drag
// distance from where the drag started - all eased by dampingFactor so
// input doesn't snap straight to its target value.
export class FirstPersonControls extends Controls {
  movementSpeed = 1;
  lookSpeed = 0.005;
  dampingFactor = 0.1;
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
  constructor(object, domElement = null) {
    super(object, domElement);
    this._velocity = new Vector3();
    this._pointerX = 0;
    this._pointerY = 0;
    this._pointerDownX = 0;
    this._pointerDownY = 0;
    this._pointerCount = 0;
    this._keyForward = false;
    this._keyBackward = false;
    this._pointerForward = false;
    this._pointerBackward = false;
    this._moveLeft = false;
    this._moveRight = false;
    this._moveUp = false;
    this._moveDown = false;
    this._lat = 0;
    this._lon = 0;
    this._lonVelocity = 0;
    this._latVelocity = 0;
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onPointerDown = (e) => this._handlePointerDown(e);
    this._onPointerUp = (e) => this._handlePointerUp(e);
    this._onContextMenu = (e) => this.enabled && e.preventDefault();
    this._onKeyDown = (e) => this._handleKeyDown(e);
    this._onKeyUp = (e) => this._handleKeyUp(e);
    if (domElement !== null) this.connect(domElement);
    this._setOrientation();
  }
  connect(element) {
    super.connect(element);
    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    this.domElement.addEventListener("pointerdown", this._onPointerDown);
    this.domElement.addEventListener("contextmenu", this._onContextMenu);
    const { ownerDocument } = this.domElement;
    ownerDocument.addEventListener("pointermove", this._onPointerMove);
    ownerDocument.addEventListener("pointerup", this._onPointerUp);
    ownerDocument.addEventListener("pointercancel", this._onPointerUp);
    this.domElement.style.touchAction = "none";
  }
  disconnect() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    this.domElement.removeEventListener("pointerdown", this._onPointerDown);
    this.domElement.removeEventListener("contextmenu", this._onContextMenu);
    const { ownerDocument } = this.domElement;
    ownerDocument.removeEventListener("pointermove", this._onPointerMove);
    ownerDocument.removeEventListener("pointerup", this._onPointerUp);
    ownerDocument.removeEventListener("pointercancel", this._onPointerUp);
    this.domElement.style.touchAction = "";
  }
  dispose() {
    this.disconnect();
  }
  lookAt(x, y, z) {
    const target = x?.isVector3 ? x : new Vector3(x, y, z);
    this.object.lookAt(target);
    this._setOrientation();
    return this;
  }
  // Deprecated in three since r184: no longer needed, kept only so old
  // calls don't throw.
  handleResize() {
    console.warn("FirstPersonControls: handleResize() has been removed.");
  }
  update(delta) {
    if (!this.enabled) return;
    let drive = (this._keyForward ? 1 : 0) - (this._keyBackward ? 1 : 0);
    let lookMove =
      (this._pointerForward ? 1 : 0) - (this._pointerBackward ? 1 : 0);
    if (this.autoForward && drive === 0 && lookMove === 0) lookMove = 1;
    let forwardSpeed = this.movementSpeed;
    if (this.heightSpeed) {
      const y = MathUtils.clamp(
        this.object.position.y,
        this.heightMin,
        this.heightMax,
      );
      forwardSpeed += (y - this.heightMin) * this.heightCoef;
    }
    const yaw = MathUtils.degToRad(this._lon);
    const sinYaw = Math.sin(yaw);
    const cosYaw = Math.cos(yaw);
    let strafe = (this._moveRight ? 1 : 0) - (this._moveLeft ? 1 : 0);
    let climb = (this._moveUp ? 1 : 0) - (this._moveDown ? 1 : 0);
    const keyScale =
      1 /
      Math.max(1, Math.sqrt(strafe * strafe + climb * climb + drive * drive));
    strafe *= this.movementSpeed * keyScale;
    climb *= this.movementSpeed * keyScale;
    drive *= (drive > 0 ? forwardSpeed : this.movementSpeed) * keyScale;
    const targetVelocity = new Vector3(
      sinYaw * drive - cosYaw * strafe,
      climb,
      cosYaw * drive + sinYaw * strafe,
    );
    if (lookMove !== 0) {
      const lookDirection = new Vector3(0, 0, -1).applyQuaternion(
        this.object.quaternion,
      );
      targetVelocity.addScaledVector(
        lookDirection,
        lookMove * (lookMove > 0 ? forwardSpeed : this.movementSpeed),
      );
    }
    this._velocity.lerp(targetVelocity, this.dampingFactor);
    this.object.position.addScaledVector(this._velocity, delta);
    let verticalLookRatio = 1;
    if (this.constrainVertical)
      verticalLookRatio = Math.PI / (this.verticalMax - this.verticalMin);
    const targetLon = this.mouseDragOn ? -this._pointerX * this.lookSpeed : 0;
    const targetLat =
      this.mouseDragOn && this.lookVertical
        ? -this._pointerY * this.lookSpeed * verticalLookRatio
        : 0;
    this._lonVelocity = MathUtils.lerp(
      this._lonVelocity,
      targetLon,
      this.dampingFactor,
    );
    this._latVelocity = MathUtils.lerp(
      this._latVelocity,
      targetLat,
      this.dampingFactor,
    );
    this._lon += this._lonVelocity * delta;
    this._lat += this._latVelocity * delta;
    this._lat = Math.max(-85, Math.min(85, this._lat));
    let phi = MathUtils.degToRad(90 - this._lat);
    const theta = MathUtils.degToRad(this._lon);
    if (this.constrainVertical)
      phi = MathUtils.mapLinear(
        phi,
        0,
        Math.PI,
        this.verticalMin,
        this.verticalMax,
      );
    const position = this.object.position;
    const targetPosition = new Vector3(
      Math.sin(phi) * Math.sin(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.cos(theta),
    ).add(position);
    this.object.lookAt(targetPosition);
  }
  _setOrientation() {
    const lookDirection = new Vector3(0, 0, -1).applyQuaternion(
      this.object.quaternion,
    );
    const r = lookDirection.length();
    const phi = r ? Math.acos(lookDirection.y / r) : 0;
    const theta = r ? Math.atan2(lookDirection.x, lookDirection.z) : 0;
    this._lat = 90 - MathUtils.radToDeg(phi);
    this._lon = MathUtils.radToDeg(theta);
  }
  _handlePointerDown(event) {
    if (this.domElement !== document) this.domElement.focus?.();
    this.domElement.setPointerCapture(event.pointerId);
    this._pointerCount++;
    if (event.pointerType === "touch") {
      this._pointerForward = this._pointerCount === 1;
      this._pointerBackward = this._pointerCount >= 2;
    } else {
      if (event.button === 0) {
        if (!this._keyForward && !this._keyBackward)
          this._pointerForward = true;
      } else if (event.button === 2) {
        if (!this._keyForward && !this._keyBackward)
          this._pointerBackward = true;
      }
    }
    this._pointerDownX = event.pageX;
    this._pointerDownY = event.pageY;
    this._pointerX = 0;
    this._pointerY = 0;
    this.mouseDragOn = true;
  }
  _handlePointerUp(event) {
    if (!this.mouseDragOn) return;
    this.domElement.releasePointerCapture(event.pointerId);
    this._pointerCount--;
    if (event.pointerType === "touch") {
      this._pointerForward = this._pointerCount === 1;
      this._pointerBackward = false;
    } else {
      if (event.button === 0) this._pointerForward = false;
      else if (event.button === 2) this._pointerBackward = false;
    }
    this._pointerX = 0;
    this._pointerY = 0;
    if (this._pointerCount === 0) this.mouseDragOn = false;
  }
  _handlePointerMove(event) {
    if (!this.mouseDragOn) return;
    this._pointerX = event.pageX - this._pointerDownX;
    this._pointerY = event.pageY - this._pointerDownY;
  }
  _handleKeyDown(event) {
    switch (event.code) {
      case "ArrowUp":
      case "KeyW":
        this._keyForward = true;
        break;
      case "ArrowLeft":
      case "KeyA":
        this._moveLeft = true;
        break;
      case "ArrowDown":
      case "KeyS":
        this._keyBackward = true;
        break;
      case "ArrowRight":
      case "KeyD":
        this._moveRight = true;
        break;
      case "KeyR":
        this._moveUp = true;
        break;
      case "KeyF":
        this._moveDown = true;
        break;
    }
  }
  _handleKeyUp(event) {
    switch (event.code) {
      case "ArrowUp":
      case "KeyW":
        this._keyForward = false;
        break;
      case "ArrowLeft":
      case "KeyA":
        this._moveLeft = false;
        break;
      case "ArrowDown":
      case "KeyS":
        this._keyBackward = false;
        break;
      case "ArrowRight":
      case "KeyD":
        this._moveRight = false;
        break;
      case "KeyR":
        this._moveUp = false;
        break;
      case "KeyF":
        this._moveDown = false;
        break;
    }
  }
}
