import { Events } from "./geometry.js";

// Same shape as three's `Controls` (three/src/extras/Controls.js): every
// concrete controls class below extends this and keeps its own behaviour.
// The base itself never calls connect(): a subclass's constructor does
// that once its own fields and bound listeners exist, same order as three.
export class Controls extends Events {
  enabled = true;
  state = -1;
  keys = {};
  mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: null };
  touches = { ONE: null, TWO: null };
  constructor(object, domElement = null) {
    super();
    this.object = object;
    this.domElement = domElement;
  }
  connect(element) {
    if (this.domElement !== null) this.disconnect();
    this.domElement = element;
  }
  disconnect() {}
  dispose() {
    this.disconnect();
    super.dispose();
  }
  update(/* delta */) {}
}
