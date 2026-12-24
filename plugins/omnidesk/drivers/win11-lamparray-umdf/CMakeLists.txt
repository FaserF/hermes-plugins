cmake_minimum_required(VERSION 3.24)
project(gamakay_lamparray LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# 1. Always build the zero-dependency descriptor & Named Pipe IPC verifier
add_executable(lamparray_ipc_selftest selftest.cpp)

# 2. Optional UMDF 2.x Virtual HID Driver DLL (requires Windows 11 WDK headers/libs)
option(BUILD_UMDF_DRIVER "Build gamakay_lamparray.dll UMDF 2.x driver (requires Windows WDK)" OFF)

if(BUILD_UMDF_DRIVER)
    list(APPEND CMAKE_MODULE_PATH "${CMAKE_CURRENT_SOURCE_DIR}/cmake")
    find_path(WDK_UMDF_INCLUDE_DIR NAMES wdf.h
        PATHS "$ENV{WindowsSdkDir}/Include/$ENV{WindowsSDKVersion}/wdf/umdf/2.33"
              "C:/Program Files (x86)/Windows Kits/10/Include/wdf/umdf/2.33"
    )
    if(NOT WDK_UMDF_INCLUDE_DIR)
        message(FATAL_ERROR "Windows WDK UMDF 2.x headers (wdf.h) not found. Install Windows 11 WDK or leave BUILD_UMDF_DRIVER=OFF.")
    endif()

    add_library(gamakay_lamparray SHARED driver.cpp)
    target_include_directories(gamakay_lamparray PRIVATE "${WDK_UMDF_INCLUDE_DIR}")
    target_compile_definitions(gamakay_lamparray PRIVATE UMDF_VERSION_MAJOR=2 UMDF_VERSION_MINOR=33 UMDF_USING_NTSTATUS _UNICODE UNICODE)
endif()
