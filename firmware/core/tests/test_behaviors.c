#include "gadget/behaviors.h"

#include "fake_hal.h"
#include "test.h"

static gadget_model_t model;
static gadget_behaviors_t behaviors;
static gadget_hal_t hal;
static gadget_settings_t settings;

static void add(const char *id, gadget_phase_t phase, uint64_t now) {
  gadget_row_view_t view = {.id = id, .title = id, .project = "p", .phase = phase, .at = 1};
  if (phase == GADGET_PHASE_APPROVAL) view.request = "r";
  CHECK(gadget_model_upsert(&model, &view, now));
}

static void reset(void) {
  hal = fake_hal();
  gadget_model_init(&model);
  gadget_behaviors_init(&behaviors);
  model.conn = GADGET_CONN_ONLINE;
  /* Each state's own rhythm at full strength, and work shown too. */
  gadget_settings_defaults(&settings);
  settings.led_brightness = 100;
  settings.led_show = GADGET_LED_ALL;
  settings.led_pattern = GADGET_LED_BLINK;
}

/* Runs the clock forward in 10 ms ticks and counts the times the LED came on. */
static int run(uint64_t from, uint64_t to, int *wakes) {
  int pulses = 0;
  bool lit = fake.led[0] + fake.led[1] + fake.led[2] > 0;
  for (uint64_t now = from; now < to; now += 10) {
    if (gadget_behaviors_tick(&behaviors, &model, &hal, &settings, now) && wakes != NULL) (*wakes)++;
    bool now_lit = fake.led[0] + fake.led[1] + fake.led[2] > 0;
    if (now_lit && !lit) pulses++;
    lit = now_lit;
  }
  return pulses;
}

static void test_patterns(void) {
  bool finished = true;
  const gadget_pattern_t *fade = &gadget_cues[GADGET_ATTN_UNPAIRED].led;
  CHECK(gadget_pattern_level(fade, 0, &finished) == 0 && !finished);
  CHECK(gadget_pattern_level(fade, 1000, NULL) == 60);
  CHECK(gadget_pattern_level(fade, 3000, NULL) == 60);
  CHECK(gadget_pattern_level(fade, 5000, NULL) == 60);
  const gadget_pattern_t *done = &gadget_cues[GADGET_ATTN_DONE].led;
  CHECK(gadget_pattern_level(done, GADGET_DONE_GLOW_MS - 1, &finished) == 255 && !finished);
  CHECK(gadget_pattern_level(done, GADGET_DONE_GLOW_MS, &finished) == 0 && finished);
}

static void test_pick(void) {
  int slot = 0;
  reset();
  model.conn = GADGET_CONN_UNPAIRED;
  CHECK(gadget_attention_pick(&model, true, 0, &slot) == GADGET_ATTN_UNPAIRED && slot == -1);
  model.conn = GADGET_CONN_OFFLINE;
  CHECK(gadget_attention_pick(&model, true, 0, &slot) == GADGET_ATTN_OFFLINE);
  model.conn = GADGET_CONN_ONLINE;
  CHECK(gadget_attention_pick(&model, true, 0, &slot) == GADGET_ATTN_NONE);

  add("w", GADGET_PHASE_WORKING, 0);
  CHECK(gadget_attention_pick(&model, true, 0, &slot) == GADGET_ATTN_WORKING && slot == -1);
  CHECK(gadget_attention_pick(&model, false, 0, &slot) == GADGET_ATTN_NONE);
  add("d", GADGET_PHASE_DONE, 100);
  CHECK(gadget_attention_pick(&model, false, 200, &slot) == GADGET_ATTN_DONE);
  CHECK(gadget_attention_pick(&model, false, 100 + GADGET_DONE_GLOW_MS, &slot) == GADGET_ATTN_NONE);
  add("f", GADGET_PHASE_FAILED, 100);
  CHECK(gadget_attention_pick(&model, false, 200, &slot) == GADGET_ATTN_FAILED);
  add("i", GADGET_PHASE_INPUT, 100);
  CHECK(gadget_attention_pick(&model, false, 200, &slot) == GADGET_ATTN_INPUT);
  add("a1", GADGET_PHASE_APPROVAL, 100);
  add("a2", GADGET_PHASE_APPROVAL, 100);
  CHECK(gadget_attention_pick(&model, false, 200, &slot) == GADGET_ATTN_APPROVAL);
  CHECK_STR(model.rows[slot].id, "a1");
  gadget_model_mark_seen(&model, gadget_model_find(&model, "a1"));
  CHECK(gadget_attention_pick(&model, false, 200, &slot) == GADGET_ATTN_APPROVAL);
  CHECK_STR(model.rows[slot].id, "a2");

  gadget_model_mark_seen(&model, gadget_model_find(&model, "f"));
  gadget_model_remove(&model, "a1");
  gadget_model_remove(&model, "a2");
  gadget_model_remove(&model, "i");
  CHECK(gadget_attention_pick(&model, false, 200, &slot) == GADGET_ATTN_DONE);
}

static void test_approval_cue(void) {
  int wakes = 0;
  reset();
  add("a", GADGET_PHASE_APPROVAL, 0);
  /* Two amber pulses every five seconds, one double buzz, then a reminder each minute. */
  CHECK(run(0, 10000, &wakes) == 4);
  CHECK(fake.haptic_starts == 2 && fake.earcons == 1 && wakes == 1);
  /* The buzzer sounds the same two pulses and is silent once they are over. */
  CHECK(fake.tone_starts == 2 && fake.tone == 0);
  run(10000, 59990, &wakes);
  CHECK(fake.haptic_starts == 2);
  run(59990, 61000, &wakes);
  CHECK(fake.haptic_starts == 4 && wakes == 2);

  gadget_model_mark_seen(&model, gadget_model_find(&model, "a"));
  int pulses = run(61000, 200000, &wakes);
  CHECK(fake.haptic_starts == 4 && wakes == 2);
  CHECK(pulses > 40);
  CHECK(fake.haptic == 0);
}

static void test_quiet_and_absent(void) {
  reset();
  model.quiet = true;
  add("a", GADGET_PHASE_APPROVAL, 0);
  CHECK(run(0, 5000, NULL) == 2);
  CHECK(fake.haptic_starts == 0 && fake.earcons == 0 && fake.tone_starts == 0);

  /* A buzzer needs no motor beside it, and quiet cuts a tone short. */
  reset();
  hal.haptic = NULL;
  add("i", GADGET_PHASE_INPUT, 0);
  run(0, 100, NULL);
  CHECK(fake.tone == gadget_cues[GADGET_ATTN_INPUT].tone_hz && fake.haptic_starts == 0);
  model.quiet = true;
  run(100, 120, NULL);
  CHECK(fake.tone == 0 && fake.tone_starts == 1);

  reset();
  hal.led = NULL;
  hal.haptic = NULL;
  hal.buzzer = NULL;
  hal.audio_out = NULL;
  hal.power = NULL;
  add("f", GADGET_PHASE_FAILED, 0);
  CHECK(run(0, 5000, NULL) == 0);
  CHECK(fake.led_sets == 0 && fake.haptic_starts == 0 && fake.tone_starts == 0);
}

static void test_other_cues(void) {
  reset();
  add("f", GADGET_PHASE_FAILED, 0);
  CHECK(run(0, 5000, NULL) == 3);
  CHECK(fake.haptic_starts == 3);
  CHECK(fake.led[1] == 0 && fake.led[2] == 0);

  reset();
  add("d", GADGET_PHASE_DONE, 0);
  CHECK(run(0, 20000, NULL) == 1);
  CHECK(fake.led[0] + fake.led[1] + fake.led[2] == 0 && fake.haptic_starts == 1);

  reset();
  add("w", GADGET_PHASE_WORKING, 0);
  run(0, 3000, NULL);
  CHECK(fake.led[2] > 0 && fake.led[2] < 80 && fake.led_sets == 1 && fake.haptic_starts == 0);
  fake.external = false;
  run(3000, 3100, NULL);
  CHECK(fake.led[2] == 0);

  reset();
  model.conn = GADGET_CONN_OFFLINE;
  CHECK(run(0, 30000, NULL) == 3);
}

static void test_owner_settings(void) {
  /* The owner's colour, at the owner's brightness. */
  reset();
  settings.colors[GADGET_COLOR_APPROVAL] = 0x00FF80;
  settings.led_brightness = 50;
  settings.led_pattern = GADGET_LED_SOLID;
  add("a", GADGET_PHASE_APPROVAL, 0);
  run(0, 4000, NULL);
  CHECK(fake.led[0] == 0 && fake.led[1] == 127 && fake.led[2] == 63);

  /* Breathing never goes dark, so it comes on once and stays. */
  reset();
  settings.led_pattern = GADGET_LED_BREATHE;
  add("i", GADGET_PHASE_INPUT, 0);
  CHECK(run(0, 20000, NULL) == 1);
  CHECK(fake.led_sets > 100);

  /* Work is not shown unless asked for, and off is off whatever is waiting. */
  reset();
  settings.led_show = GADGET_LED_ATTENTION;
  add("w", GADGET_PHASE_WORKING, 0);
  CHECK(run(0, 3000, NULL) == 0);
  add("a", GADGET_PHASE_APPROVAL, 3000);
  CHECK(run(3000, 8000, NULL) == 2);
  settings.led_show = GADGET_LED_OFF;
  CHECK(run(8000, 20000, NULL) == 0 && fake.led[0] + fake.led[1] + fake.led[2] == 0);
  /* The motor is not the light's business. */
  CHECK(fake.haptic_starts == 2);

  /* A press understood: one short tick and a blink, unless quiet or mid-cue. */
  reset();
  settings.led_show = GADGET_LED_ATTENTION;
  run(0, 100, NULL);
  gadget_behaviors_blip(&behaviors, &model, 100);
  CHECK(run(100, 400, NULL) == 1 && fake.haptic_starts == 1 && fake.tone_starts == 0);
  CHECK(fake.led[0] + fake.led[1] + fake.led[2] == 0 && fake.haptic == 0);
  model.quiet = true;
  gadget_behaviors_blip(&behaviors, &model, 400);
  run(400, 700, NULL);
  CHECK(fake.haptic_starts == 1);
}

static void test_power_policy(void) {
  CHECK(gadget_power_policy(false, 0) == GADGET_SCREEN_ON);
  CHECK(gadget_power_policy(false, GADGET_BATTERY_SCREEN_OFF_MS - 1) == GADGET_SCREEN_ON);
  CHECK(gadget_power_policy(false, GADGET_BATTERY_SCREEN_OFF_MS) == GADGET_SCREEN_OFF);
  CHECK(gadget_power_policy(true, GADGET_BATTERY_SCREEN_OFF_MS) == GADGET_SCREEN_ON);
  CHECK(gadget_power_policy(true, GADGET_EXTERNAL_DIM_MS) == GADGET_SCREEN_DIM);
}

int main(void) {
  test_patterns();
  test_pick();
  test_approval_cue();
  test_quiet_and_absent();
  test_other_cues();
  test_owner_settings();
  test_power_policy();
  return TEST_RESULT();
}
