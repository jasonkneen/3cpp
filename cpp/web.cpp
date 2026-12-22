#include "shapes.hpp"
#include <GLES3/gl3.h>
#include <algorithm>
#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <emscripten.h>
#include <emscripten/html5.h>
#include <string>
#include <unordered_map>
#include <vector>
using namespace cpp3;
struct Mesh {
  GLuint vao = 0, vbo = 0, ibo = 0;
  unsigned count = 0;
  GLuint extra[12]{};
};
// Matrices for every copy, then optional colours, in one buffer.
struct Batch {
  GLuint vbo = 0;
  size_t colors = 0;
  bool mirrored = false;
};
struct Texture {
  GLuint name = 0;
  GLenum target = GL_TEXTURE_2D;
  bool owned = true;
};
// Textures that draws go to, with a depth buffer if it needs its own.
struct Offscreen {
  // The cube texture whose faces it draws, if it has one.
  GLuint frame = 0, buffer = 0, cube = 0;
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
  std::vector<Param> params;
  std::vector<float> values;
  std::string samplers;
  Setting view, probeView, eye, orthographic, exposure, logDepth, sunMatrix,
      sunParams, probeParams, radiance, localOn;
  GLint tile = -1, range = -1, filter = -1, matrix = -1, axes = -1;
  unsigned localSerial = 0;
};
constexpr unsigned units = 16, keep = ~0u, nothing = ~0u - 1;
// One draw as JavaScript packs it. The material's own values follow.
struct Call {
  Draw draw;
  unsigned program, mesh, flags, mode, first, size, copies, batch, depth;
  int item;
  unsigned sun, local;
  float probe[2], radiance[4];
  unsigned textures[units];
};
static_assert(offsetof(Call, program) == 1024 &&
              offsetof(Call, probe) == 1072 &&
              offsetof(Call, textures) == 1096 && sizeof(Call) % 16 == 0);
// Everything that stays the same for one pass over the scene.
struct Eye {
  float view[16], position[3], orthographic, exposure, logDepth;
};
struct Sun {
  float params[4], matrix[16];
};
struct Local {
  float tile[32], range[32], filter[32], matrix[128], axes[54];
};
struct Context {
  EMSCRIPTEN_WEBGL_CONTEXT_HANDLE ctx = 0;
  GLuint ubo = 0, lights = 0;
  std::unordered_map<unsigned, Program> programs;
  std::unordered_map<unsigned, Mesh> meshes;
  std::unordered_map<unsigned, Batch> batches;
  std::unordered_map<unsigned, Texture> textures;
  std::unordered_map<unsigned, Offscreen> targets;
  Eye eye{};
  Sun sun{};
  Local local{};
  unsigned sunTexture = nothing, localTexture = nothing, localSerial = 0;
  GLuint backdrop = 0, decoded = 0, decodeBuffer = 0, blankArray = 0;
  // What the GL context currently has set. Anything unknown is set again.
  GLuint program = 0, array = 0;
  unsigned state = keep;
  bool block = false;
  struct {
    GLenum target = 0;
    GLuint name = 0;
  } bound[units];
  int active = -1;
};
static std::unordered_map<int, Context> contexts;
static Context *current;
#define API extern "C" EMSCRIPTEN_KEEPALIVE
// Other code may have changed the context, so assume nothing about it.
API void forget() {
  auto &c = *current;
  c.program = 0;
  c.array = keep;
  c.state = keep;
  c.block = false;
  c.active = -1;
  for (auto &b : c.bound)
    b = {};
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
  return emscripten_webgl_make_context_current(id) == EMSCRIPTEN_RESULT_SUCCESS;
}
API int attachSurface(const char *selector, int aa, int alpha, int preserve) {
  EmscriptenWebGLContextAttributes attrs;
  emscripten_webgl_init_context_attributes(&attrs);
  attrs.majorVersion = 2;
  attrs.antialias = aa;
  attrs.alpha = alpha;
  attrs.preserveDrawingBuffer = preserve;
  attrs.premultipliedAlpha = false;
  int id = emscripten_webgl_create_context(selector, &attrs);
  if (id <= 0)
    return 0;
  contexts[id].ctx = id;
  activate(id);
  return id;
}
API int create(const char *selector, int aa, int alpha, int preserve) {
  int id = attachSurface(selector, aa, alpha, preserve);
  if (!id) return 0;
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
static unsigned floatsIn(GLenum type) {
  switch (type) {
  case GL_BOOL:
  case GL_INT:
  case GL_FLOAT:
    return 1;
  case GL_FLOAT_VEC2:
    return 2;
  case GL_FLOAT_VEC3:
    return 3;
  case GL_FLOAT_VEC4:
    return 4;
  case GL_FLOAT_MAT3:
    return 9;
  case GL_FLOAT_MAT4:
    return 16;
  }
  return 0;
}
// Names declared as "uniform sampler2D name;" or sampler3D, in order. The
// engine's own samplers carry a precision, which keeps them out.
static void findSamplers(const std::string &source, std::string &list) {
  const char *space = " \t\r\n";
  for (size_t at = 0; (at = source.find("uniform", at)) != std::string::npos;) {
    at += 7;
    size_t type = source.find_first_not_of(space, at);
    if (type == std::string::npos || type == at)
      continue;
    if (source.compare(type, 9, "sampler2D") &&
        source.compare(type, 9, "sampler3D"))
      continue;
    const size_t name = source.find_first_not_of(space, type + 9);
    if (name == std::string::npos || name == type + 9)
      continue;
    const size_t end = source.find_first_of(" \t\r\n;", name),
                 stop = source.find_first_not_of(space, end);
    if (stop == std::string::npos || source[stop] != ';')
      continue;
    const auto word = source.substr(name, end - name);
    if (word != "baseMap" &&
        ("\n" + list).find("\n" + word + "\n") == std::string::npos)
      list += word + "\n";
  }
}
static void reflect(Program &p, const char *vertex, const char *fragment) {
  const auto find = [&](const char *name) {
    return glGetUniformLocation(p.id, name);
  };
  const auto unit = [&](const std::string &name, int i) {
    const GLint at = find(name.c_str());
    if (at >= 0)
      glUniform1i(at, i);
  };
  findSamplers(vertex, p.samplers);
  findSamplers(fragment, p.samplers);
  for (size_t at = 0, i = 1; at < p.samplers.size(); ++i) {
    const size_t end = p.samplers.find('\n', at);
    unit(p.samplers.substr(at, end - at), i);
    at = end + 1;
  }
  for (int i = 1; i < 6; ++i)
    unit("detailMap" + std::to_string(i), i);
  // The engine lights a shader that declares its sampler exactly as below. In
  // any other shader the same names are the material's own.
  const auto lit = [&](const char *declaration, const char *name, int i) {
    const bool found = std::strstr(fragment, declaration);
    if (found)
      unit(name, i);
    return found;
  };
  lit("highp sampler2D transmissionMap;", "transmissionMap", 12);
  const bool radiance =
                 lit("highp sampler2D radianceMap;", "radianceMap", 11),
             local = lit("sampler2DShadow localShadowMap;", "localShadowMap",
                         13),
             sun = lit("uniform highp sampler2D sunDepth;", "sunDepth", 14),
             probe = lit("uniform highp samplerCube probeMap;", "probeMap", 15);
  const auto light = glGetUniformBlockIndex(p.id, "LocalLights");
  if (light != GL_INVALID_INDEX)
    glUniformBlockBinding(p.id, light, 1);
  struct Known {
    const char *name;
    bool own;
    Setting *setting;
    GLint *table = nullptr;
  };
  const Known known[] = {
      {"viewMatrix", true, &p.view},
      {"cameraPosition", true, &p.eye},
      {"isOrthographic", true, &p.orthographic},
      {"toneMappingExposure", true, &p.exposure},
      {"logDepthBufFC", true, &p.logDepth},
      {"sunMatrix", sun, &p.sunMatrix},
      {"sunParams", sun, &p.sunParams},
      {"probeView", probe, &p.probeView},
      {"probeParams", probe, &p.probeParams},
      {"radianceInfo", radiance, &p.radiance},
      {"localShadowOn", local, &p.localOn},
      {"localShadowTile", local, nullptr, &p.tile},
      {"localShadowRange", local, nullptr, &p.range},
      {"localShadowFilter", local, nullptr, &p.filter},
      {"localShadowMatrix", local, nullptr, &p.matrix},
      {"localShadowAxes", local, nullptr, &p.axes}};
  GLint total = 0;
  glGetProgramiv(p.id, GL_ACTIVE_UNIFORMS, &total);
  unsigned offset = 0;
  for (GLint i = 0; i < total; ++i) {
    char text[256];
    GLint size;
    GLenum type;
    glGetActiveUniform(p.id, i, sizeof(text), nullptr, &size, &type, text);
    const GLint location = find(text);
    const unsigned width = floatsIn(type);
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
            std::to_string(x.count * x.width) + "\n";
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
    case GL_INT: {
      const std::vector<GLint> whole(v, v + x.count);
      glUniform1iv(x.location, x.count, whole.data());
      break;
    }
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
    case GL_FLOAT_MAT3:
      glUniformMatrix3fv(x.location, x.count, GL_FALSE, v);
      break;
    case GL_FLOAT_MAT4:
      glUniformMatrix4fv(x.location, x.count, GL_FALSE, v);
    }
  }
  std::copy_n(values, p.values.size(), p.values.data());
}
API void upload(unsigned id, const Vertex *v, unsigned nv, const unsigned *ix,
                unsigned ni) {
  auto &m = current->meshes[id];
  if (!m.vao) {
    glGenVertexArrays(1, &m.vao);
    glGenBuffers(1, &m.vbo);
    glGenBuffers(1, &m.ibo);
  }
  useArray(m.vao);
  glBindBuffer(GL_ARRAY_BUFFER, m.vbo);
  glBufferData(GL_ARRAY_BUFFER, nv * sizeof(Vertex), v, GL_STATIC_DRAW);
  for (unsigned i = 0; i < 4; i++) {
    glEnableVertexAttribArray(i);
    glVertexAttribPointer(i, i == 3 ? 2 : 3, GL_FLOAT, GL_FALSE, sizeof(Vertex),
                          (void *)(i * 3 * sizeof(float)));
  }
  m.count = ni;
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, m.ibo);
  glBufferData(GL_ELEMENT_ARRAY_BUFFER, ni * sizeof(unsigned), ix,
               GL_STATIC_DRAW);
}
enum Sampling : unsigned {
  NearMin = 1,
  NearMag = 2,
  RepeatS = 4,
  RepeatT = 8,
  RepeatR = 16
};
static void sample(GLenum target, unsigned how, GLenum smooth) {
  const auto wrap = [&](GLenum axis, unsigned bit) {
    glTexParameteri(target, axis, how & bit ? GL_REPEAT : GL_CLAMP_TO_EDGE);
  };
  glTexParameteri(target, GL_TEXTURE_MIN_FILTER,
                  how & NearMin ? GL_NEAREST : smooth);
  glTexParameteri(target, GL_TEXTURE_MAG_FILTER,
                  how & NearMag ? GL_NEAREST : GL_LINEAR);
  wrap(GL_TEXTURE_WRAP_S, RepeatS);
  wrap(GL_TEXTURE_WRAP_T, RepeatT);
  if (target == GL_TEXTURE_3D)
    wrap(GL_TEXTURE_WRAP_R, RepeatR);
}
API void texture(unsigned id, int w, int h, const void *bytes, int srgb,
                 unsigned how) {
  textureAt(id, GL_TEXTURE_2D);
  glTexImage2D(GL_TEXTURE_2D, 0, srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8, w, h, 0,
               GL_RGBA, GL_UNSIGNED_BYTE, bytes);
  glGenerateMipmap(GL_TEXTURE_2D);
  sample(GL_TEXTURE_2D, how, GL_LINEAR_MIPMAP_LINEAR);
}
// Replaces one generated level with one the author supplied.
API void textureLevel(unsigned id, int level, int w, int h, const void *bytes,
                      int srgb) {
  textureAt(id, GL_TEXTURE_2D);
  glTexImage2D(GL_TEXTURE_2D, level, srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8, w, h, 0,
               GL_RGBA, GL_UNSIGNED_BYTE, bytes);
}
// One to four channels of bytes, half floats or floats, flat or in layers.
API void dataTexture(unsigned id, int w, int h, int d, unsigned channels,
                     unsigned kind, const void *bytes, unsigned how) {
  static constexpr GLenum format[] = {GL_RED, GL_RG, GL_RGB, GL_RGBA},
                          type[] = {GL_UNSIGNED_BYTE, GL_HALF_FLOAT, GL_FLOAT},
                          stored[][4] = {
                              {GL_R8, GL_RG8, GL_RGB8, GL_RGBA8},
                              {GL_R16F, GL_RG16F, GL_RGB16F, GL_RGBA16F},
                              {GL_R32F, GL_RG32F, GL_RGB32F, GL_RGBA32F}};
  if (kind == 2)
    emscripten_webgl_enable_extension(current->ctx, "OES_texture_float_linear");
  const GLenum target = d ? GL_TEXTURE_3D : GL_TEXTURE_2D,
               f = format[channels - 1], s = stored[kind][channels - 1];
  textureAt(id, target);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  if (d)
    glTexImage3D(target, 0, s, w, h, d, 0, f, type[kind], bytes);
  else
    glTexImage2D(target, 0, s, w, h, 0, f, type[kind], bytes);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
  sample(target, how, GL_LINEAR);
}
API GLuint textureName(unsigned id) {
  auto it = current->textures.find(id);
  return it == current->textures.end() ? 0 : it->second.name;
}
// Makes an empty texture to draw into. Its format is an entry in this table.
// Fails if the browser can't draw to it.
API bool attachment(unsigned id, int w, int h, unsigned format, bool cube) {
  static constexpr struct {
    GLenum stored, format, type;
  } formats[] = {
      {GL_RGBA8, GL_RGBA, GL_UNSIGNED_BYTE},
      {GL_RGBA16F, GL_RGBA, GL_HALF_FLOAT},
      {GL_R11F_G11F_B10F, GL_RGB, GL_UNSIGNED_INT_10F_11F_11F_REV},
      {GL_DEPTH_COMPONENT24, GL_DEPTH_COMPONENT, GL_UNSIGNED_INT},
      {GL_DEPTH_COMPONENT32F, GL_DEPTH_COMPONENT, GL_FLOAT}};
  const auto &f = formats[format];
  const bool depth = f.format == GL_DEPTH_COMPONENT;
  if (format && !depth &&
      !emscripten_webgl_enable_extension(current->ctx,
                                         "EXT_color_buffer_float"))
    return false;
  const GLenum target = cube ? GL_TEXTURE_CUBE_MAP : GL_TEXTURE_2D;
  textureAt(id, target);
  for (int i = 0; i < (cube ? 6 : 1); ++i)
    glTexImage2D(cube ? GL_TEXTURE_CUBE_MAP_POSITIVE_X + i : target, 0,
                 f.stored, w, h, 0, f.format, f.type, nullptr);
  sample(target, depth ? NearMin | NearMag : 0, GL_LINEAR);
  return true;
}
API void cubeMipmaps(unsigned id) {
  textureAt(id, GL_TEXTURE_CUBE_MAP);
  glGenerateMipmap(GL_TEXTURE_CUBE_MAP);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER,
                  GL_LINEAR_MIPMAP_LINEAR);
}
// Draws go to this target, or to the canvas if there is no such target.
API void bindTarget(unsigned id, int face) {
  const auto it = current->targets.find(id);
  const Offscreen t = it == current->targets.end() ? Offscreen{} : it->second;
  glBindFramebuffer(GL_FRAMEBUFFER, t.frame);
  if (t.cube)
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0,
                           GL_TEXTURE_CUBE_MAP_POSITIVE_X + face, t.cube, 0);
}
API void dropTarget(unsigned id) {
  const auto it = current->targets.find(id);
  if (it == current->targets.end())
    return;
  glDeleteFramebuffers(1, &it->second.frame);
  glDeleteRenderbuffers(1, &it->second.buffer);
  current->targets.erase(it);
}
// Joins textures into a target. Depth is a texture, a buffer of its own, with
// or without stencil, or nothing.
API bool makeTarget(unsigned id, unsigned color, unsigned depth, int w, int h,
                    bool buffer, bool stencil) {
  auto &t = current->targets[id];
  const auto it = current->textures.find(color);
  if (it == current->textures.end())
    return false;
  glGenFramebuffers(1, &t.frame);
  if (it->second.target == GL_TEXTURE_CUBE_MAP)
    t.cube = it->second.name;
  bindTarget(id, 0);
  if (!t.cube)
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D,
                           it->second.name, 0);
  if (depth)
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D,
                           textureName(depth), 0);
  else if (buffer) {
    glGenRenderbuffers(1, &t.buffer);
    glBindRenderbuffer(GL_RENDERBUFFER, t.buffer);
    glRenderbufferStorage(GL_RENDERBUFFER,
                          stencil ? GL_DEPTH24_STENCIL8 : GL_DEPTH_COMPONENT24,
                          w, h);
    glFramebufferRenderbuffer(
        GL_FRAMEBUFFER,
        stencil ? GL_DEPTH_STENCIL_ATTACHMENT : GL_DEPTH_ATTACHMENT,
        GL_RENDERBUFFER, t.buffer);
    glBindRenderbuffer(GL_RENDERBUFFER, 0);
  }
  return glCheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE;
}
// The viewport, then the scissor box.
API void area(const int *box, bool scissor) {
  glViewport(box[0], box[1], box[2], box[3]);
  glScissor(box[4], box[5], box[6], box[7]);
  if (scissor)
    glEnable(GL_SCISSOR_TEST);
  else
    glDisable(GL_SCISSOR_TEST);
}
API void clearFrame(bool color, bool depth, bool stencil, float r, float g,
                    float b, float a) {
  glClearColor(r, g, b, a);
  if (depth) {
    glDepthMask(GL_TRUE);
    current->state = keep;
  }
  glClear((color ? GL_COLOR_BUFFER_BIT : 0) | (depth ? GL_DEPTH_BUFFER_BIT : 0) |
          (stencil ? GL_STENCIL_BUFFER_BIT : 0));
}
// Leaves the context as other code would expect to find it.
API void reset() {
  glBindVertexArray(0);
  glUseProgram(0);
  glActiveTexture(GL_TEXTURE0);
  glBindTexture(GL_TEXTURE_2D, 0);
  glDisable(GL_BLEND);
  glDisable(GL_CULL_FACE);
  glDisable(GL_STENCIL_TEST);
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

API void arrangeItems(unsigned depth, const Item *items, unsigned count,
                      const View *view, Order *order) {
  arrange(frameAt(depth), items, count, *view, order);
}
API void replaceItem(unsigned depth, unsigned item, const double *world) {
  replace(frameAt(depth), item, world);
}
API void placeItemCopy(unsigned depth, unsigned item, const double *local) {
  placeCopy(frameAt(depth), item, local);
}
API const Placed *placedItem(unsigned depth, int item) {
  return &placed(frameAt(depth), item);
}
API void sortQueue(RenderKey *items, unsigned count) { sortKeys(items, count); }

API int uploadPlanes(unsigned id, unsigned n, const float *position, const float *normal,
          const float *color, const float *uv, const float *distance,
          const unsigned *index, unsigned count, bool wire, bool loop,
          const unsigned *joints, const float *weights, const float *palette,
          unsigned bones) {
  std::vector<Vertex> vertices(n);
  std::vector<unsigned> indices(2 * count + 1);
  const int size =
      pack({n, position, normal, color, uv, distance, index, count, wire,
                  loop, joints, weights, palette, bones},
           vertices.data(), indices.data());
  if (size >= 0)
    upload(id, vertices.data(), n, indices.data(), size);
  return size;
}
API int packPlanes(unsigned n, const float *position, const float *normal,
          const float *color, const float *uv, const float *distance,
          const unsigned *index, unsigned count, bool wire, bool loop,
          const unsigned *joints, const float *weights, const float *palette,
          unsigned bones, Vertex *vertices, unsigned *indices) {
  return pack({n, position, normal, color, uv, distance, index, count, wire,
                  loop, joints, weights, palette, bones},
              vertices, indices);
}
API void measure(const double *p, unsigned n, double *out) {
  bounds(p, n, out);
}
API bool findNormals(const double *p, unsigned n, const unsigned *index,
                     unsigned count, float *out) {
  return normals(p, n, index, count, out);
}
API void movePoints(const double *p, const double *normal, unsigned n,
                    const double *m, double *outP, double *outN) {
  transform(p, normal, n, m, outP, outN);
}
API void findPalette(const double *matrices, unsigned n, float *out) {
  palette(matrices, n, out);
}
API bool rayReach(const Target *target, const double *copies, unsigned count) {
  return reach(*target, copies, count);
}
API unsigned rayStrike(const Target *target, const double *copies,
                       unsigned count, const double *p, unsigned n,
                       const unsigned *index, unsigned first, unsigned last,
                       unsigned side) {
  return strike(*target, copies, count, p, n, index, first, last, side);
}
API void rayStruck(Hit *out) { struck(out); }
API unsigned clipKeep(const double *times, const double *values,
                      const Track *tracks, unsigned count) {
  return keepClip(times, values, tracks, count);
}
API void clipSample(unsigned id, double time, double *out) {
  sampleClip(id, time, out);
}
API void shapeMake(unsigned kind, const double *numbers, unsigned count,
                   unsigned *sizes) {
  makeShape(Kind(kind), numbers, count, sizes);
}
API unsigned shapeEdges(const double *p, unsigned n, const unsigned *index,
                        unsigned count, double threshold) {
  return edges(p, n, index, count, threshold);
}
API void shapeTake(float *position, float *normal, float *uv, unsigned *index,
                   unsigned *groups) {
  takeShape(position, normal, uv, index, groups);
}
API void clipDrop(unsigned id) { dropClip(id); }

API bool attribute(unsigned id, unsigned slot, unsigned width,
                   const float *data, unsigned count, unsigned divisor) {
  if (slot >= 12 || width < 1 || width > 4 || !current->meshes.count(id))
    return false;
  auto &m = current->meshes.at(id);
  useArray(m.vao);
  auto &vbo = m.extra[slot];
  if (!data) {
    glDisableVertexAttribArray(4 + slot);
    return true;
  }
  if (!vbo)
    glGenBuffers(1, &vbo);
  glBindBuffer(GL_ARRAY_BUFFER, vbo);
  glBufferData(GL_ARRAY_BUFFER, width * count * sizeof(float), data,
               GL_STATIC_DRAW);
  glEnableVertexAttribArray(slot + 4);
  glVertexAttribPointer(slot + 4, width, GL_FLOAT, GL_FALSE, 0, nullptr);
  glVertexAttribDivisor(slot + 4, divisor);
  return true;
}
// Returns 0 when no copy is mirrored, 1 when all are and 2 for a mixture,
// which one draw cannot show because winding is fixed for its whole length.
API int uploadCopies(unsigned id, const float *matrices, unsigned count,
                     const float *colors, unsigned tints) {
  auto &b = current->batches[id];
  if (!b.vbo)
    glGenBuffers(1, &b.vbo);
  const size_t size = size_t(count) * 64;
  b.colors = colors ? size : 0;
  glBindBuffer(GL_ARRAY_BUFFER, b.vbo);
  glBufferData(GL_ARRAY_BUFFER, size + (colors ? size_t(tints) * 12 : 0),
               nullptr, GL_DYNAMIC_DRAW);
  glBufferSubData(GL_ARRAY_BUFFER, 0, size, matrices);
  if (colors)
    glBufferSubData(GL_ARRAY_BUFFER, size, size_t(tints) * 12, colors);
  bool plain = false, mirrored = false;
  for (const float *m = matrices, *end = m + size_t(count) * 16; m < end;
       m += 16) {
    const double x = double(m[5]) * m[10] - double(m[6]) * m[9],
                 y = double(m[6]) * m[8] - double(m[4]) * m[10],
                 z = double(m[4]) * m[9] - double(m[5]) * m[8],
                 volume = m[0] * x + m[1] * y + m[2] * z;
    plain |= volume > 0;
    mirrored |= volume < 0;
  }
  b.mirrored = mirrored;
  return mirrored ? 1 + plain : 0;
}
API void dropCopies(unsigned id) {
  auto it = current->batches.find(id);
  if (it == current->batches.end())
    return;
  glDeleteBuffers(1, &it->second.vbo);
  current->batches.erase(it);
}
// The vertex array belongs to the geometry, which several batches can share,
// so the copies are bound for every draw.
static void bindCopies(const Batch &b) {
  glBindBuffer(GL_ARRAY_BUFFER, b.vbo);
  for (unsigned i = 0; i < 4; ++i) {
    glEnableVertexAttribArray(11 + i);
    glVertexAttribPointer(11 + i, 4, GL_FLOAT, GL_FALSE, 64,
                          reinterpret_cast<void *>(uintptr_t(i) * 16));
    glVertexAttribDivisor(11 + i, 1);
  }
  if (b.colors) {
    glEnableVertexAttribArray(15);
    glVertexAttribPointer(15, 3, GL_FLOAT, GL_FALSE, 0,
                          reinterpret_cast<void *>(b.colors));
    glVertexAttribDivisor(15, 1);
  } else {
    glDisableVertexAttribArray(15);
    glVertexAttrib3f(15, 1, 1, 1);
  }
}
// Gives a slot one value for every vertex and copy.
API void constant(unsigned slot, float x, float y, float z, float w) {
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
  edit(GL_TEXTURE_2D, textureName(texture));
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_COMPARE_MODE,
                  GL_COMPARE_REF_TO_TEXTURE);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_COMPARE_FUNC, GL_LEQUAL);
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
static void setState(unsigned flags) {
  if (current->state == flags)
    return;
  current->state = flags;
  if (flags & Additive) {
    glEnable(GL_BLEND);
    glBlendFunc(GL_SRC_ALPHA, GL_ONE);
  } else if (flags & Transparent) {
    glEnable(GL_BLEND);
    glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE,
                        GL_ONE_MINUS_SRC_ALPHA);
  } else
    glDisable(GL_BLEND);
  if (flags & NoDepth)
    glDisable(GL_DEPTH_TEST);
  else
    glEnable(GL_DEPTH_TEST);
  glDepthMask(!(flags & NoWrite));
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
  const Batch *batch = call->batch ? &c.batches.at(call->batch) : nullptr;
  bool flip = at.mirrored;
  if (batch)
    flip ^= batch->mirrored;
  fill(call->draw, at);
  useProgram(p.id);
  sendPass(p, *call);
  sendParams(p, reinterpret_cast<const float *>(call + 1));
  if (p.sunParams.location >= 0)
    call->textures[14] = call->sun ? c.sunTexture : nothing;
  if (call->local && p.localOn.location >= 0)
    call->textures[13] = c.localTexture;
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
  useArray(m.vao);
  if (batch)
    bindCopies(*batch);
  setState(call->flags | (flip ? Flip : 0));
  auto *offset = (void *)(call->first * sizeof(unsigned));
  if (batch || call->copies != 1)
    glDrawElementsInstanced(modes[call->mode], call->size, GL_UNSIGNED_INT,
                            offset, call->copies);
  else
    glDrawElements(modes[call->mode], call->size, GL_UNSIGNED_INT, offset);
}
API void finish() { useUnit(0); }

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
  glCopyTexImage2D(GL_TEXTURE_2D, 0,
                   target  ? GL_RGBA16F
                   : alpha ? GL_RGBA8
                           : GL_RGB8,
                   view[0], view[1], view[2], view[3], 0);
  if (!target) {
    sample(GL_TEXTURE_2D, NearMin, GL_LINEAR);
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
  sample(GL_TEXTURE_2D, 0, GL_LINEAR_MIPMAP_LINEAR);
}
API void release(unsigned id, int texture) {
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
    current->array = keep;
    glDeleteBuffers(12, m.extra);
    glDeleteVertexArrays(1, &m.vao);
    glDeleteBuffers(1, &m.vbo);
    glDeleteBuffers(1, &m.ibo);
    current->meshes.erase(id);
  }
}
API void destroy(int id) {
  if (!activate(id))
    return;
  while (!current->meshes.empty())
    release(current->meshes.begin()->first, 0);
  while (!current->batches.empty())
    dropCopies(current->batches.begin()->first);
  while (!current->targets.empty())
    dropTarget(current->targets.begin()->first);
  while (!current->textures.empty())
    release(current->textures.begin()->first, 1);
  glDeleteBuffers(1, &current->ubo);
  glDeleteBuffers(1, &current->lights);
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

// Attribute tuples, including UVs and normals, keep seam vertices distinct.
struct TupleHash {
  size_t operator()(const std::vector<int32_t> &key) const {
    uint32_t h = 2166136261u;
    for (auto x : key)
      h = (h ^ static_cast<uint32_t>(x)) * 16777619u;
    return h;
  }
};
API int weld(const int32_t *keys, unsigned stride, unsigned vertexCount,
             uint32_t *indices, unsigned count, uint32_t *sources) {
  std::unordered_map<std::vector<int32_t>, uint32_t, TupleHash> lookup;
  std::vector<int32_t> tuple(stride);
  for (unsigned j = 0; j < count; ++j) {
    const auto vertex = indices[j];
    if (vertex >= vertexCount)
      return -1;
    std::copy_n(keys + vertex * stride, stride, tuple.begin());
    auto [entry, added] = lookup.try_emplace(tuple, lookup.size());
    if (added)
      sources[entry->second] = vertex;
    indices[j] = entry->second;
  }
  return lookup.size();
}

// Sky Reach stores noise and depth data in IEEE binary16. Match the
// source texture writer's truncation of low mantissa bits.
API unsigned toHalf(float value) {
  union {
    float f;
    uint32_t u;
  } bits{value};
  const unsigned sign = (bits.u >> 16) & 0x8000;
  int exponent = int((bits.u >> 23) & 255) - 127;
  unsigned fraction = bits.u & 0x7fffff;
  if (exponent > 15)
    return sign | (exponent == 128 && fraction ? 0x7e00 : 0x7bff);
  if (exponent < -24)
    return sign;
  if (exponent < -14)
    return sign | ((fraction | 0x800000) >> (-exponent - 1));
  return sign | ((exponent + 15) << 10) | (fraction >> 13);
}
API float fromHalf(unsigned value) {
  unsigned exponent = (value >> 10) & 31, fraction = value & 1023;
  union {
    uint32_t u;
    float f;
  } bits{(value & 0x8000) << 16};
  if (!exponent && fraction) {
    int e = -14;
    while (!(fraction & 1024)) {
      fraction <<= 1;
      --e;
    }
    bits.u |= ((e + 127) << 23) | ((fraction & 1023) << 13);
  } else if (exponent)
    bits.u |=
        ((exponent == 31 ? 255 : exponent + 112) << 23) | (fraction << 13);
  return bits.f;
}

// Convolve the captured scene into a separate mip chain. Each mip encodes
// roughness linearly. Never read from a face attached to the draw buffer.
constexpr GLuint probeKey = ~0u;
API bool compileProbe() {
  if (current->programs.count(probeKey))
    return true;
  const char *vs = R"(#version 300 es
out vec2 uv;
void main(){
  uv=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  gl_Position=vec4(uv,0.,1.);
})";
  const char *fs = R"(#version 300 es
precision highp float;
precision highp int;
uniform highp samplerCube source;
uniform int face;
uniform float rough;
in vec2 uv;
out vec4 color;
void main(){
  vec3 n=normalize(face==0?vec3(1.,-uv.y,-uv.x):
    face==1?vec3(-1.,-uv.y,uv.x):
    face==2?vec3(uv.x,1.,uv.y):
    face==3?vec3(uv.x,-1.,-uv.y):
    face==4?vec3(uv.x,-uv.y,1.):vec3(-uv.x,-uv.y,-1.));
  if(rough==0.){color=textureLod(source,n,0.);return;}
  vec3 x=normalize(cross(abs(n.z)<.999?vec3(0,0,1):vec3(1,0,0),n));
  vec3 y=cross(n,x);
  float a=rough*rough;
  vec3 sum=vec3(0);
  float weight=0.;
  // Hammersley sequence, importance sampled GGX half-vectors.
  for(int i=0;i<128;i++){
    int k=i;
    float v=0.;
    for(int j=0;j<7;j++){v+=float(k&1)/float(2<<j);k>>=1;}
    float phi=6.28318530718*v;
    float u=(float(i)+.5)/128.;
    float c=sqrt((1.-u)/(1.+(a*a-1.)*u));
    vec3 h=n*c+(x*cos(phi)+y*sin(phi))*sqrt(max(0.,1.-c*c));
    vec3 l=reflect(-n,h);
    float w=max(0.,dot(l,n));
    sum+=w*textureLod(source,l,0.).rgb;
    weight+=w;
  }
  color=vec4(sum/weight,1.);
})";
  if (compileProgram(probeKey, vs, fs))
    return true;
  current->programs.erase(probeKey);
  return false;
}
API bool filterProbe(unsigned src, unsigned dst, int size, int levels) {
  if (!compileProbe() || src == dst || !current->textures.count(src) ||
      !current->textures.count(dst))
    return false;
  const auto p = current->programs.at(probeKey).id;
  useProgram(p);
  useArray(0);
  useUnit(0);
  const auto out = current->textures.at(dst).name;
  glBindTexture(GL_TEXTURE_CUBE_MAP, out);
  glGenerateMipmap(GL_TEXTURE_CUBE_MAP);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER,
                  GL_LINEAR_MIPMAP_LINEAR);
  glBindTexture(GL_TEXTURE_CUBE_MAP, current->textures.at(src).name);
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
    glUniform1f(rough, float(level) / std::max(1, levels));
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
      box.lo[a] = box.hi[a] = p[start*3+a];
      for (int i=start+1;i<std::min(count,start+192);++i) {
        box.lo[a] = std::min(box.lo[a],p[i*3+a]);
        box.hi[a] = std::max(box.hi[a],p[i*3+a]);
      }
    }
    list->bounds.push_back(box);
  }
  return list;
}
API void dropClusters(ClusterList *list) { delete list; }
API int drawClusters(const ClusterList *list, const float *clip, int *stats, int width) {
  auto draw = [width](int start,int count) {
    if(width) glDrawElements(GL_TRIANGLES,count,width==4?GL_UNSIGNED_INT:GL_UNSIGNED_SHORT,
                            reinterpret_cast<const void*>(uintptr_t(start)*width));
    else glDrawArrays(GL_TRIANGLES,start,count);
  };
  float planes[6][4];
  for(int i=0;i<6;++i)
    for(int j=0;j<4;++j)
      planes[i][j] = clip[4*j+3]+(i%2?1:-1)*clip[4*j+i/2];
  int begin=-1, start=0, draws=0;
  stats[0]=stats[1]=0;
  for(const auto &box:list->bounds) {
    bool visible=true;
    for(const auto &p:planes) {
      float d=p[3];
      for(int a=0;a<3;++a)d+=p[a]*(p[a]>=0?box.hi[a]:box.lo[a]);
      if(d < -0.0001f) {visible=false;break;}
    }
    ++stats[0];
    if(!visible)++stats[1];
    if(visible && begin<0)begin=start;
    if(!visible && begin>=0) {
      draw(begin,start-begin);
      ++draws;begin=-1;
    }
    start+=192;
  }
  if(begin>=0) {
    draw(begin,list->vertices-begin);
    ++draws;
  }
  return draws;
}
