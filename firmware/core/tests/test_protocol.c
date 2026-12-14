#include "gadget/protocol.h"

#include "test.h"
#include "test_json.h"

static char fixture_text[16384];
static tj_doc fixtures;

static bool load_fixtures(const char *path) {
  FILE *file = fopen(path, "rb");
  if (file == NULL) return false;
  size_t length = fread(fixture_text, 1, sizeof(fixture_text) - 1, file);
  fclose(file);
  fixture_text[length] = '\0';
  return tj_parse(&fixtures, fixture_text, length);
}

static size_t copy_frame(int token, char *out) {
  size_t length = (size_t)(fixtures.tokens[token].end - fixtures.tokens[token].start);
  memcpy(out, fixture_text + fixtures.tokens[token].start, length);
  out[length] = '\0';
  return length;
}

static const char *expect(int object, const char *key) {
  static char text[4096];
  int token = tj_get(&fixtures, object, key);
  if (token < 0) return NULL;
  tj_text(&fixtures, token, text, sizeof(text));
  return text;
}

static void check_optional(const char *actual, int object, const char *key) {
  const char *expected = expect(object, key);
  if (expected == NULL) {
    CHECK(actual == NULL);
  } else {
    CHECK_STR(actual, expected);
  }
}

static int name_of(int token, const char *const *names, int count) {
  char text[32];
  tj_text(&fixtures, token, text, sizeof(text));
  for (int i = 0; i < count; i++) {
    if (strcmp(text, names[i]) == 0) return i;
  }
  return -1;
}

/* Every field of a `config`, as the fixture has it. */
static void check_config(const gadget_settings_t *config, int token) {
  static const char *const shows[] = GADGET_LED_SHOW_NAMES;
  static const char *const patterns[] = GADGET_LED_PATTERN_NAMES;
  static const char *const colors[GADGET_COLOR_COUNT] = GADGET_COLOR_NAMES;
  static const char *const gestures[GADGET_GESTURE_COUNT] = GADGET_GESTURE_NAMES;
  static const char *const actions[GADGET_ACTION_COUNT] = GADGET_ACTION_NAMES;
  int led = tj_get(&fixtures, token, "led");
  int color = tj_get(&fixtures, token, "colors");
  int press = tj_get(&fixtures, token, "press");
  int binds = tj_get(&fixtures, token, "binds");
  CHECK(config->rotation == tj_int(&fixtures, tj_get(&fixtures, token, "rotation")));
  CHECK(config->screen == tj_int(&fixtures, tj_get(&fixtures, token, "screen")));
  CHECK(config->led_brightness == tj_int(&fixtures, tj_get(&fixtures, led, "brightness")));
  CHECK(config->led_show == name_of(tj_get(&fixtures, led, "show"), shows, 3));
  CHECK(config->led_pattern == name_of(tj_get(&fixtures, led, "pattern"), patterns, 3));
  for (int i = 0; i < GADGET_COLOR_COUNT; i++) {
    char hex[16];
    tj_text(&fixtures, tj_get(&fixtures, color, colors[i]), hex, sizeof(hex));
    CHECK(config->colors[i] == strtoul(hex, NULL, 16));
  }
  CHECK(config->multi_ms == tj_int(&fixtures, tj_get(&fixtures, press, "multiMs")));
  CHECK(config->hold_ms == tj_int(&fixtures, tj_get(&fixtures, press, "holdMs")));
  CHECK(config->debounce_ms == tj_int(&fixtures, tj_get(&fixtures, press, "debounceMs")));
  CHECK(config->bind_count == fixtures.tokens[binds].size);
  for (int i = 0; i < config->bind_count && i < fixtures.tokens[binds].size; i++) {
    int bind = tj_item(&fixtures, binds, i);
    CHECK(config->binds[i].control == tj_int(&fixtures, tj_get(&fixtures, bind, "c")));
    CHECK(config->binds[i].gesture ==
          name_of(tj_get(&fixtures, bind, "g"), gestures, GADGET_GESTURE_COUNT));
    CHECK(config->binds[i].action ==
          name_of(tj_get(&fixtures, bind, "a"), actions, GADGET_ACTION_COUNT));
  }
}

/* The board behind the fixture's second `hello`: a button under a dial. */
static const gadget_control_map_t dial_map[] = {
    {42, GADGET_CONTROL_TAP, GADGET_IN_OK, "Press"},
    {42, GADGET_CONTROL_LONG, GADGET_IN_APPROVE, "Hold"},
    {1, GADGET_CONTROL_TURN_CW, GADGET_IN_DOWN, "Turn"},
    {1, GADGET_CONTROL_TURN_CCW, GADGET_IN_UP, "Turn"},
};
static const gadget_control_name_t dial_names[] = {{42, "Press"}};
static const gadget_board_t dial_board = {
    .name = "dial", .controls = dial_map, .control_count = 4, .names = dial_names, .name_count = 1};

static void test_server_frames(void) {
  static const char *const phases[] = GADGET_PHASE_NAMES;
  int frames = tj_get(&fixtures, 0, "server");
  int seen = 0;
  int lines = 0;
  CHECK(frames >= 0 && fixtures.tokens[frames].size > 0);
  for (int i = 0; i < fixtures.tokens[frames].size; i++) {
    char frame[GADGET_MAX_FRAME_BYTES + 1];
    gadget_server_msg_t message;
    int token = tj_item(&fixtures, frames, i);
    size_t length = copy_frame(token, frame);
    const char *type = expect(token, "t");
    if (!gadget_decode_server(frame, length, &message)) {
      printf("FAIL: server frame %d (%s) did not decode\n", i, type);
      test_failures++;
      continue;
    }
    seen |= 1 << message.type;
    switch (message.type) {
      case GADGET_MSG_WELCOME: {
        int can = tj_get(&fixtures, token, "can");
        CHECK_STR(type, "welcome");
        CHECK(message.u.welcome.v == tj_int(&fixtures, tj_get(&fixtures, token, "v")));
        CHECK(message.u.welcome.time == tj_int(&fixtures, tj_get(&fixtures, token, "time")));
        CHECK_STR(message.u.welcome.name, expect(token, "name"));
        CHECK(message.u.welcome.respond == tj_true(&fixtures, tj_get(&fixtures, can, "respond")));
        CHECK(message.u.welcome.stop == tj_true(&fixtures, tj_get(&fixtures, can, "stop")));
        CHECK(message.u.welcome.send == tj_true(&fixtures, tj_get(&fixtures, can, "send")));
        break;
      }
      case GADGET_MSG_THREAD: {
        int row = tj_get(&fixtures, token, "row");
        CHECK_STR(message.u.thread.id, expect(row, "id"));
        CHECK_STR(message.u.thread.title, expect(row, "title"));
        CHECK_STR(message.u.thread.project, expect(row, "project"));
        CHECK_STR(phases[message.u.thread.phase], expect(row, "phase"));
        CHECK(message.u.thread.at == tj_int(&fixtures, tj_get(&fixtures, row, "at")));
        check_optional(message.u.thread.request, row, "request");
        check_optional(message.u.thread.ask, row, "ask");
        check_optional(message.u.thread.line, row, "line");
        lines += message.u.thread.line != NULL;
        break;
      }
      case GADGET_MSG_GONE: CHECK_STR(message.u.gone.id, expect(token, "id")); break;
      case GADGET_MSG_ACK:
        CHECK(message.u.ack.id == tj_int(&fixtures, tj_get(&fixtures, token, "id")));
        CHECK(message.u.ack.ok == tj_true(&fixtures, tj_get(&fixtures, token, "ok")));
        check_optional(message.u.ack.error, token, "error");
        break;
      case GADGET_MSG_SUMMARY:
        CHECK_STR(message.u.summary.thread, expect(token, "thread"));
        CHECK_STR(message.u.summary.text, expect(token, "text"));
        break;
      case GADGET_MSG_PING: CHECK_STR(type, "ping"); break;
      case GADGET_MSG_CONFIG: check_config(&message.u.config, token); break;
      case GADGET_MSG_BYE:
        CHECK_STR(expect(token, "reason"), "revoked");
        CHECK(message.u.bye.reason == GADGET_BYE_REVOKED);
        CHECK(message.u.bye.v == tj_int(&fixtures, tj_get(&fixtures, token, "v")));
        break;
    }
  }
  CHECK(seen == 0xFF);
  CHECK(lines > 0);
}

static void test_device_frames(void) {
  int frames = tj_get(&fixtures, 0, "device");
  CHECK(frames >= 0 && fixtures.tokens[frames].size > 0);
  for (int i = 0; i < fixtures.tokens[frames].size; i++) {
    static tj_doc encoded;
    char out[GADGET_MAX_FRAME_BYTES];
    char type[16], thread[GADGET_THREAD_ID_SIZE], arg[GADGET_TEXT_SIZE], fw[65], board[65];
    int token = tj_item(&fixtures, frames, i);
    size_t length = 0;
    tj_text(&fixtures, tj_get(&fixtures, token, "t"), type, sizeof(type));
    if (strcmp(type, "hello") == 0) {
      int caps_token = tj_get(&fixtures, token, "caps");
      int display = tj_get(&fixtures, caps_token, "display");
      gadget_caps_t caps = {0};
      caps.has_display = display >= 0 && fixtures.tokens[display].type == JSMN_OBJECT;
      if (caps.has_display) {
        int round = tj_get(&fixtures, display, "round");
        caps.w = (int)tj_int(&fixtures, tj_get(&fixtures, display, "w"));
        caps.h = (int)tj_int(&fixtures, tj_get(&fixtures, display, "h"));
        caps.color = tj_true(&fixtures, tj_get(&fixtures, display, "color"));
        caps.round = round >= 0 && tj_true(&fixtures, round);
      }
      caps.rows = (int)tj_int(&fixtures, tj_get(&fixtures, caps_token, "rows"));
      caps.led = tj_true(&fixtures, tj_get(&fixtures, caps_token, "led"));
      caps.haptic = tj_true(&fixtures, tj_get(&fixtures, caps_token, "haptic"));
      caps.mic = tj_true(&fixtures, tj_get(&fixtures, caps_token, "mic"));
      caps.speaker = tj_true(&fixtures, tj_get(&fixtures, caps_token, "speaker"));
      caps.rotate = tj_get(&fixtures, caps_token, "rotate") >= 0;
      if (tj_get(&fixtures, caps_token, "controls") >= 0) caps.built = &dial_board;
      tj_text(&fixtures, tj_get(&fixtures, token, "fw"), fw, sizeof(fw));
      tj_text(&fixtures, tj_get(&fixtures, token, "board"), board, sizeof(board));
      length = gadget_encode_hello(out, sizeof(out), fw, board, &caps);
    } else if (strcmp(type, "status") == 0) {
      int battery = tj_get(&fixtures, token, "battery");
      int charging = tj_get(&fixtures, token, "charging");
      int rssi = tj_get(&fixtures, token, "rssi");
      length =
          gadget_encode_status(out, sizeof(out), battery < 0 ? -1 : (int)tj_int(&fixtures, battery),
                               charging < 0 ? -1 : tj_true(&fixtures, charging),
                               rssi < 0 ? 0 : (int)tj_int(&fixtures, rssi));
    } else {
      static const char *const names[] = {"approve", "decline", "stop", "send", "summarize"};
      int command = 0;
      int request = tj_get(&fixtures, token, "request");
      int text = tj_get(&fixtures, token, "text");
      while (command < 5 && strcmp(names[command], type) != 0) command++;
      CHECK(command < 5);
      arg[0] = '\0';
      if (request >= 0) tj_text(&fixtures, request, arg, sizeof(arg));
      if (text >= 0) tj_text(&fixtures, text, arg, sizeof(arg));
      tj_text(&fixtures, tj_get(&fixtures, token, "thread"), thread, sizeof(thread));
      length = gadget_encode_command(out, sizeof(out), (gadget_command_t)command,
                                     (int32_t)tj_int(&fixtures, tj_get(&fixtures, token, "id")),
                                     thread, arg);
    }
    CHECK(length > 0 && length == strlen(out));
    if (!tj_parse(&encoded, out, length) || !tj_equal(&fixtures, token, &encoded, 0)) {
      printf("FAIL: device frame %d (%s) encoded as %s\n", i, type, out);
      test_failures++;
    }
  }
}

static bool decode_text(const char *json, gadget_server_msg_t *message, char *frame) {
  strcpy(frame, json);
  return gadget_decode_server(frame, strlen(frame), message);
}

static void test_decode_edges(void) {
  char frame[GADGET_MAX_FRAME_BYTES + 1];
  gadget_server_msg_t message;

  CHECK(decode_text(
      "{\"t\":\"summary\",\"thread\":\"a\",\"text\":\"\\ud83d\\ude00 \\u00e9\\n\\\"q\\\" \\/\"}",
      &message, frame));
  CHECK_STR(message.u.summary.text, "\xF0\x9F\x98\x80 \xC3\xA9\n\"q\" /");
  CHECK(
      decode_text("{\"t\":\"summary\",\"thread\":\"a\",\"text\":\"x\\ud83dy\"}", &message, frame));
  CHECK_STR(message.u.summary.text, "x\xEF\xBF\xBDy");

  CHECK(decode_text("{\"extra\":[1,{\"a\":2}],\"t\":\"gone\",\"id\":\"z\",\"more\":null}", &message,
                    frame));
  CHECK_STR(message.u.gone.id, "z");

  CHECK(!decode_text("{\"t\":\"later\"}", &message, frame));
  CHECK(!decode_text("{\"t\":\"gone\"}", &message, frame));
  CHECK(!decode_text("{\"t\":\"gone\",\"id\":7}", &message, frame));
  CHECK(!decode_text("{\"t\":\"ack\",\"id\":\"1\",\"ok\":true}", &message, frame));
  CHECK(
      !decode_text("{\"t\":\"thread\",\"row\":{\"id\":\"a\",\"title\":\"t\",\"project\":\"p\","
                   "\"phase\":\"napping\",\"at\":1}}",
                   &message, frame));
  CHECK(!decode_text("{\"t\":\"ping\"", &message, frame));
  CHECK(!decode_text("[]", &message, frame));

  char id[GADGET_THREAD_ID_SIZE + 8];
  memset(id, 'a', sizeof(id) - 1);
  id[sizeof(id) - 1] = '\0';
  snprintf(frame, sizeof(frame), "{\"t\":\"gone\",\"id\":\"%s\"}", id);
  CHECK(!gadget_decode_server(frame, strlen(frame), &message));

  char pair[] = "{\"id\":\"g1\",\"name\":\"Desk\",\"token\":\"gdt_abc\"}";
  const char *token = NULL;
  const char *name = NULL;
  CHECK(gadget_decode_pair_result(pair, strlen(pair), &token, &name));
  CHECK_STR(token, "gdt_abc");
  CHECK_STR(name, "Desk");
}

static void test_encode_edges(void) {
  char out[128];
  static tj_doc doc;
  char text[32];
  CHECK(gadget_encode_command(out, sizeof(out), GADGET_CMD_SEND, 1, "a",
                              "tab\there \"q\" \\ \x01") > 0);
  CHECK(tj_parse(&doc, out, strlen(out)));
  CHECK(strstr(out, "\\u0009") != NULL && strstr(out, "\\u0001") != NULL);
  tj_text(&doc, tj_get(&doc, 0, "text"), text, sizeof(text));
  CHECK(strstr(text, "\"q\" \\") != NULL);
  CHECK(gadget_encode_command(out, 20, GADGET_CMD_STOP, 1, "a-long-thread-id", NULL) == 0);
  gadget_caps_t caps = {.rows = 1};
  char hello[256];
  CHECK(gadget_encode_hello(hello, sizeof(hello), "1", "led-only", &caps) > 0);
  CHECK(strstr(hello, "\"display\":null") != NULL);
  CHECK(gadget_encode_command(out, sizeof(out), GADGET_CMD_STOP, -2147483647 - 1, "a", NULL) > 0);
  CHECK(strstr(out, "-2147483648") != NULL);
}

static void test_utf8(void) {
  const char *text = "a\xC3\xA9\xE6\x97\xA5\xF0\x9F\x98\x80z";
  char out[16];
  CHECK(gadget_utf8_clip(text, 100) == strlen(text));
  CHECK(gadget_utf8_clip(text, 1) == 1);
  CHECK(gadget_utf8_clip(text, 2) == 1);
  CHECK(gadget_utf8_clip(text, 3) == 3);
  CHECK(gadget_utf8_clip(text, 5) == 3);
  CHECK(gadget_utf8_clip(text, 6) == 6);
  CHECK(gadget_utf8_clip(text, 9) == 6);
  CHECK(gadget_utf8_clip(text, 10) == 10);
  CHECK(gadget_utf8_clip("", 0) == 0);

  CHECK(!gadget_utf8_copy(out, sizeof(out), "short"));
  CHECK_STR(out, "short");
  /* 8 bytes of room: 5 for text, which cannot split the 3-byte character, then the dots. */
  CHECK(gadget_utf8_copy(out, 9, "ab\xC3\xA9\xE6\x97\xA5xyz"));
  CHECK_STR(out, "ab\xC3\xA9...");
  CHECK(gadget_utf8_copy(out, 4, "abcdef"));
  CHECK(strlen(out) <= 3);
  CHECK(gadget_utf8_copy(out, 1, "abc"));
  CHECK_STR(out, "");
}

int main(int argc, char **argv) {
  if (argc < 2 || !load_fixtures(argv[1])) {
    printf("usage: test_protocol frames.json\n");
    return 2;
  }
  test_server_frames();
  test_device_frames();
  test_decode_edges();
  test_encode_edges();
  test_utf8();
  return TEST_RESULT();
}
