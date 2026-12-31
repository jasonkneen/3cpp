#include <GLES3/gl3.h>
#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <emscripten.h>
#include <emscripten/html5.h>
#include <string>
#include <unordered_map>
#include <vector>
#define API extern "C" EMSCRIPTEN_KEEPALIVE
#include "backend.hpp"
#include "passes.hpp"
#include "nodes3d.hpp" // storage: exports node alloc/attach/world-update for src/core.js
// GL can hand out the name of a deleted buffer again, so each one made also
// has a number of its own.
struct Buffer {
  GLuint name = 0;
  unsigned serial = 0;
  void make() {
    static unsigned made = 0;
    if (name)
      return;
    glGenBuffers(1, &name);
    serial = ++made;
  }
};
// Where a vertex input comes from. Without a buffer it is off.
struct Input {
  Buffer from;
  unsigned width = 0, stride = 0, divisor = 0;
  size_t offset = 0;
  bool operator==(const Input &b) const {
    return from.serial == b.from.serial && width == b.width &&
           stride == b.stride && divisor == b.divisor && offset == b.offset;
  }
};
using Inputs = std::array<Input, 16>;
// A vertex array, and the inputs it was last given.
struct Layout {
  GLuint name = 0;
  Inputs inputs{};
};
struct Mesh {
  Buffer vbo, ibo;
  unsigned count = 0;
  // Batches sharing the geometry each have a layout, so drawing them in turn
  // changes no inputs. One borrowed from a feedback buffer can only be set
  // while its name is lent, and then every draw uses the first layout.
  Inputs inputs{};
  bool borrowed = false;
  Layout layout;
  std::unordered_map<unsigned, Layout> copies;
};
// Matrices for every copy, then optional colours, in one buffer.
struct Batch {
  Buffer vbo;
  size_t colors = 0;
  bool mirrored = false;
  // The meshes with a layout for it.
  std::vector<unsigned> meshes;
};
struct Texture {
  GLuint name = 0;
  GLenum target = GL_TEXTURE_2D;
  bool owned = true;
  // How a texture that draws go to keeps its pixels.
  GLenum stored = 0;
  int width = 0, height = 0;
  unsigned layers = 0, how = 0;
  bool levels = false;
};
// Textures that draws go to, with a depth buffer if it needs its own.
struct Offscreen {
  // The cube texture whose faces it draws, if it has one.
  GLuint frame = 0, buffer = 0, cube = 0, volume = 0;
  std::vector<GLuint> extraLayers;
  unsigned attachments = 1;
  unsigned level = 0;
  // Where draws go when it has several samples a pixel, and what it holds.
  // resolve() averages them into `frame`, whose textures can be read.
  GLuint many = 0, colors = 0;
  bool deep = false, stencil = false;
  GLenum colorFormat = 0, depthFormat = 0;
  int width = 0, height = 0;
  // As in Three, each face of a cube has a depth buffer of its own, so that
  // without a clear no face hides behind another. Made when first drawn to.
  bool faced = false;
  std::array<GLuint, 6> faces{};
};
// A uniform the engine sets itself, with the value the program last received.
struct Setting {
  GLint location = -1;
  bool sent = false;
  float value[16];
};
// A uniform a material supplies, at its place in the packed values.
struct Param {
  std::string name;
  GLint location;
  GLenum type;
  unsigned offset, count, width;
};
struct Program {
  GLuint id = 0;
  unsigned clipDistances = 0;
  std::vector<Param> params;
  std::vector<float> values;
  std::string samplers;
  Setting view, probeView, eye, orthographic, exposure, logDepth, sunMatrix,
      sunParams, probeParams, radiance, localOn;
  GLint tile = -1, range = -1, filter = -1, matrix = -1, axes = -1;
  unsigned localSerial = 0;
};
struct Context {
  std::unordered_map<unsigned,std::vector<GLuint>> queries;
  std::vector<GLuint> freeQueries;
  GLint maxAnisotropy = -1;
  EMSCRIPTEN_WEBGL_CONTEXT_HANDLE ctx = 0;
  GLuint ubo = 0, lights = 0, localSampler = 0;
  bool comparing = false;
  std::unordered_map<unsigned, Program> programs;
  std::unordered_map<unsigned, Mesh> meshes;
  std::unordered_map<unsigned, Buffer> attributes;
  std::unordered_map<unsigned, Batch> batches;
  std::unordered_map<unsigned, Texture> textures;
  std::unordered_map<unsigned, Offscreen> targets;
  // The target draws go to now.
  unsigned target = 0;
  Eye eye{};
  Sun sun{};
  Local local{};
  unsigned sunTexture = nothing, localTexture = nothing, localSerial = 0;
  GLuint copyFrame = 0, cropFrame = 0, cropBuffer = 0;
  GLenum cropFormat = 0;
  int cropWidth = 0, cropHeight = 0;
  bool canvasStencil = false, canvasAlpha = true;
  GLuint backdrop = 0, decoded = 0, decodeBuffer = 0, blankArray = 0;
  // What the GL context currently has set. Anything unknown is set again.
  GLuint program = 0, array = 0;
  bool white = false;
  unsigned clipDistances = 0;
  unsigned state = keep;
  Raster raster{};
  bool block = false;
  struct {
    GLenum target = 0;
    GLuint name = 0;
  } bound[units];
  int active = -1;
};
static std::unordered_map<int, Context> contexts;
static Context *current;
// Other code may have changed the context, so assume nothing about it.
API void forget() {
  auto &c = *current;
  c.program = 0;
  c.array = keep;
  c.white = false;
  c.state = keep;
  c.block = false;
  c.active = -1;
  for (auto &b : c.bound)
    b = {};
}
// WEBGL_clip_cull_distance requires an enable per plane. Never enable a
// distance outside the active program's output array.
static void setClipDistances(unsigned count) {
  constexpr GLenum first = 0x3000; // CLIP_DISTANCE0_WEBGL
  auto &enabled = current->clipDistances;
  while (enabled < count)
    glEnable(first + enabled++);
  while (enabled > count)
    glDisable(first + --enabled);
}
static void useProgram(GLuint id) {
  if (current->program == id)
    return;
  glUseProgram(id);
  current->program = id;
}
static void useArray(GLuint id) {
  if (current->array == id)
    return;
  glBindVertexArray(id);
  current->array = id;
}
// Binds a layout, changing the inputs that differ from those wanted.
static void useLayout(Layout &a, const Inputs &wanted, const Buffer &indices) {
  const bool made = !a.name;
  if (made)
    glGenVertexArrays(1, &a.name);
  useArray(a.name);
  if (made)
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, indices.name);
  for (unsigned i = 0; i < wanted.size(); ++i) {
    auto &has = a.inputs[i];
    const auto &want = wanted[i];
    if (has == want)
      continue;
    if (want.from.serial) {
      glBindBuffer(GL_ARRAY_BUFFER, want.from.name);
      if (!has.from.serial)
        glEnableVertexAttribArray(i);
      glVertexAttribPointer(i, want.width, GL_FLOAT, GL_FALSE, want.stride,
                            reinterpret_cast<void *>(want.offset));
    } else
      glDisableVertexAttribArray(i);
    if (has.divisor != want.divisor)
      glVertexAttribDivisor(i, want.divisor);
    has = want;
  }
}
static void dropLayout(Layout &a) {
  if (current->array == a.name)
    current->array = keep;
  glDeleteVertexArrays(1, &a.name);
}
static void useUnit(int unit) {
  if (current->active == unit)
    return;
  glActiveTexture(GL_TEXTURE0 + unit);
  current->active = unit;
}
static void bindUnit(int unit, GLenum target, GLuint name) {
  auto &b = current->bound[unit];
  if (b.target == target && b.name == name)
    return;
  useUnit(unit);
  glBindTexture(target, name);
  b.target = target;
  b.name = name;
}
// Selects a texture to be filled in or configured.
static void edit(GLenum target, GLuint name) {
  useUnit(0);
  glBindTexture(target, name);
  current->bound[0].target = target;
  current->bound[0].name = name;
}
static Texture &textureAt(unsigned id, GLenum target) {
  auto &t = current->textures[id];
  if (!t.name)
    glGenTextures(1, &t.name);
  t.target = target;
  edit(target, t.name);
  return t;
}
static void send(Setting &s, GLenum type, const float *value, unsigned count) {
  if (s.location < 0 ||
      (s.sent && !std::memcmp(s.value, value, count * sizeof(float))))
    return;
  std::copy_n(value, count, s.value);
  s.sent = true;
  switch (type) {
  case GL_BOOL:
    glUniform1i(s.location, value[0] != 0);
    break;
  case GL_FLOAT:
    glUniform1fv(s.location, 1, value);
    break;
  case GL_FLOAT_VEC2:
    glUniform2fv(s.location, 1, value);
    break;
  case GL_FLOAT_VEC3:
    glUniform3fv(s.location, 1, value);
    break;
  case GL_FLOAT_VEC4:
    glUniform4fv(s.location, 1, value);
    break;
  case GL_FLOAT_MAT4:
    glUniformMatrix4fv(s.location, 1, GL_FALSE, value);
  }
}
static GLuint shader(GLenum type, const char *body) {
  GLuint sh = glCreateShader(type);

  glShaderSource(sh, 1, &body, nullptr);
  glCompileShader(sh);
  GLint ok;
  glGetShaderiv(sh, GL_COMPILE_STATUS, &ok);
  if (!ok) {
    char msg[2048];
    glGetShaderInfoLog(sh, sizeof(msg), nullptr, msg);
    fprintf(stderr, "%s\n", msg);
    glDeleteShader(sh);
    return 0;
  }
  return sh;
}
API int activate(int id) {
  auto it = contexts.find(id);
  if (it == contexts.end())
    return 0;
  current = &it->second;
  forget();
  if (!(emscripten_webgl_make_context_current(id) == EMSCRIPTEN_RESULT_SUCCESS))
    return 0;
  // GL_UNIFORM_BUFFER's indexed binding points 0 (Draw) and 1 (lights) are
  // global state, not part of a context - a real browser's separate context
  // per canvas, and this project's own separate EGL context per headless
  // canvas, both isolate it anyway, but the one real context every canvas
  // shares on the windowed desktop path does not: create() bound these once
  // per canvas, so a second canvas's own create() silently stole both
  // points from the first, and nothing gave them back on activate. Redoing
  // it here is a no-op everywhere that already isolates it, and correct
  // where it doesn't; current->ubo/lights are still 0 the first time this
  // runs, from inside create() itself, which binds the real ones right
  // after.
  glBindBufferBase(GL_UNIFORM_BUFFER, 0, current->ubo);
  glBindBufferBase(GL_UNIFORM_BUFFER, 1, current->lights);
  return 1;
}
API int attachSurface(const char *selector, int aa, int alpha, int preserve, int stencil) {
  EmscriptenWebGLContextAttributes attrs;
  emscripten_webgl_init_context_attributes(&attrs);
  attrs.majorVersion = 2;
  attrs.antialias = aa;
  attrs.alpha = alpha;
  attrs.stencil = stencil;
  attrs.preserveDrawingBuffer = preserve;
  int id = emscripten_webgl_create_context(selector, &attrs);
  if (id <= 0)
    return 0;
  contexts[id].ctx = id;
  contexts[id].canvasAlpha = alpha;
#ifdef __EMSCRIPTEN__
  // Browser drawing buffers use packed storage even when WebGL hides
  // the stencil aspect. Depth blits require the actual format to match.
  contexts[id].canvasStencil = true;
#else
  contexts[id].canvasStencil = stencil;
#endif
  activate(id);
  return id;
}
API int create(const char *selector, int aa, int alpha, int preserve, int stencil) {
  int id = attachSurface(selector, aa, alpha, preserve, stencil);
  if (!id)
    return 0;
  glGenBuffers(1, &current->ubo);
  glBindBufferBase(GL_UNIFORM_BUFFER, 0, current->ubo);
  glBufferData(GL_UNIFORM_BUFFER, sizeof(Draw), nullptr, GL_DYNAMIC_DRAW);
  glGenBuffers(1, &current->lights);
  glBindBufferBase(GL_UNIFORM_BUFFER, 1, current->lights);
  glBufferData(GL_UNIFORM_BUFFER, 16384, nullptr, GL_DYNAMIC_DRAW);
  glDepthFunc(GL_LEQUAL);
  glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE,
                      GL_ONE_MINUS_SRC_ALPHA);
  return id;
}
API void lights(const float *data, unsigned bytes) {
  current->block = false;
  glBindBufferBase(GL_UNIFORM_BUFFER, 1, current->lights);
  glBufferSubData(GL_UNIFORM_BUFFER, 0, bytes, data);
}
static bool integerUniform(GLenum type) {
  switch (type) {
  case GL_BOOL: case GL_BOOL_VEC2: case GL_BOOL_VEC3: case GL_BOOL_VEC4:
  case GL_INT: case GL_INT_VEC2: case GL_INT_VEC3: case GL_INT_VEC4:
  case GL_UNSIGNED_INT: case GL_UNSIGNED_INT_VEC2: case GL_UNSIGNED_INT_VEC3: case GL_UNSIGNED_INT_VEC4:
    return true;
  default: return false;
  }
}
static unsigned wordsIn(GLenum type) {
  switch (type) {
  case GL_BOOL:
  case GL_INT:
  case GL_UNSIGNED_INT:
  case GL_FLOAT:
    return 1;
  case GL_BOOL_VEC2:
  case GL_INT_VEC2:
  case GL_UNSIGNED_INT_VEC2:
  case GL_FLOAT_VEC2:
    return 2;
  case GL_BOOL_VEC3:
  case GL_INT_VEC3:
  case GL_UNSIGNED_INT_VEC3:
  case GL_FLOAT_VEC3:
    return 3;
  case GL_BOOL_VEC4:
  case GL_INT_VEC4:
  case GL_UNSIGNED_INT_VEC4:
  case GL_FLOAT_MAT2:
  case GL_FLOAT_VEC4:
    return 4;
  case GL_FLOAT_MAT3:
    return 9;
  case GL_FLOAT_MAT4:
    return 16;
  }
  return 0;
}
static void reflect(Program &p, const char *vertex, const char *fragment) {
  const auto find = [&](const char *name) {
    return glGetUniformLocation(p.id, name);
  };
  const auto found = findUnits(vertex, fragment);
  p.samplers = found.own;
  for (const auto &[name, i] : found.units) {
    const GLint at = find(name.c_str());
    if (at >= 0)
      glUniform1i(at, i);
  }
  const auto light = glGetUniformBlockIndex(p.id, "LocalLights");
  if (light != GL_INVALID_INDEX)
    glUniformBlockBinding(p.id, light, 1);
  struct Known {
    const char *name;
    bool own;
    Setting *setting;
    GLint *table = nullptr;
  };
  const Known known[] = {{"viewMatrix", true, &p.view},
                         {"cameraPosition", true, &p.eye},
                         {"isOrthographic", true, &p.orthographic},
                         {"toneMappingExposure", true, &p.exposure},
                         {"logDepthBufFC", true, &p.logDepth},
                         {"sunMatrix", found.sun, &p.sunMatrix},
                         {"sunParams", found.sun, &p.sunParams},
                         {"probeView", found.probe, &p.probeView},
                         {"probeParams", found.probe, &p.probeParams},
                         {"radianceInfo", found.radiance, &p.radiance},
                         {"localShadowOn", found.local, &p.localOn},
                         {"localShadowTile", found.local, nullptr, &p.tile},
                         {"localShadowRange", found.local, nullptr, &p.range},
                         {"localShadowFilter", found.local, nullptr, &p.filter},
                         {"localShadowMatrix", found.local, nullptr, &p.matrix},
                         {"localShadowAxes", found.local, nullptr, &p.axes}};
  GLint total = 0;
  glGetProgramiv(p.id, GL_ACTIVE_UNIFORMS, &total);
  unsigned offset = 0;
  for (GLint i = 0; i < total; ++i) {
    char text[256];
    GLint size;
    GLenum type;
    glGetActiveUniform(p.id, i, sizeof(text), nullptr, &size, &type, text);
    const GLint location = find(text);
    const unsigned width = wordsIn(type);
    if (location < 0 || !width)
      continue;
    std::string name = text;
    if (name.size() > 3 && !name.compare(name.size() - 3, 3, "[0]"))
      name.resize(name.size() - 3);
    const auto engine =
        std::find_if(std::begin(known), std::end(known),
                     [&](const Known &k) { return k.own && name == k.name; });
    if (engine != std::end(known)) {
      (engine->setting ? engine->setting->location : *engine->table) = location;
      continue;
    }
    p.params.push_back({name, location, type, offset, unsigned(size), width});
    offset += width * size;
  }
  // Uniforms start at zero, as does this record of them.
  p.values.assign(offset, 0);
}
API int compileProgram(unsigned key, const char *vertex, const char *fragment) {
  GLuint vs = shader(GL_VERTEX_SHADER, vertex),
         fs = shader(GL_FRAGMENT_SHADER, fragment);
  if (!vs || !fs) {
    glDeleteShader(vs);
    glDeleteShader(fs);
    return 0;
  }
  Program p;
  constexpr char token[] = "#define CPP3_CLIP_COUNT ";
  if (auto found = std::strstr(vertex, token)) {
    const unsigned count = found[sizeof(token) - 1] - '0';
    if (count <= 8)
      p.clipDistances = count;
  }
  p.id = glCreateProgram();
  glAttachShader(p.id, vs);
  glAttachShader(p.id, fs);
  glLinkProgram(p.id);
  glDeleteShader(vs);
  glDeleteShader(fs);
  GLint ok;
  glGetProgramiv(p.id, GL_LINK_STATUS, &ok);
  if (!ok) {
    char msg[2048];
    glGetProgramInfoLog(p.id, sizeof(msg), nullptr, msg);
    fprintf(stderr, "%s\n", msg);
    glDeleteProgram(p.id);
    return 0;
  }
  useProgram(p.id);
  const auto block = glGetUniformBlockIndex(p.id, "Draw");
  if (block != GL_INVALID_INDEX)
    glUniformBlockBinding(p.id, block, 0);
  reflect(p, vertex, fragment);
  current->programs[key] = std::move(p);
  return 1;
}
API GLuint programName(unsigned key) {
  auto it = current->programs.find(key);
  return it == current->programs.end() ? 0 : it->second.id;
}
// Tells JavaScript where each of a material's values belongs. A line is a
// sampler's name, or a uniform's name, offset and length.
API const char *programInputs(unsigned key) {
  static std::string text;
  const auto &p = current->programs.at(key);
  text = p.samplers;
  for (const auto &x : p.params)
    text += x.name + " " + std::to_string(x.offset) + " " +
            std::to_string(x.count * x.width) + (integerUniform(x.type) ? " i\n" : "\n");
  return text.c_str();
}
static void sendParams(Program &p, const float *values) {
  if (p.values.empty() ||
      !std::memcmp(p.values.data(), values, p.values.size() * sizeof(float)))
    return;
  for (const auto &x : p.params) {
    const float *v = values + x.offset;
    if (!std::memcmp(&p.values[x.offset], v, x.count * x.width * sizeof(float)))
      continue;
    switch (x.type) {
    case GL_BOOL:
    case GL_INT:
      glUniform1iv(x.location, x.count, reinterpret_cast<const GLint *>(v));
      break;
    case GL_UNSIGNED_INT:
      glUniform1uiv(x.location, x.count, reinterpret_cast<const GLuint *>(v));
      break;
    case GL_BOOL_VEC2:
    case GL_INT_VEC2:
      glUniform2iv(x.location, x.count, reinterpret_cast<const GLint *>(v));
      break;
    case GL_UNSIGNED_INT_VEC2:
      glUniform2uiv(x.location, x.count, reinterpret_cast<const GLuint *>(v));
      break;
    case GL_BOOL_VEC3:
    case GL_INT_VEC3:
      glUniform3iv(x.location, x.count, reinterpret_cast<const GLint *>(v));
      break;
    case GL_UNSIGNED_INT_VEC3:
      glUniform3uiv(x.location, x.count, reinterpret_cast<const GLuint *>(v));
      break;
    case GL_BOOL_VEC4:
    case GL_INT_VEC4:
      glUniform4iv(x.location, x.count, reinterpret_cast<const GLint *>(v));
      break;
    case GL_UNSIGNED_INT_VEC4:
      glUniform4uiv(x.location, x.count, reinterpret_cast<const GLuint *>(v));
      break;
    case GL_FLOAT:
      glUniform1fv(x.location, x.count, v);
      break;
    case GL_FLOAT_VEC2:
      glUniform2fv(x.location, x.count, v);
      break;
    case GL_FLOAT_VEC3:
      glUniform3fv(x.location, x.count, v);
      break;
    case GL_FLOAT_VEC4:
      glUniform4fv(x.location, x.count, v);
      break;
    case GL_FLOAT_MAT2:
      glUniformMatrix2fv(x.location, x.count, GL_FALSE, v);
      break;
    case GL_FLOAT_MAT3:
      glUniformMatrix3fv(x.location, x.count, GL_FALSE, v);
      break;
    case GL_FLOAT_MAT4:
      glUniformMatrix4fv(x.location, x.count, GL_FALSE, v);
    }
  }
  std::memcpy(p.values.data(), values, p.values.size() * sizeof(float));
}
API void upload(unsigned id, const Vertex *v, unsigned nv, const unsigned *ix,
                unsigned ni) {
  auto &m = current->meshes[id];
  m.vbo.make();
  m.ibo.make();
  for (unsigned i = 0; i < 4; i++)
    m.inputs[i] = {m.vbo, i == 3 ? 2u : 3u, sizeof(Vertex), 0,
                   i * 3 * sizeof(float)};
  m.count = ni;
  useLayout(m.layout, m.inputs, m.ibo);
  glBindBuffer(GL_ARRAY_BUFFER, m.vbo.name);
  glBufferData(GL_ARRAY_BUFFER, nv * sizeof(Vertex), v, GL_STATIC_DRAW);
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, m.ibo.name);
  glBufferData(GL_ELEMENT_ARRAY_BUFFER, ni * sizeof(unsigned), ix,
               GL_STATIC_DRAW);
}
// The full minFilter comes from how alone: NearMin picks the base texel
// filter and MipNearest/MipLinear picks how levels blend into each other
// (neither bit is a flat, non-mipmap minFilter), matching three's six
// NearestFilter..LinearMipmapLinearFilter values one for one. Whether levels
// past 0 actually exist is the caller's own business (glGenerateMipmap,
// dataTextureLevel, or neither) - same as in a browser, asking to blend
// levels that were never uploaded is undefined.
static void sample(GLenum target, unsigned how) {
  const auto wrap = [&](GLenum axis, unsigned bit) {
    glTexParameteri(target, axis,
                    how & bit        ? GL_REPEAT
                    : how & bit << 7 ? GL_MIRRORED_REPEAT
                                     : GL_CLAMP_TO_EDGE);
  };
  const bool nearest = how & NearMin;
  const GLenum minFilter = how & MipLinear
                                ? (nearest ? GL_NEAREST_MIPMAP_LINEAR
                                           : GL_LINEAR_MIPMAP_LINEAR)
                            : how & MipNearest
                                ? (nearest ? GL_NEAREST_MIPMAP_NEAREST
                                           : GL_LINEAR_MIPMAP_NEAREST)
                            : nearest ? GL_NEAREST
                                      : GL_LINEAR;
  glTexParameteri(target, GL_TEXTURE_MIN_FILTER, minFilter);
  glTexParameteri(target, GL_TEXTURE_MAG_FILTER,
                  how & NearMag ? GL_NEAREST : GL_LINEAR);
  if (anisotropy(how)>1 && current->maxAnisotropy<0) {
    current->maxAnisotropy = 1;
    if (emscripten_webgl_enable_extension(current->ctx,"EXT_texture_filter_anisotropic"))
      glGetIntegerv(0x84ff, &current->maxAnisotropy); // MAX_TEXTURE_MAX_ANISOTROPY_EXT
  }
  if (current->maxAnisotropy>1)
    glTexParameteri(target, 0x84fe, std::min(int(anisotropy(how)),current->maxAnisotropy));
  wrap(GL_TEXTURE_WRAP_S, RepeatS);
  wrap(GL_TEXTURE_WRAP_T, RepeatT);
  if (target == GL_TEXTURE_3D)
    wrap(GL_TEXTURE_WRAP_R, RepeatR);
}
#include "blocks.hpp"

namespace blocks {
static GLenum internal(unsigned format, bool srgb) {
  const auto enable = [](const char *ext) {
    return emscripten_webgl_enable_extension(current->ctx, ext);
  };
  if (format == RGBA) return srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8;
  if (format >= RGB1 && format <= BC3)
    return enable(srgb ? "WEBGL_compressed_texture_s3tc_srgb"
                       : "WEBGL_compressed_texture_s3tc") ? (srgb ? 0x8c4c + format - RGB1 : format) : 0;
  if (format >= BC4 && format <= BC5S)
    return enable("EXT_texture_compression_rgtc") ? format : 0;
  if (format >= BC7 && format <= BC6)
    return enable("EXT_texture_compression_bptc") ? format + (srgb && format == BC7) : 0;
  if (format - ASTC < 14)
    return enable("WEBGL_compressed_texture_astc") ? format + (srgb ? 32 : 0) : 0;
  if (format == ETC1) format = ETC2;
  if (format >= R11 && format <= ETC2A)
    return enable("WEBGL_compressed_texture_etc") ? format + (srgb && format >= ETC2) : 0;
  return 0;
}
static bool create(unsigned id, unsigned w, unsigned h, unsigned depth,
                   unsigned levels, unsigned format, unsigned how, bool cube, bool srgb) {
  if (format >= RGB1 && format <= BC3 && (w%4 || h%4)) return false;
  const GLenum code = internal(format, srgb);
  if (!code) return false;
  const GLenum target = cube ? GL_TEXTURE_CUBE_MAP :
                        (how & ArrayLayers) ? GL_TEXTURE_2D_ARRAY : GL_TEXTURE_2D;
  // TexStorage allocations are immutable, including on a version change.
  auto &old = current->textures[id];
  if (old.name && old.owned) glDeleteTextures(1,&old.name);
  old = {};
  textureAt(id, target).stored = code;
  if (target == GL_TEXTURE_2D_ARRAY)
    glTexStorage3D(target, levels, code, w, h, depth);
  else glTexStorage2D(target, levels, code, w, h);
  glTexParameteri(target, GL_TEXTURE_MAX_LEVEL, levels-1);
  sample(target, how);
  return true;
}
static void write(unsigned id, unsigned level, unsigned slice, unsigned w, unsigned h,
                  unsigned format, const Byte *data, Layout layout) {
  const auto &t = current->textures.at(id);
  edit(t.target, t.name);
  if (t.target == GL_TEXTURE_2D_ARRAY) {
    if (format == RGBA)
      glTexSubImage3D(t.target,level,0,0,slice,w,h,1,GL_RGBA,GL_UNSIGNED_BYTE,data);
    else glCompressedTexSubImage3D(t.target,level,0,0,slice,w,h,1,t.stored,layout.size(w,h),data);
  } else {
    const GLenum target = t.target == GL_TEXTURE_CUBE_MAP ? GL_TEXTURE_CUBE_MAP_POSITIVE_X+slice : t.target;
    if (format == RGBA)
      glTexSubImage2D(target,level,0,0,w,h,GL_RGBA,GL_UNSIGNED_BYTE,data);
    else glCompressedTexSubImage2D(target,level,0,0,w,h,t.stored,layout.size(w,h),data);
  }
}
} // namespace blocks

API void texture(unsigned id, int w, int h, const void *bytes, bool srgb,
                 unsigned how) {
  textureAt(id, GL_TEXTURE_2D).how = how;
  glTexImage2D(GL_TEXTURE_2D, 0, srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8, w, h, 0,
               GL_RGBA, GL_UNSIGNED_BYTE, bytes);
  glGenerateMipmap(GL_TEXTURE_2D);
  sample(GL_TEXTURE_2D, how);
}
// Replaces one generated level with one the author supplied.
API void textureLevel(unsigned id, int level, int w, int h, const void *bytes,
                      bool srgb) {
  textureAt(id, GL_TEXTURE_2D);
  glTexImage2D(GL_TEXTURE_2D, level, srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8, w, h, 0,
               GL_RGBA, GL_UNSIGNED_BYTE, bytes);
}
// The GLES3 format, pixel type and stored (sized internal) format for a data
// texture's channel count and kind (0 bytes, 1 half floats, 2 floats,
// 3..8 signed/unsigned 32-, 16- and 8-bit texels used for indexed reads).
// Shared between dataTexture and dataTextureLevel so the two never drift.
static void dataFormats(unsigned channels, unsigned kind, GLenum &format,
                        GLenum &type, GLenum &stored) {
  if (kind >= 3) {
    static constexpr GLenum integer[] = {GL_RED_INTEGER, GL_RG_INTEGER,
                                         GL_RGB_INTEGER, GL_RGBA_INTEGER};
    static constexpr GLenum scalar[] = {GL_INT, GL_UNSIGNED_INT, GL_SHORT,
                                         GL_UNSIGNED_SHORT, GL_BYTE, GL_UNSIGNED_BYTE};
    static constexpr GLenum layout[][4] = {
        {GL_R32I, GL_RG32I, GL_RGB32I, GL_RGBA32I},
        {GL_R32UI, GL_RG32UI, GL_RGB32UI, GL_RGBA32UI},
        {GL_R16I, GL_RG16I, GL_RGB16I, GL_RGBA16I},
        {GL_R16UI, GL_RG16UI, GL_RGB16UI, GL_RGBA16UI},
        {GL_R8I, GL_RG8I, GL_RGB8I, GL_RGBA8I},
        {GL_R8UI, GL_RG8UI, GL_RGB8UI, GL_RGBA8UI}};
    format = integer[channels - 1];
    type = scalar[kind - 3];
    stored = layout[kind - 3][channels - 1];
    return;
  }
  static constexpr GLenum f[] = {GL_RED, GL_RG, GL_RGB, GL_RGBA},
                          t[] = {GL_UNSIGNED_BYTE, GL_HALF_FLOAT, GL_FLOAT},
                          s[][4] = {{GL_R8, GL_RG8, GL_RGB8, GL_RGBA8},
                                    {GL_R16F, GL_RG16F, GL_RGB16F, GL_RGBA16F},
                                    {GL_R32F, GL_RG32F, GL_RGB32F, GL_RGBA32F}};
  format = f[channels - 1];
  type = t[kind];
  stored = s[kind][channels - 1];
}
// One to four channels of bytes, half floats or floats, flat or in layers.
// The author supplies more levels with dataTextureLevel when how has Mips;
// GenerateMips asks for them instead (generateMipmaps with no author
// levels). Neither means minFilter's own mipmap bits, if any, are the
// caller's bug: same as a browser, sampling undefined levels is undefined.
API void dataTexture(unsigned id, int w, int h, int d, unsigned channels,
                     unsigned kind, const void *bytes, unsigned how) {
  if (kind == 2)
    emscripten_webgl_enable_extension(current->ctx, "OES_texture_float_linear");
  GLenum f, type, s;
  dataFormats(channels, kind, f, type, s);
  const GLenum target = (how & ArrayLayers) ? GL_TEXTURE_2D_ARRAY
                         : d ? GL_TEXTURE_3D : GL_TEXTURE_2D;
  textureAt(id, target).how = how;
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  if (d)
    glTexImage3D(target, 0, s, w, h, d, 0, f, type, bytes);
  else
    glTexImage2D(target, 0, s, w, h, 0, f, type, bytes);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
  if (how & GenerateMips)
    glGenerateMipmap(target);
  sample(target, how & (Mips | GenerateMips) ? how
                                             : how & ~(MipNearest | MipLinear));
}
// Replaces one generated or uploaded level of a data texture with one the
// author supplied, the way textureLevel does for an ordinary texture.
API void dataTextureLevel(unsigned id, int level, int w, int h, int d,
                          unsigned channels, unsigned kind,
                          const void *bytes) {
  GLenum f, type, s;
  dataFormats(channels, kind, f, type, s);
  const GLenum target = current->textures.at(id).target;
  textureAt(id, target);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  if (d)
    glTexImage3D(target, level, s, w, h, d, 0, f, type, bytes);
  else
    glTexImage2D(target, level, s, w, h, 0, f, type, bytes);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
  // Author-supplied levels are called in order and usually stop well short
  // of 1x1 (three does the same): without this, a partial chain is mipmap
  // incomplete, since the default MAX_LEVEL still expects every level down
  // to 1x1 to exist.
  glTexParameteri(target, GL_TEXTURE_MAX_LEVEL, level);
}
API void dataTextureRegion(unsigned id, int x, int y, int layer, int w, int h, unsigned channels,
                          unsigned kind, const void *bytes, unsigned how) {
  GLenum f, type, stored;
  dataFormats(channels, kind, f, type, stored);
  const auto &texture = current->textures.at(id);
  edit(texture.target, texture.name);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  if (texture.target == GL_TEXTURE_2D)
    glTexSubImage2D(texture.target, 0, x, y, w, h, f, type, bytes);
  else
    glTexSubImage3D(texture.target, 0, x, y, layer, w, h, 1, f, type, bytes);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
  if (how & GenerateMips)
    glGenerateMipmap(texture.target);
}
// WebGL2 exposes a transform feedback result as a pixel unpack buffer.
// Keep indexed material reads on the device, including a short final row.
API bool uploadStorageTexels(unsigned id, GLuint buffer, unsigned width,
                             unsigned count, unsigned channels, unsigned kind) {
  if (!buffer || !width || !count || channels < 1 || channels > 4 ||
      kind < 2 || kind > 4 || !current->textures.count(id)) return false;
  GLenum format, type, stored;
  dataFormats(channels,kind,format,type,stored);
  textureAt(id,GL_TEXTURE_2D);
  glBindBuffer(GL_PIXEL_UNPACK_BUFFER,buffer);
  const unsigned rows = count / width, remaining = count % width;
  if (rows)
    glTexSubImage2D(GL_TEXTURE_2D,0,0,0,width,rows,format,type,nullptr);
  if (remaining)
    glTexSubImage2D(GL_TEXTURE_2D,0,0,rows,remaining,1,format,type,
      reinterpret_cast<void *>(size_t(rows)*width*channels*4));
  glBindBuffer(GL_PIXEL_UNPACK_BUFFER,0);
  return true;
}
API GLuint textureName(unsigned id) {
  auto it = current->textures.find(id);
  return it == current->textures.end() ? 0 : it->second.name;
}
// Makes an empty texture to draw into. Its format is an entry in this table.
// Fails if the browser can't draw to it.
API bool attachment(unsigned id, int w, int h, unsigned format, bool cube,
                    unsigned how, unsigned layers) {
  static constexpr struct {
    GLenum stored, format, type;
  } formats[] = {{GL_RGBA8, GL_RGBA, GL_UNSIGNED_BYTE},
                 {GL_RGBA16F, GL_RGBA, GL_HALF_FLOAT},
                 {GL_R11F_G11F_B10F, GL_RGB, GL_UNSIGNED_INT_10F_11F_11F_REV},
                 {GL_DEPTH_COMPONENT24, GL_DEPTH_COMPONENT, GL_UNSIGNED_INT},
                 {GL_DEPTH_COMPONENT32F, GL_DEPTH_COMPONENT, GL_FLOAT},
                 {GL_RGBA32F, GL_RGBA, GL_FLOAT},
                 {GL_DEPTH24_STENCIL8, GL_DEPTH_STENCIL, GL_UNSIGNED_INT_24_8}};
  const auto &f = formats[format];
  const bool depth = f.format == GL_DEPTH_COMPONENT || f.format == GL_DEPTH_STENCIL;
  if (format && !depth &&
      !emscripten_webgl_enable_extension(current->ctx,
                                         "EXT_color_buffer_float"))
    return false;
  const GLenum target = (how & ArrayLayers) ? GL_TEXTURE_2D_ARRAY
                         : layers ? GL_TEXTURE_3D : cube ? GL_TEXTURE_CUBE_MAP : GL_TEXTURE_2D;
  textureAt(id, target);
  if (layers)
    glTexImage3D(target, 0, f.stored, w, h, layers, 0, f.format, f.type, nullptr);
  else for (int i = 0; i < (cube ? 6 : 1); ++i)
    glTexImage2D(cube ? GL_TEXTURE_CUBE_MAP_POSITIVE_X + i : target, 0,
                 f.stored, w, h, 0, f.format, f.type, nullptr);
  auto &t = current->textures[id];
  t.stored = f.stored;
  t.width = w;
  t.height = h;
  t.layers = layers;
  t.how = how;
  // A base-only target must remain complete even with a mip filter.
  sample(target, depth ? NearMin | NearMag : how & ~(MipNearest | MipLinear));
  return true;
}
// Allocate the missing levels once, without regenerating over authored ones.
static void addLevels(unsigned id) {
  auto &t = current->textures.at(id);
  if (t.levels) return;
  textureAt(id, t.target);
  const GLenum type = t.stored == GL_RGBA32F ? GL_FLOAT :
                      t.stored == GL_RGBA16F ? GL_HALF_FLOAT :
                      t.stored == GL_R11F_G11F_B10F ? GL_UNSIGNED_INT_10F_11F_11F_REV :
                      GL_UNSIGNED_BYTE;
  const GLenum format = t.stored == GL_R11F_G11F_B10F ? GL_RGB : GL_RGBA;
  int w = t.width, h = t.height, d = t.layers;
  for (int level = 1; w > 1 || h > 1 || (t.target == GL_TEXTURE_3D && d > 1); ++level) {
    w = std::max(1,w/2);
    h = std::max(1,h/2);
    if (t.target == GL_TEXTURE_3D) d = std::max(1,d/2);
    if (d)
      glTexImage3D(t.target,level,t.stored,w,h,d,0,format,type,nullptr);
    else if (t.target == GL_TEXTURE_CUBE_MAP)
      for (int face=0;face<6;++face)
        glTexImage2D(GL_TEXTURE_CUBE_MAP_POSITIVE_X+face,level,t.stored,w,h,0,format,type,nullptr);
    else
      glTexImage2D(t.target,level,t.stored,w,h,0,format,type,nullptr);
  }
  sample(t.target,t.how);
  t.levels = true;
}
static GLuint resolve();
API void cubeMipmaps(unsigned id) {
  // The colour texture of an MSAA target only contains resolved draws.
  const GLuint many = resolve();
  auto &t = current->textures.at(id);
  textureAt(id, t.target);
  glGenerateMipmap(t.target);
  sample(t.target,t.target == GL_TEXTURE_CUBE_MAP ? t.how | MipLinear : t.how);
  t.levels = true;
  if (many) glBindFramebuffer(GL_FRAMEBUFFER, many);
}
// Loaded faces arrive in +X, -X, +Y, -Y, +Z, -Z order. Build the mip
// chain only when all six have been uploaded.
API void cubeFace(unsigned id, int face, int size, unsigned channels, unsigned kind,
                  const void *data, bool srgb, unsigned how) {
  if (kind==2) emscripten_webgl_enable_extension(current->ctx,"OES_texture_float_linear");
  GLenum f, type, stored;
  dataFormats(channels,kind,f,type,stored);
  if (srgb) stored = channels==3 ? GL_SRGB8 : GL_SRGB8_ALPHA8;
  textureAt(id,GL_TEXTURE_CUBE_MAP).how = how;
  glPixelStorei(GL_UNPACK_ALIGNMENT,1);
  glTexImage2D(GL_TEXTURE_CUBE_MAP_POSITIVE_X+face,0,stored,size,size,0,f,type,data);
  glPixelStorei(GL_UNPACK_ALIGNMENT,4);
  if (face==5) {
    if (how & GenerateMips) glGenerateMipmap(GL_TEXTURE_CUBE_MAP);
    sample(GL_TEXTURE_CUBE_MAP,how & GenerateMips ? how : how & ~(MipNearest|MipLinear));
  }
}
// Averages what was drawn into the current target's textures, and leaves
// those bound, for reading. A texture can't be sampled while it is drawn to,
// so this is only needed on leaving a target and to copy from it. Returns the
// frame to go back to for more drawing, or zero if nothing changed.
static GLuint resolve() {
  const auto it = current->targets.find(current->target);
  if (it == current->targets.end() || !it->second.many)
    return 0;
  const auto &t = it->second;
  // A copy keeps to the scissor box, and all of the target has to be copied.
  const bool scissor = glIsEnabled(GL_SCISSOR_TEST);
  glDisable(GL_SCISSOR_TEST);
  glBindFramebuffer(GL_READ_FRAMEBUFFER, t.many);
  glBindFramebuffer(GL_DRAW_FRAMEBUFFER, t.frame);
  glBlitFramebuffer(0, 0, t.width, t.height, 0, 0, t.width, t.height,
                    GL_COLOR_BUFFER_BIT | (t.deep ? GL_DEPTH_BUFFER_BIT : 0) |
                        (t.stencil ? GL_STENCIL_BUFFER_BIT : 0),
                    GL_NEAREST);
  glBindFramebuffer(GL_FRAMEBUFFER, t.frame);
  if (scissor)
    glEnable(GL_SCISSOR_TEST);
  return t.many;
}
// Attaches a renderbuffer to the bound framebuffer, making it if needed.
static void hold(GLuint &buffer, GLenum stored, GLenum at, int samples, int w, int h) {
  const bool fresh = !buffer;
  if (fresh)
    glGenRenderbuffers(1, &buffer);
  glBindRenderbuffer(GL_RENDERBUFFER, buffer);
  if (fresh)
    glRenderbufferStorageMultisample(GL_RENDERBUFFER, samples, stored, w, h);
  glFramebufferRenderbuffer(GL_FRAMEBUFFER, at, GL_RENDERBUFFER, buffer);
  glBindRenderbuffer(GL_RENDERBUFFER, 0);
}
static void holdFace(Offscreen &t, unsigned face) {
  hold(t.faces[face], t.depthFormat,
       t.depthFormat == GL_DEPTH24_STENCIL8 ? GL_DEPTH_STENCIL_ATTACHMENT
                                            : GL_DEPTH_ATTACHMENT,
       0, t.width, t.height);
}
// Draws go to this target, or to the canvas if there is no such target.
API void bindTarget(unsigned id, unsigned face) {
  resolve();
  const auto it = current->targets.find(id);
  Offscreen none;
  Offscreen &t = it == current->targets.end() ? none : it->second;
  current->target = id;
  glBindFramebuffer(GL_FRAMEBUFFER, t.frame);
  if (t.cube)
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0,
                           GL_TEXTURE_CUBE_MAP_POSITIVE_X + face, t.cube, t.level);
  if (t.faced)
    holdFace(t, face);
  if (t.volume)
    glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, t.volume, t.level, face);
  for (unsigned i = 0; i < t.extraLayers.size(); ++i)
    glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT1 + i, t.extraLayers[i], t.level, face);
  if (t.many)
    glBindFramebuffer(GL_FRAMEBUFFER, t.many);
}
API void dropTarget(unsigned id) {
  const auto it = current->targets.find(id);
  if (it == current->targets.end())
    return;
  const auto &t = it->second;
  const GLuint frames[] = {t.frame, t.many}, buffers[] = {t.buffer, t.colors};
  glDeleteFramebuffers(2, frames);
  glDeleteRenderbuffers(2, buffers);
  glDeleteRenderbuffers(t.faces.size(), t.faces.data());
  current->targets.erase(it);
}
// Joins textures into a target. Depth is a texture, a buffer of its own, with
// or without stencil, or nothing. More than one sample smooths edges, though
// a cube's faces only ever get one, as in Three.
API bool makeTarget(unsigned id, unsigned color, unsigned depth, int w, int h,
                    bool buffer, bool stencil, int samples,
                    unsigned count, const unsigned *colors, unsigned level) {
  auto &t = current->targets[id];
  t.level = level;
  t.attachments = count + 1;
  if (level) {
    addLevels(color);
    for (unsigned i=0; i<count; ++i) addLevels(colors[i]);
  }
  const auto it = current->textures.find(color);
  if (it == current->textures.end())
    return false;
  glGenFramebuffers(1, &t.frame);
  if (it->second.target == GL_TEXTURE_CUBE_MAP)
    t.cube = it->second.name;
  if (it->second.target == GL_TEXTURE_3D || it->second.target == GL_TEXTURE_2D_ARRAY)
    t.volume = it->second.name;
  bindTarget(id, 0);
  if (!t.cube && !t.volume)
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D,
                           it->second.name, level);
  if (count) {
    GLint limit = 0;
    glGetIntegerv(GL_MAX_DRAW_BUFFERS, &limit);
    if (count >= unsigned(limit)) return false;
    std::vector<GLenum> slots{GL_COLOR_ATTACHMENT0};
    for (unsigned i=0; i<count; ++i) {
      slots.push_back(GL_COLOR_ATTACHMENT1 + i);
      if (t.volume) {
        t.extraLayers.push_back(textureName(colors[i]));
        glFramebufferTextureLayer(GL_FRAMEBUFFER, slots.back(), t.extraLayers.back(), level, 0);
      } else
        glFramebufferTexture2D(GL_FRAMEBUFFER, slots.back(), GL_TEXTURE_2D,
                               textureName(colors[i]), level);
    }
    glDrawBuffers(slots.size(), slots.data());
  }
  // What the depth texture holds, so that its samples can hold the same.
  GLenum deep = 0;
  if (const auto d = current->textures.find(depth); depth)
    deep = d == current->textures.end() ? 0 : d->second.stored;
  t.stencil = deep == GL_DEPTH24_STENCIL8;
  const GLenum at = t.stencil ? GL_DEPTH_STENCIL_ATTACHMENT : GL_DEPTH_ATTACHMENT;
  if (depth)
    glFramebufferTexture2D(GL_FRAMEBUFFER, at, GL_TEXTURE_2D, textureName(depth), 0);
  const GLenum own = stencil ? GL_DEPTH24_STENCIL8 : GL_DEPTH_COMPONENT24;
  t.colorFormat = it->second.stored;
  t.depthFormat = depth ? deep : buffer ? own : 0;
  if (t.cube || t.volume || count || !it->second.stored || (depth && !deep))
    samples = 0;
  // The limit differs from format to format. The highest count comes first.
  for (const GLenum stored : {it->second.stored, depth ? deep : own})
    if (samples > 1) {
      GLint most = 0;
      glGetInternalformativ(GL_RENDERBUFFER, stored, GL_SAMPLES, 1, &most);
      samples = std::min(samples, int(most));
    }
  if (samples > 1) {
    if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
      return false;
    t.width = w;
    t.height = h;
    t.deep = depth;
    glGenFramebuffers(1, &t.many);
    glBindFramebuffer(GL_FRAMEBUFFER, t.many);
    hold(t.colors, it->second.stored, GL_COLOR_ATTACHMENT0, samples, w, h);
  } else
    samples = 0;
  if (t.many && depth)
    hold(t.buffer, deep, at, samples, w, h);
  else if (!depth && buffer && t.cube) {
    t.faced = true;
    t.width = w;
    t.height = h;
    holdFace(t, 0);
  } else if (!depth && buffer)
    hold(t.buffer, own,
         stencil ? GL_DEPTH_STENCIL_ATTACHMENT : GL_DEPTH_ATTACHMENT, samples, w, h);
  return glCheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE;
}
// The viewport, then the scissor box.
API void area(const int *box, bool scissor, float minDepth, float maxDepth) {
  glDepthRangef(minDepth, maxDepth);
  glViewport(box[0], box[1], box[2], box[3]);
  glScissor(box[4], box[5], box[6], box[7]);
  if (scissor)
    glEnable(GL_SCISSOR_TEST);
  else
    glDisable(GL_SCISSOR_TEST);
}
API void clearFrame(bool color, bool depth, bool stencil, float r, float g,
                    float b, float a, float depthValue, unsigned stencilValue,
                    const float *colors) {
  glClearColor(r, g, b, a);
  if (color && (current->state & NoColor)) {
    glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
    current->state = keep;
  }
  if (depth) {
    glClearDepthf(depthValue);
    glDepthMask(GL_TRUE);
    current->state = keep;
  }
  if (stencil) {
    glStencilMask(0xff);
    glClearStencil(stencilValue);
    current->state = keep;
  }
  if (color && colors && current->target) {
    const auto &target = current->targets.at(current->target);
    for (unsigned i=0; i<target.attachments; ++i)
      glClearBufferfv(GL_COLOR, i, colors + i*4);
    color = false;
  }
  glClear((color ? GL_COLOR_BUFFER_BIT : 0) |
          (depth ? GL_DEPTH_BUFFER_BIT : 0) |
          (stencil ? GL_STENCIL_BUFFER_BIT : 0));
}
// Leaves the context as other code would expect to find it.
API void reset() {
  setClipDistances(0);
  glBindVertexArray(0);
  glUseProgram(0);
  glActiveTexture(GL_TEXTURE0);
  glBindTexture(GL_TEXTURE_2D, 0);
  glDisable(GL_BLEND);
  glDisable(GL_CULL_FACE);
  glDisable(GL_STENCIL_TEST);
  glStencilMask(0xff);
  glDisable(GL_POLYGON_OFFSET_FILL);
  glDisable(GL_SAMPLE_ALPHA_TO_COVERAGE);
  glBlendEquationSeparate(GL_FUNC_ADD, GL_FUNC_ADD);
  glBlendColor(0, 0, 0, 0);
  glDepthFunc(GL_LEQUAL);
  glDepthMask(GL_TRUE);
  glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
  glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE,
                      GL_ONE_MINUS_SRC_ALPHA);
  forget();
}
// Lets draws sample a texture that belongs to someone else.
API void adoptTexture(unsigned id, GLuint name, bool cube) {
  current->textures[id] = {
      name, GLenum(cube ? GL_TEXTURE_CUBE_MAP : GL_TEXTURE_2D), false};
}


API bool attribute(unsigned id, unsigned slot, unsigned width,
                   const float *data, unsigned count, unsigned divisor, unsigned stream) {
  if (slot >= 12 || width < 1 || width > 4 || !current->meshes.count(id))
    return false;
  auto &input = current->meshes.at(id).inputs[slot + 4];
  if (!stream) {
    input = {};
    return true;
  }
  auto &vbo = current->attributes[stream];
  if (!vbo.name && !data)
    return false;
  vbo.make();
  if (data) {
    glBindBuffer(GL_ARRAY_BUFFER, vbo.name);
    glBufferData(GL_ARRAY_BUFFER, size_t(width) * count * sizeof(float), data,
                 GL_STATIC_DRAW);
  }
  input = {vbo, width, 0, divisor, 0};
  return true;
}
API void dropAttribute(unsigned stream) {
  auto &attributes = current->attributes;
  if (auto it = attributes.find(stream); it != attributes.end()) {
    // WebGL checks every enabled input, also those the shader ignores.
    for (auto &[id, m] : current->meshes)
      for (auto &input : m.inputs)
        if (input.from.serial == it->second.serial)
          input = {};
    glDeleteBuffers(1, &it->second.name);
    attributes.erase(it);
  }
}
// The associated storage attribute owns this buffer.
API bool bindFeedbackStream(unsigned id, unsigned slot, GLuint buffer,
                         unsigned width, unsigned divisor) {
  if (!buffer || slot >= 12 || width < 1 || width > 4 ||
      !current->meshes.count(id)) return false;
  auto &mesh = current->meshes.at(id);
  static unsigned lent = 0;
  mesh.borrowed = true;
  // Numbered from the top down, apart from the buffers made here.
  mesh.inputs[slot+4] = {{buffer,--lent},width,0,divisor,0};
  useLayout(mesh.layout,mesh.inputs,mesh.ibo);
  return true;
}
API int uploadCopies(unsigned id, const float *matrices, unsigned count,
                     const float *colors, unsigned tints) {
  auto &b = current->batches[id];
  b.vbo.make();
  const size_t size = size_t(count) * 64;
  b.colors = colors ? size : 0;
  glBindBuffer(GL_ARRAY_BUFFER, b.vbo.name);
  glBufferData(GL_ARRAY_BUFFER, size + (colors ? size_t(tints) * 12 : 0),
               nullptr, GL_DYNAMIC_DRAW);
  glBufferSubData(GL_ARRAY_BUFFER, 0, size, matrices);
  if (colors)
    glBufferSubData(GL_ARRAY_BUFFER, size, size_t(tints) * 12, colors);
  const int winding = mirrors(matrices, count);
  b.mirrored = winding;
  return winding;
}
API void dropCopies(unsigned id) {
  auto it = current->batches.find(id);
  if (it == current->batches.end())
    return;
  for (const unsigned mesh : it->second.meshes)
    if (auto m = current->meshes.find(mesh); m != current->meshes.end())
      if (auto a = m->second.copies.find(id); a != m->second.copies.end()) {
        dropLayout(a->second);
        m->second.copies.erase(a);
      }
  glDeleteBuffers(1, &it->second.vbo.name);
  current->batches.erase(it);
}
static void useMesh(unsigned id, Mesh &m, unsigned copies, Batch *batch) {
  if (!batch)
    return useLayout(m.layout, m.inputs, m.ibo);
  Inputs inputs = m.inputs;
  for (unsigned i = 0; i < 4; ++i)
    inputs[11 + i] = {batch->vbo, 4, 64, 1, size_t(i) * 16};
  if (batch->colors)
    inputs[15] = {batch->vbo, 3, 0, 1, batch->colors};
  else {
    inputs[15] = {};
    // The value a layout without colours reads belongs to the context.
    if (!current->white)
      glVertexAttrib3f(15, 1, 1, 1);
    current->white = true;
  }
  if (m.borrowed)
    return useLayout(m.layout, inputs, m.ibo);
  const auto [at, made] = m.copies.try_emplace(copies);
  if (made)
    batch->meshes.push_back(id);
  useLayout(at->second, inputs, m.ibo);
}
// Gives a slot one value for every vertex and copy.
API void constant(unsigned slot, float x, float y, float z, float w) {
  if (slot == 11)
    current->white = false;
  glVertexAttrib4f(slot + 4, x, y, z, w);
}
API void setEye(const Eye *eye) { current->eye = *eye; }
API void setSun(const Sun *sun, unsigned texture) {
  current->sun = *sun;
  current->sunTexture = texture;
}
API void setLocal(const Local *local, unsigned texture) {
  current->local = *local;
  current->localTexture = texture;
  ++current->localSerial;
  // Graphs can read the raw depth of the very same atlas. Keep the
  // comparison state on the classic lighting unit, never on the image.
  auto &sampler = current->localSampler;
  if (!sampler) {
    glGenSamplers(1, &sampler);
    glSamplerParameteri(sampler, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glSamplerParameteri(sampler, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glSamplerParameteri(sampler, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glSamplerParameteri(sampler, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glSamplerParameteri(sampler, GL_TEXTURE_COMPARE_MODE, GL_COMPARE_REF_TO_TEXTURE);
    glSamplerParameteri(sampler, GL_TEXTURE_COMPARE_FUNC, GL_LEQUAL);
  }
}
static void compareLocal(bool enabled) {
  if (current->comparing == enabled)
    return;
  glBindSampler(13, enabled ? current->localSampler : 0);
  current->comparing = enabled;
}
static void sendPass(Program &p, const Call &call) {
  const auto &c = *current;
  const float none[16]{}, on = call.local;
  send(p.view, GL_FLOAT_MAT4, c.eye.view, 16);
  send(p.probeView, GL_FLOAT_MAT4, c.eye.view, 16);
  send(p.eye, GL_FLOAT_VEC3, c.eye.position, 3);
  send(p.orthographic, GL_BOOL, &c.eye.orthographic, 1);
  send(p.exposure, GL_FLOAT, &c.eye.exposure, 1);
  send(p.logDepth, GL_FLOAT, &c.eye.logDepth, 1);
  send(p.sunParams, GL_FLOAT_VEC4, call.sun ? c.sun.params : none, 4);
  if (call.sun)
    send(p.sunMatrix, GL_FLOAT_MAT4, c.sun.matrix, 16);
  send(p.probeParams, GL_FLOAT_VEC2, call.probe, 2);
  send(p.radiance, GL_FLOAT_VEC4, call.radiance, 4);
  send(p.localOn, GL_FLOAT, &on, 1);
  if (call.local && p.localOn.location >= 0 && p.localSerial != c.localSerial) {
    p.localSerial = c.localSerial;
    glUniform4fv(p.tile, 8, c.local.tile);
    glUniform4fv(p.range, 8, c.local.range);
    glUniform4fv(p.filter, 8, c.local.filter);
    glUniformMatrix4fv(p.matrix, 8, GL_FALSE, c.local.matrix);
    glUniform3fv(p.axes, 18, c.local.axes);
  }
}
// Keep the extension on this context. WebGL may have several canvases with
// different sets of available features.
#ifdef __EMSCRIPTEN__
EM_JS(int, setIndexedBlend, (unsigned i, int enabled, unsigned rgb, unsigned alpha,
                            unsigned src, unsigned dst, unsigned sa, unsigned da), {
  const context = GL.currentContext;
  if (context['indexedBlend'] === undefined)
    context['indexedBlend'] = context.GLctx.getExtension('OES_draw_buffers_indexed');
  const ext = context['indexedBlend'];
  if (!ext) return 0;
  if (!enabled) ext.disableiOES(0x0BE2, i);
  else {
    ext.enableiOES(0x0BE2, i);
    ext.blendEquationSeparateiOES(i, rgb, alpha);
    ext.blendFuncSeparateiOES(i, src, dst, sa, da);
  }
  return 1;
})
#else
static bool setIndexedBlend(unsigned i, bool enabled, GLenum rgb, GLenum alpha,
                            GLenum src, GLenum dst, GLenum sa, GLenum da) {
#ifdef CPP3_INDEXED_BLEND
  if (!enableBlendAt || !disableBlendAt || !blendEquationAt || !blendFactorsAt)
    return false;
  if (!enabled) disableBlendAt(GL_BLEND,i);
  else {
    enableBlendAt(GL_BLEND,i);
    blendEquationAt(i,rgb,alpha);
    blendFactorsAt(i,src,dst,sa,da);
  }
  return true;
#else
  return false;
#endif
}
#endif
static void setState(unsigned flags, const Raster &raster = {}) {
  if (current->state == flags && current->raster == raster)
    return;
  current->state = flags;
  current->raster = raster;
  if ((flags & (Transparent | Additive)) || raster.count()) {
    static constexpr GLenum factors[] = {
        GL_ZERO, GL_ONE, GL_SRC_COLOR, GL_ONE_MINUS_SRC_COLOR, GL_SRC_ALPHA,
        GL_ONE_MINUS_SRC_ALPHA, GL_DST_ALPHA, GL_ONE_MINUS_DST_ALPHA,
        GL_DST_COLOR, GL_ONE_MINUS_DST_COLOR, GL_SRC_ALPHA_SATURATE,
        GL_CONSTANT_COLOR, GL_ONE_MINUS_CONSTANT_COLOR, GL_CONSTANT_ALPHA,
        GL_ONE_MINUS_CONSTANT_ALPHA};
    static constexpr GLenum ops[] = {GL_FUNC_ADD, GL_FUNC_SUBTRACT,
                                     GL_FUNC_REVERSE_SUBTRACT, GL_MIN, GL_MAX};
    bool indexed = raster.count() > 0;
    for (unsigned i=0; i<raster.count(); ++i) {
      const BlendSettings b(raster,flags,i);
      if (!setIndexedBlend(i,b.enabled,ops[b.rgbOp()],ops[b.alphaOp()],
          factors[b.src()],factors[b.dst()],factors[b.srcAlpha()],factors[b.dstAlpha()])) {
        indexed = false;
        break;
      }
    }
    // The non-indexed setters restore all targets when leaving an MRT pass.
    // Drivers without indexed blending use the material for all attachments.
    const BlendSettings material(raster,flags,raster.count());
    if (!indexed) {
      if (material.enabled) {
        glEnable(GL_BLEND);
        glBlendEquationSeparate(ops[material.rgbOp()], ops[material.alphaOp()]);
        glBlendFuncSeparate(factors[material.src()], factors[material.dst()],
                            factors[material.srcAlpha()], factors[material.dstAlpha()]);
      } else glDisable(GL_BLEND);
    }
    if ((indexed ? BlendSettings::constant(raster,flags) : material).usesConstant()) {
      const auto *v = raster.constant;
      glBlendColor(v[0], v[1], v[2], v[3]);
    }
  } else
    glDisable(GL_BLEND);
  if (flags & NoDepth)
    glDisable(GL_DEPTH_TEST);
  else {
    static constexpr GLenum compare[] = {GL_NEVER, GL_ALWAYS, GL_LESS, GL_LEQUAL,
                                         GL_EQUAL, GL_GEQUAL, GL_GREATER, GL_NOTEQUAL};
    glEnable(GL_DEPTH_TEST);
    glDepthFunc(compare[(flags & DepthMask) >> 10]);
  }
  glDepthMask(!(flags & NoWrite));
  const bool write = !(flags & NoColor);
  glColorMask(write, write, write, write);
  if (flags & PolygonBias) {
    glEnable(GL_POLYGON_OFFSET_FILL);
    glPolygonOffset(raster.slope, raster.units);
  } else glDisable(GL_POLYGON_OFFSET_FILL);
  if (flags & AlphaCoverage) glEnable(GL_SAMPLE_ALPHA_TO_COVERAGE);
  else glDisable(GL_SAMPLE_ALPHA_TO_COVERAGE);
  if (flags & StencilTest) {
    static constexpr GLenum ops[] = {
        GL_KEEP, GL_ZERO, GL_REPLACE, GL_INCR, GL_DECR, GL_INVERT, GL_INCR_WRAP, GL_DECR_WRAP};
    glEnable(GL_STENCIL_TEST);
    glStencilMask(raster.writeMask());
    glStencilFunc(GL_NEVER + raster.compare(), raster.reference, raster.readMask());
    glStencilOp(ops[raster.fail()], ops[raster.depthFail()], ops[raster.pass()]);
  } else glDisable(GL_STENCIL_TEST);
  glFrontFace(flags & Flip ? GL_CW : GL_CCW);
  if (flags & Double)
    glDisable(GL_CULL_FACE);
  else {
    glEnable(GL_CULL_FACE);
    glCullFace(flags & Back ? GL_FRONT : GL_BACK);
  }
}
API void draw(Call *call) {
  auto &c = *current;
  auto &m = c.meshes[call->mesh];
  if (call->mode > Strip || !validRange(call->first, call->size, m.count))
    return;
  static constexpr GLenum modes[] = {GL_TRIANGLES, GL_LINES, GL_POINTS,
                                     GL_LINE_STRIP};
  auto &p = c.programs.at(call->program);
  const auto &at = placed(frameAt(call->depth), call->item);
  Batch *batch = call->batch ? &c.batches.at(call->batch) : nullptr;
  bool flip = at.mirrored;
  if (batch)
    flip ^= batch->mirrored;
  fill(call->draw, at);
  useProgram(p.id);
  setClipDistances(p.clipDistances);
  sendPass(p, *call);
  sendParams(p, reinterpret_cast<const float *>(call + 1));
  if (p.sunParams.location >= 0)
    call->textures[14] = call->sun ? c.sunTexture : nothing;
  compareLocal(call->local && p.localOn.location >= 0);
  if (p.localOn.location >= 0)
    call->textures[13] = call->local ? c.localTexture : nothing;
  for (unsigned i = 0; i < units; ++i) {
    const unsigned id = call->textures[i];
    if (id == keep)
      continue;
    auto it = c.textures.find(id);
    if (it == c.textures.end())
      bindUnit(i, i == 15 ? GL_TEXTURE_CUBE_MAP : GL_TEXTURE_2D, 0);
    else
      bindUnit(i, it->second.target, it->second.name);
  }
  if (!c.block) {
    glBindBuffer(GL_UNIFORM_BUFFER, c.ubo);
    c.block = true;
  }
  glBufferSubData(GL_UNIFORM_BUFFER, 0, sizeof(Draw), &call->draw);
  useMesh(call->mesh, m, call->batch, batch);
  setState(call->flags | (flip ? Flip : 0), call->raster);
  auto *offset = (void *)(call->first * sizeof(unsigned));
  if (batch || call->copies != 1)
    glDrawElementsInstanced(modes[call->mode], call->size, GL_UNSIGNED_INT,
                            offset, call->copies);
  else
    glDrawElements(modes[call->mode], call->size, GL_UNSIGNED_INT, offset);
}
API void beginOcclusion(unsigned key, unsigned index, unsigned capacity) {
  auto &c = *current;
  auto &slots = c.queries[key];
  if (!index) slots.reserve(capacity);
  GLuint name;
  if (c.freeQueries.empty()) glGenQueries(1,&name);
  else {
    name = c.freeQueries.back();
    c.freeQueries.pop_back();
  }
  slots.push_back(name);
  glBeginQuery(GL_ANY_SAMPLES_PASSED,name);
}
API void endOcclusion() { glEndQuery(GL_ANY_SAMPLES_PASSED); }
API void resolveOcclusion(unsigned, unsigned) {
  // Make progress even for a render target that won't be presented.
  glFlush();
}
API bool pollOcclusion(unsigned key,unsigned count,unsigned *out) {
  auto &c = *current;
  const auto &slots = c.queries.at(key);
  if (slots.size()!=count) return false;
  GLuint ready = 0;
  glGetQueryObjectuiv(slots.back(),GL_QUERY_RESULT_AVAILABLE,&ready);
  if (!ready) return false;
  for (unsigned i=0;i<count;++i)
    glGetQueryObjectuiv(slots[i],GL_QUERY_RESULT,out+i);
  c.freeQueries.insert(c.freeQueries.end(),slots.begin(),slots.end());
  c.queries.erase(key);
  return true;
}
API void finish() {
  compareLocal(false);
  setClipDistances(0);
  useUnit(0);
}

// Blit between selected subresources without changing the caller's draw
// buffers, read buffer, scissor, viewport or current render target.
API bool copyImage(unsigned src, unsigned dst, const TextureCopy *box) {
  auto &c = *current;
  const auto &b = *box;
  if (!c.textures.count(src) || !c.textures.count(dst)) return false;
  const auto &a = c.textures.at(src), &d = c.textures.at(dst);
  if (a.name == d.name && b.srcLevel == b.dstLevel) return false;
  if (b.srcTarget && b.srcLevel) addLevels(src);
  if (b.dstTarget && b.dstLevel) addLevels(dst);
  const auto many = resolve();
  const auto target = c.targets.find(c.target);
  const auto restore = many ? many : target == c.targets.end() ? 0 : target->second.frame;
  const bool scissor = glIsEnabled(GL_SCISSOR_TEST);
  if (scissor) glDisable(GL_SCISSOR_TEST);
  const GLenum point = b.depth == 2 ? GL_DEPTH_STENCIL_ATTACHMENT :
                       b.depth ? GL_DEPTH_ATTACHMENT : GL_COLOR_ATTACHMENT0;
  const GLenum color = b.depth ? GL_NONE : GL_COLOR_ATTACHMENT0;
  const GLbitfield mask = b.depth ? GL_DEPTH_BUFFER_BIT |
      (b.depth == 2 ? GL_STENCIL_BUFFER_BIT : 0) : GL_COLOR_BUFFER_BIT;
  GLuint frames[2];
  glGenFramebuffers(2,frames);
  glBindFramebuffer(GL_READ_FRAMEBUFFER,frames[0]);
  glBindFramebuffer(GL_DRAW_FRAMEBUFFER,frames[1]);
  glReadBuffer(color);
  glDrawBuffers(1,&color);
  auto attach = [&](GLenum frame,const Texture &t,unsigned level,unsigned layer) {
    if (t.target == GL_TEXTURE_3D || t.target == GL_TEXTURE_2D_ARRAY)
      glFramebufferTextureLayer(frame,point,t.name,level,layer);
    else glFramebufferTexture2D(frame,point,t.target == GL_TEXTURE_CUBE_MAP ?
        GL_TEXTURE_CUBE_MAP_POSITIVE_X+layer : GL_TEXTURE_2D,t.name,level);
    return glCheckFramebufferStatus(frame) == GL_FRAMEBUFFER_COMPLETE;
  };
  bool ok = true;
  for (unsigned i=0;i<b.layers;++i) {
    if (!attach(GL_READ_FRAMEBUFFER,a,b.srcLevel,b.z+i) ||
        !attach(GL_DRAW_FRAMEBUFFER,d,b.dstLevel,b.r+i)) {
      ok = false;
      break;
    }
    glBlitFramebuffer(b.x,b.y,b.x+b.width,b.y+b.height,
                      b.u,b.v+(b.flip ? b.height : 0),b.u+b.width,b.v+(b.flip ? 0 : b.height),
                      mask,GL_NEAREST);
  }
  glBindFramebuffer(GL_FRAMEBUFFER,restore);
  glDeleteFramebuffers(2,frames);
  if (scissor) glEnable(GL_SCISSOR_TEST);
  return ok;
}
API bool copyFramebuffer(unsigned id, int x, int y, int w, int h, int width,
                         int height, unsigned how, bool depth, int offsetY) {
  auto &c = *current;
  const auto target = c.targets.find(c.target);
  const auto *src = target != c.targets.end() ? &target->second : nullptr;
  // An opaque browser canvas is RGB. WebGL forbids copying it into
  // RGBA. A texture subimage copy also resolves antialiasing at an
  // arbitrary origin, unlike a multisample framebuffer blit.
  if (!src && !depth) {
    auto &to = textureAt(id, GL_TEXTURE_2D);
    const GLenum f = c.canvasAlpha ? GL_RGBA8 : GL_RGB8;
    if (to.stored != f || to.width != width || to.height != height) {
      glTexImage2D(GL_TEXTURE_2D, 0, f, width, height, 0, c.canvasAlpha ? GL_RGBA : GL_RGB,
                   GL_UNSIGNED_BYTE, nullptr);
      to.width = width;
      to.height = height;
      to.stored = f;
    }
    glCopyTexSubImage2D(GL_TEXTURE_2D, 0, 0, offsetY, x, y, w, h);
    if (how & GenerateMips) glGenerateMipmap(GL_TEXTURE_2D);
    sample(GL_TEXTURE_2D, how & GenerateMips ? how : how & ~(MipNearest | MipLinear));
    return true;
  }
  const GLenum stored = depth
      ? (src ? src->depthFormat : c.canvasStencil ? GL_DEPTH24_STENCIL8 : GL_DEPTH_COMPONENT24)
      : (src ? src->colorFormat : GL_RGBA8);
  if (!stored) return false;
  const bool packed = stored == GL_DEPTH24_STENCIL8;
  const bool mips = !depth && (how & GenerateMips);
  auto &to = textureAt(id, GL_TEXTURE_2D);
  if (to.stored != stored || to.width != width || to.height != height) {
    const unsigned format = packed ? 6 : depth ? (stored == GL_DEPTH_COMPONENT32F ? 4 : 3) :
      stored == GL_RGBA32F ? 5 : stored == GL_R11F_G11F_B10F ? 2 : stored == GL_RGBA16F ? 1 : 0;
    if (!attachment(id, width, height, format, false, how, 0)) return false;
    to.width = width;
    to.height = height;
  }
  sample(GL_TEXTURE_2D, depth ? NearMin | NearMag : mips ? how : how & ~(MipNearest | MipLinear));

  // For a multisample target with an internal depth buffer, the depth
  // attachment lives only on the multisampled framebuffer.
  const GLuint many = depth && src && !src->deep ? src->many : resolve();
  const bool scissor = glIsEnabled(GL_SCISSOR_TEST);
  if (scissor) glDisable(GL_SCISSOR_TEST);
  if (!c.copyFrame) glGenFramebuffers(1, &c.copyFrame);
  const GLenum point = packed ? GL_DEPTH_STENCIL_ATTACHMENT :
                       depth ? GL_DEPTH_ATTACHMENT : GL_COLOR_ATTACHMENT0;
  const GLenum draw = depth ? GL_NONE : GL_COLOR_ATTACHMENT0;
  // GLES requires identical source and destination bounds during MSAA
  // resolve. Resolve at the original origin before moving a depth crop.
  if (depth && (x || y != offsetY) && (!src || (many && !src->deep))) {
    if (!c.cropFrame) {
      glGenFramebuffers(1, &c.cropFrame);
      glGenRenderbuffers(1, &c.cropBuffer);
    }
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, c.cropFrame);
    if (c.cropFormat != stored || c.cropWidth < x+w || c.cropHeight < y+h) {
      glBindRenderbuffer(GL_RENDERBUFFER, c.cropBuffer);
      glRenderbufferStorage(GL_RENDERBUFFER, stored, x+w, y+h);
      glBindRenderbuffer(GL_RENDERBUFFER, 0);
      glFramebufferRenderbuffer(GL_DRAW_FRAMEBUFFER, GL_DEPTH_STENCIL_ATTACHMENT, GL_RENDERBUFFER, 0);
      glFramebufferRenderbuffer(GL_DRAW_FRAMEBUFFER, point, GL_RENDERBUFFER, c.cropBuffer);
      glDrawBuffers(1, &draw);
      c.cropFormat = stored;
      c.cropWidth = x+w;
      c.cropHeight = y+h;
    }
    glBlitFramebuffer(x, y, x+w, y+h, x, y, x+w, y+h, GL_DEPTH_BUFFER_BIT, GL_NEAREST);
    glBindFramebuffer(GL_READ_FRAMEBUFFER, c.cropFrame);
  }
  glBindFramebuffer(GL_DRAW_FRAMEBUFFER, c.copyFrame);
  glFramebufferTexture2D(GL_DRAW_FRAMEBUFFER, point, GL_TEXTURE_2D, to.name, 0);
  glDrawBuffers(1, &draw);
  const bool ready = glCheckFramebufferStatus(GL_DRAW_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE;
  if (ready)
    glBlitFramebuffer(x, y, x+w, y+h, 0, offsetY, w, offsetY+h,
                      depth ? GL_DEPTH_BUFFER_BIT : GL_COLOR_BUFFER_BIT, GL_NEAREST);
  glFramebufferTexture2D(GL_DRAW_FRAMEBUFFER, point, GL_TEXTURE_2D, 0, 0);
  glBindFramebuffer(GL_FRAMEBUFFER, many ? many : src ? src->frame : 0);
  if (scissor) glEnable(GL_SCISSOR_TEST);
  if (ready && mips) glGenerateMipmap(GL_TEXTURE_2D);
  return ready;
}

// Copies the frame drawn so far, with mips, for transmissive surfaces. A
// display-encoded frame is rewritten into an sRGB texture, so that filtering
// and the mip chain average light rather than encoded values.
constexpr GLuint decodeKey = ~0u - 1;
API void backdrop(bool target, bool alpha) {
  auto &c = *current;
  GLint view[4];
  glGetIntegerv(GL_VIEWPORT, view);
  if (!c.backdrop)
    glGenTextures(1, &c.backdrop);
  bindUnit(12, GL_TEXTURE_2D, c.backdrop);
  useUnit(12);
  // glCopyTexImage2D requires its destination's component type to match the
  // bound framebuffer's: WebGL lets a float destination copy from an
  // unsigned-normalized target anyway, GLES3 (Mesa/NVIDIA) does not, and
  // fails with GL_INVALID_OPERATION that the next unrelated glGetError()
  // call - typically a user's readRenderTargetPixels - would otherwise
  // inherit and misreport. A plain, non-float target copies into RGBA8,
  // matching the canvas case below it.
  GLint componentType = GL_UNSIGNED_NORMALIZED;
  // Only averaged samples can be copied.
  const GLuint many = resolve();
  if (target)
    glGetFramebufferAttachmentParameteriv(
        GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0,
        GL_FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE, &componentType);
  glCopyTexImage2D(GL_TEXTURE_2D, 0,
                   target
                       ? (componentType == GL_FLOAT ? GL_RGBA16F : GL_RGBA8)
                   : alpha ? GL_RGBA8
                           : GL_RGB8,
                   view[0], view[1], view[2], view[3], 0);
  if (many)
    glBindFramebuffer(GL_FRAMEBUFFER, many);
  if (!target) {
    sample(GL_TEXTURE_2D, NearMin);
    if (!c.programs.count(decodeKey)) {
      compileProgram(decodeKey, R"(#version 300 es
void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);})",
                     R"(#version 300 es
precision highp float;
uniform highp sampler2D frame;
out vec4 o;
void main(){
  vec4 c=texelFetch(frame,ivec2(gl_FragCoord.xy),0);
  o=vec4(mix(pow(c.rgb*.9478672986+.0521327014,vec3(2.4)),c.rgb*.0773993808,vec3(lessThanEqual(c.rgb,vec3(.04045)))),1.);
})");
      auto &p = c.programs.at(decodeKey);
      glUniform1i(glGetUniformLocation(p.id, "frame"), 12);
      glGenTextures(1, &c.decoded);
      glGenFramebuffers(1, &c.decodeBuffer);
      glGenVertexArrays(1, &c.blankArray);
    }
    const bool scissor = glIsEnabled(GL_SCISSOR_TEST);
    glDisable(GL_SCISSOR_TEST);
    setState(NoDepth | NoWrite | Double);
    edit(GL_TEXTURE_2D, c.decoded);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_SRGB8_ALPHA8, view[2], view[3], 0,
                 GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
    glBindFramebuffer(GL_FRAMEBUFFER, c.decodeBuffer);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D,
                           c.decoded, 0);
    glViewport(0, 0, view[2], view[3]);
    setClipDistances(0);
    useProgram(c.programs.at(decodeKey).id);
    useArray(c.blankArray);
    glDrawArrays(GL_TRIANGLES, 0, 3);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    glViewport(view[0], view[1], view[2], view[3]);
    if (scissor)
      glEnable(GL_SCISSOR_TEST);
    bindUnit(12, GL_TEXTURE_2D, c.decoded);
    useUnit(12);
  }
  glGenerateMipmap(GL_TEXTURE_2D);
  sample(GL_TEXTURE_2D, MipLinear);
}
// Reads back part of whatever is being drawn to, bottom row first.
API bool readPixels(int x, int y, int w, int h, unsigned kind, void *out) {
  // glReadPixels already blocks on the GPU, so draining any error left
  // pending by an earlier, unrelated call costs nothing extra here - unlike
  // the draw path, where a glGetError() call would. Without this, a stale
  // error (backdrop() used to leave one; some other call still might) would
  // be blamed on this read instead of whatever actually raised it.
  while (glGetError() != GL_NO_ERROR)
    ;
  const GLuint many = resolve();
  glReadPixels(x, y, w, h, GL_RGBA, kind == 2 ? GL_FLOAT :
               kind == 1 ? GL_HALF_FLOAT : GL_UNSIGNED_BYTE, out);
  if (many)
    glBindFramebuffer(GL_FRAMEBUFFER, many);
  return glGetError() == GL_NO_ERROR;
}
API void release(unsigned id, bool texture) {
  if (texture) {
    auto it = current->textures.find(id);
    if (it == current->textures.end())
      return;
    // The name can be handed out again, so it must not look bound.
    for (auto &b : current->bound)
      if (b.name == it->second.name)
        b = {};
    if (it->second.owned)
      glDeleteTextures(1, &it->second.name);
    current->textures.erase(it);
  } else {
    auto &m = current->meshes[id];
    dropLayout(m.layout);
    for (auto &[batch, a] : m.copies)
      dropLayout(a);
    glDeleteBuffers(1, &m.vbo.name);
    glDeleteBuffers(1, &m.ibo.name);
    current->meshes.erase(id);
  }
}
API void destroy(int id) {
  if (!activate(id))
    return;
  while (!current->meshes.empty())
    release(current->meshes.begin()->first, 0);
  while (!current->attributes.empty())
    dropAttribute(current->attributes.begin()->first);
  while (!current->batches.empty())
    dropCopies(current->batches.begin()->first);
  while (!current->targets.empty())
    dropTarget(current->targets.begin()->first);
  while (!current->textures.empty())
    release(current->textures.begin()->first, 1);
  for (auto &[_,slots] : current->queries)
    glDeleteQueries(slots.size(),slots.data());
  if (!current->freeQueries.empty())
    glDeleteQueries(current->freeQueries.size(),current->freeQueries.data());
  glDeleteBuffers(1, &current->ubo);
  glDeleteBuffers(1, &current->lights);
  glDeleteFramebuffers(1, &current->copyFrame);
  glDeleteFramebuffers(1, &current->cropFrame);
  glDeleteRenderbuffers(1, &current->cropBuffer);
  glDeleteSamplers(1, &current->localSampler);
  glDeleteTextures(1, &current->backdrop);
  glDeleteTextures(1, &current->decoded);
  glDeleteFramebuffers(1, &current->decodeBuffer);
  glDeleteVertexArrays(1, &current->blankArray);
  for (auto &[key, program] : current->programs)
    glDeleteProgram(program.id);
  emscripten_webgl_destroy_context(id);
  contexts.erase(id);
  current = nullptr;
}

// Convolve the captured scene into a separate mip chain. Never read from
// a face attached to the draw buffer.
constexpr GLuint probeKey = ~0u;
API bool compileProbe() {
  if (current->programs.count(probeKey))
    return true;
  if (compileProgram(probeKey, probeVertex, probeFragment))
    return true;
  current->programs.erase(probeKey);
  return false;
}
API bool filterProbe(unsigned src, unsigned dst, int size, int levels, float blur, bool flipX) {
  if (!compileProbe() || src == dst || !current->textures.count(src) ||
      !current->textures.count(dst))
    return false;
  const auto p = current->programs.at(probeKey).id;
  setClipDistances(0);
  useProgram(p);
  useArray(0);
  useUnit(0);
  // The generic material reflector reserves unit zero for baseMap. This
  // standalone program binds its only cube explicitly on that unit.
  glUniform1i(glGetUniformLocation(p,"source"),0);
  glUniform1f(glGetUniformLocation(p,"sourceX"),flipX ? -1.f : 1.f);
  const auto integral=glGetUniformLocation(p,"integral");
  const auto out = current->textures.at(dst).name;
  glBindTexture(GL_TEXTURE_CUBE_MAP, out);
  glGenerateMipmap(GL_TEXTURE_CUBE_MAP);
  current->textures.at(dst).levels = true;
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER,
                  GL_LINEAR_MIPMAP_LINEAR);
  glBindTexture(GL_TEXTURE_CUBE_MAP, current->textures.at(src).name);
  glColorMask(true,true,true,true);
  glDisable(GL_STENCIL_TEST);
  glDisable(GL_DEPTH_TEST);
  glDisable(GL_CULL_FACE);
  glDisable(GL_BLEND);
  glDisable(GL_SCISSOR_TEST);
  auto face = glGetUniformLocation(p, "face"),
       rough = glGetUniformLocation(p, "rough");
  GLuint fb;
  glGenFramebuffers(1, &fb);
  glBindFramebuffer(GL_FRAMEBUFFER, fb);
  bool ok = true;
  for (int level = 0; level <= levels && ok; level++) {
    glViewport(0, 0, size >> level, size >> level);
    glUniform1f(rough, probeRoughness(level,levels,blur));
    glUniform1i(integral,level>levels-3);
    for (int f = 0; f < 6; f++) {
      glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0,
                             GL_TEXTURE_CUBE_MAP_POSITIVE_X + f, out, level);
      if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE) {
        ok = false;
        break;
      }
      glUniform1i(face, f);
      glDrawArrays(GL_TRIANGLES, 0, 3);
    }
  }
  glDeleteFramebuffers(1, &fb);
  glBindTexture(GL_TEXTURE_CUBE_MAP, 0);
  forget();
  return ok;
}

// External pipelines share the current canvas with a host scene graph. Keep
// attribute, texture and uniform bindings intact between host and native draws.
API GLuint stageSource(GLenum type, const char *source) {
  GLuint id = glCreateShader(type);
  glShaderSource(id, 1, &source, nullptr);
  glCompileShader(id);
  return id;
}

API GLuint linkStages(GLuint vertex, GLuint fragment, int count,
                      const char *const *outputs) {
  GLuint program = glCreateProgram();
  glAttachShader(program, vertex);
  glAttachShader(program, fragment);
  if (count)
    glTransformFeedbackVaryings(program, count, outputs, GL_SEPARATE_ATTRIBS);
  glLinkProgram(program);
  return program;
}

API void submitBound(GLenum mode, GLint first, GLsizei count, GLenum type,
                     GLsizei instances) {
  const auto offset = reinterpret_cast<const void *>(uintptr_t(first));
  if (type) {
    if (instances)
      glDrawElementsInstanced(mode, count, type, offset, instances);
    else
      glDrawElements(mode, count, type, offset);
  } else if (instances)
    glDrawArraysInstanced(mode, first, count, instances);
  else
    glDrawArrays(mode, first, count);
}

API void runFeedback(GLsizei count, int instanced) {
  glBeginTransformFeedback(GL_POINTS);
  if (instanced)
    glDrawArraysInstanced(GL_POINTS, 0, 1, count);
  else
    glDrawArrays(GL_POINTS, 0, count);
  glEndTransformFeedback();
}

// Static triangle lists. Preserve primitive order and fuse adjacent visible
// meshlets so a fully visible model still costs a single GL call.
struct Cluster {
  float lo[3], hi[3];
};
struct ClusterList {
  std::vector<Cluster> bounds;
  int vertices;
};
API ClusterList *clusterTriangles(const float *p, int count) {
  auto *list = new ClusterList{{}, count};
  for (int start = 0; start < count; start += 192) {
    Cluster box{};
    for (int a = 0; a < 3; ++a) {
      box.lo[a] = box.hi[a] = p[start * 3 + a];
      for (int i = start + 1; i < std::min(count, start + 192); ++i) {
        box.lo[a] = std::min(box.lo[a], p[i * 3 + a]);
        box.hi[a] = std::max(box.hi[a], p[i * 3 + a]);
      }
    }
    list->bounds.push_back(box);
  }
  return list;
}
API void dropClusters(ClusterList *list) { delete list; }
API int drawClusters(const ClusterList *list, const float *clip, int *stats,
                     int width) {
  auto draw = [width](int start, int count) {
    if (width)
      glDrawElements(GL_TRIANGLES, count,
                     width == 4 ? GL_UNSIGNED_INT : GL_UNSIGNED_SHORT,
                     reinterpret_cast<const void *>(uintptr_t(start) * width));
    else
      glDrawArrays(GL_TRIANGLES, start, count);
  };
  float planes[6][4];
  for (int i = 0; i < 6; ++i)
    for (int j = 0; j < 4; ++j)
      planes[i][j] = clip[4 * j + 3] + (i % 2 ? 1 : -1) * clip[4 * j + i / 2];
  int begin = -1, start = 0, draws = 0;
  stats[0] = stats[1] = 0;
  for (const auto &box : list->bounds) {
    bool visible = true;
    for (const auto &p : planes) {
      float d = p[3];
      for (int a = 0; a < 3; ++a)
        d += p[a] * (p[a] >= 0 ? box.hi[a] : box.lo[a]);
      if (d < -0.0001f) {
        visible = false;
        break;
      }
    }
    ++stats[0];
    if (!visible)
      ++stats[1];
    if (visible && begin < 0)
      begin = start;
    if (!visible && begin >= 0) {
      draw(begin, start - begin);
      ++draws;
      begin = -1;
    }
    start += 192;
  }
  if (begin >= 0) {
    draw(begin, list->vertices - begin);
    ++draws;
  }
  return draws;
}
