#ifndef GADGET_HAL_H
#define GADGET_HAL_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* A single-board build names its board file (-DGADGET_BOARD_FILE="my-board.h") and the code for
   capabilities it lacks compiles out. Without one (the simulator, tests) everything is built
   and the board is chosen at run time. */
#ifdef GADGET_BOARD_FILE
#include GADGET_BOARD_FILE
#define GADGET_HAS_DISPLAY GADGET_BOARD_DISPLAY
#define GADGET_HAS_LED GADGET_BOARD_LED
#define GADGET_HAS_HAPTIC GADGET_BOARD_HAPTIC
#define GADGET_HAS_SPEAKER GADGET_BOARD_SPEAKER
#define GADGET_HAS_BATTERY GADGET_BOARD_BATTERY
#ifdef GADGET_BOARD_BUZZER
#define GADGET_HAS_BUZZER GADGET_BOARD_BUZZER
#else
#define GADGET_HAS_BUZZER 0
#endif
#else
#define GADGET_HAS_DISPLAY 1
#define GADGET_HAS_LED 1
#define GADGET_HAS_HAPTIC 1
#define GADGET_HAS_SPEAKER 1
#define GADGET_HAS_BATTERY 1
#define GADGET_HAS_BUZZER 1
#endif

/* ---- Logical input ---- */

typedef enum {
  GADGET_IN_UP,
  GADGET_IN_DOWN,
  GADGET_IN_LEFT,
  GADGET_IN_RIGHT,
  GADGET_IN_OK,
  GADGET_IN_BACK,
  GADGET_IN_TALK,
  GADGET_IN_APPROVE,
  GADGET_IN_DECLINE,
  GADGET_IN_STOP,
  GADGET_IN_SLEEP, /* turns the screen off; any input turns it back on */
  GADGET_IN_COUNT
} gadget_input_t;

typedef enum { GADGET_EDGE_PRESS, GADGET_EDGE_HOLD, GADGET_EDGE_RELEASE } gadget_edge_t;

typedef struct {
  uint8_t input;
  uint8_t edge;
  /* The gesture that was read as this input (a gadget_control_kind_t), or 0 for anything else. */
  uint8_t gesture;
} gadget_input_event_t;

#define GADGET_INPUT_QUEUE_SIZE 16

/* Every source pushes here. Sources send press and release; the app adds `hold` from the clock.
   Not interrupt safe: push from the loop that ticks the app. */
typedef struct {
  gadget_input_event_t events[GADGET_INPUT_QUEUE_SIZE];
  uint8_t head;
  uint8_t count;
} gadget_input_queue_t;

bool gadget_input_push(gadget_input_queue_t *queue, gadget_input_t input, gadget_edge_t edge);
/* A press and its release, for controls with no held state (a touch button, an encoder detent). */
bool gadget_input_click(gadget_input_queue_t *queue, gadget_input_t input);
/* The same, for a click the gadget read out of a gesture: a tap, a double press, a hold. */
bool gadget_input_gesture(gadget_input_queue_t *queue, gadget_input_t input, uint8_t gesture);
bool gadget_input_pop(gadget_input_queue_t *queue, gadget_input_event_t *out);

/* Something that produces logical input: the board's own controls, a touch layer, and later a
   wireless handheld. The app polls each one every tick. */
typedef struct {
  void *ctx;
  void (*poll)(void *ctx, gadget_input_queue_t *queue, uint64_t now_ms);
} gadget_input_source_t;

/* ---- Board description ---- */

typedef enum {
  GADGET_LAYOUT_NONE,
  GADGET_LAYOUT_TALL,
  GADGET_LAYOUT_ROUND,
  GADGET_LAYOUT_WIDE /* a tall panel on its side */
} gadget_layout_t;

typedef enum {
  GADGET_CONTROL_BUTTON, /* down is press, up is release */
  GADGET_CONTROL_TAP,    /* gestures on one button: each sends a click */
  GADGET_CONTROL_DOUBLE_TAP,
  GADGET_CONTROL_LONG,
  GADGET_CONTROL_TURN_CW, /* one click per encoder detent */
  GADGET_CONTROL_TURN_CCW,
  GADGET_CONTROL_TRIPLE_TAP
} gadget_control_kind_t;

/* `control` is a number the port gives a physical control: a key, a GPIO button, an encoder. */
typedef struct {
  uint8_t control;
  uint8_t kind;
  uint8_t input;
  const char *label;
} gadget_control_map_t;

/* What a physical control is called, for the settings page. */
typedef struct {
  uint8_t control;
  const char *name;
} gadget_control_name_t;

/* A board file describes the board as it was built. The app works from a copy of it that the
   owner's settings can turn on its side, rebind and retime. */
typedef struct {
  const char *name;
  gadget_layout_t layout; /* GADGET_LAYOUT_NONE for a board with no display */
  uint16_t width, height;
  bool round, color, touch;
  uint8_t rows;
  bool led, haptic, buzzer, mic, speaker, battery;
  uint16_t inputs; /* bit per gadget_input_t the owner can produce */
  const gadget_control_map_t *controls;
  uint8_t control_count;
  const gadget_control_name_t *names;
  uint8_t name_count;
  /* How presses are told apart: the longest gap inside a double or triple press, how long a
     hold is, and how long a contact must stay put to count. */
  uint16_t multi_ms, hold_ms, debounce_ms;
  uint8_t revision; /* moves when the controls or their timing change */
} gadget_board_t;

#define GADGET_INPUT_BIT(input) ((uint16_t)(1u << (input)))

/* Touch widgets stand in for the keys a touch board lacks. */
#define GADGET_TOUCH_INPUTS                                                    \
  (GADGET_INPUT_BIT(GADGET_IN_OK) | GADGET_INPUT_BIT(GADGET_IN_BACK) |         \
   GADGET_INPUT_BIT(GADGET_IN_APPROVE) | GADGET_INPUT_BIT(GADGET_IN_DECLINE) | \
   GADGET_INPUT_BIT(GADGET_IN_STOP) | GADGET_INPUT_BIT(GADGET_IN_TALK))

static inline bool gadget_board_has_input(const gadget_board_t *board, gadget_input_t input) {
  return (board->inputs & GADGET_INPUT_BIT(input)) != 0;
}

/* ---- Capabilities. Each is NULL on a board without it. ---- */

typedef struct {
  void *ctx;
  uint64_t (*now_ms)(void *ctx); /* monotonic */
  uint32_t (*random)(void *ctx);
} gadget_clock_hal_t;

/* Small strings by key: "token", "url", "name", "quiet". */
typedef struct {
  void *ctx;
  bool (*get)(void *ctx, const char *key, char *out, size_t cap);
  bool (*set)(void *ctx, const char *key, const char *value); /* NULL value erases */
} gadget_storage_hal_t;

typedef enum {
  GADGET_LINK_NONE,    /* nothing happened */
  GADGET_LINK_OPENED,  /* the socket is up; send `hello` */
  GADGET_LINK_FRAME,   /* one text frame is in the buffer */
  GADGET_LINK_CLOSED,  /* dropped, refused or unreachable */
  GADGET_LINK_REJECTED /* the upgrade answered 401: the token no longer works */
} gadget_link_event_t;

typedef struct {
  void *ctx;
  /* Starts connecting to `url` (http://host:port) + GADGET_SOCKET_PATH with a bearer token.
     The result arrives from `poll` as OPENED, CLOSED or REJECTED. */
  void (*connect)(void *ctx, const char *url, const char *token);
  bool (*send)(void *ctx, const char *text, size_t len);
  /* Never blocks. A FRAME is written to `buf`, terminated, with its length in `len`. */
  gadget_link_event_t (*poll)(void *ctx, char *buf, size_t cap, size_t *len);
  void (*close)(void *ctx);
  /* Blocking JSON POST. Returns the HTTP status, or a negative number when it did not get one.
     The response body is written to `response`, terminated. */
  int (*http_post)(void *ctx, const char *url, const char *path, const char *body, char *response,
                   size_t cap);
} gadget_transport_hal_t;

/* Pixels go through LVGL's display driver; this is only the panel's power. */
typedef struct {
  void *ctx;
  void (*set_brightness)(void *ctx, uint8_t percent);
  void (*set_sleep)(void *ctx, bool asleep);
  /* Turns the picture by quarter turns clockwise from how the board was built to be held, and
     LVGL's resolution and any touch with it. NULL on a panel that cannot turn. */
  void (*set_rotation)(void *ctx, uint8_t quarter_turns);
} gadget_display_hal_t;

typedef struct {
  void *ctx;
  void (*set)(void *ctx, uint8_t r, uint8_t g, uint8_t b);
} gadget_led_hal_t;

typedef struct {
  void *ctx;
  void (*set)(void *ctx, uint8_t strength); /* 0 stops the motor */
} gadget_haptic_hal_t;

/* A piezo with no PCM behind it. It sounds the pulses the motor would buzz. */
typedef struct {
  void *ctx;
  void (*tone)(void *ctx, uint16_t frequency_hz); /* 0 is silence */
} gadget_buzzer_hal_t;

typedef enum {
  GADGET_EARCON_NONE,
  GADGET_EARCON_APPROVAL,
  GADGET_EARCON_INPUT,
  GADGET_EARCON_DONE,
  GADGET_EARCON_FAILED
} gadget_earcon_t;

/* Declared for the audio milestone. Nothing implements `write` or `read` yet. */
typedef struct {
  void *ctx;
  void (*earcon)(void *ctx, gadget_earcon_t earcon);
  size_t (*write)(void *ctx, const int16_t *samples, size_t count, uint32_t rate_hz);
} gadget_audio_out_hal_t;

typedef struct {
  void *ctx;
  bool (*start)(void *ctx, uint32_t rate_hz);
  size_t (*read)(void *ctx, int16_t *samples, size_t capacity);
  void (*stop)(void *ctx);
} gadget_audio_in_hal_t;

typedef struct {
  void *ctx;
  int (*battery_percent)(void *ctx); /* negative when there is no battery */
  bool (*charging)(void *ctx);
  bool (*external)(void *ctx); /* on USB or another supply */
} gadget_power_hal_t;

#define GADGET_MAX_INPUT_SOURCES 4

typedef struct {
  const gadget_board_t *board;
  const gadget_clock_hal_t *clock;         /* required */
  const gadget_storage_hal_t *storage;     /* required */
  const gadget_transport_hal_t *transport; /* required */
  const gadget_display_hal_t *display;
  const gadget_led_hal_t *led;
  const gadget_haptic_hal_t *haptic;
  const gadget_buzzer_hal_t *buzzer;
  const gadget_audio_out_hal_t *audio_out;
  const gadget_audio_in_hal_t *audio_in;
  const gadget_power_hal_t *power;
  const gadget_input_source_t *sources[GADGET_MAX_INPUT_SOURCES];
} gadget_hal_t;

/* ---- Physical controls to logical input, as the board maps them ---- */

#define GADGET_GESTURE_SLOTS 4
/* The board's own timing until the owner's settings say otherwise. */
#define GADGET_LONG_PRESS_MS 600
#define GADGET_DOUBLE_TAP_MS 300
#define GADGET_DEBOUNCE_MS 20
/* A hold that answers or stops never fires sooner than this, whatever the settings say. */
#define GADGET_ANSWER_HOLD_MS 600

/* The press in progress on a gesture button, for the screen to show as it happens. */
typedef struct {
  bool active;        /* a run of presses is open or a button is down */
  bool down;
  bool holds;         /* holding this button does something */
  bool held;          /* and it has been held that long */
  uint8_t control;
  uint8_t taps;       /* presses so far, the one still down included */
  uint8_t max_taps;   /* the most this button can tell apart */
  uint16_t hold_ms;
  uint64_t down_ms;
  uint64_t done_ms;   /* when the run was read, 0 while it is open */
  uint8_t gesture;    /* what it was read as, a gadget_control_kind_t, once done */
} gadget_press_t;

typedef struct {
  const gadget_board_t *board;
  uint8_t revision;
  struct {
    uint8_t control;
    bool used, down, long_sent, has_long;
    uint8_t taps, max_taps;
    uint16_t hold_ms;
    uint64_t changed_at;
  } gesture[GADGET_GESTURE_SLOTS];
  gadget_press_t press;
} gadget_controls_t;

/* `board` may change under the controls (the app's copy does); they follow its `revision`. */
void gadget_controls_init(gadget_controls_t *controls, const gadget_board_t *board);
void gadget_controls_button(gadget_controls_t *controls, gadget_input_queue_t *queue,
                            uint8_t control, bool down, uint64_t now_ms);
/* Positive detents turn clockwise. */
void gadget_controls_turn(gadget_controls_t *controls, gadget_input_queue_t *queue, uint8_t control,
                          int detents);
/* The app calls this every tick for its own controls; a port only for controls it keeps itself. */
void gadget_controls_tick(gadget_controls_t *controls, gadget_input_queue_t *queue,
                          uint64_t now_ms);

#endif
