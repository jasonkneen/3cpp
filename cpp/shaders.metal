#include <metal_stdlib>
using namespace metal;
struct Vertex {
  packed_float3 xyz, normal, rgb;
  packed_float2 uv;
};
struct Draw {
  float4x4 projection, modelView, normalMatrix;
  float4 color, emission, ambient, sun, direction, fog, options;
};
struct Out {
  float4 position [[position]];
  float size [[point_size]];
  float3 n, v, c;
  float2 uv;
};
vertex Out vs(uint i [[vertex_id]], device const Vertex *vertices [[buffer(0)]],
              constant Draw &d [[buffer(1)]]) {
  Vertex a = vertices[i];
  float4 p = d.modelView * float4(a.xyz, 1);
  float4 q = d.projection * p;
  q.z = (q.z + q.w) * .5;
  return {q,
          d.options.w,
          (d.normalMatrix * float4(a.normal, 0)).xyz,
          -p.xyz,
          mix(float3(1), float3(a.rgb), d.sun.w),
          a.uv};
}
fragment float4 fs(Out a [[stage_in]], bool front [[front_facing]],
                   constant Draw &d [[buffer(1)]],
                   texture2d<float> tex [[texture(0)]]) {
  constexpr sampler s(filter::linear, mip_filter::linear,
                      address::clamp_to_edge);
  float4 sample = tex.sample(s, a.uv);
  float3 base = d.color.rgb * a.c * sample.rgb, rgb = base;
  if (d.direction.w > .5) {
    float3 N = normalize(a.n) * (front ? 1.f : -1.f);
    float diffuse = max(dot(N, d.direction.xyz), 0.f);
    float3 H = normalize(normalize(a.v) + d.direction.xyz);
    float spec =
        pow(max(dot(N, H), 0.f), mix(128.f, 3.f, d.emission.w)) * diffuse;
    rgb = base * (d.ambient.rgb + d.sun.rgb * diffuse) *
              (1.f - d.ambient.w * .68f) +
          mix(float3(.04), base, d.ambient.w) * spec * d.sun.rgb +
          d.emission.rgb;
  }
  if (d.options.y > d.fog.w)
    rgb = mix(rgb, d.fog.rgb, smoothstep(d.fog.w, d.options.y, a.v.z));
  if (d.color.a * sample.a < d.options.x)
    discard_fragment();
  rgb = max(rgb, float3(0));
  return float4(mix(12.92f * rgb, 1.055f * pow(rgb, float3(1.f / 2.4f)) - .055f,
                    step(float3(.0031308), rgb)),
                d.color.a * sample.a);
}
