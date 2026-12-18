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
  GLuint extra[12]{};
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
  const auto block = glGetUniformBlockIndex(p, "Draw");
  if (block != GL_INVALID_INDEX)
    glUniformBlockBinding(p, block, 0);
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

API bool attribute(unsigned id, unsigned slot, unsigned width,
                   const float *data, unsigned count) {
  if (slot >= 12 || width < 1 || width > 4 || !current->meshes.count(id))
    return false;
  auto &m = current->meshes.at(id);
  glBindVertexArray(m.vao);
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
  return true;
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
  if (tex != ~0u) glBindTexture(GL_TEXTURE_2D, current->textures[tex]);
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
  auto p = current->programs.at(probeKey);
  glUseProgram(p);
  glBindVertexArray(0);
  glActiveTexture(GL_TEXTURE0);
  auto out = current->textures.at(dst);
  glBindTexture(GL_TEXTURE_CUBE_MAP, out);
  glGenerateMipmap(GL_TEXTURE_CUBE_MAP);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER,
                  GL_LINEAR_MIPMAP_LINEAR);
  glBindTexture(GL_TEXTURE_CUBE_MAP, current->textures.at(src));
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
