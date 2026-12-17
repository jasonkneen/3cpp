import {
  createBootGround,
  createSurfaceContact,
  SURFACE_CONTACT_TUNING,
} from "../../space/src/game/surfaceContact.js";
import { SURFACE_TRAVERSAL_TUNING } from "../../space/src/game/surfaceTraversal.js";
import {
  explorerAuthoredMetresPerUnit,
  explorerGaitSpeed,
} from "../../space/src/game/shipPhysicalScale.js";

// Traversal is measured in metres. The rig plans strides and probes the
// ground under each heel and toe in its own authored coordinate system.
export function createWalker(eva, surfaceQuery) {
  const root = eva.group;
  root.scale.setScalar(explorerAuthoredMetresPerUnit);
  const contact = createSurfaceContact({
    surfaceScale: 1,
    clearanceScale: SURFACE_TRAVERSAL_TUNING.evaClearanceScale,
    normalEps: SURFACE_CONTACT_TUNING.explorerNormalSpanMetres,
  });
  const ground = createBootGround(root, surfaceQuery);
  return (view, frame, elapsed) => {
    ground.begin(null, 0, elapsed);
    contact.place(
      surfaceQuery,
      view.evaPosition,
      view.evaForward,
      view.evaUp,
      elapsed,
      root,
    );
    return eva.update({
      elapsed,
      moving: frame.moving,
      speed: explorerGaitSpeed(frame.speedMetresPerSecond),
      forwardSpeed: explorerGaitSpeed(view.evaForwardSpeed),
      rightSpeed: explorerGaitSpeed(view.evaRightSpeed),
      ground,
    });
  };
}
