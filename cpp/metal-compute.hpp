// Storage and TSL compute on the native Metal renderer. The JS host and
// browser emit identical Vulkan GLSL and ResourceBinding triples.
#pragma once

API void attachStorage(unsigned key, const void *data, size_t bytes) {
  // GPU-only scratch buffers have no host data to upload.
  id<MTLBuffer> value = data ? buffer(data, bytes)
      : [gpu newBufferWithLength:bytes options:MTLResourceStorageModeShared];
  need(value, "Metal is out of storage memory");
  current->storage[key] = value;
}
API void detachStorage(unsigned key) { current->storage.erase(key); }
// A CPU edit may follow a compute dispatch in the same frame. Preserve that
// ordering and all untouched GPU-written words without a host readback.
API bool writeStorage(unsigned key, size_t offset, const void *data, size_t bytes) {
  const auto found = current->storage.find(key);
  if (found == current->storage.end() || !data || offset % 4 || bytes % 4)
    return false;
  const auto target = found->second;
  if (offset > target.length || bytes > target.length - offset) return false;
  if (bytes) {
    endPass();
    const auto blit = [working() blitCommandEncoder];
    [blit copyFromBuffer:buffer(data, bytes) sourceOffset:0
                toBuffer:target destinationOffset:offset size:bytes];
    [blit endEncoding];
  }
  return true;
}
API bool setStorageInput(unsigned slot, unsigned id) {
  if (slot >= DrawStorage::count || !current->storage.count(id)) return false;
  current->storageInputs[slot] = id;
  return true;
}
API bool storageStream(unsigned key, unsigned slot, unsigned storage,
                       unsigned width, unsigned count, bool copies) {
  auto &c = *current;
  if (slot >= 12 || width < 1 || width > 4 || !c.meshes.count(key) ||
      !c.storage.count(storage))
    return false;
  const auto data = c.storage.at(storage);
  const unsigned stride = width == 3 ? 4u : width;
  if (size_t(count) * stride * sizeof(float) > data.length)
    return false;
  c.meshes.at(key).extra[slot] = {data, width, unsigned(copies), stride};
  return true;
}
API void waitStorage() {
  // A fence command buffer also waits for kernels submitted before this call.
  working();
  submit(true);
}
API bool readStorage(unsigned key, size_t offset, size_t bytes, void *out) {
  auto &storage = current->storage;
  if (!storage.count(key))
    return false;
  const auto data = storage.at(key);
  if (offset > data.length || bytes > data.length - offset)
    return false;
  waitStorage();
  std::memcpy(out, static_cast<const char *>(data.contents) + offset, bytes);
  return true;
}

API bool storageImage(unsigned key, unsigned w, unsigned h, unsigned depth,
                      unsigned format, unsigned how) {
  constexpr MTLPixelFormat formats[] = {
      MTLPixelFormatRGBA8Unorm, MTLPixelFormatRGBA16Float,
      MTLPixelFormatRGBA32Float, MTLPixelFormatR32Float};
  if (format >= std::size(formats) || !w || !h)
    return false;
  const bool mips = (how & Mips) != 0;
  const auto data = image(formats[format], w, h, mips,
                          (how & ArrayLayers) ? MTLTextureType2DArray :
                          depth ? MTLTextureType3D : MTLTextureType2D,
                          depth ? depth : 1, 1, true);
  current->textures[key] = {data, how, mips};
  return true;
}

API void makeKernel(unsigned key, const char *source, size_t length, size_t) {
  static shaderc::Compiler compiler;
  shaderc::CompileOptions target;
  // Subgroup operations require SPIR-V 1.3. Keep ordinary kernels on the
  // original baseline so they don't take a newer shader path unnecessarily.
  if (std::string_view(source, length).find("GL_KHR_shader_subgroup_") !=
      std::string_view::npos)
    target.SetTargetEnvironment(shaderc_target_env_vulkan, shaderc_env_version_vulkan_1_1);
  const auto result = compiler.CompileGlslToSpv(
      source, length, shaderc_compute_shader, "node.comp", target);
  need(result.GetCompilationStatus() == shaderc_compilation_status_success,
       result.GetErrorMessage());
  spirv_cross::CompilerMSL msl(result.cbegin(),
                               result.cend() - result.cbegin());
  auto options = msl.get_msl_options();
  options.enable_decoration_binding = true;
  options.platform = spirv_cross::CompilerMSL::Options::macOS;
  options.set_msl_version(2, 3);
  msl.set_msl_options(options);
  Context::Kernel k;
  k.group = MTLSizeMake(
      msl.get_execution_mode_argument(spv::ExecutionModeLocalSize, 0),
      msl.get_execution_mode_argument(spv::ExecutionModeLocalSize, 1),
      msl.get_execution_mode_argument(spv::ExecutionModeLocalSize, 2));
  // Metal has a separate index space for samplers. Compact their indices,
  // including any sampler only used to construct a texelFetch expression.
  for (const auto &s : msl.get_shader_resources().separate_samplers) {
    const auto at = msl.get_decoration(s.id, spv::DecorationBinding);
    const unsigned unit = k.samplers.size();
    k.samplers.emplace(at, unit);
    msl.set_decoration(s.id, spv::DecorationBinding, unit);
  }
  const auto fn = [library(msl.compile()) newFunctionWithName:@"main0"];
  need(fn, "Missing Metal compute entry point");
  NSError *error = nil;
  k.pipeline = [gpu newComputePipelineStateWithFunction:fn error:&error];
  need(k.pipeline, reason(error));
  need(k.group.width * k.group.height * k.group.depth <=
           k.pipeline.maxTotalThreadsPerThreadgroup,
       "Too many Metal threads per workgroup");
  current->kernels[key] = std::move(k);
}
API void freeKernel(unsigned key) { current->kernels.erase(key); }

struct ResourceBinding {
  unsigned slot, kind, key;
};
API bool dispatchKernel(unsigned key, const void *params, size_t bytes,
                        const ResourceBinding *resources, size_t count,
                        unsigned x, unsigned y, unsigned z, unsigned indirect) {
  auto &c = *current;
  if (indirect && (!c.storage.count(indirect) || c.storage.at(indirect).length < 12))
    return false;
  if (!c.kernels.count(key))
    return false;
  const auto &k = c.kernels.at(key);
  for (size_t i = 0; i < count; ++i) {
    const auto [slot, kind, id] = resources[i];
    if (kind == 0 ? !c.storage.count(id) : !c.textures.count(id))
      return false;
    if (kind >= 3 && kind - 3 >= c.textures.at(id).data.mipmapLevelCount)
      return false;
  }
  endPass();
  const auto commands = [working() computeCommandEncoder];
  [commands setComputePipelineState:k.pipeline];
  if (bytes <= 4096)
    [commands setBytes:params length:bytes atIndex:0];
  else
    [commands setBuffer:buffer(params, bytes) offset:0 atIndex:0];
  for (size_t i = 0; i < count; ++i) {
    const auto [slot, kind, id] = resources[i];
    if (kind == 0)
      [commands setBuffer:c.storage.at(id) offset:0 atIndex:slot];
    else {
      auto &t = c.textures.at(id);
      if (kind == 1)
        [commands setTexture:t.view ?: t.data atIndex:slot];
      else if (kind >= 3) {
        // texture.write() targets level zero of the supplied view.
        const auto texture = t.data;
        if (t.storageViews.empty()) t.storageViews.resize(texture.mipmapLevelCount);
        auto &view = t.storageViews[kind - 3];
        if (!view) {
          view = texture.mipmapLevelCount == 1 ? texture :
              [texture newTextureViewWithPixelFormat:texture.pixelFormat
                       textureType:texture.textureType levels:NSMakeRange(kind - 3, 1)
                       slices:NSMakeRange(0, texture.arrayLength)];
          need(view, "Cannot create storage mip view");
        }
        [commands setTexture:view atIndex:slot];
      } else if (k.samplers.count(slot))
        [commands setSamplerState:sampler(t.how, t.mips, false)
                          atIndex:k.samplers.at(slot)];
    }
  }
  if (indirect)
    [commands dispatchThreadgroupsWithIndirectBuffer:c.storage.at(indirect)
                               indirectBufferOffset:0
                              threadsPerThreadgroup:k.group];
  else
    [commands dispatchThreadgroups:MTLSizeMake(x, y, z)
             threadsPerThreadgroup:k.group];
  [commands endEncoding];
  return true;
}
