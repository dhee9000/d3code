/* Simulator stand-in for the Waveshare ESP32-C6-LCD-1.47 on its side, with five buttons. */
#include "host-tall.h"

#undef GADGET_BOARD_NAME
#define GADGET_BOARD_NAME "host-wide"

#undef GADGET_BOARD_DISPLAY_W
#undef GADGET_BOARD_DISPLAY_H
#undef GADGET_BOARD_LAYOUT
#define GADGET_BOARD_DISPLAY_W 320
#define GADGET_BOARD_DISPLAY_H 172
#define GADGET_BOARD_LAYOUT WIDE
