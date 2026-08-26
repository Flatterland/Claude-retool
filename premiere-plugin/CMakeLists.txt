# EasyColor Premiere Pro plugin.
#
# Two halves, deliberately:
#
#   easycolor_frame  - pixel marshalling, no Adobe SDK, always built and tested
#   easycolor_plugin - the SDK glue, built only when PREMIERE_SDK_DIR is given
#
# So `cmake . && make && ctest` works on any machine and actually verifies the
# part that touches pixels, whether or not the SDK is present.

cmake_minimum_required(VERSION 3.16)
project(easycolor_premiere LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The Rust staticlib carrying the colour pipeline.
set(EASYCOLOR_FFI_LIB "${CMAKE_CURRENT_SOURCE_DIR}/../native/target/release/libeasycolor_ffi.a"
    CACHE FILEPATH "Path to the built easycolor-ffi static library")
set(EASYCOLOR_FFI_INCLUDE "${CMAKE_CURRENT_SOURCE_DIR}/../native/easycolor-ffi/include"
    CACHE PATH "Path to easycolor.h")

if(NOT EXISTS "${EASYCOLOR_FFI_LIB}")
    message(FATAL_ERROR
        "easycolor-ffi not found at ${EASYCOLOR_FFI_LIB}.\n"
        "Build it first:  cargo build --manifest-path ../native/Cargo.toml -p easycolor-ffi --release")
endif()

# --- The SDK-free half -------------------------------------------------------

add_library(easycolor_frame STATIC src/easycolor_frame.cpp)
target_include_directories(easycolor_frame PUBLIC src "${EASYCOLOR_FFI_INCLUDE}")
target_link_libraries(easycolor_frame PUBLIC "${EASYCOLOR_FFI_LIB}")
target_compile_options(easycolor_frame PRIVATE -Wall -Wextra)

if(UNIX AND NOT APPLE)
    target_link_libraries(easycolor_frame PUBLIC pthread dl m)
endif()

enable_testing()
add_executable(test_frame tests/test_frame.cpp)
target_link_libraries(test_frame PRIVATE easycolor_frame)
add_test(NAME frame_marshalling COMMAND test_frame)

# --- The SDK half ------------------------------------------------------------

if(DEFINED PREMIERE_SDK_DIR)
    if(NOT EXISTS "${PREMIERE_SDK_DIR}")
        message(FATAL_ERROR "PREMIERE_SDK_DIR does not exist: ${PREMIERE_SDK_DIR}")
    endif()

    add_library(easycolor_plugin MODULE src/easycolor_premiere.cpp)
    target_compile_definitions(easycolor_plugin PRIVATE EASYCOLOR_HAVE_PREMIERE_SDK=1)
    target_include_directories(easycolor_plugin PRIVATE
        "${PREMIERE_SDK_DIR}/Examples/Headers"
        "${PREMIERE_SDK_DIR}/Examples/Headers/SP"
        "${PREMIERE_SDK_DIR}/Examples/Projects")
    target_link_libraries(easycolor_plugin PRIVATE easycolor_frame)

    # Premiere loads .prm on Windows and .bundle on macOS.
    if(WIN32)
        set_target_properties(easycolor_plugin PROPERTIES
            OUTPUT_NAME "EasyColor" SUFFIX ".prm")
    elseif(APPLE)
        set_target_properties(easycolor_plugin PROPERTIES
            BUNDLE TRUE OUTPUT_NAME "EasyColor" BUNDLE_EXTENSION "bundle")
    endif()
else()
    message(STATUS
        "PREMIERE_SDK_DIR not set - building and testing the SDK-free half only. "
        "Pass -DPREMIERE_SDK_DIR=/path/to/sdk to build the plugin itself.")
endif()
