#ifndef GADGET_MODEL_H
#define GADGET_MODEL_H

#include "gadget/protocol.h"

#ifndef GADGET_CFG_ROWS
#define GADGET_CFG_ROWS GADGET_MAX_ROWS
#endif
/* The wire allows GADGET_ASK_SIZE; a row keeps this much and ends in "..." when cut. */
#ifndef GADGET_CFG_ASK_BYTES
#define GADGET_CFG_ASK_BYTES 512
#endif
/* What the thread is doing. The wire allows GADGET_LINE_SIZE; plain text fits whole in this. */
#ifndef GADGET_CFG_LINE_BYTES
#define GADGET_CFG_LINE_BYTES 160
#endif
#ifndef GADGET_CFG_SUMMARY_BYTES
#define GADGET_CFG_SUMMARY_BYTES 512
#endif
#define GADGET_CFG_PENDING 4
/* Rows the server does not send again this long after `welcome` are gone. */
#define GADGET_SYNC_WINDOW_MS 3000

typedef enum {
  GADGET_CONN_UNPAIRED,
  GADGET_CONN_CONNECTING,
  GADGET_CONN_ONLINE,
  GADGET_CONN_OFFLINE,
  GADGET_CONN_UPDATE /* the server refused this protocol version */
} gadget_conn_t;

typedef struct {
  char id[GADGET_THREAD_ID_SIZE];
  char title[GADGET_TITLE_SIZE];
  char project[GADGET_PROJECT_SIZE];
  char request[GADGET_REQUEST_KEY_SIZE];
  char ask[GADGET_CFG_ASK_BYTES + 1];
  char line[GADGET_CFG_LINE_BYTES + 1];
  int64_t at;
  uint64_t since_ms; /* when it entered this phase, on the local clock */
  uint8_t phase;
  bool used;
  bool stale; /* known before the last `welcome` and not confirmed since */
  bool seen;  /* the owner selected or opened it in this phase */
  bool alert; /* entered a phase worth a buzz; behaviors clears it */
} gadget_row_t;

typedef struct {
  char thread[GADGET_THREAD_ID_SIZE];
  uint64_t sent_ms;
  int32_t id;
  uint8_t command;
  bool used;
} gadget_pending_t;

typedef enum {
  GADGET_SUMMARY_NONE,
  GADGET_SUMMARY_WAITING,
  GADGET_SUMMARY_READY
} gadget_summary_state_t;

typedef struct {
  gadget_row_t rows[GADGET_CFG_ROWS];
  uint8_t order[GADGET_CFG_ROWS]; /* display position -> row slot */
  uint8_t count;
  int8_t selected; /* row slot, so the selection follows a thread through reorders */
  bool hold_order;
  bool order_dirty;
  uint64_t sync_until_ms;

  gadget_conn_t conn;
  bool can_respond, can_stop, can_send;
  bool quiet;
  char name[GADGET_NAME_SIZE];

  gadget_pending_t pending[GADGET_CFG_PENDING];

  uint8_t summary_state;
  char summary_thread[GADGET_THREAD_ID_SIZE];
  char summary_text[GADGET_CFG_SUMMARY_BYTES + 1];

  uint32_t revision; /* bumps on every change a screen would show */
} gadget_model_t;

void gadget_model_init(gadget_model_t *model);

/* `welcome` starts a session. Known rows are kept, marked stale, until the server repeats them
   or the sync window ends, so a reconnect neither blanks the screen nor buzzes again. */
void gadget_model_welcome(gadget_model_t *model, uint64_t now_ms);
/* Drops what the session did not confirm. Call every tick. */
void gadget_model_settle(gadget_model_t *model, uint64_t now_ms);
bool gadget_model_upsert(gadget_model_t *model, const gadget_row_view_t *row, uint64_t now_ms);
bool gadget_model_remove(gadget_model_t *model, const char *id);
void gadget_model_clear(gadget_model_t *model);

/* While held (the owner is interacting) rows keep their places; new ones join at the end. */
void gadget_model_hold_order(gadget_model_t *model, bool hold);

int gadget_model_count(const gadget_model_t *model);
/* The row at a display position, or NULL. */
gadget_row_t *gadget_model_at(gadget_model_t *model, int position);
gadget_row_t *gadget_model_find(gadget_model_t *model, const char *id);
/* Display position of the selection, or -1 with no rows. */
int gadget_model_selected(const gadget_model_t *model);
gadget_row_t *gadget_model_selected_row(gadget_model_t *model);
void gadget_model_select(gadget_model_t *model, int position);
void gadget_model_mark_seen(gadget_model_t *model, gadget_row_t *row);
/* Threads waiting on the owner. */
int gadget_model_attention_count(const gadget_model_t *model);

bool gadget_model_pending_add(gadget_model_t *model, int32_t id, gadget_command_t command,
                              const char *thread, uint64_t now_ms);
bool gadget_model_pending_take(gadget_model_t *model, int32_t id, gadget_pending_t *out);
/* Removes and returns one command sent at least `timeout_ms` ago. */
bool gadget_model_pending_expire(gadget_model_t *model, uint64_t now_ms, uint32_t timeout_ms,
                                 gadget_pending_t *out);
bool gadget_model_pending_for(const gadget_model_t *model, const char *thread);
/* True when anything was waiting. */
bool gadget_model_pending_clear(gadget_model_t *model);

void gadget_model_summary_wait(gadget_model_t *model, const char *thread);
void gadget_model_summary_set(gadget_model_t *model, const char *thread, const char *text);
void gadget_model_summary_clear(gadget_model_t *model);

#endif
