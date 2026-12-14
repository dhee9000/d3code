#ifndef GADGET_UI_INTERNAL_H
#define GADGET_UI_INTERNAL_H

#include "gadget/ui.h"
#include "ui_fonts.h"

#define UI_BLACK lv_color_hex(0x000000)
#define UI_ROW lv_color_hex(0x101317)
#define UI_ROW_SELECTED lv_color_hex(0x26303B)
#define UI_TEXT lv_color_hex(0xF2F4F7)
#define UI_TEXT_DIM lv_color_hex(0x8B93A1)
#define UI_GREY lv_color_hex(0x5B6370)
#define UI_GOOD lv_color_hex(0x2ECC71)
#define UI_BAD lv_color_hex(0xFF5A52)
#define UI_WARN lv_color_hex(0xFFB000)

#define UI_TEXT_SIZE 640

typedef struct {
  void (*board)(gadget_ui_t *ui);
  void (*detail)(gadget_ui_t *ui, gadget_row_t *row);
  /* Unpaired and update-firmware: a heading, a paragraph and a footnote. */
  void (*message)(gadget_ui_t *ui, const char *title, const char *body, const char *foot,
                  lv_color_t foot_color);
} gadget_ui_layout_t;

extern const gadget_ui_layout_t gadget_ui_tall;
extern const gadget_ui_layout_t gadget_ui_round;
extern const gadget_ui_layout_t gadget_ui_wide;

/* Shows the press being made, if one is, over whatever else is on screen. */
void ui_press_render(gadget_ui_t *ui);
/* Draws the idle face while the app is showing it. False when it is not, and the screens are due. */
bool ui_idle_render(gadget_ui_t *ui);

bool ui_online(const gadget_ui_t *ui);
/* Grey when the board is only the last one known. */
lv_color_t ui_phase_color(const gadget_ui_t *ui, const gadget_row_t *row);
const char *ui_phase_label(uint8_t phase);
const char *ui_phase_icon(uint8_t phase);
/* A lone mark while online; a mark and a word, in the warning colour, while not. */
const char *ui_conn_label(const gadget_ui_t *ui);
lv_color_t ui_conn_color(const gadget_ui_t *ui);
/* How many threads need the owner, the quiet mark and the battery, as many as apply, side by
   side in a box as big as they are. The caller places it. */
lv_obj_t *ui_status_marks(const gadget_ui_t *ui, lv_obj_t *parent, const lv_font_t *font);
/* The footer of the detail screen: a note if one is up, else what the controls do. */
lv_color_t ui_footer(gadget_ui_t *ui, char *out, size_t cap);
/* True when the footer should be the touch buttons instead of text. */
bool ui_touch_actions(gadget_ui_t *ui, const gadget_row_t *row);
/* Text as `font` can draw it. The result lasts until the next call. */
const char *ui_text(const lv_font_t *font, const char *text);
/* The first row to draw so the selection stays in a window of `fit` rows. */
int ui_first_row(gadget_ui_t *ui, int fit);

lv_obj_t *ui_box(lv_obj_t *parent, int32_t x, int32_t y, int32_t w, int32_t h, lv_color_t color);
lv_obj_t *ui_label(lv_obj_t *parent, const lv_font_t *font, lv_color_t color, const char *text);
/* A label of fixed width and at most `lines` lines, ending in dots when it has more to say. */
lv_obj_t *ui_label_lines(lv_obj_t *parent, const lv_font_t *font, lv_color_t color,
                         const char *text, int32_t width, int lines);
/* What the row is doing in one line `width` wide: its status line, or its phase (and project,
   where the row does not show that itself) when it has none. The selected row's scrolls sideways
   when it is too long; the others end in dots. */
lv_obj_t *ui_row_line(gadget_ui_t *ui, lv_obj_t *parent, const lv_font_t *font,
                      const gadget_row_t *row, int32_t width, bool selected, bool with_project);
/* The ask and any summary, stacked in `body`. */
void ui_fill_body(gadget_ui_t *ui, lv_obj_t *body, gadget_row_t *row, const lv_font_t *font,
                  const lv_font_t *small, int32_t width);
/* Records the body for scrolling and tells the app the ask is up. Call last in a detail builder. */
void ui_finish_detail(gadget_ui_t *ui, lv_obj_t *body, gadget_row_t *row);
void ui_on_row_click(gadget_ui_t *ui, lv_obj_t *row_box, int position);
void ui_click_sends(gadget_ui_t *ui, lv_obj_t *target, gadget_input_t input);
/* On a touch board, a finger held on `target` holds Back, which is how quiet mode is switched. */
void ui_hold_is_back(gadget_ui_t *ui, lv_obj_t *target);

typedef struct {
  const char *text;
  lv_color_t color;
  gadget_input_t input;
  bool hold; /* answers only after a finger has stayed on it for the app's hold time */
} ui_action_t;

/* The touch buttons for `row` as things stand, left to right. Returns how many, at most two. */
int ui_actions(const gadget_ui_t *ui, const gadget_row_t *row, ui_action_t out[2]);
lv_obj_t *ui_button(gadget_ui_t *ui, lv_obj_t *parent, const ui_action_t *action,
                    const lv_font_t *font);

#endif
