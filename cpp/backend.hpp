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
// stream identifies the BufferAttribute independently of the mesh or shader.
// Data updates its contents. A null pointer rebinds an existing stream,
// or selects a per-draw constant when stream is zero.
API bool attribute(unsigned id, unsigned slot, unsigned width,
                   const float *data, unsigned count, unsigned divisor, unsigned stream);
API void dropAttribute(unsigned stream);
API int uploadCopies(unsigned id, const float *matrices, unsigned count,
                     const float *colors, unsigned tints);
API void dropCopies(unsigned id);

// Four bytes a pixel with mips, or one level of those.
API void texture(unsigned id, int w, int h, const void *data, bool srgb,
                 unsigned how);
API void textureLevel(unsigned id, int level, int w, int h, const void *data,
                      bool srgb);
API void cubeFace(unsigned id, int face, int size, unsigned channels, unsigned kind,
                  const void *data, bool srgb, unsigned how);
API void dataTexture(unsigned id, int w, int h, int d, unsigned channels,
                     unsigned kind, const void *data, unsigned how);
// Update a rectangle within the existing base-level texture allocation.
API void dataTextureRegion(unsigned id, int x, int y, int layer, int w, int h,
                           unsigned channels, unsigned kind, const void *data, unsigned how);
API void dataTextureLevel(unsigned id, int level, int w, int h, int d,
                          unsigned channels, unsigned kind,
                          const void *data);
// A texture to draw into, then a target joining a colour and a depth texture.
API bool attachment(unsigned id, int w, int h, unsigned format, bool cube,
                    unsigned how, unsigned layers = 0);
API bool makeTarget(unsigned id, unsigned color, unsigned depth, int w, int h,
                    bool buffer, bool stencil, int samples,
                    unsigned count = 0, const unsigned *colors = nullptr,
                    unsigned level = 0);
API void cubeMipmaps(unsigned id);
API void dropTarget(unsigned id);
API void release(unsigned id, bool texture);

// Zero is the canvas. Set the area again after changing target.
API void bindTarget(unsigned id, unsigned face);
// The viewport, then the scissor box: x, y, width and height of each.
API void area(const int *box, bool scissor, float minDepth = 0, float maxDepth = 1);
// Each named color target may override the pass clear. Keep a copy because
// a WebGPU load operation can be deferred past the next JS scratch upload.
struct AttachmentColors {
  float values[32]{};
  AttachmentColors() = default;
  AttachmentColors(float r, float g, float b, float a, const float *colors) {
    if (colors) std::copy_n(colors, 32, values);
    else {
      const float rgba[] = {r, g, b, a};
      for (unsigned i=0; i<8; ++i) std::copy_n(rgba, 4, values+4*i);
    }
  }
  const float *operator[](unsigned i) const { return values+4*i; }
};
API void clearFrame(bool color, bool depth, bool stencil, float r, float g,
                    float b, float a, float depthValue = 1, unsigned stencilValue = 0,
                    const float *colors = nullptr);
API void setEye(const Eye *eye);
API void setSun(const Sun *sun, unsigned texture);
API void setLocal(const Local *local, unsigned texture);
API void lights(const float *data, unsigned bytes);
API void constant(unsigned slot, float x, float y, float z, float w);
API void backdrop(bool target, bool alpha);
// Copy the lower-left rectangle to level zero without a CPU readback.
struct TextureCopy {
  unsigned x,y,z,srcLevel, u,v,r,dstLevel, width,height,layers;
  unsigned flip,depth,srcTarget,dstTarget;
};
API bool copyImage(unsigned src, unsigned dst, const TextureCopy *region);
API bool copyFramebuffer(unsigned id, int x, int y, int w, int h, int width,
                         int height, unsigned how, bool depth, int offsetY);
// The program's own values follow the Call in memory.
API void draw(Call *call);
API bool filterProbe(unsigned src, unsigned dst, int size, int levels, float blur, bool flipX);
// One visibility flag per submitted object or material group. Pending batches
// stay on the device until pollOcclusion can collect them without waiting.
API void beginOcclusion(unsigned key, unsigned index, unsigned capacity);
API void endOcclusion();
API void resolveOcclusion(unsigned key, unsigned count);
API bool pollOcclusion(unsigned key, unsigned count, unsigned *out);
API void finish();
// Image-based lighting draws its own full-screen passes with these ops, so
// it is included last, once Call/API/owned above are all in scope.
#include "environment.hpp"
