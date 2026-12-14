#ifndef GADGET_PROTOCOL_H
#define GADGET_PROTOCOL_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "gadget/protocol_gen.h"
#include "gadget/settings.h"

typedef enum {
  GADGET_MSG_WELCOME,
  GADGET_MSG_BYE,
  GADGET_MSG_THREAD,
  GADGET_MSG_GONE,
  GADGET_MSG_ACK,
  GADGET_MSG_SUMMARY,
  GADGET_MSG_PING,
  GADGET_MSG_CONFIG
} gadget_msg_type_t;

typedef enum { GADGET_BYE_VERSION, GADGET_BYE_REVOKED, GADGET_BYE_INVALID } gadget_bye_reason_t;

/* Strings point into the frame that was decoded and live only as long as it does. */
typedef struct {
  const char *id;
  const char *title;
  const char *project;
  const char *request; /* NULL when absent */
  const char *ask;     /* NULL when absent */
  const char *line;    /* NULL when absent */
  gadget_phase_t phase;
  int64_t at;
} gadget_row_view_t;

typedef struct {
  gadget_msg_type_t type;
  union {
    struct {
      int32_t v;
      const char *name;
      int64_t time;
      /* Minutes east of UTC where the server is; old servers do not say. */
      bool has_offset;
      int32_t offset;
      bool respond, stop, send;
    } welcome;
    struct {
      gadget_bye_reason_t reason;
      int32_t v;
    } bye;
    gadget_row_view_t thread;
    struct {
      const char *id;
    } gone;
    struct {
      int32_t id;
      bool ok;
      const char *error; /* NULL when absent */
    } ack;
    struct {
      const char *thread;
      const char *text;
    } summary;
    /* Whole, with the defaults for anything the frame left out and every number in range. */
    gadget_settings_t config;
  } u;
} gadget_server_msg_t;

/* Decodes one server frame in place: `frame` is rewritten (escapes resolved, strings terminated).
   False for anything malformed or unknown, which the caller ignores. */
bool gadget_decode_server(char *frame, size_t len, gadget_server_msg_t *out);

/* The body of a successful pairing response, decoded in place. */
bool gadget_decode_pair_result(char *body, size_t len, const char **token, const char **name);

typedef struct {
  bool has_display;
  int w, h;
  bool color, round;
  int rows;
  bool led, haptic, mic, speaker;
  bool rotate;
  /* The board as built, to list its controls and what they do unasked. NULL leaves them out. */
  const gadget_board_t *built;
} gadget_caps_t;

typedef enum {
  GADGET_CMD_APPROVE,
  GADGET_CMD_DECLINE,
  GADGET_CMD_STOP,
  GADGET_CMD_SEND,
  GADGET_CMD_SUMMARIZE
} gadget_command_t;

/* The string values of `keys` in a JSON object, decoded in place; NULL for a key that is absent
   or not a string. False when `json` is not an object. */
bool gadget_decode_strings(char *json, size_t len, const char *const *keys, const char **values,
                           int count);

/* Writes `text` as a quoted JSON string, terminated. Returns its length, or 0 when it does not
   fit. */
size_t gadget_encode_string(char *out, size_t cap, const char *text);

/* Encoders write a terminated JSON object and return its length, or 0 when it does not fit. */
size_t gadget_encode_hello(char *out, size_t cap, const char *fw, const char *board,
                           const gadget_caps_t *caps);
/* `arg` is the request key for approve/decline and the text for send; otherwise unused. */
size_t gadget_encode_command(char *out, size_t cap, gadget_command_t command, int32_t id,
                             const char *thread, const char *arg);
/* A negative battery or charging leaves that field out, as does a zero rssi. */
size_t gadget_encode_status(char *out, size_t cap, int battery, int charging, int rssi);
/* `name` and `board` may be NULL. */
size_t gadget_encode_pair(char *out, size_t cap, const char *code, const char *name,
                          const char *board);

/* The longest prefix of `text` that is at most `max_bytes` and ends between code points. */
size_t gadget_utf8_clip(const char *text, size_t max_bytes);
/* Copies into `dst` (terminated), ending in "..." when it had to cut. True when it cut. */
bool gadget_utf8_copy(char *dst, size_t cap, const char *src);

#endif
