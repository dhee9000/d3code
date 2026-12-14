#ifndef GADGET_BOARD_H
#define GADGET_BOARD_H

/* Turns the macros of a file in firmware/boards/ into a `gadget_board_t`. Include the board
   file first, then: GADGET_BOARD_DEFINE(my_board); */

#include "gadget/hal.h"

#ifndef GADGET_BOARD_NAME
#error "Include a file from firmware/boards/ before gadget/board.h"
#endif

/* A board with no display says only GADGET_BOARD_DISPLAY 0. */
#if !GADGET_BOARD_DISPLAY
#define GADGET_BOARD_DISPLAY_W 0
#define GADGET_BOARD_DISPLAY_H 0
#define GADGET_BOARD_DISPLAY_ROUND 0
#define GADGET_BOARD_DISPLAY_COLOR 0
#define GADGET_BOARD_DISPLAY_TOUCH 0
#define GADGET_BOARD_LAYOUT NONE
#endif

#ifndef GADGET_BOARD_BUZZER
#define GADGET_BOARD_BUZZER 0
#endif

/* X(control, name): what each button or dial is called. A board that leaves this out has its
   controls named after what they do. */
#ifndef GADGET_BOARD_CONTROL_NAMES
#define GADGET_BOARD_CONTROL_NAMES(X)
#endif

#define GADGET_BOARD_CONTROL_NAME_(control, name) {(uint8_t)(control), name},
#define GADGET_BOARD_CONTROL_ROW_(control, kind, input, label) \
  {(uint8_t)(control), GADGET_CONTROL_##kind, GADGET_IN_##input, label},
#define GADGET_BOARD_CONTROL_BIT_(control, kind, input, label) | GADGET_INPUT_BIT(GADGET_IN_##input)
#define GADGET_BOARD_LAYOUT_(layout) GADGET_BOARD_LAYOUT__(layout)
#define GADGET_BOARD_LAYOUT__(layout) GADGET_LAYOUT_##layout

#define GADGET_BOARD_DEFINE(symbol)                                                              \
  static const gadget_control_map_t symbol##_controls[] = {                                      \
      GADGET_BOARD_CONTROLS(GADGET_BOARD_CONTROL_ROW_){0, 0, 0, NULL}};                          \
  static const gadget_control_name_t symbol##_names[] = {                                        \
      GADGET_BOARD_CONTROL_NAMES(GADGET_BOARD_CONTROL_NAME_){0, NULL}};                          \
  const gadget_board_t symbol = {                                                                \
      .name = GADGET_BOARD_NAME,                                                                 \
      .layout =                                                                                  \
          GADGET_BOARD_DISPLAY ? GADGET_BOARD_LAYOUT_(GADGET_BOARD_LAYOUT) : GADGET_LAYOUT_NONE, \
      .width = GADGET_BOARD_DISPLAY ? GADGET_BOARD_DISPLAY_W : 0,                                \
      .height = GADGET_BOARD_DISPLAY ? GADGET_BOARD_DISPLAY_H : 0,                               \
      .round = GADGET_BOARD_DISPLAY_ROUND,                                                       \
      .color = GADGET_BOARD_DISPLAY_COLOR,                                                       \
      .touch = GADGET_BOARD_DISPLAY_TOUCH,                                                       \
      .rows = GADGET_BOARD_ROWS,                                                                 \
      .led = GADGET_BOARD_LED,                                                                   \
      .haptic = GADGET_BOARD_HAPTIC,                                                             \
      .buzzer = GADGET_BOARD_BUZZER,                                                             \
      .mic = GADGET_BOARD_MIC,                                                                   \
      .speaker = GADGET_BOARD_SPEAKER,                                                           \
      .battery = GADGET_BOARD_BATTERY,                                                           \
      .inputs = (uint16_t)((GADGET_BOARD_DISPLAY_TOUCH ? GADGET_TOUCH_INPUTS : 0)         \
                               GADGET_BOARD_CONTROLS(GADGET_BOARD_CONTROL_BIT_)),                \
      .controls = symbol##_controls,                                                             \
      .control_count = (uint8_t)(sizeof(symbol##_controls) / sizeof(symbol##_controls[0]) - 1),  \
      .names = symbol##_names,                                                                   \
      .name_count = (uint8_t)(sizeof(symbol##_names) / sizeof(symbol##_names[0]) - 1),           \
      .multi_ms = GADGET_DOUBLE_TAP_MS,                                                          \
      .hold_ms = GADGET_LONG_PRESS_MS,                                                           \
      .debounce_ms = GADGET_DEBOUNCE_MS}

#endif
