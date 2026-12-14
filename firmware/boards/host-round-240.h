/* Simulator stand-in for the M5Dial: a 240 px round touch panel in a dial. Up and Down are the
   dial turning and Enter is its press; Backspace and Space stay as Back and Talk. */
#define GADGET_BOARD_NAME "host-round-240"

#define GADGET_BOARD_DISPLAY 1
#define GADGET_BOARD_DISPLAY_W 240
#define GADGET_BOARD_DISPLAY_H 240
#define GADGET_BOARD_DISPLAY_ROUND 1
#define GADGET_BOARD_DISPLAY_COLOR 1
#define GADGET_BOARD_DISPLAY_TOUCH 1
#define GADGET_BOARD_LAYOUT ROUND
#define GADGET_BOARD_ROWS 8

#define GADGET_BOARD_LED 1
#define GADGET_BOARD_HAPTIC 0
#define GADGET_BOARD_BUZZER 1
#define GADGET_BOARD_MIC 0
#define GADGET_BOARD_SPEAKER 0
#define GADGET_BOARD_BATTERY 0

/* X(control, kind, logical input, label) */
#define GADGET_BOARD_CONTROLS(X)            \
  X(HOST_KEY_UP, BUTTON, UP, "Turn")        \
  X(HOST_KEY_DOWN, BUTTON, DOWN, "Turn")    \
  X(HOST_KEY_ENTER, TAP, OK, "Press")       \
  X(HOST_KEY_ENTER, DOUBLE_TAP, BACK, "2x") \
  X(HOST_KEY_ENTER, LONG, APPROVE, "Hold")  \
  X(HOST_KEY_ENTER, LONG, STOP, "Hold")     \
  X(HOST_KEY_BACK, BUTTON, BACK, "Back")    \
  X(HOST_KEY_SPACE, BUTTON, TALK, "Talk")
