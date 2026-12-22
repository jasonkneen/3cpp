// Rewrites the browser's shaders into Vulkan's GLSL, which naga then turns into
// WGSL for WebGPU.
#pragma once
#include "loose.hpp"
#include <cctype>
#include <cstdlib>
#include <cstring>
#include <map>

struct Binding {
  std::string name, type; // A type such as sampler2D.
  Form shape;
  // Each texture is followed by its sampler. They come after the draw, light
  // and loose blocks.
  unsigned at;
};
struct Interface {
  std::vector<Binding> samplers;
  std::vector<Member> members;
  std::string block, flags; // The loose block, and names for its booleans.
  unsigned size = 0;
};
// Reads through shader text one piece at a time.
struct Reader {
  const std::string &text;
  size_t at;
  static bool part(char c) { return std::isalnum((unsigned char)c) || c == '_'; }
  bool gap() {
    const size_t from = at;
    while (at < text.size() && std::isspace((unsigned char)text[at]))
      ++at;
    return at > from;
  }
  std::string word() {
    const size_t from = at;
    while (at < text.size() && part(text[at]))
      ++at;
    return text.substr(from, at - from);
  }
  bool take(const char *what) {
    const size_t size = std::strlen(what);
    if (text.compare(at, size, what))
      return false;
    at += size;
    return true;
  }
};
// Calls `change` wherever a declaration may start: at each line, and after each
// semicolon. It returns whether to replace the text the reader has passed.
template <class F>
static std::string eachStatement(const std::string &text, F change) {
  std::string out;
  size_t kept = 0;
  for (size_t at = 0; at < text.size();) {
    Reader r{text, at};
    std::string made;
    if (change(r, made)) {
      out += text.substr(kept, at - kept) + made;
      kept = at = r.at;
      continue;
    }
    const size_t end = text.find_first_of(";\n", at);
    at = end == std::string::npos ? text.size() : end + 1;
  }
  return out + text.substr(kept);
}
// Calls `change` after each whole word `name`, in the same way.
template <class F>
static std::string eachWord(const std::string &text, const char *name, F change) {
  const size_t size = std::strlen(name);
  std::string out;
  size_t kept = 0;
  for (size_t at = 0; (at = text.find(name, at)) != std::string::npos;) {
    Reader r{text, at + size};
    std::string made;
    if ((at && Reader::part(text[at - 1])) ||
        (r.at < text.size() && Reader::part(text[r.at])) || !change(r, made)) {
      at += size;
      continue;
    }
    out += text.substr(kept, at - kept) + made;
    kept = at = r.at;
  }
  return out + text.substr(kept);
}
static std::string rename(const std::string &text, const char *from,
                          const char *to) {
  return eachWord(text, from, [&](Reader &, std::string &made) {
    made = to;
    return true;
  });
}
static std::string spaces(Reader &r) {
  const size_t from = r.at;
  while (r.at < r.text.size() && (r.text[r.at] == ' ' || r.text[r.at] == '\t'))
    ++r.at;
  return r.text.substr(from, r.at - from);
}
// Reads "uniform type names;", leaving out any precision.
static bool readUniform(Reader &r, std::string &type, std::string &names) {
  spaces(r);
  if (!r.take("uniform") || !r.gap())
    return false;
  type = r.word();
  if (type == "highp" || type == "mediump" || type == "lowp") {
    r.gap();
    type = r.word();
  }
  if (type.empty() || !r.gap())
    return false;
  const size_t end = r.text.find_first_of(";{", r.at);
  if (end == std::string::npos || r.text[end] == '{')
    return false;
  names = r.text.substr(r.at, end - r.at);
  while (!names.empty() && std::isspace((unsigned char)names.back()))
    names.pop_back();
  r.at = end + 1;
  return true;
}
static bool isSampler(const std::string &type) {
  return !type.compare(0, 7, "sampler");
}
// Returns what is wrong, or nothing.
static std::string findInterface(const std::string &vertex,
                                 const std::string &fragment, Interface &all) {
  std::string wrong;
  unsigned end = 0;
  const auto add = [&](const std::string &type, const std::string &item) {
    Reader r{item, 0};
    r.gap();
    const auto name = r.word();
    unsigned count = 0;
    if (r.take("["))
      count = std::atoi(item.c_str() + r.at);
    for (const auto &m : all.members)
      if (m.name == name)
        return;
    const int digit = type.back() - '0';
    const bool vector = !type.compare(0, 3, "vec"),
               matrix = type == "mat3" || type == "mat4",
               flag = type == "bool",
               whole = flag || type == "int" || type == "uint";
    const unsigned rows = vector || matrix ? digit : 1,
                   align = rows > 2 ? 16 : rows * 4,
                   size = matrix ? digit * 16 : rows * 4;
    if (!(vector || matrix || whole || type == "float") || (count && align < 16)) {
      wrong = "Unsupported shader uniform " + name;
      return;
    }
    end = (end + align - 1) / align * align;
    const unsigned stride = (size + 15) / 16 * 16;
    all.members.push_back({name, whole, end, rows, matrix ? digit : 1u,
                           count ? count : 1, 16, stride});
    end += count ? stride * count : size;
    all.block += (flag ? "uint " + name + "_u" : type + " " + name) +
                 (count ? "[" + std::to_string(count) + "]" : "") + ";";
    if (flag)
      all.flags += "#define " + name + " (" + name + "_u!=0u)\n";
  };
  for (const auto *source : {&vertex, &fragment})
    eachStatement(*source, [&](Reader &r, std::string &) {
      std::string type, names;
      if (!readUniform(r, type, names))
        return false;
      if (!isSampler(type)) {
        for (size_t at = 0; at <= names.size();) {
          const size_t comma = std::min(names.find(',', at), names.size());
          add(type, names.substr(at, comma - at));
          at = comma + 1;
        }
        return true;
      }
      if (!std::all_of(names.begin(), names.end(), Reader::part))
        wrong = "Unsupported shader uniform " + names;
      for (const auto &s : all.samplers)
        if (s.name == names)
          return true;
      const auto has = [&](const char *part) {
        return type.find(part) != std::string::npos;
      };
      all.samplers.push_back({names, type,
                              has("Shadow") ? Form::Depth
                              : has("3D")   ? Form::Solid
                              : has("Cube") ? Form::Cube
                                            : Form::Flat,
                              unsigned(3 + 2 * all.samplers.size())});
      return true;
    });
  all.size = std::max(16u, (end + 15) / 16 * 16);
  return wrong;
}
// Rows count downwards in WebGPU. A target is drawn upside down so that its
// texture reads as WebGL's would. gpuFrame holds that sign, then the target's
// height for shaders that ask where they are. When points are drawn as squares
// it ends with the size of a pixel, and with zeros otherwise.
static const char *const frameUniform = "uniform vec4 gpuFrame;\n";
static std::string withFrame(const char *source) {
  std::string text = source;
  return text.insert(text.find('\n') + 1, frameUniform);
}
// A function cannot be given a texture and its sampler as one thing, so each
// such parameter becomes two, and so does what every call gives for it.
static std::string splitSamplers(std::string text) {
  std::map<std::string, std::vector<size_t>> takers;
  std::string names;
  // Passes the type of a sampler parameter, if one comes next.
  const auto kindAt = [](Reader &r) -> std::string {
    r.gap();
    Reader ahead = r;
    auto type = ahead.word();
    while ((type == "in" || type == "lowp" || type == "mediump" ||
            type == "highp") &&
           ahead.gap())
      type = ahead.word();
    if (!isSampler(type) || type.size() < 8 || !ahead.gap())
      return "";
    r.at = ahead.at;
    return type.substr(7);
  };
  // Splits what is between brackets at its commas. The reader ends after it.
  const auto pieces = [](Reader &r) {
    std::vector<std::string> all{""};
    for (int depth = 0; r.at < r.text.size(); ++r.at) {
      const char c = r.text[r.at];
      if (c == ')' && !depth) {
        ++r.at;
        break;
      }
      depth += (c == '(' || c == '[') - (c == ')' || c == ']');
      if (c == ',' && !depth)
        all.emplace_back();
      else
        all.back() += c;
    }
    return all;
  };
  for (const auto *type : {"sampler2D", "sampler3D", "samplerCube"})
    eachWord(text, type, [&](Reader &r, std::string &) {
      // Only a parameter has a name after its type once uniforms are gone.
      const size_t start = r.at;
      const size_t open = r.text.rfind('(', start);
      if (!r.gap() || r.word().empty() || open == std::string::npos)
        return false;
      size_t end = open;
      while (end && std::isspace((unsigned char)r.text[end - 1]))
        --end;
      size_t from = end;
      while (from && Reader::part(r.text[from - 1]))
        --from;
      Reader inside{r.text, open + 1};
      const auto all = pieces(inside);
      auto &at = takers[r.text.substr(from, end - from)];
      at.clear();
      for (size_t i = 0; i < all.size(); ++i) {
        Reader piece{all[i], 0};
        if (const auto kind = kindAt(piece); !kind.empty()) {
          at.push_back(i);
          const auto name = piece.word();
          const auto line = "#define " + name + " sampler";
          if (text.find(line) == std::string::npos &&
              names.find(line) == std::string::npos)
            names += line + kind + "(" + name + "_t," + name + "_s)\n";
        }
      }
      return false;
    });
  for (const auto &[name, at] : takers) {
    // A call may be inside another's brackets, so take one and look again.
    for (size_t next = 0;;) {
      bool changed = false;
      text = eachWord(text, name.c_str(), [&](Reader &r, std::string &made) {
        const size_t start = r.at;
        r.gap();
        if (changed || start < next || !r.take("("))
          return false;
        auto all = pieces(r);
        for (const size_t i : at) {
          if (i >= all.size())
            return false;
          Reader piece{all[i], 0};
          const auto kind = kindAt(piece);
          auto given = piece.word();
          // The name may stand for another.
          const auto line = "\n#define " + given + " ";
          if (const size_t from = text.find(line); from != std::string::npos) {
            Reader other{text, from + line.size()};
            if (const auto name = other.word(); !isSampler(name))
              given = name;
          }
          all[i] = kind.empty() ? given + "_t," + given + "_s"
                                : "texture" + kind + " " + given +
                                      "_t,sampler " + given + "_s";
        }
        made = name + "(";
        for (size_t i = 0; i < all.size(); ++i)
          made += (i ? "," : "") + all[i];
        made += ")";
        changed = true;
        next = start + 1;
        return true;
      });
      if (!changed)
        break;
    }
  }
  return names.empty() ? text : text.insert(text.find('\n') + 1, names);
}
// `varyings` numbers what passes between the stages. The vertex stage goes first.
static std::string toVulkan(std::string text, bool vertex, const Interface &all,
                            std::vector<std::string> &varyings) {
  const auto swap = [&](const std::string &from, const std::string &to) {
    const size_t at = text.find(from);
    if (at != std::string::npos)
      text.replace(at, from.size(), to);
  };
  swap("#version 300 es", "#version 450");
  text = eachWord(text, "precision", [](Reader &r, std::string &) {
    if (!r.gap() || r.word().empty() || !r.gap() || r.word().empty())
      return false;
    r.gap();
    return r.take(";");
  });
  swap("layout(std140) uniform Draw",
       "layout(std140,set=0,binding=0) uniform Draw");
  swap("layout(std140) uniform LocalLights",
       "layout(std140,set=0,binding=1) uniform LocalLights");
  text = eachStatement(text, [&](Reader &r, std::string &made) {
    std::string type, name;
    if (!readUniform(r, type, name))
      return false;
    if (!isSampler(type))
      return true;
    const auto &s =
        *std::find_if(all.samplers.begin(), all.samplers.end(),
                      [&](const Binding &x) { return x.name == name; });
    const bool compare = s.shape == Form::Depth;
    const auto kind = type.substr(7, type.size() - 7 - (compare ? 6 : 0));
    made = "layout(set=0,binding=" + std::to_string(s.at) +
           ") uniform texture" + kind + " " + name + "_t;layout(set=0,binding=" +
           std::to_string(s.at + 1) + ") uniform sampler" +
           (compare ? "Shadow" : "") + " " + name + "_s;\n#define " + name +
           " " + type + "(" + name + "_t," + name + "_s)\n";
    return true;
  });
  text = rename(text, "gl_FragCoord", "glFragCoord()");
  text.insert(
      text.find('\n') + 1,
      "layout(std140,set=0,binding=2) uniform Loose {" + all.block + "};\n" +
          all.flags +
          (vertex ? ""
                  : "vec4 glFragCoord(){vec4 c=gl_FragCoord;return "
                    "vec4(c.x,gpuFrame.x>0.?gpuFrame.y-c.y:c.y,c.zw);}\n"));
  // Varyings pair up by name in WebGL and by number in WebGPU. An array or a
  // matrix has to cross as separate vectors.
  std::string copies;
  text = eachStatement(text, [&](Reader &r, std::string &made) {
    const auto indent = spaces(r);
    std::string flat;
    const size_t from = r.at;
    if (r.take("flat")) {
      r.gap();
      flat = r.text.substr(from, r.at - from);
    }
    const auto way = r.word();
    if (way != (vertex ? "out" : "in") || !r.gap())
      return false;
    auto type = r.word();
    if (type == "lowp" || type == "mediump" || type == "highp") {
      r.gap();
      type = r.word();
    }
    if (type.empty() || !r.gap())
      return false;
    const auto name = r.word();
    r.gap();
    int count = 0;
    std::string size;
    if (r.take("[")) {
      r.gap();
      size = "[" + r.word() + "]";
      count = std::atoi(size.c_str() + 1);
      r.gap();
      if (!r.take("]"))
        return false;
      r.gap();
    }
    if (name.empty() || !r.take(";"))
      return false;
    const bool matrix = !type.compare(0, 3, "mat");
    if (matrix)
      count = type[3] - '0';
    const auto part = matrix ? "vec" + type.substr(3) : type;
    if (count)
      made = type + " " + name + size + ";";
    for (int i = 0; i < std::max(1, count); ++i) {
      const auto each = count ? name + "_" + std::to_string(i) : name;
      auto known = std::find(varyings.begin(), varyings.end(), each);
      if (known == varyings.end())
        known = varyings.insert(known, each);
      made += indent + "layout(location=" +
              std::to_string(known - varyings.begin()) + ") " + flat + way +
              " " + part + " " + each + ";";
      const auto whole = name + "[" + std::to_string(i) + "]";
      if (count)
        copies += (vertex ? each + "=" + whole : whole + "=" + each) + ";";
    }
    return true;
  });
  // naga knows only the shorter way to say this of a parameter.
  text = eachWord(text, "const", [](Reader &r, std::string &made) {
    made = "in";
    return r.gap() && r.word() == "in";
  });
  // Squares take a copy for each point, and count their corners as vertices.
  text = rename(text, "gl_VertexID",
                "(gpuFrame.z>0.?gl_InstanceIndex:gl_VertexIndex)");
  text = rename(text, "gl_InstanceID", "gl_InstanceIndex");
  text = rename(text, "gl_PointSize", "glPointSize");
  if (vertex)
    text.insert(text.find('\n') + 1, "float glPointSize=1.;\n");
  const auto within = std::find(varyings.begin(), varyings.end(), "gl_PointCoord");
  const auto coord =
      "layout(location=" + std::to_string(within - varyings.begin()) + ") ";
  if (text.find("modf") != std::string::npos)
    for (const auto *type : {"float", "vec2", "vec3", "vec4"})
      text.insert(text.find('\n') + 1,
                  std::string(type) + " modf(" + type + " x,out " + type +
                      " whole){whole=trunc(x);return x-whole;}\n");
  text = splitSamplers(text);
  const bool wrap = vertex || !copies.empty();
  if (wrap)
    text = eachWord(text, "void", [](Reader &r, std::string &made) {
      if (!r.gap() || r.word() != "main")
        return false;
      r.at = r.text.find(')', r.at) + 1;
      made = "void glMain()";
      return true;
    });
  if (vertex) {
    // So does a matrix that arrives from a buffer.
    text = eachStatement(text, [](Reader &r, std::string &made) {
      if (!r.take("layout(location="))
        return false;
      const int at = std::atoi(r.word().c_str());
      if (!r.take(") in mat4 "))
        return false;
      const auto name = r.word();
      for (int i = 0; i < 4; ++i)
        made += "layout(location=" + std::to_string(at + i) + ") in vec4 " +
                name + "_" + std::to_string(i) + ";\n";
      made += "#define " + name + " mat4(" + name + "_0," + name + "_1," +
              name + "_2," + name + "_3)\n";
      return r.take(";");
    });
    // Depth runs from zero in WebGPU.
    if (within != varyings.end()) {
      text += "\n" + coord + "out vec2 glPointCoord;";
      copies += "glPointCoord=vec2(.5+.5*corner.x,.5-.5*corner.y);";
    }
    return text +
           "\nvoid main(){glMain();"
           "vec2 corner=vec2(gl_VertexIndex&1,gl_VertexIndex>>1)*2.-1.;"
           "if(gpuFrame.z>0.)gl_Position.xy+="
           "corner*glPointSize*gpuFrame.zw*gl_Position.w;" +
           copies +
           "gl_Position.z=.5*(gl_Position.z+gl_Position.w);"
           "gl_Position.y*=gpuFrame.x;}\n";
  }
  if (within != varyings.end()) {
    text = rename(text, "gl_PointCoord", "glPointCoord");
    text.insert(text.find('\n') + 1, coord + "in vec2 glPointCoord;\n");
  }
  if (wrap)
    text += "\nvoid main(){" + copies + "glMain();}\n";
  text = eachWord(text, "dFdy", [](Reader &r, std::string &made) {
    r.gap();
    made = "-gpuFrame.x*dFdy(";
    return r.take("(");
  });
  // The backdrop of the canvas is stored top row first.
  return eachWord(text, "textureLod", [](Reader &r, std::string &made) {
    if (!r.take("(transmissionMap,"))
      return false;
    const auto at = r.word();
    made = "textureLod(transmissionMap,vec2(" + at + ".x,gpuFrame.x>0.?1.-" +
           at + ".y:" + at + ".y),";
    return !at.empty() && r.take(",");
  });
}

// naga copies a whole constant table into a variable to read one entry. Reads
// the table itself wherever nothing else is done with the copy.
static std::string readTables(std::string wgsl) {
  for (size_t at = 0; (at = wgsl.find("\n    var ", at)) != std::string::npos;) {
    ++at;
    Reader r{wgsl, at};
    r.gap();
    r.word();
    r.gap();
    const auto copy = r.word();
    const size_t end = wgsl.find('\n', at), equals = wgsl.find(" = ", at);
    if (!r.take(": array<") || equals > end)
      continue;
    r.at = equals + 3;
    const auto table = r.word();
    if (!r.take(";") ||
        wgsl.find("\nconst " + table + ": ") == std::string::npos)
      continue;
    const size_t close = wgsl.find("\n}", end);
    bool read = true;
    const auto body = eachWord(
        wgsl.substr(end, close - end), copy.c_str(),
        [&](Reader &use, std::string &made) {
          const size_t line = use.text.rfind('\n', use.at);
          read &= use.text[use.at] == '[' &&
                  !use.text.compare(use.text.find_first_not_of(' ', line + 1),
                                    4, "let ");
          made = table;
          return true;
        });
    if (read)
      wgsl.replace(at, close - at, body.substr(1));
  }
  return wgsl;
}
