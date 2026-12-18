cmake_minimum_required(VERSION 3.28)
project(ThreeCppTreeGen LANGUAGES C CXX)
include(FetchContent)
FetchContent_Declare(treegen
  GIT_REPOSITORY https://github.com/SamG-Coder/treegen-native.git
  GIT_TAG dfaaea67db2bad0f83940de74732bba616b3e582)
FetchContent_MakeAvailable(treegen)
set(CMAKE_CXX_STANDARD 23)
configure_file("${treegen_SOURCE_DIR}/LICENSE" "${CMAKE_BINARY_DIR}/treegen.LICENSE" COPYONLY)
if(EMSCRIPTEN)
  add_executable(grow3cpp "${treegen_SOURCE_DIR}/src/api.cpp")
  target_link_libraries(grow3cpp PRIVATE treegen_core)
  target_compile_options(treegen_core PRIVATE -fwasm-exceptions)
  target_compile_options(grow3cpp PRIVATE -fwasm-exceptions)
  set_target_properties(grow3cpp PROPERTIES OUTPUT_NAME treegen SUFFIX .mjs)
  target_link_options(grow3cpp PRIVATE --no-entry -fwasm-exceptions -sALLOW_MEMORY_GROWTH -sMODULARIZE -sEXPORT_ES6 -sSTACK_SIZE=4194304
    "-sEXPORTED_RUNTIME_METHODS=HEAPU8,stringToNewUTF8,UTF8ToString"
    "-sEXPORTED_FUNCTIONS=_malloc,_free,_tg_set_threads_per_plant,_tg_last_error,_tg_species_count,_tg_species_name,_tg_species_kind,_tg_recipe_create,_tg_recipe_destroy,_tg_recipe_set_number,_tg_recipe_set_text,_tg_grow,_tg_plant_destroy,_tg_plant_part_count,_tg_plant_part")
else()
  add_executable(grow3cpp "${treegen_SOURCE_DIR}/samples/grow.c")
  target_link_libraries(grow3cpp PRIVATE treegen)
endif()
