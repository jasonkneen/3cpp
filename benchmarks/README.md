# 3cpp vs Three.js r188

On 28 December 2026, 3cpp recorded a lower median paired frame time in 15 of 15 WebGPU scenes and 10 of 15 WebGL scenes. The largest WebGL penalty was 0.0571 ms per frame in Glasshouse. These are historical measurements of the benchmark branch at `9f7a43deb21bf3b4cf6e357bc725ee2112bf7670`, separate from the public release.

[Download the 30 comparisons](results.csv) or [inspect all 1,360 paired batches](paired-batches.csv).

## Method

- Apple M3 Max, 128 GB memory, macOS 27.4, Chrome 159.0.8154.113. Both engines ran on the same machine under varying load. The earlier session exceeded the system load cutoff of 40 and was discarded in full before repeating the workloads.
- Each pair compares two batches of the same scene and resolution. The batch time includes waiting for GPU completion. Submission-only timings appear separately. The CSV records which engine went first.
- For each pair, compute `100 × (3cpp time / r188 time − 1)`. The table reports the median of those percentages. Negative means less time for 3cpp. The independent medians of the two engines can give a different ratio.
- The range is the minimum and maximum of the round medians. Where the range crosses zero, the lead changed between rounds. Frame times measure rendering work and do not predict display refresh rate or performance on another device.

| API | Scene | Pixels | Pairs | Paired change | Round range |
| --- | --- | --- | ---: | ---: | ---: |
| WebGPU | 2,000 meshes | 800x600 | 44 | -31.73% | -43.77% to -21.16% |
| WebGPU | 2,000 with shadows | 800x600 | 44 | -44.40% | -52.43% to -41.08% |
| WebGPU | 1,000 materials | 800x600 | 44 | -40.51% | -44.48% to -35.96% |
| WebGPU | 100 with shadows | 800x600 | 44 | -17.93% | -26.37% to -10.61% |
| WebGPU | 500 textured meshes | 800x600 | 44 | -10.74% | -19.62% to -3.38% |
| WebGPU | 500 translucent meshes | 800x600 | 44 | -15.43% | -24.83% to -10.65% |
| WebGPU | 20,000 instances | 800x600 | 44 | -5.99% | -6.23% to -2.23% |
| WebGPU | Skeletal animation | 800x600 | 44 | -3.56% | -8.90% to +6.71% |
| WebGPU | Morph targets | 800x600 | 44 | -11.56% | -11.93% to -7.50% |
| WebGPU | 1,000 sprites | 800x600 | 44 | -15.94% | -18.17% to -12.50% |
| WebGPU | 500 lines | 800x600 | 44 | -44.35% | -45.04% to -42.26% |
| WebGPU | Layer masking | 1920x1080 | 52 | -22.12% | -25.47% to -17.95% |
| WebGPU | MRT mask and blur | 1920x1080 | 52 | -8.25% | -8.50% to -6.79% |
| WebGPU | Stencil clipping | 1920x1080 | 52 | -8.95% | -15.18% to -2.71% |
| WebGPU | Clipping planes | 1920x1080 | 52 | -22.71% | -25.39% to -21.00% |
| WebGL | 2,000 meshes | 800x600 | 44 | -6.56% | -15.27% to -1.75% |
| WebGL | 2,000 with shadows | 800x600 | 44 | -21.54% | -23.45% to -18.56% |
| WebGL | 1,000 materials | 800x600 | 44 | -23.51% | -25.98% to -22.74% |
| WebGL | 100 with shadows | 800x600 | 44 | -5.41% | -9.62% to -2.22% |
| WebGL | 500 textured meshes | 800x600 | 44 | -2.00% | -6.35% to +1.74% |
| WebGL | 500 translucent meshes | 800x600 | 44 | -10.97% | -13.34% to -7.06% |
| WebGL | 20,000 instances | 800x600 | 44 | +4.35% | +3.63% to +8.55% |
| WebGL | Skeletal animation | 800x600 | 44 | -74.66% | -76.78% to -68.62% |
| WebGL | Morph targets | 800x600 | 44 | -12.59% | -20.86% to -4.34% |
| WebGL | 1,000 sprites | 800x600 | 44 | -18.36% | -21.03% to -16.07% |
| WebGL | 500 lines | 800x600 | 44 | -27.05% | -37.72% to -12.01% |
| WebGL | Stencil masking | 1920x1080 | 52 | +1.82% | +1.13% to +4.03% |
| WebGL | Stencil clipping | 1920x1080 | 52 | +2.21% | +0.94% to +3.51% |
| WebGL | Night City | 1920x1080 | 40 | +2.76% | -0.64% to +12.22% |
| WebGL | Glasshouse | 1920x1080 | 40 | +2.40% | -8.34% to +12.06% |
