/* The idle face: the time, and the pond of gadget/idle.h drawn around it. Everything that moves
   is painted by one object, which repaints only the patches where something changed. */

#include "ui_internal.h"

#include <string.h>

/* Fraunces numerals, written by tools/gen-clock-font.sh. A build for one board names only the
   size that board draws, so the linker leaves the other two out. */
#define CLOCK_FOR(round, width) \
  ((round) ? ((width) >= 400 ? &gadget_clock_132 : &gadget_clock_64) : &gadget_clock_84)
#ifdef GADGET_BOARD_FILE
#if !GADGET_BOARD_DISPLAY_ROUND
LV_FONT_DECLARE(gadget_clock_84)
#define CLOCK_FONT(board) (&gadget_clock_84)
#elif GADGET_BOARD_DISPLAY_W >= 400
LV_FONT_DECLARE(gadget_clock_132)
#define CLOCK_FONT(board) (&gadget_clock_132)
#else
LV_FONT_DECLARE(gadget_clock_64)
#define CLOCK_FONT(board) (&gadget_clock_64)
#endif
#else
LV_FONT_DECLARE(gadget_clock_64)
LV_FONT_DECLARE(gadget_clock_84)
LV_FONT_DECLARE(gadget_clock_132)
#define CLOCK_FONT(board) CLOCK_FOR((board)->round, (board)->width)
#endif

#define TITLE_MS 8000
#define DRIFT_MS 15000
#define EYE lv_color_hex(0xF2F4F7)
#define MINUTES lv_color_hex(0xB4BCC8)

static struct {
  bool active;
  gadget_ui_t *ui;
  lv_obj_t *scene, *hours, *minutes, *title, *count;
  const lv_font_t *clock, *text;
  uint32_t tick;
  int32_t shown_time; /* minute of the day on the labels, -2 before the first */
  int16_t shift_x, shift_y;
  uint32_t shifted_at, seed;
  int8_t named; /* the slot whose title is up */
  int named_position;
  uint32_t named_at;
  uint32_t text_hash;
  lv_area_t mote_box[GADGET_IDLE_MOTES], spark_box[GADGET_IDLE_SPARKS],
      ring_box[GADGET_IDLE_RINGS];
  uint32_t mote_look[GADGET_IDLE_MOTES];
  lv_color_t mote_color[GADGET_IDLE_MOTES];
} face;

static const gadget_idle_t *pond(void) {
  return &face.ui->app->idle;
}

static bool stacked(void) {
  return face.ui->app->hal.board->layout == GADGET_LAYOUT_TALL;
}

static bool sleeping(const gadget_mote_t *mote) {
  return mote->resting && mote->awake == 0;
}

/* ---- Painting ---- */

static void disc(lv_layer_t *layer, int32_t x, int32_t y, int32_t radius, lv_color_t color,
                 lv_opa_t opa) {
  lv_draw_rect_dsc_t dsc;
  lv_area_t area = {x - radius, y - radius, x + radius, y + radius};
  if (radius < 0 || opa == 0) return;
  lv_draw_rect_dsc_init(&dsc);
  dsc.bg_color = color;
  dsc.bg_opa = opa;
  dsc.radius = LV_RADIUS_CIRCLE;
  lv_draw_rect(layer, &dsc, &area);
}

static void circle(lv_layer_t *layer, int32_t x, int32_t y, int32_t radius, lv_color_t color,
                   lv_opa_t opa, int32_t width) {
  lv_draw_arc_dsc_t dsc;
  if (radius < 1 || opa == 0) return;
  lv_draw_arc_dsc_init(&dsc);
  dsc.center.x = x;
  dsc.center.y = y;
  dsc.radius = (uint16_t)radius;
  dsc.width = width;
  dsc.start_angle = 0;
  dsc.end_angle = 360;
  dsc.color = color;
  dsc.opa = opa;
  lv_draw_arc(layer, &dsc);
}

static int32_t body_radius(const gadget_idle_t *idle, const gadget_mote_t *mote) {
  int32_t radius = idle->radius * mote->grow / 255;
  /* A sleeper breathes, each at its own pace. */
  if (sleeping(mote) && ((idle->tick + mote->seed) / (28 + mote->pace % 12)) % 2 == 0) radius -= 1;
  return radius;
}

static void paint_mote(lv_layer_t *layer, const gadget_idle_t *idle, int slot) {
  const gadget_mote_t *mote = &idle->motes[slot];
  int32_t x = GADGET_FIX_INT(mote->x), y = GADGET_FIX_INT(mote->y);
  int32_t radius = body_radius(idle, mote);
  bool asleep = sleeping(mote);
  bool failed = mote->phase == GADGET_PHASE_FAILED;
  lv_color_t color = face.mote_color[slot];
  if (asleep) color = lv_color_mix(color, UI_BLACK, failed ? LV_OPA_50 : LV_OPA_70);

  gadget_fix_t speed = gadget_idle_length(mote->vx, mote->vy);
  if (!mote->resting) {
    /* The tail wags across the way it is going, faster for a mote in a hurry. */
    static const lv_opa_t fade[GADGET_IDLE_TAIL] = {150, 100, 55};
    for (int i = GADGET_IDLE_TAIL - 1; i >= 0; i--) {
      gadget_fix_t unused, wag;
      int32_t tx = GADGET_FIX_INT(mote->tail_x[i]), ty = GADGET_FIX_INT(mote->tail_y[i]);
      gadget_idle_direction((uint16_t)(idle->tick * (7000 + mote->excite * 40) + mote->seed -
                                       (uint32_t)i * 11000),
                            &unused, &wag);
      if (speed > 2048) {
        int32_t swing = (int32_t)(((int64_t)wag * radius * (i + 1)) / (6 * 65536));
        tx += (int32_t)(((int64_t)-mote->vy * swing) / speed);
        ty += (int32_t)(((int64_t)mote->vx * swing) / speed);
      }
      disc(layer, tx, ty, radius * (7 - 2 * i) / 10, color, fade[i]);
    }
  }
  if (mote->excite > 24) disc(layer, x, y, radius + 2 + mote->excite / 64, color, mote->excite / 4);
  disc(layer, x, y, radius, color, LV_OPA_COVER);
  if (face.named == slot) circle(layer, x, y, radius + 4, color, LV_OPA_70, 1);

  /* One eye, looking where it is going. */
  int32_t eye = radius * 2 / 5 < 2 ? 2 : radius * 2 / 5;
  int32_t reach = radius - eye - 1;
  int32_t ex = x, ey = y - reach / 3;
  int32_t px = 0, py = 0;
  if (speed > 2048 && reach > 0) {
    ex = x + (int32_t)(((int64_t)mote->vx * reach) / speed);
    ey = y + (int32_t)(((int64_t)mote->vy * reach) / speed);
    px = (int32_t)(((int64_t)mote->vx * (eye / 2 + 1)) / speed);
    py = (int32_t)(((int64_t)mote->vy * (eye / 2 + 1)) / speed);
  }
  if (radius < 4) return;
  if (asleep || mote->blink > 0) {
    lv_draw_rect_dsc_t lid;
    lv_area_t area = {ex - eye, ey, ex + eye, ey + (radius >= 12 ? 1 : 0)};
    lv_draw_rect_dsc_init(&lid);
    lid.bg_color = lv_color_mix(color, UI_BLACK, LV_OPA_40);
    lv_draw_rect(layer, &lid, &area);
    return;
  }
  disc(layer, ex, ey, eye, EYE, LV_OPA_COVER);
  disc(layer, ex + px / 2, ey + py / 2, eye / 2, UI_BLACK, LV_OPA_COVER);
}

static void mote_area(const gadget_idle_t *idle, const gadget_mote_t *mote, lv_area_t *area) {
  int32_t x = GADGET_FIX_INT(mote->x), y = GADGET_FIX_INT(mote->y);
  int32_t reach = idle->radius + 7;
  lv_area_set(area, x - reach, y - reach, x + reach, y + reach);
  for (int i = 0; i < GADGET_IDLE_TAIL; i++) {
    int32_t tx = GADGET_FIX_INT(mote->tail_x[i]), ty = GADGET_FIX_INT(mote->tail_y[i]);
    int32_t tail = idle->radius * 13 / 10 + 1;
    if (tx - tail < area->x1) area->x1 = tx - tail;
    if (ty - tail < area->y1) area->y1 = ty - tail;
    if (tx + tail > area->x2) area->x2 = tx + tail;
    if (ty + tail > area->y2) area->y2 = ty + tail;
  }
}

static bool touches(const lv_area_t *one, const lv_area_t *two) {
  return one->x1 <= two->x2 && one->x2 >= two->x1 && one->y1 <= two->y2 && one->y2 >= two->y1;
}

static void on_draw(lv_event_t *event) {
  lv_layer_t *layer = lv_event_get_layer(event);
  const gadget_idle_t *idle = pond();
  lv_area_t area;
  for (int i = 0; i < GADGET_IDLE_RINGS; i++) {
    const gadget_ring_t *ring = &idle->rings[i];
    if (ring->life == 0 || !touches(&face.ring_box[i], &layer->_clip_area)) continue;
    lv_color_t color = ring->phase == GADGET_IDLE_PLAIN ? UI_TEXT_DIM : UI_TEXT;
    for (int slot = 0; slot < GADGET_IDLE_MOTES && ring->phase != GADGET_IDLE_PLAIN; slot++) {
      if (idle->motes[slot].phase == ring->phase && idle->motes[slot].state != GADGET_MOTE_ABSENT) {
        color = face.mote_color[slot];
      }
    }
    circle(layer, GADGET_FIX_INT(ring->x), GADGET_FIX_INT(ring->y), GADGET_FIX_INT(ring->radius),
           color, (lv_opa_t)(170 * ring->life / ring->life0), idle->radius >= 12 ? 2 : 1);
  }
  /* Sleepers first, so a swimmer passing over one is in front of it. */
  for (int pass = 0; pass < 2; pass++) {
    for (int slot = 0; slot < GADGET_IDLE_MOTES; slot++) {
      const gadget_mote_t *mote = &idle->motes[slot];
      if (mote->state == GADGET_MOTE_ABSENT || mote->delay > 0) continue;
      if (mote->resting != (pass == 0)) continue;
      mote_area(idle, mote, &area);
      if (touches(&area, &layer->_clip_area)) paint_mote(layer, idle, slot);
    }
  }
  for (int i = 0; i < GADGET_IDLE_SPARKS; i++) {
    const gadget_spark_t *spark = &idle->sparks[i];
    if (spark->life == 0) continue;
    lv_color_t color = UI_GOOD;
    for (int slot = 0; slot < GADGET_IDLE_MOTES; slot++) {
      if (idle->motes[slot].phase == spark->phase && idle->motes[slot].state != GADGET_MOTE_ABSENT) {
        color = face.mote_color[slot];
      }
    }
    disc(layer, GADGET_FIX_INT(spark->x), GADGET_FIX_INT(spark->y),
         idle->radius >= 12 ? 3 : (spark->life > spark->life0 / 2 ? 2 : 1), color,
         (lv_opa_t)(255 * spark->life / spark->life0));
  }
}

/* ---- What changed since the last frame ---- */

static void repaint(lv_area_t *was, const lv_area_t *now) {
  if (was->x2 >= was->x1) lv_obj_invalidate_area(face.scene, was);
  if (now != NULL) {
    lv_obj_invalidate_area(face.scene, now);
    *was = *now;
  } else {
    lv_area_set(was, 0, 0, -1, -1);
  }
}

static void track(void) {
  const gadget_idle_t *idle = pond();
  gadget_model_t *model = &face.ui->app->model;
  lv_area_t area;
  for (int slot = 0; slot < GADGET_IDLE_MOTES; slot++) {
    const gadget_mote_t *mote = &idle->motes[slot];
    if (mote->state == GADGET_MOTE_ABSENT || mote->delay > 0) {
      if (face.mote_box[slot].x2 >= face.mote_box[slot].x1) repaint(&face.mote_box[slot], NULL);
      face.mote_look[slot] = 0;
      continue;
    }
    if (slot < GADGET_CFG_ROWS && model->rows[slot].used) {
      face.mote_color[slot] = ui_phase_color(face.ui, &model->rows[slot]);
    }
    /* Everything the painting depends on, so a mote that looks the same is left alone. */
    uint32_t look = (uint32_t)GADGET_FIX_INT(mote->x) * 2654435761u;
    look = (look ^ (uint32_t)GADGET_FIX_INT(mote->y)) * 2654435761u;
    look = (look ^ (uint32_t)GADGET_FIX_INT(mote->tail_x[GADGET_IDLE_TAIL - 1])) * 2654435761u;
    look = (look ^ (uint32_t)GADGET_FIX_INT(mote->tail_y[GADGET_IDLE_TAIL - 1])) * 2654435761u;
    look ^= ((uint32_t)body_radius(idle, mote) << 8) ^ ((uint32_t)(mote->excite / 8) << 16) ^
            ((uint32_t)(mote->blink > 0) << 24) ^ ((uint32_t)(face.named == slot) << 25) ^
            ((uint32_t)mote->phase << 26) ^ ((uint32_t)sleeping(mote) << 29) ^
            lv_color_to_u32(face.mote_color[slot]);
    look |= 1;
    /* A swimmer's tail wags every frame. */
    if (!mote->resting) look = (look ^ idle->tick * 40503u) | 1;
    if (look == face.mote_look[slot]) continue;
    face.mote_look[slot] = look;
    mote_area(idle, mote, &area);
    repaint(&face.mote_box[slot], &area);
  }
  for (int i = 0; i < GADGET_IDLE_SPARKS; i++) {
    const gadget_spark_t *spark = &idle->sparks[i];
    if (spark->life == 0) {
      if (face.spark_box[i].x2 >= face.spark_box[i].x1) repaint(&face.spark_box[i], NULL);
      continue;
    }
    int32_t x = GADGET_FIX_INT(spark->x), y = GADGET_FIX_INT(spark->y);
    lv_area_set(&area, x - 4, y - 4, x + 4, y + 4);
    repaint(&face.spark_box[i], &area);
  }
  for (int i = 0; i < GADGET_IDLE_RINGS; i++) {
    const gadget_ring_t *ring = &idle->rings[i];
    if (ring->life == 0) {
      if (face.ring_box[i].x2 >= face.ring_box[i].x1) repaint(&face.ring_box[i], NULL);
      continue;
    }
    int32_t x = GADGET_FIX_INT(ring->x), y = GADGET_FIX_INT(ring->y);
    int32_t reach = GADGET_FIX_INT(ring->radius) + 3;
    lv_area_set(&area, x - reach, y - reach, x + reach, y + reach);
    repaint(&face.ring_box[i], &area);
  }
}

/* ---- The time and the words ---- */

static void place(void) {
  gadget_app_t *app = face.ui->app;
  const gadget_board_t *board = app->hal.board;
  int32_t width = board->width, height = board->height;
  int32_t line = lv_font_get_line_height(face.clock);
  int32_t small = lv_font_get_line_height(face.text);
  int32_t dx = face.shift_x, dy = face.shift_y;
  bool clock = face.shown_time >= 0;
  lv_obj_update_layout(face.hours);
  lv_obj_update_layout(face.minutes);
  int32_t hours_w = lv_obj_get_width(face.hours), minutes_w = lv_obj_get_width(face.minutes);

  if (stacked()) {
    int32_t top = height * 2 / 5 - line + dy;
    lv_obj_set_pos(face.hours, width / 2 - hours_w / 2 + dx, top);
    lv_obj_set_pos(face.minutes, width / 2 - minutes_w / 2 + dx, top + line - 4);
    lv_obj_set_width(face.title, width - 12);
    lv_obj_set_pos(face.title, 6 + dx / 2, height - 2 * small - 5);
    lv_obj_set_width(face.count, width - 12);
    lv_obj_set_pos(face.count, 6 + dx / 2, height - small - 3);
    gadget_idle_set_floor(&app->idle, height - 2 * small - 9);
    gadget_idle_set_box(&app->idle, width / 2 + dx, top + line - 2,
                        (hours_w > minutes_w ? hours_w : minutes_w) / 2 + 2, line - 2);
    if (!clock) gadget_idle_set_box(&app->idle, -1000, -1000, 0, 0);
    return;
  }
  if (!board->round) {
    int32_t middle = (height - small - 6) / 2 + dy;
    lv_obj_set_pos(face.hours, width / 2 - hours_w / 2 + dx, middle - line / 2);
    lv_obj_set_width(face.title, width - 120);
    lv_obj_set_pos(face.title, 8 + dx / 2, height - small - 3);
    lv_obj_set_width(face.count, 100);
    lv_obj_set_pos(face.count, width - 108 + dx / 2, height - small - 3);
    gadget_idle_set_floor(&app->idle, height - small - 6);
    gadget_idle_set_box(&app->idle, width / 2 + dx, middle, hours_w / 2 + 2, line / 2);
    if (!clock) gadget_idle_set_box(&app->idle, -1000, -1000, 0, 0);
    return;
  }
  /* Round: the words sit under the time, inside the space the motes already leave alone. */
  int32_t block = line + 2 * small + 4;
  int32_t top = height / 2 - block / 2 + dy;
  int32_t words = width * 3 / 5;
  lv_obj_set_pos(face.hours, width / 2 - hours_w / 2 + dx, top);
  lv_obj_set_width(face.title, words);
  lv_obj_set_pos(face.title, width / 2 - words / 2 + dx, top + line + 2);
  lv_obj_set_width(face.count, words);
  lv_obj_set_pos(face.count, width / 2 - words / 2 + dx, top + line + small + 2);
  gadget_idle_set_box(&app->idle, width / 2 + dx, top + block / 2,
                      (hours_w > words ? hours_w : words) / 2 + 2, block / 2);
  if (!clock) gadget_idle_set_box(&app->idle, -1000, -1000, 0, 0);
}

static void show_time(void) {
  int32_t seconds = gadget_app_time_of_day(face.ui->app);
  int32_t minute = seconds < 0 ? -1 : seconds / 60;
  char text[8];
  if (minute == face.shown_time) return;
  face.shown_time = minute;
  if (minute < 0) {
    lv_label_set_text(face.hours, "");
    lv_label_set_text(face.minutes, "");
  } else {
    /* Twelve-hour, as most desks read it; midnight and noon are 12. */
    int hour = (minute / 60) % 12 == 0 ? 12 : (minute / 60) % 12;
    bool night = minute < 6 * 60 || minute >= 22 * 60;
    lv_obj_set_style_text_color(face.hours, night ? UI_TEXT_DIM : UI_TEXT, 0);
    lv_obj_set_style_text_color(face.minutes, night ? UI_GREY : MINUTES, 0);
    if (stacked()) {
      lv_snprintf(text, sizeof(text), "%d", hour);
      lv_label_set_text(face.hours, text);
      lv_snprintf(text, sizeof(text), "%02d", (int)(minute % 60));
      lv_label_set_text(face.minutes, text);
    } else {
      lv_snprintf(text, sizeof(text), "%d:%02d", hour, (int)(minute % 60));
      lv_label_set_text(face.hours, text);
    }
  }
  place();
}

/* Names one thread at a time, the busy ones first, and counts the rest. */
static void show_words(void) {
  gadget_app_t *app = face.ui->app;
  gadget_model_t *model = &app->model;
  int count = gadget_model_count(model), running = 0;
  char words[48];
  for (int i = 0; i < count; i++) {
    running += gadget_model_at(model, i)->phase == GADGET_PHASE_WORKING ? 1 : 0;
  }
  gadget_row_t *row = face.named >= 0 ? &model->rows[face.named] : NULL;
  if (row == NULL || !row->used || lv_tick_elaps(face.named_at) >= TITLE_MS) {
    row = NULL;
    for (int step = 1; step <= count && row == NULL; step++) {
      gadget_row_t *next = gadget_model_at(model, (face.named_position + step) % count);
      /* While anything is running, only running threads are named. */
      if (running == 0 || next->phase == GADGET_PHASE_WORKING) {
        row = next;
        face.named_position = (face.named_position + step) % count;
      }
    }
    face.named = row != NULL ? (int8_t)(row - model->rows) : -1;
    face.named_at = lv_tick_get();
  }

  gadget_app_idle_hint(app, words, sizeof(words));
  bool hint = words[0] != '\0';
  if (!hint && running > 0) {
    lv_snprintf(words, sizeof(words), "%d running", running);
  } else if (!hint && count > 0) {
    lv_snprintf(words, sizeof(words), "%d finished", count);
  }
  const char *title = row != NULL ? row->title : "Nothing running";
  uint32_t hash = 2166136261u;
  for (const char *c = title; *c != '\0'; c++) hash = (hash ^ (uint8_t)*c) * 16777619u;
  for (const char *c = words; *c != '\0'; c++) hash = (hash ^ (uint8_t)*c) * 16777619u;
  if (hash == face.text_hash) return;
  face.text_hash = hash;
  lv_label_set_text(face.title, ui_text(face.text, title));
  lv_label_set_text(face.count, ui_text(face.text, words));
  lv_obj_set_style_text_color(face.count, hint ? UI_TEXT : UI_GREY, 0);
}

/* The numerals never sit still long enough to mark an AMOLED panel. */
static void shift(void) {
  static const uint8_t walk[] = {4, 6, 3, 7, 1, 5, 2, 8, 0, 4, 7, 2, 6, 1, 8, 3, 5, 0};
  uint32_t leg = lv_tick_get() / DRIFT_MS + face.seed;
  int32_t reach = face.ui->app->hal.board->width >= 400 ? 5 : 2;
  int16_t x = (int16_t)(((int32_t)walk[leg % 18] - 4) * reach / 2);
  int16_t y = (int16_t)(((int32_t)walk[(leg * 7 + 5) % 18] - 4) * reach / 2);
  if (x == face.shift_x && y == face.shift_y) return;
  face.shift_x = x;
  face.shift_y = y;
  place();
}

/* ---- Touch ---- */

static void on_touch(lv_event_t *event) {
  gadget_app_t *app = face.ui->app;
  lv_event_code_t code = lv_event_get_code(event);
  lv_point_t point = {0, 0};
  if (code == LV_EVENT_SHORT_CLICKED) {
    gadget_input_click(&app->inputs, GADGET_IN_OK);
    return;
  }
  if (lv_indev_active() != NULL) lv_indev_get_point(lv_indev_active(), &point);
  gadget_idle_touch(&app->idle, code == LV_EVENT_PRESSED || code == LV_EVENT_PRESSING, point.x,
                    point.y);
  gadget_app_active(app);
}

static lv_obj_t *words_label(lv_obj_t *parent, bool centred) {
  lv_obj_t *label = ui_label(parent, face.text, UI_TEXT_DIM, "");
  lv_label_set_long_mode(label, LV_LABEL_LONG_MODE_DOTS);
  lv_obj_set_height(label, lv_font_get_line_height(face.text));
  if (centred) lv_obj_set_style_text_align(label, LV_TEXT_ALIGN_CENTER, 0);
  return label;
}

static void build(gadget_ui_t *ui) {
  const gadget_board_t *board = ui->app->hal.board;
  lv_obj_t *screen = lv_screen_active();
  memset(&face, 0, sizeof(face));
  face.ui = ui;
  face.active = true;
  face.named = -1;
  face.shown_time = -2;
  face.seed = ui->app->idle.rng;
  face.clock = CLOCK_FONT(board);
  face.text = board->round && board->width >= 400 ? UI_FONT_16 : UI_FONT_12;
  for (int i = 0; i < GADGET_IDLE_MOTES; i++) lv_area_set(&face.mote_box[i], 0, 0, -1, -1);
  for (int i = 0; i < GADGET_IDLE_SPARKS; i++) lv_area_set(&face.spark_box[i], 0, 0, -1, -1);
  for (int i = 0; i < GADGET_IDLE_RINGS; i++) lv_area_set(&face.ring_box[i], 0, 0, -1, -1);

  lv_obj_clean(screen);
  ui->body = NULL;
  ui->root = ui_box(screen, 0, 0, board->width, board->height, UI_BLACK);
  face.hours = ui_label(ui->root, face.clock, UI_TEXT, "");
  face.minutes = ui_label(ui->root, face.clock, MINUTES, "");
  face.title = words_label(ui->root, board->round);
  face.count = words_label(ui->root, board->round);
  lv_obj_set_style_text_color(face.count, UI_GREY, 0);
  if (board->layout == GADGET_LAYOUT_WIDE) {
    lv_obj_set_style_text_align(face.count, LV_TEXT_ALIGN_RIGHT, 0);
  }
  face.scene = ui_box(ui->root, 0, 0, board->width, board->height, UI_BLACK);
  lv_obj_set_style_bg_opa(face.scene, LV_OPA_TRANSP, 0);
  lv_obj_add_event_cb(face.scene, on_draw, LV_EVENT_DRAW_MAIN, NULL);
  if (board->touch) {
    lv_obj_add_flag(face.scene, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(face.scene, on_touch, LV_EVENT_PRESSED, NULL);
    lv_obj_add_event_cb(face.scene, on_touch, LV_EVENT_PRESSING, NULL);
    lv_obj_add_event_cb(face.scene, on_touch, LV_EVENT_RELEASED, NULL);
    lv_obj_add_event_cb(face.scene, on_touch, LV_EVENT_PRESS_LOST, NULL);
    lv_obj_add_event_cb(face.scene, on_touch, LV_EVENT_SHORT_CLICKED, NULL);
  }
  face.shifted_at = lv_tick_get();
  face.tick = ui->app->idle.tick - 1;
}

bool ui_idle_render(gadget_ui_t *ui) {
  gadget_app_t *app = ui->app;
  if (app->view != GADGET_VIEW_IDLE) {
    /* The screens draw over whatever is here; the face only has to let go of it. */
    if (face.active) {
      face.active = false;
      ui->drawn = false;
    }
    return false;
  }
  if (!face.active) build(ui);
  if (app->screen_power == GADGET_SCREEN_OFF || face.tick == app->idle.tick) return true;
  face.tick = app->idle.tick;
  show_time();
  shift();
  show_words();
  track();
  return true;
}
