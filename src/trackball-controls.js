import { Vector2, Vector3, Quaternion } from "./math.js";
import { MOUSE } from "./constants.js";
import { Controls } from "./controls.js";

// Free-form trackball orbit, ported from three's examples/jsm/controls/
// TrackballControls.js: unlike OrbitControls it does not keep a constant
// camera.up, so a drag rotates about whatever axis is perpendicular to the
// drag direction - orbiting over a pole does not flip the camera upright
// again. Mouse coordinates are tracked in CSS pixels relative to
// `this.screen` (set by handleResize(), not recomputed every event, same
// as three), and middle-drag/wheel dollies, right-drag pans, by default.
const EPS = 0.000001;
const STATE = {
  NONE: -1,
  ROTATE: 0,
  ZOOM: 1,
  PAN: 2,
  TOUCH_ROTATE: 3,
  TOUCH_ZOOM_PAN: 4,
};

export class TrackballControls extends Controls {
  screen = { left: 0, top: 0, width: 0, height: 0 };
  rotateSpeed = 1;
  zoomSpeed = 1.2;
  panSpeed = 0.3;
  rollSpeed = 1;
  noRotate = false;
  noZoom = false;
  noPan = false;
  multiTouchRoll = false;
  staticMoving = false;
  dynamicDampingFactor = 0.2;
  minDistance = 0;
  maxDistance = Infinity;
  minZoom = 0;
  maxZoom = Infinity;
  keys = ["KeyA", "KeyS", "KeyD"];
  mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
  target = new Vector3();
  state = STATE.NONE;
  keyState = STATE.NONE;
  constructor(object, domElement = null) {
    super(object, domElement);
    this._lastPosition = new Vector3();
    this._lastUp = new Vector3();
    this._lastZoom = 1;
    this._touchZoomDistanceStart = 0;
    this._touchZoomDistanceEnd = 0;
    this._touchRollAngle = 0;
    this._touchRollPointerIds = "";
    this._lastAngle = 0;
    this._lastRollAngle = 0;
    this._eye = new Vector3();
    this._movePrev = new Vector2();
    this._moveCurr = new Vector2();
    this._lastAxis = new Vector3();
    this._zoomStart = new Vector2();
    this._zoomEnd = new Vector2();
    this._panStart = new Vector2();
    this._panEnd = new Vector2();
    this._pointers = [];
    this._pointerPositions = {};
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onPointerDown = (e) => this._handlePointerDown(e);
    this._onPointerUp = (e) => this._handlePointerUp(e);
    this._onContextMenu = (e) => this.enabled && e.preventDefault();
    this._onMouseWheel = (e) => this._handleMouseWheel(e);
    this._onKeyDown = (e) => this._handleKeyDown(e);
    this._onKeyUp = () => this._handleKeyUp();
    this._target0 = this.target.clone();
    this._position0 = this.object.position.clone();
    this._up0 = this.object.up.clone();
    this._zoom0 = this.object.zoom;
    if (domElement !== null) {
      this.connect(domElement);
      this.handleResize();
    }
    this.update();
  }
  connect(element) {
    super.connect(element);
    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    this.domElement.addEventListener("pointerdown", this._onPointerDown);
    this.domElement.addEventListener("pointercancel", this._onPointerUp);
    this.domElement.addEventListener("wheel", this._onMouseWheel, {
      passive: false,
    });
    this.domElement.addEventListener("contextmenu", this._onContextMenu);
    this.domElement.style.touchAction = "none";
  }
  disconnect() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    this.domElement.removeEventListener("pointerdown", this._onPointerDown);
    this.domElement.ownerDocument.removeEventListener(
      "pointermove",
      this._onPointerMove,
    );
    this.domElement.ownerDocument.removeEventListener(
      "pointerup",
      this._onPointerUp,
    );
    this.domElement.removeEventListener("pointercancel", this._onPointerUp);
    this.domElement.removeEventListener("wheel", this._onMouseWheel);
    this.domElement.removeEventListener("contextmenu", this._onContextMenu);
    this.domElement.style.touchAction = "";
  }
  dispose() {
    this.disconnect();
  }
  handleResize() {
    const box = this.domElement.getBoundingClientRect();
    const d = this.domElement.ownerDocument.documentElement;
    this.screen.left = box.left + window.pageXOffset - d.clientLeft;
    this.screen.top = box.top + window.pageYOffset - d.clientTop;
    this.screen.width = box.width;
    this.screen.height = box.height;
  }
  reset() {
    this.state = STATE.NONE;
    this.keyState = STATE.NONE;
    this.target.copy(this._target0);
    this.object.position.copy(this._position0);
    this.object.up.copy(this._up0);
    this.object.zoom = this._zoom0;
    this.object.updateProjectionMatrix();
    this._eye.subVectors(this.object.position, this.target);
    this.object.lookAt(this.target);
    this.dispatchEvent({ type: "change" });
    this._lastPosition.copy(this.object.position);
    this._lastUp.copy(this.object.up);
    this._lastZoom = this.object.zoom;
  }
  update() {
    this._eye.subVectors(this.object.position, this.target);
    if (!this.noRotate) {
      this._rotateCamera();
      if (this.multiTouchRoll) this._rollCamera();
    }
    if (!this.noZoom) this._zoomCamera();
    if (!this.noPan) this._panCamera();
    this.object.position.addVectors(this.target, this._eye);
    if (this.object.isPerspectiveCamera) {
      this._checkDistances();
      this.object.lookAt(this.target);
      const positionChanged =
        this._lastPosition.distanceToSquared(this.object.position) > EPS;
      const rollChanged = this._lastUp.distanceToSquared(this.object.up) > EPS;
      if (positionChanged || rollChanged) {
        this.dispatchEvent({ type: "change" });
        this._lastPosition.copy(this.object.position);
        this._lastUp.copy(this.object.up);
      }
    } else if (this.object.isOrthographicCamera) {
      this.object.lookAt(this.target);
      const positionChanged =
        this._lastPosition.distanceToSquared(this.object.position) > EPS;
      const rollChanged = this._lastUp.distanceToSquared(this.object.up) > EPS;
      const zoomChanged = this._lastZoom !== this.object.zoom;
      if (positionChanged || rollChanged || zoomChanged) {
        this.dispatchEvent({ type: "change" });
        this._lastPosition.copy(this.object.position);
        this._lastUp.copy(this.object.up);
        this._lastZoom = this.object.zoom;
      }
    } else {
      console.warn("TrackballControls: unsupported camera type.");
    }
  }
  _panCamera() {
    const change = this._panEnd.clone().sub(this._panStart);
    if (change.lengthSq()) {
      if (this.object.isOrthographicCamera) {
        const scaleX =
          (this.object.right - this.object.left) /
          this.object.zoom /
          this.domElement.clientWidth;
        const scaleY =
          (this.object.top - this.object.bottom) /
          this.object.zoom /
          this.domElement.clientWidth;
        change.x *= scaleX;
        change.y *= scaleY;
      }
      change.multiplyScalar(this._eye.length() * this.panSpeed);
      const pan = this._eye.clone().cross(this.object.up).setLength(change.x);
      pan.add(this.object.up.clone().setLength(change.y));
      this.object.position.add(pan);
      this.target.add(pan);
      if (this.staticMoving) this._panStart.copy(this._panEnd);
      else
        this._panStart.add(
          this._panEnd
            .clone()
            .sub(this._panStart)
            .multiplyScalar(this.dynamicDampingFactor),
        );
    }
  }
  _rotateCamera() {
    const moveDirection = new Vector3(
      this._moveCurr.x - this._movePrev.x,
      this._moveCurr.y - this._movePrev.y,
      0,
    );
    let angle = moveDirection.length();
    if (angle) {
      this._eye.copy(this.object.position).sub(this.target);
      const eyeDirection = this._eye.clone().normalize();
      const objectUpDirection = this.object.up.clone().normalize();
      const objectSidewaysDirection = objectUpDirection
        .clone()
        .cross(eyeDirection)
        .normalize();
      objectUpDirection.setLength(this._moveCurr.y - this._movePrev.y);
      objectSidewaysDirection.setLength(this._moveCurr.x - this._movePrev.x);
      moveDirection.copy(objectUpDirection.add(objectSidewaysDirection));
      const axis = moveDirection.clone().cross(this._eye).normalize();
      angle *= this.rotateSpeed;
      const quaternion = new Quaternion().setFromAxisAngle(axis, angle);
      this._eye.applyQuaternion(quaternion);
      this.object.up.applyQuaternion(quaternion);
      this._lastAxis.copy(axis);
      this._lastAngle = angle;
    } else if (!this.staticMoving && this._lastAngle) {
      this._lastAngle *= Math.sqrt(1 - this.dynamicDampingFactor);
      this._eye.copy(this.object.position).sub(this.target);
      const quaternion = new Quaternion().setFromAxisAngle(
        this._lastAxis,
        this._lastAngle,
      );
      this._eye.applyQuaternion(quaternion);
      this.object.up.applyQuaternion(quaternion);
    }
    this._movePrev.copy(this._moveCurr);
  }
  _rollCamera() {
    const angle = this._getTouchRollAngle();
    if (angle) this._lastRollAngle = angle * this.rollSpeed;
    else if (!this.staticMoving && this._lastRollAngle)
      this._lastRollAngle *= Math.sqrt(1 - this.dynamicDampingFactor);
    else return;
    const eyeDirection = this._eye.clone().normalize();
    const quaternion = new Quaternion().setFromAxisAngle(
      eyeDirection,
      this._lastRollAngle,
    );
    this.object.up.applyQuaternion(quaternion);
  }
  _getTouchRollAngle() {
    const first = this._pointers[0];
    const second = this._pointers[1];
    if (
      second === undefined ||
      first.pointerType !== "touch" ||
      second.pointerType !== "touch"
    ) {
      this._touchRollPointerIds = "";
      return 0;
    }
    const pointerIds = `${first.pointerId},${second.pointerId}`;
    const positionFirst = this._pointerPositions[first.pointerId];
    const positionSecond = this._pointerPositions[second.pointerId];
    const rollAngle = Math.atan2(
      positionSecond.y - positionFirst.y,
      positionSecond.x - positionFirst.x,
    );
    if (pointerIds !== this._touchRollPointerIds) {
      this._touchRollPointerIds = pointerIds;
      this._touchRollAngle = rollAngle;
      return 0;
    }
    let angle = rollAngle - this._touchRollAngle;
    this._touchRollAngle = rollAngle;
    if (angle > Math.PI) angle -= 2 * Math.PI;
    else if (angle < -Math.PI) angle += 2 * Math.PI;
    return angle;
  }
  _zoomCamera() {
    let factor;
    if (this.state === STATE.TOUCH_ZOOM_PAN) {
      factor = this._touchZoomDistanceStart / this._touchZoomDistanceEnd;
      this._touchZoomDistanceStart = this._touchZoomDistanceEnd;
      this._applyZoomFactor(factor);
    } else {
      factor = 1 + (this._zoomEnd.y - this._zoomStart.y) * this.zoomSpeed;
      if (factor !== 1 && factor > 0) this._applyZoomFactor(factor);
      if (this.staticMoving) this._zoomStart.copy(this._zoomEnd);
      else
        this._zoomStart.y +=
          (this._zoomEnd.y - this._zoomStart.y) * this.dynamicDampingFactor;
    }
  }
  _applyZoomFactor(factor) {
    if (this.object.isPerspectiveCamera) this._eye.multiplyScalar(factor);
    else if (this.object.isOrthographicCamera) {
      const zoom = Math.max(
        this.minZoom,
        Math.min(this.maxZoom, this.object.zoom / factor),
      );
      this.object.zoom = zoom;
      if (this._lastZoom !== zoom) this.object.updateProjectionMatrix();
    } else console.warn("TrackballControls: unsupported camera type");
  }
  _getMouseOnScreen(pageX, pageY) {
    return new Vector2(
      (pageX - this.screen.left) / this.screen.width,
      (pageY - this.screen.top) / this.screen.height,
    );
  }
  _getMouseOnCircle(pageX, pageY) {
    return new Vector2(
      (pageX - this.screen.width * 0.5 - this.screen.left) /
        (this.screen.width * 0.5),
      // screen.width, not screen.height, is intentional - matches three.
      (this.screen.height + 2 * (this.screen.top - pageY)) / this.screen.width,
    );
  }
  _addPointer(event) {
    this._pointers.push(event);
  }
  _removePointer(event) {
    delete this._pointerPositions[event.pointerId];
    for (let i = 0; i < this._pointers.length; i++)
      if (this._pointers[i].pointerId == event.pointerId) {
        this._pointers.splice(i, 1);
        return;
      }
  }
  _trackPointer(event) {
    let position = this._pointerPositions[event.pointerId];
    if (position === undefined) {
      position = new Vector2();
      this._pointerPositions[event.pointerId] = position;
    }
    position.set(event.pageX, event.pageY);
  }
  _getSecondPointerPosition(event) {
    const pointer =
      event.pointerId === this._pointers[0].pointerId
        ? this._pointers[1]
        : this._pointers[0];
    return this._pointerPositions[pointer.pointerId];
  }
  _checkDistances() {
    if (!this.noZoom || !this.noPan) {
      if (this._eye.lengthSq() > this.maxDistance * this.maxDistance) {
        this.object.position.addVectors(
          this.target,
          this._eye.setLength(this.maxDistance),
        );
        this._zoomStart.copy(this._zoomEnd);
      }
      if (this._eye.lengthSq() < this.minDistance * this.minDistance) {
        this.object.position.addVectors(
          this.target,
          this._eye.setLength(this.minDistance),
        );
        this._zoomStart.copy(this._zoomEnd);
      }
    }
  }
  _handlePointerDown(event) {
    if (!this.enabled) return;
    if (this._pointers.length === 0) {
      this.domElement.setPointerCapture(event.pointerId);
      this.domElement.ownerDocument.addEventListener(
        "pointermove",
        this._onPointerMove,
      );
      this.domElement.ownerDocument.addEventListener(
        "pointerup",
        this._onPointerUp,
      );
    }
    this._addPointer(event);
    if (event.pointerType === "touch") this._onTouchStart(event);
    else this._onMouseDown(event);
  }
  _handlePointerMove(event) {
    if (!this.enabled) return;
    if (event.pointerType === "touch") this._onTouchMove(event);
    else this._onMouseMove(event);
  }
  _handlePointerUp(event) {
    if (!this.enabled) return;
    if (event.pointerType === "touch") this._onTouchEnd(event);
    else this._onMouseUp();
    this._removePointer(event);
    if (this._pointers.length === 0) {
      this.domElement.releasePointerCapture(event.pointerId);
      this.domElement.ownerDocument.removeEventListener(
        "pointermove",
        this._onPointerMove,
      );
      this.domElement.ownerDocument.removeEventListener(
        "pointerup",
        this._onPointerUp,
      );
    }
  }
  _handleKeyUp() {
    if (!this.enabled) return;
    this.keyState = STATE.NONE;
    window.addEventListener("keydown", this._onKeyDown);
  }
  _handleKeyDown(event) {
    if (!this.enabled) return;
    window.removeEventListener("keydown", this._onKeyDown);
    if (this.keyState !== STATE.NONE) return;
    if (event.code === this.keys[STATE.ROTATE] && !this.noRotate)
      this.keyState = STATE.ROTATE;
    else if (event.code === this.keys[STATE.ZOOM] && !this.noZoom)
      this.keyState = STATE.ZOOM;
    else if (event.code === this.keys[STATE.PAN] && !this.noPan)
      this.keyState = STATE.PAN;
  }
  _onMouseDown(event) {
    let mouseAction;
    switch (event.button) {
      case 0:
        mouseAction = this.mouseButtons.LEFT;
        break;
      case 1:
        mouseAction = this.mouseButtons.MIDDLE;
        break;
      case 2:
        mouseAction = this.mouseButtons.RIGHT;
        break;
      default:
        mouseAction = -1;
    }
    switch (mouseAction) {
      case MOUSE.DOLLY:
        this.state = STATE.ZOOM;
        break;
      case MOUSE.ROTATE:
        this.state = STATE.ROTATE;
        break;
      case MOUSE.PAN:
        this.state = STATE.PAN;
        break;
      default:
        this.state = STATE.NONE;
    }
    const state = this.keyState !== STATE.NONE ? this.keyState : this.state;
    if (state === STATE.ROTATE && !this.noRotate) {
      this._moveCurr.copy(this._getMouseOnCircle(event.pageX, event.pageY));
      this._movePrev.copy(this._moveCurr);
    } else if (state === STATE.ZOOM && !this.noZoom) {
      this._zoomStart.copy(this._getMouseOnScreen(event.pageX, event.pageY));
      this._zoomEnd.copy(this._zoomStart);
    } else if (state === STATE.PAN && !this.noPan) {
      this._panStart.copy(this._getMouseOnScreen(event.pageX, event.pageY));
      this._panEnd.copy(this._panStart);
    }
    this.dispatchEvent({ type: "start" });
  }
  _onMouseMove(event) {
    const state = this.keyState !== STATE.NONE ? this.keyState : this.state;
    if (state === STATE.ROTATE && !this.noRotate)
      this._moveCurr.copy(this._getMouseOnCircle(event.pageX, event.pageY));
    else if (state === STATE.ZOOM && !this.noZoom)
      this._zoomEnd.copy(this._getMouseOnScreen(event.pageX, event.pageY));
    else if (state === STATE.PAN && !this.noPan)
      this._panEnd.copy(this._getMouseOnScreen(event.pageX, event.pageY));
  }
  _onMouseUp() {
    this.state = STATE.NONE;
    this.dispatchEvent({ type: "end" });
  }
  _handleMouseWheel(event) {
    if (!this.enabled || this.noZoom) return;
    event.preventDefault();
    if (event.deltaMode === 2) this._zoomStart.y -= event.deltaY * 0.025;
    else if (event.deltaMode === 1) this._zoomStart.y -= event.deltaY * 0.01;
    else this._zoomStart.y -= event.deltaY * 0.00025;
    this.dispatchEvent({ type: "start" });
    this.dispatchEvent({ type: "end" });
  }
  _onTouchStart(event) {
    this._trackPointer(event);
    if (this._pointers.length === 1) {
      this.state = STATE.TOUCH_ROTATE;
      this._moveCurr.copy(
        this._getMouseOnCircle(
          this._pointers[0].pageX,
          this._pointers[0].pageY,
        ),
      );
      this._movePrev.copy(this._moveCurr);
    } else {
      this.state = STATE.TOUCH_ZOOM_PAN;
      const position = this._getSecondPointerPosition(event);
      const dx = event.pageX - position.x;
      const dy = event.pageY - position.y;
      this._touchZoomDistanceEnd = this._touchZoomDistanceStart = Math.sqrt(
        dx * dx + dy * dy,
      );
      const x = (event.pageX + position.x) / 2;
      const y = (event.pageY + position.y) / 2;
      this._panStart.copy(this._getMouseOnScreen(x, y));
      this._panEnd.copy(this._panStart);
    }
    this.dispatchEvent({ type: "start" });
  }
  _onTouchMove(event) {
    this._trackPointer(event);
    if (this._pointers.length === 1)
      this._moveCurr.copy(this._getMouseOnCircle(event.pageX, event.pageY));
    else {
      const position = this._getSecondPointerPosition(event);
      const dx = event.pageX - position.x;
      const dy = event.pageY - position.y;
      this._touchZoomDistanceEnd = Math.sqrt(dx * dx + dy * dy);
      const x = (event.pageX + position.x) / 2;
      const y = (event.pageY + position.y) / 2;
      this._panEnd.copy(this._getMouseOnScreen(x, y));
    }
  }
  _onTouchEnd(event) {
    if (this._pointers.length === 0) this.state = STATE.NONE;
    else if (this._pointers.length === 1) {
      this.state = STATE.TOUCH_ROTATE;
      this._moveCurr.copy(this._getMouseOnCircle(event.pageX, event.pageY));
      this._movePrev.copy(this._moveCurr);
    } else if (this._pointers.length === 2) {
      this.state = STATE.TOUCH_ZOOM_PAN;
      for (const pointer of this._pointers)
        if (pointer.pointerId !== event.pointerId) {
          const position = this._pointerPositions[pointer.pointerId];
          this._moveCurr.copy(this._getMouseOnCircle(position.x, position.y));
          this._movePrev.copy(this._moveCurr);
          break;
        }
    }
    this.dispatchEvent({ type: "end" });
  }
}
