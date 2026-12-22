// The Mac app's engine. It answers the same calls as cpp/web.cpp, so both run
// from the same JavaScript and the same shaders. Everything is drawn bottom row
// first, as WebGL stores it, and turned over when it reaches the window.
#pragma once
#include "compile.hpp"
#define API static
#include "api.hpp"
#include "bind.hpp"
#import <Metal/Metal.h>
#include <array>
#include <map>

constexpr unsigned Copies = 16, Tints = 17;
struct Mesh {
  id<MTLBuffer> vertices = nil, indices = nil;
  unsigned count = 0;
  struct Extra {
    id<MTLBuffer> data = nil;
    unsigned width = 0, divisor = 0;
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
};
struct Offscreen {
  id<MTLTexture> color = nil, depth = nil;
};
struct Param {
  std::string name;
  unsigned offset, size;
};
// Where one member of the loose block gets its value: from the engine, or from
// the values a material supplies.
struct Source {
  enum { Material, View, Position, Orthographic, Exposure, LogDepth, SunMatrix,
         SunParams, Probe, Radiance, LocalOn, Tile, Range, Filter, Matrix,
         Axes } from;
  unsigned offset;
};
struct Program {
  id<MTLFunction> vertex = nil, fragment = nil;
  Stage stages[2];
  std::vector<Source> sources[2];
  std::vector<Param> params;
  std::string samplers;
  std::map<std::array<unsigned, 18>, id<MTLRenderPipelineState>> pipelines;
};
struct Context {
  int width = 0, height = 0;
  bool alpha = false, preserve = false, drawn = false;
  unsigned samples = 1;
  id<MTLTexture> color = nil, sampled = nil, depth = nil, backdrop = nil;
  id<MTLBuffer> lights = nil;
  std::unordered_map<unsigned, Program> programs;
  std::unordered_map<unsigned, Mesh> meshes;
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
                            int layers = 1, unsigned samples = 1) {
  auto d = [MTLTextureDescriptor new];
  d.textureType = samples > 1 ? MTLTextureType2DMultisample : type;
  d.pixelFormat = format;
  d.width = w;
  d.height = h;
  d.depth = layers;
  d.sampleCount = samples;
  if (mips)
    d.mipmapLevelCount = 1 + int(std::log2(std::max(w, h)));
  d.storageMode = MTLStorageModePrivate;
  d.usage = MTLTextureUsageShaderRead | MTLTextureUsageRenderTarget |
            MTLTextureUsagePixelFormatView;
  id<MTLTexture> made = [gpu newTextureWithDescriptor:d];
  need(made, "Metal is out of memory");
  return made;
}
static bool isDepth(id<MTLTexture> t) {
  return t.pixelFormat == MTLPixelFormatDepth32Float;
}
// New textures start out empty, as they do in a browser.
static void blank(id<MTLTexture> t) {
  endPass();
  const int faces = t.textureType == MTLTextureTypeCube ? 6 : 1;
  for (int i = 0; i < faces; ++i) {
    auto d = [MTLRenderPassDescriptor renderPassDescriptor];
    if (isDepth(t)) {
      d.depthAttachment.texture = t;
      d.depthAttachment.loadAction = MTLLoadActionClear;
      d.depthAttachment.storeAction = MTLStoreActionStore;
      d.depthAttachment.clearDepth = 1;
    } else {
      d.colorAttachments[0].texture = t;
      d.colorAttachments[0].slice = i;
      d.colorAttachments[0].loadAction = MTLLoadActionClear;
      d.colorAttachments[0].storeAction = MTLStoreActionStore;
    }
    [[working() renderCommandEncoderWithDescriptor:d] endEncoding];
  }
}
API int activate(int id) {
  const auto it = contexts.find(id);
  if (it == contexts.end())
    return 0;
  if (current != &it->second)
    endPass();
  current = &it->second;
  return 1;
}
API int create(bool antialias, bool alpha, bool preserve) {
  static int serial = 0;
  auto &c = contexts[++serial];
  c.alpha = alpha;
  c.preserve = preserve;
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
  c.depth = image(MTLPixelFormatDepth32Float, w, h, false, MTLTextureType2D, 1,
                  c.samples);
  blank(c.depth);
  if (c.sampled)
    blank(c.sampled);
}
static Offscreen surface() {
  auto &c = *current;
  if (!c.target)
    return {c.color, c.depth};
  return c.targets.at(c.target);
}
struct Clear {
  bool color, depth;
  float value[4];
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
  const bool sampled = !c.target && c.sampled;
  color.texture = sampled ? c.sampled : to.color;
  color.resolveTexture = sampled ? to.color : nil;
  color.slice = to.color.textureType == MTLTextureTypeCube ? c.face : 0;
  color.loadAction =
      clear && clear->color ? MTLLoadActionClear : MTLLoadActionLoad;
  color.storeAction = sampled ? MTLStoreActionStoreAndMultisampleResolve
                              : MTLStoreActionStore;
  if (clear)
    color.clearColor = MTLClearColorMake(clear->value[0], clear->value[1],
                                         clear->value[2], clear->value[3]);
  if (to.depth) {
    d.depthAttachment.texture = to.depth;
    d.depthAttachment.loadAction =
        clear && clear->depth ? MTLLoadActionClear : MTLLoadActionLoad;
    d.depthAttachment.storeAction = MTLStoreActionStore;
    d.depthAttachment.clearDepth = 1;
  }
  pass = [working() renderCommandEncoderWithDescriptor:d];
  need(pass, "Metal could not start a pass");
  if (!c.target)
    c.drawn = true;
}
// Sets where in the target drawing lands. Returns false if that is nowhere.
static bool aim(bool whole) {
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
    [pass setViewport:{0, 0, double(w), double(h), 0, 1}];
  else
    [pass setViewport:{double(v[0]), double(v[1]), double(v[2]), double(v[3]),
                       0, 1}];
  return true;
}
static id<MTLDepthStencilState> depthState(unsigned flags) {
  static std::unordered_map<unsigned, id<MTLDepthStencilState>> made;
  auto &state = made[flags & (NoDepth | NoWrite)];
  if (!state) {
    auto d = [MTLDepthStencilDescriptor new];
    d.depthCompareFunction = flags & NoDepth ? MTLCompareFunctionAlways
                                             : MTLCompareFunctionLessEqual;
    // Without a depth test WebGL writes no depth either.
    d.depthWriteEnabled = !(flags & (NoDepth | NoWrite));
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
fragment float4 plain(Corner in [[stage_in]],constant float4 &c [[buffer(0)]]){return c;}
// The top row of the window comes first, where a drawing's comes last.
fragment float4 shown(Corner in [[stage_in]],texture2d<float> t [[texture(0)]],constant bool &alpha [[buffer(0)]]){
  constexpr sampler s(filter::nearest);
  float4 c=t.sample(s,float2(in.uv.x,in.uv.y));
  return alpha?c:float4(c.rgb,1.);
})");
  return [made newFunctionWithName:name];
}
API void clearFrame(bool color, bool depth, bool, float r, float g, float b,
                    float a) {
  auto &c = *current;
  const auto to = surface();
  const Clear clear{color, depth && to.depth, {r, g, b, a}};
  if (!clear.color && !clear.depth)
    return;
  if (!c.scissor) {
    endPass();
    open(&clear);
    return;
  }
  // Only the scissor box is cleared, so that has to be drawn.
  open();
  if (!aim(true))
    return;
  const unsigned samples = c.target ? 1 : c.samples;
  static std::map<std::array<unsigned, 4>, id<MTLRenderPipelineState>> made;
  auto &state = made[{unsigned(to.color.pixelFormat), to.depth != nil,
                      samples, color}];
  if (!state) {
    auto d = [MTLRenderPipelineDescriptor new];
    d.vertexFunction = filler(@"corner");
    d.fragmentFunction = filler(@"plain");
    d.rasterSampleCount = samples;
    d.colorAttachments[0].pixelFormat = to.color.pixelFormat;
    d.colorAttachments[0].writeMask =
        color ? MTLColorWriteMaskAll : MTLColorWriteMaskNone;
    if (to.depth)
      d.depthAttachmentPixelFormat = to.depth.pixelFormat;
    state = build(d);
  }
  static const auto always = [] {
    auto d = [MTLDepthStencilDescriptor new];
    d.depthWriteEnabled = YES;
    return [gpu newDepthStencilStateWithDescriptor:d];
  }();
  [pass setRenderPipelineState:state];
  [pass setDepthStencilState:clear.depth ? always
                                         : depthState(NoDepth | NoWrite)];
  [pass setCullMode:MTLCullModeNone];
  [pass setFragmentBytes:clear.value length:16 atIndex:0];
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
  const struct {
    const char *name;
    bool own;
    decltype(Source::from) from;
  } known[] = {{"viewMatrix", true, Source::View},
               {"cameraPosition", true, Source::Position},
               {"isOrthographic", true, Source::Orthographic},
               {"toneMappingExposure", true, Source::Exposure},
               {"logDepthBufFC", true, Source::LogDepth},
               {"sunMatrix", units.sun, Source::SunMatrix},
               {"sunParams", units.sun, Source::SunParams},
               {"probeView", units.probe, Source::View},
               {"probeParams", units.probe, Source::Probe},
               {"radianceInfo", units.radiance, Source::Radiance},
               {"localShadowOn", units.local, Source::LocalOn},
               {"localShadowTile", units.local, Source::Tile},
               {"localShadowRange", units.local, Source::Range},
               {"localShadowFilter", units.local, Source::Filter},
               {"localShadowMatrix", units.local, Source::Matrix},
               {"localShadowAxes", units.local, Source::Axes}};
  unsigned size = 0;
  for (int i = 0; i < 2; ++i) {
    auto &stage = p.stages[i] =
        translate(i ? fragment : vertex, !i, varyings, units.units);
    (i ? p.fragment : p.vertex) =
        [library(stage.source) newFunctionWithName:@"main0"];
    need(i ? p.fragment : p.vertex, "Missing shader entry point");
    for (const auto &m : stage.members) {
      const auto engine =
          std::find_if(std::begin(known), std::end(known),
                       [&](const auto &k) { return k.own && m.name == k.name; });
      if (engine != std::end(known)) {
        p.sources[i].push_back({engine->from, 0});
        continue;
      }
      auto param =
          std::find_if(p.params.begin(), p.params.end(),
                       [&](const Param &x) { return x.name == m.name; });
      if (param == p.params.end()) {
        p.params.push_back({m.name, size, m.count * m.columns * m.rows});
        param = p.params.end() - 1;
        size += param->size;
      }
      p.sources[i].push_back({Source::Material, param->offset});
    }
  }
  current->programs[key] = std::move(p);
  return 1;
}
API const char *programInputs(unsigned key) {
  static std::string text;
  const auto &p = current->programs.at(key);
  text = p.samplers;
  for (const auto &x : p.params)
    text += x.name + " " + std::to_string(x.offset) + " " +
            std::to_string(x.size) + "\n";
  return text.c_str();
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
                      const void *data, unsigned pixel) {
  const auto from = buffer(data, size_t(w) * h * d * pixel);
  [uploading() copyFromBuffer:from
                 sourceOffset:0
            sourceBytesPerRow:w * pixel
          sourceBytesPerImage:size_t(w) * h * pixel
                   sourceSize:MTLSizeMake(w, h, d)
                    toTexture:t
             destinationSlice:0
             destinationLevel:level
            destinationOrigin:MTLOriginMake(0, 0, 0)];
}
API void texture(unsigned id, int w, int h, const void *data, bool srgb,
                 unsigned how) {
  const auto made = image(srgb ? MTLPixelFormatRGBA8Unorm_sRGB
                               : MTLPixelFormatRGBA8Unorm,
                          w, h, true);
  fillLevel(made, 0, w, h, 1, data, 4);
  if (made.mipmapLevelCount > 1)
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
// One to four channels of bytes, half floats or floats, flat or in layers.
API void dataTexture(unsigned id, int w, int h, int d, unsigned channels,
                     unsigned kind, const void *data, unsigned how) {
  static constexpr MTLPixelFormat formats[][4] = {
      {MTLPixelFormatR8Unorm, MTLPixelFormatRG8Unorm, MTLPixelFormatRGBA8Unorm,
       MTLPixelFormatRGBA8Unorm},
      {MTLPixelFormatR16Float, MTLPixelFormatRG16Float,
       MTLPixelFormatRGBA16Float, MTLPixelFormatRGBA16Float},
      {MTLPixelFormatR32Float, MTLPixelFormatRG32Float,
       MTLPixelFormatRGBA32Float, MTLPixelFormatRGBA32Float}};
  const unsigned width = 1u << kind, layers = std::max(1, d);
  std::vector<char> padded;
  if (channels == 3) {
    // Metal has no three-channel formats.
    const size_t count = size_t(w) * h * layers;
    const unsigned char one[3][4] = {{255}, {0, 0x3c}, {0, 0, 0x80, 0x3f}};
    padded.resize(count * 4 * width);
    for (size_t i = 0; i < count; ++i) {
      std::memcpy(&padded[i * 4 * width],
                  static_cast<const char *>(data) + i * 3 * width, 3 * width);
      std::memcpy(&padded[(i * 4 + 3) * width], one[kind], width);
    }
    data = padded.data();
  }
  const auto made = image(formats[kind][channels - 1], w, h, false,
                          d ? MTLTextureType3D : MTLTextureType2D, layers);
  fillLevel(made, 0, w, h, layers, data, (channels == 3 ? 4 : channels) * width);
  current->textures[id] = {made, how, false};
}
// Makes an empty texture to draw into. Its format is an entry in this table.
API bool attachment(unsigned id, int w, int h, unsigned format, bool cube) {
  static constexpr MTLPixelFormat formats[] = {
      MTLPixelFormatRGBA8Unorm, MTLPixelFormatRGBA16Float,
      MTLPixelFormatRG11B10Float, MTLPixelFormatDepth32Float,
      MTLPixelFormatDepth32Float};
  const auto made = image(formats[format], w, h, cube,
                          cube ? MTLTextureTypeCube : MTLTextureType2D);
  blank(made);
  auto &t = current->textures[id] = {made};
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
API void cubeMipmaps(unsigned id) {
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
// nothing. The engine draws no stencil, so none is kept.
API bool makeTarget(unsigned id, unsigned color, unsigned depth, int w, int h,
                    bool own, bool) {
  auto &c = *current;
  const auto it = c.textures.find(color);
  if (it == c.textures.end())
    return false;
  Offscreen t{it->second.data};
  if (depth)
    t.depth = c.textures.at(depth).data;
  else if (own) {
    t.depth = image(MTLPixelFormatDepth32Float, w, h);
    blank(t.depth);
  }
  c.targets[id] = t;
  return true;
}
// The viewport, then the scissor box.
API void area(const int *box, bool scissor) {
  std::copy_n(box, 4, current->viewport);
  std::copy_n(box + 4, 4, current->box);
  current->scissor = scissor;
}
// A browser shares its context with other code. Nothing shares this one.
API void forget() {}
API void reset() {}
API bool attribute(unsigned id, unsigned slot, unsigned width,
                   const float *data, unsigned count, unsigned divisor) {
  if (slot >= 12 || width < 1 || width > 4 || !current->meshes.count(id))
    return false;
  auto &e = current->meshes.at(id).extra[slot];
  e = {};
  if (data)
    e = {buffer(data, size_t(width) * count * sizeof(float)), width, divisor};
  return true;
}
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
  auto &state = made[how | mips << 5 | compare << 6];
  if (!state) {
    auto d = [MTLSamplerDescriptor new];
    const auto wrap = [&](unsigned bit) {
      return how & bit ? MTLSamplerAddressModeRepeat
                       : MTLSamplerAddressModeClampToEdge;
    };
    d.minFilter = how & NearMin ? MTLSamplerMinMagFilterNearest
                                : MTLSamplerMinMagFilterLinear;
    d.magFilter = how & NearMag ? MTLSamplerMinMagFilterNearest
                                : MTLSamplerMinMagFilterLinear;
    d.mipFilter = mips && !(how & NearMin) ? MTLSamplerMipFilterLinear
                                           : MTLSamplerMipFilterNotMipmapped;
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
  static id<MTLTexture> made[4];
  auto &t = made[int(shape)];
  if (!t) {
    const auto type = shape == Form::Solid  ? MTLTextureType3D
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
      const auto type = shape == Form::Solid  ? MTLTextureType3D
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
  const auto *values = reinterpret_cast<const float *>(&call + 1);
  const float none[16]{}, on = call.local != 0;
  static std::vector<char> block;
  for (int i = 0; i < 2; ++i) {
    const auto &stage = p.stages[i];
    if (!stage.size)
      continue;
    block.assign(stage.size, 0);
    for (size_t j = 0; j < stage.members.size(); ++j) {
      const auto &m = stage.members[j];
      const auto &s = p.sources[i][j];
      const float *v = values + s.offset;
      switch (s.from) {
      case Source::Material: break;
      case Source::View: v = c.eye.view; break;
      case Source::Position: v = c.eye.position; break;
      case Source::Orthographic: v = &c.eye.orthographic; break;
      case Source::Exposure: v = &c.eye.exposure; break;
      case Source::LogDepth: v = &c.eye.logDepth; break;
      case Source::SunMatrix: v = c.sun.matrix; break;
      case Source::SunParams: v = call.sun ? c.sun.params : none; break;
      case Source::Probe: v = call.probe; break;
      case Source::Radiance: v = call.radiance; break;
      case Source::LocalOn: v = &on; break;
      case Source::Tile: v = c.local.tile; break;
      case Source::Range: v = c.local.range; break;
      case Source::Filter: v = c.local.filter; break;
      case Source::Matrix: v = c.local.matrix; break;
      case Source::Axes: v = c.local.axes; break;
      }
      for (unsigned n = 0; n < m.count; ++n)
        for (unsigned column = 0; column < m.columns; ++column)
          for (unsigned row = 0; row < m.rows; ++row, ++v) {
            char *to = &block[m.offset + n * m.stride + column * m.column +
                              row * 4];
            const int whole = int(*v);
            std::memcpy(to, m.whole ? (const void *)&whole : v, 4);
          }
    }
    setBlock(i, block.data(), block.size(), LooseData);
  }
}
static id<MTLRenderPipelineState> pipeline(Program &p, const Mesh &mesh,
                                           const Batch *batch,
                                           unsigned flags) {
  const auto to = surface();
  const unsigned samples = current->target ? 1 : current->samples,
                 blend = flags & (Additive | Transparent);
  std::array<unsigned, 18> key{unsigned(to.color.pixelFormat),
                               to.depth != nil,
                               samples,
                               blend,
                               batch ? batch->colors ? 2u : 1u : 0u};
  for (const unsigned at : p.stages[0].inputs)
    if (at >= 4 && at < 16 && !(batch && at >= 11)) {
      const auto &e = mesh.extra[at - 4];
      key[5 + at - 4] = e.data ? e.width | e.divisor << 3 : 8u << 28;
    }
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
      step(at, e.data ? e.width * 4 : 16, e.data ? int(e.divisor) : -1);
    }
  }
  d.vertexDescriptor = layout;
  auto color = d.colorAttachments[0];
  color.pixelFormat = to.color.pixelFormat;
  if (to.depth)
    d.depthAttachmentPixelFormat = to.depth.pixelFormat;
  if (blend) {
    color.blendingEnabled = YES;
    color.sourceRGBBlendFactor = MTLBlendFactorSourceAlpha;
    if (flags & Additive) {
      color.sourceAlphaBlendFactor = MTLBlendFactorSourceAlpha;
      color.destinationRGBBlendFactor = color.destinationAlphaBlendFactor =
          MTLBlendFactorOne;
    } else
      color.destinationRGBBlendFactor = color.destinationAlphaBlendFactor =
          MTLBlendFactorOneMinusSourceAlpha;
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
  const auto state = pipeline(p, m, batch, call->flags);
  open();
  if (!aim(false))
    return;
  [pass setRenderPipelineState:state];
  [pass setDepthStencilState:depthState(call->flags)];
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
API void finish() {}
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
            sourceSlice:from.textureType == MTLTextureTypeCube ? c.face : 0
            sourceLevel:0
           sourceOrigin:MTLOriginMake(x, y, 0)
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
API bool filterProbe(unsigned src, unsigned dst, int size, int levels) {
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
        float rough;
      } loose{face, float(level) / std::max(1, levels)};
      char block[16]{};
      std::memcpy(block, &loose, sizeof(loose));
      [draws setFragmentBytes:block length:16 atIndex:LooseData];
      [draws setFragmentTexture:from atIndex:0];
      [draws setFragmentSamplerState:sampler(0, true, false) atIndex:0];
      [draws drawPrimitives:MTLPrimitiveTypeTriangle
                vertexStart:0
                vertexCount:3];
      [draws endEncoding];
    }
  to.mips = true;
  return true;
}
// Reads back part of whatever is being drawn to, bottom row first.
API bool readPixels(int x, int y, int w, int h, unsigned kind, void *out) {
  static constexpr MTLPixelFormat formats[] = {MTLPixelFormatRGBA8Unorm,
                                               MTLPixelFormatRGBA16Float};
  const auto from = surface().color;
  if (!from || kind > 1 || from.pixelFormat != formats[kind] || x < 0 ||
      y < 0 || w < 1 || h < 1 || x + w > int(from.width) ||
      y + h > int(from.height))
    return false;
  const size_t row = size_t(w) * (kind ? 8 : 4);
  id<MTLBuffer> to = [gpu newBufferWithLength:row * h
                                      options:MTLResourceStorageModeShared];
  need(to, "Metal is out of memory");
  endPass();
  auto blit = [working() blitCommandEncoder];
  [blit copyFromTexture:from
                   sourceSlice:from.textureType == MTLTextureTypeCube
                                   ? current->face
                                   : 0
                   sourceLevel:0
                  sourceOrigin:MTLOriginMake(x, y, 0)
                    sourceSize:MTLSizeMake(w, h, 1)
                      toBuffer:to
             destinationOffset:0
        destinationBytesPerRow:row
      destinationBytesPerImage:row * h];
  [blit endEncoding];
  submit(true);
  std::memcpy(out, to.contents, row * h);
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
static JSObjectRef engine(JSContextRef js) {
  const auto object = shared::module(js);
#define BIND(name) shared::bind<name>(js, object, "_" #name);
  BIND(activate) BIND(create) BIND(resize) BIND(forget) BIND(reset)
  BIND(lights) BIND(compileProgram) BIND(programInputs) BIND(upload)
  BIND(texture) BIND(textureLevel) BIND(dataTexture) BIND(attachment)
  BIND(cubeMipmaps) BIND(bindTarget) BIND(dropTarget) BIND(makeTarget)
  BIND(area) BIND(clearFrame) BIND(attribute) BIND(uploadCopies)
  BIND(dropCopies) BIND(constant) BIND(setEye) BIND(setSun) BIND(setLocal)
  BIND(draw) BIND(finish) BIND(backdrop) BIND(compileProbe) BIND(filterProbe)
  BIND(readPixels) BIND(release) BIND(destroy)
  BIND(arrangeItems) BIND(replaceItem) BIND(placeItemCopy) BIND(sortQueue)
  BIND(uploadPlanes) BIND(packPlanes) BIND(measure) BIND(findNormals)
  BIND(movePoints) BIND(findPalette) BIND(rayReach) BIND(rayStrike)
  BIND(rayStruck) BIND(clipKeep) BIND(clipSample) BIND(clipDrop)
  BIND(shapeMake) BIND(shapeEdges) BIND(shapeTake) BIND(weld) BIND(toHalf)
  BIND(fromHalf)
#undef BIND
  return object;
}
