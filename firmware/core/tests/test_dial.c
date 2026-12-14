/* The M5Dial's real board file, driven the way the port does: encoder detents, the button under
   the dial, and the clicks its touch buttons send. */
#include "m5stack-dial.h"

#include "gadget/app.h"

#include "fake_hal.h"
#include "test.h"

static gadget_app_t app;
static gadget_controls_t controls;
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
    gadget_controls_tick(&controls, &app.inputs, fake.now);
    gadget_app_tick(&app);
    if (gadget_app_detail_row(&app) != NULL) {
      gadget_app_ask_shown(&app, gadget_app_detail_row(&app), ask_steps);
    }
    if (fake.now >= end) break;
  }
}

static void turn(int detents) {
  gadget_controls_turn(&controls, &app.inputs, GADGET_PIN_ENCODER_A, detents);
  run(0);
}

static void dial(bool down) {
  gadget_controls_button(&controls, &app.inputs, GADGET_PIN_DIAL, down, fake.now);
  run(0);
}

static void press(void) {
  dial(true);
  run(60);
  dial(false);
  run(GADGET_DOUBLE_TAP_MS + 20);
}

static void double_press(void) {
  dial(true);
  run(60);
  dial(false);
  run(100);
  press();
}

static void hold(void) {
  dial(true);
  run(GADGET_LONG_PRESS_MS + 100);
  dial(false);
  run(20);
}

static void touch(gadget_input_t input) {
  gadget_input_click(&app.inputs, input);
  run(0);
}

static const char *detail_id(void) {
  gadget_row_t *row = gadget_app_detail_row(&app);
  return row != NULL ? row->id : "";
}

int main(void) {
  gadget_hal_t hal = fake_hal();
  fake.now = 1000;
  fake_set(NULL, "url", "http://127.0.0.1:1");
  fake_set(NULL, "token", "gdt_test");
  gadget_app_init(&app, &hal, "0.1.0");
  gadget_controls_init(&controls, hal.board);
  CHECK(hal.board->touch && hal.board->buzzer && !hal.board->speaker);
  CHECK(gadget_board_has_input(hal.board, GADGET_IN_UP));
  CHECK(gadget_board_has_input(hal.board, GADGET_IN_DECLINE));
  run(0);
  fake_event(GADGET_LINK_OPENED, NULL);
  fake_event(GADGET_LINK_FRAME, WELCOME);
  fake_event(GADGET_LINK_FRAME, ASKED);
  fake_event(GADGET_LINK_FRAME, WORKER);
  run(0);
  CHECK(app.model.conn == GADGET_CONN_ONLINE);
  /* The buzzer is not a speaker: nothing is offered to the server. */
  CHECK(strstr(fake.sent[0], "\"speaker\":true") == NULL);
  fake.sent_count = 0;

  /* Clockwise moves down and stops at the last row; anticlockwise comes back. */
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "asked");
  turn(1);
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "worker");
  turn(3);
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "worker");
  turn(-1);
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "asked");

  /* A hold on the board only opens the row. */
  hold();
  CHECK_STR(detail_id(), "asked");
  CHECK(fake.sent_count == 0);
  double_press();
  CHECK(app.view == GADGET_VIEW_BOARD);

  /* In an ask the dial scrolls, and neither a hold nor a touch answers before its end. */
  ask_steps = 2;
  press();
  CHECK_STR(detail_id(), "asked");
  run(GADGET_ANSWER_ARM_MS);
  hold();
  CHECK(fake.sent_count == 0 && app.note_kind == GADGET_NOTE_ERROR);
  touch(GADGET_IN_APPROVE);
  touch(GADGET_IN_DECLINE);
  CHECK(fake.sent_count == 0);
  turn(1);
  CHECK(app.scroll == 1);
  turn(5);
  CHECK(app.scroll == 2);
  turn(-1);
  CHECK(app.scroll == 1);
  turn(1);
  hold();
  CHECK(fake.sent_count == 1);
  CHECK_STR(fake.sent[0],
            "{\"t\":\"approve\",\"id\":1,\"thread\":\"asked\",\"request\":\"req-1\"}");
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"ack\",\"id\":1,\"ok\":true}");
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"gone\",\"id\":\"asked\"}");
  run(0);
  CHECK(app.view == GADGET_VIEW_BOARD);

  /* A touch on Stop is as guarded as a key: not from the press that opened the screen. */
  ask_steps = 0;
  press();
  CHECK_STR(detail_id(), "worker");
  touch(GADGET_IN_STOP);
  CHECK(fake.sent_count == 1);
  run(GADGET_ANSWER_ARM_MS);
  hold();
  CHECK(fake.sent_count == 2);
  CHECK_STR(fake.sent[1], "{\"t\":\"stop\",\"id\":2,\"thread\":\"worker\"}");
  touch(GADGET_IN_BACK);
  CHECK(app.view == GADGET_VIEW_BOARD);
  return TEST_RESULT();
}
