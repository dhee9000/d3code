#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>

#include "host.h"

host_state_t host = {.brightness = 100, .battery = 82, .external = true};

static uint64_t real_ms(void) {
  struct timespec now;
  clock_gettime(CLOCK_MONOTONIC, &now);
  return (uint64_t)now.tv_sec * 1000 + (uint64_t)now.tv_nsec / 1000000;
}

uint64_t host_now_ms(void) {
  static uint64_t started;
  if (host.virtual_time) return host.virtual_ms;
  if (started == 0) started = real_ms() - 1;
  return real_ms() - started;
}

uint32_t host_random(void) {
  static uint32_t state;
  if (state == 0) {
    FILE *source = fopen("/dev/urandom", "rb");
    if (source == NULL || fread(&state, sizeof(state), 1, source) != 1 || state == 0) {
      state = (uint32_t)real_ms() | 1u;
    }
    if (source != NULL) fclose(source);
  }
  state ^= state << 13;
  state ^= state >> 17;
  state ^= state << 5;
  return state;
}

void host_log(const char *format, ...) {
  va_list args;
  uint64_t now = host_now_ms();
  fprintf(stderr, "[%6llu.%03llu] ", (unsigned long long)(now / 1000),
          (unsigned long long)(now % 1000));
  va_start(args, format);
  vfprintf(stderr, format, args);
  va_end(args);
  fputc('\n', stderr);
}

static uint64_t clock_now(void *ctx) {
  (void)ctx;
  return host_now_ms();
}

static uint32_t clock_random(void *ctx) {
  (void)ctx;
  return host_random();
}

const gadget_clock_hal_t host_clock = {NULL, clock_now, clock_random};

#define STORE_ENTRIES 8

static struct {
  char path[512];
  char keys[STORE_ENTRIES][32];
  char values[STORE_ENTRIES][256];
} store;

static void store_save(void) {
  if (store.path[0] == '\0') return;
  FILE *file = fopen(store.path, "w");
  if (file == NULL) {
    host_log("storage: cannot write %s", store.path);
    return;
  }
  /* The file holds the gadget's token. */
  chmod(store.path, 0600);
  for (int i = 0; i < STORE_ENTRIES; i++) {
    if (store.keys[i][0] != '\0') fprintf(file, "%s=%s\n", store.keys[i], store.values[i]);
  }
  fclose(file);
}

void host_storage_open(const char *path) {
  char line[320];
  memset(&store, 0, sizeof(store));
  snprintf(store.path, sizeof(store.path), "%s", path);
  FILE *file = path[0] != '\0' ? fopen(path, "r") : NULL;
  if (file == NULL) return;
  for (int i = 0; i < STORE_ENTRIES && fgets(line, sizeof(line), file) != NULL;) {
    char *equals = strchr(line, '=');
    if (equals == NULL) continue;
    *equals = '\0';
    equals[1 + strcspn(equals + 1, "\r\n")] = '\0';
    snprintf(store.keys[i], sizeof(store.keys[i]), "%.*s", (int)sizeof(store.keys[i]) - 1, line);
    snprintf(store.values[i], sizeof(store.values[i]), "%.*s", (int)sizeof(store.values[i]) - 1,
             equals + 1);
    i++;
  }
  fclose(file);
}

static bool storage_get(void *ctx, const char *key, char *out, size_t cap) {
  (void)ctx;
  for (int i = 0; i < STORE_ENTRIES; i++) {
    if (store.keys[i][0] != '\0' && strcmp(store.keys[i], key) == 0) {
      if (strlen(store.values[i]) >= cap) return false;
      strcpy(out, store.values[i]);
      return true;
    }
  }
  return false;
}

static bool storage_set(void *ctx, const char *key, const char *value) {
  int slot = -1;
  (void)ctx;
  for (int i = 0; i < STORE_ENTRIES; i++) {
    if (strcmp(store.keys[i], key) == 0) slot = i;
  }
  for (int i = 0; slot < 0 && i < STORE_ENTRIES; i++) {
    if (store.keys[i][0] == '\0') slot = i;
  }
  if (slot < 0 || (value != NULL && strlen(value) >= sizeof(store.values[0]))) return false;
  snprintf(store.keys[slot], sizeof(store.keys[slot]), "%s", value != NULL ? key : "");
  snprintf(store.values[slot], sizeof(store.values[slot]), "%s", value != NULL ? value : "");
  store_save();
  return true;
}

const gadget_storage_hal_t host_storage = {NULL, storage_get, storage_set};

static void display_brightness(void *ctx, uint8_t percent) {
  (void)ctx;
  host.brightness = percent;
  host_log("display: brightness %d%%", percent);
}

static void display_sleep(void *ctx, bool asleep) {
  (void)ctx;
  host.asleep = asleep;
  host_log("display: %s", asleep ? "off" : "on");
}

static void display_rotation(void *ctx, uint8_t quarter_turns) {
  (void)ctx;
  host_log("display: turned %d", quarter_turns * 90);
  screen_rotate(quarter_turns);
}

const gadget_display_hal_t host_display = {NULL, display_brightness, display_sleep,
                                           display_rotation};

static void led_set(void *ctx, uint8_t r, uint8_t g, uint8_t b) {
  static uint8_t logged[3];
  bool was_lit = logged[0] + logged[1] + logged[2] > 0;
  bool lit = r + g + b > 0;
  (void)ctx;
  host.led[0] = r;
  host.led[1] = g;
  host.led[2] = b;
  /* A fade moves a level per tick; only its ends and big steps are worth a line. */
  if (lit == was_lit && abs(r - logged[0]) < 48 && abs(g - logged[1]) < 48 &&
      abs(b - logged[2]) < 48) {
    return;
  }
  logged[0] = r;
  logged[1] = g;
  logged[2] = b;
  if (lit) {
    host_log("led: #%02x%02x%02x", r, g, b);
  } else {
    host_log("led: off");
  }
}

const gadget_led_hal_t host_led = {NULL, led_set};

static void haptic_set(void *ctx, uint8_t strength) {
  (void)ctx;
  if ((strength > 0) != (host.haptic > 0)) host_log("haptic: %s", strength > 0 ? "buzz" : "stop");
  host.haptic = strength;
}

const gadget_haptic_hal_t host_haptic = {NULL, haptic_set};

static void buzzer_tone(void *ctx, uint16_t frequency_hz) {
  (void)ctx;
  if (frequency_hz > 0) {
    host_log("buzzer: %u Hz", (unsigned)frequency_hz);
  } else {
    host_log("buzzer: off");
  }
}

const gadget_buzzer_hal_t host_buzzer = {NULL, buzzer_tone};

static void audio_earcon(void *ctx, gadget_earcon_t earcon) {
  static const char *const names[] = {"none", "approval", "input", "done", "failed"};
  (void)ctx;
  host_log("sound: %s earcon", names[earcon]);
}

const gadget_audio_out_hal_t host_audio_out = {NULL, audio_earcon, NULL};

static int power_battery(void *ctx) {
  (void)ctx;
  return host.battery;
}

static bool power_charging(void *ctx) {
  (void)ctx;
  return host.external && host.battery < 100;
}

static bool power_external(void *ctx) {
  (void)ctx;
  return host.external;
}

const gadget_power_hal_t host_power = {NULL, power_battery, power_charging, power_external};
