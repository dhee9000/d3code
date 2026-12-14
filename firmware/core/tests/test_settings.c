/* The owner's settings, end to end on the one-button board: what a `config` may say, what the
   gadget makes of it, and what it shows of a press while it is being made. */
#include "waveshare-esp32-c6-lcd-147.h"

#include "gadget/app.h"
#include "gadget/protocol.h"

#include "fake_hal.h"
#include "test.h"

static gadget_app_t app;
static int ask_steps;

#define WELCOME                                                                                 \
  "{\"t\":\"welcome\",\"v\":1,\"name\":\"Desk\",\"time\":1,\"can\":{\"respond\":true,\"stop\":" \
  "true,\"send\":false}}"
#define ASKED                                                                                     \
  "{\"t\":\"thread\",\"row\":{\"id\":\"asked\",\"title\":\"Deploy\",\"project\":\"p\",\"phase\":" \
  "\"approval\",\"request\":\"req-1\",\"ask\":\"Run rm?\",\"at\":5}}"
#define WORKER                                                                                    \
  "{\"t\":\"thread\",\"row\":{\"id\":\"worker\",\"title\":\"Build\",\"project\":\"p\",\"phase\":" \
  "\"working\",\"at\":4}}"

static void run(uint64_t ms) {
  for (uint64_t end = fake.now + ms;; fake.now += 10) {
    gadget_app_tick(&app);
    if (gadget_app_detail_row(&app) != NULL) {
      gadget_app_ask_shown(&app, gadget_app_detail_row(&app), ask_steps);
    }
    if (fake.now >= end) break;
  }
}

static void button(bool down) {
  gadget_controls_button(&app.controls, &app.inputs, GADGET_PIN_BOOT, down, fake.now);
  run(0);
}

static void presses(int count) {
  for (int i = 0; i < count; i++) {
    button(true);
    run(60);
    button(false);
    run(80);
  }
}

static gadget_press_view_t view(void) {
  gadget_press_view_t out;
  gadget_app_press(&app, &out);
  return out;
}

static void start(bool keep_storage) {
  fake_t kept = fake;
  gadget_hal_t hal = fake_hal();
  if (keep_storage) memcpy(fake.stored, kept.stored, sizeof(fake.stored));
  fake.now = 1000;
  fake_set(NULL, "url", "http://127.0.0.1:1");
  fake_set(NULL, "token", "gdt_test");
  gadget_app_init(&app, &hal, "0.1.0");
  ask_steps = 0;
}

static void go_online(void) {
  run(0);
  fake_event(GADGET_LINK_OPENED, NULL);
  fake_event(GADGET_LINK_FRAME, WELCOME);
  fake_event(GADGET_LINK_FRAME, ASKED);
  fake_event(GADGET_LINK_FRAME, WORKER);
  run(0);
  CHECK(app.model.conn == GADGET_CONN_ONLINE);
}

static bool decode(const char *json, gadget_server_msg_t *message) {
  static char frame[GADGET_MAX_FRAME_BYTES + 1];
  snprintf(frame, sizeof(frame), "%s", json);
  return gadget_decode_server(frame, strlen(frame), message);
}

static void test_clamping(void) {
  static char frame[GADGET_MAX_FRAME_BYTES];
  gadget_server_msg_t message;
  gadget_settings_t defaults;
  gadget_settings_defaults(&defaults);

  /* Every number out of range, every name unknown, and more bindings than there is room for. */
  size_t length = (size_t)snprintf(
      frame, sizeof(frame),
      "{\"t\":\"config\",\"rotation\":9,\"screen\":0,\"new\":{\"deep\":[1,2]},"
      "\"led\":{\"brightness\":500,\"show\":\"disco\",\"pattern\":\"blink\"},"
      "\"colors\":{\"working\":\"zzzzzz\",\"approval\":\"FFFFFF\",\"done\":\"fff\"},"
      "\"press\":{\"multiMs\":1,\"holdMs\":99999,\"debounceMs\":-4},\"binds\":[");
  for (int i = 0; i < GADGET_MAX_BINDINGS + 4; i++) {
    length += (size_t)snprintf(frame + length, sizeof(frame) - length,
                               "%s{\"c\":%d,\"g\":\"tap\",\"a\":\"down\"}", i > 0 ? "," : "", i);
  }
  snprintf(frame + length, sizeof(frame) - length,
           ",{\"c\":9,\"g\":\"wave\",\"a\":\"ok\"},{\"c\":999,\"g\":\"tap\",\"a\":\"fly\"}]}");
  CHECK(decode(frame, &message) && message.type == GADGET_MSG_CONFIG);
  const gadget_settings_t *config = &message.u.config;
  CHECK(config->rotation == 3 && config->screen == 5 && config->led_brightness == 100);
  CHECK(config->led_show == defaults.led_show && config->led_pattern == GADGET_LED_BLINK);
  CHECK(config->colors[GADGET_COLOR_WORKING] == defaults.colors[GADGET_COLOR_WORKING]);
  CHECK(config->colors[GADGET_COLOR_APPROVAL] == 0xFFFFFF);
  CHECK(config->colors[GADGET_COLOR_DONE] == defaults.colors[GADGET_COLOR_DONE]);
  CHECK(config->multi_ms == GADGET_MULTI_MS_MIN && config->hold_ms == GADGET_HOLD_MS_MAX);
  CHECK(config->debounce_ms == GADGET_DEBOUNCE_MS_MIN);
  CHECK(config->bind_count == GADGET_MAX_BINDINGS && config->binds[23].control == 23);

  /* A `config` that says nothing is the defaults, and a broken one is no message at all. */
  CHECK(decode("{\"t\":\"config\"}", &message));
  CHECK(gadget_settings_equal(&message.u.config, &defaults));
  CHECK(decode("{\"t\":\"config\",\"led\":7,\"colors\":[],\"press\":\"x\",\"binds\":{}}", &message));
  CHECK(gadget_settings_equal(&message.u.config, &defaults));
  CHECK(!decode("{\"t\":\"config\",\"binds\":[", &message));
}

static void test_storage(void) {
  char text[GADGET_SETTINGS_TEXT_SIZE], other[GADGET_SETTINGS_TEXT_SIZE];
  gadget_settings_t settings, back;
  gadget_settings_defaults(&settings);
  settings.rotation = 3;
  settings.screen = 40;
  settings.led_pattern = GADGET_LED_SOLID;
  settings.colors[GADGET_COLOR_FAILED] = 0x123456;
  settings.hold_ms = 900;
  for (int i = 0; i < GADGET_MAX_BINDINGS; i++) {
    settings.binds[settings.bind_count++] =
        (gadget_bind_t){(uint8_t)(200 + i), GADGET_GESTURE_HOLD, GADGET_IN_APPROVE + 1};
  }
  size_t length = gadget_settings_pack(&settings, text, sizeof(text));
  CHECK(length > 0 && length < sizeof(text) && length < sizeof(fake.stored[0][1]));
  CHECK(gadget_settings_unpack(&back, text) && gadget_settings_equal(&back, &settings));
  CHECK(gadget_settings_pack(&settings, other, 16) == 0);

  /* Text another layout wrote, cut short or not this at all is refused whole. */
  strcpy(other, text);
  other[1] = '2';
  CHECK(!gadget_settings_unpack(&back, other));
  strcpy(other, text);
  other[length - 2] = '\0';
  CHECK(!gadget_settings_unpack(&back, other));
  CHECK(!gadget_settings_unpack(&back, "") && !gadget_settings_unpack(&back, "hello"));
}

static void test_rotation(void) {
  gadget_control_map_t map[GADGET_MAX_BINDINGS + 1];
  gadget_board_t board = {0};
  gadget_settings_t settings;
  gadget_settings_defaults(&settings);
  uint16_t w, h;

  for (int turns = 0; turns < 4; turns++) {
    settings.rotation = (uint8_t)turns;
    gadget_settings_board(&fake_board, &settings, true, &board, map);
    gadget_rotated_size((uint8_t)turns, 172, 320, &w, &h);
    CHECK(board.width == w && board.height == h);
    CHECK(board.width == (turns % 2 ? 320 : 172));
    CHECK(board.layout == (turns % 2 ? GADGET_LAYOUT_WIDE : GADGET_LAYOUT_TALL));
  }
  /* A panel that cannot turn stays as it was built. */
  settings.rotation = 1;
  gadget_settings_board(&fake_board, &settings, false, &board, map);
  CHECK(board.width == 172 && board.layout == GADGET_LAYOUT_TALL);

  /* A round one turns in place, and one with no screen has nothing to turn. */
  gadget_board_t round = fake_board;
  round.layout = GADGET_LAYOUT_ROUND;
  round.width = round.height = 240;
  round.round = true;
  gadget_settings_board(&round, &settings, true, &board, map);
  CHECK(board.layout == GADGET_LAYOUT_ROUND && board.width == 240 && board.height == 240);
  round.layout = GADGET_LAYOUT_NONE;
  gadget_settings_board(&round, &settings, true, &board, map);
  CHECK(board.layout == GADGET_LAYOUT_NONE);
}

static bool bound(const gadget_board_t *board, uint8_t kind, gadget_input_t input) {
  for (int i = 0; i < board->control_count; i++) {
    if (board->controls[i].kind == kind && board->controls[i].input == input) return true;
  }
  return false;
}

static void test_bindings(void) {
  gadget_control_map_t map[GADGET_MAX_BINDINGS + 1];
  gadget_board_t board = {0};
  gadget_settings_t settings;
  gadget_settings_defaults(&settings);
#define BIND(gesture, input) \
  settings.binds[settings.bind_count++] = (gadget_bind_t){GADGET_PIN_BOOT, gesture, (input) + 1}

  /* A usable set replaces the board's own, and what cannot be is left out of it. */
  BIND(GADGET_GESTURE_TAP, GADGET_IN_UP);
  BIND(GADGET_GESTURE_DOUBLE, GADGET_IN_OK);
  BIND(GADGET_GESTURE_TRIPLE, GADGET_IN_BACK);
  BIND(GADGET_GESTURE_HOLD, GADGET_IN_APPROVE);
  BIND(GADGET_GESTURE_TAP, GADGET_IN_APPROVE);    /* approving is never a tap */
  BIND(GADGET_GESTURE_DOUBLE, GADGET_IN_STOP);    /* nor stopping a double press */
  BIND(GADGET_GESTURE_TAP, GADGET_IN_DECLINE);    /* nor declining a single one */
  BIND(GADGET_GESTURE_CW, GADGET_IN_DOWN);        /* a button does not turn */
  settings.binds[settings.bind_count++] = (gadget_bind_t){77, GADGET_GESTURE_TAP, GADGET_IN_OK + 1};
  settings.binds[settings.bind_count++] = (gadget_bind_t){GADGET_PIN_BOOT, GADGET_GESTURE_TAP, 0};
  gadget_settings_board(&fake_board, &settings, true, &board, map);
  CHECK(board.controls == map && board.control_count == 4);
  CHECK(bound(&board, GADGET_CONTROL_TAP, GADGET_IN_UP));
  CHECK(bound(&board, GADGET_CONTROL_DOUBLE_TAP, GADGET_IN_OK));
  CHECK(bound(&board, GADGET_CONTROL_TRIPLE_TAP, GADGET_IN_BACK));
  CHECK(bound(&board, GADGET_CONTROL_LONG, GADGET_IN_APPROVE));
  CHECK(gadget_board_has_input(&board, GADGET_IN_UP) &&
        !gadget_board_has_input(&board, GADGET_IN_DOWN) &&
        !gadget_board_has_input(&board, GADGET_IN_STOP));

  /* With no way left to open a thread, or to move, the board's own controls stand. */
  settings.bind_count = 0;
  BIND(GADGET_GESTURE_TAP, GADGET_IN_DOWN);
  BIND(GADGET_GESTURE_HOLD, GADGET_IN_APPROVE);
  gadget_settings_board(&fake_board, &settings, true, &board, map);
  CHECK(board.controls == fake_board.controls && board.control_count == fake_board.control_count);
  settings.bind_count = 0;
  BIND(GADGET_GESTURE_TAP, GADGET_IN_OK);
  gadget_settings_board(&fake_board, &settings, true, &board, map);
  CHECK(board.controls == fake_board.controls);

  /* A button with only a tap on it is a plain key, named after the button. */
  settings.bind_count = 0;
  BIND(GADGET_GESTURE_TAP, GADGET_IN_DOWN);
  BIND(GADGET_GESTURE_TAP, GADGET_IN_OK);
  gadget_settings_board(&fake_board, &settings, true, &board, map);
  CHECK(board.controls == map && board.control_count == 2);
  CHECK(map[0].kind == GADGET_CONTROL_BUTTON && strcmp(map[0].label, "BOOT") == 0);
#undef BIND

  /* What the board says of itself in `hello`. */
  gadget_control_info_t controls[GADGET_MAX_CONTROLS];
  CHECK(gadget_board_controls(&fake_board, controls) == 1);
  CHECK(controls[0].control == GADGET_PIN_BOOT && !controls[0].dial);
  CHECK_STR(controls[0].name, "BOOT");
}

static void test_timing_floors(void) {
  gadget_settings_t settings;
  start(false);
  /* As quick as the contract allows: taps and plain holds follow, a hold that answers does not. */
  gadget_settings_defaults(&settings);
  settings.multi_ms = GADGET_MULTI_MS_MIN;
  settings.hold_ms = GADGET_HOLD_MS_MIN;
  gadget_app_configure(&app, &settings);
  go_online();
  CHECK(app.board.multi_ms == GADGET_MULTI_MS_MIN && app.board.hold_ms == GADGET_HOLD_MS_MIN);
  CHECK(gadget_app_hold_ms(&app) == GADGET_HOLD_MS);
  presses(2);
  run(GADGET_MULTI_MS_MIN);
  CHECK_STR(gadget_app_detail_row(&app)->id, "asked");
  run(GADGET_ANSWER_ARM_MS);
  fake.sent_count = 0;
  button(true);
  run(GADGET_ANSWER_HOLD_MS - 40);
  CHECK(fake.sent_count == 0);
  run(60);
  CHECK(fake.sent_count == 1 && strstr(fake.sent[0], "\"approve\"") != NULL);
  button(false);

  /* As slow as it allows: everything waits that long. */
  settings.hold_ms = GADGET_HOLD_MS_MAX;
  gadget_app_configure(&app, &settings);
  CHECK(gadget_app_hold_ms(&app) == GADGET_HOLD_MS_MAX);
  CHECK(app.controls.board == &app.board);
}

static void test_config_applies_and_persists(void) {
  char stored[GADGET_SETTINGS_TEXT_SIZE];
  start(false);
  CHECK(fake.rotation == 0 && app.board.layout == GADGET_LAYOUT_TALL);
  go_online();
  /* The board is described as built, with its one button and what it does unasked. */
  CHECK(strstr(fake.sent[0], "\"w\":172,\"h\":320") != NULL);
  CHECK(strstr(fake.sent[0], "\"rotate\":true") != NULL);
  CHECK(strstr(fake.sent[0], "\"controls\":[{\"id\":9,\"kind\":\"button\",\"label\":\"BOOT\"}]") !=
        NULL);
  CHECK(strstr(fake.sent[0], "{\"c\":9,\"g\":\"triple\",\"a\":\"decline\"}") != NULL);
  CHECK(strstr(fake.sent[0], "{\"c\":9,\"g\":\"hold\",\"a\":\"stop\"}") != NULL);

  fake_event(GADGET_LINK_FRAME,
             "{\"t\":\"config\",\"rotation\":1,\"screen\":40,\"led\":{\"brightness\":10,\"show\":"
             "\"all\",\"pattern\":\"solid\"},\"colors\":{\"approval\":\"00ff00\"},\"press\":{"
             "\"multiMs\":400,\"holdMs\":800,\"debounceMs\":30},\"binds\":[]}");
  run(0);
  CHECK(fake.rotation == 1 && fake.brightness == 40);
  CHECK(app.board.layout == GADGET_LAYOUT_WIDE && app.board.width == 320);
  CHECK(app.hal.board == &app.board && app.built->width == 172);
  CHECK(app.board.multi_ms == 400 && app.board.hold_ms == 800 && app.board.debounce_ms == 30);
  CHECK(app.settings.colors[GADGET_COLOR_APPROVAL] == 0x00FF00);
  CHECK(fake_get(NULL, "config", stored, sizeof(stored)));
  /* The light is the owner's green at a tenth, steady. */
  run(200);
  CHECK(fake.led[0] == 0 && fake.led[1] == 25 && fake.led[2] == 0);
  /* Dimming scales with the setting; it does not stop the screen dimming. */
  run(GADGET_EXTERNAL_DIM_MS);
  CHECK(fake.brightness == 40 * GADGET_DIM_PERCENT / 100);
  /* The same settings again change nothing. */
  int turns = fake.rotations;
  fake_event(GADGET_LINK_FRAME,
             "{\"t\":\"config\",\"rotation\":1,\"screen\":40,\"led\":{\"brightness\":10,\"show\":"
             "\"all\",\"pattern\":\"solid\"},\"colors\":{\"approval\":\"00ff00\"},\"press\":{"
             "\"multiMs\":400,\"holdMs\":800,\"debounceMs\":30},\"binds\":[]}");
  run(0);
  CHECK(fake.rotations == turns);

  /* After a restart the gadget is turned the same way before it has heard from anyone. */
  start(true);
  CHECK(fake.rotation == 1 && app.board.layout == GADGET_LAYOUT_WIDE);
  CHECK(app.settings.screen == 40 && app.board.hold_ms == 800 && app.link == GADGET_LINK_IDLE);

  /* Settings another firmware left behind are not trusted. */
  fake_set(NULL, "config", "7f00");
  start(true);
  CHECK(fake.rotation == 0 && app.board.layout == GADGET_LAYOUT_TALL && app.settings.screen == 100);
}

static void test_press_feedback(void) {
  start(false);
  go_online();
  CHECK(!view().visible);

  /* Each press is counted as it lands; the run is read once nothing more can follow. */
  button(true);
  CHECK(view().visible && view().pips == 1 && view().pips_of == 3 && view().label == NULL);
  CHECK(view().hold_percent == 0);
  run(60);
  button(false);
  run(80);
  CHECK(view().pips == 1 && view().label == NULL);
  button(true);
  CHECK(view().pips == 2);
  run(60);
  button(false);
  run(GADGET_DOUBLE_TAP_MS + 20);
  CHECK(view().visible && view().pips == 2);
  CHECK_STR(view().label, "Open");
  CHECK_STR(gadget_app_detail_row(&app)->id, "asked");
  run(GADGET_PRESS_LINGER_MS);
  CHECK(!view().visible);

  /* A hold fills once it has outlasted a tap, in the colour of what it will do. */
  run(GADGET_ANSWER_ARM_MS);
  button(true);
  run(GADGET_PRESS_GRACE_MS - 40);
  CHECK(view().hold_percent == 0);
  run(GADGET_LONG_PRESS_MS / 2);
  CHECK(view().hold_percent > 30 && view().hold_percent < 100);
  CHECK(view().tone == GADGET_TONE_GOOD && view().label == NULL);
  int haptics = fake.haptic_starts;
  run(GADGET_LONG_PRESS_MS / 2);
  CHECK(view().hold_percent == 100 && view().tone == GADGET_TONE_GOOD && view().pips_of == 0);
  CHECK_STR(view().label, "Approve");
  CHECK(fake.haptic_starts == haptics + 1);
  button(false);
  run(GADGET_PRESS_LINGER_MS + 50);
  CHECK(!view().visible);

  /* Three presses on an approval read as a decline; on a working thread as nothing, and the
     count is still shown. */
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"ack\",\"id\":1,\"ok\":true}");
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"gone\",\"id\":\"asked\"}");
  run(0);
  presses(2);
  run(GADGET_DOUBLE_TAP_MS);
  CHECK_STR(gadget_app_detail_row(&app)->id, "worker");
  run(GADGET_PRESS_LINGER_MS);
  presses(3);
  CHECK(view().visible && view().pips == 3 && view().label == NULL);
  run(GADGET_PRESS_LINGER_MS);
  button(true);
  run(GADGET_LONG_PRESS_MS / 2);
  CHECK(view().tone == GADGET_TONE_BAD && view().hold_percent > 0);
  button(false);
  CHECK(view().hold_percent == 0);

  /* A dark screen shows nothing, and the press that wakes it is not named. */
  fake.external = false;
  run(GADGET_BATTERY_SCREEN_OFF_MS + 2000);
  CHECK(fake.asleep);
  button(true);
  CHECK(!view().visible || view().label == NULL);
  button(false);
}

int main(void) {
  test_clamping();
  test_storage();
  test_rotation();
  test_bindings();
  test_timing_floors();
  test_config_applies_and_persists();
  test_press_feedback();
  return TEST_RESULT();
}
