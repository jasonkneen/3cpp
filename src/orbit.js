import { Vector2, Vector3, Quaternion, Plane } from "./math.js";
import { Ray, Spherical } from "./spatial.js";
import { MOUSE, TOUCH } from "./constants.js";
import { Controls } from "./controls.js";

// Y-up (or camera.up-up) perspective/orthographic orbit, ported from three's
// examples/jsm/controls/OrbitControls.js so every number and event matches:
// spherical coordinates around `target`, optional damping, keyboard, mouse
// and one/two-finger touch. `_quat` rotates the camera-to-target offset into
// "up is +Y" space once at construction, so camera.up need not be +Y.
const STATE = {
  NONE: -1,
  ROTATE: 0,
  DOLLY: 1,
  PAN: 2,
  TOUCH_ROTATE: 3,
  TOUCH_PAN: 4,
  TOUCH_DOLLY_PAN: 5,
  TOUCH_DOLLY_ROTATE: 6,
};
const EPS = 0.000001;
const TWO_PI = 2 * Math.PI;
// Above this tilt from the horizon, zoomToCursor's plane intersection blows
// up; three just keeps looking at the old target instead.
const TILT_LIMIT = Math.cos((70 * Math.PI) / 180);

export class OrbitControls extends Controls {
  target = new Vector3();
  cursor = new Vector3();
  minDistance = 0;
  maxDistance = Infinity;
  minZoom = 0;
  maxZoom = Infinity;
  minTargetRadius = 0;
  maxTargetRadius = Infinity;
  minPolarAngle = 0;
  maxPolarAngle = Math.PI;
  minAzimuthAngle = -Infinity;
  maxAzimuthAngle = Infinity;
  enableDamping = false;
  dampingFactor = 0.05;
  enableZoom = true;
  zoomSpeed = 1;
  enableRotate = true;
  rotateSpeed = 1;
  keyRotateSpeed = 1;
  enablePan = true;
  panSpeed = 1;
  screenSpacePanning = true;
  keyPanSpeed = 7;
  zoomToCursor = false;
  autoRotate = false;
  autoRotateSpeed = 2;
  keys = {
    LEFT: "ArrowLeft",
    UP: "ArrowUp",
    RIGHT: "ArrowRight",
    BOTTOM: "ArrowDown",
  };
  mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
  touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
  constructor(object, domElement = null) {
    super(object, domElement);
    this.state = STATE.NONE;
    this.target0 = this.target.clone();
    this.position0 = object.position.clone();
    this.zoom0 = object.zoom;
    this._domElementKeyEvents = null;
    this._lastPosition = new Vector3();
    this._lastQuaternion = new Quaternion();
    this._lastTargetPosition = new Vector3();
    // So camera.up is the orbit's pole, whatever it is.
    this._quat = new Quaternion().setFromUnitVectors(
      object.up,
      new Vector3(0, 1, 0),
    );
    this._quatInverse = this._quat.clone().invert();
    this._spherical = new Spherical();
    this._sphericalDelta = new Spherical();
    this._scale = 1;
    this._panOffset = new Vector3();
    this._rotateStart = new Vector2();
    this._rotateEnd = new Vector2();
    this._rotateDelta = new Vector2();
    this._panStart = new Vector2();
    this._panEnd = new Vector2();
    this._panDelta = new Vector2();
    this._dollyStart = new Vector2();
    this._dollyEnd = new Vector2();
    this._dollyDelta = new Vector2();
    this._dollyDirection = new Vector3();
    this._mouse = new Vector2();
    this._performCursorZoom = false;
    this._pointers = [];
    this._pointerPositions = {};
    this._controlActive = false;
    if (domElement) this.connect(domElement);
    this.update();
  }
  connect(element) {
    super.connect(element);
    this._onPointerDown = (e) => this._handlePointerDown(e);
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onPointerUp = (e) => this._handlePointerUp(e);
    this._onContextMenu = (e) => {
      if (this.enabled) e.preventDefault();
    };
    this._onMouseWheel = (e) => this._onWheel(e);
    this._onKeyDown = (e) => this._handleKeyDown(e);
    this._interceptControlDown = (e) => {
      if (e.key === "Control") {
        this._controlActive = true;
        element.ownerDocument.addEventListener(
          "keyup",
          this._interceptControlUp,
          {
            passive: true,
            capture: true,
          },
        );
      }
    };
    this._interceptControlUp = (e) => {
      if (e.key === "Control") {
        this._controlActive = false;
        element.ownerDocument.removeEventListener(
          "keyup",
          this._interceptControlUp,
          {
            capture: true,
          },
        );
      }
    };
    element.addEventListener("pointerdown", this._onPointerDown);
    element.addEventListener("pointercancel", this._onPointerUp);
    element.addEventListener("contextmenu", this._onContextMenu);
    element.addEventListener("wheel", this._onMouseWheel, { passive: false });
    element.ownerDocument.addEventListener(
      "keydown",
      this._interceptControlDown,
      {
        passive: true,
        capture: true,
      },
    );
    this._touchAction = element.style.touchAction;
    element.style.touchAction = "none";
  }
  disconnect() {
    this.state = STATE.NONE;
    if (!this.domElement) return;
    const element = this.domElement;
    element.removeEventListener("pointerdown", this._onPointerDown);
    element.ownerDocument.removeEventListener(
      "pointermove",
      this._onPointerMove,
    );
    element.ownerDocument.removeEventListener("pointerup", this._onPointerUp);
    element.removeEventListener("pointercancel", this._onPointerUp);
    element.removeEventListener("wheel", this._onMouseWheel);
    element.removeEventListener("contextmenu", this._onContextMenu);
    this.stopListenToKeyEvents();
    element.ownerDocument.removeEventListener(
      "keydown",
      this._interceptControlDown,
      {
        capture: true,
      },
    );
    element.ownerDocument.removeEventListener(
      "keyup",
      this._interceptControlUp,
      {
        capture: true,
      },
    );
    this._controlActive = false;
    this._pointers.length = 0;
    this._pointerPositions = {};
    element.style.touchAction = this._touchAction ?? "";
    if (this._cursorStyle === "grab") element.style.cursor = "";
  }
  // Set to "grab" for a hand cursor while idle, "grabbing" while dragging.
  set cursorStyle(type) {
    this._cursorStyle = type;
    this.domElement.style.cursor = type === "grab" ? "grab" : "";
  }
  get cursorStyle() {
    return this._cursorStyle ?? "";
  }
  getPolarAngle() {
    return this._spherical.phi;
  }
  getAzimuthalAngle() {
    return this._spherical.theta;
  }
  getDistance() {
    return this.object.position.distanceTo(this.target);
  }
  listenToKeyEvents(domElement) {
    domElement.addEventListener("keydown", this._onKeyDown);
    this._domElementKeyEvents = domElement;
  }
  stopListenToKeyEvents() {
    if (this._domElementKeyEvents !== null) {
      this._domElementKeyEvents.removeEventListener("keydown", this._onKeyDown);
      this._domElementKeyEvents = null;
    }
  }
  saveState() {
    this.target0.copy(this.target);
    this.position0.copy(this.object.position);
    this.zoom0 = this.object.zoom;
  }
  reset() {
    this.target.copy(this.target0);
    this.object.position.copy(this.position0);
    this.object.zoom = this.zoom0;
    this._sphericalDelta.set(0, 0, 0);
    this._panOffset.set(0, 0, 0);
    this.object.updateProjectionMatrix();
    this.dispatchEvent({ type: "change" });
    this.update();
    this.state = STATE.NONE;
  }
  pan(deltaX, deltaY) {
    this._pan(deltaX, deltaY);
    this.update();
  }
  dollyIn(dollyScale) {
    this._dollyIn(dollyScale);
    this.update();
  }
  dollyOut(dollyScale) {
    this._dollyOut(dollyScale);
    this.update();
  }
  rotateLeft(angle) {
    this._rotateLeft(angle);
    this.update();
  }
  rotateUp(angle) {
    this._rotateUp(angle);
    this.update();
  }
  update(deltaTime = null) {
    const v = this.object.position
      .clone()
      .sub(this.target)
      .applyQuaternion(this._quat);
    this._spherical.setFromVector3(v);
    if (this.autoRotate && this.state === STATE.NONE)
      this._rotateLeft(this._getAutoRotationAngle(deltaTime));
    if (this.enableDamping) {
      this._spherical.theta += this._sphericalDelta.theta * this.dampingFactor;
      this._spherical.phi += this._sphericalDelta.phi * this.dampingFactor;
    } else {
      this._spherical.theta += this._sphericalDelta.theta;
      this._spherical.phi += this._sphericalDelta.phi;
    }
    let min = this.minAzimuthAngle,
      max = this.maxAzimuthAngle;
    if (isFinite(min) && isFinite(max)) {
      if (min < -Math.PI) min += TWO_PI;
      else if (min > Math.PI) min -= TWO_PI;
      if (max < -Math.PI) max += TWO_PI;
      else if (max > Math.PI) max -= TWO_PI;
      this._spherical.theta =
        min <= max
          ? Math.max(min, Math.min(max, this._spherical.theta))
          : this._spherical.theta > (min + max) / 2
            ? Math.max(min, this._spherical.theta)
            : Math.min(max, this._spherical.theta);
    }
    this._spherical.phi = Math.max(
      this.minPolarAngle,
      Math.min(this.maxPolarAngle, this._spherical.phi),
    );
    this._spherical.makeSafe();
    if (this.enableDamping)
      this.target.addScaledVector(this._panOffset, this.dampingFactor);
    else this.target.add(this._panOffset);
    this.target.sub(this.cursor);
    this.target.clampLength(this.minTargetRadius, this.maxTargetRadius);
    this.target.add(this.cursor);
    let zoomChanged = false;
    if (
      (this.zoomToCursor && this._performCursorZoom) ||
      this.object.isOrthographicCamera
    ) {
      this._spherical.radius = this._clampDistance(this._spherical.radius);
    } else {
      const prevRadius = this._spherical.radius;
      this._spherical.radius = this._clampDistance(
        this._spherical.radius * this._scale,
      );
      zoomChanged = prevRadius !== this._spherical.radius;
    }
    const offset = new Vector3()
      .setFromSpherical(this._spherical)
      .applyQuaternion(this._quatInverse);
    this.object.position.copy(this.target).add(offset);
    this.object.lookAt(this.target);
    if (this.enableDamping) {
      this._sphericalDelta.theta *= 1 - this.dampingFactor;
      this._sphericalDelta.phi *= 1 - this.dampingFactor;
      this._panOffset.multiplyScalar(1 - this.dampingFactor);
    } else {
      this._sphericalDelta.set(0, 0, 0);
      this._panOffset.set(0, 0, 0);
    }
    if (this.zoomToCursor && this._performCursorZoom)
      zoomChanged = this._applyCursorZoom(offset, zoomChanged);
    else if (this.object.isOrthographicCamera) {
      const prevZoom = this.object.zoom;
      this.object.zoom = Math.max(
        this.minZoom,
        Math.min(this.maxZoom, this.object.zoom / this._scale),
      );
      if (prevZoom !== this.object.zoom) {
        this.object.updateProjectionMatrix();
        zoomChanged = true;
      }
    }
    this._scale = 1;
    this._performCursorZoom = false;
    // Same small-angle test as three: cos(x/2) = 1 - x^2/8 near zero.
    if (
      zoomChanged ||
      this._lastPosition.distanceToSquared(this.object.position) > EPS ||
      8 * (1 - this._lastQuaternion.dot(this.object.quaternion)) > EPS ||
      this._lastTargetPosition.distanceToSquared(this.target) > EPS
    ) {
      this.dispatchEvent({ type: "change" });
      this._lastPosition.copy(this.object.position);
      this._lastQuaternion.copy(this.object.quaternion);
      this._lastTargetPosition.copy(this.target);
      return true;
    }
    return false;
  }
  // Moves the camera along the cursor ray for a perspective camera, or
  // keeps the cursor under the pointer for an orthographic one, then
  // re-derives the target so the next update()'s spherical stays correct.
  _applyCursorZoom(offset, zoomChanged) {
    let newRadius = null;
    if (this.object.isPerspectiveCamera) {
      const prevRadius = offset.length();
      newRadius = this._clampDistance(prevRadius * this._scale);
      const radiusDelta = prevRadius - newRadius;
      this.object.position.addScaledVector(this._dollyDirection, radiusDelta);
      this.object.updateMatrixWorld();
      zoomChanged = !!radiusDelta;
    } else if (this.object.isOrthographicCamera) {
      const mouseBefore = new Vector3(
        this._mouse.x,
        this._mouse.y,
        0,
      ).unproject(this.object);
      const prevZoom = this.object.zoom;
      this.object.zoom = Math.max(
        this.minZoom,
        Math.min(this.maxZoom, this.object.zoom / this._scale),
      );
      this.object.updateProjectionMatrix();
      zoomChanged = prevZoom !== this.object.zoom;
      const mouseAfter = new Vector3(this._mouse.x, this._mouse.y, 0).unproject(
        this.object,
      );
      this.object.position.sub(mouseAfter).add(mouseBefore);
      this.object.updateMatrixWorld();
      newRadius = offset.length();
    }
    if (newRadius === null) return zoomChanged;
    if (this.screenSpacePanning) {
      this.target
        .set(0, 0, -1)
        .transformDirection(this.object.matrix)
        .multiplyScalar(newRadius)
        .add(this.object.position);
    } else {
      const ray = new Ray(
        this.object.position.clone(),
        new Vector3(0, 0, -1).transformDirection(this.object.matrix),
      );
      // Past ~20 degrees above the horizon the plane intersection diverges;
      // three keeps looking at the old target instead of chasing it to infinity.
      if (Math.abs(this.object.up.dot(ray.direction)) < TILT_LIMIT) {
        this.object.lookAt(this.target);
      } else {
        const plane = new Plane().setFromNormalAndCoplanarPoint(
          this.object.up,
          this.target,
        );
        ray.intersectPlane(plane, this.target);
      }
    }
    return zoomChanged;
  }
  _getAutoRotationAngle(deltaTime) {
    return deltaTime !== null
      ? (TWO_PI / 60) * this.autoRotateSpeed * deltaTime
      : (TWO_PI / 60 / 60) * this.autoRotateSpeed;
  }
  _getZoomScale(delta) {
    return Math.pow(0.95, this.zoomSpeed * Math.abs(delta * 0.01));
  }
  _rotateLeft(angle) {
    this._sphericalDelta.theta -= angle;
  }
  _rotateUp(angle) {
    this._sphericalDelta.phi -= angle;
  }
  _panLeft(distance, objectMatrix) {
    const v = new Vector3()
      .setFromMatrixColumn(objectMatrix, 0)
      .multiplyScalar(-distance);
    this._panOffset.add(v);
  }
  _panUp(distance, objectMatrix) {
    const v = this.screenSpacePanning
      ? new Vector3().setFromMatrixColumn(objectMatrix, 1)
      : new Vector3()
          .setFromMatrixColumn(objectMatrix, 0)
          .cross(this.object.up)
          .negate();
    this._panOffset.add(v.multiplyScalar(distance));
  }
  // deltaX/deltaY are in pixels; right and down are positive.
  _pan(deltaX, deltaY) {
    const element = this.domElement;
    if (this.object.isPerspectiveCamera) {
      let targetDistance = this.object.position.distanceTo(this.target);
      targetDistance *= Math.tan(((this.object.fov / 2) * Math.PI) / 180);
      this._panLeft(
        (2 * deltaX * targetDistance) / element.clientHeight,
        this.object.matrix,
      );
      this._panUp(
        (2 * deltaY * targetDistance) / element.clientHeight,
        this.object.matrix,
      );
    } else if (this.object.isOrthographicCamera) {
      this._panLeft(
        (deltaX * (this.object.right - this.object.left)) /
          this.object.zoom /
          element.clientWidth,
        this.object.matrix,
      );
      this._panUp(
        (deltaY * (this.object.top - this.object.bottom)) /
          this.object.zoom /
          element.clientHeight,
        this.object.matrix,
      );
    }
  }
  _dollyOut(dollyScale) {
    this._scale /= dollyScale;
  }
  _dollyIn(dollyScale) {
    this._scale *= dollyScale;
  }
  _updateZoomParameters(x, y) {
    if (!this.zoomToCursor) return;
    this._performCursorZoom = true;
    const rect = this.domElement.getBoundingClientRect();
    this._mouse.set(
      ((x - rect.left) / rect.width) * 2 - 1,
      -((y - rect.top) / rect.height) * 2 + 1,
    );
    this._dollyDirection
      .set(this._mouse.x, this._mouse.y, 1)
      .unproject(this.object)
      .sub(this.object.position)
      .normalize();
  }
  _clampDistance(dist) {
    return Math.max(this.minDistance, Math.min(this.maxDistance, dist));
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
    if (this._isTrackingPointer(event)) return;
    this._pointers.push(event.pointerId);
    if (event.pointerType === "touch") this._onTouchStart(event);
    else this._onMouseDown(event);
    if (this._cursorStyle === "grab") this.domElement.style.cursor = "grabbing";
  }
  _handlePointerMove(event) {
    if (!this.enabled) return;
    if (event.pointerType === "touch") this._onTouchMove(event);
    else this._onMouseMove(event);
  }
  _handlePointerUp(event) {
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
      this.dispatchEvent({ type: "end" });
      this.state = STATE.NONE;
      if (this._cursorStyle === "grab") this.domElement.style.cursor = "grab";
    } else if (this._pointers.length === 1) {
      const id = this._pointers[0];
      const p = this._pointerPositions[id];
      this._onTouchStart({ pointerId: id, pageX: p.x, pageY: p.y });
    }
  }
  _onMouseDown(event) {
    let action;
    switch (event.button) {
      case 0:
        action = this.mouseButtons.LEFT;
        break;
      case 1:
        action = this.mouseButtons.MIDDLE;
        break;
      case 2:
        action = this.mouseButtons.RIGHT;
        break;
      default:
        action = -1;
    }
    const modified = event.ctrlKey || event.metaKey || event.shiftKey;
    if (action === MOUSE.DOLLY) {
      if (!this.enableZoom) return;
      this._updateZoomParameters(event.clientX, event.clientY);
      this._dollyStart.set(event.clientX, event.clientY);
      this.state = STATE.DOLLY;
    } else if (action === MOUSE.ROTATE) {
      if (modified) {
        if (!this.enablePan) return;
        this._handleMouseDownPan(event);
        this.state = STATE.PAN;
      } else {
        if (!this.enableRotate) return;
        this._rotateStart.set(event.clientX, event.clientY);
        this.state = STATE.ROTATE;
      }
    } else if (action === MOUSE.PAN) {
      if (modified) {
        if (!this.enableRotate) return;
        this._rotateStart.set(event.clientX, event.clientY);
        this.state = STATE.ROTATE;
      } else {
        if (!this.enablePan) return;
        this._handleMouseDownPan(event);
        this.state = STATE.PAN;
      }
    } else {
      this.state = STATE.NONE;
    }
    if (this.state !== STATE.NONE) this.dispatchEvent({ type: "start" });
  }
  // Overridden by MapControls to raycast onto the ground plane instead.
  _handleMouseDownPan(event) {
    this._panStart.set(event.clientX, event.clientY);
  }
  _onMouseMove(event) {
    const element = this.domElement;
    if (this.state === STATE.ROTATE) {
      if (!this.enableRotate) return;
      this._rotateEnd.set(event.clientX, event.clientY);
      this._rotateDelta
        .subVectors(this._rotateEnd, this._rotateStart)
        .multiplyScalar(this.rotateSpeed);
      this._rotateLeft((TWO_PI * this._rotateDelta.x) / element.clientHeight);
      this._rotateUp((TWO_PI * this._rotateDelta.y) / element.clientHeight);
      this._rotateStart.copy(this._rotateEnd);
      this.update();
    } else if (this.state === STATE.DOLLY) {
      if (!this.enableZoom) return;
      this._dollyEnd.set(event.clientX, event.clientY);
      this._dollyDelta.subVectors(this._dollyEnd, this._dollyStart);
      if (this._dollyDelta.y > 0)
        this._dollyOut(this._getZoomScale(this._dollyDelta.y));
      else if (this._dollyDelta.y < 0)
        this._dollyIn(this._getZoomScale(this._dollyDelta.y));
      this._dollyStart.copy(this._dollyEnd);
      if (this.zoomToCursor) {
        this._performCursorZoom = true;
        this._dollyDirection
          .set(this._mouse.x, this._mouse.y, 1)
          .unproject(this.object)
          .sub(this.object.position)
          .normalize();
      }
      this.update();
    } else if (this.state === STATE.PAN) {
      if (!this.enablePan) return;
      this._handleMouseMovePan(event);
    }
  }
  // Overridden by MapControls to raycast onto the ground plane instead.
  _handleMouseMovePan(event) {
    this._panEnd.set(event.clientX, event.clientY);
    this._panDelta
      .subVectors(this._panEnd, this._panStart)
      .multiplyScalar(this.panSpeed);
    this._pan(this._panDelta.x, this._panDelta.y);
    this._panStart.copy(this._panEnd);
    this.update();
  }
  _onWheel(event) {
    if (!this.enabled || !this.enableZoom || this.state !== STATE.NONE) return;
    event.preventDefault();
    this.dispatchEvent({ type: "start" });
    const scaled = this._scaledWheelDelta(event);
    this._updateZoomParameters(event.clientX, event.clientY);
    if (scaled < 0) this._dollyIn(this._getZoomScale(scaled));
    else if (scaled > 0) this._dollyOut(this._getZoomScale(scaled));
    this.update();
    this.dispatchEvent({ type: "end" });
  }
  // Lines and pages don't move pixels like a trackpad does; pinch-to-zoom
  // arrives as a wheel event with ctrlKey set, so scale that up too.
  _scaledWheelDelta(event) {
    let delta = event.deltaY;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= 100;
    if (event.ctrlKey && !this._controlActive) delta *= 10;
    return delta;
  }
  _handleKeyDown(event) {
    let needsUpdate = false;
    const modified = event.ctrlKey || event.metaKey || event.shiftKey;
    const h = this.domElement.clientHeight;
    switch (event.code) {
      case this.keys.UP:
        if (modified) {
          if (this.enableRotate)
            this._rotateUp((TWO_PI * this.keyRotateSpeed) / h);
        } else if (this.enablePan) this._pan(0, this.keyPanSpeed);
        needsUpdate = true;
        break;
      case this.keys.BOTTOM:
        if (modified) {
          if (this.enableRotate)
            this._rotateUp((-TWO_PI * this.keyRotateSpeed) / h);
        } else if (this.enablePan) this._pan(0, -this.keyPanSpeed);
        needsUpdate = true;
        break;
      case this.keys.LEFT:
        if (modified) {
          if (this.enableRotate)
            this._rotateLeft((TWO_PI * this.keyRotateSpeed) / h);
        } else if (this.enablePan) this._pan(this.keyPanSpeed, 0);
        needsUpdate = true;
        break;
      case this.keys.RIGHT:
        if (modified) {
          if (this.enableRotate)
            this._rotateLeft((-TWO_PI * this.keyRotateSpeed) / h);
        } else if (this.enablePan) this._pan(-this.keyPanSpeed, 0);
        needsUpdate = true;
        break;
    }
    if (needsUpdate) {
      event.preventDefault();
      this.update();
    }
  }
  _handleTouchStartRotate(event) {
    this._rotateStart.copy(this._touchCentroid(event, this._rotateStart));
  }
  _handleTouchStartPan(event) {
    this._panStart.copy(this._touchCentroid(event, this._panStart));
  }
  _handleTouchStartDolly(event) {
    const p = this._getSecondPointerPosition(event);
    this._dollyStart.set(0, Math.hypot(event.pageX - p.x, event.pageY - p.y));
  }
  _onTouchStart(event) {
    this._trackPointer(event);
    if (this._pointers.length === 1) {
      if (this.touches.ONE === TOUCH.ROTATE) {
        if (!this.enableRotate) this.state = STATE.NONE;
        else {
          this._handleTouchStartRotate(event);
          this.state = STATE.TOUCH_ROTATE;
        }
      } else if (this.touches.ONE === TOUCH.PAN) {
        if (!this.enablePan) this.state = STATE.NONE;
        else {
          this._handleTouchStartPan(event);
          this.state = STATE.TOUCH_PAN;
        }
      } else this.state = STATE.NONE;
    } else if (this._pointers.length === 2) {
      if (this.touches.TWO === TOUCH.DOLLY_PAN) {
        if (!this.enableZoom && !this.enablePan) return;
        if (this.enableZoom) this._handleTouchStartDolly(event);
        if (this.enablePan) this._handleTouchStartPan(event);
        this.state = STATE.TOUCH_DOLLY_PAN;
      } else if (this.touches.TWO === TOUCH.DOLLY_ROTATE) {
        if (!this.enableZoom && !this.enableRotate) return;
        if (this.enableZoom) this._handleTouchStartDolly(event);
        if (this.enableRotate) this._handleTouchStartRotate(event);
        this.state = STATE.TOUCH_DOLLY_ROTATE;
      } else this.state = STATE.NONE;
    } else this.state = STATE.NONE;
    if (this.state !== STATE.NONE) this.dispatchEvent({ type: "start" });
  }
  _onTouchMove(event) {
    this._trackPointer(event);
    if (this.state === STATE.TOUCH_ROTATE) {
      if (!this.enableRotate) return;
      this._rotateEnd.copy(this._touchCentroid(event, this._rotateEnd));
      this._rotateDelta
        .subVectors(this._rotateEnd, this._rotateStart)
        .multiplyScalar(this.rotateSpeed);
      const h = this.domElement.clientHeight;
      this._rotateLeft((TWO_PI * this._rotateDelta.x) / h);
      this._rotateUp((TWO_PI * this._rotateDelta.y) / h);
      this._rotateStart.copy(this._rotateEnd);
      this.update();
    } else if (this.state === STATE.TOUCH_PAN) {
      if (!this.enablePan) return;
      this._panEnd.copy(this._touchCentroid(event, this._panEnd));
      this._panDelta
        .subVectors(this._panEnd, this._panStart)
        .multiplyScalar(this.panSpeed);
      this._pan(this._panDelta.x, this._panDelta.y);
      this._panStart.copy(this._panEnd);
      this.update();
    } else if (
      this.state === STATE.TOUCH_DOLLY_PAN ||
      this.state === STATE.TOUCH_DOLLY_ROTATE
    ) {
      const wantDolly = this.enableZoom;
      const wantOther =
        this.state === STATE.TOUCH_DOLLY_PAN
          ? this.enablePan
          : this.enableRotate;
      if (!wantDolly && !wantOther) return;
      if (wantDolly) this._touchDolly(event);
      if (this.state === STATE.TOUCH_DOLLY_PAN) {
        if (this.enablePan) {
          this._panEnd.copy(this._touchCentroid(event, this._panEnd));
          this._panDelta
            .subVectors(this._panEnd, this._panStart)
            .multiplyScalar(this.panSpeed);
          this._pan(this._panDelta.x, this._panDelta.y);
          this._panStart.copy(this._panEnd);
        }
      } else if (this.enableRotate) {
        this._rotateEnd.copy(this._touchCentroid(event, this._rotateEnd));
        this._rotateDelta
          .subVectors(this._rotateEnd, this._rotateStart)
          .multiplyScalar(this.rotateSpeed);
        const h = this.domElement.clientHeight;
        this._rotateLeft((TWO_PI * this._rotateDelta.x) / h);
        this._rotateUp((TWO_PI * this._rotateDelta.y) / h);
        this._rotateStart.copy(this._rotateEnd);
      }
      this.update();
    } else this.state = STATE.NONE;
  }
  _touchDolly(event) {
    const p = this._getSecondPointerPosition(event);
    const distance = Math.hypot(event.pageX - p.x, event.pageY - p.y);
    this._dollyEnd.set(0, distance);
    this._dollyDelta.set(
      0,
      Math.pow(this._dollyEnd.y / this._dollyStart.y, this.zoomSpeed),
    );
    this._dollyOut(this._dollyDelta.y);
    this._dollyStart.copy(this._dollyEnd);
    this._updateZoomParameters(
      (event.pageX + p.x) * 0.5,
      (event.pageY + p.y) * 0.5,
    );
  }
  _touchCentroid(event, out) {
    if (this._pointers.length === 1) return out.set(event.pageX, event.pageY);
    const p = this._getSecondPointerPosition(event);
    return out.set(0.5 * (event.pageX + p.x), 0.5 * (event.pageY + p.y));
  }
  _removePointer(event) {
    delete this._pointerPositions[event.pointerId];
    const i = this._pointers.indexOf(event.pointerId);
    if (i >= 0) this._pointers.splice(i, 1);
  }
  _isTrackingPointer(event) {
    return this._pointers.includes(event.pointerId);
  }
  _trackPointer(event) {
    (this._pointerPositions[event.pointerId] ??= new Vector2()).set(
      event.pageX,
      event.pageY,
    );
  }
  _getSecondPointerPosition(event) {
    const id =
      event.pointerId === this._pointers[0]
        ? this._pointers[1]
        : this._pointers[0];
    return this._pointerPositions[id];
  }
}
