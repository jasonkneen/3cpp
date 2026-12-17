#include "abi.hpp"
#include <GLES3/gl3.h>
#include <algorithm>
#include <cstdio>
#include <emscripten.h>
#include <emscripten/html5.h>
#include <unordered_map>
#include <vector>
using namespace cpp3;
struct Mesh {
  GLuint vao = 0, vbo = 0, ibo = 0;
  unsigned count = 0;
};
struct Context {
  EMSCRIPTEN_WEBGL_CONTEXT_HANDLE ctx = 0;
  GLuint ubo = 0;
  std::unordered_map<unsigned, GLuint> programs;
  std::unordered_map<unsigned, Mesh> meshes;
  std::unordered_map<unsigned, GLuint> textures;
};
static std::unordered_map<int, Context> contexts;
static Context *current;
#define API extern "C" EMSCRIPTEN_KEEPALIVE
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
  return emscripten_webgl_make_context_current(id) == EMSCRIPTEN_RESULT_SUCCESS;
}
API int create(const char *selector, int aa, int alpha, int preserve) {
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
  glGenBuffers(1, &current->ubo);
  glBindBufferBase(GL_UNIFORM_BUFFER, 0, current->ubo);
  glBufferData(GL_UNIFORM_BUFFER, sizeof(Draw), nullptr, GL_DYNAMIC_DRAW);
  glDepthFunc(GL_LEQUAL);
  glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE,
                      GL_ONE_MINUS_SRC_ALPHA);
  return id;
}
API int compileProgram(unsigned key, const char *vertex, const char *fragment) {
  GLuint vs = shader(GL_VERTEX_SHADER, vertex),
         fs = shader(GL_FRAGMENT_SHADER, fragment);
  if (!vs || !fs) {
    glDeleteShader(vs);
    glDeleteShader(fs);
    return 0;
  }
  auto &p = current->programs[key];
  p = glCreateProgram();
  glAttachShader(p, vs);
  glAttachShader(p, fs);
  glLinkProgram(p);
  glDeleteShader(vs);
  glDeleteShader(fs);
  GLint ok;
  glGetProgramiv(p, GL_LINK_STATUS, &ok);
  if (!ok) {
    char msg[2048];
    glGetProgramInfoLog(p, sizeof(msg), nullptr, msg);
    fprintf(stderr, "%s\n", msg);
    glDeleteProgram(p);
    return 0;
  }
  glUseProgram(p);
  glUniformBlockBinding(p, glGetUniformBlockIndex(p, "Draw"), 0);
  return 1;
}
API void begin(int w, int h, float r, float g, float b, float a) {
  glViewport(0, 0, w, h);
  glDepthMask(GL_TRUE);
  glClearColor(r, g, b, a);
  glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
}
API void upload(unsigned id, const Vertex *v, unsigned nv, const unsigned *ix,
                unsigned ni) {
  auto &m = current->meshes[id];
  if (!m.vao) {
    glGenVertexArrays(1, &m.vao);
    glGenBuffers(1, &m.vbo);
    glGenBuffers(1, &m.ibo);
  }
  glBindVertexArray(m.vao);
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
API void cubeAttachment(unsigned id, int size, bool half) {
  auto &t = current->textures[id];
  if (!t)
    glGenTextures(1, &t);
  glBindTexture(GL_TEXTURE_CUBE_MAP, t);
  for (unsigned i = 0; i < 6; i++)
    glTexImage2D(GL_TEXTURE_CUBE_MAP_POSITIVE_X + i, 0,
                 half ? GL_RGBA16F : GL_RGBA8, size, size, 0, GL_RGBA,
                 half ? GL_HALF_FLOAT : GL_UNSIGNED_BYTE, nullptr);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
}
API void texture(unsigned id, int w, int h, const void *bytes, int srgb) {
  auto &t = current->textures[id];
  if (!t)
    glGenTextures(1, &t);
  glBindTexture(GL_TEXTURE_2D, t);
  glTexImage2D(GL_TEXTURE_2D, 0, srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8, w, h, 0,
               GL_RGBA, GL_UNSIGNED_BYTE, bytes);
  glGenerateMipmap(GL_TEXTURE_2D);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER,
                  GL_LINEAR_MIPMAP_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
}
struct RenderKey {
  double transparent, order, z, index;
};
API void sortQueue(RenderKey *items, unsigned count) {
  std::stable_sort(items, items + count, [](const auto &a, const auto &b) {
    if (a.transparent != b.transparent)
      return a.transparent < b.transparent;
    if (a.order != b.order)
      return a.order < b.order;
    return a.transparent ? a.z < b.z : a.z > b.z;
  });
}

// Pack planar attributes directly in Wasm memory. No per-vertex JS calls.
API int uploadPlanes(unsigned id, unsigned n, const float *position,
                     const float *normal, const float *color, const float *uv,
                     const float *distance, const unsigned *index,
                     unsigned count, bool wire, bool loop,
                     const unsigned *joints, const float *weights,
                     const float *palette, unsigned bones) {
  std::vector<Vertex> vertices(n);
  for (unsigned i = 0; i < n; ++i) {
    auto &v = vertices[i];
    for (unsigned j = 0; j < 3; ++j) {
      v.xyz[j] = position[3 * i + j];
      v.normal[j] = normal ? normal[3 * i + j] : j == 2;
      v.rgb[j] = color ? color[3 * i + j] : 1.f;
    }
    if (palette) {
      float point[3] = {}, direction[3] = {};
      for (unsigned k = 0; k < 4; ++k) {
        const unsigned joint = joints[4 * i + k];
        const float weight = weights[4 * i + k];
        if (!weight)
          continue;
        if (joint >= bones)
          return -2;
        const auto *m = palette + 16 * joint;
        for (unsigned j = 0; j < 3; ++j) {
          point[j] += weight * (m[j] * v.xyz[0] + m[4 + j] * v.xyz[1] +
                                m[8 + j] * v.xyz[2] + m[12 + j]);
          direction[j] +=
              weight * (m[j] * v.normal[0] + m[4 + j] * v.normal[1] +
                        m[8 + j] * v.normal[2]);
        }
      }
      std::copy_n(point, 3, v.xyz);
      std::copy_n(direction, 3, v.normal);
    }
    v.uv[0] = distance ? distance[i] : uv ? uv[2 * i] : 0.f;
    v.uv[1] = uv ? uv[2 * i + 1] : 0.f;
  }
  std::vector<unsigned> indices;
  indices.reserve(wire ? 2 * count : count + 1);
  for (unsigned i = 0; i < count; ++i) {
    unsigned a = index ? index[i] : i;
    if (a >= n)
      return -1;
    if (!wire)
      indices.push_back(a);
    else if (i % 3 == 2) {
      unsigned b = index ? index[i - 2] : i - 2,
               c = index ? index[i - 1] : i - 1;
      indices.insert(indices.end(), {b, c, c, a, a, b});
    }
  }
  if (loop && !wire && count)
    indices.push_back(indices.front());
  upload(id, vertices.data(), n, indices.data(), indices.size());
  return indices.size();
}

API void draw(unsigned key, unsigned id, unsigned tex, const Draw *d,
              unsigned flags, unsigned mode, unsigned start, unsigned n) {
  auto &m = current->meshes[id];
  if (mode > Strip || !validRange(start, n, m.count))
    return;
  static constexpr GLenum modes[] = {GL_TRIANGLES, GL_LINES, GL_POINTS,
                                     GL_LINE_STRIP};
  glUseProgram(current->programs.at(key));
  glBindBuffer(GL_UNIFORM_BUFFER, current->ubo);
  glBufferSubData(GL_UNIFORM_BUFFER, 0, sizeof(Draw), d);
  glBindTexture(GL_TEXTURE_2D, current->textures[tex]);
  glBindVertexArray(m.vao);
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
  glDrawElements(modes[mode], n, GL_UNSIGNED_INT,
                 (void *)(start * sizeof(unsigned)));
}
API void release(unsigned id, int texture) {
  if (texture) {
    glDeleteTextures(1, &current->textures[id]);
    current->textures.erase(id);
  } else {
    auto &m = current->meshes[id];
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
  while (!current->textures.empty())
    release(current->textures.begin()->first, 1);
  glDeleteBuffers(1, &current->ubo);
  for (auto &[key, program] : current->programs)
    glDeleteProgram(program);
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
