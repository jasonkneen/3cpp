// The WebGPU engine. It answers the same calls as cpp/web.cpp, so the same
// JavaScript drives both. Targets are drawn bottom row first, as WebGL stores
// them. The canvas can only be drawn top row first; see gpuFrame.
#include <emscripten.h>
#define API extern "C" EMSCRIPTEN_KEEPALIVE
#include "point-input.hpp"
#include "draw-storage.hpp"
#include "backend.hpp"
#include "passes.hpp"
#include <array>
#include <cmath>
#include <map>
#include <memory>
#include "render-bundles.hpp"

constexpr unsigned backdropUnit = 12;
struct Mesh {
  wgpu::Buffer vertices, indices;
  std::unordered_map<unsigned, wgpu::BindGroup> points;
  unsigned count = 0;
  // Whether the indices only count up from nothing.
  bool plain = false;
  struct Extra {
    wgpu::Buffer data;
    unsigned width = 0, count = 0;
    bool copies = false;
    // A storage buffer may also be bound as a vertex stream. Its owner
    // controls its lifetime, even when a mesh changes its attributes.
    unsigned storageStride = 0;
  } extra[12];
};
// Matrices for every copy, then optional colours, in one buffer.
struct Batch {
  wgpu::Buffer data;
  size_t colors = 0;
  unsigned count = 0;
  bool mirrored = false;
};
struct Texture {
  wgpu::Texture data;
  wgpu::TextureView view;
  unsigned how = 0;
  bool mips = false;
  unsigned serial = 0;
  Form shape = Form::Flat;
  // Whether it holds depth, and whether only its exact values can be read.
  bool deep = false, plain = false, foreign = false;
  std::vector<wgpu::TextureView> storageViews;
};
struct Offscreen {
  wgpu::Texture color, depth;
  wgpu::TextureFormat format{}, deep{};
  int width = 0, height = 0;
  bool own = false;
  // Draws go here when it has several samples a pixel, and end up in `color`.
  wgpu::Texture many;
  unsigned samples = 1;
  std::vector<wgpu::Texture> extra;
  unsigned level = 0;
};
// A program needs a different layout for each mix of texture kinds it is
// given: ones to compare, ones that cannot be smoothed, and the rest.
struct Layout {
  std::string kinds;
  wgpu::BindGroupLayout group;
  wgpu::PipelineLayout whole;
};
struct Input {
  unsigned at;
  bool matrix;
};
struct Program {
  wgpu::ShaderModule vertex, fragment;
  bool indexedPoints = false;
  std::vector<DrawStorage::Slot> reads;
  wgpu::BindGroupLayout pointLayout;
  Interface shape;
  std::vector<unsigned> units;
  std::vector<Source> sources;
  std::vector<Param> params;
  std::string samplers;
  std::vector<Input> inputs;
  std::vector<Layout> layouts;
  std::map<std::vector<unsigned>, wgpu::RenderPipeline> pipelines;
  std::map<std::vector<unsigned>, wgpu::BindGroup> groups;
};
// Values for the draws being recorded. They are sent just before the draws.
struct Chunk {
  wgpu::Buffer data;
  std::vector<char> bytes;
  size_t used = 0;
};
// Pipelines and uploaded resources belong to a device. The depth and
// multisample attachments, in contrast, follow their presentation surface.
struct CanvasSurface {
  wgpu::Surface surface;
  int width = 0, height = 0;
  wgpu::Texture sampled, depth;
};
// Timestamp each actual render/compute pass, including passes split by
// readback, masking, MSAA resolution or a nested render. The public call
// receives the sum of its passes under the inspector's original id.
struct Timings {
  static constexpr unsigned limit = 2048;
  wgpu::QuerySet set;
  wgpu::Buffer resolved, read;
  std::vector<unsigned> active, owners;
  wgpu::PassTimestampWrites marks;
  const wgpu::PassTimestampWrites *writes() {
    if (active.empty() || owners.size()>=limit/2) return nullptr;
    marks.querySet = set;
    marks.beginningOfPassWriteIndex = owners.size()*2;
    marks.endOfPassWriteIndex = owners.size()*2+1;
    owners.push_back(active.back());
    return &marks;
  }
};
struct Visibility {
  wgpu::QuerySet set;
  wgpu::Buffer resolved, read;
  unsigned capacity = 0;
  bool ready = false;
  std::vector<uint64_t> values;
};
struct Context : CanvasSurface {
  Timings timing[2];
  std::map<unsigned,std::shared_ptr<Visibility>> queries;
  std::vector<std::shared_ptr<Visibility>> freeQueries;
  wgpu::QuerySet visibility;
  wgpu::Device device;
  wgpu::Queue queue;
  unsigned canvas = 0;
  std::unordered_map<unsigned, CanvasSurface> parked;
  wgpu::TextureFormat format;
  bool alpha = false, smooth = false, stencil = false;
  unsigned samples = 1;
  Texture backdrop, empty[int(Form::Count)];
  wgpu::TextureFormat backdropAs{};
  wgpu::Buffer lights;
  std::vector<char> lit;
  std::unordered_map<unsigned, Program> programs;
  struct Kernel {
    wgpu::ComputePipeline pipeline;
    wgpu::Buffer params;
  };
  std::unordered_map<unsigned, Kernel> kernels;
  std::unordered_map<unsigned, wgpu::Buffer> storage;
  DrawStorage::Inputs storageInputs{};
  std::unordered_map<unsigned, Mesh> meshes;
  std::unordered_map<unsigned, Mesh::Extra> attributes;
  std::unordered_map<unsigned, Batch> batches;
  std::unordered_map<unsigned, Texture> textures;
  std::unordered_map<unsigned, Offscreen> targets;
  std::unordered_map<unsigned, wgpu::Sampler> samplers;
  std::map<unsigned, wgpu::RenderPipeline> shrinkers, probes, flips;
  wgpu::RenderPipeline captures[3];
  std::map<std::vector<unsigned>, wgpu::RenderPipeline> wipers;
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
  // A clear waits here for the pass that it starts.
  bool clearColor = false, clearDepth = false, clearStencil = false;
  AttachmentColors clearTo;
  float clearDepthValue = 1;
  unsigned clearStencilValue = 0;
  // What has been recorded and not yet sent.
  wgpu::CommandEncoder commands;
  wgpu::RenderPassEncoder pass;
  BundleCache bundles;
  // What the pass already has in place.
  WGPURenderPipeline pipeline = nullptr;
  WGPUBuffer vertices = nullptr, indices = nullptr;
  bool aimed = false, visible = false;
  std::vector<Chunk> chunks;
  size_t chunk = 0;
  // Recorded draws may still use these.
  std::vector<wgpu::Buffer> oldBuffers;
  std::vector<wgpu::Texture> oldTextures;
};
static std::map<int, Context> contexts;
static Context *current;

EM_JS(void, fail, (const char *message), { throw Error(UTF8ToString(message)); })
// naga is a WebAssembly module of its own. The result is ours to free.
EM_JS(char *, toWGSL, (const char *source, size_t length, unsigned stage),
      { return Module.translate(source, length, stage); })
EM_JS(void, haveRead, (int ticket, const void *pixels, size_t size),
      { Module.haveRead(ticket, pixels, size); })

static void drop(wgpu::Buffer &b) {
  if (b)
    current->oldBuffers.push_back(std::move(b));
  b = nullptr;
}
static void drop(wgpu::Texture &t) {
  if (t)
    current->oldTextures.push_back(std::move(t));
  t = nullptr;
}
static wgpu::Buffer buffer(const void *data, size_t size,
                           wgpu::BufferUsage usage) {
  wgpu::BufferDescriptor d;
  d.size = std::max<size_t>(16, (size + 3) / 4 * 4);
  d.usage = usage | wgpu::BufferUsage::CopyDst;
  auto made = current->device.CreateBuffer(&d);
  if (data && size)
    current->queue.WriteBuffer(made, 0, data, size);
  return made;
}
struct Kinds {
  int layers = 1;
  bool solid = false, cube = false, mips = false;
  unsigned samples = 1;
  wgpu::TextureFormat other = wgpu::TextureFormat::Undefined;
};
static wgpu::Texture image(wgpu::TextureFormat format, int w, int h,
                           wgpu::TextureUsage usage, const Kinds &s = {}) {
  wgpu::TextureDescriptor d;
  d.format = format;
  d.size = {unsigned(w), unsigned(h), s.cube ? 6u : unsigned(s.layers)};
  d.dimension =
      s.solid ? wgpu::TextureDimension::e3D : wgpu::TextureDimension::e2D;
  d.sampleCount = s.samples;
  d.mipLevelCount = s.mips
      ? 1 + int(std::log2(std::max({w,h,s.solid ? s.layers : 1}))) : 1;
  d.usage = usage;
  if (s.samples == 1) d.usage |= wgpu::TextureUsage::CopySrc | wgpu::TextureUsage::CopyDst;
  if (s.other != wgpu::TextureFormat::Undefined) {
    d.viewFormats = &s.other;
    d.viewFormatCount = 1;
  }
  return current->device.CreateTexture(&d);
}
constexpr auto readable = wgpu::TextureUsage::TextureBinding,
               drawable = wgpu::TextureUsage::RenderAttachment,
               writable = wgpu::TextureUsage::CopyDst,
               copyable = wgpu::TextureUsage::CopySrc;
static bool isCube(const wgpu::Texture &t) {
  return t.GetDimension() == wgpu::TextureDimension::e2D &&
         t.GetDepthOrArrayLayers() == 6;
}
static bool hasStencil(wgpu::TextureFormat f) {
  return f == wgpu::TextureFormat::Depth24PlusStencil8;
}
static void configureStencil(wgpu::DepthStencilState &d, const Raster &r) {
  using Compare = wgpu::CompareFunction;
  using Op = wgpu::StencilOperation;
  static constexpr Compare compare[] = {
      Compare::Never, Compare::Less, Compare::Equal, Compare::LessEqual,
      Compare::Greater, Compare::NotEqual, Compare::GreaterEqual, Compare::Always};
  static constexpr Op operations[] = {
      Op::Keep, Op::Zero, Op::Replace, Op::IncrementClamp,
      Op::DecrementClamp, Op::Invert, Op::IncrementWrap, Op::DecrementWrap};
  d.stencilReadMask = r.readMask();
  d.stencilWriteMask = r.writeMask();
  d.stencilFront.compare = compare[r.compare()];
  d.stencilFront.failOp = operations[r.fail()];
  d.stencilFront.depthFailOp = operations[r.depthFail()];
  d.stencilFront.passOp = operations[r.pass()];
  d.stencilBack = d.stencilFront;
}
static bool isDepth(wgpu::TextureFormat f) {
  return hasStencil(f) || f == wgpu::TextureFormat::Depth24Plus ||
         f == wgpu::TextureFormat::Depth32Float;
}
// Whether a shader can only read a texture's exact values.
static bool isPlain(wgpu::TextureFormat f) {
  return isDepth(f) ||
         (!current->smooth && (f == wgpu::TextureFormat::R32Float ||
                               f == wgpu::TextureFormat::RG32Float ||
                               f == wgpu::TextureFormat::RGBA32Float));
}
static wgpu::TextureView
viewOf(const wgpu::Texture &t, int level = -1, int face = 0,
       wgpu::TextureFormat format = wgpu::TextureFormat::Undefined,
       bool array = false) {
  wgpu::TextureViewDescriptor d;
  d.format = format;
  if (level >= 0) {
    d.dimension = t.GetDimension() == wgpu::TextureDimension::e3D
                      ? wgpu::TextureViewDimension::e3D : wgpu::TextureViewDimension::e2D;
    d.baseMipLevel = level;
    d.mipLevelCount = 1;
    d.baseArrayLayer = face;
    d.arrayLayerCount = 1;
  } else if (array)
    d.dimension = wgpu::TextureViewDimension::e2DArray;
  else if (isCube(t))
    d.dimension = wgpu::TextureViewDimension::Cube;
  return t.CreateView(&d);
}
// Each face of a cube is drawn with depth of its own.
static wgpu::TextureView depthView(const wgpu::Texture &t, unsigned face) {
  return isCube(t) ? viewOf(t, 0, face) : viewOf(t);
}
static unsigned textureSerial = 0;
static void keepTexture(Texture &at, wgpu::Texture data, unsigned how,
                        bool mips,
                        wgpu::TextureFormat format =
                            wgpu::TextureFormat::Undefined) {
  if (at.foreign)
    at.data = nullptr;
  drop(at.data);
  const auto stored = data.GetFormat();
  at = {data, viewOf(data, -1, 0, format, how & ArrayLayers), how, mips, ++textureSerial};
  // Render passes use both aspects. A sampler can only see depth.
  if (hasStencil(stored)) {
    wgpu::TextureViewDescriptor depth;
    depth.aspect = wgpu::TextureAspect::DepthOnly;
    depth.format = wgpu::TextureFormat::Depth24Plus;
    at.view = data.CreateView(&depth);
  }
  at.shape = data.GetDimension() == wgpu::TextureDimension::e3D ? Form::Solid
             : (how & ArrayLayers)                              ? Form::Array
             : isCube(data)                                     ? Form::Cube
                                                                : Form::Flat;
  at.deep = isDepth(stored);
  at.plain = isPlain(stored);
}

static wgpu::CommandEncoder &recording() {
  auto &c = *current;
  if (!c.commands)
    c.commands = c.device.CreateCommandEncoder();
  return c.commands;
}
static wgpu::RenderPassEncoder
beginPass(const wgpu::TextureView &color, wgpu::LoadOp load, int slice = -1) {
  wgpu::RenderPassColorAttachment to;
  if (slice >= 0) to.depthSlice = unsigned(slice);
  to.view = color;
  to.loadOp = load;
  to.storeOp = wgpu::StoreOp::Store;
  wgpu::RenderPassDescriptor d;
  d.colorAttachmentCount = 1;
  d.colorAttachments = &to;
  return recording().BeginRenderPass(&d);
}
static bool open();
API void finishBundle() {
  auto &c = *current;
  auto *run = c.bundles.active;
  c.bundles.active = nullptr;
  if (!run || !run->length || !c.pass) return;
  if (run->needsRecording()) {
    const auto *target = c.target ? &c.targets.at(c.target) : nullptr;
    std::vector<wgpu::TextureFormat> formats{target ? target->format : c.format};
    if (target)
      for (const auto &extra : target->extra) formats.push_back(extra.GetFormat());
    wgpu::RenderBundleEncoderDescriptor desc;
    desc.sampleCount = target ? target->samples : c.samples;
    desc.colorFormatCount = formats.size();
    desc.colorFormats = formats.data();
    desc.depthStencilFormat = target ? target->deep : c.depth.GetFormat();
    const auto encoder = c.device.CreateRenderBundleEncoder(&desc);
    run->draws.resize(run->length);
    for (auto &draw : run->draws) draw.encode(encoder);
    run->bundle = encoder.Finish();
  }
  c.pass.ExecuteBundles(1, &run->bundle);
  // Executing a bundle clears all pipeline, buffer and bind group state.
  c.pipeline = nullptr;
  c.vertices = c.indices = nullptr;
}
API void beginBundle(unsigned id, unsigned part, unsigned version) {
  finishBundle();
  current->bundles.begin(id, part, version);
}
static void endPass() {
  auto &c = *current;
  finishBundle();
  if (!c.pass && (c.clearColor || c.clearDepth || c.clearStencil))
    open();
  if (c.pass)
    c.pass.End();
  c.pass = nullptr;
}
static void submit() {
  auto &c = *current;
  endPass();
  if (c.commands) {
    for (size_t i = 0; i <= c.chunk && i < c.chunks.size(); ++i) {
      auto &chunk = c.chunks[i];
      if (chunk.used)
        c.queue.WriteBuffer(chunk.data, 0, chunk.bytes.data(), chunk.used);
      chunk.used = 0;
    }
    c.chunk = 0;
    const auto done = c.commands.Finish();
    c.commands = nullptr;
    c.queue.Submit(1, &done);
  }
  for (auto &b : c.oldBuffers)
    b.Destroy();
  for (auto &t : c.oldTextures)
    t.Destroy();
  c.oldBuffers.clear();
  c.oldTextures.clear();
}
// Finds room for one draw's values, all in one buffer.
static Chunk &room(size_t bytes) {
  auto &c = *current;
  constexpr size_t size = 1 << 20;
  while (c.chunk < c.chunks.size()) {
    auto &chunk = c.chunks[c.chunk];
    if (chunk.used + bytes <= chunk.bytes.size())
      return chunk;
    ++c.chunk;
  }
  auto &made = c.chunks.emplace_back();
  made.bytes.resize(std::max(size, bytes));
  made.data = buffer(nullptr, made.bytes.size(),
                     wgpu::BufferUsage::Uniform | wgpu::BufferUsage::Vertex |
                     wgpu::BufferUsage::Storage);
  return made;
}
static unsigned place(Chunk &chunk, const void *data, size_t size) {
  const size_t at = (chunk.used + 255) / 256 * 256;
  if (data)
    std::memcpy(&chunk.bytes[at], data, size);
  chunk.used = at + (size + 3) / 4 * 4;
  return at;
}

// A new depth buffer is as far away as it can be, as in WebGL.
static wgpu::Texture farthest(wgpu::Texture depth) {
  endPass();
  wgpu::RenderPassDepthStencilAttachment to;
  to.depthClearValue = 1;
  to.depthLoadOp = wgpu::LoadOp::Clear;
  to.depthStoreOp = wgpu::StoreOp::Store;
  if (hasStencil(depth.GetFormat())) {
    to.stencilClearValue = 0;
    to.stencilLoadOp = wgpu::LoadOp::Clear;
    to.stencilStoreOp = wgpu::StoreOp::Store;
  }
  wgpu::RenderPassDescriptor d;
  d.depthStencilAttachment = &to;
  for (unsigned face = 0; face < depth.GetDepthOrArrayLayers(); ++face) {
    to.view = depthView(depth, face);
    recording().BeginRenderPass(&d).End();
  }
  return depth;
}
API int activate(int id) {
  const auto it = contexts.find(id);
  if (it == contexts.end())
    return 0;
  current = &it->second;
  return 1;
}
// Takes over the device and the canvas, which JavaScript has set up.
API int create(WGPUDevice device, WGPUSurface surface, bool bgra,
               bool antialias, bool alpha, bool stencil) {
  static int serial = 0;
  auto &c = contexts[++serial];
  activate(serial);
  c.device = wgpu::Device::Acquire(device);
  c.queue = c.device.GetQueue();
  c.surface = wgpu::Surface::Acquire(surface);
  c.format = bgra ? wgpu::TextureFormat::BGRA8Unorm
                  : wgpu::TextureFormat::RGBA8Unorm;
  c.alpha = alpha;
  c.stencil = stencil;
  c.samples = antialias ? 4 : 1;
  c.smooth = c.device.HasFeature(wgpu::FeatureName::Float32Filterable);
  c.constants.fill({0, 0, 0, 1});
  c.lit.resize(16384);
  c.lights = buffer(c.lit.data(), c.lit.size(), wgpu::BufferUsage::Uniform);
  // What a sampler reads when it has been given no texture.
  const unsigned char black[] = {0, 0, 0, 255};
  for (const auto form : {Form::Flat, Form::Solid, Form::Cube, Form::Array}) {
    const bool cube = form == Form::Cube;
    const auto t =
        image(wgpu::TextureFormat::RGBA8Unorm, 1, 1, readable | writable,
              {.solid = form == Form::Solid, .cube = cube});
    wgpu::TexelCopyTextureInfo to;
    to.texture = t;
    const wgpu::TexelCopyBufferLayout from;
    const wgpu::Extent3D one{1, 1, 1};
    for (to.origin.z = 0; to.origin.z < (cube ? 6 : 1); ++to.origin.z)
      c.queue.WriteTexture(&to, black, 4, &from, &one);
    keepTexture(c.empty[int(form)], t, form == Form::Array ? ArrayLayers : 0, false);
  }
  keepTexture(c.empty[int(Form::Depth)],
              farthest(image(wgpu::TextureFormat::Depth24Plus, 1, 1,
                             readable | drawable)),
              0, false);
  return serial;
}
// A switch only imports a JS surface on first use. Flush work recorded
// against the outgoing surface while it is still current.
API bool selectCanvas(unsigned key, WGPUSurface surface) {
  auto &c = *current;
  if (c.canvas == key)
    return true;
  if (!surface && !c.parked.count(key))
    return false;
  submit();
  CanvasSurface &active = c;
  c.parked.emplace(c.canvas, std::move(active));
  if (surface) {
    active = {};
    active.surface = wgpu::Surface::Acquire(surface);
  } else {
    active = std::move(c.parked.at(key));
    c.parked.erase(key);
  }
  c.canvas = key;
  c.aimed = false;
  return true;
}
static void discardCanvas(CanvasSurface &target) {
  drop(target.sampled);
  drop(target.depth);
  target.surface.Unconfigure();
}
API void removeCanvas(unsigned key) {
  auto &parked = current->parked;
  if (auto it = parked.find(key); it != parked.end()) {
    discardCanvas(it->second);
    parked.erase(it);
  }
}
// Gives the canvas new buffers when its size changes.
API void resize(int w, int h) {
  auto &c = *current;
  if ((c.width == w && c.height == h) || w < 1 || h < 1)
    return;
  submit();
  c.width = w;
  c.height = h;
  drop(c.sampled);
  drop(c.depth);
  if (c.samples > 1)
    c.sampled = image(c.format, w, h, drawable, {.samples = c.samples});
  const auto format = c.stencil ? wgpu::TextureFormat::Depth24PlusStencil8
                                : wgpu::TextureFormat::Depth24Plus;
  c.depth = farthest(image(format, w, h, drawable | readable, {.samples = c.samples}));
}
// The canvas has a different texture for each frame.
static wgpu::Texture shown() {
  wgpu::SurfaceTexture now;
  current->surface.GetCurrentTexture(&now);
  return now.texture;
}
static Offscreen surface() {
  auto &c = *current;
  if (!c.target)
    return {c.samples > 1 ? c.sampled : shown(), c.depth};
  return c.targets.at(c.target);
}
static unsigned samplesNow() {
  const auto &c = *current;
  return c.target ? c.targets.at(c.target).samples : c.samples;
}
// Starts drawing to the current target, unless that has been done.
static bool open() {
  auto &c = *current;
  if (c.pass)
    return true;
  const auto to = surface();
  if (!to.color)
    return false;
  std::vector<wgpu::RenderPassColorAttachment> colors(1 + to.extra.size());
  auto &color = colors[0];
  if (to.color.GetDimension() == wgpu::TextureDimension::e3D) {
    color.view = viewOf(to.color, to.level);
    color.depthSlice = c.face;
  } else color.view = viewOf(to.color, to.level, c.face);
  if (to.many) {
    color.resolveTarget = color.view;
    color.view = viewOf(to.many);
  } else if (!c.target && c.samples > 1)
    color.resolveTarget = viewOf(shown());
  color.loadOp = c.clearColor ? wgpu::LoadOp::Clear : wgpu::LoadOp::Load;
  color.storeOp = wgpu::StoreOp::Store;
  const auto clearColor = [&](unsigned i) {
    const auto v = c.clearTo[i];
    return wgpu::Color{v[0],v[1],v[2],v[3]};
  };
  color.clearValue = clearColor(0);
  wgpu::RenderPassDescriptor d;
  for (size_t i=0; i<to.extra.size(); ++i) {
    auto &attachment = colors[i+1];
    if (to.extra[i].GetDimension() == wgpu::TextureDimension::e3D) {
      attachment.view = viewOf(to.extra[i], to.level);
      attachment.depthSlice = c.face;
    } else attachment.view = viewOf(to.extra[i], to.level, c.face);
    attachment.loadOp = color.loadOp;
    attachment.storeOp = color.storeOp;
    attachment.clearValue = clearColor(i+1);
  }
  d.colorAttachmentCount = colors.size();
  d.colorAttachments = colors.data();
  wgpu::RenderPassDepthStencilAttachment depth;
  if (to.depth) {
    depth.view = depthView(to.depth, c.face);
    depth.depthClearValue = c.clearDepthValue;
    depth.depthLoadOp = c.clearDepth ? wgpu::LoadOp::Clear : wgpu::LoadOp::Load;
    depth.depthStoreOp = wgpu::StoreOp::Store;
    if (hasStencil(to.depth.GetFormat())) {
      depth.stencilClearValue = c.clearStencilValue;
      depth.stencilLoadOp = c.clearStencil ? wgpu::LoadOp::Clear : wgpu::LoadOp::Load;
      depth.stencilStoreOp = wgpu::StoreOp::Store;
    }
    d.depthStencilAttachment = &depth;
  }
  d.timestampWrites = c.timing[0].writes();
  d.occlusionQuerySet = c.visibility;
  c.pass = recording().BeginRenderPass(&d);
  c.pipeline = nullptr;
  c.vertices = c.indices = nullptr;
  c.clearColor = c.clearDepth = c.clearStencil = c.aimed = false;
  return true;
}
static void size(int &w, int &h) {
  const auto &c = *current;
  w = c.width;
  h = c.height;
  if (c.target) {
    const auto &t = c.targets.at(c.target);
    w = t.width;
    h = t.height;
  }
}
// Sets where in the target drawing lands. Returns false if that is nowhere.
static bool aim(bool whole, float clearDepth = 1) {
  auto &c = *current;
  if (c.aimed && !whole)
    return c.visible;
  int w, h;
  size(w, h);
  const int *v = c.viewport;
  int x0 = 0, y0 = 0, x1 = w, y1 = h;
  if (c.scissor) {
    x0 = std::clamp(c.box[0], 0, w);
    y0 = std::clamp(c.box[1], 0, h);
    x1 = std::clamp(c.box[0] + c.box[2], x0, w);
    y1 = std::clamp(c.box[1] + c.box[3], y0, h);
  }
  c.aimed = !whole;
  c.visible = x1 > x0 && y1 > y0 && (whole || (v[2] > 0 && v[3] > 0));
  if (!c.visible)
    return false;
  // The canvas counts its rows from the top.
  const auto row = [&](int y, int rows) { return c.target ? y : h - y - rows; };
  c.pass.SetScissorRect(x0, row(y0, y1 - y0), x1 - x0, y1 - y0);
  if (whole)
    c.pass.SetViewport(0, 0, w, h, 0, clearDepth);
  else
    c.pass.SetViewport(v[0], row(v[1], v[3]), v[2], v[3], c.minDepth, c.maxDepth);
  return true;
}
static wgpu::ShaderModule module(const char *wgsl) {
  wgpu::ShaderSourceWGSL source;
  source.code = wgsl;
  wgpu::ShaderModuleDescriptor d;
  d.nextInChain = &source;
  return current->device.CreateShaderModule(&d);
}
static wgpu::BindGroup group(const wgpu::BindGroupLayout &layout,
                             const std::vector<wgpu::BindGroupEntry> &entries) {
  wgpu::BindGroupDescriptor d;
  d.layout = layout;
  d.entryCount = entries.size();
  d.entries = entries.data();
  return current->device.CreateBindGroup(&d);
}
static wgpu::BindGroupEntry bind(unsigned at, const wgpu::Buffer &buffer,
                                 size_t size, size_t offset = 0) {
  wgpu::BindGroupEntry e;
  e.binding = at;
  e.buffer = buffer;
  e.offset = offset;
  e.size = size;
  return e;
}
static wgpu::BindGroupEntry bind(unsigned at, const wgpu::TextureView &view) {
  wgpu::BindGroupEntry e;
  e.binding = at;
  e.textureView = view;
  return e;
}
static wgpu::BindGroupEntry bind(unsigned at, const wgpu::Sampler &sampler) {
  wgpu::BindGroupEntry e;
  e.binding = at;
  e.sampler = sampler;
  return e;
}
static wgpu::Sampler sampler(unsigned how, bool mips, bool compare = false) {
  auto &made = current->samplers[samplerKey(how, mips, compare)];
  if (made)
    return made;
  const auto wrap = [&](unsigned bit) {
    return how & bit        ? wgpu::AddressMode::Repeat
           : how & bit << 7 ? wgpu::AddressMode::MirrorRepeat
                            : wgpu::AddressMode::ClampToEdge;
  };
  const auto filter = [&](unsigned bit) {
    return how & bit ? wgpu::FilterMode::Nearest : wgpu::FilterMode::Linear;
  };
  wgpu::SamplerDescriptor d;
  d.addressModeU = wrap(RepeatS);
  d.addressModeV = wrap(RepeatT);
  d.addressModeW = wrap(RepeatR);
  d.minFilter = filter(NearMin);
  d.magFilter = filter(NearMag);
  if (mips && !compare) d.maxAnisotropy = anisotropy(how);
  // minFilter's own mipmap half, independent of its base texel choice
  // above - matches three's Nearest/LinearMipmapNearest/MipmapLinearFilter
  // distinction. WebGPU has no "unmipmapped" filter mode, so a flat
  // minFilter (neither bit) is pinned to level 0 with lodMaxClamp instead,
  // same as when the texture has no chain to read (!mips) - mipmapFilter
  // must still read Nearest then, or a sampler that is really flat becomes
  // a filtering one, which a non-filtering binding (depth compare, or an
  // unfilterable float format) refuses to accept at all.
  d.mipmapFilter = how & MipLinear ? wgpu::MipmapFilterMode::Linear
                                   : wgpu::MipmapFilterMode::Nearest;
  if (!mips || !(how & (MipNearest | MipLinear)))
    d.lodMaxClamp = .25;
  if (compare)
    d.compare = wgpu::CompareFunction::LessEqual;
  return made = current->device.CreateSampler(&d);
}
// A pipeline for a pass that covers its whole target.
static wgpu::RenderPipeline cover(const wgpu::ShaderModule &vertex,
                                  const wgpu::ShaderModule &fragment,
                                  wgpu::TextureFormat format) {
  wgpu::ColorTargetState color;
  color.format = format;
  wgpu::FragmentState f;
  f.module = fragment;
  f.targetCount = 1;
  f.targets = &color;
  wgpu::RenderPipelineDescriptor d;
  d.vertex.module = vertex;
  d.fragment = &f;
  return current->device.CreateRenderPipeline(&d);
}
// A 3D texture is one volume, not a stack of independent array layers.
// One attachment slice receives a trilinear sample at its voxel centres.
// The instance id carries the destination plane without per-slice uniforms.
static void shrinkVolume(const wgpu::Texture &t, wgpu::TextureFormat format) {
  auto &made = current->shrinkers[unsigned(format) | (1u << 31)];
  if (!made) {
    const auto shader = module(R"(
struct V {
 @builtin(position) position:vec4f,
 @location(0) @interpolate(flat) slice:u32,
}
@vertex fn v(@builtin(vertex_index) i:u32,@builtin(instance_index) z:u32)->V {
 return V(vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.),z);
}
@group(0) @binding(0) var t:texture_3d<f32>;
@group(0) @binding(1) var s:sampler;
@fragment fn f(v:V)->@location(0) vec4f {
 let size=vec3f(max(vec3u(1u),textureDimensions(t)/2u));
 return textureSampleLevel(t,s,vec3f(v.position.xy,f32(v.slice)+0.5)/size,0.);
})");
    made = cover(shader,shader,format);
  }
  endPass();
  for (unsigned level=1; level<t.GetMipLevelCount(); ++level) {
    const auto dst = viewOf(t,level);
    const auto src = group(made.GetBindGroupLayout(0),
                           {bind(0,viewOf(t,level-1)),bind(1,sampler(0,false))});
    const unsigned slices = std::max(1u,t.GetDepthOrArrayLayers() >> level);
    for (unsigned slice=0; slice<slices; ++slice) {
      const auto pass = beginPass(dst,wgpu::LoadOp::Clear,slice);
      pass.SetPipeline(made);
      pass.SetBindGroup(0,src);
      pass.Draw(3,1,0,slice);
      pass.End();
    }
  }
}
// WebGPU makes no mips of its own. Each level is drawn from the one above it.
static void shrink(const wgpu::Texture &t, wgpu::TextureFormat format) {
  if (t.GetMipLevelCount() < 2) return;
  if (t.GetDimension() == wgpu::TextureDimension::e3D)
    return shrinkVolume(t,format);
  auto &made = current->shrinkers[unsigned(format)];
  if (!made) {
    const auto both = module(R"(
@vertex fn v(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
@group(0) @binding(0) var t:texture_2d<f32>;
@group(0) @binding(1) var s:sampler;
@fragment fn f(@builtin(position) p:vec4f)->@location(0) vec4f{
 return textureSampleLevel(t,s,p.xy/vec2f(max(vec2u(1u),textureDimensions(t)/2u)),0.);})");
    made = cover(both, both, format);
  }
  endPass();
  for (unsigned face = 0; face < t.GetDepthOrArrayLayers(); ++face)
    for (unsigned level = 1; level < t.GetMipLevelCount(); ++level) {
      const auto pass =
          beginPass(viewOf(t, level, face, format), wgpu::LoadOp::Clear);
      pass.SetPipeline(made);
      pass.SetBindGroup(0, group(made.GetBindGroupLayout(0),
                                 {bind(0, viewOf(t, level - 1, face, format)),
                                  bind(1, sampler(0, false))}));
      pass.Draw(3);
      pass.End();
    }
}
API void clearFrame(bool color, bool depth, bool stencil, float r, float g, float b,
                    float a, float depthValue, unsigned stencilValue,
                    const float *colors) {
  auto &c = *current;
  finishBundle();
  if (!c.scissor) {
    if (c.pass)
      endPass();
    if (depth) {
      c.clearDepth = true;
      c.clearDepthValue = depthValue;
    }
    if (stencil) {
      c.clearStencil = true;
      c.clearStencilValue = stencilValue;
    }
    if (color) {
      c.clearColor = true;
      c.clearTo = AttachmentColors(r,g,b,a,colors);
    }
    return;
  }
  // Only the scissor box is cleared, so that has to be drawn.
  const auto to = surface();
  depth &= to.depth != nullptr;
  stencil = stencil && to.depth && hasStencil(to.depth.GetFormat());
  if ((!color && !depth && !stencil) || !open() || !aim(true, depthValue))
    return;
  const unsigned samples = samplesNow();
  std::vector<unsigned> key{unsigned(to.color.GetFormat()),
      to.depth ? unsigned(to.depth.GetFormat()) : 0, samples, color, depth, stencil};
  for (const auto &t : to.extra) key.push_back(unsigned(t.GetFormat()));
  const unsigned count = 1 + to.extra.size();
  auto &made = c.wipers[key];
  if (!made) {
    std::vector<wgpu::ColorTargetState> targets(count);
    std::string source = R"(
@vertex fn v(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),1.,1.);}
struct Colors {
)";
    std::string writes;
    for (unsigned i=0; i<count; ++i) {
      const auto n = std::to_string(i);
      source += "@location(" + n + ") value" + n + ":vec4f,\n";
      writes += "out.value" + n + "=c[" + n + "];\n";
      targets[i].format = i ? to.extra[i-1].GetFormat() : to.color.GetFormat();
      if (!color) targets[i].writeMask = wgpu::ColorWriteMask::None;
    }
    source += "}\n@group(0) @binding(0) var<uniform> c:array<vec4f," +
              std::to_string(count) + ">;\n@fragment fn f()->Colors{var out:Colors;\n" +
              writes + "return out;}";
    const auto both = module(source.c_str());
    wgpu::FragmentState f;
    f.module = both;
    f.targetCount = count;
    f.targets = targets.data();
    wgpu::DepthStencilState d;
    wgpu::RenderPipelineDescriptor p;
    if (to.depth) {
      d.format = to.depth.GetFormat();
      d.depthWriteEnabled = depth;
      d.depthCompare = wgpu::CompareFunction::Always;
      if (stencil) {
        d.stencilFront.compare = wgpu::CompareFunction::Always;
        d.stencilFront.passOp = wgpu::StencilOperation::Replace;
        d.stencilBack = d.stencilFront;
        d.stencilWriteMask = 0xff;
      }
      p.depthStencil = &d;
    }
    p.vertex.module = both;
    p.fragment = &f;
    p.multisample.count = samples;
    made = c.device.CreateRenderPipeline(&p);
  }
  const AttachmentColors values(r,g,b,a,colors);
  auto &chunk = room(512);
  const auto at = place(chunk, values.values, count*16);
  c.pass.SetPipeline(made);
  if (stencil) c.pass.SetStencilReference(stencilValue);
  c.pipeline = nullptr;
  c.pass.SetBindGroup(0, group(made.GetBindGroupLayout(0),
                               {bind(0, chunk.data, count*16, at)}));
  c.pass.Draw(3);
}
API void lights(const float *data, unsigned bytes) {
  auto &c = *current;
  std::vector<char> all(c.lit.size());
  std::memcpy(all.data(), data, std::min<size_t>(bytes, all.size()));
  if (all == c.lit)
    return;
  // Draws already recorded need the old ones.
  submit();
  c.lit = std::move(all);
  c.queue.WriteBuffer(c.lights, 0, c.lit.data(), c.lit.size());
}
static std::string stageText(const std::string &source, bool vertex) {
  char *wgsl = toWGSL(source.data(), source.size(), vertex);
  auto text = readTables(wgsl);
  std::free(wgsl);
  return text;
}
static wgpu::ShaderModule stage(const std::string &source, bool vertex) {
  return module(stageText(source, vertex).c_str());
}
// The public shader builder uses exactly the same interface, point expansion,
// varying locations and translation as the render pipeline. It creates no
// GPU modules and consumes no program IDs.
static std::pair<std::string, std::string>
programText(Program &p, const std::string &vs, const std::string &fs) {
  const auto wrong = findInterface(vs, fs, p.shape);
  if (!wrong.empty())
    fail(wrong.c_str());
  std::vector<std::string> varyings;
  if (fs.find("gl_PointCoord") != std::string::npos)
    varyings.push_back("gl_PointCoord");
  p.reads = DrawStorage::find(vs, fs);
  p.indexedPoints = vs.find("#define CPP3_INDEXED_POINTS") != std::string::npos;
  auto input = vs;
  if (p.indexedPoints) {
    input = rename(input, "gl_VertexID", "int(cpp3PointId)");
    input = rename(input, "gl_InstanceID", "int(cpp3CopyId)");
  }
  auto vertex = toVulkan(std::move(input), true, p.shape, varyings);
  if (p.indexedPoints)
    vertex = pointInputs(std::move(vertex));
  return {stageText(vertex, true),
          stageText(toVulkan(fs, false, p.shape, varyings), false)};
}
EM_JS(void, reportShaders, (const char *vs, const char *fs), {
  Module.shaderTexts = [UTF8ToString(vs), UTF8ToString(fs)];
})
API void buildWGSL(const char *vertex, const char *fragment) {
  Program p;
  const auto text = programText(p, withFrame(vertex), withFrame(fragment));
  reportShaders(text.first.c_str(), text.second.c_str());
}
API int compileProgram(unsigned key, const char *vertex, const char *fragment) {
  Program p;
  const auto units = findUnits(vertex, fragment);
  p.samplers = units.own;
  const auto vs = withFrame(vertex), fs = withFrame(fragment);
  const auto text = programText(p, vs, fs);
  p.vertex = module(text.first.c_str());
  p.fragment = module(text.second.c_str());
  // The last unit given for a name is the one that counts.
  for (const auto &s : p.shape.samplers) {
    unsigned unit = 0;
    for (const auto &[name, at] : units.units)
      if (name == s.name)
        unit = at;
    p.units.push_back(unit);
  }
  p.sources = findSources(p.shape.members, units, p.params);
  eachWord(vs, "layout", [&](Reader &r, std::string &) {
    if (!r.take("(location="))
      return false;
    const unsigned at = std::atoi(r.word().c_str());
    if (at >= 4 && r.take(") in "))
      p.inputs.push_back({at, r.word() == "mat4"});
    return false;
  });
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
  drop(m.vertices);
  drop(m.indices);
  m.points.clear();
  m.vertices = buffer(v, nv * sizeof(Vertex),
                      wgpu::BufferUsage::Vertex | wgpu::BufferUsage::Storage);
  m.indices = buffer(ix, ni * sizeof(unsigned),
                     wgpu::BufferUsage::Index | wgpu::BufferUsage::Storage);
  m.count = ni;
  m.plain = true;
  for (unsigned i = 0; i < ni && m.plain; ++i)
    m.plain = ix[i] == i;
}
static void fillLevel(const wgpu::Texture &t, int level, int w, int h, int d,
                      const void *data, unsigned pixel, unsigned slice = 0, unsigned x = 0, unsigned y = 0) {
  wgpu::TexelCopyTextureInfo to;
  to.texture = t;
  to.mipLevel = level;
  to.origin = {x,y,slice};
  wgpu::TexelCopyBufferLayout from;
  from.bytesPerRow = w * pixel;
  from.rowsPerImage = h;
  const wgpu::Extent3D size{unsigned(w), unsigned(h), unsigned(d)};
  current->queue.WriteTexture(&to, data, size_t(w) * h * d * pixel, &from,
                              &size);
}
#include "blocks.hpp"

namespace blocks {
static wgpu::TextureFormat internal(unsigned format, bool srgb) {
  using F = wgpu::TextureFormat;
  using Feature = wgpu::FeatureName;
  if (format != RGBA) {
    const auto feature = format - ASTC < 14 ? Feature::TextureCompressionASTC :
      format == ETC1 || (format >= R11 && format <= ETC2A) ? Feature::TextureCompressionETC2 :
      Feature::TextureCompressionBC;
    if (!current->device.HasFeature(feature)) return F::Undefined;
  }
  switch (format) {
  case RGBA: return srgb ? F::RGBA8UnormSrgb : F::RGBA8Unorm;
  case RGB1: case BC1: return srgb ? F::BC1RGBAUnormSrgb : F::BC1RGBAUnorm;
  case BC2: return srgb ? F::BC2RGBAUnormSrgb : F::BC2RGBAUnorm;
  case BC3: return srgb ? F::BC3RGBAUnormSrgb : F::BC3RGBAUnorm;
  case BC4: return F::BC4RUnorm;
  case BC4S: return F::BC4RSnorm;
  case BC5: return F::BC5RGUnorm;
  case BC5S: return F::BC5RGSnorm;
  case BC6: return F::BC6HRGBUfloat;
  case BC6S: return F::BC6HRGBFloat;
  case BC7: return srgb ? F::BC7RGBAUnormSrgb : F::BC7RGBAUnorm;
  case ETC1: case ETC2: return srgb ? F::ETC2RGB8UnormSrgb : F::ETC2RGB8Unorm;
  case ETC2A: return srgb ? F::ETC2RGBA8UnormSrgb : F::ETC2RGBA8Unorm;
  case R11: return F::EACR11Unorm;
  case R11S: return F::EACR11Snorm;
  case RG11: return F::EACRG11Unorm;
  case RG11S: return F::EACRG11Snorm;
  case ASTC+0: return srgb ? F::ASTC4x4UnormSrgb : F::ASTC4x4Unorm;
  case ASTC+1: return srgb ? F::ASTC5x4UnormSrgb : F::ASTC5x4Unorm;
  case ASTC+2: return srgb ? F::ASTC5x5UnormSrgb : F::ASTC5x5Unorm;
  case ASTC+3: return srgb ? F::ASTC6x5UnormSrgb : F::ASTC6x5Unorm;
  case ASTC+4: return srgb ? F::ASTC6x6UnormSrgb : F::ASTC6x6Unorm;
  case ASTC+5: return srgb ? F::ASTC8x5UnormSrgb : F::ASTC8x5Unorm;
  case ASTC+6: return srgb ? F::ASTC8x6UnormSrgb : F::ASTC8x6Unorm;
  case ASTC+7: return srgb ? F::ASTC8x8UnormSrgb : F::ASTC8x8Unorm;
  case ASTC+8: return srgb ? F::ASTC10x5UnormSrgb : F::ASTC10x5Unorm;
  case ASTC+9: return srgb ? F::ASTC10x6UnormSrgb : F::ASTC10x6Unorm;
  case ASTC+10: return srgb ? F::ASTC10x8UnormSrgb : F::ASTC10x8Unorm;
  case ASTC+11: return srgb ? F::ASTC10x10UnormSrgb : F::ASTC10x10Unorm;
  case ASTC+12: return srgb ? F::ASTC12x10UnormSrgb : F::ASTC12x10Unorm;
  case ASTC+13: return srgb ? F::ASTC12x12UnormSrgb : F::ASTC12x12Unorm;
  default: return F::Undefined;
  }
}
static bool create(unsigned id, unsigned w, unsigned h, unsigned depth,
                   unsigned levels, unsigned format, unsigned how, bool cube, bool srgb) {
  const auto code = internal(format, srgb);
  const auto block = layout(format);
  if (code == wgpu::TextureFormat::Undefined || w%block.x || h%block.y) return false;
  wgpu::TextureDescriptor d;
  d.format = code;
  d.size = {w,h,cube ? 6u : depth};
  d.mipLevelCount = levels;
  d.usage = readable | writable;
  const auto made = current->device.CreateTexture(&d);
  keepTexture(current->textures[id], made, how, levels > 1);
  return true;
}
static void write(unsigned id, unsigned level, unsigned slice, unsigned w, unsigned h,
                  unsigned, const Byte *data, Layout layout) {
  wgpu::TexelCopyTextureInfo to;
  to.texture = current->textures.at(id).data;
  to.mipLevel = level;
  to.origin.z = slice;
  wgpu::TexelCopyBufferLayout from;
  from.bytesPerRow = layout.row(w);
  from.rowsPerImage = layout.down(h);
  // The last mips occupy whole physical blocks even at 1 x 1.
  const wgpu::Extent3D size{layout.across(w)*layout.x,layout.down(h)*layout.y,1};
  current->queue.WriteTexture(&to,data,layout.size(w,h),&from,&size);
}
} // namespace blocks

API void texture(unsigned id, int w, int h, const void *data, bool srgb,
                 unsigned how) {
  const auto format = srgb ? wgpu::TextureFormat::RGBA8UnormSrgb
                           : wgpu::TextureFormat::RGBA8Unorm;
  const auto made =
      image(format, w, h, readable | writable | drawable, {.mips = true});
  if (data) fillLevel(made, 0, w, h, 1, data, 4);
  shrink(made, format);
  keepTexture(current->textures[id], made, how, true);
}
// Replaces one generated level with one the author supplied.
API void textureLevel(unsigned id, int level, int w, int h, const void *data,
                      bool) {
  const auto &t = current->textures.at(id).data;
  if (level >= int(t.GetMipLevelCount()))
    return;
  // The generated levels have to be drawn first.
  submit();
  fillLevel(t, level, w, h, 1, data, 4);
}
// Which texture format each channel count and kind uses, shared with
// dataTextureLevel so the two never drift.
static wgpu::TextureFormat dataFormat(unsigned channels, unsigned kind) {
  using F = wgpu::TextureFormat;
  static constexpr F formats[][4] = {
      {F::R8Unorm, F::RG8Unorm, F::RGBA8Unorm, F::RGBA8Unorm},
      {F::R16Float, F::RG16Float, F::RGBA16Float, F::RGBA16Float},
      {F::R32Float, F::RG32Float, F::RGBA32Float, F::RGBA32Float}};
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
    const auto format = srgb ? wgpu::TextureFormat::RGBA8UnormSrgb : dataFormat(channels,kind);
    const auto made = image(format,size,size,readable|writable|drawable,{.cube=true,.mips=mips});
    keepTexture(t,made,how,mips);
  }
  fillLevel(t.data,0,size,size,1,data,stride,face);
  if (face==5 && mips && size>1) shrink(t.data,t.data.GetFormat());
}
// One to four channels of bytes, half floats or floats, flat or in layers.
// The author supplies more levels with dataTextureLevel when how has Mips;
// GenerateMips asks for them instead. Either way, or if minFilter's own
// mipmap bits are set, the texture is allocated with its full mip chain up
// front: WebGPU, like Metal, fixes a texture's level count at creation.
API void dataTexture(unsigned id, int w, int h, int d, unsigned channels,
                     unsigned kind, const void *data, unsigned how) {
  const int layers = std::max(1, d);
  // Only Mips or GenerateMips actually puts anything past level 0 in the
  // texture; a minFilter that merely asks to blend between levels, with
  // neither, would otherwise mark a single-level texture mippy and sample
  // whatever garbage WebGPU leaves the rest of its chain holding. Mask the
  // filter's own mip bits out of how too, so a later sampler() build (see
  // the t.how/t.mips pair below) can't read them back in by itself.
  const bool mips = how & (Mips | GenerateMips);
  if (!mips)
    how &= ~(MipNearest | MipLinear);
  const auto format = dataFormat(channels, kind);
  std::vector<char> four;
  if (data && channels == 3)
    data = pad(data, size_t(w) * h * layers, kind, four);
  const auto made = image(format, w, h,
                          readable | writable | drawable,
                          {.layers = layers, .solid = d > 0 && !(how & ArrayLayers), .mips = mips});
  if (data) fillLevel(made, 0, w, h, layers, data,
                      (channels == 3 ? 4 : channels) << kind);
  if (how & GenerateMips)
    shrink(made, format);
  keepTexture(current->textures[id], made, how, mips);
}
// Replaces one generated or uploaded level of a data texture with one the
// author supplied, the way textureLevel does for an ordinary texture.
API void dataTextureRegion(unsigned id, int x, int y, int layer, int w, int h, unsigned channels,
                          unsigned kind, const void *data, unsigned how) {
  auto &t = current->textures.at(id);
  std::vector<char> four;
  if (channels == 3)
    data = pad(data, size_t(w) * h, kind, four);
  // Earlier draws referencing this allocation must precede the queue write.
  submit();
  fillLevel(t.data, 0, w, h, 1, data, (channels == 3 ? 4 : channels) << kind, layer, x, y);
  if (how & GenerateMips)
    shrink(t.data, t.data.GetFormat());
}
API void dataTextureLevel(unsigned id, int level, int w, int h, int d,
                          unsigned channels, unsigned kind,
                          const void *data) {
  const auto &t = current->textures.at(id).data;
  if (level >= int(t.GetMipLevelCount()))
    return;
  const int layers = std::max(1, d);
  std::vector<char> four;
  if (channels == 3)
    data = pad(data, size_t(w) * h * layers, kind, four);
  submit();
  fillLevel(t, level, w, h, layers, data, (channels == 3 ? 4 : channels) << kind);
}
// Borrow the underlying object for a direct backend binding. The engine
// keeps ownership of the reference until the texture is replaced or freed.
API WGPUTexture textureName(unsigned id) {
  const auto it = current->textures.find(id);
  return it == current->textures.end() ? nullptr : it->second.data.Get();
}
API void adoptTexture(unsigned id, WGPUTexture foreign, unsigned how) {
  auto &t = current->textures[id];
  const auto texture = wgpu::Texture::Acquire(foreign);
  const bool mips = how & GenerateMips;
  if (mips) shrink(texture, texture.GetFormat());
  keepTexture(t, texture, how, mips);
  t.foreign = true;
}
// Makes an empty texture to draw into. Its format is an entry in this table.
API bool attachment(unsigned id, int w, int h, unsigned format, bool cube,
                    unsigned how, unsigned layers) {
  using F = wgpu::TextureFormat;
  static constexpr F formats[] = {F::RGBA8Unorm, F::RGBA16Float,
                                  F::RG11B10Ufloat, F::Depth24Plus,
                                  F::Depth32Float, F::RGBA32Float,
                                  F::Depth24PlusStencil8, F::R8Unorm};
  const bool levels = !isDepth(formats[format]) && (how & (Mips | GenerateMips));
  const auto made = image(formats[format], w, h,
                          readable | drawable | copyable,
                          {.layers = layers ? int(layers) : 1, .solid = layers != 0 && !(how & ArrayLayers),
                           .cube = cube, .mips = cube || levels});
  keepTexture(current->textures[id],
              isDepth(formats[format]) ? farthest(made) : made, how, levels);
  return true;
}
// Textures with an authored chain or automatic mip generation already
// have all levels. For a late explicit mip draw, promote the base image
// once on the GPU and update every framebuffer holding that allocation.
static void addLevels(unsigned id) {
  auto &c = *current;
  auto &t = c.textures.at(id);
  if (t.mips) return;
  const auto old = t.data;
  if (old.GetMipLevelCount() == 1) {
    endPass();
    const auto layers = old.GetDepthOrArrayLayers();
    const auto made = image(old.GetFormat(), old.GetWidth(), old.GetHeight(),
                            readable | drawable | writable | copyable,
                            {.layers = int(layers), .solid = t.shape == Form::Solid,
                             .cube = t.shape == Form::Cube, .mips = true});
    wgpu::TexelCopyTextureInfo from, to;
    from.texture = old;
    to.texture = made;
    const wgpu::Extent3D size{old.GetWidth(),old.GetHeight(),layers};
    recording().CopyTextureToTexture(&from,&to,&size);
    for (auto &[_, target] : c.targets) {
      if (target.color.Get() == old.Get()) target.color = made;
      for (auto &extra : target.extra)
        if (extra.Get() == old.Get()) extra = made;
    }
    keepTexture(t,made,t.how,true);
  } else {
    t.mips = true;
    t.serial = ++textureSerial;
  }
}
API void cubeMipmaps(unsigned id) {
  addLevels(id);
  auto &t = current->textures.at(id);
  shrink(t.data, t.data.GetFormat());
}
// Draws go to this target, or to the canvas if there is no such target.
API void bindTarget(unsigned id, unsigned face) {
  auto &c = *current;
  if (!c.targets.count(id))
    id = face = 0;
  if (c.target == id && c.face == face)
    return;
  endPass();
  c.target = id;
  c.face = face;
}
API void dropTarget(unsigned id) {
  auto &c = *current;
  const auto it = c.targets.find(id);
  if (it == c.targets.end())
    return;
  if (c.target == id)
    bindTarget(0, 0);
  if (it->second.own)
    drop(it->second.depth);
  drop(it->second.many);
  c.targets.erase(it);
}
// Joins textures into a target. Depth is a texture, a buffer of its own or
// nothing. Stencil uses the combined depth/stencil attachment. WebGPU can only
// average colour, so a target whose depth is read gets one sample a pixel.
API bool makeTarget(unsigned id, unsigned color, unsigned depth, int w, int h,
                    bool own, bool stencil, int samples,
                    unsigned count, const unsigned *colors, unsigned level) {
  auto &c = *current;
  if (level) {
    addLevels(color);
    for (unsigned i=0; i<count; ++i) addLevels(colors[i]);
  }
  const auto it = c.textures.find(color);
  if (it == c.textures.end())
    return false;
  Offscreen t{it->second.data};
  t.level = level;
  for (unsigned i=0; i<count; ++i)
    t.extra.push_back(c.textures.at(colors[i]).data);
  t.format = t.color.GetFormat();
  t.width = w;
  t.height = h;
  t.own = !depth && own;
  const auto f = t.format;
  using F = wgpu::TextureFormat;
  // Whole floats can't be averaged, and a cube gets one sample, as in Three.
  const bool averaged = f != F::RGBA32Float && f != F::RG32Float &&
                        f != F::R32Float &&
                        t.color.GetDepthOrArrayLayers() == 1;
  if (samples > 1 && !depth && averaged && !count) {
    t.samples = 4;
    t.many = image(t.format, w, h, drawable, {.samples = t.samples});
  }
  if (depth)
    t.depth = c.textures.at(depth).data;
  else if (own)
    t.depth = farthest(image(stencil ? F::Depth24PlusStencil8 : F::Depth24Plus,
                             w, h, drawable | readable,
                             {.cube = isCube(t.color), .samples = t.samples}));
  if (t.depth)
    t.deep = t.depth.GetFormat();
  c.targets[id] = t;
  return true;
}
// The viewport, then the scissor box.
API void area(const int *box, bool scissor, float minDepth, float maxDepth) {
  auto &c = *current;
  finishBundle();
  c.minDepth = minDepth;
  c.maxDepth = maxDepth;
  std::copy_n(box, 4, c.viewport);
  std::copy_n(box + 4, 4, c.box);
  c.scissor = scissor;
  c.aimed = false;
}
// Nothing else shares this device's state.
API void forget() {}
API void reset() {}
API bool attribute(unsigned id, unsigned slot, unsigned width,
                   const float *data, unsigned count, unsigned divisor, unsigned stream) {
  if (slot >= 12 || width < 1 || width > 4 || !current->meshes.count(id))
    return false;
  auto &mesh = current->meshes.at(id);
  mesh.points.clear();
  auto &e = mesh.extra[slot];
  if (!stream) {
    e = {};
    return true;
  }
  auto &saved = current->attributes[stream];
  if (!data) {
    e = saved;
    return bool(e.data);
  }
  std::vector<float> repeated;
  if (divisor > 1) {
    // WebGPU moves on with every copy, so each value is repeated instead.
    repeated.reserve(size_t(width) * count * divisor);
    for (unsigned i = 0; i < count; ++i)
      for (unsigned j = 0; j < divisor; ++j)
        repeated.insert(repeated.end(), data + size_t(i) * width,
                        data + size_t(i + 1) * width);
    data = repeated.data();
    count *= divisor;
  }
  drop(saved.data);
  saved = {buffer(data, size_t(width) * count * sizeof(float),
                  wgpu::BufferUsage::Vertex | wgpu::BufferUsage::Storage),
           width, count, divisor > 0};
  e = saved;
  return true;
}
API void dropAttribute(unsigned stream) {
  auto &attributes = current->attributes;
  if (auto it = attributes.find(stream); it != attributes.end()) {
    drop(it->second.data);
    attributes.erase(it);
  }
}
API int uploadCopies(unsigned id, const float *matrices, unsigned count,
                     const float *colors, unsigned tints) {
  auto &b = current->batches[id];
  const size_t size = size_t(count) * 64, more = colors ? size_t(tints) * 12 : 0;
  drop(b.data);
  b.data = buffer(nullptr, size + more, wgpu::BufferUsage::Vertex);
  current->queue.WriteBuffer(b.data, 0, matrices, size);
  if (more)
    current->queue.WriteBuffer(b.data, size, colors, more);
  b.colors = more ? size : 0;
  b.count = colors ? std::min(count, tints) : count;
  const int winding = mirrors(matrices, count);
  b.mirrored = winding != 0;
  return winding;
}
API void dropCopies(unsigned id) {
  const auto it = current->batches.find(id);
  if (it == current->batches.end())
    return;
  drop(it->second.data);
  current->batches.erase(it);
}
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
// Finds what each of a program's samplers reads for this draw.
static void findTextures(const Call &call, const Program &p,
                         std::vector<const Texture *> &found,
                         std::string &kinds) {
  const auto &c = *current;
  found.clear();
  kinds.clear();
  for (size_t i = 0; i < p.units.size(); ++i) {
    const unsigned unit = p.units[i], id = call.textures[unit];
    const auto shape = p.shape.samplers[i].shape;
    const Texture *t = nullptr;
    if (unit == backdropUnit && c.backdrop.data && id == keep)
      t = &c.backdrop;
    else {
      const auto it = c.textures.find(
          unit == 13 && call.local && id == keep ? c.localTexture
          : unit == 14 && call.sun && id == keep ? c.sunTexture
                                                 : id);
      if (it != c.textures.end())
        t = &it->second;
    }
    const bool compare = shape == Form::Depth;
    if (!t || t->shape != (compare ? Form::Flat : shape) ||
        (compare && !t->deep))
      t = &c.empty[int(shape)];
    found.push_back(t);
    kinds += compare ? 'c' : t->plain ? 'u' : 'f';
  }
}
static unsigned layoutFor(Program &p, const std::string &kinds) {
  for (size_t i = 0; i < p.layouts.size(); ++i)
    if (p.layouts[i].kinds == kinds)
      return i;
  std::vector<wgpu::BindGroupLayoutEntry> entries(3 + 2 * kinds.size());
  for (size_t i = 0; i < entries.size(); ++i) {
    auto &e = entries[i];
    e.binding = i;
    e.visibility = wgpu::ShaderStage::Vertex | wgpu::ShaderStage::Fragment;
    if (i < 3) {
      e.buffer.type = wgpu::BufferBindingType::Uniform;
      e.buffer.hasDynamicOffset = i != 1;
      continue;
    }
    const char kind = kinds[(i - 3) / 2];
    const auto stages = p.shape.samplers[(i - 3) / 2].stages;
    if (stages == 1) e.visibility = wgpu::ShaderStage::Vertex;
    if (stages == 2) e.visibility = wgpu::ShaderStage::Fragment;
    if (i % 2) {
      static constexpr wgpu::TextureViewDimension views[] = {
          wgpu::TextureViewDimension::e2D, wgpu::TextureViewDimension::e3D,
          wgpu::TextureViewDimension::Cube, wgpu::TextureViewDimension::e2D,
          wgpu::TextureViewDimension::e2DArray};
      e.texture.viewDimension = views[int(p.shape.samplers[(i - 3) / 2].shape)];
      e.texture.sampleType = kind == 'c' ? wgpu::TextureSampleType::Depth
                             : kind == 'u'
                                 ? wgpu::TextureSampleType::UnfilterableFloat
                                 : wgpu::TextureSampleType::Float;
    } else
      e.sampler.type = kind == 'c'   ? wgpu::SamplerBindingType::Comparison
                       : kind == 'u' ? wgpu::SamplerBindingType::NonFiltering
                                     : wgpu::SamplerBindingType::Filtering;
  }
  for (const auto &[slot, stages] : p.reads) {
    auto &entry = entries.emplace_back();
    entry.binding = DrawStorage::first + slot;
    if (stages & 1) entry.visibility |= wgpu::ShaderStage::Vertex;
    if (stages & 2) entry.visibility |= wgpu::ShaderStage::Fragment;
    entry.buffer.type = wgpu::BufferBindingType::ReadOnlyStorage;
  }
  wgpu::BindGroupLayoutDescriptor g;
  g.entryCount = entries.size();
  g.entries = entries.data();
  Layout made{kinds, current->device.CreateBindGroupLayout(&g)};
  wgpu::PipelineLayoutDescriptor w;
  if (p.indexedPoints && !p.pointLayout) {
    std::vector<wgpu::BindGroupLayoutEntry> inputs(2 + p.inputs.size());
    for (size_t i = 0; i < inputs.size(); ++i) {
      auto &entry = inputs[i];
      entry.binding = i < 2 ? i : p.inputs[i - 2].at - 2;
      entry.visibility = wgpu::ShaderStage::Vertex;
      entry.buffer.type = wgpu::BufferBindingType::ReadOnlyStorage;
    }
    g.entryCount = inputs.size();
    g.entries = inputs.data();
    p.pointLayout = current->device.CreateBindGroupLayout(&g);
  }
  const wgpu::BindGroupLayout groups[] = {made.group, p.pointLayout};
  w.bindGroupLayoutCount = p.indexedPoints ? 2 : 1;
  w.bindGroupLayouts = groups;
  made.whole = current->device.CreatePipelineLayout(&w);
  p.layouts.push_back(std::move(made));
  return p.layouts.size() - 1;
}
static wgpu::RenderPipeline pipeline(Program &p, const Mesh &mesh,
                                     const Batch *batch, unsigned flags,
                                     unsigned mode, unsigned layout,
                                     bool squares, const Raster &raster) {
  const auto &c = *current;
  const auto *to = c.target ? &c.targets.at(c.target) : nullptr;
  const auto format = to ? to->format : c.format,
             depth = to ? to->deep : c.depth.GetFormat();
  const unsigned samples = samplesNow();
  static std::vector<unsigned> key;
  key = {unsigned(format), unsigned(depth), samples,
         flags,            mode + (squares ? 8 : 0),
         layout,           batch ? batch->colors ? 2u : 1u : 0u};
  key.push_back(raster.blend);
  for (unsigned i=0; i<raster.count(); ++i) key.push_back(raster.outputs[i]);
  key.push_back(raster.stencil);
  key.push_back(raster.masks);
  key.push_back(unsigned(int(raster.units)));
  key.push_back(raster.slopeBits());
  key.push_back(to ? to->extra.size() : 0);
  if (to) for (const auto &extra : to->extra)
    key.push_back(unsigned(extra.GetFormat()));
  for (const auto &in : p.inputs) {
    const auto *e = batch && in.at >= 11 ? nullptr : &mesh.extra[in.at - 4];
    key.push_back(!e || !e->data ? 0 : e->width | e->copies << 3 | e->storageStride << 4);
  }
  auto &made = p.pipelines[key];
  if (made)
    return made;
  static constexpr wgpu::VertexFormat formats[] = {
      wgpu::VertexFormat::Float32, wgpu::VertexFormat::Float32x2,
      wgpu::VertexFormat::Float32x3, wgpu::VertexFormat::Float32x4};
  std::vector<std::vector<wgpu::VertexAttribute>> attributes;
  std::vector<wgpu::VertexBufferLayout> buffers;
  const auto add = [&](size_t stride, bool copies) -> auto & {
    wgpu::VertexBufferLayout b;
    b.arrayStride = stride;
    b.stepMode = copies || squares ? wgpu::VertexStepMode::Instance
                                   : wgpu::VertexStepMode::Vertex;
    buffers.push_back(b);
    return attributes.emplace_back();
  };
  const auto entry = [](unsigned at, unsigned width, size_t offset) {
    wgpu::VertexAttribute a;
    a.shaderLocation = at;
    a.format = formats[width - 1];
    a.offset = offset;
    return a;
  };
  if (!p.indexedPoints) {
    auto &own = add(sizeof(Vertex), false);
    for (unsigned at = 0; at < 4; ++at)
      own.push_back(entry(at, at == 3 ? 2 : 3, 12 * at));
    for (const auto &in : p.inputs) {
      if (in.matrix) {
        auto &list = add(64, true);
        for (unsigned i = 0; i < 4; ++i)
          list.push_back(entry(in.at + i, 4, 16 * i));
      } else if (batch && in.at >= 11)
        add(batch->colors ? 12 : 0, true).push_back(entry(in.at, 3, 0));
      else {
        const auto &e = mesh.extra[in.at - 4];
        add(e.data ? (e.storageStride ? e.storageStride : e.width) * 4 : 0,
            !e.data || e.copies)
            .push_back(entry(in.at, e.data ? e.width : 4, 0));
      }
    }
  }
  for (size_t i = 0; i < buffers.size(); ++i) {
    buffers[i].attributeCount = attributes[i].size();
    buffers[i].attributes = attributes[i].data();
  }
  using Factor = wgpu::BlendFactor;
  using Operation = wgpu::BlendOperation;
  static constexpr Factor factors[] = {
      Factor::Zero, Factor::One, Factor::Src, Factor::OneMinusSrc, Factor::SrcAlpha,
      Factor::OneMinusSrcAlpha, Factor::DstAlpha, Factor::OneMinusDstAlpha,
      Factor::Dst, Factor::OneMinusDst, Factor::SrcAlphaSaturated,
      Factor::Constant, Factor::OneMinusConstant, Factor::Constant,
      Factor::OneMinusConstant};
  static constexpr Operation ops[] = {Operation::Add, Operation::Subtract,
      Operation::ReverseSubtract, Operation::Min, Operation::Max};
  wgpu::BlendState blends[8];
  std::vector<wgpu::ColorTargetState> colors(1 + (to ? to->extra.size() : 0));
  auto &color = colors[0];
  color.format = format;
  if (to) for (size_t i=0; i<to->extra.size(); ++i)
    colors[i+1].format = to->extra[i].GetFormat();
  for (size_t i=0; i<colors.size(); ++i) {
    auto &target = colors[i];
    if (flags & NoColor) target.writeMask = wgpu::ColorWriteMask::None;
    const BlendSettings b(raster, flags, i);
    if (!b.enabled) continue;
    auto &blend = blends[i];
    blend.color.operation = ops[b.rgbOp()];
    blend.alpha.operation = ops[b.alphaOp()];
    blend.color.srcFactor = factors[b.src()];
    blend.color.dstFactor = factors[b.dst()];
    blend.alpha.srcFactor = factors[b.srcAlpha()];
    blend.alpha.dstFactor = factors[b.dstAlpha()];
    target.blend = &blend;
  }
  wgpu::FragmentState fragment;
  fragment.module = p.fragment;
  fragment.targetCount = colors.size();
  fragment.targets = colors.data();
  wgpu::DepthStencilState test;
  wgpu::RenderPipelineDescriptor d;
  if (depth != wgpu::TextureFormat::Undefined) {
    test.format = depth;
    // Without a depth test WebGL writes no depth either.
    test.depthWriteEnabled = !(flags & (NoDepth | NoWrite));
    using Compare = wgpu::CompareFunction;
    static constexpr Compare comparisons[] = {
        Compare::Never, Compare::Always, Compare::Less, Compare::LessEqual,
        Compare::Equal, Compare::GreaterEqual, Compare::Greater, Compare::NotEqual};
    test.depthCompare = flags & NoDepth ? Compare::Always : comparisons[(flags & DepthMask) >> 10];
    if ((flags & PolygonBias) && mode == Triangles) {
      test.depthBias = int(raster.units);
      test.depthBiasSlopeScale = raster.slope;
    }
    if ((flags & StencilTest) && hasStencil(depth)) configureStencil(test, raster);
    d.depthStencil = &test;
  }
  d.layout = p.layouts[layout].whole;
  d.vertex.module = p.vertex;
  d.vertex.bufferCount = buffers.size();
  d.vertex.buffers = buffers.data();
  d.fragment = &fragment;
  static constexpr wgpu::PrimitiveTopology modes[] = {
      wgpu::PrimitiveTopology::TriangleList, wgpu::PrimitiveTopology::LineList,
      wgpu::PrimitiveTopology::PointList, wgpu::PrimitiveTopology::LineStrip};
  d.primitive.topology =
      squares ? wgpu::PrimitiveTopology::TriangleStrip : modes[mode];
  if (mode == Strip)
    d.primitive.stripIndexFormat = wgpu::IndexFormat::Uint32;
  d.primitive.frontFace =
      flags & Flip ? wgpu::FrontFace::CW : wgpu::FrontFace::CCW;
  d.primitive.cullMode = flags & Double || squares ? wgpu::CullMode::None
                         : flags & Back ? wgpu::CullMode::Front
                                        : wgpu::CullMode::Back;
  d.multisample.count = samples;
  d.multisample.alphaToCoverageEnabled = samples > 1 && (flags & AlphaCoverage);
  return made = c.device.CreateRenderPipeline(&d);
}
API void draw(Call *call) {
  auto &c = *current;
  const auto found = c.meshes.find(call->mesh);
  if (found == c.meshes.end() || call->mode > Strip || !call->size ||
      !validRange(call->first, call->size, found->second.count))
    return;
  auto &m = found->second;
  auto &p = c.programs.at(call->program);
  const Batch *batch = call->batch ? &c.batches.at(call->batch) : nullptr;
  if (batch && batch->count < call->copies)
    return;
  // WebGPU's points are one pixel across, so each is drawn as a square: a copy
  // of four corners. Simple streams advance once per square. Indexed and
  // instanced points fetch the right element from each stream in the shader.
  bool squares = call->mode == Points && m.plain && !batch && call->copies == 1;
  bool cachePoints = true;
  // One draw that reads past the end of its copies would lose the whole frame.
  for (const auto &in : p.inputs)
    if (!(batch && in.at >= 11)) {
      const auto &e = m.extra[in.at - 4];
      if (in.matrix || (e.data && e.copies && e.count < call->copies))
        return;
      squares &= !e.copies && (!e.data || e.count >= call->first + call->size);
      if (!e.data) cachePoints = false;
    }
  if (!open() || !aim(false))
    return;
  const auto &at = placed(frameAt(call->depth), call->item);
  fill(call->draw, at);
  if (p.indexedPoints) {
    if (batch || call->mode != Points || call->copies > UINT32_MAX / call->size) {
      fail("Invalid indexed point draw");
      return;
    }
    squares = true;
    auto *extra = call->draw.extra;
    for (const auto &in : p.inputs) {
      const auto &e = m.extra[in.at - 4];
      const float stride = e.storageStride ? e.storageStride : e.width;
      extra[16 + in.at - 4] = e.copies ? -stride : stride;
    }
    extra[28] = call->first & 65535u;
    extra[29] = call->first >> 16;
    extra[30] = call->size & 65535u;
    extra[31] = call->size >> 16;
  }
  // Drawing bottom row first turns every triangle the other way round.
  const bool flip = (at.mirrored != 0) ^ (batch && batch->mirrored) ^
                    (c.target != 0);
  static std::vector<const Texture *> textures;
  static std::string kinds;
  findTextures(*call, p, textures, kinds);
  const auto layout = layoutFor(p, kinds);
  const auto &pipe = pipeline(
      p, m, batch,
      (call->flags & ~Flip) | (flip ? Flip : 0),
      call->mode, layout, squares, call->raster);
  const auto blend = BlendSettings::constant(call->raster, call->flags);
  // These two dynamic states have no render-bundle encoder command.
  if (c.bundles.active && (blend.usesConstant() || (call->flags & StencilTest)))
    finishBundle();
  if (blend.usesConstant()) {
    const auto *v = call->raster.constant;
    const bool alpha = blend.alphaConstant();
    const wgpu::Color color{alpha ? v[3] : v[0], alpha ? v[3] : v[1],
                            alpha ? v[3] : v[2], v[3]};
    c.pass.SetBlendConstant(&color);
  }
  if (call->flags & StencilTest) c.pass.SetStencilReference(call->raster.reference);
  if (!c.bundles.active && c.pipeline != pipe.Get()) {
    c.pass.SetPipeline(pipe);
    c.pipeline = pipe.Get();
  }

  // The blocks are bound at their whole size, wherever they start.
  auto &chunk =
      room(sizeof(Draw) + p.shape.size + 256 * (4 + p.inputs.size()));
  int w, h;
  size(w, h);
  const float frame[] = {c.target ? -1.f : 1.f, float(h),
                         squares ? 1.f / c.viewport[2] : 0,
                         squares ? 1.f / c.viewport[3] : 0};
  const unsigned offsets[] = {place(chunk, &call->draw, sizeof(Draw)),
                              place(chunk, nullptr, p.shape.size)};
  char *loose = &chunk.bytes[offsets[1]];
  std::memset(loose, 0, p.shape.size);
  fillLoose(loose, p.shape.members, p.sources, *call, c.eye, c.sun, c.local,
            frame);
  static std::vector<unsigned> key;
  key = {unsigned(c.chunk), layout};
  for (const auto *t : textures)
    key.push_back(t->serial);
  for (const auto &read : p.reads) {
    const auto id = c.storageInputs[read.index];
    if (!c.storage.count(id)) {
      fail("Missing storage buffer for draw");
      return;
    }
    key.push_back(id);
  }
  if (p.groups.size() > 256 && !p.groups.contains(key)) p.groups.clear();
  auto &bound = p.groups[key];
  if (!bound) {
    std::vector<wgpu::BindGroupEntry> entries{
        bind(0, chunk.data, sizeof(Draw)), bind(1, c.lights, c.lit.size()),
        bind(2, chunk.data, p.shape.size)};
    for (size_t i = 0; i < textures.size(); ++i) {
      const auto &t = *textures[i];
      entries.push_back(bind(3 + 2 * i, t.view));
      entries.push_back(bind(4 + 2 * i, kinds[i] == 'c'
                                            ? sampler(0, false, true)
                                        : kinds[i] == 'u'
                                            ? sampler(NearMin | NearMag, false)
                                            : sampler(t.how, t.mips)));
    }
    for (const auto &read : p.reads) {
      const auto &buffer = c.storage.at(c.storageInputs[read.index]);
      entries.push_back(bind(DrawStorage::first + read.index, buffer, buffer.GetSize()));
    }
    bound = group(p.layouts[layout].group, entries);
  }
  auto *packet = c.bundles.active ? &c.bundles.active->next() : nullptr;
  if (packet) packet->begin(pipe, bound, offsets);
  else c.pass.SetBindGroup(0, bound, 2, offsets);

  if (p.indexedPoints) {
    auto &streams = m.points[call->program];
    if (!cachePoints || !streams) {
      std::vector<wgpu::BindGroupEntry> entries{
          bind(0, m.indices, m.indices.GetSize()),
          bind(1, m.vertices, m.vertices.GetSize())};
      for (const auto &in : p.inputs) {
        const auto slot = in.at - 4;
        const auto &e = m.extra[slot];
        if (e.data)
          entries.push_back(bind(slot + 2, e.data, e.data.GetSize()));
        else
          entries.push_back(bind(slot + 2, chunk.data, 16,
                                 place(chunk, c.constants[slot].data(), 16)));
      }
      streams = group(p.pointLayout, entries);
    }
    if (packet) packet->draw(4, call->size * call->copies, 0, {}, streams);
    else {
      c.pass.SetBindGroup(1, streams);
      c.pass.Draw(4, call->size * call->copies);
    }
    return;
  }
  const auto vertex = [&](unsigned slot, const wgpu::Buffer &data,
                          uint64_t offset = 0, uint64_t size = wgpu::kWholeSize) {
    if (packet) packet->vertex(slot, data, offset, size);
    else c.pass.SetVertexBuffer(slot, data, offset, size);
  };
  if (packet || c.vertices != m.vertices.Get()) {
    vertex(0, m.vertices);
    if (!packet) c.vertices = m.vertices.Get();
  }
  const float white[] = {1, 1, 1, 1};
  unsigned slot = 0;
  for (const auto &in : p.inputs) {
    ++slot;
    if (in.matrix)
      vertex(slot, batch->data);
    else if (batch && in.at >= 11) {
      if (batch->colors)
        vertex(slot, batch->data, batch->colors);
      else
        vertex(slot, chunk.data, place(chunk, white, 16), 16);
    } else if (const auto &e = m.extra[in.at - 4]; e.data)
      vertex(slot, e.data);
    else
      vertex(slot, chunk.data, place(chunk, c.constants[in.at - 4].data(), 16), 16);
  }
  if (squares) {
    if (packet) packet->draw(4, call->size, call->first);
    else c.pass.Draw(4, call->size, 0, call->first);
    return;
  }
  if (packet) {
    packet->draw(call->size, call->copies, call->first, m.indices);
    return;
  }
  if (c.indices != m.indices.Get()) {
    c.pass.SetIndexBuffer(m.indices, wgpu::IndexFormat::Uint32);
    c.indices = m.indices.Get();
  }
  c.pass.DrawIndexed(call->size, call->copies, call->first);
}
API void startTimestamp(unsigned type,unsigned index) {
  auto &t = current->timing[type];
  if (!type && current->pass) endPass();
  if (!t.set) {
    wgpu::QuerySetDescriptor d;
    d.type = wgpu::QueryType::Timestamp;
    d.count = Timings::limit;
    t.set = current->device.CreateQuerySet(&d);
    using U = wgpu::BufferUsage;
    const auto bytes = Timings::limit*sizeof(uint64_t);
    t.resolved = buffer(nullptr,bytes,U::QueryResolve|U::CopySrc);
    t.read = buffer(nullptr,bytes,U::MapRead);
  }
  t.active.push_back(index);
}
API void stopTimestamp(unsigned type) {
  if (!type) endPass();
  current->timing[type].active.pop_back();
}
API bool readTimestamps(unsigned type,unsigned count,int ticket) {
  auto &t = current->timing[type];
  if (!t.active.empty() || !t.set) return false;
  if (t.owners.empty()) {
    const std::vector<double> empty(count);
    haveRead(ticket,empty.data(),count*sizeof(double));
    return true;
  }
  endPass();
  const auto bytes = t.owners.size()*2*sizeof(uint64_t);
  recording().ResolveQuerySet(t.set,0,t.owners.size()*2,t.resolved,0);
  recording().CopyBufferToBuffer(t.resolved,0,t.read,0,bytes);
  submit();
  const auto read = t.read;
  std::vector<unsigned> owners;
  owners.swap(t.owners);
  read.MapAsync(wgpu::MapMode::Read,0,bytes,wgpu::CallbackMode::AllowSpontaneous,
    [read,owners=std::move(owners),ticket,count,bytes](wgpu::MapAsyncStatus status,wgpu::StringView) {
      if (status!=wgpu::MapAsyncStatus::Success) {
        haveRead(ticket,nullptr,0);
        return;
      }
      std::vector<uint64_t> stamps(owners.size()*2);
      read.ReadMappedRange(0,stamps.data(),bytes);
      read.Unmap();
      std::vector<double> values(count);
      for (size_t i=0;i<owners.size();++i) {
        const auto start = stamps[2*i], stop = stamps[2*i+1];
        if (stop>=start && owners[i]<count) values[owners[i]] += double(stop-start)/1e6;
      }
      haveRead(ticket,values.data(),count*sizeof(double));
    });
  return true;
}
// Reuse a query set and its two buffers only after the device has finished
// writing them. No synchronous readback or polling of individual pixels.
API void beginOcclusion(unsigned key, unsigned index, unsigned capacity) {
  auto &c = *current;
  auto &q = c.queries[key];
  if (!index) {
    if (c.freeQueries.empty()) q = std::make_shared<Visibility>();
    else {
      q = std::move(c.freeQueries.back());
      c.freeQueries.pop_back();
    }
    q->ready = false;
    if (q->capacity<capacity) {
      q->capacity = capacity;
      wgpu::QuerySetDescriptor d;
      d.type = wgpu::QueryType::Occlusion;
      d.count = capacity;
      q->set = c.device.CreateQuerySet(&d);
      using U = wgpu::BufferUsage;
      const auto bytes = capacity*sizeof(uint64_t);
      q->resolved = buffer(nullptr,bytes,U::QueryResolve|U::CopySrc);
      q->read = buffer(nullptr,bytes,U::MapRead);
    }
  }
  if (c.visibility.Get()!=q->set.Get()) {
    if (c.pass) endPass();
    c.visibility = q->set;
  }
  if (open()) c.pass.BeginOcclusionQuery(index);
}
API void endOcclusion() {
  if (current->pass) current->pass.EndOcclusionQuery();
}
API void resolveOcclusion(unsigned key, unsigned count) {
  auto &c = *current;
  const auto q = c.queries.at(key);
  endPass();
  c.visibility = nullptr;
  const auto bytes = count*sizeof(uint64_t);
  recording().ResolveQuerySet(q->set,0,count,q->resolved,0);
  recording().CopyBufferToBuffer(q->resolved,0,q->read,0,bytes);
  submit();
  q->read.MapAsync(wgpu::MapMode::Read,0,bytes,wgpu::CallbackMode::AllowSpontaneous,
    [q,count,bytes](wgpu::MapAsyncStatus status,wgpu::StringView) {
      q->values.assign(count,1);
      if (status==wgpu::MapAsyncStatus::Success) {
        q->read.ReadMappedRange(0,q->values.data(),bytes);
        q->read.Unmap();
      }
      q->ready = true;
    });
}
API bool pollOcclusion(unsigned key,unsigned count,unsigned *out) {
  auto &c = *current;
  const auto &q = c.queries.at(key);
  if (!q->ready || q->values.size()!=count) return false;
  for (unsigned i=0;i<count;++i) out[i] = q->values[i]!=0;
  c.freeQueries.push_back(q);
  c.queries.erase(key);
  return true;
}
// The canvas has to be drawn before the browser takes it to show.
API void finish() { submit(); }
API bool copyImage(unsigned src, unsigned dst, const TextureCopy *box) {
  auto &c = *current;
  const auto &b = *box;
  if (!c.textures.count(src) || !c.textures.count(dst)) return false;
  endPass();
  if (b.srcTarget && b.srcLevel) addLevels(src);
  if (b.dstTarget && b.dstLevel) addLevels(dst);
  const auto a = c.textures.at(src).data, d = c.textures.at(dst).data;
  if (a.GetFormat()!=d.GetFormat() || a.GetSampleCount()!=1 || d.GetSampleCount()!=1 ||
      (a.Get()==d.Get() && b.srcLevel==b.dstLevel) ||
      b.srcLevel>=a.GetMipLevelCount() || b.dstLevel>=d.GetMipLevelCount() ||
      !(a.GetUsage() & copyable) || !(d.GetUsage() & writable)) return false;
  if (b.depth && (a.GetWidth()!=b.width || a.GetHeight()!=b.height ||
                  d.GetWidth()!=b.width || d.GetHeight()!=b.height)) return false;
  if (!b.flip) {
    wgpu::TexelCopyTextureInfo from, to;
    from.texture = a;
    from.mipLevel = b.srcLevel;
    from.origin = {b.x,b.y,b.z};
    to.texture = d;
    to.mipLevel = b.dstLevel;
    to.origin = {b.u,b.v,b.r};
    const wgpu::Extent3D size{b.width,b.height,b.layers};
    recording().CopyTextureToTexture(&from,&to,&size);
  } else {
    // Convert top-down/bottom-up in a single draw per slice, keeping the
    // remainder of the destination and all unrelated mip levels intact.
    if (!(d.GetUsage() & drawable) || isDepth(a.GetFormat())) return false;
    const bool volume = a.GetDimension()==wgpu::TextureDimension::e3D;
    const bool solid = d.GetDimension()==wgpu::TextureDimension::e3D;
    auto &pipeline = c.flips[2*unsigned(d.GetFormat())+volume];
    if (!pipeline) {
      const std::string source = std::string(R"(
@vertex fn v(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
@group(0) @binding(0) var t:)") + (volume ? "texture_3d" : "texture_2d") + R"(<f32>;
@group(0) @binding(1) var<uniform> offset:vec4i;
@fragment fn f(@builtin(position) p:vec4f)->@location(0) vec4f{
  let xy = offset.xy+vec2i(p.xy)*vec2i(1,-1);
  return textureLoad(t,)" + (volume ? "vec3i(xy,offset.z)" : "xy") + ",0);}";
      const auto shader = module(source.c_str());
      pipeline = cover(shader,shader,d.GetFormat());
    }
    for (unsigned i=0;i<b.layers;++i) {
      const int offset[] = {int(b.x)-int(b.u),int(b.y+b.height+b.v-1),int(b.z+i),0};
      auto &chunk = room(512);
      const auto at = place(chunk,offset,sizeof(offset));
      auto pass = beginPass(viewOf(d,b.dstLevel,solid ? 0 : b.r+i),
                            wgpu::LoadOp::Load,solid ? int(b.r+i) : -1);
      pass.SetPipeline(pipeline);
      pass.SetBindGroup(0,group(pipeline.GetBindGroupLayout(0),
        {bind(0,viewOf(a,b.srcLevel,volume ? 0 : b.z+i)),bind(1,chunk.data,16,at)}));
      pass.SetScissorRect(b.u,b.v,b.width,b.height);
      pass.Draw(3);
      pass.End();
    }
  }
  // A later queue.writeTexture must not overtake this command.
  submit();
  return true;
}
API bool copyFramebuffer(unsigned id, int x, int y, int w, int h, int width,
                         int height, unsigned how, bool depth, int offsetY) {
  auto &c = *current;
  if (!open()) return false;
  endPass();
  const auto from = depth ? surface().depth : c.target ? surface().color : shown();
  if (!from) return false;
  using F = wgpu::TextureFormat;
  const auto format = depth ? F::R32Float : c.target ? from.GetFormat() : F::RGBA8Unorm;
  const bool mips = !depth && (how & GenerateMips);
  auto &to = c.textures[id];
  if (!to.data || int(to.data.GetWidth()) != width || int(to.data.GetHeight()) != height ||
      to.data.GetFormat() != format || to.mips != mips || to.how != how) {
    keepTexture(to, image(format, width, height, readable | drawable | writable | copyable,
                          {.mips = mips}), how, mips);
  }
  if (!depth && c.target) {
    wgpu::TexelCopyTextureInfo src, dst;
    src.texture = from;
    src.mipLevel = c.targets.at(c.target).level;
    src.origin = {unsigned(x), unsigned(y), c.face};
    dst.texture = to.data;
    dst.origin.y = offsetY;
    const wgpu::Extent3D extent{unsigned(w), unsigned(h), 1};
    recording().CopyTextureToTexture(&src, &dst, &extent);
  } else {
    // The canvas is top-down. Store the copy bottom-up like the engine's
    // other textures. Depth attachments need a shader even for a crop
    // because WebGPU only permits whole-subresource copies of depth.
    const bool multi = from.GetSampleCount() > 1;
    auto &pipeline = c.captures[depth ? (multi ? 2 : 1) : 0];
    if (!pipeline) {
      const std::string type = !depth ? "texture_2d<f32>" :
                               multi ? "texture_depth_multisampled_2d" : "texture_depth_2d";
      const std::string source = R"(
@vertex fn v(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
@group(0) @binding(0) var t:)" + type + R"(;
@group(0) @binding(1) var<uniform> offset:vec4i;
@fragment fn f(@builtin(position) p:vec4f)->@location(0) )" + (depth ? "f32" : "vec4f") + R"({
  return textureLoad(t, offset.xy+vec2i(p.xy)*offset.zw, 0);})";
      const auto shader = module(source.c_str());
      pipeline = cover(shader, shader, format);
    }
    wgpu::TextureViewDescriptor view;
    if (hasStencil(from.GetFormat())) {
      view.aspect = wgpu::TextureAspect::DepthOnly;
      view.format = F::Depth24Plus;
    }
    if (depth && isCube(from)) {
      view.dimension = wgpu::TextureViewDimension::e2D;
      view.baseArrayLayer = c.face;
      view.arrayLayerCount = 1;
    }
    const int offset[] = {x, c.target ? y-offsetY : c.height-1-y+offsetY, 1, c.target ? 1 : -1};
    auto &chunk = room(512);
    const auto at = place(chunk, offset, sizeof(offset));
    auto pass = beginPass(viewOf(to.data, 0), wgpu::LoadOp::Load);
    pass.SetPipeline(pipeline);
    pass.SetBindGroup(0, group(pipeline.GetBindGroupLayout(0),
                              {bind(0, from.CreateView(&view)), bind(1, chunk.data, 16, at)}));
    pass.SetScissorRect(0, offsetY, w, h);
    pass.Draw(3);
    pass.End();
  }
  if (mips) shrink(to.data, format);
  return true;
}

// Copies the frame drawn so far, with mips, for transmissive surfaces. The
// canvas is display-encoded, so its copy is read as sRGB, which makes filtering
// and the mip chain average light rather than encoded values.
API void backdrop(bool target, bool) {
  auto &c = *current;
  using F = wgpu::TextureFormat;
  open();
  endPass();
  const auto from = c.target ? c.targets.at(c.target).color : shown();
  const auto format = from.GetFormat(),
             read = target                   ? format
                    : format == F::RGBA8Unorm ? F::RGBA8UnormSrgb
                    : format == F::BGRA8Unorm ? F::BGRA8UnormSrgb
                                              : format;
  int w, h;
  size(w,h);
  const int *v = c.viewport,
            x = std::clamp(v[0], 0, w - 1), y = std::clamp(v[1], 0, h - 1),
            across = std::clamp(v[2], 1, w - x), up = std::clamp(v[3], 1, h - y);
  auto &to = c.backdrop;
  if (!to.data || int(to.data.GetWidth()) != across ||
      int(to.data.GetHeight()) != up || to.data.GetFormat() != format ||
      c.backdropAs != read) {
    keepTexture(to,
                image(format, across, up, readable | writable | drawable,
                      {.mips = true, .other = read}),
                0, true, read);
    c.backdropAs = read;
  }
  wgpu::TexelCopyTextureInfo source, copy;
  source.texture = from;
  source.mipLevel = c.target ? c.targets.at(c.target).level : 0;
  source.origin = {unsigned(x), unsigned(c.target ? y : h - y - up),
                   c.target ? c.face : 0};
  copy.texture = to.data;
  const wgpu::Extent3D size{unsigned(across), unsigned(up), 1};
  recording().CopyTextureToTexture(&source, &copy, &size);
  shrink(to.data, read);
}
// Convolves the captured scene into a separate mip chain. See cpp/api.hpp.
static wgpu::RenderPipeline probeFor(wgpu::TextureFormat format) {
  auto &made = current->probes[unsigned(format)];
  if (made)
    return made;
  const auto vs = withFrame(probeVertex), fs = withFrame(probeFragment);
  Interface shape;
  findInterface(vs, fs, shape);
  std::vector<std::string> varyings;
  const auto vertex = stage(toVulkan(vs, true, shape, varyings), true),
             fragment = stage(toVulkan(fs, false, shape, varyings), false);
  return made = cover(vertex, fragment, format);
}
API bool compileProbe() {
  return probeFor(wgpu::TextureFormat::RGBA16Float) != nullptr;
}
API bool filterProbe(unsigned src, unsigned dst, int size, int levels, float blur, bool flipX) {
  auto &c = *current;
  if (src == dst || !c.textures.count(src) || !c.textures.count(dst))
    return false;
  const auto &from = c.textures.at(src);
  auto &to = c.textures.at(dst);
  const auto probe = probeFor(to.data.GetFormat());
  endPass();
  for (int level = 0; level <= levels; ++level)
    for (int face = 0; face < 6; ++face) {
      // The order in which the shaders declare them.
      const struct {
        float frame[4];
        int face;
        float rough, sourceX;
        int integral;
      } loose{{-1, float(size >> level)}, face,
              probeRoughness(level,levels,blur), flipX ? -1.f : 1.f, level>levels-3};
      auto &chunk = room(512);
      const auto at = place(chunk, &loose, sizeof(loose));
      const auto pass =
          beginPass(viewOf(to.data, level, face), wgpu::LoadOp::Clear);
      pass.SetPipeline(probe);
      pass.SetBindGroup(0, group(probe.GetBindGroupLayout(0),
                                 {bind(2, chunk.data, 32, at),
                                  bind(3, from.view), bind(4, sampler(MipLinear,from.mips))}));
      pass.Draw(3);
      pass.End();
    }
  to.mips = true;
  return true;
}
// Starts reading back part of a target. JavaScript's haveRead is given the
// pixels, bottom row first, or nothing if they could not be read.
API bool readPixels(int x, int y, int w, int h, unsigned kind, int ticket) {
  auto &c = *current;
  static constexpr wgpu::TextureFormat formats[] = {
      wgpu::TextureFormat::RGBA8Unorm, wgpu::TextureFormat::RGBA16Float,
      wgpu::TextureFormat::RGBA32Float, wgpu::TextureFormat::R8Unorm};
  if (!c.target || kind > 3)
    return false;
  const auto from = c.targets.at(c.target).color;
  if (from.GetFormat() != formats[kind] || x < 0 || y < 0 || w < 1 || h < 1 ||
      x + w > c.targets.at(c.target).width || y + h > c.targets.at(c.target).height)
    return false;
  const size_t row = size_t(w) * (kind == 3 ? 1 : 4u << kind), stride = (row + 255) / 256 * 256;
  wgpu::BufferDescriptor d;
  d.size = stride * h;
  d.usage = wgpu::BufferUsage::MapRead | wgpu::BufferUsage::CopyDst;
  const auto held = c.device.CreateBuffer(&d);
  endPass();
  wgpu::TexelCopyTextureInfo source;
  source.texture = from;
  source.mipLevel = c.targets.at(c.target).level;
  source.origin = {unsigned(x), unsigned(y), c.face};
  wgpu::TexelCopyBufferInfo to;
  to.buffer = held;
  to.layout.bytesPerRow = stride;
  const wgpu::Extent3D size{unsigned(w), unsigned(h), 1};
  recording().CopyTextureToBuffer(&source, &to, &size);
  submit();
  held.MapAsync(
      wgpu::MapMode::Read, 0, d.size, wgpu::CallbackMode::AllowSpontaneous,
      [=](wgpu::MapAsyncStatus status, wgpu::StringView) {
        std::vector<char> pixels;
        if (status == wgpu::MapAsyncStatus::Success) {
          pixels.resize(row * h);
          for (int i = 0; i < h; ++i)
            held.ReadMappedRange(i * stride, &pixels[i * row], row);
        }
        held.Destroy();
        haveRead(ticket, pixels.data(), pixels.size());
      });
  return true;
}
static void discard(Mesh &m) {
  drop(m.vertices);
  drop(m.indices);
  // Extra streams are borrowed from the attribute and storage registries.
}
static void discard(Texture &t) {
  if (!t.foreign)
    drop(t.data);
}
API void release(unsigned id, bool texture) {
  auto &c = *current;
  finishBundle();
  c.bundles.runs.clear();
  if (texture) {
    if (const auto it = c.textures.find(id); it != c.textures.end()) {
      discard(it->second);
      c.textures.erase(it);
    }
  } else if (const auto it = c.meshes.find(id); it != c.meshes.end()) {
    discard(it->second);
    c.meshes.erase(it);
  }
  // Outside a frame there may be no later submission to free it.
  if (!c.commands)
    submit();
}
API void destroy(int id) {
  if (!activate(id))
    return;
  auto &c = *current;
  bindTarget(0, 0);
  for (auto &[_, m] : c.meshes)
    discard(m);
  for (auto &[_, b] : c.batches)
    drop(b.data);
  for (auto &[_, stream] : c.attributes)
    drop(stream.data);
  for (auto &[_, t] : c.textures)
    discard(t);
  for (auto &[_, t] : c.targets)
    if (t.own)
      drop(t.depth);
  for (auto &t : c.empty)
    drop(t.data);
  for (auto &chunk : c.chunks)
    drop(chunk.data);
  for (auto &[_, k] : c.kernels)
    drop(k.params);
  drop(c.backdrop.data);
  drop(c.lights);
  c.clearColor = c.clearDepth = c.clearStencil = false;
  submit();
  discardCanvas(c);
  for (auto &[_, surface] : c.parked)
    discardCanvas(surface);
  contexts.erase(id);
  current = contexts.empty() ? nullptr : &contexts.begin()->second;
}

#include "compute.hpp"
