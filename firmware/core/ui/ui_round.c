#include "ui_internal.h"

/* Everything is placed on a band of the circle and made as wide as the circle is there, so
   nothing reaches past the glass. Sizes are fractions of the diameter: 466 and 240 both work. */

typedef struct {
  int32_t d;
  const lv_font_t *title;
  const lv_font_t *text;
  const lv_font_t *small;
  int rows;
  int32_t bar;
} round_t;

static round_t measure(gadget_ui_t *ui) {
  int32_t w = lv_obj_get_width(ui->root);
  int32_t h = lv_obj_get_height(ui->root);
  round_t r = {.d = w < h ? w : h};
  bool large = r.d >= 400;
  r.title = large ? &lv_font_montserrat_20 : &lv_font_montserrat_14;
  r.text = large ? &lv_font_montserrat_20 : &lv_font_montserrat_14;
  r.small = large ? &lv_font_montserrat_16 : &lv_font_montserrat_12;
  r.rows = large ? 4 : 3;
  r.bar = large ? 7 : 4;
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
  char text[GADGET_PROJECT_SIZE + 32];
  int first = ui_first_row(ui, r.rows);
  int selected = gadget_model_selected(model);
  int32_t gap = r.d / 100 + 1;
  int32_t top = r.d * 17 / 100;
  int32_t row_h = (r.d * 66 / 100 - gap * (r.rows - 1)) / r.rows;

  band_label(ui, &r, r.d * 7 / 100, r.small, ui_conn_color(ui), ui_conn_label(ui), 1);
  ui_status_right(ui, text, sizeof(text));
  band_label(ui, &r, r.d * 93 / 100 - lv_font_get_line_height(r.small), r.small, UI_TEXT_DIM, text,
             1);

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
    lv_snprintf(text, sizeof(text), "%s - %s", ui_phase_label(row->phase), row->project);
    lv_obj_t *sub = ui_label_lines(box, r.small, UI_TEXT_DIM, text, w - r.bar - pad * 2, 1);
    lv_obj_set_pos(sub, r.bar + pad, text_y + lv_font_get_line_height(r.title));
    ui_on_row_click(ui, box, first + slot);
  }
}

static void action_buttons(gadget_ui_t *ui, const round_t *r, gadget_row_t *row, int32_t y,
                           int32_t h) {
  const gadget_model_t *model = &ui->app->model;
  struct {
    const char *text;
    lv_color_t color;
    gadget_input_t input;
  } buttons[2];
  int count = 0;
  int32_t x, w;
  if (row->phase == GADGET_PHASE_APPROVAL && model->can_respond) {
    buttons[count].text = "Decline";
    buttons[count].color = UI_BAD;
    buttons[count++].input = GADGET_IN_DECLINE;
    buttons[count].text = "Approve";
    buttons[count].color = UI_GOOD;
    buttons[count++].input = GADGET_IN_APPROVE;
  } else {
    if (row->phase == GADGET_PHASE_WORKING && model->can_stop) {
      buttons[count].text = "Stop";
      buttons[count].color = UI_BAD;
      buttons[count++].input = GADGET_IN_STOP;
    }
    buttons[count].text = "Summary";
    buttons[count].color = UI_TEXT;
    buttons[count++].input = GADGET_IN_TALK;
  }
  span(r, y, h, &x, &w);
  int32_t gap = r->d / 40;
  int32_t each = count == 2 ? (w - gap) / 2 : w * 6 / 10;
  int32_t left = count == 2 ? x : x + (w - each) / 2;
  for (int i = 0; i < count; i++) {
    lv_obj_t *button =
        ui_button(ui, ui->root, buttons[i].text, buttons[i].color, r->small, buttons[i].input);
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

  lv_snprintf(footer, sizeof(footer), "%s%s", touch ? LV_SYMBOL_LEFT "  " : "",
              ui_online(ui) ? ui_phase_label(row->phase) : ui_conn_label(ui));
  lv_obj_t *phase =
      band_label(ui, &r, r.d * 6 / 100, r.small, ui_online(ui) ? color : UI_WARN, footer, 1);
  if (touch) {
    lv_obj_set_ext_click_area(phase, r.d / 20);
    ui_click_sends(ui, phase, GADGET_IN_BACK);
  }

  int32_t title_y = r.d * 13 / 100;
  lv_obj_t *title = band_label(ui, &r, title_y, r.title, UI_TEXT, row->title, 2);
  lv_obj_update_layout(title);
  int32_t project_y = title_y + lv_obj_get_height(title) + 2;
  band_label(ui, &r, project_y, r.small, UI_TEXT_DIM, row->project, 1);

  int32_t body_y = project_y + lv_font_get_line_height(r.small) + r.d / 50;
  int32_t foot_h = touch ? r.d * 11 / 100 : 2 * lv_font_get_line_height(r.small);
  int32_t foot_y = r.d * 89 / 100 - foot_h;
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
