#include "gadget/app.h"

#include "fake_hal.h"
#include "test.h"

static gadget_app_t app;

#define WELCOME                                                                                 \
  "{\"t\":\"welcome\",\"v\":1,\"name\":\"Desk\",\"time\":1,\"can\":{\"respond\":true,\"stop\":" \
  "true,\"send\":false}}"
#define ASKED(request)                                                                            \
  "{\"t\":\"thread\",\"row\":{\"id\":\"asked\",\"title\":\"Deploy\",\"project\":\"p\",\"phase\":" \
  "\"approval\",\"request\":\"" request "\",\"ask\":\"Run rm?\",\"at\":5}}"
#define WORKER                                                                                    \
  "{\"t\":\"thread\",\"row\":{\"id\":\"worker\",\"title\":\"Build\",\"project\":\"p\",\"phase\":" \
  "\"working\",\"at\":4}}"

static int ask_steps;

/* Stands in for the screens: after each tick it reports the ask it would have drawn. */
static void tick(void) {
  gadget_app_tick(&app);
  if (gadget_app_detail_row(&app) != NULL) {
    gadget_app_ask_shown(&app, gadget_app_detail_row(&app), ask_steps);
  }
}

static void run(uint64_t ms) {
  for (uint64_t end = fake.now + ms; fake.now < end; fake.now += 10) tick();
  tick();
}

static void press(gadget_input_t input) {
  gadget_input_push(&app.inputs, input, GADGET_EDGE_PRESS);
  run(0);
}

static void release(gadget_input_t input) {
  gadget_input_push(&app.inputs, input, GADGET_EDGE_RELEASE);
  run(0);
}

static void tap(gadget_input_t input) {
  press(input);
  run(50);
  release(input);
}

static void hold(gadget_input_t input) {
  press(input);
  run(GADGET_HOLD_MS + 50);
  release(input);
}

static void start(bool paired) {
  gadget_hal_t hal = fake_hal();
  fake.now = 1000;
  fake_set(NULL, "url", "http://127.0.0.1:1");
  if (paired) fake_set(NULL, "token", "gdt_test");
  gadget_app_init(&app, &hal, "0.1.0");
  ask_steps = 0;
}

static void go_online(void) {
  start(true);
  run(0);
  CHECK(fake.connects == 1 && app.model.conn == GADGET_CONN_CONNECTING);
  fake_event(GADGET_LINK_OPENED, NULL);
  run(0);
  CHECK(fake.sent_count == 1 && strstr(fake.sent[0], "\"t\":\"hello\"") != NULL);
  CHECK(strstr(fake.sent[0], "\"rows\":5") != NULL && strstr(fake.sent[0], "\"w\":172") != NULL);
  fake_event(GADGET_LINK_FRAME, WELCOME);
  fake_event(GADGET_LINK_FRAME, ASKED("req-1"));
  fake_event(GADGET_LINK_FRAME, WORKER);
  run(0);
  CHECK(app.model.conn == GADGET_CONN_ONLINE && gadget_model_count(&app.model) == 2);
  /* Online with a battery reports it once. */
  CHECK(fake.sent_count == 2 && strstr(fake.sent[1], "\"battery\":80") != NULL);
  fake.sent_count = 0;
}

static const char *last_sent(void) {
  return fake.sent_count > 0 ? fake.sent[fake.sent_count - 1] : "";
}

static void test_backoff(void) {
  uint32_t previous = 0;
  for (unsigned attempt = 0; attempt < 12; attempt++) {
    uint32_t most = gadget_backoff_ms(attempt, 0);
    uint32_t least = most;
    for (uint32_t random = 0; random < 20000; random += 37) {
      uint32_t delay = gadget_backoff_ms(attempt, random);
      CHECK(delay <= most);
      if (delay < least) least = delay;
    }
    CHECK(most <= GADGET_BACKOFF_MAX_MS && most >= previous);
    CHECK(least >= most - most / 4 && least < most);
    previous = most;
  }
  CHECK(gadget_backoff_ms(0, 0) == GADGET_BACKOFF_MIN_MS);
  CHECK(gadget_backoff_ms(3, 0) == 8000);
  CHECK(gadget_backoff_ms(40, 0) == GADGET_BACKOFF_MAX_MS);
}

static void test_pairing(void) {
  start(false);
  run(100);
  CHECK(app.model.conn == GADGET_CONN_UNPAIRED && fake.connects == 0);
  fake.post_status = 400;
  CHECK(!gadget_app_pair(&app, "BADCODE1", "Sim"));
  CHECK(app.model.conn == GADGET_CONN_UNPAIRED && app.note_kind == GADGET_NOTE_ERROR);

  fake.post_status = 200;
  strcpy(fake.post_body, "{\"id\":\"g\",\"name\":\"Desk\",\"token\":\"gdt_new\"}");
  CHECK(gadget_app_pair(&app, "ABCD2345", "Sim"));
  CHECK(strstr(fake.post_request, "\"code\":\"ABCD2345\"") != NULL);
  CHECK(strstr(fake.post_request, "\"board\":\"test-board\"") != NULL);
  char token[64] = "";
  CHECK(fake_get(NULL, "token", token, sizeof(token)));
  CHECK_STR(token, "gdt_new");
  run(0);
  CHECK(fake.connects == 1);
}

static void test_never_blind(void) {
  go_online();
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "asked");

  /* From the board nothing answers, however the keys are pressed. */
  hold(GADGET_IN_OK);
  CHECK(fake.sent_count == 0 && app.view == GADGET_VIEW_BOARD);
  gadget_input_click(&app.inputs, GADGET_IN_APPROVE);
  run(0);
  CHECK(fake.sent_count == 0 && app.view == GADGET_VIEW_DETAIL);
  /* The press that opened the ask cannot also answer it, and neither can one right behind it. */
  gadget_input_click(&app.inputs, GADGET_IN_APPROVE);
  run(0);
  CHECK(fake.sent_count == 0);
  run(GADGET_ANSWER_ARM_MS);
  tap(GADGET_IN_OK);
  CHECK(fake.sent_count == 0);

  /* A new request arriving under a held key is not the one the owner was reading. */
  press(GADGET_IN_OK);
  run(300);
  fake_event(GADGET_LINK_FRAME, ASKED("req-2"));
  run(GADGET_HOLD_MS);
  release(GADGET_IN_OK);
  CHECK(fake.sent_count == 0 && app.view == GADGET_VIEW_DETAIL);

  hold(GADGET_IN_OK);
  CHECK(fake.sent_count == 1);
  CHECK_STR(last_sent(), "{\"t\":\"approve\",\"id\":1,\"thread\":\"asked\",\"request\":\"req-2\"}");
  CHECK(gadget_model_pending_for(&app.model, "asked"));
  /* One answer at a time. */
  hold(GADGET_IN_OK);
  CHECK(fake.sent_count == 1);

  fake_event(
      GADGET_LINK_FRAME,
      "{\"t\":\"ack\",\"id\":1,\"ok\":false,\"error\":\"That request is no longer waiting.\"}");
  run(0);
  CHECK(!gadget_model_pending_for(&app.model, "asked"));
  CHECK(app.note_kind == GADGET_NOTE_ERROR);
  CHECK_STR(app.note, "That request is no longer waiting.");
  run(5000);
  CHECK(app.note_kind == GADGET_NOTE_NONE);

  hold(GADGET_IN_BACK);
  CHECK(fake.sent_count == 2 && strstr(last_sent(), "\"t\":\"decline\"") != NULL);
  CHECK(app.view == GADGET_VIEW_DETAIL);
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"ack\",\"id\":2,\"ok\":true}");
  run(0);
  CHECK(app.note_kind == GADGET_NOTE_OK);
  CHECK_STR(app.note, "Declined");

  /* No ack is not a yes. */
  run(5000);
  fake_event(GADGET_LINK_FRAME, ASKED("req-3"));
  run(1000);
  hold(GADGET_IN_OK);
  CHECK(fake.sent_count == 3);
  run(GADGET_ACK_TIMEOUT_MS);
  CHECK(app.note_kind == GADGET_NOTE_ERROR && !gadget_model_pending_for(&app.model, "asked"));

  /* An ask longer than the screen has to be scrolled through before it can be answered. */
  fake_event(GADGET_LINK_FRAME, ASKED("req-4"));
  ask_steps = 2;
  run(1000);
  hold(GADGET_IN_OK);
  CHECK(fake.sent_count == 3);
  tap(GADGET_IN_DOWN);
  tap(GADGET_IN_DOWN);
  hold(GADGET_IN_OK);
  CHECK(fake.sent_count == 4 && strstr(last_sent(), "\"request\":\"req-4\"") != NULL);

  tap(GADGET_IN_BACK);
  CHECK(app.view == GADGET_VIEW_BOARD);

  /* With no screen to show the ask, there is nothing to answer. */
  tap(GADGET_IN_OK);
  CHECK(app.view == GADGET_VIEW_DETAIL);
  app.shown = false;
  gadget_app_tick(&app);
  gadget_input_push(&app.inputs, GADGET_IN_APPROVE, GADGET_EDGE_PRESS);
  gadget_app_tick(&app);
  CHECK(fake.sent_count == 4);
}

static void test_stop_and_summary(void) {
  char hint[96];
  go_online();
  tap(GADGET_IN_DOWN);
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "worker");
  tap(GADGET_IN_OK);
  CHECK_STR(gadget_app_detail_row(&app)->id, "worker");
  gadget_app_hint(&app, hint, sizeof(hint));
  CHECK_STR(hint, "Hold Back: stop");
  hold(GADGET_IN_OK);
  CHECK(fake.sent_count == 0);
  hold(GADGET_IN_BACK);
  CHECK_STR(last_sent(), "{\"t\":\"stop\",\"id\":1,\"thread\":\"worker\"}");
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"ack\",\"id\":1,\"ok\":true}");
  run(0);

  press(GADGET_IN_TALK);
  release(GADGET_IN_TALK);
  CHECK_STR(last_sent(), "{\"t\":\"summarize\",\"id\":2,\"thread\":\"worker\"}");
  CHECK(app.model.summary_state == GADGET_SUMMARY_WAITING);
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"ack\",\"id\":2,\"ok\":true}");
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"summary\",\"thread\":\"worker\",\"text\":\"Half way.\"}");
  run(0);
  CHECK(app.model.summary_state == GADGET_SUMMARY_READY);
  CHECK_STR(app.model.summary_text, "Half way.");

  fake_event(GADGET_LINK_FRAME, "{\"t\":\"gone\",\"id\":\"worker\"}");
  run(0);
  CHECK(app.view == GADGET_VIEW_BOARD && gadget_model_count(&app.model) == 1);

  tap(GADGET_IN_OK);
  gadget_app_hint(&app, hint, sizeof(hint));
  CHECK_STR(hint, "Hold OK: approve\nHold Back: decline");
}

#define ROW(id, phase, extra, at)               \
  "{\"t\":\"thread\",\"row\":{\"id\":\"" id     \
  "\",\"title\":\"Renamed\",\"project\":\"p\"," \
  "\"phase\":\"" phase "\"," extra "\"at\":" at "}}"

static void test_hold_through_updates(void) {
  /* The shown thread reported again, with nothing about its ask changed, leaves a hold alone. */
  go_online();
  tap(GADGET_IN_DOWN);
  tap(GADGET_IN_OK);
  run(GADGET_ANSWER_ARM_MS);
  press(GADGET_IN_BACK);
  run(200);
  fake_event(GADGET_LINK_FRAME, ROW("worker", "working", "", "9"));
  run(200);
  fake_event(GADGET_LINK_FRAME, ROW("worker", "working", "", "10"));
  run(GADGET_HOLD_MS);
  release(GADGET_IN_BACK);
  CHECK_STR(last_sent(), "{\"t\":\"stop\",\"id\":1,\"thread\":\"worker\"}");
  CHECK(app.view == GADGET_VIEW_DETAIL);

  go_online();
  tap(GADGET_IN_OK);
  run(GADGET_ANSWER_ARM_MS);
  press(GADGET_IN_OK);
  run(200);
  fake_event(GADGET_LINK_FRAME,
             ROW("asked", "approval", "\"request\":\"req-1\",\"ask\":\"Run rm?\",", "9"));
  run(GADGET_HOLD_MS);
  release(GADGET_IN_OK);
  CHECK_STR(last_sent(), "{\"t\":\"approve\",\"id\":1,\"thread\":\"asked\",\"request\":\"req-1\"}");

  /* A thread that became something else under the key is not what the owner held it for. */
  go_online();
  tap(GADGET_IN_DOWN);
  tap(GADGET_IN_OK);
  run(GADGET_ANSWER_ARM_MS);
  press(GADGET_IN_BACK);
  run(200);
  fake_event(GADGET_LINK_FRAME, ROW("worker", "done", "", "9"));
  run(100);
  fake_event(GADGET_LINK_FRAME, ROW("worker", "working", "", "10"));
  run(GADGET_HOLD_MS);
  release(GADGET_IN_BACK);
  CHECK(fake.sent_count == 0);
  hold(GADGET_IN_BACK);
  CHECK(fake.sent_count == 1 && strstr(last_sent(), "\"t\":\"stop\"") != NULL);
}

static void test_reconnect(void) {
  go_online();
  tap(GADGET_IN_OK);
  run(GADGET_ANSWER_ARM_MS);
  hold(GADGET_IN_OK);
  CHECK(fake.sent_count == 1);

  fake.random = 0;
  fake_event(GADGET_LINK_CLOSED, NULL);
  run(0);
  CHECK(app.model.conn == GADGET_CONN_OFFLINE && fake.closes == 1);
  CHECK(app.note_kind == GADGET_NOTE_ERROR && !gadget_model_pending_for(&app.model, "asked"));
  CHECK(gadget_model_count(&app.model) == 2);
  uint64_t dropped = fake.now;
  /* Offline, the ask can still be read and nothing can be sent. */
  hold(GADGET_IN_OK);
  CHECK(fake.sent_count == 1);

  uint32_t expected[] = {1000, 2000, 4000, 8000, 16000, 30000, 30000};
  int connects = fake.connects;
  for (int i = 0; i < 7; i++) {
    while (fake.connects == connects) run(0), fake.now += 10;
    uint64_t waited = fake.now - dropped;
    CHECK(waited >= expected[i] && waited <= expected[i] + 2000);
    connects = fake.connects;
    fake_event(GADGET_LINK_CLOSED, NULL);
    run(0);
    dropped = fake.now;
  }

  while (fake.connects == connects) run(0), fake.now += 10;
  fake_event(GADGET_LINK_OPENED, NULL);
  fake_event(GADGET_LINK_FRAME, WELCOME);
  fake_event(GADGET_LINK_FRAME, WORKER);
  run(0);
  CHECK(app.model.conn == GADGET_CONN_ONLINE && app.attempt == 0);
  CHECK(gadget_model_count(&app.model) == 2);
  run(GADGET_SYNC_WINDOW_MS);
  CHECK(gadget_model_count(&app.model) == 1 && app.view != GADGET_VIEW_DETAIL);

  /* Pings keep it up; 45 s of nothing drops it. */
  for (int i = 0; i < 5; i++) {
    run(GADGET_PING_INTERVAL_MS);
    fake_event(GADGET_LINK_FRAME, "{\"t\":\"ping\"}");
  }
  run(0);
  CHECK(app.model.conn == GADGET_CONN_ONLINE);
  run(GADGET_SILENCE_MS - 1000);
  CHECK(app.model.conn == GADGET_CONN_ONLINE);
  run(1000);
  CHECK(app.model.conn != GADGET_CONN_ONLINE);

  /* A server that accepts the socket and never says welcome is dropped too. */
  connects = fake.connects;
  while (fake.connects == connects) run(0), fake.now += 10;
  fake_event(GADGET_LINK_OPENED, NULL);
  int closes = fake.closes;
  run(GADGET_HELLO_TIMEOUT_MS);
  CHECK(fake.closes == closes + 1 && app.model.conn == GADGET_CONN_OFFLINE);
}

static void test_unpairing(void) {
  char token[64];
  go_online();
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"bye\",\"reason\":\"revoked\",\"v\":1}");
  run(0);
  CHECK(app.model.conn == GADGET_CONN_UNPAIRED && gadget_model_count(&app.model) == 0);
  CHECK(!fake_get(NULL, "token", token, sizeof(token)));
  run(120000);
  CHECK(fake.connects == 1);

  start(true);
  run(0);
  fake_event(GADGET_LINK_REJECTED, NULL);
  run(0);
  CHECK(app.model.conn == GADGET_CONN_UNPAIRED);
  CHECK(!fake_get(NULL, "token", token, sizeof(token)));

  start(true);
  run(0);
  fake_event(GADGET_LINK_OPENED, NULL);
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"bye\",\"reason\":\"version\",\"v\":2}");
  run(0);
  CHECK(app.model.conn == GADGET_CONN_UPDATE && app.server_version == 2);
  CHECK(fake_get(NULL, "token", token, sizeof(token)));
  run(GADGET_UPDATE_RETRY_MS - 1000);
  CHECK(fake.connects == 1 && app.model.conn == GADGET_CONN_UPDATE);
  run(2000);
  CHECK(fake.connects == 2 && app.model.conn == GADGET_CONN_UPDATE);
  fake_event(GADGET_LINK_OPENED, NULL);
  fake_event(GADGET_LINK_FRAME, WELCOME);
  run(0);
  CHECK(app.model.conn == GADGET_CONN_ONLINE);

  /* A new server address drops the link to the old one and dials the new one. */
  int closes = fake.closes;
  gadget_app_set_url(&app, "http://127.0.0.1:2");
  run(0);
  CHECK(fake.closes == closes + 1 && fake.connects == 3);
}

static void test_screen_power(void) {
  go_online();
  fake.external = false;
  run(GADGET_BATTERY_SCREEN_OFF_MS + 100);
  CHECK(fake.asleep);
  /* The press that wakes the screen selects nothing and opens nothing. */
  tap(GADGET_IN_OK);
  CHECK(!fake.asleep && app.view == GADGET_VIEW_BOARD);
  tap(GADGET_IN_OK);
  CHECK(app.view == GADGET_VIEW_DETAIL);
  tap(GADGET_IN_BACK);

  fake_event(GADGET_LINK_FRAME, "{\"t\":\"ping\"}");
  run(GADGET_BATTERY_SCREEN_OFF_MS + 100);
  CHECK(fake.asleep);
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"ping\"}");
  run(100);
  CHECK(fake.asleep);
  fake_event(GADGET_LINK_FRAME, ASKED("req-9"));
  run(100);
  CHECK(!fake.asleep);

  /* A power key darkens the screen even on USB. The next press only wakes it, and so does a
     thread that starts to need the owner. */
  fake.external = true;
  tap(GADGET_IN_SLEEP);
  CHECK(fake.asleep);
  run(1000);
  CHECK(fake.asleep);
  tap(GADGET_IN_OK);
  CHECK(!fake.asleep && fake.brightness == 100 && app.view == GADGET_VIEW_BOARD);
  tap(GADGET_IN_SLEEP);
  CHECK(fake.asleep);
  tap(GADGET_IN_SLEEP);
  CHECK(!fake.asleep);
  tap(GADGET_IN_SLEEP);
  fake_event(GADGET_LINK_FRAME, ASKED("req-10"));
  run(100);
  CHECK(!fake.asleep);

  run(GADGET_EXTERNAL_DIM_MS + 100);
  CHECK(!fake.asleep && fake.brightness == GADGET_DIM_PERCENT);
  tap(GADGET_IN_DOWN);
  CHECK(fake.brightness == 100);
}

static void test_quiet_toggle(void) {
  char value[4];
  go_online();
  hold(GADGET_IN_BACK);
  CHECK(app.model.quiet && fake_get(NULL, "quiet", value, sizeof(value)));
  hold(GADGET_IN_BACK);
  CHECK(!app.model.quiet && !fake_get(NULL, "quiet", value, sizeof(value)));
}

enum { ONE_BUTTON, KNOB };
static const gadget_control_map_t one_button_map[] = {
    {ONE_BUTTON, GADGET_CONTROL_TAP, GADGET_IN_DOWN, "Tap"},
    {ONE_BUTTON, GADGET_CONTROL_DOUBLE_TAP, GADGET_IN_OK, "Double tap"},
    {ONE_BUTTON, GADGET_CONTROL_LONG, GADGET_IN_BACK, "Hold"},
    {KNOB, GADGET_CONTROL_TURN_CW, GADGET_IN_DOWN, "Turn"},
    {KNOB, GADGET_CONTROL_TURN_CCW, GADGET_IN_UP, "Turn"},
};
static const gadget_board_t one_button = {
    .name = "one-button",
    .controls = one_button_map,
    .control_count = 5,
    .multi_ms = GADGET_DOUBLE_TAP_MS,
    .hold_ms = GADGET_LONG_PRESS_MS};

static int drain(gadget_input_queue_t *queue, char *out) {
  static const char letters[] = "UDLROBTAXS";
  gadget_input_event_t event;
  int count = 0;
  while (gadget_input_pop(queue, &event)) {
    if (event.edge == GADGET_EDGE_PRESS) out[count++] = letters[event.input];
  }
  out[count] = '\0';
  return count;
}

static void test_controls(void) {
  gadget_controls_t controls;
  gadget_input_queue_t queue = {0};
  char seen[32];
  gadget_controls_init(&controls, &one_button);

  gadget_controls_button(&controls, &queue, ONE_BUTTON, true, 0);
  gadget_controls_button(&controls, &queue, ONE_BUTTON, false, 100);
  gadget_controls_tick(&controls, &queue, 200);
  CHECK(drain(&queue, seen) == 0);
  gadget_controls_tick(&controls, &queue, 100 + GADGET_DOUBLE_TAP_MS);
  drain(&queue, seen);
  CHECK_STR(seen, "D");

  gadget_controls_button(&controls, &queue, ONE_BUTTON, true, 1000);
  gadget_controls_button(&controls, &queue, ONE_BUTTON, false, 1080);
  gadget_controls_button(&controls, &queue, ONE_BUTTON, true, 1200);
  gadget_controls_button(&controls, &queue, ONE_BUTTON, false, 1280);
  gadget_controls_tick(&controls, &queue, 1280 + GADGET_DOUBLE_TAP_MS);
  drain(&queue, seen);
  CHECK_STR(seen, "O");

  gadget_controls_button(&controls, &queue, ONE_BUTTON, true, 3000);
  gadget_controls_tick(&controls, &queue, 3000 + GADGET_LONG_PRESS_MS);
  gadget_controls_button(&controls, &queue, ONE_BUTTON, false, 4000);
  gadget_controls_tick(&controls, &queue, 5000);
  drain(&queue, seen);
  CHECK_STR(seen, "B");

  gadget_controls_turn(&controls, &queue, KNOB, 2);
  gadget_controls_turn(&controls, &queue, KNOB, -1);
  drain(&queue, seen);
  CHECK_STR(seen, "DDU");
}

/* Time passing on a live link: the server pings often enough that it is never taken for dead. */
static void linger(uint64_t ms) {
  for (uint64_t end = fake.now + ms; fake.now < end;) {
    fake_event(GADGET_LINK_FRAME, "{\"t\":\"ping\"}");
    run(end - fake.now < 10000 ? end - fake.now : 10000);
  }
}

static void test_idle_face(void) {
  char hint[32];
  go_online();
  fake.external = true;
  /* Something is waiting for the owner, so the threads stay up however long nobody touches it. */
  linger(3 * GADGET_IDLE_AFTER_MS);
  CHECK(app.view == GADGET_VIEW_BOARD);
  CHECK(gadget_app_time_of_day(&app) == -1);

  fake_event(GADGET_LINK_FRAME,
             "{\"t\":\"welcome\",\"v\":1,\"name\":\"Desk\",\"time\":1797175052,\"offset\":-360,"
             "\"can\":{\"respond\":true,\"stop\":true,\"send\":false}}");
  fake_event(GADGET_LINK_FRAME, ROW("asked", "working", "", "6"));
  fake_event(GADGET_LINK_FRAME, WORKER);
  run(0);
  CHECK(gadget_app_time_of_day(&app) == 9 * 3600 + 17 * 60 + 32);
  linger(60000);
  CHECK(gadget_app_time_of_day(&app) == 9 * 3600 + 18 * 60 + 32);
  CHECK(app.view == GADGET_VIEW_IDLE && app.idle.tick > 0);
  CHECK(app.idle.motes[0].state != GADGET_MOTE_ABSENT);

  /* Playing with it keeps it up and says how to get back; nothing is ever sent from here. */
  fake.sent_count = 0;
  tap(GADGET_IN_DOWN);
  gadget_app_idle_hint(&app, hint, sizeof(hint));
  CHECK(app.view == GADGET_VIEW_IDLE);
  CHECK_STR(hint, "OK: threads");
  hold(GADGET_IN_OK);
  CHECK(app.view == GADGET_VIEW_IDLE && fake.sent_count == 0);
  tap(GADGET_IN_OK);
  CHECK(app.view == GADGET_VIEW_BOARD);
  tap(GADGET_IN_OK);
  CHECK(app.view == GADGET_VIEW_DETAIL);
  tap(GADGET_IN_BACK);

  /* A thread that starts to need the owner takes the screen back at once. */
  linger(GADGET_IDLE_AFTER_MS + 100);
  CHECK(app.view == GADGET_VIEW_IDLE);
  fake_event(GADGET_LINK_FRAME, ASKED("req-20"));
  run(0);
  CHECK(app.view == GADGET_VIEW_BOARD);
  fake_event(GADGET_LINK_FRAME, ROW("asked", "failed", "", "7"));
  linger(3 * GADGET_IDLE_AFTER_MS);
  CHECK(app.view == GADGET_VIEW_BOARD);
  /* Once the failure has been looked at, it may rest. */
  tap(GADGET_IN_DOWN);
  tap(GADGET_IN_UP);
  linger(GADGET_IDLE_AFTER_MS + 100);
  CHECK(app.view == GADGET_VIEW_IDLE);

  /* On battery the screen goes dark, and the pond stops with it. */
  fake.external = false;
  linger(GADGET_BATTERY_SCREEN_OFF_MS + 100);
  CHECK(fake.asleep && app.view == GADGET_VIEW_IDLE);
  uint32_t steps = app.idle.tick;
  run(5000);
  CHECK(app.idle.tick == steps);
  fake.external = true;

  /* Offline is never dressed up as all being well. */
  tap(GADGET_IN_DOWN);
  CHECK(app.view == GADGET_VIEW_IDLE);
  fake_event(GADGET_LINK_CLOSED, NULL);
  run(0);
  CHECK(app.view == GADGET_VIEW_BOARD);
  run(GADGET_IDLE_AFTER_MS + 100);
  CHECK(app.view == GADGET_VIEW_BOARD);
}

int main(void) {
  test_backoff();
  test_pairing();
  test_never_blind();
  test_stop_and_summary();
  test_hold_through_updates();
  test_reconnect();
  test_unpairing();
  test_screen_power();
  test_quiet_toggle();
  test_controls();
  test_idle_face();
  printf("core state: %zu bytes (model %zu) at %d rows\n", sizeof(gadget_app_t),
         sizeof(gadget_model_t), GADGET_CFG_ROWS);
  CHECK(sizeof(gadget_app_t) < 28 * 1024 || GADGET_CFG_ROWS > 16);
  return TEST_RESULT();
}
