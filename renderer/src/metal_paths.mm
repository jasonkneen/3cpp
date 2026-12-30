#include <3cpp/metal.hpp>
#include "metalPipeline.hpp"
#include <array>
#include <limits>
#include <map>
#include <mutex>

namespace cpp3::ui {
namespace {
constexpr char source[] = R"metal(
#include <metal_stdlib>
using namespace metal;

struct Job {
    uint4 box;
    uint4 segments;
    uint4 paint;
    float4 x, y;
};

// Exact integral of a linearly varying x clipped to the pixel. Accumulating
// signed areas gives the fill coverage, including counters in glyphs. The
// path builder has already flattened curves to a fraction of a device pixel.
float coverage(device const float4* edges, uint count, float2 p, bool odd) {
    float area = 0.0f;
    for (uint i = 0; i < count; ++i) {
        float4 e = edges[i] - p.xyxy;
        float low = max(min(e.y, e.w), 0.0f);
        float high = min(max(e.y, e.w), 1.0f);
        if (high <= low || max(e.x, e.z) <= 0.0f) continue;
        float h = copysign(high - low, e.w - e.y);
        if (min(e.x, e.z) >= 1.0f) { area += h; continue; }
        float slope = (e.z - e.x) / (e.w - e.y);
        float l = e.x + (low - e.y) * slope;
        float r = e.x + (high - e.y) * slope;
        float a = min(l,r), b = max(l,r);
        if (a >= 0.0f && b <= 1.0f) {
            area += h * (a + b) * 0.5f;
        } else if (b > 0.0f) {
            float ca = saturate(a), cb = saturate(b);
            float trapezoid = (cb - ca) * (ca + cb) * 0.5f;
            area += h * (trapezoid + max(0.0f, b - max(a,1.0f))) / max(1e-7f,b-a);
        }
    }
    return odd ? 1.0f - abs(2.0f*fract(0.5f*area) - 1.0f) : saturate(abs(area));
}

float4 gradient(device const float4* stops, uint count, float t) {
    float4 c = stops[0];
    float start = stops[1].x;
    if (t <= start) return c;
    for (uint i = 1; i < count; ++i) {
        float end = stops[2*i+1].x;
        float4 next = stops[2*i];
        if (t <= end) return mix(c,next,saturate((t-start)/max(end-start,1e-7f)));
        start = end;
        c = next;
    }
    return c;
}

kernel void paths(device const Job* jobs [[buffer(0)]],
                  device const float4* data [[buffer(1)]],
                  device const uint4* blocks [[buffer(2)]],
                  texture2d<float, access::write> dest [[texture(0)]],
                  uint2 group [[threadgroup_position_in_grid]],
                  uint2 localPixel [[thread_position_in_threadgroup]]) {
    uint4 block = blocks[group.x];
    Job job = jobs[block.x];
    uint2 pixel = block.yz + localPixel;
    if (any(pixel >= job.box.zw)) return;
    float2 p = float2(pixel);
    float alpha = coverage(data + job.segments.x, job.segments.y, p, (job.paint.x & 1u) != 0);
    if (alpha > 0 && job.segments.w > 0)
        alpha *= coverage(data + job.segments.z, job.segments.w, p, (job.paint.x & 2u) != 0);
    float4 color = float4(alpha);
    if (alpha > 0 && job.paint.y != 0) {
        float3 coord = float3(p + 0.5f, 1.0f);
        float2 uv = float2(dot(job.x.xyz,coord),dot(job.y.xyz,coord));
        float t = uv.x;
        if (job.paint.y == 2) t = length(uv);
        if (job.paint.y == 3) t = fract(atan2(-uv.y,uv.x) / 6.28318530718f - job.x.w);
        if (job.y.w == 1.0f) t = fract(t);
        if (job.y.w == 2.0f) t = 1.0f - abs(2.0f*fract(t*0.5f) - 1.0f);
        color = gradient(data + job.paint.z,job.paint.w,t) * alpha;
    }
    dest.write(color, job.box.xy + pixel);
}
)metal";

using U4 = std::array<uint32_t,4>;
struct Job {
  U4 box, segments, paint;
  Vec4 x,y;
};
static_assert(sizeof(Job) == 80);
struct State {
  id<MTLComputePipelineState> pipeline;
  explicit State(id<MTLDevice> device) {
    auto function = [metal::library(device,source) newFunctionWithName:@"paths"];
    NSError* error = nil;
    pipeline = [device newComputePipelineStateWithFunction:function error:&error];
    if (!pipeline) throw std::runtime_error(metal::reason(error));
  }
};
std::shared_ptr<State> pipelineFor(id<MTLDevice> device) {
  static std::mutex lock;
  static std::map<uintptr_t,std::weak_ptr<State>> entries;
  std::lock_guard guard(lock);
  auto& entry = entries[reinterpret_cast<uintptr_t>((__bridge void*)device)];
  if (auto existing = entry.lock()) return existing;
  auto made = std::make_shared<State>(device);
  entry = made;
  return made;
}

template<typename T>
id<MTLBuffer> upload(id<MTLDevice> device, const std::vector<T>& items) {
  auto result = [device newBufferWithBytes:items.data() length:items.size()*sizeof(T)
                                   options:MTLResourceStorageModeShared];
  if (!result) throw std::runtime_error("3cpp path buffer allocation failed");
  return result;
}
} // namespace

struct MetalPaths::Impl {
  std::shared_ptr<State> state;
  std::vector<Job> jobs;
  std::vector<Vec4> data;
  std::vector<U4> blocks;
};
MetalPaths::MetalPaths(id<MTLDevice> device) : impl_(new Impl) {
  if (!device) throw std::invalid_argument("3cpp paths require a Metal device");
  impl_->state = pipelineFor(device);
}
MetalPaths::~MetalPaths() = default;

void MetalPaths::rasterize(id<MTLCommandBuffer> commands, id<MTLTexture> atlas,
                           std::span<const PathTile> tiles) {
  if (tiles.empty()) return;
  auto& [state,jobs,data,blocks] = *impl_;
  auto device = state->pipeline.device;
  if (!commands || commands.device != device || atlas.device != device ||
      !(atlas.usage & MTLTextureUsageShaderWrite) || atlas.pixelFormat != MTLPixelFormatRGBA8Unorm)
    throw std::invalid_argument("3cpp paths require a writable RGBA8 texture on the same device");
  jobs.clear();
  data.clear();
  blocks.clear();
  for (const auto& tile : tiles) {
    if (!tile.path || tile.path->edges.empty() || !tile.width || !tile.height ||
        size_t(tile.x)+tile.width > atlas.width || size_t(tile.y)+tile.height > atlas.height)
      throw std::invalid_argument("Invalid 3cpp path tile");
    const auto& path = *tile.path;
    if (path.paint != Path::Paint::Mask && path.stops.empty())
      throw std::invalid_argument("Gradient needs a color stop");
    if (data.size()+path.edges.size()+path.clip.size()+path.stops.size()*2 > UINT32_MAX)
      throw std::length_error("3cpp path batch too large");
    const auto index = uint32_t(jobs.size());
    Job job;
    job.box = {tile.x,tile.y,tile.width,tile.height};
    job.segments = {uint32_t(data.size()),uint32_t(path.edges.size()),
                    uint32_t(data.size()+path.edges.size()),uint32_t(path.clip.size())};
    data.insert(data.end(),path.edges.begin(),path.edges.end());
    data.insert(data.end(),path.clip.begin(),path.clip.end());
    job.paint = {(path.evenOdd ? 1u : 0u) | (path.clipEvenOdd ? 2u : 0u),
                 unsigned(path.paint),uint32_t(data.size()),uint32_t(path.stops.size())};
    job.x = path.x;
    job.y = path.y;
    job.y.w = float(path.spread);
    for (auto stop : path.stops) {
      auto c = stop.color;
      data.push_back({c.x*c.w,c.y*c.w,c.z*c.w,c.w});
      data.push_back({stop.position,0,0,0});
    }
    jobs.push_back(job);
    for (unsigned y = 0; y < tile.height; y += 8)
      for (unsigned x = 0; x < tile.width; x += 8) blocks.push_back({index,x,y,0});
  }
  auto params = upload(device,jobs);
  auto edges = upload(device,data);
  auto work = upload(device,blocks);
  auto pipeline = state->pipeline;
  auto encoder = [commands computeCommandEncoder];
  if (!encoder) throw std::runtime_error("3cpp paths require a command buffer outside a render pass");
  encoder.label = @"3cpp vector coverage";
  [encoder setComputePipelineState:pipeline];
  [encoder setBuffer:params offset:0 atIndex:0];
  [encoder setBuffer:edges offset:0 atIndex:1];
  [encoder setBuffer:work offset:0 atIndex:2];
  [encoder setTexture:atlas atIndex:0];
  [encoder dispatchThreadgroups:MTLSizeMake(blocks.size(),1,1) threadsPerThreadgroup:MTLSizeMake(8,8,1)];
  [encoder endEncoding];
  if (!commands.retainedReferences) {
    [commands addCompletedHandler:^(id<MTLCommandBuffer>) {
      (void)params; (void)edges; (void)work; (void)atlas; (void)pipeline;
    }];
  }
}
} // namespace cpp3::ui
