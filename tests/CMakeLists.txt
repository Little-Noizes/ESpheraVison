cmake_minimum_required(VERSION 3.15)

# ESpheraVision offline tests for the maths (no ZM-1, camera, Reaper or JUCE).
# Stand-alone project: builds SAF and the plug-in's core, then runs the tests.
#
#   cmake -S tests -B build-tests -G Ninja -DCMAKE_BUILD_TYPE=Release
#   cmake --build build-tests
#   ctest --test-dir build-tests --output-on-failure
#
# Linux needs: sudo apt-get install ninja-build libopenblas-dev liblapacke-dev
# See tests/README.md.
project(esv_tests LANGUAGES C)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE "Release" CACHE STRING "" FORCE)
endif()
if(MSVC)
    set(CMAKE_C_STANDARD 99)
else()
    set(CMAKE_C_STANDARD 11)
endif()
set(CMAKE_C_STANDARD_REQUIRED ON)

get_filename_component(ESV_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/.." ABSOLUTE)
set(ESV_SAF_DIR  "${ESV_ROOT}/SDKs/Spatial_Audio_Framework")
set(ESV_CORE_DIR "${ESV_ROOT}/audio_plugins/_ESpheraVision_/core")

# Same SAF fix as the plug-in build uses (patches/README.md)
list(APPEND CMAKE_MODULE_PATH "${ESV_ROOT}/cmake")
include(EsvPatchSaf)
esv_patch_saf("${ESV_SAF_DIR}")

# SAF framework only: no SAF examples, no SAF unit tests
if(NOT DEFINED SAF_PERFORMANCE_LIB)
    set(SAF_PERFORMANCE_LIB "SAF_USE_OPEN_BLAS_AND_LAPACKE" CACHE STRING "SAF performance library")
endif()
set(SAF_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(SAF_BUILD_TESTS    OFF CACHE BOOL "" FORCE)
add_subdirectory("${ESV_SAF_DIR}" saf)

# The plug-in's core (the same files the plug-in compiles: the four copied from SAF, and
# E-LAB's esv_map_scale.c, which reads the scale of the 0..1 map)
add_library(esv_core STATIC
    ${ESV_CORE_DIR}/esv_powermap.c
    ${ESV_CORE_DIR}/esv_powermap_internal.c
    ${ESV_CORE_DIR}/esv_map_scale.c
)
target_link_libraries(esv_core PUBLIC saf)
if(UNIX)
    target_link_libraries(esv_core PUBLIC m)   # after saf, so the linker resolves SAF's maths calls
endif()
target_include_directories(esv_core PUBLIC
    ${ESV_CORE_DIR}
    ${ESV_SAF_DIR}/examples/include   # _common.h only
)

enable_testing()

foreach(t test_zylia_bands test_grid_stats test_orientation test_map_scale test_background_limit)
    add_executable(${t} ${CMAKE_CURRENT_SOURCE_DIR}/${t}.c)
    target_link_libraries(${t} PRIVATE esv_core)
    add_test(NAME ${t} COMMAND ${t})
endforeach()

# The map stream to the Quest helper (Phase 6a Step 2). No SAF and no JUCE.
set(ESV_STREAM_DIR "${ESV_ROOT}/audio_plugins/_ESpheraVision_/stream")
add_library(esv_stream STATIC ${ESV_STREAM_DIR}/esv_stream.c)
target_include_directories(esv_stream PUBLIC ${ESV_STREAM_DIR})
if(WIN32)
    target_link_libraries(esv_stream PUBLIC ws2_32)
endif()
add_executable(test_stream ${CMAKE_CURRENT_SOURCE_DIR}/test_stream.c)
target_link_libraries(test_stream PRIVATE esv_stream)
if(UNIX)
    target_link_libraries(test_stream PRIVATE m)
endif()
add_test(NAME test_stream COMMAND test_stream)

# The four core files copied from SAF must still be the SAF "powermap" example, untouched.
# Phase 2a adds a file beside them (esv_map_scale.c) and changes none of them, so this
# still holds. Remove this test in the first phase that changes the maths itself.
add_test(NAME core_unmodified
    COMMAND ${CMAKE_COMMAND}
        -DESV_SAF_DIR=${ESV_SAF_DIR}
        -DESV_CORE_DIR=${ESV_CORE_DIR}
        -P ${CMAKE_CURRENT_SOURCE_DIR}/check_core_unmodified.cmake)
