// WebGPU compute uses the same device, texture registry and submission order
// as raster draws. A JS BufferAttribute owns the imported buffer so readback,
// compute and multiple mesh streams can all refer to the same allocation.
API void attachStorage(unsigned id, WGPUBuffer foreign) {
  current->storage[id] = wgpu::Buffer::Acquire(foreign);
}
API void detachStorage(unsigned id) {
  submit();
  current->storage.erase(id);
}
API bool setStorageInput(unsigned slot, unsigned id) {
  if (slot >= DrawStorage::count || !current->storage.count(id)) return false;
  current->storageInputs[slot] = id;
  return true;
}
API bool storageStream(unsigned id, unsigned slot, unsigned storage,
                       unsigned width, unsigned count, bool copies) {
  auto &c = *current;
  if (slot >= 12 || width < 1 || width > 4 || !c.meshes.count(id) ||
      !c.storage.count(storage))
    return false;
  auto &mesh = c.meshes.at(id);
  auto &e = mesh.extra[slot];
  if (e.data.Get() != c.storage.at(storage).Get())
    mesh.points.clear();
  if (!e.storageStride)
    drop(e.data);
  // std430 arrays align vec3 elements as if they were vec4.
  e = {c.storage.at(storage), width, count, copies, width == 3 ? 4u : width};
  return true;
}

API bool storageImage(unsigned id, unsigned w, unsigned h, unsigned depth,
                      unsigned format, unsigned how) {
  constexpr wgpu::TextureFormat formats[] = {
      wgpu::TextureFormat::RGBA8Unorm, wgpu::TextureFormat::RGBA16Float,
      wgpu::TextureFormat::RGBA32Float, wgpu::TextureFormat::R32Float};
  if (format >= std::size(formats) || !w || !h)
    return false;
  Kinds kind;
  kind.solid = depth != 0 && !(how & ArrayLayers);
  kind.layers = depth ? depth : 1;
  kind.mips = (how & Mips) != 0;
  const auto data = image(formats[format], w, h,
                          readable | copyable | writable | drawable |
                              wgpu::TextureUsage::StorageBinding,
                          kind);
  keepTexture(current->textures[id], data, how, kind.mips);
  return true;
}

API void makeKernel(unsigned id, const char *source, size_t length, size_t size) {
  auto &c = *current;
  char *wgsl = toWGSL(source, length, 2);
  wgpu::ComputePipelineDescriptor d;
  d.compute.module = module(wgsl);
  free(wgsl);
  auto &k = c.kernels[id];
  k.pipeline = c.device.CreateComputePipeline(&d);
  k.params = buffer(nullptr, size, wgpu::BufferUsage::Uniform);
}
API void freeKernel(unsigned id) {
  auto &c = *current;
  const auto it = c.kernels.find(id);
  if (it == c.kernels.end())
    return;
  drop(it->second.params);
  c.kernels.erase(it);
}
struct ResourceBinding {
  unsigned slot, kind, id;
};
API bool dispatchKernel(unsigned id, const void *params, size_t bytes,
                        const ResourceBinding *resources, size_t count,
                        unsigned x, unsigned y, unsigned z, unsigned indirect) {
  auto &c = *current;
  if (indirect && (!c.storage.count(indirect) || c.storage.at(indirect).GetSize() < 12))
    return false;
  if (!c.kernels.count(id))
    return false;
  auto &k = c.kernels.at(id);
  std::vector<wgpu::BindGroupEntry> entries{bind(0, k.params, bytes)};
  for (size_t i = 0; i < count; ++i) {
    const auto [slot, kind, key] = resources[i];
    if (kind == 0) {
      if (!c.storage.count(key))
        return false;
      const auto &data = c.storage.at(key);
      entries.push_back(bind(slot, data, data.GetSize()));
    } else {
      if (!c.textures.count(key))
        return false;
      auto &t = c.textures.at(key);
      if (kind == 1)
        entries.push_back(bind(slot, t.view));
      else if (kind == 2)
        entries.push_back(bind(slot, sampler(t.how, t.mips)));
      else {
        // A storage view selects one mip, retaining the whole array or
        // volume. The sampled view of this image still spans every level.
        const unsigned level = kind - 3;
        const unsigned levels = t.data.GetMipLevelCount();
        if (level >= levels) return false;
        if (t.storageViews.empty()) t.storageViews.resize(levels);
        auto &view = t.storageViews[level];
        if (levels == 1) view = t.view;
        if (view) {
          entries.push_back(bind(slot, view));
          continue;
        }
        wgpu::TextureViewDescriptor d;
        d.dimension = (t.how & ArrayLayers) ? wgpu::TextureViewDimension::e2DArray
            : t.data.GetDimension() == wgpu::TextureDimension::e3D
                  ? wgpu::TextureViewDimension::e3D : wgpu::TextureViewDimension::e2D;
        d.baseMipLevel = level;
        d.mipLevelCount = 1;
        view = t.data.CreateView(&d);
        entries.push_back(bind(slot, view));
      }
    }
  }

  // Flush earlier render passes before overwriting uniforms or resources.
  submit();
  c.queue.WriteBuffer(k.params, 0, params, bytes);
  wgpu::ComputePassDescriptor descriptor;
  descriptor.timestampWrites = c.timing[1].writes();
  auto pass = recording().BeginComputePass(&descriptor);
  pass.SetPipeline(k.pipeline);
  pass.SetBindGroup(0, group(k.pipeline.GetBindGroupLayout(0), entries));
  if (indirect) pass.DispatchWorkgroupsIndirect(c.storage.at(indirect), 0);
  else pass.DispatchWorkgroups(x, y, z);
  pass.End();
  submit();
  return true;
}
