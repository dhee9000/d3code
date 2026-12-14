/* The Waveshare ESP32-C6-LCD-1.47 with four buttons soldered on (each to GND, pulled up inside
   the chip), BOOT as Back, and an optional vibration motor. */
#include "waveshare-esp32-c6-lcd-147.h"

#undef GADGET_BOARD_NAME
#define GADGET_BOARD_NAME "waveshare-esp32-c6-lcd-147-buttons"

#undef GADGET_BOARD_HAPTIC
#define GADGET_BOARD_HAPTIC 1
#define GADGET_PIN_HAPTIC 16

#define GADGET_PIN_UP 3
#define GADGET_PIN_DOWN 4
#define GADGET_PIN_OK 5
#define GADGET_PIN_TALK 17

#undef GADGET_BOARD_CONTROL_NAMES
#define GADGET_BOARD_CONTROL_NAMES(X)
#undef GADGET_BOARD_CONTROLS
#define GADGET_BOARD_CONTROLS(X)           \
  X(GADGET_PIN_UP, BUTTON, UP, "Up")       \
  X(GADGET_PIN_DOWN, BUTTON, DOWN, "Down") \
  X(GADGET_PIN_OK, BUTTON, OK, "OK")       \
  X(GADGET_PIN_BOOT, BUTTON, BACK, "Back") \
  X(GADGET_PIN_TALK, BUTTON, TALK, "Talk")
