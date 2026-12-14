/* Simulator stand-in for the Waveshare ESP32-S3 round AMOLED: touch, with keys for a handheld. */
#define GADGET_BOARD_NAME "host-round"

#define GADGET_BOARD_DISPLAY 1
#define GADGET_BOARD_DISPLAY_W 466
#define GADGET_BOARD_DISPLAY_H 466
#define GADGET_BOARD_DISPLAY_ROUND 1
#define GADGET_BOARD_DISPLAY_COLOR 1
#define GADGET_BOARD_DISPLAY_TOUCH 1
#define GADGET_BOARD_LAYOUT ROUND
#define GADGET_BOARD_ROWS 8

#define GADGET_BOARD_LED 1
#define GADGET_BOARD_HAPTIC 1
#define GADGET_BOARD_MIC 0
#define GADGET_BOARD_SPEAKER 0
#define GADGET_BOARD_BATTERY 1

/* X(control, kind, logical input, label) */
#define GADGET_BOARD_CONTROLS(X)            \
  X(HOST_KEY_UP, BUTTON, UP, "Up")          \
  X(HOST_KEY_DOWN, BUTTON, DOWN, "Down")    \
  X(HOST_KEY_LEFT, BUTTON, LEFT, "Left")    \
  X(HOST_KEY_RIGHT, BUTTON, RIGHT, "Right") \
  X(HOST_KEY_ENTER, BUTTON, OK, "OK")       \
  X(HOST_KEY_BACK, BUTTON, BACK, "Back")    \
  X(HOST_KEY_SPACE, BUTTON, TALK, "Talk")   \
  X(HOST_KEY_A, BUTTON, APPROVE, "A")       \
  X(HOST_KEY_D, BUTTON, DECLINE, "D")       \
  X(HOST_KEY_S, BUTTON, STOP, "S")
