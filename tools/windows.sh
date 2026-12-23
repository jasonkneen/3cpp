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
# Once cpp/desktop/CMakeLists.txt exists (one build description for Linux
# and Windows), this also configures and builds the real app with it, static
# runtime, to dist-windows-<arch>/3cpp.exe -- not just the header-only probe.
# ANGLE for GLES3 (x64 only; no clangarm64 build exists in MSYS2 as of this
# writing) and its GCC-runtime DLLs ship beside the exe at runtime, never
# linked: see cpp/desktop/compat/egl.hpp. Fetch them once into
# .local/deps/angle-<ver> with:
#   curl -L -o angle.pkg.tar.zst \
#     https://mirror.msys2.org/mingw/mingw64/mingw-w64-x86_64-angleproject-<ver>-any.pkg.tar.zst
#   curl -L -o angle.pkg.tar.zst.sig <same URL>.sig
#   curl -L -o msys2.gpg https://raw.githubusercontent.com/msys2/MSYS2-keyring/master/msys2.gpg
#   gpg --homedir <fresh empty dir> --import msys2.gpg
#   gpg --homedir <that dir> --verify angle.pkg.tar.zst.sig angle.pkg.tar.zst  # expect "Good signature"
#   tar --zstd -xf angle.pkg.tar.zst -C .local/deps/angle-<ver>
# then the same for mingw-w64-x86_64-{libgcc,libstdc++,libwinpthread-git,
# zlib-ng-compat} (same mirror, same keyring) for libgcc_s_seh-1.dll,
# libstdc++-6.dll, libwinpthread-1.dll, zlib1.dll. ANGLE's own LICENSE
# (BSD-3-Clause) ships in the package; copy it in too. SwiftShader is not
# shipped here (ANGLE's default backend is D3D11, confirmed starting under
# Wine with no Vulkan DLL present at all, and libGLESv2.dll's own import
# table names no vulkan-1.dll), so its licence is not staged either.
#
# Point ANGLE_LICENSE/LIBGCC_LICENSE/LIBSTDCXX_LICENSE/LIBWINPTHREAD_LICENSE/
# ZLIB_LICENSE at fetched copies of each (libgcc's and libstdc++'s packages
# each ship two files, COPYING3 + COPYING.RUNTIME -- the Runtime Library
# Exception that makes them safe beside non-GPL code -- concatenate those
# two into one file first) to stage all five licence texts beside the DLLs
# they cover, in dist-windows-<arch>/ itself.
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

if [ -f "$ROOT/cpp/desktop/CMakeLists.txt" ]; then
  BUILD="$ROOT/.local/build-windows-$ARCH"
  cmake -S "$ROOT/cpp/desktop" -B "$BUILD" -G "Unix Makefiles" \
    -DCMAKE_TOOLCHAIN_FILE="$ROOT/tools/windows-toolchain.cmake.in" \
    -DWINDOWS_ARCH="$ARCH" -DWINDOWS_TOOLCHAIN_BIN="$TCBIN" \
    -DCMAKE_EXE_LINKER_FLAGS=-static "$@"
  cmake --build "$BUILD" --target 3cpp -j8
  mkdir -p "$ROOT/dist-windows-$ARCH"
  cp "$ROOT/dist/3cpp.exe" "$ROOT/dist-windows-$ARCH/3cpp.exe"
  cp "$ROOT/dist/host.js" "$ROOT/dist/scene.js" "$ROOT/dist-windows-$ARCH/" 2>/dev/null || true
  [ -d "$ROOT/dist/assets" ] && cp -r "$ROOT/dist/assets" "$ROOT/dist-windows-$ARCH/"
  # 3cpp.exe statically links these three, so their licence texts belong in
  # the folder even though there's no separate DLL for them: SDL3 (Zlib),
  # quickjs-ng (MIT), stb_image (MIT or public domain, the author's choice --
  # stb_image.h has no separate LICENSE file, the text lives in the header
  # itself). Point SDL3_LICENSE/QUICKJS_LICENSE/STB_LICENSE at fetched
  # copies, pinned to the same release-3.4.22/v0.18.0/commit this project
  # builds against (see cpp/desktop/CMakeLists.txt).
  [ -n "$SDL3_LICENSE" ] && [ -f "$SDL3_LICENSE" ] && \
    cp "$SDL3_LICENSE" "$ROOT/dist-windows-$ARCH/SDL3-LICENSE.txt"
  [ -n "$QUICKJS_LICENSE" ] && [ -f "$QUICKJS_LICENSE" ] && \
    cp "$QUICKJS_LICENSE" "$ROOT/dist-windows-$ARCH/quickjs-ng-LICENSE.txt"
  [ -n "$STB_LICENSE" ] && [ -f "$STB_LICENSE" ] && \
    cp "$STB_LICENSE" "$ROOT/dist-windows-$ARCH/stb_image-LICENSE.txt"
  if [ "$ARCH" = "x86_64" ] && [ -n "$ANGLE_DIR" ]; then
    MISSING=0
    for dll in libEGL.dll libGLESv2.dll libgcc_s_seh-1.dll libstdc++-6.dll libwinpthread-1.dll zlib1.dll; do
      cp "$ANGLE_DIR/mingw64/bin/$dll" "$ROOT/dist-windows-$ARCH/" 2>/dev/null || MISSING=1
    done
    [ "$MISSING" = 1 ] && \
      echo "ANGLE_DIR set but not all its DLLs were found there; see this script's header to fetch them" >&2
    # Licences beside the DLLs they cover, in the packaged folder itself --
    # not the repo root, since the repo contains none of these binaries.
    # ANGLE's own (BSD-3-Clause) ships in its package. SwiftShader is not
    # shipped (see this script's header), so its licence is not staged.
    [ -n "$ANGLE_LICENSE" ] && [ -f "$ANGLE_LICENSE" ] && \
      cp "$ANGLE_LICENSE" "$ROOT/dist-windows-$ARCH/ANGLE-LICENSE.txt"
    # The four GCC-runtime DLLs staged above each carry their own licence
    # (GPL-3.0-or-later WITH GCC-exception-3.1 for libgcc/libstdc++ -- the
    # Runtime Library Exception, why non-GPL code can ship beside them; MIT
    # AND BSD-3-Clause-Clear for libwinpthread; Zlib for zlib1.dll), fetched
    # from the same MSYS2 packages as the DLLs; see this script's header.
    [ -n "$LIBGCC_LICENSE" ] && [ -f "$LIBGCC_LICENSE" ] && \
      cp "$LIBGCC_LICENSE" "$ROOT/dist-windows-$ARCH/libgcc-LICENSE.txt"
    [ -n "$LIBSTDCXX_LICENSE" ] && [ -f "$LIBSTDCXX_LICENSE" ] && \
      cp "$LIBSTDCXX_LICENSE" "$ROOT/dist-windows-$ARCH/libstdc++-LICENSE.txt"
    [ -n "$LIBWINPTHREAD_LICENSE" ] && [ -f "$LIBWINPTHREAD_LICENSE" ] && \
      cp "$LIBWINPTHREAD_LICENSE" "$ROOT/dist-windows-$ARCH/libwinpthread-LICENSE.txt"
    [ -n "$ZLIB_LICENSE" ] && [ -f "$ZLIB_LICENSE" ] && \
      cp "$ZLIB_LICENSE" "$ROOT/dist-windows-$ARCH/zlib-LICENSE.txt"
    # The committed README/batch files for whoever this folder is zipped up
    # for: demo.bat/parity.bat set SDL_OPENGL_ES_DRIVER=1 so SDL actually
    # picks ANGLE over a driver's own (less consistent) GLES3 path -- see
    # cpp/desktop/main.cpp's history for why that hint isn't set in main.cpp
    # itself yet.
    cp "$ROOT/tools/windows-README.txt" "$ROOT/dist-windows-$ARCH/README.txt"
    cp "$ROOT/tools/windows-demo.bat" "$ROOT/dist-windows-$ARCH/demo.bat"
    cp "$ROOT/tools/windows-parity.bat" "$ROOT/dist-windows-$ARCH/parity.bat"
  elif [ "$ARCH" = "x86_64" ]; then
    echo "note: set ANGLE_DIR to a fetched+verified ANGLE unpack to also stage GLES3 DLLs" >&2
  else
    echo "note: no ANGLE build exists for $ARCH in MSYS2; $ARCH stays compile-only for GLES3" >&2
  fi
  echo "built $ROOT/dist-windows-$ARCH/3cpp.exe"
fi
