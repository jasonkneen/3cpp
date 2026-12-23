3cpp for Windows (x64)
=======================

What this is
-------------
A native Windows build of 3cpp, the project replacing Three.js's whole
runtime with C++. This folder has everything needed to run it: no install,
no other download.

1. See the demo
-----------------
Double-click 3cpp.exe. A window titled "3cpp / GLES3" should open and show
the demo scene. Close the window when you're done.

If nothing appears, or it crashes immediately: that is exactly the useful
information -- see "What to send back" below.

2. Get the parity picture
---------------------------
Open a Command Prompt in this folder and run:

    parity.bat

This renders one frame without a window, writes it to frame.ppm (a simple,
uncompressed image format -- most image viewers can open it, or it can be
converted with any tool that reads PPM), prints a "GLES3 ..." line, and
saves everything printed to result.txt as well, in case the window closes
before you can read it.

3. What to send back
-----------------------
Please send back:
  - frame.ppm (the picture from step 2)
  - result.txt (the console output, including the "GLES3 ..." line and any
    error text, which is useful even if step 2 didn't fully succeed)

That's enough to compare this machine's real GPU output against the
reference picture on other platforms.

Licences
----------
3cpp.exe is this project's own code. It statically links four other
projects' code, and dynamically loads two more (the DLLs beside it) --
those six are not 3cpp's own code, and their licence texts are all
included here:
  SDL3-LICENSE.txt          (statically linked -- Zlib)
  quickjs-ng-LICENSE.txt    (statically linked -- MIT)
  stb_image-LICENSE.txt     (statically linked -- MIT or public domain,
                              the author's choice)
  llvm-mingw-LICENSE.txt    (the compiler's own runtime, statically linked
                              -- Apache-2.0 WITH LLVM-exception)
  mingw-w64-LICENSE.txt     (the Windows C runtime startup code, statically
                              linked -- ZPL-2.1, with parts under Public
                              Domain/MIT/BSD/LGPL as that file explains)
  ANGLE-LICENSE.txt         (libEGL.dll, libGLESv2.dll -- BSD-3-Clause)
  libgcc-LICENSE.txt        (libgcc_s_seh-1.dll -- GPL-3.0-or-later WITH
                              GCC-exception-3.1, the GCC Runtime Library
                              Exception)
  libstdc++-LICENSE.txt     (libstdc++-6.dll -- same as libgcc above)
  libwinpthread-LICENSE.txt (libwinpthread-1.dll -- MIT AND BSD-3-Clause-Clear)
  zlib-LICENSE.txt          (zlib1.dll -- Zlib)
SwiftShader is not shipped in this folder (ANGLE's own D3D11 backend needs
no Vulkan component), so there is no licence file for it here.
