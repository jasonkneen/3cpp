import { Vector2, Vector3, Plane } from "./math.js";
import { Raycaster } from "./spatial.js";
import { MOUSE, TOUCH } from "./constants.js";
import { OrbitControls } from "./orbit.js";

// Same orbit math as OrbitControls, a bird's-eye mouse/touch preset instead:
// left drag pans, right drag orbits, and panning (unless screenSpacePanning)
// raycasts onto the camera.up ground plane rather than the screen plane, so
// a pan keeps the point under the cursor fixed even while tilted.
export class MapControls extends OrbitControls {
  screenSpacePanning = false;
  mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
  touches = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE };
  constructor(object, domElement = null) {
    super(object, domElement);
    this._panWorldStart = new Vector3();
    this._plane = new Plane();
    this._ray = new Raycaster();
    // Kept separate from the base class's own `_mouse` (used for
    // zoomToCursor), even though both hold NDC coordinates.
    this._panMouse = new Vector2();
  }
  _handleMouseDownPan(event) {
    super._handleMouseDownPan(event);
    this._panOffset.set(0, 0, 0);
    if (this.screenSpacePanning) return;
    this._plane.setFromNormalAndCoplanarPoint(this.object.up, this.target);
    this._groundMouse(event);
    this._ray.setFromCamera(this._panMouse, this.object);
    this._ray.ray.intersectPlane(this._plane, this._panWorldStart);
  }
  _handleMouseMovePan(event) {
    if (this.screenSpacePanning) {
      super._handleMouseMovePan(event);
      return;
    }
    this._groundMouse(event);
    this._ray.setFromCamera(this._panMouse, this.object);
    const hit = new Vector3();
    if (this._ray.ray.intersectPlane(this._plane, hit)) {
      this._panOffset.copy(hit.sub(this._panWorldStart)).negate();
      this.update();
    }
  }
  _groundMouse(event) {
    const rect = this.domElement.getBoundingClientRect();
    this._panMouse.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
  }
}
