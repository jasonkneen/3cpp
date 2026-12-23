#!/bin/sh
# Cross-compile the shared C++ (and, once desktop's build lands, the whole app)
# for Windows x64 and arm64, using a pinned llvm-mingw release. No Windows
# machine is involved: this runs on macOS or aarch64 Linux (the Spark).
#
# Toolchain setup (once), with its checksum verified:
#   mkdir -p .local/win-toolchain && cd .local/win-toolchain
#   curl -L -o llvm-mingw.tar.xz <macos-universal or linux-*.tar.xz from
#     https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215>
#   echo "<sha256 from the release's asset digest>  llvm-mingw.tar.xz" | shasum -a 256 -c -
#   tar xJf llvm-mingw.tar.xz && mv llvm-mingw-* <name>  # any name under win-toolchain/
#
# Prefer the Spark for this (nearly idle; the Mac can be heavily loaded by
# other agents) -- set WINDOWS_TOOLCHAIN_BIN to point straight at its bin/
# dir there, e.g. WINDOWS_TOOLCHAIN_BIN=~/3cpp-port/windows/toolchain/bin.
# Otherwise this looks for the first bin/ it finds under .local/win-toolchain.
#
# Pinned so far (all cross-built and checksum- or commit-verified, x64 and
# arm64, in .local/deps -- not committed, rebuild with this script):
#   llvm-mingw 20261215 (LLVM 23.1.8)      github.com/mstorsjo/llvm-mingw
#   SDL3 3.4.22                            github.com/libsdl-org/SDL
#   quickjs-ng v0.18.0 (d7215b0ad3fc)       github.com/quickjs-ng/quickjs
#   stb_image, stb@21866938dc82            github.com/nothings/stb
# GLES: recommend ANGLE (D3D11 backend) over the driver's own ES profile via
# WGL_EXT_create_context_es2_profile. Native ES on Windows is unreliable on
# Intel (many Intel Windows drivers never shipped the extension at all), which
# is why Chrome/Firefox/Flutter/Qt all ship ANGLE for Windows GLES rather than
# trust the driver. vcpkg has a maintained "angle" port (pinned chromium_7258)
# that builds it against D3D11; building ANGLE itself needs depot_tools/gn/
# ninja and is impractical to cross-compile here -- do it on windows-latest
# in CI (see .github/workflows/windows.yml) or ask desktop for a Windows box.
#
# Usage: tools/windows.sh <x86_64|aarch64> [cmake args...]
set -e
ARCH="${1:-x86_64}"
shift || true
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -n "$WINDOWS_TOOLCHAIN_BIN" ]; then
  TCBIN="$WINDOWS_TOOLCHAIN_BIN"
else
  TCBIN="$(dirname "$(find "$ROOT/.local/win-toolchain" -maxdepth 2 -type d -name bin 2>/dev/null | head -1)")/bin" 2>/dev/null
fi
if [ -z "$TCBIN" ] || [ ! -x "$TCBIN/${ARCH}-w64-mingw32-clang" ]; then
  echo "llvm-mingw not found for $ARCH; see the header of this script (or set WINDOWS_TOOLCHAIN_BIN)" >&2
  exit 1
fi
export PATH="$TCBIN:$PATH"
echo "compiler: $("${ARCH}-w64-mingw32-clang++" --version | head -1)"

# Zero-warning probe build of the shared headers alone (-Wall -Wextra),
# statically linked so it needs no libc++.dll/libunwind.dll from Wine. Run it
# under Wine+box64 (see the report on engine/windows for how that was set up,
# no root or system packages) against tools/windows-ci/outlines.txt: expect
# "1 cases, hash 75d2128f968d93b4".
"${ARCH}-w64-mingw32-clang++" -std=c++20 -Wall -Wextra -ffp-contract=off \
  -I "$ROOT/cpp" -O2 -static -o /tmp/windows-ci-probe-"$ARCH".exe "$ROOT/tools/windows-ci/probe.cpp"
echo "built /tmp/windows-ci-probe-$ARCH.exe"
