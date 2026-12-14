add_library(gadget_core STATIC
  src/app.c
  src/behaviors.c
  src/idle.c
  src/input.c
  src/model.c
  src/protocol.c
  src/settings.c
)
target_include_directories(gadget_core PUBLIC include)
target_include_directories(gadget_core PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../third_party/jsmn)
target_compile_options(gadget_core PRIVATE -Wall -Wextra -Wpedantic -Wshadow)
if(GADGET_WERROR)
  target_compile_options(gadget_core PRIVATE -Werror)
endif()

# The screens need LVGL, which the port provides as a target named `lvgl`. A port for a board
# with no display never calls this, and links no UI.
function(gadget_add_ui)
  add_library(gadget_ui STATIC
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/ui.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/ui_tall.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/ui_round.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/ui_wide.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/ui_idle.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/ui_press.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_clock_64.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_clock_84.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_clock_132.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_font_12.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_font_14.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_font_14b.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_font_16b.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_font_22b.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_font_16.c
    ${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ui/fonts/gadget_font_20.c
  )
  foreach(size ${GADGET_FONT_OMIT})
    target_compile_definitions(gadget_ui PUBLIC GADGET_FONT_${size}=0)
  endforeach()
  if(GADGET_FONT_FALLBACK)
    target_compile_definitions(gadget_ui PUBLIC GADGET_FONT_FALLBACK=${GADGET_FONT_FALLBACK})
  endif()
  target_link_libraries(gadget_ui PUBLIC gadget_core lvgl)
  target_compile_options(gadget_ui PRIVATE -Wall -Wextra -Wshadow)
  if(GADGET_WERROR)
    target_compile_options(gadget_ui PRIVATE -Werror)
  endif()
endfunction()
