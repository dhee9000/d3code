#include "gadget/app.h"

#include <string.h>

#define NOTE_OK_MS 2000
#define NOTE_ERROR_MS 4000
#define STATUS_UNSENT (-2)
#define IDLE_RESELECT_MS 60000
#define FRAMES_PER_TICK 8

static uint64_t now_of(const gadget_app_t *app) {
  return app->hal.clock->now_ms(app->hal.clock->ctx);
}

static void append(char *out, size_t cap, const char *text) {
  size_t length = strlen(out);
  while (*text != '\0' && length + 1 < cap) out[length++] = *text++;
  out[length] = '\0';
}

static void set_note(gadget_app_t *app, gadget_note_kind_t kind, const char *text, uint64_t now) {
  app->note_kind = (uint8_t)kind;
  gadget_utf8_copy(app->note, sizeof(app->note), text);
  app->note_until_ms = now + (kind == GADGET_NOTE_OK ? NOTE_OK_MS : NOTE_ERROR_MS);
  app->model.revision++;
}

static void sync_conn(gadget_app_t *app) {
  gadget_conn_t conn = GADGET_CONN_OFFLINE;
  if (app->token[0] == '\0') {
    conn = GADGET_CONN_UNPAIRED;
  } else if (app->update_required) {
    conn = GADGET_CONN_UPDATE;
  } else if (app->link == GADGET_LINK_UP) {
    conn = GADGET_CONN_ONLINE;
  } else if (app->link != GADGET_LINK_IDLE) {
    conn = GADGET_CONN_CONNECTING;
  }
  if (conn != app->model.conn) {
    app->model.conn = conn;
    app->model.revision++;
  }
}

static void ignore_held_keys(gadget_app_t *app) {
  for (int i = 0; i < GADGET_IN_COUNT; i++) {
    if (app->keys[i].down) app->keys[i].ignore = true;
  }
}

static uint32_t hash_text(const char *text) {
  uint32_t hash = 2166136261u;
  for (; *text != '\0'; text++) hash = (hash ^ (uint8_t)*text) * 16777619u;
  return hash;
}

int32_t gadget_app_time_of_day(const gadget_app_t *app) {
  if (!app->has_time) return -1;
  int64_t seconds =
      app->time_unix + app->time_offset_s + (int64_t)((now_of(app) - app->time_ms) / 1000);
  return (int32_t)(((seconds % 86400) + 86400) % 86400);
}

static void show_board(gadget_app_t *app) {
  app->view = GADGET_VIEW_BOARD;
  ignore_held_keys(app);
  app->model.revision++;
}

static void drop_link(gadget_app_t *app, uint64_t now) {
  const gadget_transport_hal_t *transport = app->hal.transport;
  if (app->link != GADGET_LINK_IDLE) transport->close(transport->ctx);
  app->link = GADGET_LINK_IDLE;
  if (app->update_required) {
    app->retry_at_ms = now + GADGET_UPDATE_RETRY_MS;
  } else {
    app->retry_at_ms =
        now + gadget_backoff_ms(app->attempt, app->hal.clock->random(app->hal.clock->ctx));
    if (app->attempt < 16) app->attempt++;
  }
  /* A command with no ack may or may not have landed; say so rather than guess. */
  if (gadget_model_pending_clear(&app->model)) {
    set_note(app, GADGET_NOTE_ERROR, "Link lost. Not confirmed.", now);
  }
  if (app->model.summary_state == GADGET_SUMMARY_WAITING) gadget_model_summary_clear(&app->model);
  sync_conn(app);
}

static void forget_token(gadget_app_t *app) {
  const gadget_transport_hal_t *transport = app->hal.transport;
  app->hal.storage->set(app->hal.storage->ctx, "token", NULL);
  app->token[0] = '\0';
  if (app->link != GADGET_LINK_IDLE) transport->close(transport->ctx);
  app->link = GADGET_LINK_IDLE;
  app->update_required = false;
  app->attempt = 0;
  app->note_kind = GADGET_NOTE_NONE;
  gadget_model_clear(&app->model);
  show_board(app);
  sync_conn(app);
}

static bool send_frame(gadget_app_t *app, size_t length, uint64_t now) {
  const gadget_transport_hal_t *transport = app->hal.transport;
  if (length == 0) return false;
  if (transport->send(transport->ctx, app->tx, length)) return true;
  drop_link(app, now);
  return false;
}

static bool can_rotate(const gadget_app_t *app) {
#if GADGET_HAS_DISPLAY
  return app->built->layout != GADGET_LAYOUT_NONE && app->hal.display != NULL &&
         app->hal.display->set_rotation != NULL;
#else
  (void)app;
  return false;
#endif
}

uint32_t gadget_app_hold_ms(const gadget_app_t *app) {
  return app->settings.hold_ms > GADGET_HOLD_MS ? app->settings.hold_ms : GADGET_HOLD_MS;
}

static uint8_t brightness_of(const gadget_app_t *app, uint8_t power) {
  uint32_t percent = app->settings.screen;
  if (power == GADGET_SCREEN_DIM) percent = percent * GADGET_DIM_PERCENT / 100;
  return (uint8_t)(percent > 0 ? percent : 1);
}

/* Makes the board, the screen and the controls what `app->settings` says. At start the screen is
   still dark, and stays so until the port has a first frame to show. */
static void apply_settings(gadget_app_t *app, bool started) {
  gadget_settings_board(app->built, &app->settings, can_rotate(app), &app->board, app->map);
#if GADGET_HAS_DISPLAY
  const gadget_display_hal_t *display = app->hal.display;
  if (can_rotate(app)) display->set_rotation(display->ctx, app->settings.rotation);
  if (display != NULL && started && app->screen_power != GADGET_SCREEN_OFF) {
    display->set_brightness(display->ctx, brightness_of(app, app->screen_power));
  }
  /* The idle face was laid out for the old shape; it comes back by itself. */
  if (app->view == GADGET_VIEW_IDLE) app->view = GADGET_VIEW_BOARD;
#endif
  ignore_held_keys(app);
  /* New settings are worth a look, and a screen that may have changed shape is no place for the
     idle face to carry on from where it was. */
  app->last_activity_ms = now_of(app);
  app->model.revision++;
}

void gadget_app_configure(gadget_app_t *app, const gadget_settings_t *settings) {
  char text[GADGET_SETTINGS_TEXT_SIZE];
  gadget_settings_t next = *settings;
  gadget_settings_clamp(&next);
  if (gadget_settings_equal(&next, &app->settings)) return;
  app->settings = next;
  if (gadget_settings_pack(&next, text, sizeof(text)) > 0) {
    app->hal.storage->set(app->hal.storage->ctx, "config", text);
  }
  apply_settings(app, true);
}

static void send_hello(gadget_app_t *app, uint64_t now) {
  /* As built: the server works out what a rotation or a binding means from there. */
  const gadget_board_t *board = app->built;
  gadget_caps_t caps = {
      .rotate = can_rotate(app),
      .built = board,
      .has_display = board->layout != GADGET_LAYOUT_NONE,
      .w = board->width,
      .h = board->height,
      .color = board->color,
      .round = board->round,
      .rows = board->rows < GADGET_CFG_ROWS ? board->rows : GADGET_CFG_ROWS,
      .led = board->led && app->hal.led != NULL,
      .haptic = board->haptic && app->hal.haptic != NULL,
      .mic = board->mic && app->hal.audio_in != NULL,
      .speaker = board->speaker && app->hal.audio_out != NULL,
  };
  if (caps.rows < 1) caps.rows = 1;
  size_t length = gadget_encode_hello(app->tx, sizeof(app->tx), app->fw, board->name, &caps);
  if (length == 0) {
    /* Better known without its controls than not known at all. */
    caps.built = NULL;
    length = gadget_encode_hello(app->tx, sizeof(app->tx), app->fw, board->name, &caps);
  }
  send_frame(app, length, now);
}

static void report_status(gadget_app_t *app, uint64_t now) {
#if GADGET_HAS_BATTERY
  const gadget_power_hal_t *power = app->hal.power;
  if (app->link != GADGET_LINK_UP || power == NULL || !app->hal.board->battery) return;
  int battery = power->battery_percent(power->ctx);
  int charging = power->charging(power->ctx) ? 1 : 0;
  int moved = battery - app->reported_battery;
  if (battery < 0) return;
  if (app->reported_battery != STATUS_UNSENT && charging == app->reported_charging && moved < 5 &&
      moved > -5) {
    return;
  }
  app->reported_battery = battery;
  app->reported_charging = charging;
  app->model.revision++;
  send_frame(app, gadget_encode_status(app->tx, sizeof(app->tx), battery, charging, 0), now);
#else
  (void)app;
  (void)now;
#endif
}

static void on_ack(gadget_app_t *app, int32_t id, bool ok, const char *error, uint64_t now) {
  static const char *const done[] = {"Approved", "Declined", "Stop sent", "Sent", ""};
  gadget_pending_t pending;
  if (!gadget_model_pending_take(&app->model, id, &pending)) return;
  if (ok) {
    if (done[pending.command][0] != '\0') set_note(app, GADGET_NOTE_OK, done[pending.command], now);
    return;
  }
  if (pending.command == GADGET_CMD_SUMMARIZE) gadget_model_summary_clear(&app->model);
  set_note(app, GADGET_NOTE_ERROR, error != NULL && error[0] != '\0' ? error : "That did not work.",
           now);
}

static void on_frame(gadget_app_t *app, size_t length, uint64_t now) {
  gadget_server_msg_t message;
  if (!gadget_decode_server(app->rx, length, &message)) return;
  if (message.type == GADGET_MSG_BYE) {
    if (message.u.bye.reason == GADGET_BYE_REVOKED) {
      forget_token(app);
      return;
    }
    if (message.u.bye.reason == GADGET_BYE_VERSION) {
      app->update_required = true;
      app->server_version = message.u.bye.v;
    }
    drop_link(app, now);
    return;
  }
  if (message.type == GADGET_MSG_WELCOME) {
    app->link = GADGET_LINK_UP;
    app->attempt = 0;
    app->update_required = false;
    app->reported_battery = STATUS_UNSENT;
    app->model.can_respond = message.u.welcome.respond;
    app->model.can_stop = message.u.welcome.stop;
    app->model.can_send = message.u.welcome.send;
    gadget_utf8_copy(app->model.name, sizeof(app->model.name), message.u.welcome.name);
    /* Without the offset the hour would be a guess, so there is no clock at all. */
    app->has_time = message.u.welcome.has_offset;
    app->time_unix = message.u.welcome.time;
    app->time_offset_s = message.u.welcome.offset * 60;
    app->time_ms = now;
    gadget_model_welcome(&app->model, now);
    sync_conn(app);
    return;
  }
  if (app->link != GADGET_LINK_UP) return;
  switch (message.type) {
    case GADGET_MSG_THREAD: gadget_model_upsert(&app->model, &message.u.thread, now); break;
    case GADGET_MSG_GONE: gadget_model_remove(&app->model, message.u.gone.id); break;
    case GADGET_MSG_CONFIG: gadget_app_configure(app, &message.u.config); break;
    case GADGET_MSG_ACK:
      on_ack(app, message.u.ack.id, message.u.ack.ok, message.u.ack.error, now);
      break;
    case GADGET_MSG_SUMMARY:
      if (app->model.summary_state != GADGET_SUMMARY_NONE &&
          strcmp(app->model.summary_thread, message.u.summary.thread) == 0) {
        gadget_model_summary_set(&app->model, message.u.summary.thread, message.u.summary.text);
      }
      break;
    default: break;
  }
}

static void link_tick(gadget_app_t *app, uint64_t now) {
  const gadget_transport_hal_t *transport = app->hal.transport;
  if (app->token[0] == '\0' || app->url[0] == '\0') return;
  if (app->link == GADGET_LINK_IDLE) {
    if (now < app->retry_at_ms) return;
    app->link = GADGET_LINK_STARTING;
    app->link_started_ms = now;
    sync_conn(app);
    transport->connect(transport->ctx, app->url, app->token);
  }
  for (int i = 0; i < FRAMES_PER_TICK && app->link != GADGET_LINK_IDLE; i++) {
    size_t length = 0;
    gadget_link_event_t event = transport->poll(transport->ctx, app->rx, sizeof(app->rx), &length);
    if (event == GADGET_LINK_NONE) break;
    if (event == GADGET_LINK_OPENED) {
      app->link = GADGET_LINK_GREETING;
      app->last_rx_ms = now;
      send_hello(app, now);
    } else if (event == GADGET_LINK_FRAME) {
      app->last_rx_ms = now;
      on_frame(app, length, now);
    } else if (event == GADGET_LINK_REJECTED) {
      forget_token(app);
    } else {
      drop_link(app, now);
    }
  }
  if (app->link == GADGET_LINK_IDLE) return;
  bool silent = app->link == GADGET_LINK_UP && now - app->last_rx_ms >= GADGET_SILENCE_MS;
  bool stuck = app->link != GADGET_LINK_UP && now - app->link_started_ms >= GADGET_HELLO_TIMEOUT_MS;
  if (silent || stuck) drop_link(app, now);
}

gadget_row_t *gadget_app_detail_row(gadget_app_t *app) {
  return app->view == GADGET_VIEW_DETAIL ? gadget_model_find(&app->model, app->detail_id) : NULL;
}

static void show_detail(gadget_app_t *app, gadget_row_t *row, uint64_t now) {
  if (row == NULL) return;
  app->view = GADGET_VIEW_DETAIL;
  strcpy(app->detail_id, row->id);
  app->shown = false;
  app->shown_ms = now;
  app->scroll = 0;
  app->scroll_max = 0;
  if (strcmp(app->model.summary_thread, row->id) != 0) gadget_model_summary_clear(&app->model);
  gadget_model_mark_seen(&app->model, row);
  ignore_held_keys(app);
  app->model.revision++;
}

void gadget_app_ask_shown(gadget_app_t *app, const gadget_row_t *row, int scroll_max) {
  if (app->view != GADGET_VIEW_DETAIL || strcmp(row->id, app->detail_id) != 0) return;
  if (!app->shown || strcmp(app->shown_id, row->id) != 0 || app->shown_phase != row->phase ||
      strcmp(app->shown_request, row->request) != 0) {
    app->shown = true;
    strcpy(app->shown_id, row->id);
    strcpy(app->shown_request, row->request);
    app->shown_phase = row->phase;
    app->shown_ms = now_of(app);
  }
  app->scroll_max = (int16_t)(scroll_max > 0 ? scroll_max : 0);
  if (app->scroll > app->scroll_max) app->scroll = app->scroll_max;
}

void gadget_app_set_scroll(gadget_app_t *app, int scroll) {
  if (scroll < 0) scroll = 0;
  if (scroll > app->scroll_max) scroll = app->scroll_max;
  if (scroll == app->scroll) return;
  app->scroll = (int16_t)scroll;
  app->model.revision++;
}

void gadget_app_active(gadget_app_t *app) {
  app->last_activity_ms = now_of(app);
  app->interact_until_ms = app->last_activity_ms + GADGET_INTERACTION_MS;
}

void gadget_app_open(gadget_app_t *app, int position) {
  gadget_model_select(&app->model, position);
  show_detail(app, gadget_model_selected_row(&app->model), now_of(app));
}

static void send_command(gadget_app_t *app, gadget_command_t command, gadget_row_t *row,
                         uint64_t now) {
  if (app->link != GADGET_LINK_UP || row->stale) {
    set_note(app, GADGET_NOTE_ERROR, "Offline. Nothing was sent.", now);
    return;
  }
  if (gadget_model_pending_for(&app->model, row->id)) return;
  int32_t id = app->next_command_id;
  app->next_command_id = id == INT32_MAX ? 1 : id + 1;
  size_t length =
      gadget_encode_command(app->tx, sizeof(app->tx), command, id, row->id, row->request);
  if (!send_frame(app, length, now)) return;
  gadget_model_pending_add(&app->model, id, command, row->id, now);
  if (command == GADGET_CMD_SUMMARIZE) gadget_model_summary_wait(&app->model, row->id);
}

/* The only way an approval is ever answered: from the detail screen, for the ask on it. */
static void answer(gadget_app_t *app, gadget_command_t command, gadget_row_t *row, uint64_t now) {
  if (row->phase != GADGET_PHASE_APPROVAL || row->request[0] == '\0') return;
  if (!app->shown || strcmp(app->shown_id, row->id) != 0 ||
      strcmp(app->shown_request, row->request) != 0 || now - app->shown_ms < GADGET_ANSWER_ARM_MS) {
    return;
  }
  if (app->scroll < app->scroll_max) {
    set_note(app, GADGET_NOTE_ERROR, "Read to the end first.", now);
    return;
  }
  if (!app->model.can_respond) {
    set_note(app, GADGET_NOTE_ERROR, "This gadget may not answer.", now);
    return;
  }
  send_command(app, command, row, now);
}

static void stop(gadget_app_t *app, gadget_row_t *row, uint64_t now) {
  if (row->phase != GADGET_PHASE_WORKING) return;
  /* Like an answer, never from the press that opened the screen or one right behind it. */
  if (now - app->shown_ms < GADGET_ANSWER_ARM_MS) return;
  if (!app->model.can_stop) {
    set_note(app, GADGET_NOTE_ERROR, "This gadget may not stop threads.", now);
    return;
  }
  send_command(app, GADGET_CMD_STOP, row, now);
}

static void toggle_quiet(gadget_app_t *app, uint64_t now) {
  app->model.quiet = !app->model.quiet;
  app->hal.storage->set(app->hal.storage->ctx, "quiet", app->model.quiet ? "1" : NULL);
  set_note(app, GADGET_NOTE_OK, app->model.quiet ? "Quiet on" : "Quiet off", now);
}

/* With no way to go up, going down past the end starts again at the top. */
static bool wraps(const gadget_app_t *app) {
  return !gadget_board_has_input(app->hal.board, GADGET_IN_UP);
}

static void board_input(gadget_app_t *app, gadget_input_t input, gadget_edge_t edge, bool tap,
                        uint64_t now) {
  gadget_model_t *model = &app->model;
  bool press = edge == GADGET_EDGE_PRESS;
  int position = gadget_model_selected(model) + (input == GADGET_IN_UP ? -1 : 1);
  switch (input) {
    case GADGET_IN_UP:
    case GADGET_IN_DOWN:
      if (!press) break;
      if (position >= gadget_model_count(model) && wraps(app)) position = 0;
      gadget_model_select(model, position);
      gadget_model_mark_seen(model, gadget_model_selected_row(model));
      break;
    case GADGET_IN_OK:
      if (tap) show_detail(app, gadget_model_selected_row(model), now);
      break;
    case GADGET_IN_RIGHT:
    case GADGET_IN_APPROVE:
    case GADGET_IN_DECLINE:
    case GADGET_IN_STOP:
      if (press) show_detail(app, gadget_model_selected_row(model), now);
      break;
    case GADGET_IN_TALK:
      if (press && gadget_model_selected_row(model) != NULL) {
        show_detail(app, gadget_model_selected_row(model), now);
        send_command(app, GADGET_CMD_SUMMARIZE, gadget_model_selected_row(model), now);
      }
      break;
    case GADGET_IN_BACK:
      if (edge == GADGET_EDGE_HOLD) toggle_quiet(app, now);
      break;
    default: break;
  }
}

static void detail_input(gadget_app_t *app, gadget_row_t *row, gadget_input_t input,
                         gadget_edge_t edge, bool tap, uint64_t now) {
  bool press = edge == GADGET_EDGE_PRESS;
  /* A hold only counts when the whole of it happened with this ask on screen. */
  bool hold = edge == GADGET_EDGE_HOLD && app->keys[input].since_ms >= app->shown_ms;
  switch (input) {
    case GADGET_IN_UP:
    case GADGET_IN_DOWN:
      if (!press) break;
      if (input == GADGET_IN_DOWN && app->scroll == app->scroll_max && wraps(app)) {
        gadget_app_set_scroll(app, 0);
      } else {
        gadget_app_set_scroll(app, app->scroll + (input == GADGET_IN_UP ? -1 : 1));
      }
      break;
    case GADGET_IN_BACK:
      if (tap) {
        show_board(app);
      } else if (hold && row->phase == GADGET_PHASE_APPROVAL) {
        answer(app, GADGET_CMD_DECLINE, row, now);
      } else if (hold) {
        stop(app, row, now);
      }
      break;
    case GADGET_IN_LEFT:
      if (press) show_board(app);
      break;
    case GADGET_IN_OK:
      if (hold) {
        answer(app, GADGET_CMD_APPROVE, row, now);
      } else if (tap && !gadget_board_has_input(app->hal.board, GADGET_IN_BACK) &&
                 !gadget_board_has_input(app->hal.board, GADGET_IN_LEFT)) {
        show_board(app);
      }
      break;
    case GADGET_IN_APPROVE:
      if (press) answer(app, GADGET_CMD_APPROVE, row, now);
      break;
    case GADGET_IN_DECLINE:
      if (press) answer(app, GADGET_CMD_DECLINE, row, now);
      break;
    case GADGET_IN_STOP:
      if (press) stop(app, row, now);
      break;
    case GADGET_IN_TALK:
      if (press) send_command(app, GADGET_CMD_SUMMARIZE, row, now);
      break;
    default: break;
  }
}

#if GADGET_HAS_DISPLAY
/* A failure nobody has looked at needs the owner as much as a question does. */
static bool needs_owner(gadget_model_t *model) {
  if (gadget_model_attention_count(model) > 0) return true;
  for (int i = 0; i < gadget_model_count(model); i++) {
    const gadget_row_t *row = gadget_model_at(model, i);
    if (row->phase == GADGET_PHASE_FAILED && !row->seen && !row->stale) return true;
  }
  return false;
}

static bool may_idle(gadget_app_t *app) {
  return app->hal.board->layout != GADGET_LAYOUT_NONE && app->hal.display != NULL &&
         app->model.conn == GADGET_CONN_ONLINE && app->note_kind == GADGET_NOTE_NONE &&
         !needs_owner(&app->model);
}

static void idle_threads(gadget_app_t *app) {
  for (int slot = 0; slot < GADGET_CFG_ROWS && slot < GADGET_IDLE_MOTES; slot++) {
    const gadget_row_t *row = &app->model.rows[slot];
    gadget_idle_thread(&app->idle, slot, row->used, row->phase, hash_text(row->id),
                       hash_text(row->line) ^ (uint32_t)row->at);
  }
}

bool gadget_app_show_idle(gadget_app_t *app) {
  const gadget_board_t *board = app->hal.board;
  uint64_t now = now_of(app);
  if (!may_idle(app)) return false;
  if (app->view == GADGET_VIEW_IDLE) return true;
  /* The clock and the dice together, so no two visits begin alike. */
  gadget_idle_init(&app->idle, board->width, board->height, board->round,
                   app->hal.clock->random(app->hal.clock->ctx) ^ (uint32_t)app->time_unix ^
                       (uint32_t)now);
  app->idle_minute = -1;
  app->idle_hint_until_ms = 0;
  app->view = GADGET_VIEW_IDLE;
  ignore_held_keys(app);
  app->model.revision++;
  idle_threads(app);
  return true;
}

static void idle_tick(gadget_app_t *app, uint64_t now) {
  if (app->view != GADGET_VIEW_IDLE) {
    if (app->view == GADGET_VIEW_BOARD && now - app->last_activity_ms >= GADGET_IDLE_AFTER_MS) {
      gadget_app_show_idle(app);
    }
    return;
  }
  if (!may_idle(app)) {
    show_board(app);
    return;
  }
  idle_threads(app);
  int32_t seconds = gadget_app_time_of_day(app);
  int16_t minute = (int16_t)(seconds < 0 ? -1 : seconds / 60);
  if (minute != app->idle_minute) {
    /* The minute turning over is felt across the whole pond. Nights are slower. */
    if (app->idle_minute >= 0) {
      gadget_idle_pulse(&app->idle, app->idle.box_x, app->idle.box_y,
                        (app->idle.width > app->idle.height ? app->idle.width : app->idle.height) /
                            2);
    }
    app->idle_minute = minute;
    gadget_idle_set_calm(&app->idle, minute >= 0 && (minute < 6 * 60 || minute >= 22 * 60) ? 150 : 255);
  }
  gadget_idle_advance(&app->idle, now, app->screen_power != GADGET_SCREEN_OFF);
}

/* Most inputs play with the pond; the ones that open or answer things lead back to the threads. */
static void idle_input(gadget_app_t *app, gadget_input_t input, gadget_edge_t edge, bool tap,
                       uint64_t now) {
  bool press = edge == GADGET_EDGE_PRESS;
  bool played = press;
  switch (input) {
    case GADGET_IN_UP:
      if (press) gadget_idle_stir(&app->idle, -1);
      break;
    case GADGET_IN_DOWN:
      /* With one way to turn there is nothing to stir with, so a tap is a drop in the water. */
      if (press && gadget_board_has_input(app->hal.board, GADGET_IN_UP)) {
        gadget_idle_stir(&app->idle, 1);
      } else if (press) {
        gadget_idle_drop(&app->idle);
      }
      break;
    case GADGET_IN_LEFT:
    case GADGET_IN_RIGHT:
      if (press) gadget_idle_gust(&app->idle, input == GADGET_IN_LEFT ? -1 : 1);
      break;
    case GADGET_IN_TALK:
      if (press) gadget_idle_drop(&app->idle);
      break;
    case GADGET_IN_OK:
    case GADGET_IN_BACK:
      played = false;
      if (tap) show_board(app);
      break;
    case GADGET_IN_APPROVE:
    case GADGET_IN_DECLINE:
    case GADGET_IN_STOP:
      played = false;
      if (press) show_board(app);
      break;
    default: played = false; break;
  }
  if (played) app->idle_hint_until_ms = now + GADGET_IDLE_HINT_MS;
}

void gadget_app_idle_hint(gadget_app_t *app, char *out, size_t cap) {
  const gadget_board_t *board = app->hal.board;
  const char *leave = NULL;
  if (cap == 0) return;
  out[0] = '\0';
  if (app->view != GADGET_VIEW_IDLE || now_of(app) >= app->idle_hint_until_ms) return;
  for (int i = 0; i < board->control_count && leave == NULL; i++) {
    uint8_t input = board->controls[i].input;
    if (input == GADGET_IN_OK || input == GADGET_IN_BACK) leave = board->controls[i].label;
  }
  if (leave == NULL) leave = board->touch ? "Tap" : "OK";
  append(out, cap, leave);
  append(out, cap, ": threads");
}
#else
bool gadget_app_show_idle(gadget_app_t *app) {
  (void)app;
  return false;
}

void gadget_app_idle_hint(gadget_app_t *app, char *out, size_t cap) {
  (void)app;
  if (cap > 0) out[0] = '\0';
}
#endif

typedef enum { HOW_PRESS, HOW_TAP, HOW_HOLD } press_how_t;

/* What `input` would do right now, in a word or two, or NULL for nothing. It follows the input
   handlers above case for case; they act, this only names. */
static const char *meaning(gadget_app_t *app, gadget_input_t input, press_how_t how,
                           uint8_t *tone) {
  gadget_model_t *model = &app->model;
  const gadget_board_t *board = app->hal.board;
  gadget_row_t *row = gadget_app_detail_row(app);
  bool press = how == HOW_PRESS, tap = how == HOW_TAP, hold = how == HOW_HOLD;
  *tone = GADGET_TONE_PLAIN;
  if (model->conn == GADGET_CONN_UNPAIRED || model->conn == GADGET_CONN_UPDATE) return NULL;
  if (row != NULL) {
    bool asks =
        row->phase == GADGET_PHASE_APPROVAL && row->request[0] != '\0' && model->can_respond;
    bool works = row->phase == GADGET_PHASE_WORKING && model->can_stop;
    bool answers = (input == GADGET_IN_APPROVE && press) || (input == GADGET_IN_OK && hold);
    bool refuses = (input == GADGET_IN_DECLINE && press) || (input == GADGET_IN_BACK && hold);
    bool stops = (input == GADGET_IN_STOP && press) || (input == GADGET_IN_BACK && hold);
    if (asks && answers) {
      *tone = GADGET_TONE_GOOD;
      return "Approve";
    }
    if ((asks && refuses) || (works && stops)) {
      *tone = GADGET_TONE_BAD;
      return asks ? "Decline" : "Stop";
    }
    switch (input) {
      case GADGET_IN_UP: return press && app->scroll > 0 ? "Up" : NULL;
      case GADGET_IN_DOWN:
        if (!press || app->scroll_max == 0) return NULL;
        return app->scroll < app->scroll_max ? "More" : wraps(app) ? "Top" : NULL;
      case GADGET_IN_BACK: return tap ? "Back" : NULL;
      case GADGET_IN_LEFT: return press ? "Back" : NULL;
      case GADGET_IN_OK:
        return tap && !gadget_board_has_input(board, GADGET_IN_BACK) &&
                       !gadget_board_has_input(board, GADGET_IN_LEFT)
                   ? "Back"
                   : NULL;
      case GADGET_IN_TALK: return press ? "Summary" : NULL;
      default: return NULL;
    }
  }
  if (app->view == GADGET_VIEW_BOARD) {
    bool any = gadget_model_selected_row(model) != NULL;
    switch (input) {
      case GADGET_IN_UP: return press && gadget_model_count(model) > 1 ? "Up" : NULL;
      case GADGET_IN_DOWN: return press && gadget_model_count(model) > 1 ? "Next" : NULL;
      case GADGET_IN_OK: return tap && any ? "Open" : NULL;
      case GADGET_IN_RIGHT:
      case GADGET_IN_APPROVE:
      case GADGET_IN_DECLINE:
      case GADGET_IN_STOP: return press && any ? "Open" : NULL;
      case GADGET_IN_TALK: return press && any ? "Summary" : NULL;
      case GADGET_IN_BACK: return !hold ? NULL : model->quiet ? "Quiet off" : "Quiet on";
      default: return NULL;
    }
  }
  switch (input) {
    case GADGET_IN_UP:
    case GADGET_IN_DOWN:
    case GADGET_IN_LEFT:
    case GADGET_IN_RIGHT:
    case GADGET_IN_TALK: return press ? "Splash" : NULL;
    case GADGET_IN_OK:
    case GADGET_IN_BACK: return tap ? "Threads" : NULL;
    case GADGET_IN_APPROVE:
    case GADGET_IN_DECLINE:
    case GADGET_IN_STOP: return press ? "Threads" : NULL;
    default: return NULL;
  }
}

/* A gesture is a click, so what it does may hang on either end of it. */
static const char *click_meaning(gadget_app_t *app, gadget_input_t input, uint8_t *tone) {
  const char *name = meaning(app, input, HOW_PRESS, tone);
  return name != NULL ? name : meaning(app, input, HOW_TAP, tone);
}

void gadget_app_press(gadget_app_t *app, gadget_press_view_t *out) {
  const gadget_press_t *press = &app->controls.press;
  const gadget_board_t *board = app->hal.board;
  uint64_t now = now_of(app);
  uint8_t tone = GADGET_TONE_PLAIN;
  memset(out, 0, sizeof(*out));
  if (app->screen_power == GADGET_SCREEN_OFF) return;

  bool lingers = press->done_ms != 0 && now - press->done_ms < GADGET_PRESS_LINGER_MS;
  if (press->active && (press->down || press->done_ms == 0 || lingers)) {
    out->visible = true;
    /* A button that only taps and holds has nothing to count. */
    if (press->max_taps > 1 && press->gesture != GADGET_CONTROL_LONG) {
      out->pips = press->taps < press->max_taps ? press->taps : press->max_taps;
      out->pips_of = press->max_taps;
    }
    const char *held_for = NULL;
    for (int i = 0; press->holds && held_for == NULL && i < board->control_count; i++) {
      const gadget_control_map_t *map = &board->controls[i];
      if (map->control == press->control && map->kind == GADGET_CONTROL_LONG) {
        held_for = click_meaning(app, (gadget_input_t)map->input, &tone);
      }
    }
    uint64_t elapsed = now - press->down_ms;
    if (press->down && !press->held && held_for != NULL && elapsed >= GADGET_PRESS_GRACE_MS) {
      out->hold_percent = (uint8_t)(elapsed >= press->hold_ms ? 99 : 1 + elapsed * 98 / press->hold_ms);
      out->tone = tone;
      /* Held this long it is no longer one of a run of taps. */
      out->pips_of = 0;
    }
  }
  /* A plain key says nothing until it is held where holding means something. */
  for (int i = 0; i < GADGET_IN_COUNT; i++) {
    if (!app->keys[i].down || app->keys[i].ignore || app->keys[i].held) continue;
    uint64_t elapsed = now - app->keys[i].since_ms;
    if (elapsed < GADGET_PRESS_GRACE_MS || meaning(app, (gadget_input_t)i, HOW_HOLD, &tone) == NULL) {
      continue;
    }
    uint32_t hold_ms = gadget_app_hold_ms(app);
    out->visible = true;
    out->hold_percent = (uint8_t)(elapsed >= hold_ms ? 99 : 1 + elapsed * 98 / hold_ms);
    out->tone = tone;
  }
  /* A press begun since belongs to the next thing, not to the last one's name. */
  bool stale = press->active && press->down_ms > app->press_label_ms;
  if (app->press_label != NULL && !stale && now - app->press_label_ms < GADGET_PRESS_LINGER_MS) {
    out->visible = true;
    out->label = app->press_label;
    out->tone = app->press_tone;
    if (out->hold_percent == 0 && app->press_held) out->hold_percent = 100;
  }
}

static void on_input(gadget_app_t *app, gadget_input_t input, gadget_edge_t edge, uint8_t gesture,
                     uint64_t now) {
  bool tap = false;
  const char *read_as = NULL;
  uint8_t tone = GADGET_TONE_PLAIN;
  app->last_activity_ms = now;
  app->interact_until_ms = now + GADGET_INTERACTION_MS;
  if (edge == GADGET_EDGE_PRESS) {
    app->keys[input].down = true;
    app->keys[input].held = false;
    app->keys[input].since_ms = now;
    /* The press that wakes a dark screen does nothing else. */
    app->keys[input].ignore = app->screen_power == GADGET_SCREEN_OFF;
    app->screen_off = input == GADGET_IN_SLEEP && !app->keys[input].ignore;
  } else if (edge == GADGET_EDGE_HOLD) {
    app->keys[input].held = true;
  } else {
    tap = app->keys[input].down && !app->keys[input].held;
    app->keys[input].down = false;
  }
  if (app->keys[input].ignore) return;
  if (app->model.conn == GADGET_CONN_UNPAIRED || app->model.conn == GADGET_CONN_UPDATE) return;

  /* Named before it is done: doing it can change what the same press would mean. */
  if (edge == GADGET_EDGE_HOLD) {
    read_as = meaning(app, input, HOW_HOLD, &tone);
  } else if (gesture != 0 && edge == GADGET_EDGE_PRESS) {
    read_as = click_meaning(app, input, &tone);
  }
  if (read_as != NULL) {
    app->press_label = read_as;
    app->press_tone = tone;
    app->press_label_ms = now;
    app->press_held = edge == GADGET_EDGE_HOLD || gesture == GADGET_CONTROL_LONG;
    gadget_behaviors_blip(&app->behaviors, &app->model, now);
  }

  gadget_row_t *row = gadget_app_detail_row(app);
  if (row != NULL) {
    detail_input(app, row, input, edge, tap, now);
  } else if (app->view == GADGET_VIEW_BOARD) {
    board_input(app, input, edge, tap, now);
#if GADGET_HAS_DISPLAY
  } else if (app->view == GADGET_VIEW_IDLE) {
    idle_input(app, input, edge, tap, now);
#endif
  }
}

static void input_tick(gadget_app_t *app, uint64_t now) {
  gadget_input_event_t event;
  for (int i = 0; i < GADGET_MAX_INPUT_SOURCES; i++) {
    const gadget_input_source_t *source = app->hal.sources[i];
    if (source != NULL) source->poll(source->ctx, &app->inputs, now);
  }
  gadget_controls_tick(&app->controls, &app->inputs, now);
  while (gadget_input_pop(&app->inputs, &event)) {
    on_input(app, (gadget_input_t)event.input, (gadget_edge_t)event.edge, event.gesture, now);
  }
  for (int i = 0; i < GADGET_IN_COUNT; i++) {
    if (app->keys[i].down && !app->keys[i].held &&
        now - app->keys[i].since_ms >= gadget_app_hold_ms(app)) {
      on_input(app, (gadget_input_t)i, GADGET_EDGE_HOLD, 0, now);
    }
  }
}

static void power_tick(gadget_app_t *app, uint64_t now) {
#if GADGET_HAS_DISPLAY
  const gadget_display_hal_t *display = app->hal.display;
  if (display == NULL) return;
  bool external = app->hal.power == NULL || app->hal.power->external(app->hal.power->ctx);
  gadget_screen_power_t power = gadget_power_policy(external, now - app->last_activity_ms);
  if (app->screen_off) power = GADGET_SCREEN_OFF;
  if (power == app->screen_power) return;
  if (power == GADGET_SCREEN_OFF) {
    display->set_sleep(display->ctx, true);
  } else {
    if (app->screen_power == GADGET_SCREEN_OFF) display->set_sleep(display->ctx, false);
    display->set_brightness(display->ctx, brightness_of(app, (uint8_t)power));
  }
  app->screen_power = (uint8_t)power;
#else
  (void)app;
  (void)now;
#endif
}

void gadget_app_init(gadget_app_t *app, const gadget_hal_t *hal, const char *fw) {
  char quiet[4];
  char config[GADGET_SETTINGS_TEXT_SIZE];
  memset(app, 0, sizeof(*app));
  app->hal = *hal;
  app->built = hal->board;
  app->board = *hal->board;
  app->hal.board = &app->board;
  app->fw = fw;
  app->next_command_id = 1;
  app->screen_power = GADGET_SCREEN_ON;
  app->reported_battery = STATUS_UNSENT;
  gadget_model_init(&app->model);
  gadget_behaviors_init(&app->behaviors);
  if (!hal->storage->get(hal->storage->ctx, "url", app->url, sizeof(app->url))) app->url[0] = '\0';
  if (!hal->storage->get(hal->storage->ctx, "token", app->token, sizeof(app->token))) {
    app->token[0] = '\0';
  }
  app->model.quiet = hal->storage->get(hal->storage->ctx, "quiet", quiet, sizeof(quiet));
  /* Settings kept by other firmware, or none at all, are the board as it was built. */
  if (!hal->storage->get(hal->storage->ctx, "config", config, sizeof(config)) ||
      !gadget_settings_unpack(&app->settings, config)) {
    gadget_settings_defaults(&app->settings);
  }
  apply_settings(app, false);
  gadget_controls_init(&app->controls, &app->board);
  app->last_activity_ms = now_of(app);
  sync_conn(app);
}

/* A new server or token: whatever link there was is to the wrong place. */
static void restart_link(gadget_app_t *app) {
  uint64_t now = now_of(app);
  if (app->link != GADGET_LINK_IDLE) drop_link(app, now);
  app->attempt = 0;
  app->retry_at_ms = now;
  sync_conn(app);
}

void gadget_app_set_url(gadget_app_t *app, const char *url) {
  if (strlen(url) >= sizeof(app->url) || strcmp(url, app->url) == 0) return;
  strcpy(app->url, url);
  app->hal.storage->set(app->hal.storage->ctx, "url", url);
  restart_link(app);
}

bool gadget_app_pair(gadget_app_t *app, const char *code, const char *name) {
  const gadget_transport_hal_t *transport = app->hal.transport;
  const char *token = NULL;
  const char *given = NULL;
  uint64_t now = now_of(app);
  size_t length = gadget_encode_pair(app->tx, sizeof(app->tx), code, name, app->hal.board->name);
  int status = length == 0 ? -1
                           : transport->http_post(transport->ctx, app->url, GADGET_PAIR_PATH,
                                                  app->tx, app->rx, sizeof(app->rx));
  if (status != 200 || !gadget_decode_pair_result(app->rx, strlen(app->rx), &token, &given) ||
      strlen(token) >= sizeof(app->token)) {
    set_note(app, GADGET_NOTE_ERROR,
             status == 400 ? "That code is wrong or has expired." : "Could not reach the server.",
             now);
    app->note_until_ms = UINT64_MAX;
    return false;
  }
  strcpy(app->token, token);
  app->hal.storage->set(app->hal.storage->ctx, "token", token);
  app->hal.storage->set(app->hal.storage->ctx, "name", given);
  gadget_utf8_copy(app->model.name, sizeof(app->model.name), given);
  app->note_kind = GADGET_NOTE_NONE;
  restart_link(app);
  return true;
}

void gadget_app_unpair(gadget_app_t *app) {
  forget_token(app);
}

void gadget_app_tick(gadget_app_t *app) {
  uint64_t now = now_of(app);
  gadget_pending_t expired;

  link_tick(app, now);
  gadget_model_settle(&app->model, now);
  input_tick(app, now);

  if (gadget_model_pending_expire(&app->model, now, GADGET_ACK_TIMEOUT_MS, &expired)) {
    if (expired.command == GADGET_CMD_SUMMARIZE) gadget_model_summary_clear(&app->model);
    set_note(app, GADGET_NOTE_ERROR, "No reply. Not confirmed.", now);
  }
  if (app->note_kind != GADGET_NOTE_NONE && now >= app->note_until_ms) {
    app->note_kind = GADGET_NOTE_NONE;
    app->model.revision++;
  }

  if (app->view == GADGET_VIEW_DETAIL) {
    gadget_row_t *row = gadget_model_find(&app->model, app->detail_id);
    if (row == NULL) {
      show_board(app);
    } else if (app->shown && strcmp(row->request, app->shown_request) != 0 && app->scroll != 0) {
      gadget_app_set_scroll(app, 0);
    }
  }
  gadget_model_hold_order(&app->model,
                          app->view == GADGET_VIEW_DETAIL || now < app->interact_until_ms);
  if (app->view == GADGET_VIEW_BOARD && app->interact_until_ms != 0 &&
      now >= app->interact_until_ms + IDLE_RESELECT_MS) {
    app->interact_until_ms = 0;
    gadget_model_select(&app->model, 0);
  }

  if (gadget_behaviors_tick(&app->behaviors, &app->model, &app->hal, &app->settings, now)) {
    app->last_activity_ms = now;
    app->screen_off = false;
  }
  power_tick(app, now);
#if GADGET_HAS_DISPLAY
  idle_tick(app, now);
#endif
  report_status(app, now);
}

static const char *label_of(const gadget_board_t *board, gadget_input_t input,
                            const char *fallback) {
  for (int i = 0; i < board->control_count; i++) {
    if (board->controls[i].input == input && board->controls[i].label != NULL) {
      return board->controls[i].label;
    }
  }
  return fallback;
}

void gadget_app_hint(gadget_app_t *app, char *out, size_t cap) {
  const gadget_board_t *board = app->hal.board;
  gadget_row_t *row = gadget_app_detail_row(app);
  if (cap == 0) return;
  out[0] = '\0';
  if (row == NULL) return;
  if (gadget_model_pending_for(&app->model, row->id)) {
    append(out, cap, "Sending...");
  } else if (app->model.conn != GADGET_CONN_ONLINE || row->stale) {
    append(out, cap, "Offline. Actions are paused.");
  } else if (row->phase == GADGET_PHASE_APPROVAL && row->request[0] != '\0' &&
             app->model.can_respond) {
    const char *approve = label_of(board, GADGET_IN_APPROVE, NULL);
    const char *decline = label_of(board, GADGET_IN_DECLINE, NULL);
    if (approve != NULL && decline != NULL) {
      append(out, cap, approve);
      append(out, cap, ": approve\n");
      append(out, cap, decline);
      append(out, cap, ": decline");
    } else if (approve != NULL && !gadget_board_has_input(board, GADGET_IN_BACK)) {
      append(out, cap, approve);
      append(out, cap, ": approve\nDecline in the app");
    } else {
      append(out, cap, "Hold ");
      append(out, cap, label_of(board, GADGET_IN_OK, "OK"));
      append(out, cap, ": approve\nHold ");
      append(out, cap, label_of(board, GADGET_IN_BACK, "Back"));
      append(out, cap, ": decline");
    }
  } else if (row->phase == GADGET_PHASE_APPROVAL || row->phase == GADGET_PHASE_INPUT) {
    append(out, cap, "Answer in the app.");
  } else if (row->phase == GADGET_PHASE_WORKING && app->model.can_stop) {
    const char *stop_key = label_of(board, GADGET_IN_STOP, NULL);
    if (stop_key != NULL) {
      append(out, cap, stop_key);
    } else {
      append(out, cap, "Hold ");
      append(out, cap, label_of(board, GADGET_IN_BACK, "Back"));
    }
    append(out, cap, ": stop");
  } else if (label_of(board, GADGET_IN_TALK, NULL) != NULL) {
    append(out, cap, label_of(board, GADGET_IN_TALK, NULL));
    append(out, cap, ": summary");
  }
}

uint32_t gadget_backoff_ms(unsigned attempt, uint32_t random) {
  uint32_t base = GADGET_BACKOFF_MAX_MS;
  if (attempt < 5) base = (uint32_t)GADGET_BACKOFF_MIN_MS << attempt;
  return base - random % (base / 4 + 1);
}
