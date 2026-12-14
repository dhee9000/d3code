/* The Waveshare ESP32-C6-LCD-1.47 lying on its side: 320x172, the USB plug on the left.
   Not yet confirmed on hardware. For the plug on the right, set GADGET_LCD_FLIP to 1. */
#include "waveshare-esp32-c6-lcd-147.h"

#undef GADGET_BOARD_NAME
#define GADGET_BOARD_NAME "waveshare-esp32-c6-lcd-147-wide"

#undef GADGET_BOARD_DISPLAY_W
#undef GADGET_BOARD_DISPLAY_H
#undef GADGET_BOARD_LAYOUT
#define GADGET_BOARD_DISPLAY_W 320
#define GADGET_BOARD_DISPLAY_H 172
#define GADGET_BOARD_LAYOUT WIDE

#define GADGET_LCD_FLIP 0
#define GADGET_LCD_SWAP_XY 1
#define GADGET_LCD_MIRROR_Y 1
/* On its side the panel's unused columns are rows. */
#undef GADGET_LCD_OFFSET_X
#undef GADGET_LCD_OFFSET_Y
#define GADGET_LCD_OFFSET_X 0
#define GADGET_LCD_OFFSET_Y 34
