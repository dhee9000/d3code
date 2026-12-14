/* The shipped Waveshare ESP32-C6-LCD-1.47 has one button. This drives its real board file through
   the gesture mapping and the app, the way the port does. */
#include "waveshare-esp32-c6-lcd-147.h"

#include "gadget/app.h"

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

static void tap(void) {
  button(true);
  run(60);
  button(false);
  run(GADGET_DOUBLE_TAP_MS + 20);
}

static void double_tap(void) {
  button(true);
  run(60);
  button(false);
  run(100);
  tap();
}

static void triple_tap(void) {
  for (int i = 0; i < 3; i++) {
    button(true);
    run(60);
    button(false);
    run(100);
  }
  run(GADGET_DOUBLE_TAP_MS);
}

static void long_press(void) {
  button(true);
  run(GADGET_LONG_PRESS_MS + 100);
  button(false);
  run(20);
}

static const char *detail_id(void) {
  gadget_row_t *row = gadget_app_detail_row(&app);
  return row != NULL ? row->id : "";
}

static const char *hint(void) {
  static char text[96];
  gadget_app_hint(&app, text, sizeof(text));
  return text;
}

int main(void) {
  gadget_hal_t hal = fake_hal();
  fake.now = 1000;
  fake_set(NULL, "url", "http://127.0.0.1:1");
  fake_set(NULL, "token", "gdt_test");
  gadget_app_init(&app, &hal, "0.1.0");
  CHECK(!gadget_board_has_input(hal.board, GADGET_IN_UP));
  CHECK(!gadget_board_has_input(hal.board, GADGET_IN_BACK));
  run(0);
  fake_event(GADGET_LINK_OPENED, NULL);
  fake_event(GADGET_LINK_FRAME, WELCOME);
  fake_event(GADGET_LINK_FRAME, ASKED);
  fake_event(GADGET_LINK_FRAME, WORKER);
  run(0);
  CHECK(app.model.conn == GADGET_CONN_ONLINE);
  fake.sent_count = 0;

  /* Tap walks the rows and comes round again. */
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "asked");
  tap();
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "worker");
  tap();
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "asked");

  /* Holding on the board opens the row and answers nothing, however long it lasts. */
  long_press();
  CHECK_STR(detail_id(), "asked");
  CHECK(fake.sent_count == 0);
  double_tap();
  CHECK(app.view == GADGET_VIEW_BOARD);
  tap();
  long_press();
  CHECK_STR(detail_id(), "worker");
  CHECK(fake.sent_count == 0);
  double_tap();
  CHECK(app.view == GADGET_VIEW_BOARD);
  tap();

  /* An ask longer than the screen: tap reads on and wraps, hold answers only at the end. */
  ask_steps = 2;
  double_tap();
  CHECK_STR(detail_id(), "asked");
  CHECK_STR(hint(), "Hold: approve\n3x tap: decline");
  run(GADGET_ANSWER_ARM_MS);
  long_press();
  CHECK(fake.sent_count == 0 && app.note_kind == GADGET_NOTE_ERROR);
  tap();
  tap();
  CHECK(app.scroll == 2);
  tap();
  CHECK(app.scroll == 0);
  tap();
  tap();
  long_press();
  CHECK(fake.sent_count == 1);
  CHECK_STR(fake.sent[0],
            "{\"t\":\"approve\",\"id\":1,\"thread\":\"asked\",\"request\":\"req-1\"}");
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"ack\",\"id\":1,\"ok\":true}");
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"gone\",\"id\":\"asked\"}");
  run(0);
  CHECK(app.view == GADGET_VIEW_BOARD);

  /* Three presses decline, under the same guards as approving: only an ask that has been read
     to its end, and never one that is not an approval. */
  fake_event(GADGET_LINK_FRAME, ASKED);
  run(0);
  if (strcmp(gadget_model_selected_row(&app.model)->id, "asked") != 0) tap();
  CHECK_STR(gadget_model_selected_row(&app.model)->id, "asked");
  triple_tap();
  CHECK_STR(detail_id(), "asked");
  CHECK(fake.sent_count == 1);
  ask_steps = 1;
  run(GADGET_ANSWER_ARM_MS);
  triple_tap();
  CHECK(fake.sent_count == 1 && app.note_kind == GADGET_NOTE_ERROR);
  tap();
  triple_tap();
  CHECK(fake.sent_count == 2);
  CHECK_STR(fake.sent[1],
            "{\"t\":\"decline\",\"id\":2,\"thread\":\"asked\",\"request\":\"req-1\"}");
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"ack\",\"id\":2,\"ok\":true}");
  fake_event(GADGET_LINK_FRAME, "{\"t\":\"gone\",\"id\":\"asked\"}");
  run(0);
  CHECK(app.view == GADGET_VIEW_BOARD);

  ask_steps = 0;
  double_tap();
  CHECK_STR(detail_id(), "worker");
  /* Nothing to decline on a thread that is only working. */
  triple_tap();
  CHECK(fake.sent_count == 2);
  CHECK_STR(hint(), "Hold: stop");
  long_press();
  CHECK(fake.sent_count == 3);
  CHECK_STR(fake.sent[2], "{\"t\":\"stop\",\"id\":3,\"thread\":\"worker\"}");
  double_tap();
  CHECK(app.view == GADGET_VIEW_BOARD);
  return TEST_RESULT();
}
