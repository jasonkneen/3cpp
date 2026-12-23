#pragma once
#include <cstddef>
#include <cstdint>
#include <vector>
// The scene as C++ sees it. JavaScript objects are handles onto these records:
// a scene script sets their fields and calls render, and C++ does the rest.
// Records are named by number, and zero always means none.
namespace cpp3 {
using Id = uint32_t;
enum class Kind3D : uint32_t {
  Group,
  Mesh,
  Skinned,
  Instanced,
  Sprite,
  Points,
  Line,
  LineSegments,
  LineLoop,
  Lod,
  Camera,
  Ambient,
  Directional,
  Point,
  Spot,
  Hemisphere,
  Unsupported
};
enum NodeFlag : uint32_t {
  Shown = 1,
  Culled = 2,
  CastsShadow = 4,
  TakesShadow = 8,
  // Whether matrix comes from position, quaternion and scale each frame.
  OwnMatrix = 16,
  WorldUpdates = 32,
  // The scene script wants to be told before or after this is drawn.
  HookBefore = 64,
  HookAfter = 128,
  // It has its own updateWorldMatrix, so its script runs instead of C++.
  HookMatrix = 256,
  LodUpdates = 512,
  // It has its own updateMatrix, so place() leaves `matrix` for the script
  // to have already written, even though OwnMatrix (matrixAutoUpdate) is
  // still set -- the two track different things now.
  HookCompose = 1024,
  // rotation.x/y/z was written since quaternion last reflected it: resolve
  // euler into quaternion (nodes3d.hpp) before anything reads or writes
  // quaternion, then clear this. The other direction (quaternion written,
  // euler now stale) is read-rarely enough to stay a plain JS flag.
  QuatStale = 2048
};
// Doubles, so large worlds keep their precision until the camera is taken away.
struct Node {
  double position[3], quaternion[4], scale[3], matrix[16], world[16];
  double renderOrder;
  double sprite[3]; // Its turn and its centre.
  double euler[3];  // Radians; only meaningful while QuatStale is set.
  Kind3D kind;
  uint32_t flags, layers, order; // order: an EulerOrder below.
  Id parent, first, last, before,
      after;                      // Children keep the order they came in.
  Id geometry, materials, detail; // Detail is a Light, Camera, Skin or Copies.
};
// Matches the six orderings Euler.set accepts, one way: X=0,Y=1,Z=2 letters.
enum EulerOrder : uint32_t { XYZ, XZY, YXZ, YZX, ZXY, ZYX };
struct Light {
  double color[3], intensity, ground[3], distance, decay, angle, penumbra;
  Id target;
  Id shadowCamera; // A Node of kind Camera.
  double shadowMatrix[16];
  double mapSize[2], bias, normalBias, radius, strength;
  uint32_t autoUpdate, needsUpdate;
};
struct Camera {
  double projection[16], inverseWorld[16];
  // Named nearest/farthest: see maths.hpp's Aim for why near/far won't do.
  double nearest, farthest, fov, aspect;
  uint32_t orthographic;
};
enum class Shading : uint32_t {
  Basic,
  Lambert,
  Phong,
  Toon,
  Standard,
  Physical,
  Line,
  Points,
  Custom,
  Unsupported
};
struct Material {
  double color[3], emissive[3], emissiveIntensity, opacity, alphaTest;
  double roughness, metalness, size, scale, dashSize, gapSize, rotation;
  double normalScale[2], aoMapIntensity, envMapIntensity;
  double ior, reflectivity, specular[3], specularIntensity;
  double clearcoat, clearcoatRoughness, sheen, sheenColor[3], sheenRoughness;
  double iridescence, iridescenceIOR, iridescenceThickness;
  double anisotropy, anisotropyRotation;
  double transmission, thickness, attenuationDistance, attenuation[3];
  // map, roughnessMap, metalnessMap, aoMap, normalMap, specularGlossinessMap,
  // then envMap. The order is mapSlots in src/materials.js.
  Id maps[7];
  Shading shading;
  uint32_t side, blending, version;
  uint32_t shown, transparent, depthTest, depthWrite, vertexColors, wireframe,
      flatShading, dashed, node, hooked;
};
} // namespace cpp3
