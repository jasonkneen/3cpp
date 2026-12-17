#include "abi.hpp"
#include <GLES3/gl3.h>
#include <cstdio>
#include <emscripten.h>
#include <emscripten/html5.h>
#include <unordered_map>
using namespace cpp3;
constexpr auto header = R"(#version 300 es
precision highp float;
layout(std140) uniform Draw {
 mat4 projection,modelView,normalMatrix;
 vec4 color,emission,ambient,sun,direction,fog,options;
};
)";
constexpr auto vertex = R"(
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 tint;
layout(location=3) in vec2 uv;
out vec3 n,v,c;
out vec2 st;
void main(){
 vec4 p=modelView*vec4(position,1.);
 gl_Position=projection*p;gl_PointSize=options.w;
 n=mat3(normalMatrix)*normal;v=-p.xyz;c=mix(vec3(1.),tint,sun.w);st=uv;
})";
constexpr auto fragment = R"(
in vec3 n,v,c;
in vec2 st;
out vec4 outColor;
uniform sampler2D baseMap;
vec3 srgb(vec3 x){
 x=max(vec3(0.),x);
 return mix(12.92*x,1.055*pow(x,vec3(1./2.4))-.055,step(vec3(.0031308),x));
}
void main(){
 vec4 tex=texture(baseMap,st);
 vec3 base=color.rgb*c*tex.rgb;
 vec3 rgb=base;
 if(direction.w>.5){
   vec3 N=normalize(n)*(gl_FrontFacing?1.:-1.);
   float diffuse=max(dot(N,direction.xyz),0.);
   vec3 H=normalize(normalize(v)+direction.xyz);
   float spec=pow(max(dot(N,H),0.),mix(128.,3.,emission.w))*diffuse;
   rgb=base*(ambient.rgb+sun.rgb*diffuse)*(1.-ambient.w*.68)
     +mix(vec3(.04),base,ambient.w)*spec*sun.rgb+emission.rgb;
 }
 if(options.y>fog.w)rgb=mix(rgb,fog.rgb,smoothstep(fog.w,options.y,v.z));
 if(color.a*tex.a<options.x)discard;
 outColor=vec4(srgb(rgb),color.a*tex.a);
})";
struct Mesh {
  GLuint vao = 0, vbo = 0, ibo = 0;
  unsigned count = 0;
};
struct Context {
  EMSCRIPTEN_WEBGL_CONTEXT_HANDLE ctx = 0;
  GLuint program = 0, ubo = 0;
  std::unordered_map<unsigned, Mesh> meshes;
  std::unordered_map<unsigned, GLuint> textures;
};
static std::unordered_map<int, Context> contexts;
static Context *current;
#define API extern "C" EMSCRIPTEN_KEEPALIVE
static GLuint shader(GLenum type, const char *body) {
  GLuint sh = glCreateShader(type);
  const char *strings[] = {header, body};
  glShaderSource(sh, 2, strings, nullptr);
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
  GLuint vs = shader(GL_VERTEX_SHADER, vertex),
         fs = shader(GL_FRAGMENT_SHADER, fragment);
  if (!vs || !fs)
    return 0;
  auto &p = current->program;
  p = glCreateProgram();
  glAttachShader(p, vs);
  glAttachShader(p, fs);
  glLinkProgram(p);
  glDeleteShader(vs);
  glDeleteShader(fs);
  GLint ok;
  glGetProgramiv(p, GL_LINK_STATUS, &ok);
  if (!ok)
    return 0;
  glUseProgram(p);
  glUniformBlockBinding(p, glGetUniformBlockIndex(p, "Draw"), 0);
  glGenBuffers(1, &current->ubo);
  glBindBufferBase(GL_UNIFORM_BUFFER, 0, current->ubo);
  glBufferData(GL_UNIFORM_BUFFER, sizeof(Draw), nullptr, GL_DYNAMIC_DRAW);
  glDepthFunc(GL_LEQUAL);
  glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE,
                      GL_ONE_MINUS_SRC_ALPHA);
  return id;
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
API void draw(unsigned id, unsigned tex, const Draw *d, unsigned flags,
              unsigned mode, unsigned start, unsigned n) {
  auto &m = current->meshes[id];
  if (mode > Strip || !validRange(start, n, m.count))
    return;
  static constexpr GLenum modes[] = {GL_TRIANGLES, GL_LINES, GL_POINTS,
                                     GL_LINE_STRIP};
  glBindBuffer(GL_UNIFORM_BUFFER, current->ubo);
  glBufferSubData(GL_UNIFORM_BUFFER, 0, sizeof(Draw), d);
  glBindTexture(GL_TEXTURE_2D, current->textures[tex]);
  glBindVertexArray(m.vao);
  if (flags & Transparent)
    glEnable(GL_BLEND);
  else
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
  glDeleteProgram(current->program);
  emscripten_webgl_destroy_context(id);
  contexts.erase(id);
  current = nullptr;
}
