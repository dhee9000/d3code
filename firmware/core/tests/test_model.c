#include "gadget/model.h"

#include "test.h"

static gadget_model_t model;

static gadget_row_view_t row(const char *id, gadget_phase_t phase, int64_t at) {
  gadget_row_view_t view = {.id = id, .title = id, .project = "p", .phase = phase, .at = at};
  if (phase == GADGET_PHASE_APPROVAL || phase == GADGET_PHASE_INPUT) {
    view.request = "req-1";
    view.ask = "May I?";
  }
  return view;
}

static void add(const char *id, gadget_phase_t phase, int64_t at, uint64_t now) {
  gadget_row_view_t view = row(id, phase, at);
  CHECK(gadget_model_upsert(&model, &view, now));
}

static void check_order(const char *expected) {
  char actual[256] = "";
  for (int i = 0; i < gadget_model_count(&model); i++) {
    if (i > 0) strcat(actual, " ");
    strcat(actual, gadget_model_at(&model, i)->id);
  }
  CHECK_STR(actual, expected);
}

static void test_sorting(void) {
  gadget_model_init(&model);
  add("work-old", GADGET_PHASE_WORKING, 10, 0);
  add("done", GADGET_PHASE_DONE, 50, 0);
  add("work-new", GADGET_PHASE_WORKING, 20, 0);
  add("failed", GADGET_PHASE_FAILED, 5, 0);
  add("input", GADGET_PHASE_INPUT, 1, 0);
  add("approve-old", GADGET_PHASE_APPROVAL, 3, 0);
  add("approve-new", GADGET_PHASE_APPROVAL, 4, 0);
  check_order("approve-new approve-old input failed done work-new work-old");
  CHECK(gadget_model_attention_count(&model) == 3);
  CHECK(gadget_model_selected(&model) == 6);
  CHECK_STR(gadget_model_selected_row(&model)->id, "work-old");

  add("work-old", GADGET_PHASE_APPROVAL, 99, 0);
  check_order("work-old approve-new approve-old input failed done work-new");
  CHECK(gadget_model_selected(&model) == 0);
}

static void test_selection_holds_order(void) {
  gadget_model_init(&model);
  add("a", GADGET_PHASE_WORKING, 3, 0);
  add("b", GADGET_PHASE_WORKING, 2, 0);
  add("c", GADGET_PHASE_WORKING, 1, 0);
  gadget_model_select(&model, 1);
  gadget_model_hold_order(&model, true);

  add("c", GADGET_PHASE_APPROVAL, 9, 0);
  add("d", GADGET_PHASE_APPROVAL, 8, 0);
  check_order("a b c d");
  CHECK_STR(gadget_model_selected_row(&model)->id, "b");
  CHECK(gadget_model_selected(&model) == 1);

  gadget_model_hold_order(&model, false);
  check_order("c d a b");
  CHECK_STR(gadget_model_selected_row(&model)->id, "b");
  CHECK(gadget_model_selected(&model) == 3);

  CHECK(gadget_model_remove(&model, "b"));
  CHECK_STR(gadget_model_selected_row(&model)->id, "a");
  CHECK(gadget_model_remove(&model, "a"));
  CHECK(gadget_model_remove(&model, "c"));
  CHECK(gadget_model_remove(&model, "d"));
  CHECK(!gadget_model_remove(&model, "d"));
  CHECK(gadget_model_selected(&model) == -1 && gadget_model_selected_row(&model) == NULL);
  gadget_model_select(&model, 3);
  CHECK(gadget_model_selected(&model) == -1);
}

static void test_limits(void) {
  char id[8];
  char long_title[GADGET_TITLE_SIZE + 40];
  char long_ask[GADGET_ASK_SIZE];
  gadget_model_init(&model);
  for (int i = 0; i < GADGET_CFG_ROWS; i++) {
    snprintf(id, sizeof(id), "t%02d", i);
    add(id, GADGET_PHASE_WORKING, i, 0);
  }
  gadget_row_view_t extra = row("extra", GADGET_PHASE_APPROVAL, 1);
  CHECK(!gadget_model_upsert(&model, &extra, 0));
  CHECK(gadget_model_count(&model) == GADGET_CFG_ROWS);

  memset(long_title, 'T', sizeof(long_title) - 1);
  long_title[sizeof(long_title) - 1] = '\0';
  for (size_t i = 0; i + 3 < sizeof(long_ask); i += 3) memcpy(long_ask + i, "\xE6\x97\xA5", 3);
  long_ask[(sizeof(long_ask) - 1) / 3 * 3] = '\0';
  gadget_row_view_t big = row("t00", GADGET_PHASE_APPROVAL, 1);
  big.title = long_title;
  big.ask = long_ask;
  big.line = long_ask;
  CHECK(gadget_model_upsert(&model, &big, 0));
  gadget_row_t *stored = gadget_model_find(&model, "t00");
  CHECK(strlen(stored->title) == GADGET_TITLE_SIZE - 1);
  CHECK(strlen(stored->ask) <= GADGET_CFG_ASK_BYTES);
  CHECK(strlen(stored->ask) % 3 == 0);
  CHECK(strcmp(stored->ask + strlen(stored->ask) - 3, "...") == 0);
  CHECK(strlen(stored->ask) - 3 == gadget_utf8_clip(long_ask, GADGET_CFG_ASK_BYTES - 3));

  CHECK(strlen(stored->line) <= GADGET_CFG_LINE_BYTES && strlen(stored->line) % 3 == 0);
  CHECK(strcmp(stored->line + strlen(stored->line) - 3, "...") == 0);
  /* A row sent again without its line has none. */
  big.line = NULL;
  CHECK(gadget_model_upsert(&model, &big, 0) && stored->line[0] == '\0');

  /* The whole core state has to fit beside LVGL and Wi-Fi on a 512 KB board. */
  CHECK(sizeof(gadget_model_t) < 20 * 1024 || GADGET_CFG_ROWS > 16);
}

static void test_session(void) {
  gadget_model_init(&model);
  model.sync_until_ms = 0;
  gadget_model_welcome(&model, 1000);
  add("asked", GADGET_PHASE_APPROVAL, 1, 1100);
  add("old-done", GADGET_PHASE_DONE, 1, 1100);
  CHECK(gadget_model_find(&model, "asked")->alert);
  CHECK(!gadget_model_find(&model, "old-done")->alert &&
        gadget_model_find(&model, "old-done")->seen);
  gadget_model_settle(&model, 1000 + GADGET_SYNC_WINDOW_MS);
  add("new-done", GADGET_PHASE_DONE, 2, 9000);
  CHECK(gadget_model_find(&model, "new-done")->alert);
  add("worker", GADGET_PHASE_WORKING, 2, 9000);
  CHECK(!gadget_model_find(&model, "worker")->alert);

  gadget_model_find(&model, "asked")->alert = false;
  gadget_model_mark_seen(&model, gadget_model_find(&model, "asked"));
  gadget_model_select(&model, 0);

  /* A reconnect repeats what is still true and leaves out what is not. */
  gadget_model_welcome(&model, 20000);
  CHECK(gadget_model_count(&model) == 4);
  add("asked", GADGET_PHASE_APPROVAL, 1, 20100);
  CHECK(gadget_model_find(&model, "asked")->seen && !gadget_model_find(&model, "asked")->alert);
  add("worker", GADGET_PHASE_FAILED, 3, 20100);
  CHECK(gadget_model_find(&model, "worker")->alert);
  gadget_model_settle(&model, 20000 + GADGET_SYNC_WINDOW_MS - 1);
  CHECK(gadget_model_count(&model) == 4);
  gadget_model_settle(&model, 20000 + GADGET_SYNC_WINDOW_MS);
  check_order("asked worker");
  CHECK_STR(gadget_model_selected_row(&model)->id, "asked");

  gadget_row_view_t again = row("asked", GADGET_PHASE_APPROVAL, 5);
  again.request = "req-2";
  CHECK(gadget_model_upsert(&model, &again, 30000));
  CHECK(!gadget_model_find(&model, "asked")->seen && gadget_model_find(&model, "asked")->alert);
}

static void test_pending(void) {
  gadget_pending_t pending;
  gadget_model_init(&model);
  CHECK(gadget_model_pending_add(&model, 1, GADGET_CMD_APPROVE, "a", 100));
  CHECK(gadget_model_pending_add(&model, 2, GADGET_CMD_STOP, "b", 200));
  CHECK(gadget_model_pending_for(&model, "a") && !gadget_model_pending_for(&model, "c"));
  CHECK(!gadget_model_pending_take(&model, 9, &pending));
  CHECK(gadget_model_pending_take(&model, 1, &pending));
  CHECK(pending.command == GADGET_CMD_APPROVE && strcmp(pending.thread, "a") == 0);
  CHECK(!gadget_model_pending_take(&model, 1, &pending));
  CHECK(!gadget_model_pending_expire(&model, 1000, 5000, &pending));
  CHECK(gadget_model_pending_expire(&model, 5200, 5000, &pending) && pending.id == 2);
  for (int i = 0; i < GADGET_CFG_PENDING; i++) {
    CHECK(gadget_model_pending_add(&model, 10 + i, GADGET_CMD_STOP, "x", 0));
  }
  CHECK(!gadget_model_pending_add(&model, 99, GADGET_CMD_STOP, "x", 0));
  CHECK(gadget_model_pending_clear(&model) && !gadget_model_pending_clear(&model));
}

int main(void) {
  test_sorting();
  test_selection_holds_order();
  test_limits();
  test_session();
  test_pending();
  return TEST_RESULT();
}
