#ifndef GADGET_APP_H
#define GADGET_APP_H

#include "gadget/behaviors.h"
#include "gadget/hal.h"
#include "gadget/idle.h"
#include "gadget/model.h"
#include "gadget/settings.h"

/* A key held this long is a hold, or for as long as the owner's settings ask if that is longer:
   holding is how approvals are answered, so it is never made quick. */
#define GADGET_HOLD_MS 700
/* An ask must have been on screen this long before a key can answer it. */
#define GADGET_ANSWER_ARM_MS 500
#define GADGET_SILENCE_MS 45000
#define GADGET_HELLO_TIMEOUT_MS 10000
#define GADGET_ACK_TIMEOUT_MS 10000
#define GADGET_BACKOFF_MIN_MS 1000
#define GADGET_BACKOFF_MAX_MS 30000
#define GADGET_UPDATE_RETRY_MS 60000
/* Rows hold their places this long after the last input. */
#define GADGET_INTERACTION_MS 5000
/* The thread list gives way to the idle face this long after the last input, when nothing needs
   the owner. */
#define GADGET_IDLE_AFTER_MS 20000
/* How long the idle face says how to leave it, after the owner plays with it. */
#define GADGET_IDLE_HINT_MS 3000

#define GADGET_URL_SIZE 128
#define GADGET_TOKEN_SIZE 128
#define GADGET_NOTE_SIZE 96
/* The longest frame is a `hello` listing every control and binding. */
#define GADGET_TX_SIZE 1536
/* A hold shows its progress only once it has outlasted a tap. */
#define GADGET_PRESS_GRACE_MS 140
/* How long the screen keeps saying what a press was read as. */
#define GADGET_PRESS_LINGER_MS 900

typedef enum { GADGET_VIEW_BOARD, GADGET_VIEW_DETAIL, GADGET_VIEW_IDLE } gadget_view_t;
typedef enum { GADGET_NOTE_NONE, GADGET_NOTE_OK, GADGET_NOTE_ERROR } gadget_note_kind_t;
typedef enum {
  GADGET_LINK_IDLE,
  GADGET_LINK_STARTING,
  GADGET_LINK_GREETING,
  GADGET_LINK_UP
} gadget_link_t;

typedef enum { GADGET_TONE_PLAIN, GADGET_TONE_GOOD, GADGET_TONE_BAD } gadget_tone_t;

/* What the screen shows of a press while it is being made and just after. */
typedef struct {
  bool visible;
  uint8_t pips;         /* presses counted so far in a double or triple press */
  uint8_t pips_of;      /* how many this button can tell apart; 0 when there is nothing to count */
  uint8_t hold_percent; /* 0 when holding does nothing here; 100 once it has fired */
  uint8_t tone;         /* a gadget_tone_t, for the hold and the label */
  const char *label;    /* what the press was read as, or NULL */
} gadget_press_view_t;

typedef struct {
  gadget_model_t model;
  gadget_behaviors_t behaviors;
  /* `hal.board` is `board` below: the board as built, as the owner's settings have left it. */
  gadget_hal_t hal;
  const gadget_board_t *built;
  gadget_board_t board;
  gadget_control_map_t map[GADGET_MAX_BINDINGS + 1];
  gadget_settings_t settings;
  gadget_controls_t controls;
  gadget_input_queue_t inputs;
  const char *fw;
  /* How this device is given a pairing code, shown on the unpaired screen. */
  const char *pair_hint;

  gadget_view_t view;
  char detail_id[GADGET_THREAD_ID_SIZE];
  /* What the screen says it is showing. Nothing is answered until the UI reports the ask. */
  bool shown;
  char shown_id[GADGET_THREAD_ID_SIZE];
  char shown_request[GADGET_REQUEST_KEY_SIZE];
  uint8_t shown_phase;
  uint64_t shown_ms;
  int16_t scroll; /* detail body offset in steps */
  int16_t scroll_max;

  uint8_t note_kind;
  char note[GADGET_NOTE_SIZE];
  uint64_t note_until_ms;

  char url[GADGET_URL_SIZE];
  char token[GADGET_TOKEN_SIZE];
  gadget_link_t link;
  bool update_required;
  int32_t server_version;
  uint8_t attempt;
  uint64_t retry_at_ms;
  uint64_t link_started_ms;
  uint64_t last_rx_ms;
  int32_t next_command_id;

  struct {
    uint64_t since_ms;
    bool down, held, ignore;
  } keys[GADGET_IN_COUNT];
  const char *press_label;
  uint8_t press_tone;
  bool press_held;
  uint64_t press_label_ms;
  uint64_t interact_until_ms;
  uint64_t last_activity_ms; /* input or fresh attention, for the screen's power */
  uint8_t screen_power;
  bool screen_off; /* the owner turned it off (GADGET_IN_SLEEP); input or fresh attention undoes it
                    */

  int reported_battery;
  int reported_charging;

  /* The server's clock and where the owner is, as of `time_ms` on the local clock. */
  bool has_time;
  int64_t time_unix;
  int32_t time_offset_s;
  uint64_t time_ms;

#if GADGET_HAS_DISPLAY
  gadget_idle_t idle;
  uint64_t idle_hint_until_ms;
  int16_t idle_minute; /* of the day, when the pond last heard the time */
#endif

  char rx[GADGET_MAX_FRAME_BYTES + 1];
  char tx[GADGET_TX_SIZE];
} gadget_app_t;

/* Reads the stored URL, token and settings; with the first two it starts connecting on the first
   tick. The app keeps its own copy of the board, so `app` must stay where it is. */
void gadget_app_init(gadget_app_t *app, const gadget_hal_t *hal, const char *fw);
/* Takes new settings as a `config` from the server does: stores them and applies them now. */
void gadget_app_configure(gadget_app_t *app, const gadget_settings_t *settings);
/* How long a key or a finger must stay down to count as a hold. */
uint32_t gadget_app_hold_ms(const gadget_app_t *app);
/* The press being made, for the screen. */
void gadget_app_press(gadget_app_t *app, gadget_press_view_t *out);
/* A different URL is stored, and any link to the old one is dropped. */
void gadget_app_set_url(gadget_app_t *app, const char *url);
/* Trades a pairing code for a token over HTTP (blocking) and stores it. */
bool gadget_app_pair(gadget_app_t *app, const char *code, const char *name);
/* Forgets the token and everything the server said, as a revoked pairing does. */
void gadget_app_unpair(gadget_app_t *app);
void gadget_app_tick(gadget_app_t *app);

/* The thread on the detail screen, or NULL. */
gadget_row_t *gadget_app_detail_row(gadget_app_t *app);
/* The UI calls this once the detail screen for `row` is drawn, with how far its text scrolls.
   An approval can only be answered for the ask reported here, after it has been up for
   GADGET_ANSWER_ARM_MS and scrolled to its end. A board with no screen never calls it. */
void gadget_app_ask_shown(gadget_app_t *app, const gadget_row_t *row, int scroll_max);
void gadget_app_set_scroll(gadget_app_t *app, int scroll);
/* The owner is using the screen in a way that sends no input: dragging the text, say. */
void gadget_app_active(gadget_app_t *app);
/* Opens a thread the way a touch on its row does. */
void gadget_app_open(gadget_app_t *app, int position);
/* What the controls do right now, as one or two short lines. */
void gadget_app_hint(gadget_app_t *app, char *out, size_t cap);

/* The owner's local time as seconds into the day, or -1 while no server has told it. */
int32_t gadget_app_time_of_day(const gadget_app_t *app);
/* How to get from the idle face to the threads, or nothing when it need not be said. */
void gadget_app_idle_hint(gadget_app_t *app, char *out, size_t cap);
/* Shows the idle face now, if it may be shown at all. For the simulator and tests. */
bool gadget_app_show_idle(gadget_app_t *app);

/* Delay before reconnect number `attempt` (from 0): doubles from 1 s to 30 s, less up to a
   quarter of jitter. */
uint32_t gadget_backoff_ms(unsigned attempt, uint32_t random);

#endif
