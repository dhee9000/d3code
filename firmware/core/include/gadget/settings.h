#ifndef GADGET_SETTINGS_H
#define GADGET_SETTINGS_H

/* How the owner has set this gadget up: which way the picture faces, how bright things are, what
   colour means what, and what each press does. The server keeps it and sends it whole as
   `config`; the gadget keeps the last one so a restart looks the same. */

#include "gadget/hal.h"
#include "gadget/protocol_gen.h"

/* In the order of GADGET_COLOR_NAMES. The first five are the thread phases. */
typedef enum {
  GADGET_COLOR_WORKING,
  GADGET_COLOR_APPROVAL,
  GADGET_COLOR_INPUT,
  GADGET_COLOR_DONE,
  GADGET_COLOR_FAILED,
  GADGET_COLOR_OFFLINE,
  GADGET_COLOR_UNPAIRED,
  GADGET_COLOR_COUNT
} gadget_color_t;

/* In the order of GADGET_LED_SHOW_NAMES and GADGET_LED_PATTERN_NAMES. */
typedef enum { GADGET_LED_OFF, GADGET_LED_ATTENTION, GADGET_LED_ALL } gadget_led_show_t;
typedef enum { GADGET_LED_SOLID, GADGET_LED_BREATHE, GADGET_LED_BLINK } gadget_led_pattern_t;

/* In the order of GADGET_GESTURE_NAMES. */
typedef enum {
  GADGET_GESTURE_TAP,
  GADGET_GESTURE_DOUBLE,
  GADGET_GESTURE_TRIPLE,
  GADGET_GESTURE_HOLD,
  GADGET_GESTURE_CW,
  GADGET_GESTURE_CCW,
  GADGET_GESTURE_COUNT
} gadget_gesture_t;

/* An action is 0 for none, else a gadget_input_t plus one, which is the order of
   GADGET_ACTION_NAMES. */
#define GADGET_ACTION_NONE 0
#define GADGET_ACTION_COUNT (GADGET_IN_COUNT + 1)

typedef struct {
  uint8_t control;
  uint8_t gesture;
  uint8_t action;
} gadget_bind_t;

typedef struct {
  uint8_t rotation; /* quarter turns clockwise from how the board was built to be held */
  uint8_t screen;   /* percent, while awake */
  uint8_t led_brightness;
  uint8_t led_show;
  uint8_t led_pattern;
  uint32_t colors[GADGET_COLOR_COUNT]; /* 0xRRGGBB */
  uint16_t multi_ms, hold_ms, debounce_ms;
  uint8_t bind_count; /* 0 keeps the board's own controls */
  gadget_bind_t binds[GADGET_MAX_BINDINGS];
} gadget_settings_t;

/* Room for a packed settings string, terminator included. */
#define GADGET_SETTINGS_TEXT_SIZE (2 * (34 + 3 * GADGET_MAX_BINDINGS) + 1)

void gadget_settings_defaults(gadget_settings_t *settings);
/* Pulls every number into the contract's limits and drops bindings that name nothing. */
void gadget_settings_clamp(gadget_settings_t *settings);
bool gadget_settings_equal(const gadget_settings_t *a, const gadget_settings_t *b);
/* For storage. Unpacking text written by another version of the layout fails, and the caller
   falls back to the defaults. */
size_t gadget_settings_pack(const gadget_settings_t *settings, char *out, size_t cap);
bool gadget_settings_unpack(gadget_settings_t *settings, const char *text);

typedef struct {
  uint8_t control;
  bool dial;
  const char *name;
} gadget_control_info_t;

/* The board's buttons and dials, each once. Returns how many. */
int gadget_board_controls(const gadget_board_t *built, gadget_control_info_t out[GADGET_MAX_CONTROLS]);
/* The gesture a board's control entry is, as the wire names it. */
gadget_gesture_t gadget_control_gesture(uint8_t kind);

/* The size a w x h panel shows after `rotation` quarter turns. */
void gadget_rotated_size(uint8_t rotation, uint16_t w, uint16_t h, uint16_t *out_w,
                         uint16_t *out_h);

/* The board as the settings leave it: turned (when `can_rotate`), retimed, and with the owner's
   bindings in `map` where they make a usable set. A binding is kept only where its control can
   make the gesture, and approving or stopping only ever sits on a hold. Bindings that leave no
   way to move through the threads or to open one are dropped for the board's own. */
void gadget_settings_board(const gadget_board_t *built, const gadget_settings_t *settings,
                           bool can_rotate, gadget_board_t *out,
                           gadget_control_map_t map[GADGET_MAX_BINDINGS + 1]);

#endif
