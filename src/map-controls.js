import { OrbitControls } from "./orbit.js";

// Three's MapControls is the same orbit math with a bird's-eye mouse
// preset (left drag pans, right drag orbits); our OrbitControls doesn't
// branch on mouseButtons yet, so this stays a thin, API-compatible alias.
export class MapControls extends OrbitControls {
  screenSpacePanning = false;
}
