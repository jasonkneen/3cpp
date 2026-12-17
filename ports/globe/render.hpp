#pragma once
#include "shaders.hpp"
#include "world.hpp"
#include <fstream>
#include <unordered_map>
#ifdef __EMSCRIPTEN__
#include <GLES3/gl3.h>
#include <emscripten.h>
#include <emscripten/html5.h>
#elif defined(__APPLE__)
#define GL_SILENCE_DEPRECATION
#include <OpenGL/gl3.h>
#else
#include <GL/glew.h>
#endif
[[noreturn]] inline void fail(const char *reason) {
  fprintf(stderr, "Battleworld: %s\n", reason);
  std::abort();
}
struct Program {
  GLuint id = 0;
  std::unordered_map<std::string, GLint> locations;
  void create(std::string vs, std::string fs) {
    id = glCreateProgram();
    char log[4096];
    GLint ok;
    auto attach = [&](GLenum type, std::string body) {
      auto src = shader::version + body;
      GLuint sh = glCreateShader(type);
      const char *p = src.c_str();
      glShaderSource(sh, 1, &p, nullptr);
      glCompileShader(sh);
      glGetShaderiv(sh, GL_COMPILE_STATUS, &ok);
      if (!ok) {
        glGetShaderInfoLog(sh, sizeof log, nullptr, log);
        fail(log);
      }
      glAttachShader(id, sh);
      glDeleteShader(sh);
    };
    attach(GL_VERTEX_SHADER, vs);
    attach(GL_FRAGMENT_SHADER, "out vec4 frag;\n" + fs);
    glLinkProgram(id);
    glGetProgramiv(id, GL_LINK_STATUS, &ok);
    if (!ok) {
      glGetProgramInfoLog(id, sizeof log, nullptr, log);
      fail(log);
    }
  }
  void use() { glUseProgram(id); }
  GLint loc(const char *s) {
    auto [it, added] = locations.emplace(s, -1);
    if (added)
      it->second = glGetUniformLocation(id, s);
    return it->second;
  }
  void set(const char *s, float v) { glUniform1f(loc(s), v); }
  void set(const char *s, int v) { glUniform1i(loc(s), v); }
  void set(const char *s, vec2 v) { glUniform2fv(loc(s), 1, value_ptr(v)); }
  void set(const char *s, vec3 v) { glUniform3fv(loc(s), 1, value_ptr(v)); }
  void set(const char *s, const mat3 &v) {
    glUniformMatrix3fv(loc(s), 1, GL_FALSE, value_ptr(v));
  }
  void set(const char *s, const mat4 &v) {
    glUniformMatrix4fv(loc(s), 1, GL_FALSE, value_ptr(v));
  }
  void texture(const char *s, int slot, GLuint tex,
               GLenum type = GL_TEXTURE_2D) {
    glActiveTexture(GL_TEXTURE0 + slot);
    glBindTexture(type, tex);
    set(s, slot);
  }
};
struct Target {
  GLuint fbo = 0, color = 0, depth = 0;
  int w = 0, h = 0;
  void bind() const {
    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    glViewport(0, 0, w, h);
  }
  void resize(int x, int y, bool wantColor = true, bool wantDepth = false,
              bool hdr = false) {
    x = max(x, 1);
    y = max(y, 1);
    if (w == x && h == y)
      return;
    w = x;
    h = y;
    if (!fbo)
      glGenFramebuffers(1, &fbo);
    bind();
    auto attach = [&](GLuint &tex, bool z) {
      if (!tex)
        glGenTextures(1, &tex);
      glBindTexture(GL_TEXTURE_2D, tex);
      glTexImage2D(GL_TEXTURE_2D, 0,
                   z     ? GL_DEPTH_COMPONENT24
                   : hdr ? GL_RGBA16F
                         : GL_RGBA8,
                   w, h, 0, z ? GL_DEPTH_COMPONENT : GL_RGBA,
                   z     ? GL_UNSIGNED_INT
                   : hdr ? GL_HALF_FLOAT
                         : GL_UNSIGNED_BYTE,
                   nullptr);
      for (auto name : {GL_TEXTURE_MIN_FILTER, GL_TEXTURE_MAG_FILTER})
        glTexParameteri(GL_TEXTURE_2D, name, z ? GL_NEAREST : GL_LINEAR);
      for (auto name : {GL_TEXTURE_WRAP_S, GL_TEXTURE_WRAP_T})
        glTexParameteri(GL_TEXTURE_2D, name, GL_CLAMP_TO_EDGE);
      glFramebufferTexture2D(GL_FRAMEBUFFER,
                             z ? GL_DEPTH_ATTACHMENT : GL_COLOR_ATTACHMENT0,
                             GL_TEXTURE_2D, tex, 0);
    };
    if (wantColor)
      attach(color, false);
    else {
      GLenum none = GL_NONE;
      glDrawBuffers(1, &none);
      glReadBuffer(GL_NONE);
    }
    if (wantDepth)
      attach(depth, true);
    if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
      fail("Incomplete render target");
  }
};
// Offscreen MSAA must be resolved explicitly before bloom and focus passes.
struct Multisample {
  GLuint fbo = 0, buffers[2]{};
  int samples = 0;
  void resize(int w, int h, bool hdr) {
    if (!fbo) {
      glGenFramebuffers(1, &fbo);
      glGenRenderbuffers(2, buffers);
    }
    GLint maxSamples = 0;
    glGetIntegerv(GL_MAX_SAMPLES, &maxSamples);
    samples = min(maxSamples, 4);
    GLenum color = hdr ? GL_RGBA16F : GL_RGBA8;
#ifdef __EMSCRIPTEN__
    GLint supported = 0;
    glGetInternalformativ(GL_RENDERBUFFER, color, GL_SAMPLES, 1, &supported);
    samples = min(samples, supported);
#endif
    if (samples < 2)
      return;
    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    for (int i = 0; i < 2; i++) {
      glBindRenderbuffer(GL_RENDERBUFFER, buffers[i]);
      glRenderbufferStorageMultisample(GL_RENDERBUFFER, samples,
                                       i ? GL_DEPTH_COMPONENT24 : color, w, h);
      glFramebufferRenderbuffer(GL_FRAMEBUFFER,
                                i ? GL_DEPTH_ATTACHMENT : GL_COLOR_ATTACHMENT0,
                                GL_RENDERBUFFER, buffers[i]);
    }
    if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
      fail("MSAA target unavailable");
  }
  void resolve(const Target &target) {
    if (samples < 2)
      return;
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, target.fbo);
    glBlitFramebuffer(0, 0, target.w, target.h, 0, 0, target.w, target.h,
                      GL_COLOR_BUFFER_BIT, GL_NEAREST);
  }
};
struct Mesh {
  GLuint vao = 0, buffers[3]{};
  int kind = 0, n = 0, size = 0;
  vector<std::pair<int, Instance>> source;
  void upload(const vector<Vertex> &v, const vector<unsigned> &ix) {
    if (!vao) {
      glGenVertexArrays(1, &vao);
      glGenBuffers(3, buffers);
    }
    n = int(ix.size());
    glBindVertexArray(vao);
    glBindBuffer(GL_ARRAY_BUFFER, buffers[0]);
    glBufferData(GL_ARRAY_BUFFER, v.size() * sizeof(Vertex), v.data(),
                 GL_STATIC_DRAW);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, buffers[1]);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER, ix.size() * sizeof(unsigned),
                 ix.data(), GL_STATIC_DRAW);
    auto attr = [](int i, int len, size_t offset, bool instance = false) {
      glEnableVertexAttribArray(i);
      glVertexAttribPointer(i, len, GL_FLOAT, GL_FALSE,
                            instance ? sizeof(Instance) : sizeof(Vertex),
                            reinterpret_cast<void *>(offset));
      if (instance)
        glVertexAttribDivisor(i, 1);
    };
    attr(0, 3, 0);
    attr(1, 2, offsetof(Vertex, uv));
    attr(2, 3, offsetof(Vertex, color));
    glBindBuffer(GL_ARRAY_BUFFER, buffers[2]);
    for (int j = 0; j < 4; j++)
      attr(3 + j, 4, j * sizeof(vec4), true);
    attr(7, 3, offsetof(Instance, color), true);
  }
  void instances(const vector<Instance> &items) {
    size = int(items.size());
    glBindBuffer(GL_ARRAY_BUFFER, buffers[2]);
    glBufferData(GL_ARRAY_BUFFER, size * sizeof(Instance), items.data(),
                 GL_DYNAMIC_DRAW);
  }
  void draw() const {
    if (size) {
      glBindVertexArray(vao);
      glDrawElementsInstanced(GL_TRIANGLES, n, GL_UNSIGNED_INT, nullptr, size);
    }
  }
};
struct Renderer {
  Camera camera;
  Map map;
  Program depth, material, cloud, sky, copy, shield, blur, finish;
  Multisample aa;
  Target background, shadow, prepass, scene, glow[3];
  Mesh terrain, banks;
  vector<Mesh> batches;
  vector<vec3> original;
  GLuint grains = 0, quad = 0;
  bool hdr = true;
  int width = 0, height = 0, selected = -1;
  float seconds = 0, wind = 0, orbit = 0;
  void init(const char *asset) {
#ifdef __EMSCRIPTEN__
    hdr = emscripten_webgl_enable_extension(
        emscripten_webgl_get_current_context(), "EXT_color_buffer_float");
#endif
    glGenVertexArrays(1, &quad);
    depth.create(shader::vertex, "void main(){frag=vec4(1.);}");
    material.create(shader::vertex, art::occlusion + shader::surface);
    cloud.create(shader::clouds, art::clouds);
    sky.create(shader::screen, art::nebula);
    copy.create(shader::screen, shader::copy);
    shield.create(shader::screen, art::shield);
    blur.create(shader::screen, art::blur);
    finish.create(shader::screen, std::string(shader::tone) + art::finish);
    shadow.resize(2048, 2048, false, true);
    vector<unsigned char> noise(64 * 64 * 64);
    unsigned state = 347;
    for (auto &v : noise) {
      state = 1664525u * state + 1013904223u;
      v = state >> 24;
    }
    glGenTextures(1, &grains);
    glBindTexture(GL_TEXTURE_3D, grains);
    glTexImage3D(GL_TEXTURE_3D, 0, GL_R8, 64, 64, 64, 0, GL_RED,
                 GL_UNSIGNED_BYTE, noise.data());
    glGenerateMipmap(GL_TEXTURE_3D);
    glTexParameteri(GL_TEXTURE_3D, GL_TEXTURE_MIN_FILTER,
                    GL_LINEAR_MIPMAP_LINEAR);
    std::ifstream input(asset, std::ios::binary);
    auto read = [&]() {
      float x;
      if (!input.read((char *)&x, 4) || !std::isfinite(x))
        fail("Missing or invalid art.bin");
      return x;
    };
    auto num = [&](int limit) {
      float x = read();
      if (x < 0 || x > limit || x != floor(x))
        fail("Invalid asset index");
      return int(x);
    };
    auto v3 = [&]() { return vec3{read(), read(), read()}; };
    if (num(count) != count)
      fail("Catalog mismatch");
    batches.resize(num(512));
    for (int i = 0; i < count; i++)
      original.push_back(v3());
    for (auto &m : batches) {
      m.kind = num(6);
      int nv = num(1000000), ni = num(4000000), nm = num(100000);
      vector<Vertex> v(nv);
      vector<unsigned> ix(ni);
      for (auto &a : v) {
        a.p = v3();
        a.uv = {read(), read()};
        a.color = v3();
      }
      for (auto &j : ix)
        j = num(nv - 1);
      m.upload(v, ix);
      for (int i = 0; i < nm; i++) {
        int id = num(count - 1);
        Instance b;
        for (int j = 0; j < 16; j++)
          value_ptr(b.model)[j] = read();
        b.color = v3();
        m.source.emplace_back(id, b);
      }
    }
    banks.upload({{{-1, -1, 0}, {}, {}},
                  {{1, -1, 0}, {}, {}},
                  {{1, 1, 0}, {}, {}},
                  {{-1, 1, 0}, {}, {}}},
                 {0, 1, 2, 0, 2, 3});
  }
  void layout(const vector<int> &ids) {
    map.layout(ids);
    selected = -1;
    camera.rotation = {1, 0, 0, 0};
    vector<Vertex> v;
    vector<unsigned> ix;
    constexpr int n = 124;
    // Project a tessellated cube onto the sphere. Adjacent face edges match.
    for (int k = 0; k < 3; k++)
      for (int side : {-1, 1}) {
        for (int j = 0; j <= n; j++)
          for (int i = 0; i <= n; i++) {
            vec3 p;
            p[k] = side;
            p[(k + 1) % 3] = side * (2.f * i / n - 1);
            p[(k + 2) % 3] = 2.f * j / n - 1;
            unsigned a = v.size();
            v.push_back(map.ground(p));
            if (i < n && j < n)
              ix.insert(ix.end(),
                        {a, a + 1, a + n + 1, a + n + 1, a + 1, a + n + 2});
          }
      }
    terrain.kind = -1;
    terrain.upload(v, ix);
    terrain.instances({{mat4(1), vec3(1)}});
    // Move each landmark as a rigid unit when charts reorder the cells.
    vector<vector<mat4>> transforms(count);
    for (size_t i = 0; i < ids.size(); i++) {
      auto id = ids[i];
      const auto up = vec3(0, 1, 0);
      // The ski run is aligned to the local tangent frame in the height field.
      auto q = id == art::ski
                   ? quat(up, map.centers[i]) * inverse(quat(up, original[id]))
                   : quat(original[id], map.centers[i]);
      transforms[id].push_back(mat4_cast(q));
    }
    vector<Instance> items;
    for (auto &m : batches) {
      items.clear();
      for (const auto &[id, b] : m.source)
        for (const auto &t : transforms[id])
          items.push_back({t * b.model, b.color});
      m.instances(items);
    }
    items.clear();
    for (int i = 0; i < 106; i++) {
      float y = 1 - 2 * (i + .5f) / 106, a = i * 2.399963f, r = sqrt(1 - y * y);
      vec3 dir(cos(a) * r, y, sin(a) * r);
      if (map.sample(dir).coast > .018f || (i % 3 == 1 && dir.z < .7))
        continue;
      mat4 m(1);
      m[0][0] = .138f + .049f * sin(i * 8.7f);
      m[3] = vec4(dir * (1.186f + .039f * cos(float(i))), 1);
      items.push_back({m, vec3(1)});
    }
    banks.instances(items);
  }
  void screen() {
    glBindVertexArray(quad);
    glDrawArrays(GL_TRIANGLES, 0, 3);
  }
  void resize(int w, int h) {
    if (w == width && h == height)
      return;
    width = w;
    height = h;
    aa.resize(w, h, hdr);
    background.resize(w, h);
    scene.resize(w, h, true, aa.samples < 2, hdr);
    prepass.resize(w, h, false, true);
    for (int i = 0; i < 3; i++)
      glow[i].resize(w >> (i + 1), h >> (i + 1), true, false, hdr);
    background.bind();
    glDisable(GL_DEPTH_TEST);
    sky.use();
    sky.set("viewport", vec2(w, h));
    screen();
  }
  void draw(bool surfaceOnly = false) {
    auto &c = camera;
    float phase = orbit * circleRadians / 112, co = cos(phase), si = sin(phase);
    float night = 1 - smoothstep(-.6f, .5f, co);
    vec3 sun = normalize(vec3(-5 * co + 4 * si, 7 * co, 4 * co + 5 * si));
    mat4 light = ortho(-1.6f, 1.6f, -1.6f, 1.6f, 1.f, 5.f) *
                 lookAt(sun * 3.f, vec3(0), vec3(0, 1, 0));
    mat3 rotation = mat3_cast(c.rotation);
    mat4 vp = c.proj * c.view;
    auto objects = [&](Program &p, const mat4 &matrix) {
      p.set("vp", matrix);
      p.set("globe", rotation);
      p.set("kind", -1);
      terrain.draw();
      for (auto &m : batches) {
        p.set("kind", m.kind);
        m.draw();
      }
    };
    if (!surfaceOnly) {
      glEnable(GL_DEPTH_TEST);
      depth.use();
      shadow.bind();
      glClear(GL_DEPTH_BUFFER_BIT);
      objects(depth, light);
      prepass.bind();
      glClear(GL_DEPTH_BUFFER_BIT);
      objects(depth, vp);
    }
    scene.bind();
    if (aa.samples >= 2)
      glBindFramebuffer(GL_FRAMEBUFFER, aa.fbo);
    glClear(GL_DEPTH_BUFFER_BIT);
    glDisable(GL_DEPTH_TEST);
    copy.use();
    copy.texture("sky", 0, background.color);
    screen();
    glEnable(GL_BLEND);
    glBlendFunc(GL_ONE, GL_ONE);
    shield.use();
    shield.set("distanceToCenter", c.z);
    shield.set("offAxis", c.shift);
    shield.set("field", vec2(1 / c.proj[0][0], 1 / c.proj[1][1]));
    screen();
    glDisable(GL_BLEND);
    glEnable(GL_DEPTH_TEST);
    material.use();
    material.set("eye", c.z);
    material.set("night", night);
    material.set("lightVP", light);
    material.set("sun", sun);
    material.set("seconds", seconds);
    material.set("focusPoint",
                 selected >= 0 && selected < int(map.centers.size())
                     ? map.centers[selected]
                     : vec3(0));
    material.set("pixel", 1.f / vec2(width, height));
    material.set("inversePerspective", inverse(c.proj));
    material.set("focal", height * c.proj[1][1] * .5f);
    material.texture("grains", 0, grains, GL_TEXTURE_3D);
    material.texture("shadowMap", 1, shadow.depth);
    material.texture("sceneDepth", 2, prepass.depth);
    objects(material, vp);
    glEnable(GL_BLEND);
    glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
    glDepthMask(GL_FALSE);
    cloud.use();
    cloud.set("vp", vp);
    cloud.set("globe", rotation);
    cloud.set("wind", wind);
    banks.draw();
    glDepthMask(GL_TRUE);
    glDisable(GL_BLEND);
    glDisable(GL_DEPTH_TEST);
    aa.resolve(scene);
    blur.use();
    auto *prev = &scene;
    for (auto &g : glow) {
      g.bind();
      blur.set("extract", int(prev == &scene));
      blur.set("stepSize", 1.5f / vec2(prev->w, prev->h));
      blur.texture("image", 0, prev->color);
      screen();
      prev = &g;
    }
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    glViewport(0, 0, width, height);
    finish.use();
    finish.texture("image", 0, scene.color);
    finish.texture("nearGlow", 1, glow[0].color);
    finish.texture("midGlow", 2, glow[1].color);
    finish.texture("farGlow", 3, glow[2].color);
    finish.set("tiltShift", c.tilt);
    finish.set("frameSize", vec2(width, height));
    screen();
  }
};
