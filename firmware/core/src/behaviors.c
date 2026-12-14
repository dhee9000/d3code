#include "gadget/behaviors.h"

#include <stddef.h>

#define PATTERN(steps, repeat) \
  { steps, (uint8_t)(sizeof(steps) / sizeof(steps[0])), repeat }
#define NO_PATTERN \
  { NULL, 0, false }

static const gadget_step_t led_approval[] = {
    {150, 255, 255}, {150, 0, 0}, {150, 255, 255}, {4550, 0, 0}};
static const gadget_step_t led_input[] = {{300, 255, 255}, {4700, 0, 0}};
static const gadget_step_t led_done[] = {{GADGET_DONE_GLOW_MS, 255, 255}};
static const gadget_step_t led_failed[] = {{120, 255, 255}, {120, 0, 0},     {120, 255, 255},
                                           {120, 0, 0},     {120, 255, 255}, {4400, 0, 0}};
static const gadget_step_t led_working[] = {{1000, 40, 40}};
static const gadget_step_t led_offline[] = {{150, 60, 60}, {9850, 0, 0}};
static const gadget_step_t led_unpaired[] = {{2000, 0, 120}, {2000, 120, 0}};

static const gadget_step_t buzz_double[] = {{120, 255, 255}, {100, 0, 0}, {120, 255, 255}};
static const gadget_step_t buzz_long[] = {{500, 255, 255}};
static const gadget_step_t buzz_tick[] = {{40, 255, 255}};
static const gadget_step_t buzz_triple[] = {
    {80, 255, 255}, {80, 0, 0}, {80, 255, 255}, {80, 0, 0}, {80, 255, 255}};

static const gadget_step_t led_solid[] = {{1000, 255, 255}};
static const gadget_step_t led_breathe[] = {{1300, 20, 255}, {1300, 255, 20}};
static const gadget_step_t buzz_blip[] = {{18, 255, 255}};

/* LED pattern, haptic on entry, haptic reminder, earcon, buzzer pitch. The colours are the
   owner's. */
const gadget_cue_t gadget_cues[GADGET_ATTN_COUNT] = {
    [GADGET_ATTN_NONE] = {NO_PATTERN, NO_PATTERN, 0, GADGET_EARCON_NONE, 0},
    [GADGET_ATTN_WORKING] = {PATTERN(led_working, true), NO_PATTERN, 0, GADGET_EARCON_NONE, 0},
    [GADGET_ATTN_DONE] = {PATTERN(led_done, false), PATTERN(buzz_tick, false), 0,
                          GADGET_EARCON_DONE, 2637},
    [GADGET_ATTN_FAILED] = {PATTERN(led_failed, true), PATTERN(buzz_triple, false), 0,
                            GADGET_EARCON_FAILED, 1047},
    [GADGET_ATTN_INPUT] = {PATTERN(led_input, true), PATTERN(buzz_long, false), 0,
                           GADGET_EARCON_INPUT, 1760},
    [GADGET_ATTN_APPROVAL] = {PATTERN(led_approval, true), PATTERN(buzz_double, false), 60000,
                              GADGET_EARCON_APPROVAL, 2093},
    [GADGET_ATTN_OFFLINE] = {PATTERN(led_offline, true), NO_PATTERN, 0, GADGET_EARCON_NONE, 0},
    [GADGET_ATTN_UNPAIRED] = {PATTERN(led_unpaired, true), NO_PATTERN, 0, GADGET_EARCON_NONE, 0},
};

gadget_color_t gadget_attention_color(gadget_attention_t kind) {
  switch (kind) {
    case GADGET_ATTN_DONE: return GADGET_COLOR_DONE;
    case GADGET_ATTN_FAILED: return GADGET_COLOR_FAILED;
    case GADGET_ATTN_INPUT: return GADGET_COLOR_INPUT;
    case GADGET_ATTN_APPROVAL: return GADGET_COLOR_APPROVAL;
    case GADGET_ATTN_OFFLINE: return GADGET_COLOR_OFFLINE;
    case GADGET_ATTN_UNPAIRED: return GADGET_COLOR_UNPAIRED;
    default: return GADGET_COLOR_WORKING;
  }
}

/* How the light draws attention is the owner's choice; blinking keeps each state's own rhythm. */
static const gadget_pattern_t *led_pattern(gadget_attention_t kind,
                                           const gadget_settings_t *settings) {
  static const gadget_pattern_t solid = PATTERN(led_solid, true);
  static const gadget_pattern_t breathe = PATTERN(led_breathe, true);
  bool asks = kind == GADGET_ATTN_APPROVAL || kind == GADGET_ATTN_INPUT ||
              kind == GADGET_ATTN_FAILED;
  if (asks && settings->led_pattern == GADGET_LED_SOLID) return &solid;
  if (asks && settings->led_pattern == GADGET_LED_BREATHE) return &breathe;
  return &gadget_cues[kind].led;
}

uint8_t gadget_pattern_level(const gadget_pattern_t *pattern, uint64_t elapsed_ms, bool *finished) {
  uint32_t total = 0;
  if (finished != NULL) *finished = false;
  for (int i = 0; i < pattern->count; i++) total += pattern->steps[i].ms;
  if (total == 0) {
    if (finished != NULL) *finished = true;
    return 0;
  }
  if (elapsed_ms >= total) {
    if (!pattern->repeat) {
      if (finished != NULL) *finished = true;
      return 0;
    }
    elapsed_ms %= total;
  }
  for (int i = 0; i < pattern->count; i++) {
    const gadget_step_t *step = &pattern->steps[i];
    if (elapsed_ms < step->ms) {
      int span = (int)step->to - (int)step->from;
      return (uint8_t)((int)step->from + span * (int)elapsed_ms / (int)step->ms);
    }
    elapsed_ms -= step->ms;
  }
  return 0;
}

static gadget_attention_t row_attention(const gadget_row_t *row, uint64_t now_ms) {
  switch (row->phase) {
    case GADGET_PHASE_APPROVAL: return GADGET_ATTN_APPROVAL;
    case GADGET_PHASE_INPUT: return GADGET_ATTN_INPUT;
    case GADGET_PHASE_FAILED: return row->seen ? GADGET_ATTN_NONE : GADGET_ATTN_FAILED;
    case GADGET_PHASE_DONE:
      return row->seen || now_ms - row->since_ms >= GADGET_DONE_GLOW_MS ? GADGET_ATTN_NONE
                                                                        : GADGET_ATTN_DONE;
    default: return GADGET_ATTN_WORKING;
  }
}

gadget_attention_t gadget_attention_pick(const gadget_model_t *model, bool external_power,
                                         uint64_t now_ms, int *slot) {
  if (slot != NULL) *slot = -1;
  if (model->conn == GADGET_CONN_UNPAIRED) return GADGET_ATTN_UNPAIRED;
  if (model->conn != GADGET_CONN_ONLINE) return GADGET_ATTN_OFFLINE;

  gadget_attention_t best = GADGET_ATTN_NONE;
  int best_slot = -1;
  for (int i = 0; i < GADGET_CFG_ROWS; i++) {
    const gadget_row_t *row = &model->rows[i];
    if (!row->used || row->stale) continue;
    gadget_attention_t kind = row_attention(row, now_ms);
    if (kind == GADGET_ATTN_WORKING && !external_power) kind = GADGET_ATTN_NONE;
    /* Among equals an unseen thread wins, so the reminder follows the one still waiting. */
    bool better = kind > best || (kind == best && kind != GADGET_ATTN_NONE && best_slot >= 0 &&
                                  model->rows[best_slot].seen && !row->seen);
    if (better) {
      best = kind;
      best_slot = i;
    }
  }
  if (slot != NULL && best > GADGET_ATTN_WORKING) *slot = best_slot;
  return best;
}

gadget_screen_power_t gadget_power_policy(bool external_power, uint64_t idle_ms) {
  if (external_power)
    return idle_ms >= GADGET_EXTERNAL_DIM_MS ? GADGET_SCREEN_DIM : GADGET_SCREEN_ON;
  return idle_ms >= GADGET_BATTERY_SCREEN_OFF_MS ? GADGET_SCREEN_OFF : GADGET_SCREEN_ON;
}

void gadget_behaviors_init(gadget_behaviors_t *behaviors) {
  *behaviors = (gadget_behaviors_t){.kind = GADGET_ATTN_NONE, .slot = -1};
}

static void start_haptic(gadget_behaviors_t *behaviors, const gadget_model_t *model,
                         const gadget_hal_t *hal, gadget_attention_t kind, uint64_t now_ms) {
  const gadget_cue_t *cue = &gadget_cues[kind];
  behaviors->reminded_ms = now_ms;
  if (model->quiet) return;
#if GADGET_HAS_HAPTIC || GADGET_HAS_BUZZER
  if ((hal->haptic != NULL || hal->buzzer != NULL) && cue->haptic.count > 0) {
    behaviors->haptic = &cue->haptic;
    behaviors->haptic_start_ms = now_ms;
    behaviors->tone_hz = cue->tone_hz;
  }
#endif
#if GADGET_HAS_SPEAKER
  if (hal->audio_out != NULL && hal->audio_out->earcon != NULL &&
      cue->earcon != GADGET_EARCON_NONE) {
    hal->audio_out->earcon(hal->audio_out->ctx, cue->earcon);
  }
#endif
  (void)hal;
  (void)cue;
}

void gadget_behaviors_blip(gadget_behaviors_t *behaviors, const gadget_model_t *model,
                           uint64_t now_ms) {
  static const gadget_pattern_t blip = PATTERN(buzz_blip, false);
  behaviors->blip_until_ms = now_ms + 90;
  /* Never over a cue that is still playing: that one says more. */
  if (model->quiet || behaviors->haptic != NULL) return;
  behaviors->haptic = &blip;
  behaviors->haptic_start_ms = now_ms;
  behaviors->tone_hz = 0;
}

bool gadget_behaviors_tick(gadget_behaviors_t *behaviors, gadget_model_t *model,
                           const gadget_hal_t *hal, const gadget_settings_t *settings,
                           uint64_t now_ms) {
  bool external = hal->power == NULL || hal->power->external(hal->power->ctx);
  int slot = -1;
  gadget_attention_t kind = gadget_attention_pick(model, external, now_ms, &slot);
  if (kind != behaviors->kind || slot != behaviors->slot) {
    behaviors->kind = (uint8_t)kind;
    behaviors->slot = (int8_t)slot;
    behaviors->led_start_ms = kind == GADGET_ATTN_DONE ? model->rows[slot].since_ms : now_ms;
  }

  gadget_attention_t alerted = GADGET_ATTN_NONE;
  for (int i = 0; i < GADGET_CFG_ROWS; i++) {
    gadget_row_t *row = &model->rows[i];
    if (!row->used || !row->alert) continue;
    row->alert = false;
    gadget_attention_t entered = row_attention(row, now_ms);
    if (entered > alerted) alerted = entered;
  }
  bool wake = false;
  if (alerted > GADGET_ATTN_WORKING && model->conn == GADGET_CONN_ONLINE) {
    start_haptic(behaviors, model, hal, alerted, now_ms);
    wake = true;
  } else if (gadget_cues[kind].remind_ms > 0 && slot >= 0 && !model->rows[slot].seen &&
             now_ms - behaviors->reminded_ms >= gadget_cues[kind].remind_ms) {
    start_haptic(behaviors, model, hal, kind, now_ms);
    wake = true;
  }

#if GADGET_HAS_LED
  if (hal->led != NULL) {
    /* Work is only worth a light when the owner asked for it. */
    gadget_attention_t lit = kind == GADGET_ATTN_WORKING && settings->led_show != GADGET_LED_ALL
                                 ? GADGET_ATTN_NONE
                                 : kind;
    uint32_t color = settings->colors[gadget_attention_color(lit)];
    uint32_t level =
        gadget_pattern_level(led_pattern(lit, settings), now_ms - behaviors->led_start_ms, NULL);
    if (now_ms < behaviors->blip_until_ms) {
      color = 0xFFFFFF;
      level = 90;
    }
    level = settings->led_show == GADGET_LED_OFF ? 0 : level * settings->led_brightness / 100;
    uint8_t rgb[3] = {(uint8_t)((color >> 16 & 0xFF) * level / 255),
                      (uint8_t)((color >> 8 & 0xFF) * level / 255),
                      (uint8_t)((color & 0xFF) * level / 255)};
    if (rgb[0] != behaviors->led[0] || rgb[1] != behaviors->led[1] || rgb[2] != behaviors->led[2]) {
      behaviors->led[0] = rgb[0];
      behaviors->led[1] = rgb[1];
      behaviors->led[2] = rgb[2];
      hal->led->set(hal->led->ctx, rgb[0], rgb[1], rgb[2]);
    }
  }
#endif

#if GADGET_HAS_HAPTIC || GADGET_HAS_BUZZER
  uint8_t level = 0;
  if (behaviors->haptic != NULL) {
    bool finished = false;
    level = gadget_pattern_level(behaviors->haptic, now_ms - behaviors->haptic_start_ms, &finished);
    if (finished || model->quiet) {
      behaviors->haptic = NULL;
      level = 0;
    }
  }
#endif
#if GADGET_HAS_HAPTIC
  if (hal->haptic != NULL && level != behaviors->haptic_level) {
    behaviors->haptic_level = level;
    hal->haptic->set(hal->haptic->ctx, level);
  }
#endif
#if GADGET_HAS_BUZZER
  uint16_t tone = level > 0 ? behaviors->tone_hz : 0;
  if (hal->buzzer != NULL && tone != behaviors->tone_now_hz) {
    behaviors->tone_now_hz = tone;
    hal->buzzer->tone(hal->buzzer->ctx, tone);
  }
#endif
  return wake;
}
