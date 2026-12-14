/* What a press looks like while it is being made: a pip for each press counted, a line that
   fills while a button is held, and then a word for what the gadget took it to mean. It sits on
   LVGL's top layer, over the screens and the idle face alike, in the corner the footer owns, so
   it never covers the text of a request. */

#include "ui_internal.h"

#include <string.h>

#define MAX_PIPS 3

static struct {
  lv_obj_t *line; /* the hold, along the bottom edge of a flat panel */
  lv_obj_t *ring; /* the hold, round the rim of a round one */
  lv_obj_t *chip;
  lv_obj_t *pips[MAX_PIPS];
  lv_obj_t *label;
  int32_t width, height;
  bool round;
  gadget_press_view_t shown;
  const lv_font_t *font;
  int32_t pip;
} press;

static lv_color_t tone_color(uint8_t tone) {
  return tone == GADGET_TONE_GOOD ? UI_GOOD : tone == GADGET_TONE_BAD ? UI_BAD : UI_TEXT;
}

static void build(const gadget_board_t *board, int32_t width, int32_t height) {
  lv_obj_t *top = lv_layer_top();
  bool large = width >= 400 && height >= 400;
  int32_t thick = large ? 6 : 4;
  lv_obj_clean(top);
  memset(&press, 0, sizeof(press));
  press.width = width;
  press.height = height;
  press.round = board->round;
  press.font = large ? UI_FONT_16 : UI_FONT_12;
  press.pip = large ? 10 : 7;

  if (press.round) {
    press.ring = lv_arc_create(top);
    lv_obj_remove_style_all(press.ring);
    lv_obj_set_size(press.ring, width, height);
    lv_obj_remove_flag(press.ring, LV_OBJ_FLAG_CLICKABLE);
    lv_arc_set_bg_angles(press.ring, 0, 360);
    lv_arc_set_rotation(press.ring, 270);
    lv_arc_set_range(press.ring, 0, 100);
    lv_obj_set_style_arc_width(press.ring, thick, LV_PART_INDICATOR);
    lv_obj_set_style_arc_opa(press.ring, LV_OPA_COVER, LV_PART_INDICATOR);
    lv_obj_set_style_arc_rounded(press.ring, true, LV_PART_INDICATOR);
    lv_obj_add_flag(press.ring, LV_OBJ_FLAG_HIDDEN);
  } else {
    press.line = ui_box(top, 0, height - thick, 0, thick, UI_TEXT);
    lv_obj_set_style_radius(press.line, thick / 2, 0);
    lv_obj_add_flag(press.line, LV_OBJ_FLAG_HIDDEN);
  }

  press.chip = ui_box(top, 0, 0, LV_SIZE_CONTENT, LV_SIZE_CONTENT, UI_BLACK);
  lv_obj_set_style_radius(press.chip, LV_RADIUS_CIRCLE, 0);
  lv_obj_set_style_border_width(press.chip, 1, 0);
  lv_obj_set_style_border_color(press.chip, UI_ROW_SELECTED, 0);
  lv_obj_set_style_pad_hor(press.chip, press.pip + 1, 0);
  lv_obj_set_style_pad_ver(press.chip, large ? 6 : 4, 0);
  lv_obj_set_style_pad_column(press.chip, press.pip * 5 / 7, 0);
  lv_obj_set_flex_flow(press.chip, LV_FLEX_FLOW_ROW);
  lv_obj_set_flex_align(press.chip, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_CENTER,
                        LV_FLEX_ALIGN_CENTER);
  for (int i = 0; i < MAX_PIPS; i++) {
    press.pips[i] = ui_box(press.chip, 0, 0, press.pip, press.pip, UI_TEXT);
    lv_obj_set_style_radius(press.pips[i], LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_border_color(press.pips[i], UI_GREY, 0);
  }
  press.label = ui_label(press.chip, press.font, UI_TEXT, "");
  /* The line height of these fonts sits a pixel low against a row of dots. */
  lv_obj_set_style_translate_y(press.label, -1, 0);
  if (press.round) {
    /* Where the marks at six o'clock are, which it stands in front of for a moment. */
    lv_obj_align(press.chip, LV_ALIGN_BOTTOM_MID, 0, -(height * (large ? 5 : 6) / 100));
  } else {
    lv_obj_align(press.chip, LV_ALIGN_BOTTOM_RIGHT, -5, -(thick + 4));
  }
  lv_obj_add_flag(press.chip, LV_OBJ_FLAG_HIDDEN);
}

static void set_hidden(lv_obj_t *object, bool hidden) {
  if (object == NULL || lv_obj_has_flag(object, LV_OBJ_FLAG_HIDDEN) == hidden) return;
  if (hidden) {
    lv_obj_add_flag(object, LV_OBJ_FLAG_HIDDEN);
  } else {
    lv_obj_remove_flag(object, LV_OBJ_FLAG_HIDDEN);
  }
}

void ui_press_render(gadget_ui_t *ui) {
  const gadget_board_t *board = ui->app->hal.board;
  int32_t width = lv_display_get_horizontal_resolution(NULL);
  int32_t height = lv_display_get_vertical_resolution(NULL);
  gadget_press_view_t view;
  gadget_app_press(ui->app, &view);
  if (press.chip == NULL || width != press.width || height != press.height ||
      board->round != press.round) {
    if (!view.visible) return;
    build(board, width, height);
  }
  if (!view.visible) {
    if (press.shown.visible) {
      set_hidden(press.line, true);
      set_hidden(press.ring, true);
      set_hidden(press.chip, true);
      memset(&press.shown, 0, sizeof(press.shown));
    }
    return;
  }

  if (view.hold_percent != press.shown.hold_percent || view.tone != press.shown.tone ||
      !press.shown.visible) {
    lv_color_t color = tone_color(view.tone);
    if (press.line != NULL) {
      lv_obj_set_width(press.line, press.width * view.hold_percent / 100);
      lv_obj_set_style_bg_color(press.line, color, 0);
      set_hidden(press.line, view.hold_percent == 0);
    } else {
      lv_arc_set_value(press.ring, view.hold_percent);
      lv_obj_set_style_arc_color(press.ring, color, LV_PART_INDICATOR);
      set_hidden(press.ring, view.hold_percent == 0);
    }
  }

  bool words = view.label != NULL;
  bool worded = press.shown.label != NULL;
  if (view.pips != press.shown.pips || view.pips_of != press.shown.pips_of ||
      view.label != press.shown.label || view.tone != press.shown.tone || words != worded ||
      !press.shown.visible) {
    for (int i = 0; i < MAX_PIPS; i++) {
      bool counted = i < view.pips;
      set_hidden(press.pips[i], i >= view.pips_of);
      lv_obj_set_style_bg_opa(press.pips[i], counted ? LV_OPA_COVER : LV_OPA_TRANSP, 0);
      lv_obj_set_style_border_width(press.pips[i], counted ? 0 : 1, 0);
    }
    set_hidden(press.label, !words);
    if (words) {
      lv_label_set_text(press.label, ui_text(press.font, view.label));
      lv_obj_set_style_text_color(press.label, tone_color(view.tone), 0);
    }
    set_hidden(press.chip, view.pips_of == 0 && !words);
  }
  press.shown = view;
}
