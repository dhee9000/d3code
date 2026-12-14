#include "ui_internal.h"

/* Everything is placed on a band of the circle and made as wide as the circle is there, so
   nothing reaches past the glass. Sizes are fractions of the diameter. A small panel (240) keeps
   its header further from the rim, where a 14 px line still fits, and gets taller buttons, since
   a finger is no smaller there. */

typedef struct {
  int32_t d;
  const lv_font_t *title;
  const lv_font_t *text;
  const lv_font_t *small;
  int rows;
  int32_t bar;
  int32_t phase_y, title_y, foot_bottom, button_h;
  int title_lines;
} round_t;

static round_t measure(gadget_ui_t *ui) {
  int32_t w = lv_obj_get_width(ui->root);
  int32_t h = lv_obj_get_height(ui->root);
  round_t r = {.d = w < h ? w : h};
  bool large = r.d >= 400;
  r.title = large ? UI_FONT_22B : UI_FONT_14B;
  r.text = large ? UI_FONT_20 : UI_FONT_14;
  r.small = large ? UI_FONT_16 : UI_FONT_12;
  r.rows = large ? 4 : 3;
  r.bar = large ? 7 : 4;
  r.phase_y = r.d * (large ? 6 : 10) / 100;
  r.title_y = r.d * (large ? 13 : 17) / 100;
  r.title_lines = large ? 2 : 1;
  r.foot_bottom = r.d * (large ? 89 : 86) / 100;
  r.button_h = r.d * (large ? 11 : 15) / 100;
  return r;
}

/* The widest span, centred, that stays inside the circle between y and y + h. */
static void span(const round_t *r, int32_t y, int32_t h, int32_t *x, int32_t *w) {
  int32_t radius = r->d / 2;
  int32_t top = radius - y;
  int32_t bottom = y + h - radius;
  int32_t far = top > bottom ? top : bottom;
  int32_t margin = r->d / 40;
  if (far < 0) far = 0;
  lv_sqrt_res_t root;
  lv_sqrt((uint32_t)(radius * radius - far * far > 0 ? radius * radius - far * far : 0), &root,
          0x8000);
  int32_t half = (int32_t)root.i - margin;
  if (half < 0) half = 0;
  *x = radius - half;
  *w = half * 2;
}

static lv_obj_t *band_label(gadget_ui_t *ui, const round_t *r, int32_t y, const lv_font_t *font,
                            lv_color_t color, const char *text, int lines) {
  int32_t x, w;
  span(r, y, lines * lv_font_get_line_height(font), &x, &w);
  lv_obj_t *label = ui_label_lines(ui->root, font, color, text, w, lines);
  lv_obj_set_pos(label, x, y);
  lv_obj_set_style_text_align(label, LV_TEXT_ALIGN_CENTER, 0);
  return label;
}

static void board(gadget_ui_t *ui) {
  gadget_model_t *model = &ui->app->model;
  round_t r = measure(ui);
  int first = ui_first_row(ui, r.rows);
  int selected = gadget_model_selected(model);
  int32_t gap = r.d / 100 + 1;
  int32_t top = r.d * 17 / 100;
  int32_t row_h = (r.d * 66 / 100 - gap * (r.rows - 1)) / r.rows;

  /* The connection at twelve o'clock and the marks at six, each the same distance from the rim. */
  int32_t rim = r.d * (r.d >= 400 ? 5 : 7) / 100;
  ui_hold_is_back(ui, band_label(ui, &r, rim, r.text, ui_conn_color(ui), ui_conn_label(ui), 1));
  lv_obj_align(ui_status_marks(ui, ui->root, r.text), LV_ALIGN_TOP_MID, 0,
               r.d - rim - lv_font_get_line_height(r.text));

  if (gadget_model_count(model) == 0) {
    band_label(ui, &r, r.d / 2 - lv_font_get_line_height(r.title) / 2, r.title, UI_TEXT_DIM,
               ui_online(ui) ? "Nothing running" : "No threads yet", 1);
    return;
  }
  for (int slot = 0; slot < r.rows; slot++) {
    gadget_row_t *row = gadget_model_at(model, first + slot);
    int32_t x, w;
    int32_t y = top + slot * (row_h + gap);
    if (row == NULL) break;
    span(&r, y, row_h, &x, &w);
    lv_obj_t *box =
        ui_box(ui->root, x, y, w, row_h, first + slot == selected ? UI_ROW_SELECTED : UI_ROW);
    lv_obj_set_style_radius(box, r.bar, 0);
    lv_obj_set_style_clip_corner(box, true, 0);
    ui_box(box, 0, 0, r.bar, row_h, ui_phase_color(ui, row));
    int32_t pad = r.bar * 2;
    int32_t lines = lv_font_get_line_height(r.title) + lv_font_get_line_height(r.small);
    int32_t text_y = (row_h - lines) / 2;
    lv_obj_t *title = ui_label_lines(box, r.title, ui_online(ui) ? UI_TEXT : UI_TEXT_DIM,
                                     row->title, w - r.bar - pad * 2, 1);
    lv_obj_set_pos(title, r.bar + pad, text_y);
    lv_obj_t *sub =
        ui_row_line(ui, box, r.small, row, w - r.bar - pad * 2, first + slot == selected, true);
    lv_obj_set_pos(sub, r.bar + pad, text_y + lv_font_get_line_height(r.title));
    ui_on_row_click(ui, box, first + slot);
  }
}

static void action_buttons(gadget_ui_t *ui, const round_t *r, gadget_row_t *row, int32_t y,
                           int32_t h) {
  ui_action_t actions[2];
  int count = ui_actions(ui, row, actions);
  int32_t x, w;
  span(r, y, h, &x, &w);
  int32_t gap = r->d / 40;
  int32_t each = count == 2 ? (w - gap) / 2 : w * 6 / 10;
  int32_t left = count == 2 ? x : x + (w - each) / 2;
  for (int i = 0; i < count; i++) {
    lv_obj_t *button = ui_button(ui, ui->root, &actions[i], r->small);
    lv_obj_set_pos(button, left + i * (each + gap), y);
    lv_obj_set_size(button, each, h);
  }
}

static void detail(gadget_ui_t *ui, gadget_row_t *row) {
  round_t r = measure(ui);
  char footer[GADGET_NOTE_SIZE + 8];
  lv_color_t color = ui_phase_color(ui, row);
  bool touch = ui->app->hal.board->touch;
  int32_t x, w;

  if (ui_online(ui)) {
    lv_snprintf(footer, sizeof(footer), "%s%s %s", touch ? UI_ICON_BACK "  " : "",
                ui_phase_icon(row->phase), ui_phase_label(row->phase));
  } else {
    lv_snprintf(footer, sizeof(footer), "%s%s", touch ? UI_ICON_BACK "  " : "", ui_conn_label(ui));
  }
  lv_obj_t *phase =
      band_label(ui, &r, r.phase_y, r.small, ui_online(ui) ? color : UI_WARN, footer, 1);
  if (touch) {
    lv_obj_set_ext_click_area(phase, r.d / 20);
    ui_click_sends(ui, phase, GADGET_IN_BACK);
  }

  lv_obj_t *title = band_label(ui, &r, r.title_y, r.title, UI_TEXT, row->title, r.title_lines);
  lv_obj_update_layout(title);
  int32_t project_y = r.title_y + lv_obj_get_height(title) + 2;
  band_label(ui, &r, project_y, r.small, UI_TEXT_DIM, row->project, 1);

  int32_t body_y = project_y + lv_font_get_line_height(r.small) + r.d / 50;
  int32_t foot_h = touch ? r.button_h : 2 * lv_font_get_line_height(r.small);
  int32_t foot_y = r.foot_bottom - foot_h;
  int32_t body_h = foot_y - r.d / 50 - body_y;
  span(&r, body_y, body_h, &x, &w);
  lv_obj_t *body = ui_box(ui->root, x, body_y, w, body_h, UI_BLACK);
  lv_obj_set_style_border_side(body, LV_BORDER_SIDE_TOP, 0);
  lv_obj_set_style_border_width(body, 1, 0);
  lv_obj_set_style_border_color(body, UI_ROW_SELECTED, 0);
  lv_obj_set_style_pad_top(body, r.d / 60, 0);
  ui_fill_body(ui, body, row, r.text, r.small, w - 8);

  if (ui_touch_actions(ui, row)) {
    action_buttons(ui, &r, row, foot_y, foot_h);
  } else {
    lv_color_t footer_color = ui_footer(ui, footer, sizeof(footer));
    band_label(ui, &r, foot_y, r.small, footer_color, footer, 2);
  }
  ui_finish_detail(ui, body, row);
}

static void message(gadget_ui_t *ui, const char *title, const char *body, const char *foot,
                    lv_color_t foot_color) {
  round_t r = measure(ui);
  int32_t y = r.d * 31 / 100;
  band_label(ui, &r, y, r.title, UI_TEXT, title, 1);
  y += lv_font_get_line_height(r.title) + r.d / 25;
  lv_obj_t *text = band_label(ui, &r, y, r.small, UI_TEXT_DIM, body, 4);
  lv_obj_update_layout(text);
  y += lv_obj_get_height(text) + r.d / 25;
  if (foot[0] != '\0') band_label(ui, &r, y, r.small, foot_color, foot, 3);
}

const gadget_ui_layout_t gadget_ui_round = {board, detail, message};
