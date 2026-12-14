/* Simulator stand-in for the Waveshare ESP32-S3-Touch-LCD-1.47: host-tall with a touch screen. */
#include "host-tall.h"

#undef GADGET_BOARD_NAME
#define GADGET_BOARD_NAME "host-tall-touch"

#undef GADGET_BOARD_DISPLAY_TOUCH
#define GADGET_BOARD_DISPLAY_TOUCH 1
