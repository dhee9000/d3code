#ifndef GADGET_BEHAVIORS_H
#define GADGET_BEHAVIORS_H

#include "gadget/hal.h"
#include "gadget/model.h"
#include "gadget/settings.h"

/* What the gadget as a whole is asking for, least urgent first. */
typedef enum {
  GADGET_ATTN_NONE,
  GADGET_ATTN_WORKING,
  GADGET_ATTN_DONE,
  GADGET_ATTN_FAILED,
  GADGET_ATTN_INPUT,
  GADGET_ATTN_APPROVAL,
  GADGET_ATTN_OFFLINE,
  GADGET_ATTN_UNPAIRED,
  GADGET_ATTN_COUNT
} gadget_attention_t;

/* Level moves in a straight line from `from` to `to` over `ms`. */
typedef struct {
  uint16_t ms;
  uint8_t from, to;
} gadget_step_t;

typedef struct {
  const gadget_step_t *steps;
  uint8_t count;
  bool repeat;
} gadget_pattern_t;

typedef struct {
  gadget_pattern_t led;
  gadget_pattern_t haptic; /* played once when a thread enters the state, by motor and buzzer */
  uint32_t remind_ms;      /* replays the haptic this often until the thread is seen; 0 never */
  gadget_earcon_t earcon;
  uint16_t tone_hz; /* the buzzer's pitch for the haptic pattern */
} gadget_cue_t;

extern const gadget_cue_t gadget_cues[GADGET_ATTN_COUNT];

#define GADGET_DONE_GLOW_MS 10000

uint8_t gadget_pattern_level(const gadget_pattern_t *pattern, uint64_t elapsed_ms, bool *finished);

/* The most urgent state, and the row slot behind it (-1 when it is not about one thread). */
gadget_attention_t gadget_attention_pick(const gadget_model_t *model, bool external_power,
                                         uint64_t now_ms, int *slot);

typedef struct {
  uint8_t kind;
  int8_t slot;
  uint64_t led_start_ms;
  uint8_t led[3];
  const gadget_pattern_t *haptic;
  uint64_t haptic_start_ms;
  uint8_t haptic_level;
  uint16_t tone_hz, tone_now_hz;
  uint64_t reminded_ms;
  uint64_t blip_until_ms;
} gadget_behaviors_t;

void gadget_behaviors_init(gadget_behaviors_t *behaviors);
/* Drives the LED, motor, buzzer and earcons, in the owner's colours and at the owner's
   brightness. True when something new wants the owner, which is a reason to wake the screen. */
bool gadget_behaviors_tick(gadget_behaviors_t *behaviors, gadget_model_t *model,
                           const gadget_hal_t *hal, const gadget_settings_t *settings,
                           uint64_t now_ms);
/* A press was understood: the lightest tick of the motor and a blink of the light. */
void gadget_behaviors_blip(gadget_behaviors_t *behaviors, const gadget_model_t *model,
                           uint64_t now_ms);
/* The settings colour an attention state is shown in. */
gadget_color_t gadget_attention_color(gadget_attention_t kind);

typedef enum { GADGET_SCREEN_ON, GADGET_SCREEN_DIM, GADGET_SCREEN_OFF } gadget_screen_power_t;

#define GADGET_BATTERY_SCREEN_OFF_MS 30000
#define GADGET_EXTERNAL_DIM_MS 60000
#define GADGET_DIM_PERCENT 20

gadget_screen_power_t gadget_power_policy(bool external_power, uint64_t idle_ms);

#endif
