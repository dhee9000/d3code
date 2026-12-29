#include "ui_internal.h"

#include <string.h>

bool ui_online(const gadget_ui_t *ui) {
  return ui->app->model.conn == GADGET_CONN_ONLINE;
}

lv_color_t ui_phase_color(const gadget_ui_t *ui, const gadget_row_t *row) {
  /* The owner's colours: the first five are the phases, in order. */
  const uint32_t *colors = ui->app->settings.colors;
  if (!ui_online(ui) || row->stale || row->phase >= GADGET_PHASE_COUNT) {
    return lv_color_hex(colors[GADGET_COLOR_OFFLINE]);
  }
  return lv_color_hex(colors[row->phase]);
}

const char *ui_phase_label(uint8_t phase) {
  switch (phase) {
    case GADGET_PHASE_APPROVAL: return "Needs approval";
    case GADGET_PHASE_INPUT: return "Has a question";
    case GADGET_PHASE_DONE: return "Done";
    case GADGET_PHASE_FAILED: return "Failed";
    default: return "Working";
  }
}

const char *ui_phase_icon(uint8_t phase) {
  switch (phase) {
    case GADGET_PHASE_APPROVAL: return UI_ICON_APPROVAL;
    case GADGET_PHASE_INPUT: return UI_ICON_QUESTION;
    case GADGET_PHASE_DONE: return UI_ICON_DONE;
    case GADGET_PHASE_FAILED: return UI_ICON_FAILED;
    default: return UI_ICON_WORKING;
  }
}

const char *ui_conn_label(const gadget_ui_t *ui) {
  switch (ui->app->model.conn) {
    case GADGET_CONN_ONLINE: return UI_ICON_ONLINE;
    case GADGET_CONN_CONNECTING: return UI_ICON_CONNECTING " Connecting\xE2\x80\xA6";
    default: return UI_ICON_OFFLINE " Offline";
  }
}

lv_color_t ui_conn_color(const gadget_ui_t *ui) {
  return ui_online(ui) ? UI_TEXT_DIM : UI_WARN;
}

lv_obj_t *ui_status_marks(const gadget_ui_t *ui, lv_obj_t *parent, const lv_font_t *font) {
  const gadget_app_t *app = ui->app;
  int waiting = ui_online(ui) ? gadget_model_attention_count(&app->model) : 0;
  char text[24];
  lv_obj_t *row = ui_box(parent, 0, 0, LV_SIZE_CONTENT, LV_SIZE_CONTENT, UI_BLACK);
  lv_obj_set_style_bg_opa(row, LV_OPA_TRANSP, 0);
  lv_obj_set_flex_flow(row, LV_FLEX_FLOW_ROW);
  lv_obj_set_flex_align(row, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
  lv_obj_set_style_pad_column(row, lv_font_get_line_height(font) / 2, 0);
  if (waiting > 0) {
    lv_snprintf(text, sizeof(text), UI_ICON_NEEDS_YOU " %d", waiting);
    ui_label(row, font, UI_WARN, text);
  }
  if (app->model.quiet) ui_label(row, font, UI_TEXT_DIM, UI_ICON_QUIET);
#if GADGET_HAS_BATTERY
  if (app->hal.power != NULL && app->hal.board->battery) {
    static const char *const levels[] = {UI_ICON_BATTERY_0, UI_ICON_BATTERY_1, UI_ICON_BATTERY_2,
                                         UI_ICON_BATTERY_3, UI_ICON_BATTERY_4};
    int battery = app->hal.power->battery_percent(app->hal.power->ctx);
    bool charging = app->hal.power->charging != NULL && app->hal.power->charging(app->hal.power->ctx);
    if (battery >= 0) {
      int level = battery >= 88 ? 4 : battery >= 63 ? 3 : battery >= 38 ? 2 : battery >= 13 ? 1 : 0;
      ui_label(row, font, level == 0 && !charging ? UI_BAD : UI_TEXT_DIM,
               charging ? UI_ICON_CHARGING : levels[level]);
    }
  }
#endif
  return row;
}

lv_color_t ui_footer(gadget_ui_t *ui, char *out, size_t cap) {
  gadget_app_t *app = ui->app;
  if (app->note_kind != GADGET_NOTE_NONE) {
    lv_snprintf(out, cap, "%s", app->note);
    return app->note_kind == GADGET_NOTE_OK ? UI_GOOD : UI_BAD;
  }
  gadget_app_hint(app, out, cap);
  return UI_TEXT_DIM;
}

bool ui_touch_actions(gadget_ui_t *ui, const gadget_row_t *row) {
  gadget_app_t *app = ui->app;
  return app->hal.board->touch && app->note_kind == GADGET_NOTE_NONE && ui_online(ui) &&
         !row->stale && !gadget_model_pending_for(&app->model, row->id);
}

/* One code point of well-formed UTF-8, or 0 after stepping over a byte that does not start one. */
static uint32_t next_point(const char **text) {
  const unsigned char *bytes = (const unsigned char *)*text;
  int extra = -1;
  if (bytes[0] < 0x80) extra = 0;
  if ((bytes[0] & 0xE0) == 0xC0) extra = 1;
  if ((bytes[0] & 0xF0) == 0xE0) extra = 2;
  if ((bytes[0] & 0xF8) == 0xF0) extra = 3;
  uint32_t point = extra > 0 ? bytes[0] & (0x3FU >> extra) : bytes[0];
  int used = 1;
  while (used <= extra && (bytes[used] & 0xC0) == 0x80) point = point << 6 | (bytes[used++] & 0x3F);
  if (used <= extra || extra < 0) {
    *text += 1;
    return 0;
  }
  *text += used;
  return point;
}

/* Marks that only change the character beside them: without that character's glyph they have
   nothing to say, and a decomposed accent is better lost than drawn as a gap. */
static bool is_modifier(uint32_t point) {
  return (point < 0x20 && point != '\n' && point != '\t') || point == 0x7F || point == 0xAD ||
         (point >= 0x300 && point <= 0x36F) || (point >= 0x200B && point <= 0x200F) ||
         point == 0x2060 || point == 0x20E3 || (point >= 0xFE00 && point <= 0xFE0F) ||
         point == 0xFEFF || (point >= 0x1F3FB && point <= 0x1F3FF) ||
         (point >= 0xE0000 && point <= 0xE007F);
}

/* The plain form of a character the fonts lack, where it has one. */
static const char *plain_form(uint32_t point) {
  static const struct {
    uint16_t first, last;
    const char *plain;
  } forms[] = {{'\t', '\t', " "},      {0x2000, 0x200A, " "}, {0x2011, 0x2012, "-"},
               {0x2015, 0x2015, "-"},  {0x201B, 0x201B, "'"}, {0x201F, 0x201F, "\""},
               {0x2028, 0x2029, "\n"}, {0x202F, 0x202F, " "}, {0x21D2, 0x21D2, "=>"},
               {0x3000, 0x3000, " "}};
  for (size_t i = 0; i < sizeof(forms) / sizeof(forms[0]); i++) {
    if (point >= forms[i].first && point <= forms[i].last) return forms[i].plain;
  }
  return NULL;
}

/* A run of characters with no glyph in `font` or its fallbacks (another script, emoji) becomes
   one middle dot, so nothing is ever drawn as a box. */
const char *ui_text(const lv_font_t *font, const char *text) {
  static char out[UI_TEXT_SIZE];
  size_t length = 0;
  bool in_gap = false;
  while (*text != '\0' && length + 4 < sizeof(out)) {
    const char *from = text;
    uint32_t point = next_point(&text);
    const char *put = from;
    size_t size = (size_t)(text - from);
    lv_font_glyph_dsc_t glyph;
    if (is_modifier(point)) continue;
    if (point != '\n' && !lv_font_get_glyph_dsc(font, &glyph, point, 0)) {
      put = plain_form(point);
      if (put == NULL && in_gap) continue;
      in_gap = put == NULL;
      if (put == NULL) put = "\xC2\xB7";
      size = strlen(put);
    } else {
      in_gap = false;
    }
    memcpy(out + length, put, size);
    length += size;
  }
  out[length] = '\0';
  return out;
}

int ui_first_row(gadget_ui_t *ui, int fit) {
  int selected = gadget_model_selected(&ui->app->model);
  return selected >= fit ? selected - fit + 1 : 0;
}

lv_obj_t *ui_box(lv_obj_t *parent, int32_t x, int32_t y, int32_t w, int32_t h, lv_color_t color) {
  lv_obj_t *box = lv_obj_create(parent);
  lv_obj_remove_style_all(box);
  lv_obj_set_pos(box, x, y);
  lv_obj_set_size(box, w, h);
  lv_obj_set_style_bg_color(box, color, 0);
  lv_obj_set_style_bg_opa(box, LV_OPA_COVER, 0);
  lv_obj_remove_flag(box, LV_OBJ_FLAG_SCROLLABLE | LV_OBJ_FLAG_CLICKABLE);
  return box;
}

lv_obj_t *ui_label(lv_obj_t *parent, const lv_font_t *font, lv_color_t color, const char *text) {
  lv_obj_t *label = lv_label_create(parent);
  lv_obj_set_style_text_font(label, font, 0);
  lv_obj_set_style_text_color(label, color, 0);
  lv_label_set_text(label, ui_text(font, text));
  return label;
}

lv_obj_t *ui_label_lines(lv_obj_t *parent, const lv_font_t *font, lv_color_t color,
                         const char *text, int32_t width, int lines) {
  lv_obj_t *label = ui_label(parent, font, color, text);
  lv_obj_set_width(label, width);
  lv_obj_update_layout(label);
  if (lv_obj_get_height(label) > lines * lv_font_get_line_height(font)) {
    lv_obj_set_height(label, lines * lv_font_get_line_height(font));
    lv_label_set_long_mode(label, LV_LABEL_LONG_MODE_DOTS);
  }
  return label;
}

#define LINE_PAUSE_MS 1500
#define LINE_PX_PER_S 35
#define LINE_GAP "      "

static void set_line_x(void *label, int32_t x) {
  lv_obj_set_x(label, x);
}

static int32_t text_width(const lv_font_t *font, const char *text) {
  lv_point_t size;
  lv_text_get_size(&size, text, font, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
  return size.x;
}

lv_obj_t *ui_row_line(gadget_ui_t *ui, lv_obj_t *parent, const lv_font_t *font,
                      const gadget_row_t *row, int32_t width, bool selected, bool with_project) {
  char text[GADGET_CFG_LINE_BYTES + GADGET_PROJECT_SIZE + 32];
  char twice[2 * sizeof(text) + sizeof(LINE_GAP)];
  uint32_t hash = 2166136261u;
  if (row->line[0] != '\0') {
    lv_snprintf(text, sizeof(text), "%s", row->line);
  } else if (with_project) {
    lv_snprintf(text, sizeof(text), "%s %s", ui_phase_icon(row->phase), row->project);
  } else {
    lv_snprintf(text, sizeof(text), "%s %s", ui_phase_icon(row->phase), ui_phase_label(row->phase));
  }
  for (char *c = text; *c != '\0'; c++) {
    if (*c == '\n') *c = ' ';
    hash = (hash ^ (uint8_t)*c) * 16777619u;
  }
  if (!selected || ui->asleep || text_width(font, ui_text(font, text)) <= width) {
    return ui_label_lines(parent, font, UI_TEXT_DIM, text, width, 1);
  }

  /* The text twice with a gap between: moved left by one text and one gap it looks as it did
     at the start, so the loop has no seam. */
  lv_snprintf(twice, sizeof(twice), "%s" LINE_GAP, text);
  int32_t distance = text_width(font, ui_text(font, twice));
  uint32_t duration = (uint32_t)distance * 1000 / LINE_PX_PER_S;
  lv_snprintf(twice, sizeof(twice), "%s" LINE_GAP "%s", text, text);
  lv_obj_t *window = ui_box(parent, 0, 0, width, lv_font_get_line_height(font), UI_BLACK);
  lv_obj_set_style_bg_opa(window, LV_OPA_TRANSP, 0);
  lv_obj_t *label = ui_label(window, font, UI_TEXT_DIM, twice);
  lv_label_set_long_mode(label, LV_LABEL_LONG_MODE_CLIP);

  if (strcmp(ui->line_id, row->id) != 0 || ui->line_hash != hash) {
    lv_snprintf(ui->line_id, sizeof(ui->line_id), "%s", row->id);
    ui->line_hash = hash;
    ui->line_start = lv_tick_get();
  }
  uint32_t at = lv_tick_elaps(ui->line_start) % (LINE_PAUSE_MS + duration);
  lv_anim_t anim;
  lv_anim_init(&anim);
  lv_anim_set_var(&anim, label);
  lv_anim_set_exec_cb(&anim, set_line_x);
  lv_anim_set_values(&anim, 0, -distance);
  lv_anim_set_duration(&anim, duration);
  lv_anim_set_repeat_count(&anim, LV_ANIM_REPEAT_INFINITE);
  lv_anim_set_repeat_delay(&anim, LINE_PAUSE_MS);
  lv_anim_set_early_apply(&anim, false);
  if (at < LINE_PAUSE_MS) {
    lv_anim_set_delay(&anim, LINE_PAUSE_MS - at);
  } else {
    anim.act_time = (int32_t)(at - LINE_PAUSE_MS);
    lv_obj_set_x(label, -(int32_t)((uint64_t)distance * (at - LINE_PAUSE_MS) / duration));
  }
  lv_anim_start(&anim);
  return window;
}

void ui_fill_body(gadget_ui_t *ui, lv_obj_t *body, gadget_row_t *row, const lv_font_t *font,
                  const lv_font_t *small, int32_t width) {
  const gadget_model_t *model = &ui->app->model;
  lv_obj_set_flex_flow(body, LV_FLEX_FLOW_COLUMN);
  lv_obj_set_style_pad_row(body, 6, 0);
  lv_obj_add_flag(body, LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_set_scroll_dir(body, LV_DIR_VER);
  lv_obj_set_scrollbar_mode(body, LV_SCROLLBAR_MODE_OFF);
  lv_obj_set_style_bg_color(body, UI_GREY, LV_PART_SCROLLBAR);
  lv_obj_set_style_bg_opa(body, LV_OPA_COVER, LV_PART_SCROLLBAR);
  lv_obj_set_style_width(body, 3, LV_PART_SCROLLBAR);
  if (row->ask[0] != '\0') {
    lv_obj_set_width(ui_label(body, font, ui_online(ui) ? UI_TEXT : UI_TEXT_DIM, row->ask), width);
  } else if (row->line[0] != '\0') {
    lv_obj_set_width(ui_label(body, font, UI_TEXT_DIM, row->line), width);
  }
  if (model->summary_state != GADGET_SUMMARY_NONE && strcmp(model->summary_thread, row->id) == 0) {
    bool ready = model->summary_state == GADGET_SUMMARY_READY;
    ui_label(body, small, UI_TEXT_DIM, ready ? "Summary" : "Summarizing\xE2\x80\xA6");
    if (ready) lv_obj_set_width(ui_label(body, font, UI_TEXT, model->summary_text), width);
  }
}

/* Keeps the app's idea of how far the owner has read in step with a finger's scrolling. */
static void on_body_scrolled(lv_event_t *event) {
  gadget_ui_t *ui = lv_event_get_user_data(event);
  gadget_app_t *app = ui->app;
  if (ui->body == NULL || ui->scroll_step <= 0) return;
  int steps = (int)(lv_obj_get_scroll_y(ui->body) / ui->scroll_step);
  if (steps >= app->scroll_max) steps = app->scroll_max - 1;
  if (lv_obj_get_scroll_bottom(ui->body) <= 0) steps = app->scroll_max;
  app->scroll = (int16_t)(steps > 0 ? steps : 0);
  gadget_app_active(app);
}

void ui_finish_detail(gadget_ui_t *ui, lv_obj_t *body, gadget_row_t *row) {
  lv_obj_update_layout(ui->root);
  int32_t visible = lv_obj_get_content_height(body);
  int32_t hidden = lv_obj_get_scroll_bottom(body);
  ui->body = body;
  ui->scroll_step = visible * 2 / 3 > 0 ? visible * 2 / 3 : 1;
  int steps = hidden > 0 ? (int)((hidden + ui->scroll_step - 1) / ui->scroll_step) : 0;
  if (hidden > 0) lv_obj_set_scrollbar_mode(body, LV_SCROLLBAR_MODE_ON);
  gadget_app_ask_shown(ui->app, row, steps);
  int32_t y = ui->app->scroll * ui->scroll_step;
  lv_obj_scroll_to_y(body, y < hidden ? y : (hidden > 0 ? hidden : 0), LV_ANIM_OFF);
  lv_obj_add_event_cb(body, on_body_scrolled, LV_EVENT_SCROLL_END, ui);
}

static void on_row_clicked(lv_event_t *event) {
  gadget_ui_t *ui = lv_event_get_user_data(event);
  int position = (int)(intptr_t)lv_obj_get_user_data(lv_event_get_current_target(event));
  gadget_model_select(&ui->app->model, position);
  gadget_input_click(&ui->app->inputs, GADGET_IN_OK);
}

void ui_on_row_click(gadget_ui_t *ui, lv_obj_t *row_box, int position) {
  if (!ui->app->hal.board->touch) return;
  lv_obj_set_user_data(row_box, (void *)(intptr_t)position);
  lv_obj_add_flag(row_box, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_add_event_cb(row_box, on_row_clicked, LV_EVENT_CLICKED, ui);
}

static void on_input_clicked(lv_event_t *event) {
  gadget_ui_t *ui = lv_event_get_user_data(event);
  intptr_t input = (intptr_t)lv_obj_get_user_data(lv_event_get_current_target(event));
  gadget_input_click(&ui->app->inputs, (gadget_input_t)input);
}

void ui_click_sends(gadget_ui_t *ui, lv_obj_t *target, gadget_input_t input) {
  lv_obj_set_user_data(target, (void *)(intptr_t)input);
  lv_obj_add_flag(target, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_add_event_cb(target, on_input_clicked, LV_EVENT_CLICKED, ui);
}

static void on_back_held(lv_event_t *event) {
  gadget_ui_t *ui = lv_event_get_user_data(event);
  lv_obj_t *target = lv_event_get_current_target(event);
  lv_event_code_t code = lv_event_get_code(event);
  /* A redraw can take the label away under the finger; the key must still come up. */
  if (code == LV_EVENT_DELETE && !lv_obj_has_state(target, LV_STATE_PRESSED)) return;
  gadget_input_push(&ui->app->inputs, GADGET_IN_BACK,
                    code == LV_EVENT_PRESSED ? GADGET_EDGE_PRESS : GADGET_EDGE_RELEASE);
}

void ui_hold_is_back(gadget_ui_t *ui, lv_obj_t *target) {
  if (!ui->app->hal.board->touch) return;
  lv_obj_add_flag(target, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_set_ext_click_area(target, 8);
  lv_obj_add_event_cb(target, on_back_held, LV_EVENT_PRESSED, ui);
  lv_obj_add_event_cb(target, on_back_held, LV_EVENT_RELEASED, ui);
  lv_obj_add_event_cb(target, on_back_held, LV_EVENT_PRESS_LOST, ui);
  lv_obj_add_event_cb(target, on_back_held, LV_EVENT_DELETE, ui);
}

int ui_actions(const gadget_ui_t *ui, const gadget_row_t *row, ui_action_t out[2]) {
  const gadget_model_t *model = &ui->app->model;
  int count = 0;
  // A row with no request key, as for a linked environment's thread, cannot be answered here.
  if (row->phase == GADGET_PHASE_APPROVAL && row->request[0] != '\0' && model->can_respond) {
    out[count++] = (ui_action_t){"Decline", UI_BAD, GADGET_IN_DECLINE, true};
    out[count++] = (ui_action_t){"Approve", UI_GOOD, GADGET_IN_APPROVE, true};
    return count;
  }
  if (row->phase == GADGET_PHASE_WORKING && model->can_stop) {
    out[count++] = (ui_action_t){"Stop", UI_BAD, GADGET_IN_STOP, false};
  }
  out[count++] = (ui_action_t){"Summary", UI_TEXT, GADGET_IN_TALK, false};
  return count;
}

/* An answer by touch takes a finger kept on the button, as a key takes a hold. The button fills
   with its colour meanwhile; let go early and it says what it wanted. */
static void on_button_held(lv_event_t *event) {
  gadget_ui_t *ui = lv_event_get_user_data(event);
  lv_obj_t *button = lv_event_get_current_target(event);
  lv_event_code_t code = lv_event_get_code(event);
  if (code == LV_EVENT_PRESSED) {
    ui->hold_start = lv_tick_get();
    ui->hold_done = false;
  } else if (code == LV_EVENT_RELEASED) {
    if (!ui->hold_done) lv_label_set_text(lv_obj_get_child(button, 0), "Hold");
  } else if (!ui->hold_done && lv_tick_elaps(ui->hold_start) >= gadget_app_hold_ms(ui->app)) {
    ui->hold_done = true;
    gadget_input_click(&ui->app->inputs, (gadget_input_t)(intptr_t)lv_obj_get_user_data(button));
  }
}

lv_obj_t *ui_button(gadget_ui_t *ui, lv_obj_t *parent, const ui_action_t *action,
                    const lv_font_t *font) {
  static const lv_style_prop_t filled[] = {LV_STYLE_BG_COLOR, LV_STYLE_PROP_INV};
  static lv_style_transition_dsc_t fill, drain;
  lv_obj_t *button = ui_box(parent, 0, 0, 10, 10, UI_ROW_SELECTED);
  lv_obj_set_style_radius(button, LV_RADIUS_CIRCLE, 0);
  lv_obj_set_style_border_color(button, action->color, 0);
  lv_obj_set_style_border_width(button, 2, 0);
  lv_obj_center(ui_label(button, font, action->color, action->text));
  if (!action->hold) {
    ui_click_sends(ui, button, action->input);
    return button;
  }
  lv_style_transition_dsc_init(&fill, filled, lv_anim_path_linear, gadget_app_hold_ms(ui->app), 0,
                               NULL);
  lv_style_transition_dsc_init(&drain, filled, lv_anim_path_linear, 150, 0, NULL);
  lv_obj_set_style_transition(button, &drain, 0);
  lv_obj_set_style_transition(button, &fill, LV_STATE_PRESSED);
  lv_obj_set_style_bg_color(button, lv_color_mix(action->color, UI_BLACK, LV_OPA_50),
                            LV_STATE_PRESSED);
  lv_obj_set_user_data(button, (void *)(intptr_t)action->input);
  lv_obj_add_flag(button, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_add_event_cb(button, on_button_held, LV_EVENT_PRESSED, ui);
  lv_obj_add_event_cb(button, on_button_held, LV_EVENT_PRESSING, ui);
  lv_obj_add_event_cb(button, on_button_held, LV_EVENT_RELEASED, ui);
  return button;
}

/* A swipe to the right goes back, as the Back key does. */
static void on_gesture(lv_event_t *event) {
  gadget_ui_t *ui = lv_event_get_user_data(event);
  if (lv_indev_get_gesture_dir(lv_indev_active()) != LV_DIR_RIGHT) return;
  lv_indev_wait_release(lv_indev_active());
  gadget_input_click(&ui->app->inputs, GADGET_IN_BACK);
}

void gadget_ui_init(gadget_ui_t *ui, gadget_app_t *app) {
  memset(ui, 0, sizeof(*ui));
  ui->app = app;
  lv_obj_t *screen = lv_screen_active();
  lv_obj_set_style_bg_color(screen, UI_BLACK, 0);
  lv_obj_set_style_bg_opa(screen, LV_OPA_COVER, 0);
  lv_obj_remove_flag(screen, LV_OBJ_FLAG_SCROLLABLE);
  if (app->hal.board->touch) lv_obj_add_event_cb(screen, on_gesture, LV_EVENT_GESTURE, ui);
}

void gadget_ui_render(gadget_ui_t *ui) {
  gadget_app_t *app = ui->app;
  const gadget_board_t *board = app->hal.board;
  const gadget_ui_layout_t *layout = board->layout == GADGET_LAYOUT_ROUND  ? &gadget_ui_round
                                     : board->layout == GADGET_LAYOUT_WIDE ? &gadget_ui_wide
                                                                           : &gadget_ui_tall;
  char text[96];
  if (board->layout == GADGET_LAYOUT_NONE) return;
  /* A dark screen scrolls nothing; waking draws again, and the line starts over. */
  bool asleep = app->screen_power == GADGET_SCREEN_OFF;
  if (asleep != ui->asleep) {
    ui->asleep = asleep;
    ui->line_id[0] = '\0';
    if (asleep) {
      lv_anim_delete(NULL, set_line_x);
    } else {
      ui->drawn = false;
    }
  }
  /* Turned on its side the panel is another shape, and everything is laid out again. */
  int32_t width = lv_display_get_horizontal_resolution(NULL);
  if (width != ui->width) {
    ui->width = width;
    ui->drawn = false;
  }
  ui_press_render(ui);
  /* The idle face draws itself, frame by frame. */
  if (ui_idle_render(ui)) return;
  if (ui->drawn && ui->revision == app->model.revision) return;
  ui->drawn = true;

  lv_obj_t *screen = lv_screen_active();
  lv_obj_clean(screen);
  ui->body = NULL;
  ui->root = ui_box(screen, 0, 0, lv_display_get_horizontal_resolution(NULL),
                    lv_display_get_vertical_resolution(NULL), UI_BLACK);
  lv_obj_update_layout(ui->root);

  gadget_row_t *row = gadget_app_detail_row(app);
  if (app->model.conn == GADGET_CONN_UNPAIRED) {
    bool failed = app->note_kind == GADGET_NOTE_ERROR;
    layout->message(ui, "Pair this gadget",
                    "In the app, open\nSettings \xE2\x86\x92 Gadgets\n\xE2\x86\x92 Add gadget",
                    failed ? app->note : (app->pair_hint != NULL ? app->pair_hint : ""),
                    failed ? UI_BAD : UI_TEXT_DIM);
  } else if (app->model.conn == GADGET_CONN_UPDATE) {
    lv_snprintf(text, sizeof(text), "The server speaks protocol %d.\nThis gadget speaks %d.",
                (int)app->server_version, GADGET_PROTOCOL_VERSION);
    layout->message(ui, "Update firmware", text, "It will reconnect once updated.", UI_TEXT_DIM);
  } else if (row != NULL) {
    layout->detail(ui, row);
  } else {
    layout->board(ui);
  }
  /* Read after building: reporting the ask can itself move the revision. */
  ui->revision = app->model.revision;
}
