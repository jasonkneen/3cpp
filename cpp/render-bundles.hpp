#pragma once
#include <cstdint>
#include <map>
#include <vector>
#include <webgpu/webgpu_cpp.h>

// WebGPU records buffer handles and dynamic offsets in a render bundle, not
// their contents. Keep the exact bindings alive until the next comparison.
// A changed transform, camera or scalar uniform only rewrites the ring buffer.
struct BundleDraw {
  struct Stream {
    wgpu::Buffer buffer;
    uint64_t offset = 0, size = wgpu::kWholeSize;
  };
  wgpu::RenderPipeline pipeline;
  wgpu::BindGroup group, points;
  wgpu::Buffer indices;
  std::vector<Stream> vertices;
  unsigned offsets[2]{};
  unsigned first = 0, count = 0, instances = 0, used = 0;
  bool changed = true;

  template<class T> void bind(T &dst, const T &src) {
    if (dst.Get() != src.Get()) {
      dst = src;
      changed = true;
    }
  }
  void begin(const wgpu::RenderPipeline &p, const wgpu::BindGroup &g,
             const unsigned *at) {
    used = 0;
    bind(pipeline, p);
    bind(group, g);
    for (int i = 0; i < 2; ++i)
      if (offsets[i] != at[i]) {
        offsets[i] = at[i];
        changed = true;
      }
  }
  void vertex(unsigned slot, const wgpu::Buffer &buffer,
              uint64_t offset, uint64_t size) {
    if (slot >= vertices.size()) vertices.resize(slot + 1);
    auto &stream = vertices[slot];
    bind(stream.buffer, buffer);
    if (offset != stream.offset || size != stream.size) {
      stream.offset = offset;
      stream.size = size;
      changed = true;
    }
    used = slot + 1;
  }
  void draw(unsigned n, unsigned copies, unsigned start,
            const wgpu::Buffer &index = {}, const wgpu::BindGroup &input = {}) {
    bind(indices, index);
    bind(points, input);
    if (vertices.size() != used) {
      vertices.resize(used);
      changed = true;
    }
    if (first != start || count != n || instances != copies) {
      first = start;
      count = n;
      instances = copies;
      changed = true;
    }
  }
  void encode(const wgpu::RenderBundleEncoder &encoder) {
    encoder.SetPipeline(pipeline);
    encoder.SetBindGroup(0, group, 2, offsets);
    if (points) encoder.SetBindGroup(1, points);
    for (unsigned i = 0; i < used; ++i) {
      const auto &v = vertices[i];
      encoder.SetVertexBuffer(i, v.buffer, v.offset, v.size);
    }
    if (indices) {
      encoder.SetIndexBuffer(indices, wgpu::IndexFormat::Uint32);
      encoder.DrawIndexed(count, instances, first);
    } else {
      encoder.Draw(count, instances, 0, first);
    }
    changed = false;
  }
};

struct BundleCommands {
  std::vector<BundleDraw> draws;
  wgpu::RenderBundle bundle;
  unsigned version = 0;
  size_t length = 0;
  BundleDraw &next() {
    if (length == draws.size()) draws.emplace_back();
    return draws[length++];
  }
  bool needsRecording() const {
    if (!bundle || length != draws.size()) return true;
    for (const auto &draw : draws) if (draw.changed) return true;
    return false;
  }
};

// Sorting may split one group around another object. Each contiguous run
// must play at its original position, including between transparent draws.
struct BundleCache {
  std::map<std::pair<unsigned,unsigned>, BundleCommands> runs;
  BundleCommands *active = nullptr;
  void begin(unsigned id, unsigned part, unsigned version) {
    if (runs.size() >= 512 && !runs.contains({id,part})) runs.clear();
    auto &run = runs[{id,part}];
    if (run.version != version) run.bundle = nullptr;
    run.version = version;
    run.length = 0;
    active = &run;
  }
};
