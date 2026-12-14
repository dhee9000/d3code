#include "gadget/protocol.h"

#include <string.h>

#define JSMN_STATIC
#define JSMN_STRICT
#include "jsmn.h"

/* Most frames are small: a `thread` is 2 + 2 + 8 * 2 tokens, and unknown extra fields still fit.
   A `config` with every binding set is about 210, and gets the big table. */
#define MAX_TOKENS 48
#define BIG_TOKENS 256

static jsmntok_t big_tokens[BIG_TOKENS];

typedef struct {
  char *js;
  const jsmntok_t *tokens;
  int count;
} doc_t;

static int skip_token(const doc_t *doc, int index) {
  int open = 1;
  while (open > 0 && index < doc->count) {
    open += doc->tokens[index].size - 1;
    index++;
  }
  return index;
}

static bool token_is(const doc_t *doc, int index, const char *text) {
  const jsmntok_t *token = &doc->tokens[index];
  size_t length = (size_t)(token->end - token->start);
  return strlen(text) == length && memcmp(doc->js + token->start, text, length) == 0;
}

/* The value token of `key` in the object at `object`, or -1. */
static int find_key(const doc_t *doc, int object, const char *key) {
  if (object < 0 || doc->tokens[object].type != JSMN_OBJECT) return -1;
  int index = object + 1;
  for (int pair = 0; pair < doc->tokens[object].size; pair++) {
    if (index + 1 >= doc->count) return -1;
    if (doc->tokens[index].type == JSMN_STRING && token_is(doc, index, key)) return index + 1;
    index = skip_token(doc, index + 1);
  }
  return -1;
}

static int hex_value(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static bool read_hex4(const char *text, const char *end, uint32_t *out) {
  if (end - text < 4) return false;
  uint32_t value = 0;
  for (int i = 0; i < 4; i++) {
    int digit = hex_value(text[i]);
    if (digit < 0) return false;
    value = (value << 4) | (uint32_t)digit;
  }
  *out = value;
  return true;
}

static char *put_utf8(char *out, uint32_t point) {
  if (point < 0x80) {
    *out++ = (char)point;
  } else if (point < 0x800) {
    *out++ = (char)(0xC0 | (point >> 6));
    *out++ = (char)(0x80 | (point & 0x3F));
  } else if (point < 0x10000) {
    *out++ = (char)(0xE0 | (point >> 12));
    *out++ = (char)(0x80 | ((point >> 6) & 0x3F));
    *out++ = (char)(0x80 | (point & 0x3F));
  } else {
    *out++ = (char)(0xF0 | (point >> 18));
    *out++ = (char)(0x80 | ((point >> 12) & 0x3F));
    *out++ = (char)(0x80 | ((point >> 6) & 0x3F));
    *out++ = (char)(0x80 | (point & 0x3F));
  }
  return out;
}

/* Resolves escapes where the string sits: the result is never longer than its escaped form, and
   the terminator lands on or before the closing quote. */
static const char *take_string(const doc_t *doc, int index) {
  if (index < 0 || doc->tokens[index].type != JSMN_STRING) return NULL;
  char *start = doc->js + doc->tokens[index].start;
  const char *end = doc->js + doc->tokens[index].end;
  const char *in = start;
  char *out = start;
  while (in < end) {
    char c = *in++;
    if (c != '\\') {
      *out++ = c;
      continue;
    }
    if (in >= end) return NULL;
    c = *in++;
    switch (c) {
      case 'b': *out++ = '\b'; break;
      case 'f': *out++ = '\f'; break;
      case 'n': *out++ = '\n'; break;
      case 'r': *out++ = '\r'; break;
      case 't': *out++ = '\t'; break;
      case 'u': {
        uint32_t point;
        if (!read_hex4(in, end, &point)) return NULL;
        in += 4;
        if (point >= 0xD800 && point <= 0xDBFF) {
          uint32_t low;
          if (end - in >= 6 && in[0] == '\\' && in[1] == 'u' && read_hex4(in + 2, end, &low) &&
              low >= 0xDC00 && low <= 0xDFFF) {
            point = 0x10000 + ((point - 0xD800) << 10) + (low - 0xDC00);
            in += 6;
          } else {
            point = 0xFFFD;
          }
        } else if (point >= 0xDC00 && point <= 0xDFFF) {
          point = 0xFFFD;
        } else if (point == 0) {
          point = 0xFFFD;
        }
        out = put_utf8(out, point);
        break;
      }
      default: *out++ = c; break;
    }
  }
  *out = '\0';
  return start;
}

static bool take_int(const doc_t *doc, int index, int64_t *out) {
  if (index < 0 || doc->tokens[index].type != JSMN_PRIMITIVE) return false;
  const char *text = doc->js + doc->tokens[index].start;
  const char *end = doc->js + doc->tokens[index].end;
  bool negative = false;
  if (text < end && *text == '-') {
    negative = true;
    text++;
  }
  if (text == end) return false;
  int64_t value = 0;
  for (; text < end; text++) {
    if (*text < '0' || *text > '9') return false;
    if (value > (INT64_MAX - 9) / 10) return false;
    value = value * 10 + (*text - '0');
  }
  *out = negative ? -value : value;
  return true;
}

static bool take_int32(const doc_t *doc, int index, int32_t *out) {
  int64_t value;
  if (!take_int(doc, index, &value) || value < INT32_MIN || value > INT32_MAX) return false;
  *out = (int32_t)value;
  return true;
}

static bool take_bool(const doc_t *doc, int index, bool *out) {
  if (index < 0 || doc->tokens[index].type != JSMN_PRIMITIVE) return false;
  if (token_is(doc, index, "true")) {
    *out = true;
    return true;
  }
  if (token_is(doc, index, "false")) {
    *out = false;
    return true;
  }
  return false;
}

/* `tokens` holds MAX_TOKENS. A document too big for it is parsed into the shared big table,
   which the next such document overwrites. */
static bool parse_doc(doc_t *doc, jsmntok_t *tokens, char *js, size_t len) {
  jsmn_parser parser;
  jsmn_init(&parser);
  int count = jsmn_parse(&parser, js, len, tokens, MAX_TOKENS);
  if (count == JSMN_ERROR_NOMEM) {
    tokens = big_tokens;
    jsmn_init(&parser);
    count = jsmn_parse(&parser, js, len, tokens, BIG_TOKENS);
  }
  if (count < 1 || tokens[0].type != JSMN_OBJECT) return false;
  doc->js = js;
  doc->tokens = tokens;
  doc->count = count;
  return true;
}

/* Which of `names` the string at `index` is, or -1. */
static int take_name(const doc_t *doc, int index, const char *const *names, int count) {
  if (index < 0 || doc->tokens[index].type != JSMN_STRING) return -1;
  for (int i = 0; i < count; i++) {
    if (token_is(doc, index, names[i])) return i;
  }
  return -1;
}

static bool take_within(const doc_t *doc, int index, int64_t low, int64_t high, int64_t *out) {
  if (!take_int(doc, index, out)) return false;
  if (*out < low) *out = low;
  if (*out > high) *out = high;
  return true;
}

static bool take_color(const doc_t *doc, int index, uint32_t *out) {
  uint32_t color = 0;
  if (index < 0 || doc->tokens[index].type != JSMN_STRING) return false;
  if (doc->tokens[index].end - doc->tokens[index].start != 6) return false;
  for (int i = 0; i < 6; i++) {
    int digit = hex_value(doc->js[doc->tokens[index].start + i]);
    if (digit < 0) return false;
    color = color << 4 | (uint32_t)digit;
  }
  *out = color;
  return true;
}

/* Anything missing or not understood keeps its default, so a newer server's extra choices do no
   harm. */
static void decode_config(const doc_t *doc, gadget_settings_t *out) {
  static const char *const shows[] = GADGET_LED_SHOW_NAMES;
  static const char *const patterns[] = GADGET_LED_PATTERN_NAMES;
  static const char *const colors[GADGET_COLOR_COUNT] = GADGET_COLOR_NAMES;
  static const char *const gestures[GADGET_GESTURE_COUNT] = GADGET_GESTURE_NAMES;
  static const char *const actions[GADGET_ACTION_COUNT] = GADGET_ACTION_NAMES;
  int led = find_key(doc, 0, "led");
  int color = find_key(doc, 0, "colors");
  int press = find_key(doc, 0, "press");
  int binds = find_key(doc, 0, "binds");
  int64_t number;
  int name;
  gadget_settings_defaults(out);
  if (take_within(doc, find_key(doc, 0, "rotation"), 0, 3, &number)) out->rotation = (uint8_t)number;
  if (take_within(doc, find_key(doc, 0, "screen"), 5, 100, &number)) out->screen = (uint8_t)number;
  if (take_within(doc, find_key(doc, led, "brightness"), 0, 100, &number)) {
    out->led_brightness = (uint8_t)number;
  }
  if ((name = take_name(doc, find_key(doc, led, "show"), shows, 3)) >= 0) {
    out->led_show = (uint8_t)name;
  }
  if ((name = take_name(doc, find_key(doc, led, "pattern"), patterns, 3)) >= 0) {
    out->led_pattern = (uint8_t)name;
  }
  for (int i = 0; i < GADGET_COLOR_COUNT; i++) {
    take_color(doc, find_key(doc, color, colors[i]), &out->colors[i]);
  }
  if (take_within(doc, find_key(doc, press, "multiMs"), 0, UINT16_MAX, &number)) {
    out->multi_ms = (uint16_t)number;
  }
  if (take_within(doc, find_key(doc, press, "holdMs"), 0, UINT16_MAX, &number)) {
    out->hold_ms = (uint16_t)number;
  }
  if (take_within(doc, find_key(doc, press, "debounceMs"), 0, UINT16_MAX, &number)) {
    out->debounce_ms = (uint16_t)number;
  }
  if (binds >= 0 && doc->tokens[binds].type == JSMN_ARRAY) {
    int index = binds + 1;
    for (int i = 0; i < doc->tokens[binds].size && index < doc->count; i++) {
      int gesture = take_name(doc, find_key(doc, index, "g"), gestures, GADGET_GESTURE_COUNT);
      int action = take_name(doc, find_key(doc, index, "a"), actions, GADGET_ACTION_COUNT);
      if (gesture >= 0 && action >= 0 && out->bind_count < GADGET_MAX_BINDINGS &&
          take_within(doc, find_key(doc, index, "c"), 0, 255, &number)) {
        out->binds[out->bind_count++] =
            (gadget_bind_t){(uint8_t)number, (uint8_t)gesture, (uint8_t)action};
      }
      index = skip_token(doc, index);
    }
  }
  gadget_settings_clamp(out);
}

static bool short_id(const char *id) {
  return id != NULL && id[0] != '\0' && strlen(id) < GADGET_THREAD_ID_SIZE;
}

static bool decode_row(const doc_t *doc, int row, gadget_row_view_t *out) {
  static const char *const phases[GADGET_PHASE_COUNT] = GADGET_PHASE_NAMES;
  /* Scalars first: resolving a string writes a terminator over its closing quote. */
  int phase_token = find_key(doc, row, "phase");
  int phase = 0;
  if (phase_token < 0 || doc->tokens[phase_token].type != JSMN_STRING) return false;
  while (phase < GADGET_PHASE_COUNT && !token_is(doc, phase_token, phases[phase])) phase++;
  if (phase == GADGET_PHASE_COUNT) return false;
  out->phase = (gadget_phase_t)phase;
  if (!take_int(doc, find_key(doc, row, "at"), &out->at)) return false;

  int id = find_key(doc, row, "id");
  int title = find_key(doc, row, "title");
  int project = find_key(doc, row, "project");
  int request = find_key(doc, row, "request");
  int ask = find_key(doc, row, "ask");
  int line = find_key(doc, row, "line");
  out->id = take_string(doc, id);
  out->title = take_string(doc, title);
  out->project = take_string(doc, project);
  out->request = request < 0 ? NULL : take_string(doc, request);
  out->ask = ask < 0 ? NULL : take_string(doc, ask);
  out->line = line < 0 ? NULL : take_string(doc, line);
  if (!short_id(out->id) || out->title == NULL || out->project == NULL) return false;
  if (request >= 0 && (out->request == NULL || strlen(out->request) >= GADGET_REQUEST_KEY_SIZE)) {
    return false;
  }
  return (ask < 0 || out->ask != NULL) && (line < 0 || out->line != NULL);
}

bool gadget_decode_server(char *frame, size_t len, gadget_server_msg_t *out) {
  jsmntok_t tokens[MAX_TOKENS];
  doc_t doc;
  if (len == 0 || len > GADGET_MAX_FRAME_BYTES || !parse_doc(&doc, tokens, frame, len)) {
    return false;
  }
  int type = find_key(&doc, 0, "t");
  if (type < 0 || doc.tokens[type].type != JSMN_STRING) return false;
  memset(out, 0, sizeof(*out));

  if (token_is(&doc, type, GADGET_SERVER_PING)) {
    out->type = GADGET_MSG_PING;
    return true;
  }
  if (token_is(&doc, type, GADGET_SERVER_CONFIG)) {
    out->type = GADGET_MSG_CONFIG;
    decode_config(&doc, &out->u.config);
    return true;
  }
  if (token_is(&doc, type, GADGET_SERVER_THREAD)) {
    out->type = GADGET_MSG_THREAD;
    return decode_row(&doc, find_key(&doc, 0, "row"), &out->u.thread);
  }
  if (token_is(&doc, type, GADGET_SERVER_GONE)) {
    out->type = GADGET_MSG_GONE;
    out->u.gone.id = take_string(&doc, find_key(&doc, 0, "id"));
    return short_id(out->u.gone.id);
  }
  if (token_is(&doc, type, GADGET_SERVER_ACK)) {
    int error = find_key(&doc, 0, "error");
    out->type = GADGET_MSG_ACK;
    if (!take_int32(&doc, find_key(&doc, 0, "id"), &out->u.ack.id)) return false;
    if (!take_bool(&doc, find_key(&doc, 0, "ok"), &out->u.ack.ok)) return false;
    out->u.ack.error = error < 0 ? NULL : take_string(&doc, error);
    return error < 0 || out->u.ack.error != NULL;
  }
  if (token_is(&doc, type, GADGET_SERVER_SUMMARY)) {
    out->type = GADGET_MSG_SUMMARY;
    out->u.summary.thread = take_string(&doc, find_key(&doc, 0, "thread"));
    out->u.summary.text = take_string(&doc, find_key(&doc, 0, "text"));
    return short_id(out->u.summary.thread) && out->u.summary.text != NULL;
  }
  if (token_is(&doc, type, GADGET_SERVER_WELCOME)) {
    int can = find_key(&doc, 0, "can");
    int offset = find_key(&doc, 0, "offset");
    out->type = GADGET_MSG_WELCOME;
    out->u.welcome.has_offset = offset >= 0;
    out->u.welcome.offset = 0;
    if (offset >= 0 && !take_int32(&doc, offset, &out->u.welcome.offset)) return false;
    if (!take_int32(&doc, find_key(&doc, 0, "v"), &out->u.welcome.v)) return false;
    if (!take_int(&doc, find_key(&doc, 0, "time"), &out->u.welcome.time)) return false;
    if (!take_bool(&doc, find_key(&doc, can, "respond"), &out->u.welcome.respond)) return false;
    if (!take_bool(&doc, find_key(&doc, can, "stop"), &out->u.welcome.stop)) return false;
    if (!take_bool(&doc, find_key(&doc, can, "send"), &out->u.welcome.send)) return false;
    out->u.welcome.name = take_string(&doc, find_key(&doc, 0, "name"));
    return out->u.welcome.name != NULL;
  }
  if (token_is(&doc, type, GADGET_SERVER_BYE)) {
    int reason = find_key(&doc, 0, "reason");
    out->type = GADGET_MSG_BYE;
    if (!take_int32(&doc, find_key(&doc, 0, "v"), &out->u.bye.v)) return false;
    if (reason < 0 || doc.tokens[reason].type != JSMN_STRING) return false;
    if (token_is(&doc, reason, "version")) {
      out->u.bye.reason = GADGET_BYE_VERSION;
    } else if (token_is(&doc, reason, "revoked")) {
      out->u.bye.reason = GADGET_BYE_REVOKED;
    } else if (token_is(&doc, reason, "invalid")) {
      out->u.bye.reason = GADGET_BYE_INVALID;
    } else {
      return false;
    }
    return true;
  }
  return false;
}

bool gadget_decode_pair_result(char *body, size_t len, const char **token, const char **name) {
  jsmntok_t tokens[MAX_TOKENS];
  doc_t doc;
  if (!parse_doc(&doc, tokens, body, len)) return false;
  *token = take_string(&doc, find_key(&doc, 0, "token"));
  *name = take_string(&doc, find_key(&doc, 0, "name"));
  return *token != NULL && (*token)[0] != '\0' && *name != NULL;
}

bool gadget_decode_strings(char *json, size_t len, const char *const *keys, const char **values,
                           int count) {
  jsmntok_t tokens[MAX_TOKENS];
  doc_t doc;
  if (!parse_doc(&doc, tokens, json, len)) return false;
  for (int i = 0; i < count; i++) values[i] = take_string(&doc, find_key(&doc, 0, keys[i]));
  return true;
}

typedef struct {
  char *out;
  size_t cap;
  size_t len;
  bool overflow;
} writer_t;

static void put_char(writer_t *writer, char c) {
  if (writer->len + 1 >= writer->cap) {
    writer->overflow = true;
    return;
  }
  writer->out[writer->len++] = c;
}

static void put_raw(writer_t *writer, const char *text) {
  while (*text != '\0') put_char(writer, *text++);
}

static void put_string(writer_t *writer, const char *text) {
  static const char hex[] = "0123456789abcdef";
  put_char(writer, '"');
  for (; *text != '\0'; text++) {
    unsigned char c = (unsigned char)*text;
    if (c == '"' || c == '\\') {
      put_char(writer, '\\');
      put_char(writer, (char)c);
    } else if (c == '\n') {
      put_raw(writer, "\\n");
    } else if (c < 0x20) {
      put_raw(writer, "\\u00");
      put_char(writer, hex[c >> 4]);
      put_char(writer, hex[c & 0xF]);
    } else {
      put_char(writer, (char)c);
    }
  }
  put_char(writer, '"');
}

static void put_int(writer_t *writer, int64_t value) {
  char digits[24];
  int count = 0;
  uint64_t magnitude = value < 0 ? (uint64_t)(-(value + 1)) + 1 : (uint64_t)value;
  if (value < 0) put_char(writer, '-');
  do {
    digits[count++] = (char)('0' + magnitude % 10);
    magnitude /= 10;
  } while (magnitude > 0);
  while (count > 0) put_char(writer, digits[--count]);
}

/* The comma before anything but the first thing in an object or array. */
static void put_gap(writer_t *writer) {
  char last = writer->len > 0 ? writer->out[writer->len - 1] : '{';
  if (last != '{' && last != '[') put_char(writer, ',');
}

static void put_key(writer_t *writer, const char *key) {
  put_gap(writer);
  put_char(writer, '"');
  put_raw(writer, key);
  put_raw(writer, "\":");
}

static void put_key_string(writer_t *writer, const char *key, const char *value) {
  put_key(writer, key);
  put_string(writer, value);
}

static void put_key_int(writer_t *writer, const char *key, int64_t value) {
  put_key(writer, key);
  put_int(writer, value);
}

static void put_key_bool(writer_t *writer, const char *key, bool value) {
  put_key(writer, key);
  put_raw(writer, value ? "true" : "false");
}

static writer_t begin(char *out, size_t cap) {
  writer_t writer = {out, cap, 0, cap == 0};
  put_char(&writer, '{');
  return writer;
}

static size_t finish(writer_t *writer) {
  put_char(writer, '}');
  if (writer->overflow) return 0;
  writer->out[writer->len] = '\0';
  return writer->len;
}

size_t gadget_encode_string(char *out, size_t cap, const char *text) {
  writer_t writer = {out, cap, 0, cap == 0};
  put_string(&writer, text);
  if (writer.overflow) return 0;
  out[writer.len] = '\0';
  return writer.len;
}

size_t gadget_encode_hello(char *out, size_t cap, const char *fw, const char *board,
                           const gadget_caps_t *caps) {
  writer_t writer = begin(out, cap);
  put_key_string(&writer, "t", GADGET_DEVICE_HELLO);
  put_key_int(&writer, "v", GADGET_PROTOCOL_VERSION);
  put_key_string(&writer, "fw", fw);
  put_key_string(&writer, "board", board);
  put_key(&writer, "caps");
  put_char(&writer, '{');
  put_key(&writer, "display");
  if (caps->has_display) {
    put_char(&writer, '{');
    put_key_int(&writer, "w", caps->w);
    put_key_int(&writer, "h", caps->h);
    put_key_bool(&writer, "color", caps->color);
    if (caps->round) put_key_bool(&writer, "round", true);
    put_char(&writer, '}');
  } else {
    put_raw(&writer, "null");
  }
  put_key_int(&writer, "rows", caps->rows);
  put_key_bool(&writer, "led", caps->led);
  put_key_bool(&writer, "haptic", caps->haptic);
  put_key_bool(&writer, "mic", caps->mic);
  put_key_bool(&writer, "speaker", caps->speaker);
  if (caps->rotate) put_key_bool(&writer, "rotate", true);
  if (caps->built != NULL && caps->built->control_count > 0) {
    static const char *const gestures[GADGET_GESTURE_COUNT] = GADGET_GESTURE_NAMES;
    static const char *const actions[GADGET_ACTION_COUNT] = GADGET_ACTION_NAMES;
    gadget_control_info_t controls[GADGET_MAX_CONTROLS];
    int count = gadget_board_controls(caps->built, controls);
    put_key(&writer, "controls");
    put_char(&writer, '[');
    for (int i = 0; i < count; i++) {
      put_gap(&writer);
      put_char(&writer, '{');
      put_key_int(&writer, "id", controls[i].control);
      put_key_string(&writer, "kind", controls[i].dial ? "dial" : "button");
      put_key_string(&writer, "label", controls[i].name);
      put_char(&writer, '}');
    }
    put_char(&writer, ']');
    put_key(&writer, "binds");
    put_char(&writer, '[');
    for (int i = 0; i < caps->built->control_count && i < GADGET_MAX_BINDINGS; i++) {
      const gadget_control_map_t *map = &caps->built->controls[i];
      put_gap(&writer);
      put_char(&writer, '{');
      put_key_int(&writer, "c", map->control);
      put_key_string(&writer, "g", gestures[gadget_control_gesture(map->kind)]);
      put_key_string(&writer, "a", actions[map->input + 1]);
      put_char(&writer, '}');
    }
    put_char(&writer, ']');
  }
  put_char(&writer, '}');
  return finish(&writer);
}

size_t gadget_encode_command(char *out, size_t cap, gadget_command_t command, int32_t id,
                             const char *thread, const char *arg) {
  static const char *const names[] = {GADGET_DEVICE_APPROVE, GADGET_DEVICE_DECLINE,
                                      GADGET_DEVICE_STOP, GADGET_DEVICE_SEND,
                                      GADGET_DEVICE_SUMMARIZE};
  writer_t writer = begin(out, cap);
  put_key_string(&writer, "t", names[command]);
  put_key_int(&writer, "id", id);
  put_key_string(&writer, "thread", thread);
  if (command == GADGET_CMD_APPROVE || command == GADGET_CMD_DECLINE) {
    put_key_string(&writer, "request", arg != NULL ? arg : "");
  } else if (command == GADGET_CMD_SEND) {
    put_key_string(&writer, "text", arg != NULL ? arg : "");
  }
  return finish(&writer);
}

size_t gadget_encode_status(char *out, size_t cap, int battery, int charging, int rssi) {
  writer_t writer = begin(out, cap);
  put_key_string(&writer, "t", GADGET_DEVICE_STATUS);
  if (battery >= 0) put_key_int(&writer, "battery", battery);
  if (charging >= 0) put_key_bool(&writer, "charging", charging != 0);
  if (rssi != 0) put_key_int(&writer, "rssi", rssi);
  return finish(&writer);
}

size_t gadget_encode_pair(char *out, size_t cap, const char *code, const char *name,
                          const char *board) {
  writer_t writer = begin(out, cap);
  put_key_string(&writer, "code", code);
  if (name != NULL && name[0] != '\0') put_key_string(&writer, "name", name);
  if (board != NULL && board[0] != '\0') put_key_string(&writer, "board", board);
  return finish(&writer);
}

size_t gadget_utf8_clip(const char *text, size_t max_bytes) {
  size_t length = strlen(text);
  if (length <= max_bytes) return length;
  size_t cut = max_bytes;
  while (cut > 0 && ((unsigned char)text[cut] & 0xC0) == 0x80) cut--;
  return cut;
}

bool gadget_utf8_copy(char *dst, size_t cap, const char *src) {
  static const char tail[] = "...";
  if (cap == 0) return true;
  size_t length = strlen(src);
  if (length < cap) {
    memcpy(dst, src, length + 1);
    return false;
  }
  size_t room = cap - 1;
  size_t keep = room > sizeof(tail) - 1 ? gadget_utf8_clip(src, room - (sizeof(tail) - 1)) : 0;
  memcpy(dst, src, keep);
  if (room > sizeof(tail) - 1) {
    memcpy(dst + keep, tail, sizeof(tail));
  } else {
    dst[keep] = '\0';
  }
  return true;
}
