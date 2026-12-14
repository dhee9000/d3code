cmake_minimum_required(VERSION 3.20)
project(gadget_firmware LANGUAGES C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

option(GADGET_BUILD_TESTS "Build the core unit tests" ON)
option(GADGET_WERROR "Treat warnings in the core and the screens as errors" OFF)
option(GADGET_BUILD_HOST "Build the desktop simulator (fetches LVGL, needs SDL2)" ON)

set(GADGET_FONT_OMIT "" CACHE STRING "Font sizes to leave out of the screens: any of 12;16;20;14B;16B;22B")
set(GADGET_FONT_FALLBACK "" CACHE STRING "An lv_font_t the port links for scripts the fonts lack")

add_subdirectory(core)

if(GADGET_BUILD_TESTS)
  enable_testing()
  add_subdirectory(core/tests)
endif()

if(GADGET_BUILD_HOST)
  add_subdirectory(ports/host)
endif()
