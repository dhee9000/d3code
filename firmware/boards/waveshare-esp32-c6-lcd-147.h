/* Waveshare ESP32-C6-LCD-1.47 as it ships: an ESP32-C6 with no PSRAM, a 172x320 ST7789, one
   WS2812 and BOOT as its only button. Units carry 4 MB (FH4) or 8 MB (FH8) of flash; the image
   is laid out for 4 MB and runs on both. */
#define GADGET_BOARD_NAME "waveshare-esp32-c6-lcd-147"

#define GADGET_BOARD_DISPLAY 1
#define GADGET_BOARD_DISPLAY_W 172
#define GADGET_BOARD_DISPLAY_H 320
#define GADGET_BOARD_DISPLAY_ROUND 0
#define GADGET_BOARD_DISPLAY_COLOR 1
#define GADGET_BOARD_DISPLAY_TOUCH 0
#define GADGET_BOARD_LAYOUT TALL
#define GADGET_BOARD_ROWS 8

#define GADGET_BOARD_LED 1
#define GADGET_BOARD_HAPTIC 0
#define GADGET_BOARD_MIC 0
#define GADGET_BOARD_SPEAKER 0
#define GADGET_BOARD_BATTERY 0

/* Pins are from the schematic. GPIO12/13 are the USB Serial/JTAG console; the TF slot is unused. */
#define GADGET_PIN_LCD_MOSI 6
#define GADGET_PIN_LCD_SCLK 7
#define GADGET_PIN_LCD_CS 14
#define GADGET_PIN_LCD_DC 15
#define GADGET_PIN_LCD_RST 21
#define GADGET_PIN_BACKLIGHT 22
#define GADGET_BACKLIGHT_ACTIVE_HIGH 1
#define GADGET_LCD_SPI_HZ (40 * 1000 * 1000)
/* Confirmed on hardware. The 172 columns sit in the middle of the controller's 240. */
#define GADGET_LCD_OFFSET_X 34
#define GADGET_LCD_OFFSET_Y 0
#define GADGET_LCD_INVERT 1
#define GADGET_LCD_BGR 0
/* Built to be held upright with the USB plug at the bottom, and the picture is the right way
   up like that with none of the ST7789's scan bits set. The owner's rotation setting turns it
   from there, clockwise as the picture is seen: 1 lays it on its side (MV | MX, the plug to the
   left as the gadget is then held), 2 stands it on its head (MX | MY) and 3 lays it on the other
   side (MV | MY). On its side the 34 unused columns become rows. Only upright is confirmed on
   hardware; ports/esp-idf/main/display.c works the other three out from it. */

/* Also a strapping pin: it is read at reset, before the port drives it. */
#define GADGET_PIN_LED 8
#define GADGET_LED_MAX_PERCENT 20

#define GADGET_BUTTONS_ACTIVE_LOW 1
#define GADGET_PIN_BOOT 9

#define GADGET_BOARD_CONTROL_NAMES(X) X(GADGET_PIN_BOOT, "BOOT")

/* X(control, kind, logical input, label). A control is the button's GPIO.
   One button: a tap moves on, two open and go back, three decline, and holding approves or
   stops. */
#define GADGET_BOARD_CONTROLS(X)                    \
  X(GADGET_PIN_BOOT, TAP, DOWN, "Tap")              \
  X(GADGET_PIN_BOOT, DOUBLE_TAP, OK, "2x tap")      \
  X(GADGET_PIN_BOOT, TRIPLE_TAP, DECLINE, "3x tap") \
  X(GADGET_PIN_BOOT, LONG, APPROVE, "Hold")         \
  X(GADGET_PIN_BOOT, LONG, STOP, "Hold")
