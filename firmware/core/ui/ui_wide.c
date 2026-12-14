#include "ui_internal.h"

/* A tall panel turned on its side (320x172): short rows that spend the width on one line of
   title and one of status, and a detail screen with the thread on the left and its ask beside it. */

#define STATUS_H 22
#define ROW_H 35
#define ROW_GAP 2
#define ROW_INSET 3
#define BAR_W 4
#define BAR_INSET 5
#define TEXT_X (BAR_W + 9)
#define SIDE_PERCENT 40
#define BUTTON_H 30
#define BUTTON_GAP 6

static const lv_font_t *const font_title = UI_FONT_14B;
static const lv_font_t *const font_text = UI_FONT_14;
static const lv_font_t *const font_small = UI_FONT_12;
/* The marks of the status line are drawn a size up, where their shapes still read. */
static const lv_font_t *const font_status = UI_FONT_14;
static const lv_font_t *const font_heading = UI_FONT_16B;

static void board(gadget_ui_t *ui) {
  gadget_model_t *model = &ui->app->model;
  int32_t width = lv_obj_get_width(ui->root);
  int32_t height = lv_obj_get_height(ui->root);
  int fit = (int)((height - STATUS_H) / (ROW_H + ROW_GAP));
  int first = ui_first_row(ui, fit);
  int selected = gadget_model_selected(model);
  int32_t row_w = width - 2 * ROW_INSET;
  int32_t text_w = row_w - TEXT_X - 8;
  int32_t status_y = (STATUS_H - lv_font_get_line_height(font_status)) / 2;

  lv_obj_t *left = ui_label(ui->root, font_status, ui_conn_color(ui), ui_conn_label(ui));
  lv_obj_set_pos(left, 8, status_y);
  ui_hold_is_back(ui, left);
  lv_obj_align(ui_status_marks(ui, ui->root, font_status), LV_ALIGN_TOP_RIGHT, -8, status_y);

  if (gadget_model_count(model) == 0) {
    lv_obj_t *empty = ui_label(ui->root, font_text, UI_TEXT_DIM,
                               ui_online(ui) ? "Nothing running" : "No threads yet");
    lv_obj_align(empty, LV_ALIGN_CENTER, 0, STATUS_H / 2);
    return;
  }
  for (int slot = 0; slot < fit; slot++) {
    gadget_row_t *row = gadget_model_at(model, first + slot);
    if (row == NULL) break;
    bool is_selected = first + slot == selected;
    int32_t y = STATUS_H + slot * (ROW_H + ROW_GAP);
    lv_obj_t *box = ui_box(ui->root, ROW_INSET, y, row_w, ROW_H, UI_ROW_SELECTED);
    lv_obj_set_style_radius(box, 6, 0);
    if (!is_selected) lv_obj_set_style_bg_opa(box, LV_OPA_TRANSP, 0);
    lv_obj_t *bar = ui_box(box, 0, BAR_INSET, BAR_W, ROW_H - 2 * BAR_INSET, ui_phase_color(ui, row));
    lv_obj_set_style_radius(bar, BAR_W / 2, 0);

    /* The project sits at the right of the title's line, on its baseline, and takes at most a
       third of it. */
    int32_t title_h = lv_font_get_line_height(font_title);
    int32_t small_h = lv_font_get_line_height(font_small);
    int32_t top = (ROW_H - title_h - small_h) / 2;
    lv_obj_t *project = ui_label_lines(box, font_small, UI_TEXT_DIM, row->project, text_w / 3, 1);
    lv_obj_set_width(project, LV_SIZE_CONTENT);
    lv_obj_set_style_max_width(project, text_w / 3, 0);
    lv_obj_update_layout(project);
    int32_t project_w = lv_obj_get_width(project);
    lv_obj_set_pos(project, row_w - 8 - project_w,
                   top + (title_h - font_title->base_line) - (small_h - font_small->base_line));
    lv_obj_t *title = ui_label_lines(box, font_title, ui_online(ui) ? UI_TEXT : UI_TEXT_DIM,
                                     row->title, text_w - project_w - 10, 1);
    lv_obj_set_pos(title, TEXT_X, top);
    lv_obj_t *line = ui_row_line(ui, box, font_small, row, text_w, is_selected, false);
    lv_obj_set_pos(line, TEXT_X, top + title_h);
    ui_on_row_click(ui, box, first + slot);
  }
  int more = gadget_model_count(model) - first - fit;
  if (first > 0) ui_box(ui->root, width - 2, STATUS_H + 2, 2, 10, UI_GREY);
  if (more > 0) ui_box(ui->root, width - 2, height - 12, 2, 10, UI_GREY);
}

static lv_obj_t *column(lv_obj_t *parent, int32_t width, int32_t height) {
  lv_obj_t *box = ui_box(parent, 0, 0, width, height, UI_BLACK);
  lv_obj_set_flex_flow(box, LV_FLEX_FLOW_COLUMN);
  lv_obj_set_style_pad_hor(box, 8, 0);
  lv_obj_set_style_pad_ver(box, 6, 0);
  lv_obj_set_style_pad_row(box, 2, 0);
  return box;
}

static void detail(gadget_ui_t *ui, gadget_row_t *row) {
  int32_t width = lv_obj_get_width(ui->root);
  int32_t side_w = width * SIDE_PERCENT / 100;
  char footer[GADGET_NOTE_SIZE];
  lv_color_t color = ui_online(ui) ? ui_phase_color(ui, row) : UI_WARN;
  bool touch = ui->app->hal.board->touch;
  lv_obj_set_flex_flow(ui->root, LV_FLEX_FLOW_COLUMN);

  lv_obj_t *top = ui_box(ui->root, 0, 0, width, 10, UI_BLACK);
  lv_obj_set_flex_grow(top, 1);
  lv_obj_set_flex_flow(top, LV_FLEX_FLOW_ROW);

  lv_obj_t *side = column(top, side_w, LV_PCT(100));
  lv_obj_set_style_border_side(side, LV_BORDER_SIDE_LEFT, 0);
  lv_obj_set_style_border_width(side, 4, 0);
  lv_obj_set_style_border_color(side, color, 0);
  if (ui_online(ui)) {
    lv_snprintf(footer, sizeof(footer), "%s%s %s", touch ? UI_ICON_BACK "  " : "",
                ui_phase_icon(row->phase), ui_phase_label(row->phase));
  } else {
    lv_snprintf(footer, sizeof(footer), "%s%s", touch ? UI_ICON_BACK "  " : "", ui_conn_label(ui));
  }
  lv_obj_t *phase = ui_label(side, font_small, color, footer);
  if (touch) {
    lv_obj_set_ext_click_area(phase, 10);
    ui_click_sends(ui, phase, GADGET_IN_BACK);
  }
  ui_label_lines(side, font_heading, UI_TEXT, row->title, side_w - 20, 4);
  ui_label_lines(side, font_small, UI_TEXT_DIM, row->project, side_w - 20, 1);

  lv_obj_t *body = column(top, 10, LV_PCT(100));
  lv_obj_set_flex_grow(body, 1);
  lv_obj_set_style_border_side(body, LV_BORDER_SIDE_LEFT, 0);
  lv_obj_set_style_border_width(body, 1, 0);
  lv_obj_set_style_border_color(body, UI_ROW_SELECTED, 0);
  ui_fill_body(ui, body, row, font_text, font_small, width - side_w - 23);

  lv_color_t footer_color = ui_footer(ui, footer, sizeof(footer));
  if (ui_touch_actions(ui, row)) {
    ui_action_t actions[2];
    int count = ui_actions(ui, row, actions);
    lv_obj_t *foot = column(ui->root, width, LV_SIZE_CONTENT);
    lv_obj_set_flex_flow(foot, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(foot, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    lv_obj_set_style_pad_column(foot, BUTTON_GAP, 0);
    lv_obj_set_style_pad_ver(foot, 4, 0);
    lv_obj_set_style_bg_color(foot, UI_ROW, 0);
    for (int i = 0; i < count; i++) {
      lv_obj_set_size(ui_button(ui, foot, &actions[i], font_title), (width - 16 - BUTTON_GAP) / 2,
                      BUTTON_H);
    }
  } else if (footer[0] != '\0') {
    lv_obj_t *foot = column(ui->root, width, LV_SIZE_CONTENT);
    lv_obj_set_style_pad_ver(foot, 3, 0);
    lv_obj_set_style_bg_color(foot, UI_ROW, 0);
    lv_obj_set_width(ui_label(foot, font_small, footer_color, footer), width - 16);
  }
  ui_finish_detail(ui, body, row);
}

static void message(gadget_ui_t *ui, const char *title, const char *body, const char *foot,
                    lv_color_t foot_color) {
  int32_t width = lv_obj_get_width(ui->root);
  lv_obj_set_flex_flow(ui->root, LV_FLEX_FLOW_COLUMN);
  lv_obj_set_flex_align(ui->root, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
  lv_obj_set_style_pad_row(ui->root, 8, 0);
  const char *texts[] = {title, body, foot};
  const lv_font_t *fonts[] = {font_heading, font_text, font_small};
  lv_color_t colors[] = {UI_TEXT, UI_TEXT_DIM, foot_color};
  for (int i = 0; i < 3; i++) {
    if (texts[i][0] == '\0') continue;
    lv_obj_t *label = ui_label(ui->root, fonts[i], colors[i], texts[i]);
    lv_obj_set_width(label, width - 24);
    lv_obj_set_style_text_align(label, LV_TEXT_ALIGN_CENTER, 0);
  }
}

const gadget_ui_layout_t gadget_ui_wide = {board, detail, message};
