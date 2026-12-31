# Shared vertex uploads

Measured on 31 December 2026 on an Apple M3 Max. The [fixture](../tests/attribute-streams-scenes.js) draws a plane twice. Each shader declares the same two attributes in a different order. Each attribute has 1,187,500 four-component float entries, or 19,000,000 bytes. A 16 × 16 framebuffer keeps raster work small.

## Before and after

WebGL2 previously sent both arrays on each draw because the two programs disagreed about their slot numbers. [The fix](https://github.com/jasonkneen/3cpp/commit/919478d7) keys the GPU buffer by attribute identity and rebinds it at the location each shader uses.

| WebGL2 | Before, `f9141634` | After, `919478d7` |
| --- | ---: | ---: |
| First frame | 76 MB | 38 MB |
| Each of 12 unchanged frames | 76 MB | 0 B |
| Change one attribute | 76 MB | 19 MB |
| Following unchanged frame | 76 MB | 0 B |
| Median unchanged frame, including readback | 20.15 ms | 4.10 ms |
| Fastest to slowest unchanged frame | 17.70–25.50 ms | 1.30–15.00 ms |

The old path uploaded 19 million redundant floats per unchanged frame. Timings are single-run observations. They include CPU submission, synchronization and readback. This test isolates changes in vertex uploads. Measuring an application's frame rate requires its actual geometry, shaders, resolution and camera.

## Reproduce on current builds

```sh
npm ci
npm run build
npm run bench:attributes
```

Set `WEB_ONLY=1` for the browser-only build and benchmark. Set `THREE_BUILD=/path/to/r187/build` to add a WebGL2 reference in an isolated browser page. The installed engine needs no reference build.

The [benchmark](../tools/benchmark-attributes.mjs) performs the initial draw, one warm-up, 12 unchanged frames, an edit with `needsUpdate = true`, and another unchanged frame. It checks a rendered pixel and the upload sizes, including every unchanged frame. Only the two large custom vertex streams count. Uniforms, indices, ordinary mesh attributes and texture traffic are excluded.

| Engine and backend | Initial | Unchanged | Edit | Next | Measurement |
| --- | ---: | ---: | ---: | ---: | --- |
| 3cpp WebGL2 | 38 MB | 0 B | 19 MB | 0 B | `bufferData` and `bufferSubData` |
| 3cpp WebGPU | 38 MB | 0 B | 19 MB | 0 B | `GPUQueue.writeBuffer` |
| 3cpp Metal | 38 MB | 0 B | 19 MB | 0 B | Bytes submitted to the native C++ attribute function |
| r187 WebGL2 | 38 MB | 0 B | 19 MB | 0 B | `bufferData` and `bufferSubData` |

The three 3cpp backends above were verified at `7154a024`. Metal counts application bytes handed to C++, without a hardware bus counter. Each backend synchronizes differently, so compare timings within a backend. The WebGPU test waits for queue completion and reads the canvas. Native reads the framebuffer and WebGL2 uses a one-pixel readback.
