// The Mac app's engine. It answers the same calls as cpp/web.cpp, so both run
// from the same JavaScript and the same shaders. Everything is drawn bottom row
// first, as WebGL stores it, and turned over when it reaches the window.
#pragma once
#define API static
#include "compile.hpp"
#include "bind.hpp"
#include "bindings.hpp"
#include "backend.hpp"
#include "passes.hpp"
#include "nodes3d.hpp"
#import <Metal/Metal.h>
#include <array>
#include <atomic>
#include <memory>
#include <map>

constexpr unsigned Copies = 16, Tints = 17;
struct Mesh {
  id<MTLBuffer> vertices = nil, indices = nil;
  unsigned count = 0;
  struct Extra {
    id<MTLBuffer> data = nil;
    unsigned width = 0, divisor = 0, storageStride = 0;
  } extra[12];
};
// Matrices for every copy, then optional colours, in one buffer.
struct Batch {
  id<MTLBuffer> data = nil;
  size_t colors = 0;
  bool mirrored = false;
};
struct Texture {
  id<MTLTexture> data = nil;
  unsigned how = 0;
  bool mips = false;
  // How a shader sees it, where that is not simply `data`.
  id<MTLTexture> view = nil;
  std::vector<id<MTLTexture>> storageViews;
};
struct Offscreen {
  // Draws go to `many` when there are several samples a pixel, and end up in
  // `color`.
  id<MTLTexture> color = nil, depth = nil, many = nil;
  std::array<id<MTLTexture>, 7> extra{};
};
struct Program {
  id<MTLFunction> vertex = nil, fragment = nil;
  Stage stages[2];
  std::vector<Source> sources[2];
  std::vector<Param> params;
  std::string samplers;
  std::map<std::array<unsigned, 34>, id<MTLRenderPipelineState>> pipelines;
};
struct Visibility {
  id<MTLBuffer> flags = nil;
  id<MTLCommandBuffer> commands = nil;
};
struct TimedCommand {
  unsigned index;
  std::shared_ptr<std::atomic<double>> duration;
};
struct Context {
  std::vector<std::pair<unsigned,unsigned>> activeTimes;
  std::vector<TimedCommand> timings[2], resolving[2];
  std::map<unsigned,Visibility> queries;
  id<MTLBuffer> visibility = nil;
  std::vector<id<MTLBuffer>> freeQueries;
  int width = 0, height = 0;
  bool alpha = false, preserve = false, drawn = false, stencil = false;
  unsigned samples = 1;
  id<MTLTexture> color = nil, sampled = nil, depth = nil, backdrop = nil;
  id<MTLBuffer> lights = nil;
  struct Kernel {
    id<MTLComputePipelineState> pipeline = nil;
    MTLSize group{};
    std::unordered_map<unsigned, unsigned> samplers;
  };
  std::unordered_map<unsigned, Kernel> kernels;
  std::unordered_map<unsigned, id<MTLBuffer>> storage;
  DrawStorage::Inputs storageInputs{};
  std::unordered_map<unsigned, Program> programs;
  std::unordered_map<unsigned, Mesh> meshes;
  std::unordered_map<unsigned, Mesh::Extra> attributes;
  std::unordered_map<unsigned, Batch> batches;
  std::unordered_map<unsigned, Texture> textures;
  std::unordered_map<unsigned, Offscreen> targets;
  Eye eye{};
  Sun sun{};
  Local local{};
  unsigned sunTexture = nothing, localTexture = nothing;
  std::array<std::array<float, 4>, 12> constants;
  // Where drawing goes.
  unsigned target = 0, face = 0;
  int viewport[4]{}, box[4]{};
  float minDepth = 0, maxDepth = 1;
  bool scissor = false;
};
static std::map<int, Context> contexts;
static Context *current;
static id<MTLDevice> gpu;
static id<MTLCommandQueue> queue;
// Uploads run ahead of the drawing that reads them.
static id<MTLCommandBuffer> work, uploads;
static id<MTLBlitCommandEncoder> copying;
static id<MTLRenderCommandEncoder> pass;

static void need(bool ok, const std::string &message) {
  if (!ok)
    throw std::runtime_error(message);
}
static std::string reason(NSError *error) {
  return error.localizedDescription.UTF8String ?: "Metal failed";
}
static id<MTLCommandBuffer> working() {
  return work ? work : work = [queue commandBuffer];
}
static id<MTLBlitCommandEncoder> uploading() {
  if (!copying) {
    uploads = [queue commandBuffer];
    copying = [uploads blitCommandEncoder];
  }
  return copying;
}
static void endPass() {
  [pass endEncoding];
  pass = nil;
}
static void submit(bool wait = false) {
  endPass();
  if (copying) {
    [copying endEncoding];
    [uploads commit];
    copying = nil;
    uploads = nil;
  }
  if (!work)
    return;
  const auto sent = work;
  work = nil;
  if (current && !current->activeTimes.empty()) {
    const auto [type,index] = current->activeTimes.back();
    auto time = std::make_shared<std::atomic<double>>(-1.);
    current->timings[type].push_back({index,time});
    [sent addCompletedHandler:^(id<MTLCommandBuffer> done) {
      const double seconds = done.GPUEndTime-done.GPUStartTime;
      time->store(seconds>0 ? seconds*1000. : 0.);
    }];
  }
  [sent commit];
  if (wait) {
    [sent waitUntilCompleted];
    need(sent.status == MTLCommandBufferStatusCompleted, reason(sent.error));
  }
}
static id<MTLBuffer> buffer(const void *data, size_t size) {
  if (!size)
    return [gpu newBufferWithLength:16 options:MTLResourceStorageModeShared];
  id<MTLBuffer> made =
      [gpu newBufferWithBytes:data
                       length:size
                      options:MTLResourceStorageModeShared];
  need(made, "Metal is out of memory");
  return made;
}
static id<MTLTexture> image(MTLPixelFormat format, int w, int h,
                            bool mips = false, MTLTextureType type =
                                                   MTLTextureType2D,
                            int layers = 1, unsigned samples = 1,
                            bool storage = false) {
  auto d = [MTLTextureDescriptor new];
  d.textureType = samples > 1 ? MTLTextureType2DMultisample : type;
  d.pixelFormat = format;
  d.width = w;
  d.height = h;
  d.depth = type == MTLTextureType3D ? layers : 1;
  d.arrayLength = type == MTLTextureType2DArray ? layers : 1;
  d.sampleCount = samples;
  if (mips)
    d.mipmapLevelCount = 1 + int(std::log2(std::max({w,h,type == MTLTextureType3D ? layers : 1})));
  d.storageMode = MTLStorageModePrivate;
  d.usage = MTLTextureUsageShaderRead | MTLTextureUsageRenderTarget |
            MTLTextureUsagePixelFormatView;
  if (storage)
    d.usage |= MTLTextureUsageShaderWrite;
  id<MTLTexture> made = [gpu newTextureWithDescriptor:d];
  need(made, "Metal is out of memory");
  return made;
}
static bool hasStencil(id<MTLTexture> t) {
  return t.pixelFormat == MTLPixelFormatDepth32Float_Stencil8;
}
static bool isDepth(id<MTLTexture> t) {
  return hasStencil(t) || t.pixelFormat == MTLPixelFormatDepth32Float;
}
// New textures start out empty, as they do in a browser.
static void blank(id<MTLTexture> t) {
  endPass();
  const int faces = t.textureType == MTLTextureTypeCube ? 6 :
                    t.textureType == MTLTextureType2DArray ? int(t.arrayLength) : int(t.depth);
  for (int i = 0; i < faces; ++i) {
    auto d = [MTLRenderPassDescriptor renderPassDescriptor];
    if (isDepth(t)) {
      d.depthAttachment.texture = t;
      d.depthAttachment.loadAction = MTLLoadActionClear;
      d.depthAttachment.storeAction = MTLStoreActionStore;
      d.depthAttachment.clearDepth = 1;
      if (hasStencil(t)) {
        d.stencilAttachment.texture = t;
        d.stencilAttachment.loadAction = MTLLoadActionClear;
        d.stencilAttachment.storeAction = MTLStoreActionStore;
        d.stencilAttachment.clearStencil = 0;
      }
    } else {
      d.colorAttachments[0].texture = t;
      if (t.textureType == MTLTextureType3D)
        d.colorAttachments[0].depthPlane = i;
      else d.colorAttachments[0].slice = i;
      d.colorAttachments[0].loadAction = MTLLoadActionClear;
      // Metal would make it opaque; a browser starts with nothing.
      d.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0);
      d.colorAttachments[0].storeAction = MTLStoreActionStore;
    }
    [[working() renderCommandEncoderWithDescriptor:d] endEncoding];
  }
}
API int activate(int id) {
  const auto it = contexts.find(id);
  if (it == contexts.end())
    return 0;
  if (current != &it->second) {
    if ((current && !current->activeTimes.empty()) || !it->second.activeTimes.empty()) submit();
    else endPass();
  }
  current = &it->second;
  return 1;
}
API int create(bool antialias, bool alpha, bool preserve, bool stencil) {
  static int serial = 0;
  auto &c = contexts[++serial];
  c.alpha = alpha;
  c.preserve = preserve;
  c.stencil = stencil;
  c.samples = antialias ? 4 : 1;
  c.constants.fill({0, 0, 0, 1});
  c.lights = buffer(std::vector<float>(4096).data(), 16384);
  activate(serial);
  return serial;
}
// Gives the canvas new textures when its size changes.
API void resize(int w, int h) {
  auto &c = *current;
  if (c.color && c.width == w && c.height == h)
    return;
  endPass();
  c.width = w;
  c.height = h;
  c.color = image(MTLPixelFormatRGBA8Unorm, w, h);
  blank(c.color);
  c.sampled = c.samples > 1
                  ? image(MTLPixelFormatRGBA8Unorm, w, h, false,
                          MTLTextureType2D, 1, c.samples)
                  : nil;
  c.depth = image(c.stencil ? MTLPixelFormatDepth32Float_Stencil8 : MTLPixelFormatDepth32Float,
                  w, h, false, MTLTextureType2D, 1, c.samples);
  blank(c.depth);
  if (c.sampled)
    blank(c.sampled);
}
static Offscreen surface() {
  auto &c = *current;
  if (!c.target)
    return {c.color, c.depth, c.sampled};
  return c.targets.at(c.target);
}
static unsigned samplesNow() {
  const auto many = surface().many;
  return many ? unsigned(many.sampleCount) : 1;
}
struct Clear {
  bool color, depth, stencil;
  AttachmentColors colors;
  float depthValue;
  unsigned stencilValue;
};
// Starts drawing to the current target, unless that has been done.
static void open(const Clear *clear = nullptr) {
  if (pass)
    return;
  auto &c = *current;
  const auto to = surface();
  need(to.color, "Nothing to draw to");
  auto d = [MTLRenderPassDescriptor renderPassDescriptor];
  auto color = d.colorAttachments[0];
  const bool sampled = to.many;
  const int face = to.color.textureType == MTLTextureTypeCube ||
                   to.color.textureType == MTLTextureType2DArray ? c.face : 0;
  color.texture = sampled ? to.many : to.color;
  color.resolveTexture = sampled ? to.color : nil;
  if (sampled)
    color.resolveSlice = face;
  else if (to.color.textureType == MTLTextureType3D)
    color.depthPlane = c.face;
  else color.slice = face;
  color.loadAction =
      clear && clear->color ? MTLLoadActionClear : MTLLoadActionLoad;
  color.storeAction = sampled ? MTLStoreActionStoreAndMultisampleResolve
                              : MTLStoreActionStore;
  const auto clearColor = [&](unsigned i) {
    const auto v = clear->colors[i];
    return MTLClearColorMake(v[0],v[1],v[2],v[3]);
  };
  if (clear) color.clearColor = clearColor(0);
  for (size_t i=0; i<to.extra.size() && to.extra[i]; ++i) {
    auto extra = d.colorAttachments[i+1];
    extra.texture = to.extra[i];
    if (extra.texture.textureType == MTLTextureType3D) extra.depthPlane = c.face;
    else if (extra.texture.textureType == MTLTextureType2DArray) extra.slice = c.face;
    extra.storeAction = MTLStoreActionStore;
    extra.loadAction = color.loadAction;
    if (clear) extra.clearColor = clearColor(i+1);
  }
  if (to.depth) {
    d.depthAttachment.texture = to.depth;
    d.depthAttachment.loadAction =
        clear && clear->depth ? MTLLoadActionClear : MTLLoadActionLoad;
    d.depthAttachment.storeAction = MTLStoreActionStore;
    d.depthAttachment.clearDepth = clear ? clear->depthValue : 1;
  }
  if (hasStencil(to.depth)) {
    d.stencilAttachment.texture = to.depth;
    d.stencilAttachment.loadAction =
        clear && clear->stencil ? MTLLoadActionClear : MTLLoadActionLoad;
    d.stencilAttachment.storeAction = MTLStoreActionStore;
    d.stencilAttachment.clearStencil = clear ? clear->stencilValue : 0;
  }
  d.visibilityResultBuffer = c.visibility;
  pass = [working() renderCommandEncoderWithDescriptor:d];
  need(pass, "Metal could not start a pass");
  if (!c.target)
    c.drawn = true;
}
// Sets where in the target drawing lands. Returns false if that is nowhere.
static bool aim(bool whole, float clearDepth = 1) {
  const auto &c = *current;
  const auto to = surface().color;
  const int w = to.width, h = to.height, *v = c.viewport;
  MTLScissorRect box{0, 0, NSUInteger(w), NSUInteger(h)};
  if (c.scissor) {
    const int x0 = std::clamp(c.box[0], 0, w), y0 = std::clamp(c.box[1], 0, h),
              x1 = std::clamp(c.box[0] + c.box[2], x0, w),
              y1 = std::clamp(c.box[1] + c.box[3], y0, h);
    box = {NSUInteger(x0), NSUInteger(y0), NSUInteger(x1 - x0),
           NSUInteger(y1 - y0)};
  }
  if (!box.width || !box.height || (!whole && (v[2] <= 0 || v[3] <= 0)))
    return false;
  [pass setScissorRect:box];
  if (whole)
    [pass setViewport:{0, 0, double(w), double(h), 0, clearDepth}];
  else
    [pass setViewport:{double(v[0]), double(v[1]), double(v[2]), double(v[3]),
                       c.minDepth, c.maxDepth}];
  return true;
}
static id<MTLDepthStencilState> depthState(unsigned flags, const Raster &raster) {
  static std::map<std::array<unsigned, 3>, id<MTLDepthStencilState>> made;
  auto &state = made[{flags & (NoDepth | NoWrite | DepthMask | StencilTest),
                      raster.stencil, raster.masks}];
  if (!state) {
    auto d = [MTLDepthStencilDescriptor new];
    static constexpr MTLCompareFunction compare[] = {
        MTLCompareFunctionNever, MTLCompareFunctionAlways, MTLCompareFunctionLess,
        MTLCompareFunctionLessEqual, MTLCompareFunctionEqual, MTLCompareFunctionGreaterEqual,
        MTLCompareFunctionGreater, MTLCompareFunctionNotEqual};
    d.depthCompareFunction = flags & NoDepth ? MTLCompareFunctionAlways
                                              : compare[(flags & DepthMask) >> 10];
    // Without a depth test WebGL writes no depth either.
    d.depthWriteEnabled = !(flags & (NoDepth | NoWrite));
    if (flags & StencilTest) {
      static constexpr MTLCompareFunction functions[] = {
          MTLCompareFunctionNever, MTLCompareFunctionLess, MTLCompareFunctionEqual,
          MTLCompareFunctionLessEqual, MTLCompareFunctionGreater, MTLCompareFunctionNotEqual,
          MTLCompareFunctionGreaterEqual, MTLCompareFunctionAlways};
      static constexpr MTLStencilOperation operations[] = {
          MTLStencilOperationKeep, MTLStencilOperationZero, MTLStencilOperationReplace,
          MTLStencilOperationIncrementClamp, MTLStencilOperationDecrementClamp,
          MTLStencilOperationInvert, MTLStencilOperationIncrementWrap,
          MTLStencilOperationDecrementWrap};
      auto face = [MTLStencilDescriptor new];
      face.stencilCompareFunction = functions[raster.compare()];
      face.stencilFailureOperation = operations[raster.fail()];
      face.depthFailureOperation = operations[raster.depthFail()];
      face.depthStencilPassOperation = operations[raster.pass()];
      face.readMask = raster.readMask();
      face.writeMask = raster.writeMask();
      d.frontFaceStencil = face;
      d.backFaceStencil = face;
    }
    state = [gpu newDepthStencilStateWithDescriptor:d];
  }
  return state;
}
static id<MTLLibrary> library(const std::string &source) {
  NSError *error = nil;
  auto made = [gpu newLibraryWithSource:@(source.c_str())
                                options:nil
                                  error:&error];
  need(made, reason(error));
  return made;
}
static id<MTLRenderPipelineState> build(MTLRenderPipelineDescriptor *d) {
  NSError *error = nil;
  auto made = [gpu newRenderPipelineStateWithDescriptor:d error:&error];
  need(made, reason(error));
  return made;
}
// Whole-target passes that the engine draws for itself.
static id<MTLFunction> filler(NSString *name) {
  static const auto made = library(R"(#include <metal_stdlib>
using namespace metal;
struct Corner{float4 at [[position]];float2 uv;};
vertex Corner corner(uint i [[vertex_id]]){
  float2 p=float2(i==1?3.:-1.,i==2?3.:-1.);
  return {float4(p,1.,1.),p*.5+.5};
}
fragment float4 flipCopy(Corner in [[stage_in]],texture2d<float,access::read> t [[texture(0)]],constant int4 &r [[buffer(0)]]){
  return t.read(uint2(r.xy+int2(in.at.xy)*int2(1,-1)),r.w);
}
fragment float4 flipVolume(Corner in [[stage_in]],texture3d<float,access::read> t [[texture(0)]],constant int4 &r [[buffer(0)]]){
  return t.read(uint3(uint2(r.xy+int2(in.at.xy)*int2(1,-1)),r.z),r.w);
}
fragment float depthCopy(Corner in [[stage_in]],depth2d<float,access::read> t [[texture(0)]],constant int4 &r [[buffer(0)]]){
  return t.read(uint2(r.xy+int2(in.at.xy)*r.zw));
}
fragment float depthSample(Corner in [[stage_in]],depth2d_ms<float,access::read> t [[texture(0)]],constant int4 &r [[buffer(0)]]){
  return t.read(uint2(r.xy+int2(in.at.xy)*r.zw),0);
}
fragment float4 plain(Corner in [[stage_in]],constant float4 &c [[buffer(0)]]){return c;}
// The top row of the window comes first, where a drawing's comes last.
fragment float4 shown(Corner in [[stage_in]],texture2d<float> t [[texture(0)]],constant bool &alpha [[buffer(0)]]){
  constexpr sampler s(filter::nearest);
  float4 c=t.sample(s,float2(in.uv.x,in.uv.y));
  return alpha?c:float4(c.rgb,1.);
})");
  return [made newFunctionWithName:name];
}
API void clearFrame(bool color, bool depth, bool stencil, float r, float g, float b,
                    float a, float depthValue, unsigned stencilValue,
                    const float *colors) {
  auto &c = *current;
  const auto to = surface();
  const Clear clear{color, depth && to.depth, stencil && hasStencil(to.depth),
                    AttachmentColors(r,g,b,a,colors), depthValue, stencilValue};
  if (!clear.color && !clear.depth && !clear.stencil)
    return;
  if (!c.scissor) {
    endPass();
    open(&clear);
    return;
  }
  // Only the scissor box is cleared, so that has to be drawn.
  open();
  if (!aim(true, depthValue))
    return;
  const unsigned samples = samplesNow();
  static std::map<std::vector<unsigned>, id<MTLRenderPipelineState>> made;
  std::vector<unsigned> key{unsigned(to.color.pixelFormat),unsigned(to.depth.pixelFormat),samples,color};
  for (const auto &t : to.extra) if (t) key.push_back(unsigned(t.pixelFormat));
  const unsigned count = key.size()-3;
  auto &state = made[key];
  if (!state) {
    auto d = [MTLRenderPipelineDescriptor new];
    d.vertexFunction = filler(@"corner");
    d.rasterSampleCount = samples;
    std::string source = "#include <metal_stdlib>\nusing namespace metal;\nstruct Colors{\n", values;
    for (unsigned i=0; i<count; ++i) {
      const auto n = std::to_string(i);
      source += "float4 v" + n + " [[color(" + n + ")]];\n";
      values += (i ? ",c[" : "c[") + n + "]";
      d.colorAttachments[i].pixelFormat = i ? to.extra[i-1].pixelFormat : to.color.pixelFormat;
      d.colorAttachments[i].writeMask = color ? MTLColorWriteMaskAll : MTLColorWriteMaskNone;
    }
    source += "};\nfragment Colors wipe(constant float4 *c [[buffer(0)]]){return {" + values + "};}";
    d.fragmentFunction = count == 1 ? filler(@"plain") : [library(source) newFunctionWithName:@"wipe"];
    if (to.depth)
      d.depthAttachmentPixelFormat = to.depth.pixelFormat;
    if (hasStencil(to.depth))
      d.stencilAttachmentPixelFormat = to.depth.pixelFormat;
    state = build(d);
  }
  Raster wipe{};
  wipe.stencil = 7u | (2u << 9); // Always, Replace on pass
  wipe.masks = 0xffff;
  unsigned flags = (clear.depth ? 1u << 10 : NoDepth | NoWrite) |
                   (clear.stencil ? StencilTest : 0);
  [pass setRenderPipelineState:state];
  [pass setDepthStencilState:depthState(flags, wipe)];
  [pass setStencilReferenceValue:stencilValue];
  [pass setDepthBias:0 slopeScale:0 clamp:0];
  [pass setCullMode:MTLCullModeNone];
  [pass setFragmentBytes:clear.colors.values length:count*16 atIndex:0];
  [pass drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
}
API void lights(const float *data, unsigned bytes) {
  std::vector<char> all(16384);
  std::memcpy(all.data(), data, std::min<size_t>(bytes, all.size()));
  current->lights = buffer(all.data(), all.size());
}
API int compileProgram(unsigned key, const char *vertex, const char *fragment) {
  Program p;
  const auto units = findUnits(vertex, fragment);
  p.samplers = units.own;
  std::unordered_map<std::string, unsigned> varyings;
  for (int i = 0; i < 2; ++i) {
    auto &stage = p.stages[i] =
        translate(i ? fragment : vertex, !i, varyings, units.units);
    (i ? p.fragment : p.vertex) =
        [library(stage.source) newFunctionWithName:@"main0"];
    need(i ? p.fragment : p.vertex, "Missing shader entry point");
    p.sources[i] = findSources(stage.members, units, p.params);
  }
  current->programs[key] = std::move(p);
  return 1;
}
API const char *programInputs(unsigned key) {
  const auto &p = current->programs.at(key);
  return listInputs(p.samplers, p.params);
}
API void upload(unsigned id, const Vertex *v, unsigned nv, const unsigned *ix,
                unsigned ni) {
  auto &m = current->meshes[id];
  m.vertices = buffer(v, nv * sizeof(Vertex));
  m.indices = buffer(ix, ni * sizeof(unsigned));
  m.count = ni;
}
// Copies pixels into one level of a texture.
static void fillLevel(id<MTLTexture> t, int level, int w, int h, int d,
                      const void *data, unsigned pixel, unsigned layer = 0, unsigned x = 0, unsigned y = 0,
                      id<MTLBlitCommandEncoder> blit = nil) {
  if (!blit) blit = uploading();
  const auto from = buffer(data, size_t(w) * h * d * pixel);
  const bool array = t.textureType == MTLTextureType2DArray;
  for (int i = 0; i < (array ? d : 1); ++i)
    [blit copyFromBuffer:from
                 sourceOffset:size_t(i) * w * h * pixel
            sourceBytesPerRow:w * pixel
          sourceBytesPerImage:size_t(w) * h * pixel
                   sourceSize:MTLSizeMake(w, h, array ? 1 : d)
                    toTexture:t
             destinationSlice:t.textureType == MTLTextureType3D ? 0 : layer + i
             destinationLevel:level
            destinationOrigin:MTLOriginMake(x, y, t.textureType == MTLTextureType3D ? layer : 0)];
}
#include "blocks.hpp"

namespace blocks {
static MTLPixelFormat internal(unsigned format, bool srgb) {
  if (format != RGBA) {
    const bool mobile = format - ASTC < 14 || format == ETC1 ||
                        (format >= R11 && format <= ETC2A);
    if (mobile ? ![gpu supportsFamily:MTLGPUFamilyApple2] : !gpu.supportsBCTextureCompression)
      return MTLPixelFormatInvalid;
  }
  switch (format) {
  case RGBA: return srgb ? MTLPixelFormatRGBA8Unorm_sRGB : MTLPixelFormatRGBA8Unorm;
  case RGB1: case BC1: return srgb ? MTLPixelFormatBC1_RGBA_sRGB : MTLPixelFormatBC1_RGBA;
  case BC2: return srgb ? MTLPixelFormatBC2_RGBA_sRGB : MTLPixelFormatBC2_RGBA;
  case BC3: return srgb ? MTLPixelFormatBC3_RGBA_sRGB : MTLPixelFormatBC3_RGBA;
  case BC4: return MTLPixelFormatBC4_RUnorm;
  case BC4S: return MTLPixelFormatBC4_RSnorm;
  case BC5: return MTLPixelFormatBC5_RGUnorm;
  case BC5S: return MTLPixelFormatBC5_RGSnorm;
  case BC6: return MTLPixelFormatBC6H_RGBUfloat;
  case BC6S: return MTLPixelFormatBC6H_RGBFloat;
  case BC7: return srgb ? MTLPixelFormatBC7_RGBAUnorm_sRGB : MTLPixelFormatBC7_RGBAUnorm;
  case ETC1: case ETC2: return srgb ? MTLPixelFormatETC2_RGB8_sRGB : MTLPixelFormatETC2_RGB8;
  case ETC2A: return srgb ? MTLPixelFormatEAC_RGBA8_sRGB : MTLPixelFormatEAC_RGBA8;
  case R11: return MTLPixelFormatEAC_R11Unorm;
  case R11S: return MTLPixelFormatEAC_R11Snorm;
  case RG11: return MTLPixelFormatEAC_RG11Unorm;
  case RG11S: return MTLPixelFormatEAC_RG11Snorm;
  case ASTC+0: return srgb ? MTLPixelFormatASTC_4x4_sRGB : MTLPixelFormatASTC_4x4_LDR;
  case ASTC+1: return srgb ? MTLPixelFormatASTC_5x4_sRGB : MTLPixelFormatASTC_5x4_LDR;
  case ASTC+2: return srgb ? MTLPixelFormatASTC_5x5_sRGB : MTLPixelFormatASTC_5x5_LDR;
  case ASTC+3: return srgb ? MTLPixelFormatASTC_6x5_sRGB : MTLPixelFormatASTC_6x5_LDR;
  case ASTC+4: return srgb ? MTLPixelFormatASTC_6x6_sRGB : MTLPixelFormatASTC_6x6_LDR;
  case ASTC+5: return srgb ? MTLPixelFormatASTC_8x5_sRGB : MTLPixelFormatASTC_8x5_LDR;
  case ASTC+6: return srgb ? MTLPixelFormatASTC_8x6_sRGB : MTLPixelFormatASTC_8x6_LDR;
  case ASTC+7: return srgb ? MTLPixelFormatASTC_8x8_sRGB : MTLPixelFormatASTC_8x8_LDR;
  case ASTC+8: return srgb ? MTLPixelFormatASTC_10x5_sRGB : MTLPixelFormatASTC_10x5_LDR;
  case ASTC+9: return srgb ? MTLPixelFormatASTC_10x6_sRGB : MTLPixelFormatASTC_10x6_LDR;
  case ASTC+10: return srgb ? MTLPixelFormatASTC_10x8_sRGB : MTLPixelFormatASTC_10x8_LDR;
  case ASTC+11: return srgb ? MTLPixelFormatASTC_10x10_sRGB : MTLPixelFormatASTC_10x10_LDR;
  case ASTC+12: return srgb ? MTLPixelFormatASTC_12x10_sRGB : MTLPixelFormatASTC_12x10_LDR;
  case ASTC+13: return srgb ? MTLPixelFormatASTC_12x12_sRGB : MTLPixelFormatASTC_12x12_LDR;
  default: return MTLPixelFormatInvalid;
  }
}
static bool create(unsigned id, unsigned w, unsigned h, unsigned depth,
                   unsigned levels, unsigned format, unsigned how, bool cube, bool srgb) {
  const auto code = internal(format, srgb);
  const auto block = layout(format);
  if (code == MTLPixelFormatInvalid || w%block.x || h%block.y) return false;
  auto d = [MTLTextureDescriptor new];
  d.textureType = cube ? MTLTextureTypeCube :
                  (how & ArrayLayers) ? MTLTextureType2DArray : MTLTextureType2D;
  d.pixelFormat = code;
  d.width = w;
  d.height = h;
  d.arrayLength = cube ? 1 : depth;
  d.mipmapLevelCount = levels;
  d.storageMode = MTLStorageModePrivate;
  d.usage = MTLTextureUsageShaderRead;
  const auto made = [gpu newTextureWithDescriptor:d];
  if (!made) return false;
  current->textures[id] = {made, how, levels > 1};
  return true;
}
static void write(unsigned id, unsigned level, unsigned slice, unsigned w, unsigned h,
                  unsigned, const Byte *data, Layout layout) {
  const auto to = current->textures.at(id).data;
  const auto from = buffer(data, layout.size(w,h));
  [uploading() copyFromBuffer:from
                 sourceOffset:0
            sourceBytesPerRow:layout.row(w)
          sourceBytesPerImage:layout.size(w,h)
                   sourceSize:MTLSizeMake(w,h,1)
                    toTexture:to
             destinationSlice:slice
             destinationLevel:level
            destinationOrigin:MTLOriginMake(0,0,0)];
}
} // namespace blocks

API void texture(unsigned id, int w, int h, const void *data, bool srgb,
                 unsigned how) {
  const auto made = image(srgb ? MTLPixelFormatRGBA8Unorm_sRGB
                               : MTLPixelFormatRGBA8Unorm,
                          w, h, true);
  if (data) fillLevel(made, 0, w, h, 1, data, 4);
  else blank(made);
  if (data && made.mipmapLevelCount > 1)
    [uploading() generateMipmapsForTexture:made];
  current->textures[id] = {made, how, true};
}
// Replaces one generated level with one the author supplied.
API void textureLevel(unsigned id, int level, int w, int h, const void *data,
                      bool) {
  const auto t = current->textures.at(id).data;
  if (level < int(t.mipmapLevelCount))
    fillLevel(t, level, w, h, 1, data, 4);
}
// Which pixel format each channel count and kind uses, shared between
// dataTexture and dataTextureLevel so the two never drift.
static MTLPixelFormat dataFormat(unsigned channels, unsigned kind) {
  static constexpr MTLPixelFormat formats[][4] = {
      {MTLPixelFormatR8Unorm, MTLPixelFormatRG8Unorm, MTLPixelFormatRGBA8Unorm,
       MTLPixelFormatRGBA8Unorm},
      {MTLPixelFormatR16Float, MTLPixelFormatRG16Float,
       MTLPixelFormatRGBA16Float, MTLPixelFormatRGBA16Float},
      {MTLPixelFormatR32Float, MTLPixelFormatRG32Float,
       MTLPixelFormatRGBA32Float, MTLPixelFormatRGBA32Float}};
  return formats[kind][channels - 1];
}
API void cubeFace(unsigned id, int face, int size, unsigned channels, unsigned kind,
                  const void *data, bool srgb, unsigned how) {
  const bool mips = (how & GenerateMips) != 0;
  std::vector<char> padded;
  if (channels == 3) data = pad(data, size_t(size)*size, kind, padded);
  const unsigned stride = (channels==3 ? 4 : channels) << kind;
  auto &t = current->textures[id];
  if (!face) {
    const auto format = srgb ? MTLPixelFormatRGBA8Unorm_sRGB : dataFormat(channels,kind);
    t = {image(format,size,size,mips,MTLTextureTypeCube),how,mips};
  }
  fillLevel(t.data,0,size,size,1,data,stride,face);
  if (face==5 && mips && size>1) [uploading() generateMipmapsForTexture:t.data];
}
// One to four channels of bytes, half floats or floats, flat or in layers.
// The author supplies more levels with dataTextureLevel when how has Mips;
// GenerateMips asks for them instead. Either way, or if minFilter's own
// mipmap bits are set, the texture is allocated with its full mip chain
// up front: Metal, unlike GL, fixes a texture's level count at creation.
API void dataTexture(unsigned id, int w, int h, int d, unsigned channels,
                     unsigned kind, const void *data, unsigned how) {
  const unsigned width = 1u << kind, layers = std::max(1, d);
  // Only Mips or GenerateMips actually puts anything past level 0 in the
  // texture; a minFilter that merely asks to blend between levels, with
  // neither, would otherwise mark a single-level texture mippy and sample
  // whatever garbage Metal leaves the rest of its fixed-at-creation chain
  // holding. Mask the filter's own mip bits out of how too, so the stored
  // Texture (sampler() reads it back as t.how/t.mips) can't read them in.
  const bool mips = how & (Mips | GenerateMips);
  if (!mips)
    how &= ~(MipNearest | MipLinear);
  std::vector<char> padded;
  if (data && channels == 3)
    data = pad(data, size_t(w) * h * layers, kind, padded);
  const auto made = image(dataFormat(channels, kind), w, h, mips,
                          (how & ArrayLayers) ? MTLTextureType2DArray :
                          d ? MTLTextureType3D : MTLTextureType2D, layers);
  if (data) fillLevel(made, 0, w, h, layers, data, (channels == 3 ? 4 : channels) * width);
  else blank(made);
  if (data && (how & GenerateMips))
    [uploading() generateMipmapsForTexture:made];
  current->textures[id] = {made, how, mips};
}
// Replaces one generated or uploaded level of a data texture with one the
// author supplied, the way textureLevel does for an ordinary texture.
API void dataTextureRegion(unsigned id, int x, int y, int layer, int w, int h, unsigned channels,
                          unsigned kind, const void *data, unsigned how) {
  const auto t = current->textures.at(id).data;
  std::vector<char> padded;
  if (channels == 3)
    data = pad(data, size_t(w) * h, kind, padded);
  // Updates must follow earlier draws and clears. The uploads buffer
  // runs before the main command buffer and is only safe for new images.
  endPass();
  auto blit = [working() blitCommandEncoder];
  fillLevel(t, 0, w, h, 1, data, (channels == 3 ? 4 : channels) << kind, layer, x, y, blit);
  if (how & GenerateMips)
    [blit generateMipmapsForTexture:t];
  [blit endEncoding];
}
API void dataTextureLevel(unsigned id, int level, int w, int h, int d,
                          unsigned channels, unsigned kind,
                          const void *data) {
  const unsigned width = 1u << kind, layers = std::max(1, d);
  std::vector<char> padded;
  if (channels == 3)
    data = pad(data, size_t(w) * h * layers, kind, padded);
  const auto t = current->textures.at(id).data;
  if (level < int(t.mipmapLevelCount))
    fillLevel(t, level, w, h, layers, data,
              (channels == 3 ? 4 : channels) * width);
}
// Makes an empty texture to draw into. Its format is an entry in this table.
API bool attachment(unsigned id, int w, int h, unsigned format, bool cube,
                    unsigned how, unsigned layers) {
  static constexpr MTLPixelFormat formats[] = {
      MTLPixelFormatRGBA8Unorm, MTLPixelFormatRGBA16Float,
      MTLPixelFormatRG11B10Float, MTLPixelFormatDepth32Float,
      MTLPixelFormatDepth32Float, MTLPixelFormatRGBA32Float,
      MTLPixelFormatDepth32Float_Stencil8, MTLPixelFormatR8Unorm};
  const bool levels = format != 3 && format != 4 && format != 6 &&
                      (how & (Mips | GenerateMips));
  const auto made = image(formats[format], w, h, cube || levels,
                          (how & ArrayLayers) ? MTLTextureType2DArray :
                          layers ? MTLTextureType3D :
                          cube ? MTLTextureTypeCube : MTLTextureType2D,
                          layers ? layers : 1);
  blank(made);
  auto &t = current->textures[id] = {made, how, levels};
  if (isDepth(made)) {
    t.how = NearMin | NearMag;
    // Depth reads as red alone. Metal would repeat it in green and blue.
    t.view = [made
        newTextureViewWithPixelFormat:made.pixelFormat
                          textureType:made.textureType
                               levels:NSMakeRange(0, 1)
                               slices:NSMakeRange(0, 1)
                              swizzle:MTLTextureSwizzleChannelsMake(
                                          MTLTextureSwizzleRed,
                                          MTLTextureSwizzleZero,
                                          MTLTextureSwizzleZero,
                                          MTLTextureSwizzleOne)];
  }
  return true;
}
// Add a mip chain only when requested. Preserve the existing base image and
// keep already-created framebuffers pointing at the same colour attachment.
static void addLevels(unsigned key) {
  auto &c = *current;
  auto &t = c.textures.at(key);
  const auto old = t.data;
  if (old.mipmapLevelCount == 1 && !t.mips) {
    endPass();
    const bool volume = old.textureType == MTLTextureType3D;
    const auto made = image(old.pixelFormat, old.width, old.height, true,
                            old.textureType, volume ? old.depth : old.arrayLength);
    auto blit = [working() blitCommandEncoder];
    const NSUInteger slices = old.textureType == MTLTextureTypeCube ? 6 : old.arrayLength;
    [blit copyFromTexture:old sourceSlice:0 sourceLevel:0
                toTexture:made destinationSlice:0 destinationLevel:0
               sliceCount:slices levelCount:1];
    [blit endEncoding];
    for (auto &[_, target] : c.targets) {
      if (target.color == old) target.color = made;
      for (auto &extra : target.extra)
        if (extra == old) extra = made;
    }
    t.data = made;
  }
  t.mips = true;
}
// A single-level view gives viewport, scissor, copies and readback the
// level's actual dimensions and keeps the original texture available to sample.
static id<MTLTexture> attachmentView(unsigned key, unsigned level) {
  if (level) addLevels(key);
  const auto texture = current->textures.at(key).data;
  if (!level) return texture;
  const NSUInteger slices = texture.textureType == MTLTextureTypeCube ? 6 : texture.arrayLength;
  const auto view = [texture newTextureViewWithPixelFormat:texture.pixelFormat
                          textureType:texture.textureType levels:NSMakeRange(level,1)
                          slices:NSMakeRange(0,slices)];
  need(view, "Cannot create mip attachment view");
  return view;
}
API void cubeMipmaps(unsigned id) {
  addLevels(id);
  auto &t = current->textures.at(id);
  endPass();
  auto blit = [working() blitCommandEncoder];
  [blit generateMipmapsForTexture:t.data];
  [blit endEncoding];
  t.mips = true;
}
// Draws go to this target, or to the canvas if there is no such target.
API void bindTarget(unsigned id, unsigned face) {
  auto &c = *current;
  if (!c.targets.count(id))
    id = 0;
  if (c.target == id && c.face == face)
    return;
  endPass();
  c.target = id;
  c.face = face;
}
API void dropTarget(unsigned id) {
  if (current->target == id)
    bindTarget(0, 0);
  current->targets.erase(id);
}
// Joins textures into a target. Depth is a texture, a buffer of its own or
// nothing. The engine draws no stencil, so none is kept. As with WebGPU, a
// target whose depth is read gets one sample a pixel.
API bool makeTarget(unsigned id, unsigned color, unsigned depth, int w, int h,
                    bool own, bool stencil, int samples,
                    unsigned extras, const unsigned *colors, unsigned level) {
  auto &c = *current;
  const auto it = c.textures.find(color);
  if (it == c.textures.end())
    return false;
  Offscreen t{attachmentView(color,level)};
  if (extras > t.extra.size()) return false;
  for (unsigned i=0; i<extras; ++i)
    t.extra[i] = attachmentView(colors[i],level);
  const auto f = t.color.pixelFormat;
  // Whole floats can't be averaged, and a cube gets one sample, as in Three.
  const bool averaged =
      f != MTLPixelFormatRGBA32Float && f != MTLPixelFormatRG32Float &&
      f != MTLPixelFormatR32Float && t.color.textureType == MTLTextureType2D;
  const unsigned count = samples > 1 && !depth && averaged && !extras ? 4 : 1;
  if (count > 1) {
    t.many = image(t.color.pixelFormat, w, h, false, MTLTextureType2D, 1,
                   count);
    blank(t.many);
  }
  if (depth)
    t.depth = c.textures.at(depth).data;
  else if (own) {
    t.depth = image(stencil ? MTLPixelFormatDepth32Float_Stencil8 : MTLPixelFormatDepth32Float,
                    w, h, false, MTLTextureType2D, 1, count);
    blank(t.depth);
  }
  c.targets[id] = t;
  return true;
}
// The viewport, then the scissor box.
API void area(const int *box, bool scissor, float minDepth, float maxDepth) {
  current->minDepth = minDepth;
  current->maxDepth = maxDepth;
  std::copy_n(box, 4, current->viewport);
  std::copy_n(box + 4, 4, current->box);
  current->scissor = scissor;
}
// A browser shares its context with other code. Nothing shares this one.
API void forget() {}
API void reset() {}
API bool attribute(unsigned id, unsigned slot, unsigned width,
                   const float *data, unsigned count, unsigned divisor, unsigned stream) {
  if (slot >= 12 || width < 1 || width > 4 || !current->meshes.count(id))
    return false;
  auto &e = current->meshes.at(id).extra[slot];
  if (!stream) {
    e = {};
    return true;
  }
  auto &saved = current->attributes[stream];
  if (data)
    saved = {buffer(data, size_t(width) * count * sizeof(float)), width, divisor};
  e = saved;
  return e.data != nil;
}
API void dropAttribute(unsigned stream) { current->attributes.erase(stream); }
API int uploadCopies(unsigned id, const float *matrices, unsigned count,
                     const float *colors, unsigned tints) {
  const size_t size = size_t(count) * 64;
  std::vector<char> all(size + (colors ? size_t(tints) * 12 : 0));
  std::memcpy(all.data(), matrices, size);
  if (colors)
    std::memcpy(all.data() + size, colors, size_t(tints) * 12);
  const int winding = mirrors(matrices, count);
  current->batches[id] = {buffer(all.data(), all.size()), colors ? size : 0,
                          winding != 0};
  return winding;
}
API void dropCopies(unsigned id) { current->batches.erase(id); }
// Gives a slot one value for every vertex and copy.
API void constant(unsigned slot, float x, float y, float z, float w) {
  current->constants.at(slot) = {x, y, z, w};
}
API void setEye(const Eye *eye) { current->eye = *eye; }
API void setSun(const Sun *sun, unsigned texture) {
  current->sun = *sun;
  current->sunTexture = texture;
}
API void setLocal(const Local *local, unsigned texture) {
  current->local = *local;
  current->localTexture = texture;
}
static id<MTLSamplerState> sampler(unsigned how, bool mips, bool compare) {
  static std::unordered_map<unsigned, id<MTLSamplerState>> made;
  auto &state = made[samplerKey(how, mips, compare)];
  if (!state) {
    auto d = [MTLSamplerDescriptor new];
    const auto wrap = [&](unsigned bit) {
      return how & bit        ? MTLSamplerAddressModeRepeat
             : how & bit << 7 ? MTLSamplerAddressModeMirrorRepeat
                              : MTLSamplerAddressModeClampToEdge;
    };
    d.minFilter = how & NearMin ? MTLSamplerMinMagFilterNearest
                                : MTLSamplerMinMagFilterLinear;
    d.magFilter = how & NearMag ? MTLSamplerMinMagFilterNearest
                                : MTLSamplerMinMagFilterLinear;
    // minFilter's own mipmap half, independent of minFilter's base texel
    // choice above - matches three's Nearest/LinearMipmapNearest/
    // MipmapLinearFilter distinction. Needs levels to actually exist
    // (mips), same as GL_*_MIPMAP_* filters do.
    d.mipFilter = !mips                ? MTLSamplerMipFilterNotMipmapped
                 : how & MipNearest    ? MTLSamplerMipFilterNearest
                 : how & MipLinear     ? MTLSamplerMipFilterLinear
                                       : MTLSamplerMipFilterNotMipmapped;
    if (mips && !compare) d.maxAnisotropy = anisotropy(how);
    d.sAddressMode = wrap(RepeatS);
    d.tAddressMode = wrap(RepeatT);
    d.rAddressMode = wrap(RepeatR);
    if (compare)
      d.compareFunction = MTLCompareFunctionLessEqual;
    state = [gpu newSamplerStateWithDescriptor:d];
  }
  return state;
}
// Something of the right kind for a sampler that has been given no texture.
static id<MTLTexture> empty(Form shape) {
  static id<MTLTexture> made[int(Form::Count)];
  auto &t = made[int(shape)];
  if (!t) {
    const auto type = shape == Form::Array ? MTLTextureType2DArray
                      : shape == Form::Solid ? MTLTextureType3D
                      : shape == Form::Cube ? MTLTextureTypeCube
                                             : MTLTextureType2D;
    auto d = [MTLTextureDescriptor new];
    d.textureType = type;
    d.pixelFormat = shape == Form::Depth ? MTLPixelFormatDepth32Float
                                          : MTLPixelFormatRGBA8Unorm;
    d.storageMode = MTLStorageModeShared;
    d.usage = MTLTextureUsageShaderRead;
    t = [gpu newTextureWithDescriptor:d];
    const unsigned char black[] = {0, 0, 0, 255};
    const float far = 1;
    for (int i = 0; i < (shape == Form::Cube ? 6 : 1); ++i)
      [t replaceRegion:MTLRegionMake3D(0, 0, 0, 1, 1, 1)
            mipmapLevel:0
                  slice:i
              withBytes:shape == Form::Depth ? (const void *)&far : black
            bytesPerRow:4
          bytesPerImage:4];
  }
  return t;
}
static void bindTextures(const Call &call, const Program &p) {
  const auto &c = *current;
  for (int i = 0; i < 2; ++i)
    for (const auto &[unit, shape] : p.stages[i].samplers) {
      Texture t;
      if (unit == 12 && c.backdrop && call.textures[12] == keep)
        t = {c.backdrop, 0, true};
      else {
        const auto it = c.textures.find(
            unit == 13 && call.local && call.textures[13] == keep
                ? c.localTexture
            : unit == 14 && call.sun && call.textures[14] == keep
                ? c.sunTexture
                : call.textures[unit]);
        if (it != c.textures.end())
          t = it->second;
      }
      const auto type = shape == Form::Array ? MTLTextureType2DArray
                      : shape == Form::Solid ? MTLTextureType3D
                        : shape == Form::Cube ? MTLTextureTypeCube
                                               : MTLTextureType2D;
      const bool compare = shape == Form::Depth;
      if (!t.data || t.data.textureType != type ||
          (compare && !isDepth(t.data)))
        t = {empty(shape), 0, false};
      const auto how = sampler(compare ? 0 : t.how, t.mips, compare);
      if (t.view && !compare)
        t.data = t.view;
      if (i) {
        [pass setFragmentTexture:t.data atIndex:unit];
        [pass setFragmentSamplerState:how atIndex:unit];
      } else {
        [pass setVertexTexture:t.data atIndex:unit];
        [pass setVertexSamplerState:how atIndex:unit];
      }
    }
}
static void setBlock(bool fragment, const void *data, size_t size,
                     unsigned at) {
  // Metal takes up to 4 KB directly.
  if (size > 4096) {
    const auto held = buffer(data, size);
    fragment ? [pass setFragmentBuffer:held offset:0 atIndex:at]
             : [pass setVertexBuffer:held offset:0 atIndex:at];
  } else
    fragment ? [pass setFragmentBytes:data length:size atIndex:at]
             : [pass setVertexBytes:data length:size atIndex:at];
}
static void bindLoose(const Call &call, const Program &p) {
  const auto &c = *current;
  static std::vector<char> block;
  for (int i = 0; i < 2; ++i) {
    const auto &stage = p.stages[i];
    if (!stage.size)
      continue;
    block.assign(stage.size, 0);
    fillLoose(block.data(), stage.members, p.sources[i], call, c.eye, c.sun,
              c.local);
    setBlock(i, block.data(), block.size(), LooseData);
  }
}
static id<MTLRenderPipelineState> pipeline(Program &p, const Mesh &mesh,
                                           const Batch *batch,
                                           unsigned flags, const Raster &raster) {
  const auto to = surface();
  const unsigned samples = samplesNow(),
                 blend = flags & (Additive | Transparent | NoColor | AlphaCoverage);
  std::array<unsigned, 34> key{unsigned(to.color.pixelFormat),
                               unsigned(to.depth.pixelFormat),
                               samples,
                               blend,
                               batch ? batch->colors ? 2u : 1u : 0u};
  key[25] = raster.blend;
  for (unsigned i=0; i<raster.count(); ++i) key[26+i] = raster.outputs[i];
  for (const unsigned at : p.stages[0].inputs)
    if (at >= 4 && at < 16 && !(batch && at >= 11)) {
      const auto &e = mesh.extra[at - 4];
      key[5 + at - 4] = e.data ? e.width | e.divisor << 3 | e.storageStride << 24 : 8u << 28;
    }
  for (size_t i=0; i<to.extra.size() && to.extra[i]; ++i)
    key[18+i] = unsigned(to.extra[i].pixelFormat);
  auto &made = p.pipelines[key];
  if (made)
    return made;
  auto d = [MTLRenderPipelineDescriptor new];
  d.vertexFunction = p.vertex;
  d.fragmentFunction = p.fragment;
  d.rasterSampleCount = samples;
  auto layout = [MTLVertexDescriptor vertexDescriptor];
  layout.layouts[VertexData].stride = sizeof(Vertex);
  static constexpr MTLVertexFormat formats[] = {
      MTLVertexFormatFloat, MTLVertexFormatFloat2, MTLVertexFormatFloat3,
      MTLVertexFormatFloat4};
  const auto place = [&](unsigned at, unsigned from, unsigned width,
                         unsigned offset) {
    layout.attributes[at].format = formats[width - 1];
    layout.attributes[at].offset = offset;
    layout.attributes[at].bufferIndex = from;
  };
  const auto step = [&](unsigned from, unsigned stride, int every) {
    layout.layouts[from].stride = stride;
    layout.layouts[from].stepFunction = every < 0 ? MTLVertexStepFunctionConstant
                                        : every ? MTLVertexStepFunctionPerInstance
                                                : MTLVertexStepFunctionPerVertex;
    layout.layouts[from].stepRate = every < 0 ? 0 : std::max(1, every);
  };
  for (const unsigned at : p.stages[0].inputs) {
    if (at < 4)
      place(at, VertexData, at == 3 ? 2 : 3, 12 * at);
    else if (batch && at == 15) {
      place(at, Tints, 3, 0);
      step(Tints, batch->colors ? 12 : 16, batch->colors ? 1 : -1);
    } else if (batch && at >= 11) {
      place(at, Copies, 4, 16 * (at - 11));
      step(Copies, 64, 1);
    } else {
      const auto &e = mesh.extra[at - 4];
      place(at, at, e.data ? e.width : 4, 0);
      step(at, e.data ? (e.storageStride ? e.storageStride : e.width) * 4 : 16,
           e.data ? int(e.divisor) : -1);
    }
  }
  d.vertexDescriptor = layout;
  auto color = d.colorAttachments[0];
  color.pixelFormat = to.color.pixelFormat;
  for (size_t i=0; i<to.extra.size() && to.extra[i]; ++i)
    d.colorAttachments[i+1].pixelFormat = to.extra[i].pixelFormat;
  if (to.depth)
    d.depthAttachmentPixelFormat = to.depth.pixelFormat;
  if (hasStencil(to.depth))
    d.stencilAttachmentPixelFormat = to.depth.pixelFormat;
  d.alphaToCoverageEnabled = samples > 1 && (flags & AlphaCoverage);
  static constexpr MTLBlendFactor factors[] = {
      MTLBlendFactorZero, MTLBlendFactorOne, MTLBlendFactorSourceColor,
      MTLBlendFactorOneMinusSourceColor, MTLBlendFactorSourceAlpha,
      MTLBlendFactorOneMinusSourceAlpha, MTLBlendFactorDestinationAlpha,
      MTLBlendFactorOneMinusDestinationAlpha, MTLBlendFactorDestinationColor,
      MTLBlendFactorOneMinusDestinationColor, MTLBlendFactorSourceAlphaSaturated,
      MTLBlendFactorBlendColor, MTLBlendFactorOneMinusBlendColor,
      MTLBlendFactorBlendAlpha, MTLBlendFactorOneMinusBlendAlpha};
  static constexpr MTLBlendOperation ops[] = {
      MTLBlendOperationAdd, MTLBlendOperationSubtract, MTLBlendOperationReverseSubtract,
      MTLBlendOperationMin, MTLBlendOperationMax};
  for (size_t i = 0; i < 8; ++i) {
    auto target = d.colorAttachments[i];
    if (target.pixelFormat == MTLPixelFormatInvalid) break;
    if (flags & NoColor) target.writeMask = MTLColorWriteMaskNone;
    const BlendSettings b(raster, flags, i);
    if (!b.enabled) continue;
    target.blendingEnabled = YES;
    target.sourceRGBBlendFactor = factors[b.src()];
    target.destinationRGBBlendFactor = factors[b.dst()];
    target.sourceAlphaBlendFactor = factors[b.srcAlpha()];
    target.destinationAlphaBlendFactor = factors[b.dstAlpha()];
    target.rgbBlendOperation = ops[b.rgbOp()];
    target.alphaBlendOperation = ops[b.alphaOp()];
  }
  return made = build(d);
}
API void draw(Call *call) {
  auto &c = *current;
  const auto found = c.meshes.find(call->mesh);
  if (found == c.meshes.end() || call->mode > Strip || !call->size ||
      !validRange(call->first, call->size, found->second.count))
    return;
  const auto &m = found->second;
  auto &p = c.programs.at(call->program);
  const auto &at = placed(frameAt(call->depth), call->item);
  const Batch *batch = call->batch ? &c.batches.at(call->batch) : nullptr;
  const bool flip = (at.mirrored != 0) ^ (batch && batch->mirrored);
  fill(call->draw, at);
  const auto state = pipeline(p, m, batch, call->flags, call->raster);
  open();
  if (!aim(false))
    return;
  [pass setRenderPipelineState:state];
  const auto &raster = call->raster;
  const unsigned flags = hasStencil(surface().depth) ? call->flags : call->flags & ~StencilTest;
  [pass setDepthStencilState:depthState(flags, raster)];
  if (flags & StencilTest)
    [pass setStencilReferenceValue:raster.reference];
  [pass setDepthBias:raster.units slopeScale:raster.slope clamp:0];
  if (BlendSettings::constant(raster, call->flags).usesConstant()) {
    const auto *v = raster.constant;
    [pass setBlendColorRed:v[0] green:v[1] blue:v[2] alpha:v[3]];
  }
  [pass setCullMode:call->flags & Double ? MTLCullModeNone
                    : call->flags & Back ? MTLCullModeFront
                                         : MTLCullModeBack];
  // Drawing bottom row first turns every triangle the other way round.
  [pass setFrontFacingWinding:flip ? MTLWindingCounterClockwise
                                   : MTLWindingClockwise];
  [pass setVertexBuffer:m.vertices offset:0 atIndex:VertexData];
  for (int i = 0; i < 2; ++i)
    setBlock(i, &call->draw, sizeof(Draw), DrawData);
  [pass setVertexBuffer:c.lights offset:0 atIndex:LightData];
  [pass setFragmentBuffer:c.lights offset:0 atIndex:LightData];
  for (const auto slot : p.stages[0].storage)
    [pass setVertexBuffer:c.storage.at(c.storageInputs[slot]) offset:0 atIndex:DrawStorage::metal + slot];
  for (const auto slot : p.stages[1].storage)
    [pass setFragmentBuffer:c.storage.at(c.storageInputs[slot]) offset:0 atIndex:DrawStorage::metal + slot];
  bindLoose(*call, p);
  bindTextures(*call, p);
  for (const unsigned at : p.stages[0].inputs) {
    if (at < 4)
      continue;
    if (batch && at >= 11) {
      const float white[] = {1, 1, 1, 1};
      if (at < 15)
        [pass setVertexBuffer:batch->data offset:0 atIndex:Copies];
      else if (batch->colors)
        [pass setVertexBuffer:batch->data offset:batch->colors atIndex:Tints];
      else
        [pass setVertexBytes:white length:16 atIndex:Tints];
    } else if (const auto &e = m.extra[at - 4]; e.data)
      [pass setVertexBuffer:e.data offset:0 atIndex:at];
    else
      [pass setVertexBytes:c.constants[at - 4].data() length:16 atIndex:at];
  }
  static constexpr MTLPrimitiveType modes[] = {
      MTLPrimitiveTypeTriangle, MTLPrimitiveTypeLine, MTLPrimitiveTypePoint,
      MTLPrimitiveTypeLineStrip};
  [pass drawIndexedPrimitives:modes[call->mode]
                   indexCount:call->size
                    indexType:MTLIndexTypeUInt32
                  indexBuffer:m.indices
            indexBufferOffset:size_t(call->first) * 4
                instanceCount:call->copies];
}
// Isolate timed scopes only when requested. Completed handlers retain one
// number instead of the command buffer and all of its textures and meshes.
API void startTimestamp(unsigned type,unsigned index) {
  submit();
  current->activeTimes.emplace_back(type,index);
}
API void stopTimestamp(unsigned) {
  submit();
  current->activeTimes.pop_back();
}
API bool readTimestamps(unsigned type,unsigned count,double *out) {
  auto &c = *current;
  auto &pending = c.resolving[type];
  if (pending.empty()) pending.swap(c.timings[type]);
  std::fill_n(out,count,0.);
  for (const auto &entry : pending) {
    const auto time = entry.duration->load();
    if (time<0) return false;
    if (entry.index<count) out[entry.index] += time;
  }
  pending.clear();
  return true;
}
API void beginOcclusion(unsigned key, unsigned index, unsigned capacity) {
  auto &c = *current;
  auto &q = c.queries[key];
  if (!index) {
    const NSUInteger bytes = sizeof(uint64_t)*capacity;
    if (!c.freeQueries.empty()) {
      q.flags = c.freeQueries.back();
      c.freeQueries.pop_back();
    }
    if (q.flags.length<bytes)
      q.flags = [gpu newBufferWithLength:bytes options:MTLResourceStorageModeShared];
    need(q.flags,"Cannot allocate visibility results");
    std::memset(q.flags.contents,0,bytes);
  }
  if (q.flags!=c.visibility) {
    endPass();
    c.visibility = q.flags;
  }
  open();
  [pass setVisibilityResultMode:MTLVisibilityResultModeBoolean offset:sizeof(uint64_t)*index];
}
API void endOcclusion() {
  [pass setVisibilityResultMode:MTLVisibilityResultModeDisabled offset:0];
}
API void resolveOcclusion(unsigned key, unsigned) {
  auto &c = *current;
  auto &q = c.queries.at(key);
  endPass();
  c.visibility = nil;
  // The queue is ordered even if intervening nested passes have submitted.
  q.commands = working();
  submit();
}
API bool pollOcclusion(unsigned key,unsigned count,unsigned *out) {
  auto &c = *current;
  const auto &q = c.queries.at(key);
  if (q.commands.status < MTLCommandBufferStatusCompleted) return false;
  const auto data = static_cast<const uint64_t *>(q.flags.contents);
  for (unsigned i=0;i<count;++i)
    out[i] = q.commands.status==MTLCommandBufferStatusError || data[i]!=0;
  c.freeQueries.push_back(q.flags);
  c.queries.erase(key);
  return true;
}
API void finish() {}
API bool copyImage(unsigned src, unsigned dst, const TextureCopy *box) {
  auto &c = *current;
  const auto &b = *box;
  if (!c.textures.count(src) || !c.textures.count(dst)) return false;
  endPass();
  if (b.srcTarget && b.srcLevel) addLevels(src);
  if (b.dstTarget && b.dstLevel) addLevels(dst);
  const auto a = c.textures.at(src).data, d = c.textures.at(dst).data;
  if (a.pixelFormat!=d.pixelFormat || a.sampleCount!=1 || d.sampleCount!=1 ||
      (a==d && b.srcLevel==b.dstLevel) ||
      b.srcLevel>=a.mipmapLevelCount || b.dstLevel>=d.mipmapLevelCount) return false;
  const bool volume = a.textureType==MTLTextureType3D, solid = d.textureType==MTLTextureType3D;
  if (!b.flip) {
    const auto blit = [working() blitCommandEncoder];
    const unsigned count = volume && solid ? b.layers : 1;
    for (unsigned i=0;i<b.layers;i+=count)
      [blit copyFromTexture:a sourceSlice:(volume ? 0 : b.z+i) sourceLevel:b.srcLevel
               sourceOrigin:MTLOriginMake(b.x,b.y,volume ? b.z+i : 0)
                 sourceSize:MTLSizeMake(b.width,b.height,count)
                  toTexture:d destinationSlice:(solid ? 0 : b.r+i) destinationLevel:b.dstLevel
          destinationOrigin:MTLOriginMake(b.u,b.v,solid ? b.r+i : 0)];
    [blit endEncoding];
  } else {
    if (isDepth(a)) return false;
    static std::map<unsigned,id<MTLRenderPipelineState>> flips;
    auto &state = flips[2*unsigned(d.pixelFormat)+volume];
    if (!state) {
      auto pipeline = [MTLRenderPipelineDescriptor new];
      pipeline.vertexFunction = filler(@"corner");
      pipeline.fragmentFunction = filler(volume ? @"flipVolume" : @"flipCopy");
      pipeline.colorAttachments[0].pixelFormat = d.pixelFormat;
      state = build(pipeline);
    }
    const bool layered = a.textureType==MTLTextureTypeCube || a.textureType==MTLTextureType2DArray;
    for (unsigned i=0;i<b.layers;++i) {
      const auto view = layered ? [a newTextureViewWithPixelFormat:a.pixelFormat
          textureType:MTLTextureType2D levels:NSMakeRange(b.srcLevel,1) slices:NSMakeRange(b.z+i,1)] : a;
      const int offset[] = {int(b.x)-int(b.u),int(b.y+b.height+b.v-1),int(b.z+i),layered ? 0 : int(b.srcLevel)};
      auto desc = [MTLRenderPassDescriptor renderPassDescriptor];
      auto output = desc.colorAttachments[0];
      output.texture = d;
      output.level = b.dstLevel;
      if (solid) output.depthPlane = b.r+i;
      else output.slice = b.r+i;
      output.loadAction = MTLLoadActionLoad;
      output.storeAction = MTLStoreActionStore;
      auto draws = [working() renderCommandEncoderWithDescriptor:desc];
      [draws setRenderPipelineState:state];
      [draws setScissorRect:MTLScissorRect{b.u,b.v,b.width,b.height}];
      [draws setFragmentBytes:offset length:sizeof(offset) atIndex:0];
      [draws setFragmentTexture:view atIndex:0];
      [draws drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
      [draws endEncoding];
    }
  }
  submit();
  return true;
}
API bool copyFramebuffer(unsigned dest, int x, int y, int w, int h, int width,
                         int height, unsigned how, bool depth, int offsetY) {
  auto &c = *current;
  open();
  endPass();
  const auto from = depth ? surface().depth : surface().color;
  if (!from) return false;
  const auto format = depth ? MTLPixelFormatR32Float : from.pixelFormat;
  const bool mips = !depth && (how & GenerateMips);
  auto &to = c.textures[dest];
  if (!to.data || int(to.data.width) != width || int(to.data.height) != height ||
      to.data.pixelFormat != format || to.mips != mips)
    to = {image(format, width, height, mips), how, mips};
  to.how = how;
  if (!depth) {
    const auto blit = [working() blitCommandEncoder];
    [blit copyFromTexture:from
              sourceSlice:from.textureType == MTLTextureTypeCube || from.textureType == MTLTextureType2DArray ? c.face : 0
              sourceLevel:0
             sourceOrigin:MTLOriginMake(x, y, from.textureType == MTLTextureType3D ? c.face : 0)
               sourceSize:MTLSizeMake(w, h, 1)
                toTexture:to.data destinationSlice:0 destinationLevel:0
        destinationOrigin:MTLOriginMake(0, offsetY, 0)];
    [blit endEncoding];
  } else {
    // Both Metal surfaces store the bottom row first. Only the final
    // presentation pass flips the image for the window.
    static id<MTLRenderPipelineState> captures[2];
    const int kind = from.sampleCount > 1 ? 1 : 0;
    auto &state = captures[kind];
    if (!state) {
      auto d = [MTLRenderPipelineDescriptor new];
      d.vertexFunction = filler(@"corner");
      d.fragmentFunction = filler(kind ? @"depthSample" : @"depthCopy");
      d.colorAttachments[0].pixelFormat = format;
      state = build(d);
    }
    const int offset[] = {x, y-offsetY, 1, 1};
    auto d = [MTLRenderPassDescriptor renderPassDescriptor];
    d.colorAttachments[0].texture = to.data;
    d.colorAttachments[0].loadAction = MTLLoadActionLoad;
    d.colorAttachments[0].storeAction = MTLStoreActionStore;
    auto draws = [working() renderCommandEncoderWithDescriptor:d];
    [draws setRenderPipelineState:state];
    [draws setScissorRect:MTLScissorRect{0, NSUInteger(offsetY), NSUInteger(w), NSUInteger(h)}];
    [draws setFragmentBytes:offset length:sizeof(offset) atIndex:0];
    [draws setFragmentTexture:from atIndex:0];
    [draws drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    [draws endEncoding];
  }
  if (mips && to.data.mipmapLevelCount > 1) {
    auto blit = [working() blitCommandEncoder];
    [blit generateMipmapsForTexture:to.data];
    [blit endEncoding];
  }
  return true;
}

// Copies the frame drawn so far, with mips, for transmissive surfaces. The
// canvas is display-encoded, so its copy is read as sRGB, which makes filtering
// and the mip chain average light rather than encoded values.
API void backdrop(bool target, bool) {
  auto &c = *current;
  open();
  endPass();
  const auto from = surface().color;
  const int *v = c.viewport, w = from.width, h = from.height,
            x = std::clamp(v[0], 0, w - 1), y = std::clamp(v[1], 0, h - 1),
            across = std::clamp(v[2], 1, w - x), up = std::clamp(v[3], 1, h - y);
  const auto made = image(from.pixelFormat, across, up, true);
  const auto read =
      target || from.pixelFormat != MTLPixelFormatRGBA8Unorm
          ? made
             : [made newTextureViewWithPixelFormat:MTLPixelFormatRGBA8Unorm_sRGB];
  auto blit = [working() blitCommandEncoder];
  [blit copyFromTexture:from
            sourceSlice:(from.textureType == MTLTextureTypeCube || from.textureType == MTLTextureType2DArray) ? c.face : 0
            sourceLevel:0
           sourceOrigin:MTLOriginMake(x, y, from.textureType == MTLTextureType3D ? current->face : 0)
             sourceSize:MTLSizeMake(across, up, 1)
              toTexture:made
       destinationSlice:0
       destinationLevel:0
      destinationOrigin:MTLOriginMake(0, 0, 0)];
  if (made.mipmapLevelCount > 1)
    [blit generateMipmapsForTexture:read];
  [blit endEncoding];
  c.backdrop = read;
}
// Convolves the captured scene into a separate mip chain. See cpp/api.hpp.
static id<MTLRenderPipelineState> probeFor(MTLPixelFormat format) {
  static std::unordered_map<unsigned, id<MTLRenderPipelineState>> made;
  auto &probe = made[format];
  if (probe)
    return probe;
  std::unordered_map<std::string, unsigned> varyings;
  auto d = [MTLRenderPipelineDescriptor new];
  const auto vertex = translate(probeVertex, true, varyings, {}),
             fragment = translate(probeFragment, false, varyings, {});
  d.vertexFunction =
      [library(vertex.source) newFunctionWithName:@"main0"];
  d.fragmentFunction =
      [library(fragment.source) newFunctionWithName:@"main0"];
  d.colorAttachments[0].pixelFormat = format;
  return probe = build(d);
}
API bool compileProbe() { return probeFor(MTLPixelFormatRGBA16Float) != nil; }
API bool filterProbe(unsigned src, unsigned dst, int size, int levels, float blur, bool flipX) {
  auto &c = *current;
  if (src == dst || !c.textures.count(src) ||
      !c.textures.count(dst))
    return false;
  const auto from = c.textures.at(src).data;
  auto &to = c.textures.at(dst);
  const auto probe = probeFor(to.data.pixelFormat);
  endPass();
  for (int level = 0; level <= levels; ++level)
    for (int face = 0; face < 6; ++face) {
      auto d = [MTLRenderPassDescriptor renderPassDescriptor];
      auto color = d.colorAttachments[0];
      color.texture = to.data;
      color.slice = face;
      color.level = level;
      color.loadAction = MTLLoadActionDontCare;
      color.storeAction = MTLStoreActionStore;
      auto draws = [working() renderCommandEncoderWithDescriptor:d];
      [draws setRenderPipelineState:probe];
      const struct {
        int face;
        float rough, sourceX;
        int integral;
      } loose{face, probeRoughness(level,levels,blur), flipX ? -1.f : 1.f, level>levels-3};
      char block[16]{};
      std::memcpy(block, &loose, sizeof(loose));
      [draws setFragmentBytes:block length:16 atIndex:LooseData];
      [draws setFragmentTexture:from atIndex:0];
      [draws setFragmentSamplerState:sampler(MipLinear,c.textures.at(src).mips,false) atIndex:0];
      [draws drawPrimitives:MTLPrimitiveTypeTriangle
                vertexStart:0
                vertexCount:3];
      [draws endEncoding];
    }
  to.mips = true;
  return true;
}
static void readRegion(id<MTLTexture> from, int x, int y, int w, int h,
                       unsigned face, size_t row, void *out) {
  id<MTLBuffer> to = [gpu newBufferWithLength:row * h
                                      options:MTLResourceStorageModeShared];
  need(to, "Metal is out of memory");
  endPass();
  auto blit = [working() blitCommandEncoder];
  [blit copyFromTexture:from
                   sourceSlice:(from.textureType == MTLTextureTypeCube || from.textureType == MTLTextureType2DArray)
                                   ? face
                                   : 0
                   sourceLevel:0
                  sourceOrigin:MTLOriginMake(x, y, from.textureType == MTLTextureType3D ? face : 0)
                    sourceSize:MTLSizeMake(w, h, 1)
                      toBuffer:to
             destinationOffset:0
        destinationBytesPerRow:row
      destinationBytesPerImage:row * h];
  [blit endEncoding];
  submit(true);
  std::memcpy(out, to.contents, row * h);
}
API bool readTexture(unsigned key, int x, int y, int w, int h, unsigned face,
                     unsigned channels, unsigned kind, void *out) {
  const auto it = current->textures.find(key);
  if (it == current->textures.end() || kind > 2 ||
      (channels != 1 && channels != 2 && channels != 4)) return false;
  const auto from = it->second.data;
  if (!from || (from.pixelFormat != dataFormat(channels,kind) &&
      !(kind == 0 && channels == 4 && from.pixelFormat == MTLPixelFormatRGBA8Unorm_sRGB)) ||
      x < 0 || y < 0 || w < 1 || h < 1 || x + w > int(from.width) || y + h > int(from.height))
    return false;
  const auto layers = from.textureType == MTLTextureTypeCube ? 6 : std::max(from.depth,from.arrayLength);
  if (face >= layers) return false;
  readRegion(from,x,y,w,h,face,size_t(w) * (channels << kind),out);
  return true;
}
// Reads back part of whatever is being drawn to, bottom row first.
API bool readPixels(int x, int y, int w, int h, unsigned kind, void *out) {
  static constexpr MTLPixelFormat formats[] = {MTLPixelFormatRGBA8Unorm,
                                               MTLPixelFormatRGBA16Float,
                                               MTLPixelFormatRGBA32Float,
                                               MTLPixelFormatR8Unorm};
  const auto from = surface().color;
  if (!from || kind > 3 || from.pixelFormat != formats[kind] || x < 0 ||
      y < 0 || w < 1 || h < 1 || x + w > int(from.width) ||
      y + h > int(from.height))
    return false;
  const size_t row = size_t(w) * (kind == 3 ? 1 : 4u << kind);
  readRegion(from,x,y,w,h,current->face,row,out);
  // A canvas made without alpha is opaque, whatever was drawn.
  if (!current->target && !current->alpha)
    for (size_t i = 3; i < row * h; i += 4)
      static_cast<unsigned char *>(out)[i] = 255;
  return true;
}
API void release(unsigned id, bool texture) {
  if (texture)
    current->textures.erase(id);
  else
    current->meshes.erase(id);
}
API void destroy(int id) {
  if (!activate(id))
    return;
  endPass();
  contexts.erase(id);
  current = contexts.empty() ? nullptr : &contexts.begin()->second;
}
#include "metal-compute.hpp"
static JSObjectRef engine(JSContextRef js) {
  const auto object = shared::module(js);
#define BIND(name) shared::bind<name>(js, object, "_" #name);
  SHARED_BINDINGS(BIND) NATIVE_BINDINGS(BIND) METAL_COMPUTE_BINDINGS(BIND)
  BIND(create) BIND(resize)
#undef BIND
#define BIND(name) shared::bind<nodes3d::name>(js, object, "_" #name);
  NODE_BINDINGS(BIND)
#undef BIND
  // passes.hpp is already #included above (so these compile into this file
  // already), but unlike web.cpp/webgpu.cpp's emscripten exports, nothing
  // here reaches JS without an explicit BIND: these were missing, leaving
  // src/webgl.js's wrapper methods present but unusable on Metal.
#define BIND(name) shared::bind<cpp3::passes::name>(js, object, "_" #name);
  PASS_BINDINGS(BIND)
#undef BIND
  return object;
}
