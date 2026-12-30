cmake_minimum_required(VERSION 3.25)
project(cpp3_renderer LANGUAGES CXX)
include(GNUInstallDirs)
include(CMakePackageConfigHelpers)

add_library(cpp3_renderer STATIC)
add_library(3cpp::renderer ALIAS cpp3_renderer)
set_target_properties(cpp3_renderer PROPERTIES EXPORT_NAME renderer
    POSITION_INDEPENDENT_CODE ON CXX_EXTENSIONS OFF)
target_compile_features(cpp3_renderer PUBLIC cxx_std_20)
target_include_directories(cpp3_renderer PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>
    PRIVATE ../cpp "${CMAKE_CURRENT_BINARY_DIR}")

set(CPP3_UI_SHADER "${CMAKE_CURRENT_SOURCE_DIR}/shaders/effects.glsl" CACHE FILEPATH
    "GLSL implementation of cpp3Effect for user-defined 3cpp UI brushes")
set(shader_header "${CMAKE_CURRENT_BINARY_DIR}/ui_shaders.hpp")
set(shaders "${CMAKE_CURRENT_SOURCE_DIR}/shaders/ui.vert" "${CMAKE_CURRENT_SOURCE_DIR}/shaders/ui.frag")
find_program(CPP3_NODE node REQUIRED NO_CMAKE_FIND_ROOT_PATH)
if(EMSCRIPTEN)
    # Run the same Naga compiler that ships with the full WebGPU renderer, offline.
    set(CPP3_NAGA_WASM "" CACHE FILEPATH "Use an existing 3cpp naga.wasm instead of building it")
    if(CPP3_NAGA_WASM)
        set(naga "${CPP3_NAGA_WASM}")
    else()
        find_program(CPP3_CARGO cargo REQUIRED NO_CMAKE_FIND_ROOT_PATH)
        set(naga_dir "${CMAKE_CURRENT_SOURCE_DIR}/../tools/naga")
        file(GLOB_RECURSE naga_sources CONFIGURE_DEPENDS "${naga_dir}/src/*.rs")
        set(naga "${CMAKE_CURRENT_BINARY_DIR}/naga/wasm32-unknown-unknown/release/glsl_to_wgsl.wasm")
        add_custom_command(OUTPUT "${naga}"
            COMMAND "${CPP3_CARGO}" build --locked --release --lib --target wasm32-unknown-unknown
                --manifest-path "${naga_dir}/Cargo.toml" --target-dir "${CMAKE_CURRENT_BINARY_DIR}/naga"
            DEPENDS "${naga_dir}/Cargo.toml" "${naga_dir}/Cargo.lock"
                ${naga_sources} VERBATIM)
    endif()
    set(translator "${naga}")
    target_sources(cpp3_renderer PRIVATE src/webgpu.cpp)
    target_compile_options(cpp3_renderer PUBLIC --use-port=emdawnwebgpu)
    target_link_options(cpp3_renderer PUBLIC --use-port=emdawnwebgpu)
elseif(APPLE)
    enable_language(OBJCXX)
    find_program(CPP3_GLSLC glslc REQUIRED)
    find_program(CPP3_SPIRV_CROSS spirv-cross REQUIRED)
    set(translator "${CPP3_GLSLC}" "${CPP3_SPIRV_CROSS}")
    target_sources(cpp3_renderer PRIVATE src/metal.mm src/metal_paths.mm)
    set_target_properties(cpp3_renderer PROPERTIES OBJCXX_STANDARD 20 OBJCXX_STANDARD_REQUIRED YES)
    target_compile_options(cpp3_renderer PRIVATE "$<$<COMPILE_LANGUAGE:OBJCXX>:-fobjc-arc>")
    target_link_libraries(cpp3_renderer PUBLIC "-framework Foundation" "-framework Metal")
else()
    message(FATAL_ERROR "3cpp UI rendering currently requires Metal or Emscripten WebGPU")
endif()
add_custom_command(OUTPUT "${shader_header}"
    COMMAND "${CPP3_NODE}" "${CMAKE_CURRENT_SOURCE_DIR}/shaders/compile.mjs"
        "${shader_header}" ${shaders} "${CPP3_UI_SHADER}" ${translator}
    DEPENDS shaders/compile.mjs shaders/wallpaper.glsl ${shaders} "${CPP3_UI_SHADER}" ${translator} VERBATIM)
target_sources(cpp3_renderer PRIVATE "${shader_header}")
install(TARGETS cpp3_renderer EXPORT cpp3RendererTargets ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR})
install(EXPORT cpp3RendererTargets NAMESPACE 3cpp:: FILE 3cppConfig.cmake
    DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/3cpp)
install(DIRECTORY include/3cpp DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})

if(PROJECT_IS_TOP_LEVEL)
    include(CTest)
    if(BUILD_TESTING AND APPLE)
        add_executable(cpp3_renderer_test tests/metal.mm)
        set_target_properties(cpp3_renderer_test PROPERTIES OBJCXX_STANDARD 20)
        target_compile_options(cpp3_renderer_test PRIVATE -fobjc-arc)
        target_link_libraries(cpp3_renderer_test PRIVATE 3cpp::renderer)
        add_test(NAME embedded_metal COMMAND cpp3_renderer_test)
    endif()
endif()
