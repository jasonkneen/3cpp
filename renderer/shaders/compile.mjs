// Package identical GLSL for Metal and WebGPU. Only the generated shader strings
// are linked into the app. Neither the translator nor a JS runtime ships on Mac.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const [out, vert, frag, effects, compiler, cross] = process.argv.slice(2);
const naga = cross ? null : (await WebAssembly.instantiate(readFileSync(compiler))).instance.exports;

function shader(path, vertex) {
  const source = Buffer.from(readFileSync(path, 'utf8')
    .replace('#include "wallpaper.glsl"', () => readFileSync(new URL('wallpaper.glsl',import.meta.url), 'utf8'))
    .replace('#include "effects.glsl"', () => readFileSync(effects, 'utf8')));
  if (cross) {
    const stage = vertex ? 'vert' : 'frag';
    const spv = execFileSync(compiler, ['-fshader-stage=' + stage, '-', '-o', '-'], { input: source });
    return execFileSync(cross, ['-', '--msl', '--msl-version', '20300',
      '--msl-decoration-binding'], { input: spv, encoding: 'utf8' });
  }
  const p = naga.reserve(source.length);
  try {
    new Uint8Array(naga.memory.buffer, p, source.length).set(source);
    const success = naga.translate(p, source.length, Number(vertex));
    const text = Buffer.from(naga.memory.buffer, naga.output(), naga.output_length()).toString();
    if (!success) throw new Error(path + '\n' + text);
    return text;
  } finally {
    naga.release(p, source.length);
  }
}

writeFileSync(out, `// Generated from ui.vert and ui.frag
namespace cpp3::ui::shaders {
inline constexpr char vertex[] = R"CPP3(${shader(vert, true)})CPP3";
inline constexpr char fragment[] = R"CPP3(${shader(frag, false)})CPP3";
}
`);
