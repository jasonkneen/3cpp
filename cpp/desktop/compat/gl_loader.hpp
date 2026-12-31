// The GLES3 entry points cpp/web.cpp calls, resolved at runtime instead of
// linked at build time: Linux has no -dev symlink for libGLESv2 installed,
// and this is the loader the brief suggests, backed by SDL_GL_GetProcAddress
// so the same code finds Mesa/NVIDIA's EGL library on Linux and ANGLE's on
// Windows. Define GL_FUNCTION_LOADER_LIST before #include to use elsewhere.
#pragma once
#include <cstdio>
#include <cstring>
// Indexed blending is optional in GLES 3.0. Keep it out of the list of
// entry points required for startup on older drivers.
#define CPP3_INDEXED_BLEND 1
using BlendToggle = void (GL_APIENTRYP)(GLenum, GLuint);
using BlendEquation = void (GL_APIENTRYP)(GLuint, GLenum, GLenum);
using BlendFactors = void (GL_APIENTRYP)(GLuint, GLenum, GLenum, GLenum, GLenum);
inline BlendToggle enableBlendAt = nullptr, disableBlendAt = nullptr;
inline BlendEquation blendEquationAt = nullptr;
inline BlendFactors blendFactorsAt = nullptr;
#define GL_FUNCTION_LOADER_LIST(F) \
  F(glGetString, PFNGLGETSTRINGPROC)\
  F(glActiveTexture, PFNGLACTIVETEXTUREPROC)\
  F(glAttachShader, PFNGLATTACHSHADERPROC)\
  F(glFlush, PFNGLFLUSHPROC)\
  F(glReadBuffer, PFNGLREADBUFFERPROC)\
  F(glBeginQuery, PFNGLBEGINQUERYPROC)\
  F(glEndQuery, PFNGLENDQUERYPROC)\
  F(glGenQueries, PFNGLGENQUERIESPROC)\
  F(glDeleteQueries, PFNGLDELETEQUERIESPROC)\
  F(glGetQueryObjectuiv, PFNGLGETQUERYOBJECTUIVPROC)\
  F(glBeginTransformFeedback, PFNGLBEGINTRANSFORMFEEDBACKPROC)\
  F(glBindBuffer, PFNGLBINDBUFFERPROC)\
  F(glBindBufferBase, PFNGLBINDBUFFERBASEPROC)\
  F(glBindFramebuffer, PFNGLBINDFRAMEBUFFERPROC)\
  F(glBindRenderbuffer, PFNGLBINDRENDERBUFFERPROC)\
  F(glBindSampler, PFNGLBINDSAMPLERPROC)\
  F(glGenSamplers, PFNGLGENSAMPLERSPROC)\
  F(glDeleteSamplers, PFNGLDELETESAMPLERSPROC)\
  F(glSamplerParameteri, PFNGLSAMPLERPARAMETERIPROC)\
  F(glBindTexture, PFNGLBINDTEXTUREPROC)\
  F(glBindVertexArray, PFNGLBINDVERTEXARRAYPROC)\
  F(glBlendColor, PFNGLBLENDCOLORPROC)\
  F(glBlendEquationSeparate, PFNGLBLENDEQUATIONSEPARATEPROC)\
  F(glStencilFunc, PFNGLSTENCILFUNCPROC)\
  F(glStencilOp, PFNGLSTENCILOPPROC)\
  F(glStencilMask, PFNGLSTENCILMASKPROC)\
  F(glClearStencil, PFNGLCLEARSTENCILPROC)\
  F(glClearDepthf, PFNGLCLEARDEPTHFPROC)\
  F(glPolygonOffset, PFNGLPOLYGONOFFSETPROC)\
  F(glBlendFunc, PFNGLBLENDFUNCPROC)\
  F(glBlitFramebuffer, PFNGLBLITFRAMEBUFFERPROC)\
  F(glBlendFuncSeparate, PFNGLBLENDFUNCSEPARATEPROC)\
  F(glBufferData, PFNGLBUFFERDATAPROC)\
  F(glBufferSubData, PFNGLBUFFERSUBDATAPROC)\
  F(glCheckFramebufferStatus, PFNGLCHECKFRAMEBUFFERSTATUSPROC)\
  F(glClear, PFNGLCLEARPROC)\
  F(glClearColor, PFNGLCLEARCOLORPROC)\
  F(glColorMask, PFNGLCOLORMASKPROC)\
  F(glCompileShader, PFNGLCOMPILESHADERPROC)\
  F(glCopyTexImage2D, PFNGLCOPYTEXIMAGE2DPROC)\
  F(glCopyTexSubImage2D, PFNGLCOPYTEXSUBIMAGE2DPROC)\
  F(glCreateProgram, PFNGLCREATEPROGRAMPROC)\
  F(glCreateShader, PFNGLCREATESHADERPROC)\
  F(glCompressedTexSubImage2D, PFNGLCOMPRESSEDTEXSUBIMAGE2DPROC)\
  F(glCompressedTexSubImage3D, PFNGLCOMPRESSEDTEXSUBIMAGE3DPROC)\
  F(glClearBufferfv, PFNGLCLEARBUFFERFVPROC)\
  F(glDrawBuffers, PFNGLDRAWBUFFERSPROC)\
  F(glFramebufferTextureLayer, PFNGLFRAMEBUFFERTEXTURELAYERPROC)\
  F(glTexStorage2D, PFNGLTEXSTORAGE2DPROC)\
  F(glTexStorage3D, PFNGLTEXSTORAGE3DPROC)\
  F(glTexSubImage2D, PFNGLTEXSUBIMAGE2DPROC)\
  F(glTexSubImage3D, PFNGLTEXSUBIMAGE3DPROC)\
  F(glCullFace, PFNGLCULLFACEPROC)\
  F(glDeleteBuffers, PFNGLDELETEBUFFERSPROC)\
  F(glDeleteFramebuffers, PFNGLDELETEFRAMEBUFFERSPROC)\
  F(glDeleteProgram, PFNGLDELETEPROGRAMPROC)\
  F(glDeleteRenderbuffers, PFNGLDELETERENDERBUFFERSPROC)\
  F(glDeleteShader, PFNGLDELETESHADERPROC)\
  F(glDeleteTextures, PFNGLDELETETEXTURESPROC)\
  F(glDeleteVertexArrays, PFNGLDELETEVERTEXARRAYSPROC)\
  F(glDepthFunc, PFNGLDEPTHFUNCPROC)\
  F(glDepthMask, PFNGLDEPTHMASKPROC)\
  F(glDisable, PFNGLDISABLEPROC)\
  F(glDisableVertexAttribArray, PFNGLDISABLEVERTEXATTRIBARRAYPROC)\
  F(glDrawArrays, PFNGLDRAWARRAYSPROC)\
  F(glDrawArraysInstanced, PFNGLDRAWARRAYSINSTANCEDPROC)\
  F(glDrawElements, PFNGLDRAWELEMENTSPROC)\
  F(glDrawElementsInstanced, PFNGLDRAWELEMENTSINSTANCEDPROC)\
  F(glEnable, PFNGLENABLEPROC)\
  F(glEnableVertexAttribArray, PFNGLENABLEVERTEXATTRIBARRAYPROC)\
  F(glEndTransformFeedback, PFNGLENDTRANSFORMFEEDBACKPROC)\
  F(glFramebufferRenderbuffer, PFNGLFRAMEBUFFERRENDERBUFFERPROC)\
  F(glFramebufferTexture2D, PFNGLFRAMEBUFFERTEXTURE2DPROC)\
  F(glFrontFace, PFNGLFRONTFACEPROC)\
  F(glGenBuffers, PFNGLGENBUFFERSPROC)\
  F(glGenerateMipmap, PFNGLGENERATEMIPMAPPROC)\
  F(glGenFramebuffers, PFNGLGENFRAMEBUFFERSPROC)\
  F(glGenRenderbuffers, PFNGLGENRENDERBUFFERSPROC)\
  F(glGenTextures, PFNGLGENTEXTURESPROC)\
  F(glGenVertexArrays, PFNGLGENVERTEXARRAYSPROC)\
  F(glGetActiveUniform, PFNGLGETACTIVEUNIFORMPROC)\
  F(glGetError, PFNGLGETERRORPROC)\
  F(glGetFramebufferAttachmentParameteriv, PFNGLGETFRAMEBUFFERATTACHMENTPARAMETERIVPROC)\
  F(glGetIntegerv, PFNGLGETINTEGERVPROC)\
  F(glGetInternalformativ, PFNGLGETINTERNALFORMATIVPROC)\
  F(glGetProgramInfoLog, PFNGLGETPROGRAMINFOLOGPROC)\
  F(glGetProgramiv, PFNGLGETPROGRAMIVPROC)\
  F(glGetShaderInfoLog, PFNGLGETSHADERINFOLOGPROC)\
  F(glGetShaderiv, PFNGLGETSHADERIVPROC)\
  F(glGetUniformBlockIndex, PFNGLGETUNIFORMBLOCKINDEXPROC)\
  F(glGetUniformLocation, PFNGLGETUNIFORMLOCATIONPROC)\
  F(glIsEnabled, PFNGLISENABLEDPROC)\
  F(glLinkProgram, PFNGLLINKPROGRAMPROC)\
  F(glPixelStorei, PFNGLPIXELSTOREIPROC)\
  F(glReadPixels, PFNGLREADPIXELSPROC)\
  F(glRenderbufferStorage, PFNGLRENDERBUFFERSTORAGEPROC)\
  F(glRenderbufferStorageMultisample, PFNGLRENDERBUFFERSTORAGEMULTISAMPLEPROC)\
  F(glScissor, PFNGLSCISSORPROC)\
  F(glShaderSource, PFNGLSHADERSOURCEPROC)\
  F(glTexImage2D, PFNGLTEXIMAGE2DPROC)\
  F(glTexImage3D, PFNGLTEXIMAGE3DPROC)\
  F(glTexParameteri, PFNGLTEXPARAMETERIPROC)\
  F(glTransformFeedbackVaryings, PFNGLTRANSFORMFEEDBACKVARYINGSPROC)\
  F(glUniform1f, PFNGLUNIFORM1FPROC)\
  F(glUniform1fv, PFNGLUNIFORM1FVPROC)\
  F(glUniform1i, PFNGLUNIFORM1IPROC)\
  F(glUniform1iv, PFNGLUNIFORM1IVPROC)\
  F(glUniform2iv, PFNGLUNIFORM2IVPROC)\
  F(glUniform3iv, PFNGLUNIFORM3IVPROC)\
  F(glUniform4iv, PFNGLUNIFORM4IVPROC)\
  F(glUniform1uiv, PFNGLUNIFORM1UIVPROC)\
  F(glUniform2uiv, PFNGLUNIFORM2UIVPROC)\
  F(glUniform3uiv, PFNGLUNIFORM3UIVPROC)\
  F(glUniform4uiv, PFNGLUNIFORM4UIVPROC)\
  F(glUniformMatrix2fv, PFNGLUNIFORMMATRIX2FVPROC)\
  F(glUniform2fv, PFNGLUNIFORM2FVPROC)\
  F(glUniform3fv, PFNGLUNIFORM3FVPROC)\
  F(glUniform4fv, PFNGLUNIFORM4FVPROC)\
  F(glUniformBlockBinding, PFNGLUNIFORMBLOCKBINDINGPROC)\
  F(glUniformMatrix3fv, PFNGLUNIFORMMATRIX3FVPROC)\
  F(glUniformMatrix4fv, PFNGLUNIFORMMATRIX4FVPROC)\
  F(glUseProgram, PFNGLUSEPROGRAMPROC)\
  F(glVertexAttrib3f, PFNGLVERTEXATTRIB3FPROC)\
  F(glVertexAttrib4f, PFNGLVERTEXATTRIB4FPROC)\
  F(glVertexAttribDivisor, PFNGLVERTEXATTRIBDIVISORPROC)\
  F(glVertexAttribPointer, PFNGLVERTEXATTRIBPOINTERPROC)\
  F(glDepthRangef, PFNGLDEPTHRANGEFPROC)\
  F(glViewport, PFNGLVIEWPORTPROC)

#define GL_DECLARE(name, type) static type name = nullptr;
GL_FUNCTION_LOADER_LIST(GL_DECLARE)
#undef GL_DECLARE

// Call once a GL context is current, before any gl* call. A null pointer
// here calls through nothing and crashes with no message, so a missing entry
// point is named loudly instead: ANGLE's libGLESv2.dll is expected to export
// all of these by name like Mesa/NVIDIA's libGLESv2.so does, but that is not
// yet proven on Windows.
inline bool loadGLFunctions(void *(*getProcAddress)(const char *)) {
  bool ok = true;
#define GL_LOAD(name, type)                                                  \
  name = (type)getProcAddress(#name);                                       \
  if (!name) {                                                               \
    fprintf(stderr, "GLES3 entry point missing: " #name "\n");              \
    ok = false;                                                              \
  }
  GL_FUNCTION_LOADER_LIST(GL_LOAD)
#undef GL_LOAD
  if (!ok) return false;
  const auto *extensions = (const char *)glGetString(GL_EXTENSIONS);
  const auto *version = (const char *)glGetString(GL_VERSION);
  if (version && std::strstr(version,"OpenGL ES 3.2")) {
    enableBlendAt = (BlendToggle)getProcAddress("glEnablei");
    disableBlendAt = (BlendToggle)getProcAddress("glDisablei");
    blendEquationAt = (BlendEquation)getProcAddress("glBlendEquationSeparatei");
    blendFactorsAt = (BlendFactors)getProcAddress("glBlendFuncSeparatei");
  } else if (extensions && std::strstr(extensions,"GL_OES_draw_buffers_indexed")) {
    enableBlendAt = (BlendToggle)getProcAddress("glEnableiOES");
    disableBlendAt = (BlendToggle)getProcAddress("glDisableiOES");
    blendEquationAt = (BlendEquation)getProcAddress("glBlendEquationSeparateiOES");
    blendFactorsAt = (BlendFactors)getProcAddress("glBlendFuncSeparateiOES");
  } else if (extensions && std::strstr(extensions,"GL_EXT_draw_buffers_indexed")) {
    enableBlendAt = (BlendToggle)getProcAddress("glEnableiEXT");
    disableBlendAt = (BlendToggle)getProcAddress("glDisableiEXT");
    blendEquationAt = (BlendEquation)getProcAddress("glBlendEquationSeparateiEXT");
    blendFactorsAt = (BlendFactors)getProcAddress("glBlendFuncSeparateiEXT");
  }
  return ok;
}
