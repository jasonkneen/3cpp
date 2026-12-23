import { Vector2, Vector3, Matrix4 } from "./math.js";
import { Plane, Raycaster } from "./spatial.js";
import { MOUSE, TOUCH } from "./constants.js";
import { Controls } from "./controls.js";

// Drags objects on a plane facing the camera, ported from three's
// examples/jsm/controls/DragControls.js: dragstart/drag/dragend/hoveron/
// hoveroff events, plus a second "rotate" mode (right mouse button, or
// configured through mouseButtons/touches) that spins the picked object
// around the camera's screen-space up/right axes instead of panning it.
const STATE = { NONE: -1, PAN: 0, ROTATE: 1 };

export class DragControls extends Controls {
  recursive = true;
  transformGroup = false;
  rotateSpeed = 1;
  mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
  touches = { ONE: TOUCH.PAN };
  state = STATE.NONE;
  constructor(objects, camera, domElement = null) {
    super(camera, domElement);
    this.objects = objects;
    this.raycaster = new Raycaster();
    this._plane = new Plane();
    this._pointer = new Vector2();
    this._previousPointer = new Vector2();
    this._diff = new Vector2();
    this._offset = new Vector3();
    this._intersection = new Vector3();
    this._worldPosition = new Vector3();
    this._inverseMatrix = new Matrix4();
    this._up = new Vector3();
    this._right = new Vector3();
    this._selected = null;
    this._hovered = null;
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onPointerDown = (e) => this._handlePointerDown(e);
    this._onPointerCancel = () => this._handlePointerCancel();
    this._onContextMenu = (e) => this.enabled && e.preventDefault();
    if (domElement !== null) this.connect(domElement);
  }
  connect(element) {
    super.connect(element);
    this.domElement.addEventListener("pointermove", this._onPointerMove);
    this.domElement.addEventListener("pointerdown", this._onPointerDown);
    this.domElement.addEventListener("pointerup", this._onPointerCancel);
    this.domElement.addEventListener("pointerleave", this._onPointerCancel);
    this.domElement.addEventListener("contextmenu", this._onContextMenu);
    this.domElement.style.touchAction = "none";
  }
  disconnect() {
    this.domElement.removeEventListener("pointermove", this._onPointerMove);
    this.domElement.removeEventListener("pointerdown", this._onPointerDown);
    this.domElement.removeEventListener("pointerup", this._onPointerCancel);
    this.domElement.removeEventListener("pointerleave", this._onPointerCancel);
    this.domElement.removeEventListener("contextmenu", this._onContextMenu);
    this.domElement.style.touchAction = "";
    this.domElement.style.cursor = "";
  }
  dispose() {
    this.disconnect();
  }
  getObjects() {
    return this.objects;
  }
  _findGroup(object, group = null) {
    if (object.isGroup) group = object;
    if (object.parent === null) return group;
    return this._findGroup(object.parent, group);
  }
  _updatePointer(event) {
    const rect = this.domElement.getBoundingClientRect();
    this._pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this._pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }
  _updateState(event) {
    let action;
    if (event.pointerType === "touch") action = this.touches.ONE;
    else
      action =
        {
          0: this.mouseButtons.LEFT,
          1: this.mouseButtons.MIDDLE,
          2: this.mouseButtons.RIGHT,
        }[event.button] ?? null;
    if (action === MOUSE.PAN || action === TOUCH.PAN) this.state = STATE.PAN;
    else if (action === MOUSE.ROTATE || action === TOUCH.ROTATE)
      this.state = STATE.ROTATE;
    else this.state = STATE.NONE;
  }
  _handlePointerDown(event) {
    const camera = this.object;
    const domElement = this.domElement;
    const raycaster = this.raycaster;
    if (!this.enabled) return;
    this._updatePointer(event);
    this._updateState(event);
    raycaster.setFromCamera(this._pointer, camera);
    const intersections = raycaster.intersectObjects(
      this.objects,
      this.recursive,
    );
    if (intersections.length > 0) {
      this._selected = this.transformGroup
        ? this._findGroup(intersections[0].object)
        : intersections[0].object;
      this._plane.setFromNormalAndCoplanarPoint(
        camera.getWorldDirection(this._plane.normal),
        this._worldPosition.setFromMatrixPosition(this._selected.matrixWorld),
      );
      if (raycaster.ray.intersectPlane(this._plane, this._intersection)) {
        if (this.state === STATE.PAN) {
          this._inverseMatrix.copy(this._selected.parent.matrixWorld).invert();
          this._offset
            .copy(this._intersection)
            .sub(
              this._worldPosition.setFromMatrixPosition(
                this._selected.matrixWorld,
              ),
            );
          domElement.style.cursor = "move";
          this.dispatchEvent({ type: "dragstart", object: this._selected });
        } else if (this.state === STATE.ROTATE) {
          // Only supports a Y+ up world, same as three.
          this._up.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
          this._right
            .set(1, 0, 0)
            .applyQuaternion(camera.quaternion)
            .normalize();
          domElement.style.cursor = "move";
          this.dispatchEvent({ type: "dragstart", object: this._selected });
        }
      }
    }
    this._previousPointer.copy(this._pointer);
  }
  _handlePointerMove(event) {
    const camera = this.object;
    const domElement = this.domElement;
    const raycaster = this.raycaster;
    if (!this.enabled) return;
    this._updatePointer(event);
    raycaster.setFromCamera(this._pointer, camera);
    if (this._selected) {
      if (this.state === STATE.PAN) {
        if (raycaster.ray.intersectPlane(this._plane, this._intersection)) {
          this._selected.position.copy(
            this._intersection
              .sub(this._offset)
              .applyMatrix4(this._inverseMatrix),
          );
          this.dispatchEvent({ type: "drag", object: this._selected });
        }
      } else if (this.state === STATE.ROTATE) {
        this._diff
          .subVectors(this._pointer, this._previousPointer)
          .multiplyScalar(this.rotateSpeed);
        this._selected.rotateOnWorldAxis(this._up, this._diff.x);
        this._selected.rotateOnWorldAxis(
          this._right.normalize(),
          -this._diff.y,
        );
        this.dispatchEvent({ type: "drag", object: this._selected });
      }
      this._previousPointer.copy(this._pointer);
    } else if (event.pointerType === "mouse" || event.pointerType === "pen") {
      const hits = raycaster.intersectObjects(this.objects, this.recursive);
      if (hits.length > 0) {
        const object = hits[0].object;
        this._plane.setFromNormalAndCoplanarPoint(
          camera.getWorldDirection(this._plane.normal),
          this._worldPosition.setFromMatrixPosition(object.matrixWorld),
        );
        if (this._hovered !== object && this._hovered !== null) {
          this.dispatchEvent({ type: "hoveroff", object: this._hovered });
          domElement.style.cursor = "auto";
          this._hovered = null;
        }
        if (this._hovered !== object) {
          this.dispatchEvent({ type: "hoveron", object });
          domElement.style.cursor = "pointer";
          this._hovered = object;
        }
      } else if (this._hovered !== null) {
        this.dispatchEvent({ type: "hoveroff", object: this._hovered });
        domElement.style.cursor = "auto";
        this._hovered = null;
      }
    }
    this._previousPointer.copy(this._pointer);
  }
  _handlePointerCancel() {
    if (!this.enabled) return;
    if (this._selected) {
      this.dispatchEvent({ type: "dragend", object: this._selected });
      this._selected = null;
    }
    this.domElement.style.cursor = this._hovered ? "pointer" : "auto";
    this.state = STATE.NONE;
  }
}
