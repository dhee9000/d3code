/* Simulator stand-in for the Waveshare ESP32-C6-LCD-1.47 as it ships: host-tall with Enter as its
   only button, read the way the board's BOOT button is. */
#include "host-tall.h"

#undef GADGET_BOARD_NAME
#define GADGET_BOARD_NAME "host-one-button"

#undef GADGET_BOARD_HAPTIC
#define GADGET_BOARD_HAPTIC 0
#undef GADGET_BOARD_BATTERY
#define GADGET_BOARD_BATTERY 0

#define GADGET_BOARD_CONTROL_NAMES(X) X(HOST_KEY_ENTER, "Enter")

#undef GADGET_BOARD_CONTROLS
#define GADGET_BOARD_CONTROLS(X)                  \
  X(HOST_KEY_ENTER, TAP, DOWN, "Tap")             \
  X(HOST_KEY_ENTER, DOUBLE_TAP, OK, "2x tap")     \
  X(HOST_KEY_ENTER, TRIPLE_TAP, DECLINE, "3x tap") \
  X(HOST_KEY_ENTER, LONG, APPROVE, "Hold")        \
  X(HOST_KEY_ENTER, LONG, STOP, "Hold")
