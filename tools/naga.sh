#!/usr/bin/env bash
# Builds the GLSL to WGSL translator the WebGPU backend loads.
set -eu
mkdir -p dist
cargo build --manifest-path tools/naga/Cargo.toml --release --target wasm32-unknown-unknown --target-dir dist/naga-build
/bin/cp -f dist/naga-build/wasm32-unknown-unknown/release/glsl_to_wgsl.wasm dist/naga.wasm
