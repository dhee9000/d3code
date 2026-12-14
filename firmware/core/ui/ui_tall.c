#include "ui_internal.h"

#define STATUS_H 24
#define ROW_H 56
#define ROW_GAP 3
#define ROW_INSET 3
#define BAR_W 4
#define BAR_INSET 6
#define TEXT_X (BAR_W + 9)
#define BUTTON_H 34
#define BUTTON_GAP 6

static const lv_font_t *const font_title = UI_FONT_14B;
static const lv_font_t *const font_text = UI_FONT_14;
static const lv_font_t *const font_small = UI_FONT_12;
/* The marks of the status line are drawn a size up, where their shapes still read. */
static const lv_font_t *const font_status = UI_FONT_14;
static const lv_font_t *const font_heading = UI_FONT_16B;

static void status_line(gadget_ui_t *ui) {
  int32_t y = (STATUS_H - lv_font_get_line_height(font_status)) / 2;
  lv_obj_t *left = ui_label(ui->root, font_status, ui_conn_color(ui), ui_conn_label(ui));
  lv_obj_set_pos(left, 8, y);
  ui_hold_is_back(ui, left);
  lv_obj_align(ui_status_marks(ui, ui->root, font_status), LV_ALIGN_TOP_RIGHT, -8, y);
}

static void board(gadget_ui_t *ui) {
  gadget_model_t *model = &ui->app->model;
  int32_t width = lv_obj_get_width(ui->root);
  int32_t height = lv_obj_get_height(ui->root);
  int fit = (int)((height - STATUS_H) / (ROW_H + ROW_GAP));
  int first = ui_first_row(ui, fit);
  int selected = gadget_model_selected(model);
  int32_t row_w = width - 2 * ROW_INSET;
  int32_t text_w = row_w - TEXT_X - 8;

  status_line(ui);
  if (gadget_model_count(model) == 0) {
    lv_obj_t *empty = ui_label(ui->root, font_text, UI_TEXT_DIM,
                               ui_online(ui) ? "Nothing running" : "No threads yet");
    lv_obj_align(empty, LV_ALIGN_CENTER, 0, 0);
    return;
  }
  for (int slot = 0; slot < fit; slot++) {
    gadget_row_t *row = gadget_model_at(model, first + slot);
    if (row == NULL) break;
    bool is_selected = first + slot == selected;
    int32_t y = STATUS_H + slot * (ROW_H + ROW_GAP);
    /* Only the selected row is lit; the rest are their bar and their words on black. */
    lv_obj_t *box = ui_box(ui->root, ROW_INSET, y, row_w, ROW_H, UI_ROW_SELECTED);
    lv_obj_set_style_radius(box, 6, 0);
    if (!is_selected) lv_obj_set_style_bg_opa(box, LV_OPA_TRANSP, 0);
    lv_obj_t *bar = ui_box(box, 0, BAR_INSET, BAR_W, ROW_H - 2 * BAR_INSET, ui_phase_color(ui, row));
    lv_obj_set_style_radius(bar, BAR_W / 2, 0);
    lv_obj_t *title = ui_label_lines(box, font_title, ui_online(ui) ? UI_TEXT : UI_TEXT_DIM,
                                     row->title, text_w, 2);
    lv_obj_update_layout(title);
    /* The title and the line under it sit together, in the middle of the row. */
    int32_t line_h = lv_font_get_line_height(font_small);
    int32_t top = (ROW_H - lv_obj_get_height(title) - 2 - line_h) / 2;
    lv_obj_set_pos(title, TEXT_X, top);
    lv_obj_t *sub = ui_row_line(ui, box, font_small, row, text_w, is_selected, true);
    lv_obj_set_pos(sub, TEXT_X, top + lv_obj_get_height(title) + 2);
    ui_on_row_click(ui, box, first + slot);
  }
  int more = gadget_model_count(model) - first - fit;
  if (first > 0) ui_box(ui->root, width - 2, STATUS_H + 2, 2, 10, UI_GREY);
  if (more > 0) ui_box(ui->root, width - 2, height - 12, 2, 10, UI_GREY);
}

static lv_obj_t *section(lv_obj_t *parent, int32_t width) {
  lv_obj_t *box = ui_box(parent, 0, 0, width, LV_SIZE_CONTENT, UI_BLACK);
  lv_obj_set_flex_flow(box, LV_FLEX_FLOW_COLUMN);
  lv_obj_set_style_pad_hor(box, 8, 0);
  lv_obj_set_style_pad_ver(box, 6, 0);
  lv_obj_set_style_pad_row(box, 2, 0);
  return box;
}

static void detail(gadget_ui_t *ui, gadget_row_t *row) {
  int32_t width = lv_obj_get_width(ui->root);
  char footer[GADGET_NOTE_SIZE];
  lv_color_t color = ui_phase_color(ui, row);
  bool touch = ui->app->hal.board->touch;
  lv_obj_set_flex_flow(ui->root, LV_FLEX_FLOW_COLUMN);

  if (!ui_online(ui)) {
    lv_obj_t *banner = section(ui->root, width);
    lv_obj_set_style_bg_color(banner, lv_color_hex(0x3A2A00), 0);
    ui_label(banner, font_small, UI_WARN, ui_conn_label(ui));
  } else {
    ui_box(ui->root, 0, 0, width, 4, color);
  }

  lv_obj_t *head = section(ui->root, width);
  lv_snprintf(footer, sizeof(footer), "%s%s %s", touch ? UI_ICON_BACK "  " : "",
              ui_phase_icon(row->phase), ui_phase_label(row->phase));
  lv_obj_t *phase = ui_label(head, font_small, color, footer);
  if (touch) {
    lv_obj_set_ext_click_area(phase, 10);
    ui_click_sends(ui, phase, GADGET_IN_BACK);
  }
  ui_label_lines(head, font_heading, UI_TEXT, row->title, width - 16, 3);
  ui_label_lines(head, font_small, UI_TEXT_DIM, row->project, width - 16, 1);

  lv_obj_t *body = section(ui->root, width);
  lv_obj_set_flex_grow(body, 1);
  lv_obj_set_style_border_side(body, LV_BORDER_SIDE_TOP, 0);
  lv_obj_set_style_border_width(body, 1, 0);
  lv_obj_set_style_border_color(body, UI_ROW_SELECTED, 0);
  ui_fill_body(ui, body, row, font_text, font_small, width - 22);

  lv_color_t footer_color = ui_footer(ui, footer, sizeof(footer));
  if (ui_touch_actions(ui, row)) {
    ui_action_t actions[2];
    int count = ui_actions(ui, row, actions);
    lv_obj_t *foot = section(ui->root, width);
    lv_obj_set_flex_flow(foot, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(foot, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    lv_obj_set_style_pad_column(foot, BUTTON_GAP, 0);
    lv_obj_set_style_bg_color(foot, UI_ROW, 0);
    for (int i = 0; i < count; i++) {
      lv_obj_set_size(ui_button(ui, foot, &actions[i], font_title), (width - 16 - BUTTON_GAP) / 2,
                      BUTTON_H);
    }
  } else if (footer[0] != '\0') {
    lv_obj_t *foot = section(ui->root, width);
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
  lv_obj_set_style_pad_row(ui->root, 12, 0);
  lv_obj_t *heading = ui_label(ui->root, font_heading, UI_TEXT, title);
  lv_obj_set_width(heading, width - 16);
  lv_obj_set_style_text_align(heading, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_t *text = ui_label(ui->root, font_text, UI_TEXT_DIM, body);
  lv_obj_set_width(text, width - 16);
  lv_obj_set_style_text_align(text, LV_TEXT_ALIGN_CENTER, 0);
  if (foot[0] != '\0') {
    lv_obj_t *note = ui_label(ui->root, font_small, foot_color, foot);
    lv_obj_set_width(note, width - 16);
    lv_obj_set_style_text_align(note, LV_TEXT_ALIGN_CENTER, 0);
  }
}

const gadget_ui_layout_t gadget_ui_tall = {board, detail, message};
