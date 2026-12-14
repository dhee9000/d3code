/* Simulator stand-in for the Waveshare ESP32-C6-LCD-1.47: a tall panel and five buttons. */
#define GADGET_BOARD_NAME "host-tall"

#define GADGET_BOARD_DISPLAY 1
#define GADGET_BOARD_DISPLAY_W 172
#define GADGET_BOARD_DISPLAY_H 320
#define GADGET_BOARD_DISPLAY_ROUND 0
#define GADGET_BOARD_DISPLAY_COLOR 1
#define GADGET_BOARD_DISPLAY_TOUCH 0
#define GADGET_BOARD_LAYOUT TALL
#define GADGET_BOARD_ROWS 8

#define GADGET_BOARD_LED 1
#define GADGET_BOARD_HAPTIC 1
#define GADGET_BOARD_MIC 0
#define GADGET_BOARD_SPEAKER 0
#define GADGET_BOARD_BATTERY 1

/* X(control, kind, logical input, label) */
#define GADGET_BOARD_CONTROLS(X)         \
  X(HOST_KEY_UP, BUTTON, UP, "Up")       \
  X(HOST_KEY_DOWN, BUTTON, DOWN, "Down") \
  X(HOST_KEY_ENTER, BUTTON, OK, "OK")    \
  X(HOST_KEY_BACK, BUTTON, BACK, "Back") \
  X(HOST_KEY_SPACE, BUTTON, TALK, "Talk")
