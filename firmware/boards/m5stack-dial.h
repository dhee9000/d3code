/* M5Stack Dial: Stamp-S3 (ESP32-S3FN8, 8 MB flash, no PSRAM), a 240x240 round GC9A01 with FT3267
   touch inside a rotary encoder, a press button under the dial, and a passive buzzer.
   Pins are from Espressif's BSP for the board. */
#define GADGET_BOARD_NAME "m5stack-dial"

#define GADGET_BOARD_DISPLAY 1
#define GADGET_BOARD_DISPLAY_W 240
#define GADGET_BOARD_DISPLAY_H 240
#define GADGET_BOARD_DISPLAY_ROUND 1
#define GADGET_BOARD_DISPLAY_COLOR 1
#define GADGET_BOARD_DISPLAY_TOUCH 1
#define GADGET_BOARD_LAYOUT ROUND
#define GADGET_BOARD_ROWS 8

/* The Stamp's WS2812 sits inside the case and may not show; 0 leaves it dark. */
#ifndef GADGET_BOARD_LED
#define GADGET_BOARD_LED 1
#endif
#define GADGET_PIN_LED 21
#define GADGET_LED_MAX_PERCENT 40
#define GADGET_BOARD_HAPTIC 0
#define GADGET_BOARD_BUZZER 1
#define GADGET_PIN_BUZZER 3
#define GADGET_BOARD_MIC 0
#define GADGET_BOARD_SPEAKER 0
#define GADGET_BOARD_BATTERY 0

/* X(gpio, level) driven before anything else: HOLD keeps the board powered from its battery. */
#define GADGET_BOOT_PINS(X) X(46, 1)

#define GADGET_PIN_LCD_MOSI 5
#define GADGET_PIN_LCD_SCLK 6
#define GADGET_PIN_LCD_CS 7
#define GADGET_PIN_LCD_DC 4
#define GADGET_PIN_LCD_RST 8
#define GADGET_PIN_BACKLIGHT 9
#define GADGET_BACKLIGHT_ACTIVE_HIGH 1
#define GADGET_LCD_SPI_HZ (40 * 1000 * 1000)
#define GADGET_LCD_OFFSET_X 0
#define GADGET_LCD_OFFSET_Y 0
#define GADGET_LCD_INVERT 1
#define GADGET_LCD_BGR 1
#define GADGET_LCD_MIRROR_X 1
/* No PSRAM: two strips of 240 x 24 x 2 = 11.5 KB each. */
#define GADGET_LCD_BUFFER_LINES 24

/* The touch controller's reset is the panel's, so the panel has already pulsed it. */
#define GADGET_PIN_I2C_SDA 11
#define GADGET_PIN_I2C_SCL 12
#define GADGET_PIN_TOUCH_INT 14
#define GADGET_TOUCH_SWAP_XY 0
#define GADGET_TOUCH_MIRROR_X 0
#define GADGET_TOUCH_MIRROR_Y 0

/* 64 counts a turn in full quadrature, four to a click of the dial. Swap A and B if turning
   clockwise moves the selection up. */
#define GADGET_PIN_ENCODER_A 41
#define GADGET_PIN_ENCODER_B 40
#define GADGET_ENCODER_COUNTS_PER_DETENT 4

#define GADGET_BUTTONS_ACTIVE_LOW 1
#define GADGET_PIN_DIAL 42

#define GADGET_BOARD_CONTROL_NAMES(X) \
  X(GADGET_PIN_ENCODER_A, "Dial")     \
  X(GADGET_PIN_DIAL, "Press")

/* X(control, kind, logical input, label). Turning moves and scrolls; a press opens, two go back,
   and a hold approves or stops. Declining is the touch button. */
#define GADGET_BOARD_CONTROLS(X)                 \
  X(GADGET_PIN_ENCODER_A, TURN_CW, DOWN, "Turn") \
  X(GADGET_PIN_ENCODER_A, TURN_CCW, UP, "Turn")  \
  X(GADGET_PIN_DIAL, TAP, OK, "Press")           \
  X(GADGET_PIN_DIAL, DOUBLE_TAP, BACK, "2x")     \
  X(GADGET_PIN_DIAL, LONG, APPROVE, "Hold")      \
  X(GADGET_PIN_DIAL, LONG, STOP, "Hold")
