#pragma once
#include "vulkan.hpp"

// Each WebGPU square has four corners. For indexed geometry, one square
// instance must fetch the vertex named by the index buffer, not the vertex
// numbered by the square itself. Read the existing buffers directly so GPU
// storage attributes and changes to the draw range never need a CPU gather.
static std::string pointInputs(const std::string &source) {
  std::string declarations =
      "layout(std430,set=1,binding=0) readonly buffer PointIndices {uint cpp3Indices[];};\n"
      "layout(std430,set=1,binding=1) readonly buffer PointVertices {float cpp3Vertices[];};\n"
      "uint cpp3PointId,cpp3CopyId;\n";
  // The two halves keep all 32 bits even though Draw stores floats.
  std::string load =
      "uint firstPoint=uint(extra[7].x)+65536u*uint(extra[7].y);"
      "uint pointCount=uint(extra[7].z)+65536u*uint(extra[7].w);"
      "cpp3PointId=cpp3Indices[firstPoint+uint(gl_InstanceIndex)%pointCount];"
      "cpp3CopyId=uint(gl_InstanceIndex)/pointCount;";
  auto text = eachStatement(source, [&](Reader &r, std::string &made) {
    spaces(r);
    if (!r.take("layout(location="))
      return false;
    const unsigned at = std::atoi(r.word().c_str());
    if (!r.take(") in "))
      return false;
    const auto type = r.word();
    if ((type != "float" && type != "vec2" && type != "vec3" && type != "vec4") || !r.gap())
      return false;
    const auto name = r.word();
    if (!r.take(";"))
      return false;
    made = type + " " + name + ";";
    std::string data = "cpp3Vertices", start = "11u*cpp3PointId";
    if (at >= 4) {
      const auto s = std::to_string(at);
      data = "cpp3Attribute" + s;
      declarations += "layout(std430,set=1,binding=" + std::to_string(at - 2) +
          ") readonly buffer PointStream" + s + " {float " + data + "[];};\n";
      // Negative strides select instanced attributes. A constant has stride 0.
      const auto stride = "extra[" + std::to_string(4 + (at - 4) / 4) +
                          "][" + std::to_string(at % 4) + "]";
      start = "pointOffset" + s;
      load += "uint " + start + "=uint(abs(" + stride + "))*(" + stride +
              "<0.?cpp3CopyId:cpp3PointId);";
    }
    load += name + "=" + type + "(";
    const unsigned width = type == "float" ? 1 : type[3] - '0';
    for (unsigned i = 0; i < width; ++i) {
      if (i) load += ",";
      load += data + "[" + start + "+" + std::to_string(i + (at < 4 ? at * 3 : 0)) + "u]";
    }
    load += ");";
    return true;
  });
  text.insert(text.find('\n') + 1, declarations);
  text.insert(text.rfind("glMain();"), load);
  return text;
}
