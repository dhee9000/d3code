include(FetchContent)

# Sources only: LVGL's own CMake project also builds its demos and examples.
FetchContent_Declare(lvgl
  GIT_REPOSITORY https://github.com/lvgl/lvgl.git
  GIT_TAG v9.3.0
  GIT_SHALLOW TRUE
  SOURCE_SUBDIR does-not-exist
)
FetchContent_MakeAvailable(lvgl)

file(GLOB_RECURSE LVGL_SOURCES ${lvgl_SOURCE_DIR}/src/*.c)
add_library(lvgl STATIC ${LVGL_SOURCES})
target_include_directories(lvgl PUBLIC ${lvgl_SOURCE_DIR} ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(lvgl PUBLIC LV_CONF_INCLUDE_SIMPLE)

gadget_add_ui()

find_package(PkgConfig REQUIRED)
pkg_check_modules(SDL2 REQUIRED IMPORTED_TARGET sdl2)

add_executable(gadget-sim
  main.c
  board_one_button.c
  board_round.c
  board_round_240.c
  board_tall.c
  board_tall_touch.c
  board_wide.c
  demo.c
  hal.c
  net.c
  screen.c
)
target_include_directories(gadget-sim PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/../../boards
  ${CMAKE_CURRENT_SOURCE_DIR}/../../third_party/jsmn
)
target_compile_definitions(gadget-sim PRIVATE
  GADGET_FIXTURES_PATH="${CMAKE_CURRENT_SOURCE_DIR}/../../core/tests/fixtures/frames.json"
)
target_compile_definitions(gadget-sim PRIVATE _POSIX_C_SOURCE=200809L _DARWIN_C_SOURCE _DEFAULT_SOURCE)
target_compile_options(gadget-sim PRIVATE -Wall -Wextra)
target_link_libraries(gadget-sim PRIVATE gadget_ui PkgConfig::SDL2 m)
