// What each engine offers to the C++ that draws with it. cpp/web.cpp,
// cpp/webgpu.cpp and cpp/metal.hpp all define these, and anything they share
// that draws includes this and calls nothing else. JavaScript numbers its
// meshes, textures, targets and programs from one, and textures it adopts from
// halfway up, so C++ numbers its own from owned. An id has to be uploaded, made
// or compiled before it is used.
#pragma once
#include "api.hpp"
constexpr unsigned owned = 3u << 30;

// Zero means the program could not be compiled.
API int compileProgram(unsigned key, const char *vertex, const char *fragment);
// Its samplers, then its own values and where each goes after a Call.
API const char *programInputs(unsigned key);
API void upload(unsigned id, const Vertex *v, unsigned nv, const unsigned *ix,
                unsigned ni);
API bool attribute(unsigned id, unsigned slot, unsigned width,
                   const float *data, unsigned count, unsigned divisor);
API int uploadCopies(unsigned id, const float *matrices, unsigned count,
                     const float *colors, unsigned tints);
API void dropCopies(unsigned id);

// Four bytes a pixel with mips, or one level of those.
API void texture(unsigned id, int w, int h, const void *data, bool srgb,
                 unsigned how);
API void textureLevel(unsigned id, int level, int w, int h, const void *data,
                      bool srgb);
API void dataTexture(unsigned id, int w, int h, int d, unsigned channels,
                     unsigned kind, const void *data, unsigned how);
// A texture to draw into, then a target joining a colour and a depth texture.
API bool attachment(unsigned id, int w, int h, unsigned format, bool cube,
                    unsigned how);
API bool makeTarget(unsigned id, unsigned color, unsigned depth, int w, int h,
                    bool buffer, bool stencil);
API void cubeMipmaps(unsigned id);
API void dropTarget(unsigned id);
API void release(unsigned id, bool texture);

// Zero is the canvas. Set the area again after changing target.
API void bindTarget(unsigned id, unsigned face);
// The viewport, then the scissor box: x, y, width and height of each.
API void area(const int *box, bool scissor);
API void clearFrame(bool color, bool depth, bool stencil, float r, float g,
                    float b, float a);
API void setEye(const Eye *eye);
API void setSun(const Sun *sun, unsigned texture);
API void setLocal(const Local *local, unsigned texture);
API void lights(const float *data, unsigned bytes);
API void constant(unsigned slot, float x, float y, float z, float w);
API void backdrop(bool target, bool alpha);
// The program's own values follow the Call in memory.
API void draw(Call *call);
API bool filterProbe(unsigned src, unsigned dst, int size, int levels);
API void finish();

// Every engine's own JS binding (cpp/metal.hpp's engine(), cpp/desktop/
// web_engine.hpp's webEngine()) lists this macro once, then adds only the
// functions that engine alone has (metal.hpp: create, resize; the desktop/
// wasm build's own web.cpp-only extras: adoptTexture, attachSurface,
// linkStages, programName, runFeedback, stageSource, submitBound,
// textureName). A name here that one engine never defines fails that
// engine's build - an undeclared identifier in BIND(name)'s expansion -
// instead of compiling clean and then failing "not a function" at runtime,
// which is what happened when prefilterPlan/prefilterEquirect were added to
// metal.hpp's own list but not web_engine.hpp's.
#define SHARED_ENGINE_BINDINGS(BIND)                                         \
  BIND(activate) BIND(area) BIND(arrangeItems) BIND(attachment)              \
  BIND(attribute) BIND(backdrop) BIND(bindTarget) BIND(clearFrame)           \
  BIND(clipDrop) BIND(clipKeep) BIND(clipSample) BIND(compileProbe)          \
  BIND(compileProgram) BIND(constant) BIND(cubeMipmaps) BIND(dataTexture)    \
  BIND(destroy) BIND(draw) BIND(dropCopies) BIND(dropTarget)                 \
  BIND(filterProbe) BIND(findNormals) BIND(findPalette) BIND(finish)         \
  BIND(forget) BIND(fromHalf) BIND(lights) BIND(makeTarget) BIND(measure)    \
  BIND(movePoints) BIND(packPlanes) BIND(placeItemCopy)                     \
  BIND(prefilterEquirect) BIND(prefilterPlan) BIND(programInputs)            \
  BIND(rayReach) BIND(rayStrike) BIND(rayStruck) BIND(readPixels)            \
  BIND(release) BIND(replaceItem) BIND(reset) BIND(setEye) BIND(setLocal)    \
  BIND(setSun) BIND(shapeEdges) BIND(shapeMake) BIND(shapeTake)              \
  BIND(sortQueue) BIND(texture) BIND(textureLevel) BIND(toHalf)              \
  BIND(upload) BIND(uploadCopies) BIND(uploadPlanes) BIND(weld)
