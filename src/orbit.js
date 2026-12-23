import { Vector3 } from "./math.js";
import { Controls } from "./controls.js";

// Y-up perspective orbit. Keep the offset relative to the target so a
// following camera can translate both without changing the user's orbit.
// minPolarAngle/maxPolarAngle/dampingFactor stay just off three's 0/PI/0.05
// defaults: this spherical formula hits a atan2 singularity exactly at the
// pole, same as before this extended the shared Controls base.
export class OrbitControls extends Controls {
  target = new Vector3();
  enableDamping = false;
  dampingFactor = 0.08;
  enablePan = true;
  enableRotate = true;
  enableZoom = true;
  minDistance = 0;
  maxDistance = Infinity;
  zoomSpeed = 1;
  rotateSpeed = 1;
  minPolarAngle = 0.001;
  maxPolarAngle = Math.PI - 0.001;
  constructor(camera, element) {
    super(camera, element);
  }
  connect(element) {
    super.connect(element);
    const controller = new AbortController();
    this._abort = controller;
    const on = (name, fn) =>
      element.addEventListener(name, fn, {
        signal: controller.signal,
        passive: false,
      });
    this._touchAction = element.style.touchAction;
    element.style.touchAction = "none";
    this.clearMotion();
    let drag;
    on("pointerdown", (e) => {
      if (!this.enabled || drag) return;
      element.setPointerCapture(e.pointerId);
      drag = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        pan: e.button === 2 || (e.shiftKey && this.enablePan),
      };
      this.dispatchEvent({ type: "start" });
    });
    on("lostpointercapture", (e) => {
      if (e.pointerId === drag?.id) {
        drag = null;
        this.dispatchEvent({ type: "end" });
      }
    });
    on("pointermove", (e) => {
      if (!this.enabled || e.pointerId !== drag?.id) return;
      const dx = (e.clientX - drag.x) / element.clientHeight,
        dy = (e.clientY - drag.y) / element.clientHeight;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (drag.pan && this.enablePan) {
        const scale =
          2 *
          this.object.position.distanceTo(this.target) *
          Math.tan((this.object.fov * Math.PI) / 360);
        const pan = new Vector3(-dx * scale, dy * scale, 0).applyQuaternion(
          this.object.quaternion,
        );
        this.target.add(pan);
        this.object.position.add(pan);
      } else if (this.enableRotate) {
        this.yaw -= dx * 2 * Math.PI * this.rotateSpeed;
        this.pitch -= dy * 2 * Math.PI * this.rotateSpeed;
      }
      this.update();
    });
    on("contextmenu", (e) => {
      if (this.enabled) e.preventDefault();
    });
    on("wheel", (e) => {
      if (!this.enabled || !this.enableZoom) return;
      e.preventDefault();
      this.zoom +=
        Math.max(
          -0.5,
          Math.min(0.5, e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0015)),
        ) * this.zoomSpeed;
      this.update();
    });
  }
  disconnect() {
    this._abort?.abort();
    if (this.domElement) this.domElement.style.touchAction = this._touchAction;
  }
  clearMotion() {
    this.yaw = this.pitch = this.zoom = 0;
  }
  update() {
    const position = this.object.position;
    const v = position.clone().sub(this.target);
    const k = this.enableDamping ? this.dampingFactor : 1;
    const angle = Math.atan2(v.x, v.z) + k * this.yaw;
    const polar = Math.max(
      this.minPolarAngle,
      Math.min(
        this.maxPolarAngle,
        Math.atan2(Math.hypot(v.x, v.z), v.y) + k * this.pitch,
      ),
    );
    const r = Math.max(
      this.minDistance,
      Math.min(this.maxDistance, v.length() * Math.exp(this.zoom * k)),
    );
    const h = r * Math.sin(polar);
    position
      .set(h * Math.sin(angle), r * Math.cos(polar), h * Math.cos(angle))
      .add(this.target);
    this.object.lookAt(this.target);
    this.yaw *= 1 - k;
    this.pitch *= 1 - k;
    this.zoom *= 1 - k;
    this.dispatchEvent({ type: "change" });
  }
}
