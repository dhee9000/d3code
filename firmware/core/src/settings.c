#include "gadget/settings.h"

#include <string.h>

#define PACK_VERSION 1
#define PACK_HEAD_BYTES (6 + 3 * GADGET_COLOR_COUNT + 6 + 1)

void gadget_settings_defaults(gadget_settings_t *settings) {
  static const uint32_t colors[GADGET_COLOR_COUNT] = GADGET_COLOR_DEFAULTS;
  memset(settings, 0, sizeof(*settings));
  settings->screen = GADGET_SCREEN_PERCENT_DEFAULT;
  settings->led_brightness = GADGET_LED_PERCENT_DEFAULT;
  settings->led_show = GADGET_LED_ATTENTION;
  settings->led_pattern = GADGET_LED_BREATHE;
  memcpy(settings->colors, colors, sizeof(colors));
  settings->multi_ms = GADGET_MULTI_MS_DEFAULT;
  settings->hold_ms = GADGET_HOLD_MS_DEFAULT;
  settings->debounce_ms = GADGET_DEBOUNCE_MS_DEFAULT;
}

static uint16_t within(uint16_t value, uint16_t low, uint16_t high) {
  return value < low ? low : value > high ? high : value;
}

void gadget_settings_clamp(gadget_settings_t *settings) {
  if (settings->rotation > 3) settings->rotation = 3;
  settings->screen = (uint8_t)within(settings->screen, 5, 100);
  if (settings->led_brightness > 100) settings->led_brightness = 100;
  if (settings->led_show > GADGET_LED_ALL) settings->led_show = GADGET_LED_ATTENTION;
  if (settings->led_pattern > GADGET_LED_BLINK) settings->led_pattern = GADGET_LED_BREATHE;
  for (int i = 0; i < GADGET_COLOR_COUNT; i++) settings->colors[i] &= 0xFFFFFF;
  settings->multi_ms = within(settings->multi_ms, GADGET_MULTI_MS_MIN, GADGET_MULTI_MS_MAX);
  settings->hold_ms = within(settings->hold_ms, GADGET_HOLD_MS_MIN, GADGET_HOLD_MS_MAX);
  settings->debounce_ms =
      within(settings->debounce_ms, GADGET_DEBOUNCE_MS_MIN, GADGET_DEBOUNCE_MS_MAX);
  if (settings->bind_count > GADGET_MAX_BINDINGS) settings->bind_count = GADGET_MAX_BINDINGS;
  uint8_t kept = 0;
  for (int i = 0; i < settings->bind_count; i++) {
    gadget_bind_t bind = settings->binds[i];
    if (bind.gesture >= GADGET_GESTURE_COUNT || bind.action >= GADGET_ACTION_COUNT) continue;
    settings->binds[kept++] = bind;
  }
  settings->bind_count = kept;
  memset(settings->binds + kept, 0, sizeof(settings->binds[0]) * (GADGET_MAX_BINDINGS - kept));
}

static size_t to_bytes(const gadget_settings_t *settings, uint8_t *out) {
  size_t length = 0;
  out[length++] = PACK_VERSION;
  out[length++] = settings->rotation;
  out[length++] = settings->screen;
  out[length++] = settings->led_brightness;
  out[length++] = settings->led_show;
  out[length++] = settings->led_pattern;
  for (int i = 0; i < GADGET_COLOR_COUNT; i++) {
    out[length++] = (uint8_t)(settings->colors[i] >> 16);
    out[length++] = (uint8_t)(settings->colors[i] >> 8);
    out[length++] = (uint8_t)settings->colors[i];
  }
  const uint16_t times[] = {settings->multi_ms, settings->hold_ms, settings->debounce_ms};
  for (int i = 0; i < 3; i++) {
    out[length++] = (uint8_t)(times[i] >> 8);
    out[length++] = (uint8_t)times[i];
  }
  out[length++] = settings->bind_count;
  for (int i = 0; i < settings->bind_count && i < GADGET_MAX_BINDINGS; i++) {
    out[length++] = settings->binds[i].control;
    out[length++] = settings->binds[i].gesture;
    out[length++] = settings->binds[i].action;
  }
  return length;
}

size_t gadget_settings_pack(const gadget_settings_t *settings, char *out, size_t cap) {
  static const char hex[] = "0123456789abcdef";
  uint8_t bytes[PACK_HEAD_BYTES + 3 * GADGET_MAX_BINDINGS];
  size_t length = to_bytes(settings, bytes);
  if (cap < 2 * length + 1) return 0;
  for (size_t i = 0; i < length; i++) {
    out[2 * i] = hex[bytes[i] >> 4];
    out[2 * i + 1] = hex[bytes[i] & 0xF];
  }
  out[2 * length] = '\0';
  return 2 * length;
}

bool gadget_settings_equal(const gadget_settings_t *a, const gadget_settings_t *b) {
  uint8_t left[PACK_HEAD_BYTES + 3 * GADGET_MAX_BINDINGS];
  uint8_t right[sizeof(left)];
  size_t length = to_bytes(a, left);
  return to_bytes(b, right) == length && memcmp(left, right, length) == 0;
}

static int hex_digit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

bool gadget_settings_unpack(gadget_settings_t *settings, const char *text) {
  uint8_t bytes[PACK_HEAD_BYTES + 3 * GADGET_MAX_BINDINGS];
  size_t length = strlen(text) / 2;
  if (strlen(text) % 2 != 0 || length < PACK_HEAD_BYTES || length > sizeof(bytes)) return false;
  for (size_t i = 0; i < length; i++) {
    int high = hex_digit(text[2 * i]), low = hex_digit(text[2 * i + 1]);
    if (high < 0 || low < 0) return false;
    bytes[i] = (uint8_t)(high << 4 | low);
  }
  const uint8_t *in = bytes;
  if (*in++ != PACK_VERSION) return false;
  if (length != PACK_HEAD_BYTES + 3u * bytes[PACK_HEAD_BYTES - 1]) return false;
  gadget_settings_defaults(settings);
  settings->rotation = *in++;
  settings->screen = *in++;
  settings->led_brightness = *in++;
  settings->led_show = *in++;
  settings->led_pattern = *in++;
  for (int i = 0; i < GADGET_COLOR_COUNT; i++, in += 3) {
    settings->colors[i] = (uint32_t)in[0] << 16 | (uint32_t)in[1] << 8 | in[2];
  }
  settings->multi_ms = (uint16_t)(in[0] << 8 | in[1]);
  settings->hold_ms = (uint16_t)(in[2] << 8 | in[3]);
  settings->debounce_ms = (uint16_t)(in[4] << 8 | in[5]);
  in += 6;
  settings->bind_count = *in++;
  if (settings->bind_count > GADGET_MAX_BINDINGS) return false;
  for (int i = 0; i < settings->bind_count; i++, in += 3) {
    settings->binds[i] = (gadget_bind_t){in[0], in[1], in[2]};
  }
  gadget_settings_clamp(settings);
  return true;
}

static bool turns(uint8_t kind) {
  return kind == GADGET_CONTROL_TURN_CW || kind == GADGET_CONTROL_TURN_CCW;
}

gadget_gesture_t gadget_control_gesture(uint8_t kind) {
  switch (kind) {
    case GADGET_CONTROL_DOUBLE_TAP: return GADGET_GESTURE_DOUBLE;
    case GADGET_CONTROL_TRIPLE_TAP: return GADGET_GESTURE_TRIPLE;
    case GADGET_CONTROL_LONG: return GADGET_GESTURE_HOLD;
    case GADGET_CONTROL_TURN_CW: return GADGET_GESTURE_CW;
    case GADGET_CONTROL_TURN_CCW: return GADGET_GESTURE_CCW;
    default: return GADGET_GESTURE_TAP;
  }
}

int gadget_board_controls(const gadget_board_t *built,
                          gadget_control_info_t out[GADGET_MAX_CONTROLS]) {
  int count = 0;
  for (int i = 0; i < built->control_count; i++) {
    const gadget_control_map_t *map = &built->controls[i];
    int known = 0;
    while (known < count && out[known].control != map->control) known++;
    if (known == count) {
      if (count == GADGET_MAX_CONTROLS) continue;
      out[count++] = (gadget_control_info_t){map->control, turns(map->kind), NULL};
    }
    /* A plain button's label is its name; a gesture's label says how it is pressed. */
    if (map->kind == GADGET_CONTROL_BUTTON && out[known].name == NULL) out[known].name = map->label;
  }
  for (int i = 0; i < count; i++) {
    for (int named = 0; named < built->name_count; named++) {
      if (built->names[named].control == out[i].control) out[i].name = built->names[named].name;
    }
    if (out[i].name == NULL) out[i].name = out[i].dial ? "Dial" : "Button";
  }
  return count;
}

void gadget_rotated_size(uint8_t rotation, uint16_t w, uint16_t h, uint16_t *out_w,
                         uint16_t *out_h) {
  *out_w = rotation % 2 != 0 ? h : w;
  *out_h = rotation % 2 != 0 ? w : h;
}

static bool may_bind(bool dial, uint8_t gesture, uint8_t action) {
  bool turn = gesture == GADGET_GESTURE_CW || gesture == GADGET_GESTURE_CCW;
  if (action == GADGET_ACTION_NONE || turn != dial) return false;
  switch (action - 1) {
    /* Approving and stopping take a deliberate hold; declining at least a deliberate press. */
    case GADGET_IN_APPROVE:
    case GADGET_IN_STOP: return gesture == GADGET_GESTURE_HOLD;
    case GADGET_IN_DECLINE:
      return gesture == GADGET_GESTURE_DOUBLE || gesture == GADGET_GESTURE_TRIPLE ||
             gesture == GADGET_GESTURE_HOLD;
    default: return true;
  }
}

static int owner_map(const gadget_board_t *built, const gadget_settings_t *settings,
                     gadget_control_map_t map[GADGET_MAX_BINDINGS + 1], uint16_t *inputs) {
  static const char *const labels[GADGET_GESTURE_COUNT] = {"Tap",  "2x tap", "3x tap",
                                                           "Hold", "Turn",   "Turn"};
  static const uint8_t kinds[GADGET_GESTURE_COUNT] = {
      GADGET_CONTROL_TAP,  GADGET_CONTROL_DOUBLE_TAP, GADGET_CONTROL_TRIPLE_TAP,
      GADGET_CONTROL_LONG, GADGET_CONTROL_TURN_CW,    GADGET_CONTROL_TURN_CCW};
  gadget_control_info_t controls[GADGET_MAX_CONTROLS];
  int control_count = gadget_board_controls(built, controls);
  int count = 0;
  *inputs = 0;
  for (int c = 0; c < control_count; c++) {
    bool gestures = false;
    for (int i = 0; i < settings->bind_count; i++) {
      const gadget_bind_t *bind = &settings->binds[i];
      if (bind->control == controls[c].control && bind->gesture != GADGET_GESTURE_TAP &&
          may_bind(controls[c].dial, bind->gesture, bind->action)) {
        gestures = true;
      }
    }
    for (int i = 0; i < settings->bind_count; i++) {
      const gadget_bind_t *bind = &settings->binds[i];
      if (bind->control != controls[c].control ||
          !may_bind(controls[c].dial, bind->gesture, bind->action)) {
        continue;
      }
      /* A button with nothing but a tap on it is a plain key: down is press, up is release. */
      bool plain = !gestures && !controls[c].dial;
      map[count++] = (gadget_control_map_t){
          bind->control, plain ? (uint8_t)GADGET_CONTROL_BUTTON : kinds[bind->gesture],
          (uint8_t)(bind->action - 1), plain ? controls[c].name : labels[bind->gesture]};
      *inputs |= GADGET_INPUT_BIT(bind->action - 1);
    }
  }
  map[count] = (gadget_control_map_t){0, 0, 0, NULL};
  return count;
}

void gadget_settings_board(const gadget_board_t *built, const gadget_settings_t *settings,
                           bool can_rotate, gadget_board_t *out,
                           gadget_control_map_t map[GADGET_MAX_BINDINGS + 1]) {
  uint8_t revision = (uint8_t)(out->revision + 1);
  uint16_t inputs = 0;
  *out = *built;
  out->revision = revision;
  out->multi_ms = settings->multi_ms;
  out->hold_ms = settings->hold_ms;
  out->debounce_ms = settings->debounce_ms;

  if (can_rotate && built->layout != GADGET_LAYOUT_NONE) {
    gadget_rotated_size(settings->rotation, built->width, built->height, &out->width,
                        &out->height);
    if (built->layout != GADGET_LAYOUT_ROUND && out->width != out->height) {
      out->layout = out->height > out->width ? GADGET_LAYOUT_TALL : GADGET_LAYOUT_WIDE;
    }
  }

  if (settings->bind_count == 0) return;
  int count = owner_map(built, settings, map, &inputs);
  bool moves = (inputs & (GADGET_INPUT_BIT(GADGET_IN_UP) | GADGET_INPUT_BIT(GADGET_IN_DOWN))) != 0;
  bool opens = (inputs & (GADGET_INPUT_BIT(GADGET_IN_OK) | GADGET_INPUT_BIT(GADGET_IN_RIGHT))) != 0;
  /* A touch screen can do all of it by itself, so its buttons may be left doing nothing. */
  if (!built->touch && !(moves && opens)) return;
  out->controls = map;
  out->control_count = (uint8_t)count;
  out->inputs = (uint16_t)(inputs | (built->touch ? GADGET_TOUCH_INPUTS : 0));
}
