#ifndef GADGET_UI_H
#define GADGET_UI_H

/* The screens, for boards with a display. Needs LVGL 9; the fonts come with the screens. */

#include "gadget/app.h"
#include "lvgl.h"

typedef struct {
  gadget_app_t *app;
  lv_obj_t *root;
  lv_obj_t *body; /* the scrolling text of the detail screen */
  int32_t scroll_step;
  uint32_t revision;
  bool drawn;
  uint32_t hold_start; /* a touch button being held, in LVGL ticks */
  bool hold_done;
  /* The line that is scrolling sideways and since when, so a redraw carries on where it was. */
  char line_id[GADGET_THREAD_ID_SIZE];
  uint32_t line_hash;
  uint32_t line_start;
  bool asleep;
  int32_t width; /* of the display when the screens were last laid out */
} gadget_ui_t;

/* Call after lv_init() and after the display is created. */
void gadget_ui_init(gadget_ui_t *ui, gadget_app_t *app);
/* Call after gadget_app_tick(). Redraws only when the app has something new to show. */
void gadget_ui_render(gadget_ui_t *ui);

#endif
