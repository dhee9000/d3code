#ifndef GADGET_FAKE_HAL_H
#define GADGET_FAKE_HAL_H

/* A HAL made of plain memory, so tests can script the link and read back what the core did. */

#include <stdio.h>
#include <string.h>

#include "gadget/hal.h"

enum { KEY_UP, KEY_DOWN, KEY_OK, KEY_BACK, KEY_TALK };

/* A test of a real board includes its file from firmware/boards/ first. */
#ifndef GADGET_BOARD_NAME
#define GADGET_BOARD_NAME "test-board"
#define GADGET_BOARD_DISPLAY 1
#define GADGET_BOARD_LED 1
#define GADGET_BOARD_HAPTIC 1
#define GADGET_BOARD_BUZZER 1
#define GADGET_BOARD_MIC 0
#define GADGET_BOARD_SPEAKER 1
#define GADGET_BOARD_BATTERY 1
#define GADGET_BOARD_DISPLAY_W 172
#define GADGET_BOARD_DISPLAY_H 320
#define GADGET_BOARD_DISPLAY_ROUND 0
#define GADGET_BOARD_DISPLAY_COLOR 1
#define GADGET_BOARD_DISPLAY_TOUCH 0
#define GADGET_BOARD_LAYOUT TALL
#define GADGET_BOARD_ROWS 5
#define GADGET_BOARD_CONTROLS(X)    \
  X(KEY_UP, BUTTON, UP, "Up")       \
  X(KEY_DOWN, BUTTON, DOWN, "Down") \
  X(KEY_OK, BUTTON, OK, "OK")       \
  X(KEY_BACK, BUTTON, BACK, "Back") \
  X(KEY_TALK, BUTTON, TALK, "Talk")
#endif
#include "gadget/board.h"
GADGET_BOARD_DEFINE(fake_board);

typedef struct {
  uint64_t now;
  uint32_t random;
  bool external;
  int battery;

  char stored[6][2][256];

  bool connecting, open;
  int connects, closes;
  gadget_link_event_t events[16];
  char frames[16][512];
  int event_head, event_count;
  char sent[16][1024];
  int sent_count;
  int post_status;
  char post_body[256];
  char post_request[256];

  uint8_t led[3];
  int led_sets;
  uint8_t haptic;
  int haptic_starts;
  uint16_t tone;
  int tone_starts;
  int earcons;
  int brightness;
  bool asleep;
  int rotation, rotations;
} fake_t;

static fake_t fake;

static uint64_t fake_now(void *ctx) {
  (void)ctx;
  return fake.now;
}

static uint32_t fake_random(void *ctx) {
  (void)ctx;
  return fake.random;
}

static bool fake_get(void *ctx, const char *key, char *out, size_t cap) {
  (void)ctx;
  for (int i = 0; i < 6; i++) {
    if (strcmp(fake.stored[i][0], key) == 0 && fake.stored[i][0][0] != '\0') {
      snprintf(out, cap, "%s", fake.stored[i][1]);
      return true;
    }
  }
  return false;
}

static bool fake_set(void *ctx, const char *key, const char *value) {
  int slot = -1;
  (void)ctx;
  for (int i = 0; i < 6; i++) {
    if (strcmp(fake.stored[i][0], key) == 0) slot = i;
  }
  for (int i = 0; slot < 0 && i < 6; i++) {
    if (fake.stored[i][0][0] == '\0') slot = i;
  }
  if (slot < 0) return false;
  snprintf(fake.stored[slot][0], sizeof(fake.stored[slot][0]), "%s", value != NULL ? key : "");
  snprintf(fake.stored[slot][1], sizeof(fake.stored[slot][1]), "%s", value != NULL ? value : "");
  return true;
}

static void fake_connect(void *ctx, const char *url, const char *token) {
  (void)ctx;
  (void)url;
  (void)token;
  fake.connecting = true;
  fake.connects++;
}

static bool fake_send(void *ctx, const char *text, size_t length) {
  (void)ctx;
  if (!fake.open || fake.sent_count == 16 || length >= sizeof(fake.sent[0])) return false;
  memcpy(fake.sent[fake.sent_count], text, length);
  fake.sent[fake.sent_count++][length] = '\0';
  return true;
}

static gadget_link_event_t fake_poll(void *ctx, char *buf, size_t cap, size_t *length) {
  (void)ctx;
  if (fake.event_count == 0) return GADGET_LINK_NONE;
  gadget_link_event_t event = fake.events[fake.event_head];
  if (event == GADGET_LINK_FRAME) {
    snprintf(buf, cap, "%s", fake.frames[fake.event_head]);
    *length = strlen(buf);
  }
  if (event == GADGET_LINK_OPENED) fake.open = true;
  fake.event_head = (fake.event_head + 1) % 16;
  fake.event_count--;
  return event;
}

static void fake_close(void *ctx) {
  (void)ctx;
  fake.open = false;
  fake.connecting = false;
  fake.closes++;
  fake.event_count = 0;
}

static int fake_post(void *ctx, const char *url, const char *path, const char *body, char *response,
                     size_t cap) {
  (void)ctx;
  (void)url;
  (void)path;
  snprintf(fake.post_request, sizeof(fake.post_request), "%s", body);
  snprintf(response, cap, "%s", fake.post_body);
  return fake.post_status;
}

static void fake_led(void *ctx, uint8_t r, uint8_t g, uint8_t b) {
  (void)ctx;
  fake.led[0] = r;
  fake.led[1] = g;
  fake.led[2] = b;
  fake.led_sets++;
}

static void fake_haptic(void *ctx, uint8_t strength) {
  (void)ctx;
  if (strength > 0 && fake.haptic == 0) fake.haptic_starts++;
  fake.haptic = strength;
}

static void fake_tone(void *ctx, uint16_t frequency_hz) {
  (void)ctx;
  if (frequency_hz > 0 && fake.tone == 0) fake.tone_starts++;
  fake.tone = frequency_hz;
}

static void fake_earcon(void *ctx, gadget_earcon_t earcon) {
  (void)ctx;
  (void)earcon;
  fake.earcons++;
}

static void fake_brightness(void *ctx, uint8_t percent) {
  (void)ctx;
  fake.brightness = percent;
}

static void fake_sleep(void *ctx, bool asleep) {
  (void)ctx;
  fake.asleep = asleep;
}

static void fake_rotation(void *ctx, uint8_t quarter_turns) {
  (void)ctx;
  fake.rotation = quarter_turns;
  fake.rotations++;
}

static int fake_battery(void *ctx) {
  (void)ctx;
  return fake.battery;
}

static bool fake_charging(void *ctx) {
  (void)ctx;
  return false;
}

static bool fake_external(void *ctx) {
  (void)ctx;
  return fake.external;
}

static const gadget_clock_hal_t fake_clock = {NULL, fake_now, fake_random};
static const gadget_storage_hal_t fake_storage = {NULL, fake_get, fake_set};
static const gadget_transport_hal_t fake_transport = {NULL,      fake_connect, fake_send,
                                                      fake_poll, fake_close,   fake_post};
static const gadget_display_hal_t fake_display = {NULL, fake_brightness, fake_sleep,
                                                 fake_rotation};
static const gadget_led_hal_t fake_led_hal = {NULL, fake_led};
static const gadget_haptic_hal_t fake_haptic_hal = {NULL, fake_haptic};
static const gadget_buzzer_hal_t fake_buzzer_hal = {NULL, fake_tone};
static const gadget_audio_out_hal_t fake_audio = {NULL, fake_earcon, NULL};
static const gadget_power_hal_t fake_power = {NULL, fake_battery, fake_charging, fake_external};

static gadget_hal_t fake_hal(void) {
  memset(&fake, 0, sizeof(fake));
  fake.external = true;
  fake.battery = 80;
  fake.brightness = 100;
  return (gadget_hal_t){
      .board = &fake_board,
      .clock = &fake_clock,
      .storage = &fake_storage,
      .transport = &fake_transport,
      .display = &fake_display,
      .led = &fake_led_hal,
      .haptic = &fake_haptic_hal,
      .buzzer = &fake_buzzer_hal,
      .audio_out = &fake_audio,
      .power = &fake_power,
  };
}

static inline void fake_event(gadget_link_event_t event, const char *frame) {
  int tail = (fake.event_head + fake.event_count) % 16;
  fake.events[tail] = event;
  snprintf(fake.frames[tail], sizeof(fake.frames[tail]), "%s", frame != NULL ? frame : "");
  fake.event_count++;
}

#endif
