cmake_minimum_required(VERSION 3.16)

# One project for every ESP board: -DGADGET_BOARD names a file in firmware/boards/ and its
# entry in boards/ here, which picks the chip, the drivers and the sdkconfig defaults.
set(GADGET_BOARD "waveshare-esp32-c6-lcd-147" CACHE STRING "Board to build for")
set(GADGET_DEFINES "" CACHE STRING "Overrides for the board file, such as GADGET_BOARD_HAPTIC=1")
set(gadget_board_file ${CMAKE_CURRENT_LIST_DIR}/boards/${GADGET_BOARD}.cmake)
if(NOT EXISTS ${gadget_board_file})
  file(GLOB known RELATIVE ${CMAKE_CURRENT_LIST_DIR}/boards ${CMAKE_CURRENT_LIST_DIR}/boards/*.cmake)
  list(TRANSFORM known REPLACE "\\.cmake$" "")
  message(FATAL_ERROR "Unknown GADGET_BOARD \"${GADGET_BOARD}\". Known boards: ${known}")
endif()
include(${gadget_board_file})

set(IDF_TARGET ${GADGET_IDF_TARGET})
set(SDKCONFIG_DEFAULTS ${CMAKE_CURRENT_LIST_DIR}/sdkconfig.defaults)
foreach(fragment ${GADGET_SDKCONFIG})
  list(APPEND SDKCONFIG_DEFAULTS ${CMAKE_CURRENT_LIST_DIR}/boards/${fragment})
endforeach()
# Each board keeps its own configuration beside its build, so two boards never share one.
set(SDKCONFIG ${CMAKE_BINARY_DIR}/sdkconfig)
set(PROJECT_VER "0.1.0")
set(COMPONENTS main)

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
idf_build_set_property(DEPENDENCIES_LOCK ${CMAKE_BINARY_DIR}/dependencies.lock)
idf_build_set_property(GADGET_BOARD ${GADGET_BOARD})
idf_build_set_property(GADGET_PANEL "${GADGET_PANEL}")
idf_build_set_property(GADGET_TOUCH "${GADGET_TOUCH}")
idf_build_set_property(GADGET_POWER "${GADGET_POWER}")
idf_build_set_property(GADGET_DRIVERS "${GADGET_DRIVERS}")
idf_build_set_property(GADGET_FONT_OMIT "${GADGET_FONT_OMIT}")
idf_build_set_property(GADGET_DEFINES "${GADGET_DEFINES}")
# LVGL is its own component and has to find main/lv_conf.h.
idf_build_set_property(INCLUDE_DIRECTORIES ${CMAKE_CURRENT_LIST_DIR}/main APPEND)
project(gadget)
