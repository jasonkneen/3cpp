import { selectConnectedGamepads } from "../../space/src/game/gamepadSelection.js";

function stick(axes, start) {
  const x = axes[start] || 0,
    y = axes[start + 1] || 0,
    length = Math.hypot(x, y);
  const gain =
    length <= 0.16 ? 0 : Math.min(1, (length - 0.16) / 0.84) / length;
  return [x * gain, y * gain];
}
export function controller(orbit, press) {
  let last = [],
    index = -1,
    rightReady = false;
  const input = {
    forward: 0,
    turn: 0,
    pitch: 0,
    roll: 0,
    lift: 0,
    maneuverMode: false,
    yaw: 0,
    throttle: 0,
    fire: false,
    missile: false,
    boost: false,
    brake: false,
  };
  const keyboard = () => document.body.classList.remove("pad");
  for (const event of ["keydown", "pointerdown", "wheel"])
    addEventListener(event, keyboard);
  function poll(dt, flying) {
    let pads = [];
    try {
      if (!document.hidden && document.hasFocus())
        pads = selectConnectedGamepads(navigator.getGamepads?.(), 4);
    } catch {
      /* Permission policy can disable gamepads. */
    }
    const pad =
      pads.find(
        (p) =>
          p.mapping === "standard" &&
          (p.buttons.some((b) => b.pressed) ||
            p.axes.some((x) => Math.abs(x) > 0.16)),
      ) ??
      pads.find((p) => p.mapping === "standard" && p.index === index) ??
      pads.find((p) => p.mapping === "standard");
    if (!pad) {
      last = [];
      index = -1;
      keyboard();
      Object.assign(input, {
        forward: 0,
        turn: 0,
        pitch: 0,
        roll: 0,
        lift: 0,
        maneuverMode: false,
        yaw: 0,
        throttle: 0,
        fire: false,
        missile: false,
        boost: false,
        brake: false,
      });
      return;
    }
    const indexChanged = index !== pad.index;
    if (indexChanged) {
      last = [];
      rightReady = false;
    }
    index = pad.index;
    const buttons = pad.buttons.map((b) => b.pressed);
    const trigger = (i) =>
      Math.max(0, ((pad.buttons[i]?.value ?? 0) - 0.07) / 0.93);
    // Ignore a stick held at connection until it has passed through centre.
    if (Math.hypot(pad.axes[2] || 0, pad.axes[3] || 0) < 0.22)
      rightReady = true;
    const [x, y] = stick(pad.axes, 0),
      [rx, ry] = rightReady ? stick(pad.axes, 2) : [0, 0];
    const throttle = trigger(7) - trigger(6);
    input.forward = Math.min(1, Math.max(-1, -y + throttle));
    input.turn = flying && Math.abs(pad.axes[0] || 0) < 0.16 ? 0 : x;
    input.boost = !!buttons[1];
    input.throttle = throttle;
    // A radial dead zone lets vertical stick noise through at full yaw.
    // Gate pitch independently while preserving deliberate diagonal input.
    const vertical = pad.axes[1] || 0;
    input.pitch =
      Math.sign(vertical) * Math.max(0, (Math.abs(vertical) - 0.16) / 0.84);
    if (!flying || indexChanged) input.maneuverMode = false;
    if (flying && !indexChanged && buttons[11] && !last[11]) {
      input.maneuverMode = !input.maneuverMode;
      if (input.maneuverMode) press("c", true);
    }
    // Independent dead zones prevent a sideways roll from adding altitude.
    const axis = (v) => Math.sign(v) * Math.max(0, (Math.abs(v) - 0.16) / 0.84);
    input.roll = input.maneuverMode && rightReady ? axis(pad.axes[2] || 0) : 0;
    input.lift = input.maneuverMode && rightReady ? -axis(pad.axes[3] || 0) : 0;
    input.yaw = Number(!!buttons[5]) - Number(!!buttons[4]);
    input.fire = !!buttons[0];
    input.missile = !!buttons[2];
    if (x || y || rx || ry || throttle || buttons.some(Boolean))
      document.body.classList.add("pad");
    if (!input.maneuverMode) {
      orbit.yaw -= rx * dt * 2.7;
      orbit.pitch += ry * dt * 2;
      if (!flying)
        orbit.zoom +=
          ((buttons[13] ? 1 : 0) - (buttons[12] ? 1 : 0)) * dt * 1.4;
    }
    const actions = flying ? { 13: "l" } : { 0: "e", 2: "b", 11: "c" };
    for (const [i, key] of Object.entries(actions))
      if (buttons[i] && !last[i]) press(key, true);
    last = buttons;
  }
  return { input, poll };
}
