// Use the same surface, program cache and draw submission as the web backend.
#include "../../cpp/web.cpp"
#include "shaders.h"
#include <vector>
namespace {
struct HawkGeometry {
  GLuint vao, buffer;
  int count;
};
std::vector<HawkGeometry> meshes;
GLuint fbo, color, depth, terrain, tri, sky, scene, post;
struct Frame {
  float right[3], up[3], forward[3], moon[3], sun[3], tan[2], time, fogA[3],
      fogB[3], theme, mid[3], top[3], halo[3], clA[3], clB[3], vp[16], warm[3],
      rim[3], cam[3], palette[348];
} frame;
GLint modelLoc, modeLoc, checkLoc, offsetLoc;
void texture(GLuint id, int filter, int wrap) {
  glBindTexture(GL_TEXTURE_2D, id);
  for (auto p : {GL_TEXTURE_MIN_FILTER, GL_TEXTURE_MAG_FILTER})
    glTexParameteri(GL_TEXTURE_2D, p, filter);
  for (auto p : {GL_TEXTURE_WRAP_S, GL_TEXTURE_WRAP_T})
    glTexParameteri(GL_TEXTURE_2D, p, wrap);
}
void attr(int index, int n, int off, int stride = 32) {
  glEnableVertexAttribArray(index);
  glVertexAttribPointer(index, n, GL_FLOAT, GL_FALSE, stride,
                        reinterpret_cast<void *>(uintptr_t(off)));
}
void common(GLuint p) {
  glUseProgram(p);
  glUniform3fv(glGetUniformLocation(p, "uSun"), 1, frame.sun);
  glUniform3fv(glGetUniformLocation(p, "uFogA"), 1, frame.fogA);
  glUniform3fv(glGetUniformLocation(p, "uFogB"), 1, frame.fogB);
  glUniform1f(glGetUniformLocation(p, "uNat"), frame.theme);
  glUniform1f(glGetUniformLocation(p, "uT"), frame.time);
}
} // namespace
API Frame *rhInit() {
  if (!attachSurface("#gl", 0, 0, 0) || !compileProgram(1, VS, FS) ||
      !compileProgram(2, VQ, FSKY) || !compileProgram(3, VQ, FPOST))
    return nullptr;
  meshes.clear();
  meshes.push_back({});
  scene = current->programs.at(1);
  sky = current->programs.at(2);
  post = current->programs.at(3);
  modelLoc = glGetUniformLocation(scene, "uM");
  modeLoc = glGetUniformLocation(scene, "uMode");
  checkLoc = glGetUniformLocation(scene, "uCk");
  offsetLoc = glGetUniformLocation(scene, "uOff");
  float coords[] = {-1, -1, 3, -1, -1, 3};
  GLuint buf;
  glGenVertexArrays(1, &tri);
  glBindVertexArray(tri);
  glGenBuffers(1, &buf);
  glBindBuffer(GL_ARRAY_BUFFER, buf);
  glBufferData(GL_ARRAY_BUFFER, sizeof(coords), coords, GL_STATIC_DRAW);
  attr(0, 2, 0, 0);
  glGenTextures(1, &terrain);
  texture(terrain, GL_LINEAR, GL_REPEAT);
  glGenTextures(1, &color);
  texture(color, GL_NEAREST, GL_CLAMP_TO_EDGE);
  glGenFramebuffers(1, &fbo);
  glGenRenderbuffers(1, &depth);
  return &frame;
}
API void rhTexture(const unsigned char *data, int size) {
  glBindTexture(GL_TEXTURE_2D, terrain);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, size, size, 0, GL_RGBA,
               GL_UNSIGNED_BYTE, data);
}
API int rhResize(int w, int h) {
  glBindTexture(GL_TEXTURE_2D, color);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE,
               nullptr);
  glBindRenderbuffer(GL_RENDERBUFFER, depth);
  glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH_COMPONENT24, w, h);
  glBindFramebuffer(GL_FRAMEBUFFER, fbo);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D,
                         color, 0);
  glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT,
                            GL_RENDERBUFFER, depth);
  return glCheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE;
}
API int rhMesh(float *data, int bytes, int dynamic) {
  HawkGeometry m{};
  m.count = bytes / 32;
  glGenVertexArrays(1, &m.vao);
  glBindVertexArray(m.vao);
  glGenBuffers(1, &m.buffer);
  glBindBuffer(GL_ARRAY_BUFFER, m.buffer);
  glBufferData(GL_ARRAY_BUFFER, bytes, data,
               dynamic ? GL_DYNAMIC_DRAW : GL_STATIC_DRAW);
  attr(0, 3, 0);
  attr(1, 3, 12);
  attr(2, 1, 24);
  attr(3, 1, 28);
  meshes.push_back(m);
  return meshes.size() - 1;
}
API void rhBegin(int w, int h) {
  glBindFramebuffer(GL_FRAMEBUFFER, fbo);
  begin(w, h, 0, 0, 0, 0);
  glDisable(GL_BLEND);
  glDisable(GL_CULL_FACE);
  glDisable(GL_DEPTH_TEST);
  common(sky);
#define V(p, u, v) glUniform3fv(glGetUniformLocation(p, #u), 1, frame.v)
  V(sky, uR, right);
  V(sky, uU, up);
  V(sky, uF, forward);
  V(sky, uMoon, moon);
  V(sky, uSkyMid, mid);
  V(sky, uSkyTop, top);
  V(sky, uHalo, halo);
  V(sky, uClA, clA);
  V(sky, uClB, clB);
  glUniform2fv(glGetUniformLocation(sky, "uTan"), 1, frame.tan);
  glBindVertexArray(tri);
  submitBound(GL_TRIANGLES, 0, 3, 0, 0);
  glEnable(GL_DEPTH_TEST);
  common(scene);
  V(scene, uCam, cam);
  V(scene, uWarm, warm);
  V(scene, uRim, rim);
#undef V
  glUniformMatrix4fv(glGetUniformLocation(scene, "uVP"), 1, GL_FALSE, frame.vp);
  glUniform3fv(glGetUniformLocation(scene, "uPal"), 116, frame.palette);
  glUniform2f(glGetUniformLocation(scene, "uFog"), 1300, 5800);
  glActiveTexture(GL_TEXTURE0);
  glBindTexture(GL_TEXTURE_2D, terrain);
  glUniform1i(glGetUniformLocation(scene, "uTex"), 0);
}
API void rhDraw(unsigned id, float *matrix, int mode, float ck, float x,
                float z, float *dynamic, int count) {
  const auto &m = meshes.at(id);
  if (dynamic) {
    if (count < 0 || count > m.count)
      return;
    glBindBuffer(GL_ARRAY_BUFFER, m.buffer);
    glBufferSubData(GL_ARRAY_BUFFER, 0, count * 32, dynamic);
  }
  glUniformMatrix4fv(modelLoc, 1, GL_FALSE, matrix);
  glUniform1i(modeLoc, mode);
  glUniform1f(checkLoc, ck);
  glUniform3f(offsetLoc, x, 0, z);
  glBindVertexArray(m.vao);
  submitBound(GL_TRIANGLES, 0, dynamic ? count : m.count, 0, 0);
}
API void rhFinish(float flash) {
  glBindFramebuffer(GL_FRAMEBUFFER, 0);
  glDisable(GL_DEPTH_TEST);
  glUseProgram(post);
  glBindTexture(GL_TEXTURE_2D, color);
  glUniform1i(glGetUniformLocation(post, "uS"), 0);
  glUniform1f(glGetUniformLocation(post, "uFlash"), flash);
  glBindVertexArray(tri);
  submitBound(GL_TRIANGLES, 0, 3, 0, 0);
}
