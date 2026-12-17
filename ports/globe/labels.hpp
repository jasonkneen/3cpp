#pragma once
#include "render.hpp"
#include <ft2build.h>
#include FT_FREETYPE_H

// The desktop overlay rasterizes system font glyphs once. The WebAssembly
// build uses the accessible HTML controls and shares their camera projection.
struct Labels {
  struct Text {
    GLuint tex;
    float width;
  };
  struct Hit {
    vec2 center, half;
    int slot;
  };
  vector<Text> labels;
  vector<Hit> targets;
  Program program;
  void init() {
    FT_Library ft;
    if (FT_Init_FreeType(&ft))
      fail("FreeType initialization failed");
    FT_Face face;
    const char *path = std::getenv("BW_FONT");
    if (!path)
      path =
#ifdef __APPLE__
          "/System/Library/Fonts/Supplemental/Arial Bold.ttf";
#else
          "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
#endif
    if (FT_New_Face(ft, path, 0, &face))
      fail("Set BW_FONT to a TrueType file");
    FT_Set_Pixel_Sizes(face, 0, 28);
    auto add = [&](const char *name) {
      constexpr int height = 56;
      int width = 0;
      for (auto p = name; *p; p++)
        if (!FT_Load_Char(face, *p, FT_LOAD_DEFAULT))
          width += face->glyph->advance.x >> 6;
      width = (width + 7) & ~3;
      vector<unsigned char> pixels(width * height);
      int x = 2;
      for (auto p = name; *p; p++) {
        if (FT_Load_Char(face, *p, FT_LOAD_RENDER))
          continue;
        const auto glyph = face->glyph;
        auto b = glyph->bitmap;
        for (int j = 0; j < int(b.rows); j++)
          for (int i = 0; i < int(b.width); i++) {
            int u = x + i + glyph->bitmap_left, v = 37 + j - glyph->bitmap_top;
            if (u >= 0 && v >= 0 && u < width && v < height)
              pixels[v * width + u] = b.buffer[j * b.pitch + i];
          }
        x += glyph->advance.x >> 6;
      }
      GLuint tex;
      glGenTextures(1, &tex);
      glBindTexture(GL_TEXTURE_2D, tex);
      glTexImage2D(GL_TEXTURE_2D, 0, GL_R8, width, height, 0, GL_RED,
                   GL_UNSIGNED_BYTE, pixels.data());
      glGenerateMipmap(GL_TEXTURE_2D);
      labels.push_back({tex, width * .5f});
    };
    for (auto name : art::names)
      add(name);
    add("BATTLEWORLD");
    add("Drag to rotate     Scroll to zoom     R to reset");
    add("Open world panel in browser");
    FT_Done_Face(face);
    FT_Done_FreeType(ft);
    program.create(R"(
    uniform vec2 center,size,screen;
    out vec2 local;
    void main(){
     vec2 p=vec2(gl_VertexID==1||gl_VertexID==3?1.:-1.,gl_VertexID>1?1.:-1.);
     local=p*size;
     gl_Position=vec4(((center+local)/screen*2.-1.)*vec2(1.,-1.),0.,1.);
    })",
                   R"(
    in vec2 local;
    uniform vec2 size;
    uniform vec3 accent;
    uniform float opacity;
    uniform sampler2D label;
    void main(){
     float d=length(vec2(max(0.,abs(local.x)-size.x+size.y),local.y))-size.y;
     vec2 uv=local/(size*2.-vec2(34.,8.))+.5;
     vec3 bg=mix(vec3(.035,.056,.132),accent,smoothstep(-2.,-.65,d)*.88);
     float text=texture(label,clamp(uv,0.,1.)).r;
     frag=vec4(mix(bg,vec3(1.,.98,.93),text),opacity*(1.-smoothstep(-1.,0.,d)));
    })");
  }
  int hit(vec2 mouse) const {
    for (auto t : targets)
      if (all(lessThan(abs(mouse - t.center), t.half)))
        return t.slot;
    return -1;
  }
  void draw(const Renderer &game) {
    auto &c = game.camera;
    auto &map = game.map;
    targets.clear();
    program.use();
    glBindVertexArray(game.quad);
    glEnable(GL_BLEND);
    glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
    const vec2 screen(c.width, c.height);
    program.set("screen", screen);
    auto label = [&](int id, int slot, vec2 center, float scale, float opacity,
                     vec3 tint) {
      auto t = labels[id];
      vec2 half = vec2(t.width * .5f + 17, 18) * scale;
      center = clamp(center, half + 6.f, screen - half - 6.f);
      for (auto a : targets)
        if (all(lessThan(abs(a.center - center), a.half + half + 4.f)))
          return;
      targets.push_back({center, half, slot});
      program.texture("label", 0, t.tex);
      program.set("size", half);
      program.set("center", center);
      program.set("opacity", opacity);
      program.set("accent", tint);
      glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
    };
    vec3 gold(1, .8, .4);
    label(count, -1, {108, 40}, 1.25f, 1, gold);
    bool chosen = game.selected >= 0;
    label(count + (chosen ? 2 : 1), chosen ? -2 : -1,
          {screen.x * .5f, screen.y - 35}, 1, .98, gold);
    for (int i = 0; i < int(map.ids.size()); i++) {
      auto center = map.centers[i], p = c.rotation * center;
      float depth = (p.z - 1 / c.z) / (1 - 1 / c.z);
      if (depth < .09f)
        continue;
      int id = map.ids[i];
      float radius = mix(id == 0 ? 1.39f : 1.22f, 1.135f,
                         smoothstep(1.04f, 1.75f, c.zoom));
      vec2 anchor = c.project(center * radius);
      if (any(greaterThan(abs(anchor), vec2(1.03f))))
        continue;
      vec2 xy = screen * (anchor * vec2(.5, -.5) + .5f);
      float lift = mix(min(screen.y * .19f, screen.x * .16f), 32.f,
                       smoothstep(1.04f, 1.75f, c.zoom));
      xy += vec2(tanh(p.x * 4) * lift, -lift * .36f * tanh(p.y * 3) - 25);
      unsigned rgb = art::colors[id % std::size(art::colors)];
      vec3 accent = vec3(rgb >> 16, (rgb >> 8) & 255, rgb & 255) / 255.f;
      label(id, i, xy, .72f + .28f * depth, smoothstep(.06f, .42f, depth),
            game.selected == i ? gold : accent);
    }
    glDisable(GL_BLEND);
  }
};
