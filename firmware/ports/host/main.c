#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "gadget/ui.h"
#include "host.h"

#ifndef GADGET_FIXTURES_PATH
#define GADGET_FIXTURES_PATH "core/tests/fixtures/frames.json"
#endif
#define FIRMWARE_VERSION "0.1.0"
#define TICK_MS 10
#define TAP_MS 60
#define TOUCH_TAP_MS 100

static gadget_app_t app;
static gadget_ui_t ui;

static const gadget_board_t *const boards[] = {&host_board_tall,       &host_board_tall_touch,
                                               &host_board_one_button, &host_board_wide,
                                               &host_board_round,      &host_board_round_240};

static const struct {
  const char *name;
  uint8_t key;
} script_keys[] = {
    {"up", HOST_KEY_UP},       {"down", HOST_KEY_DOWN}, {"left", HOST_KEY_LEFT},
    {"right", HOST_KEY_RIGHT}, {"ok", HOST_KEY_ENTER},  {"back", HOST_KEY_BACK},
    {"talk", HOST_KEY_SPACE},  {"approve", HOST_KEY_A}, {"decline", HOST_KEY_D},
    {"stop", HOST_KEY_S},
};

/* A script step that is still running: a key to let go of, or time to pass. */
static struct {
  const char *next;
  uint64_t wait_until_ms;
  int held_key;
  bool touching;
  /* A run of screenshots still being taken: PREFIX-00.bmp, PREFIX-01.bmp and so on. */
  char frames[200];
  int frames_left, frames_taken;
  uint64_t frames_every_ms;
} script = {.held_key = -1};

static void usage(void) {
  fprintf(stderr,
          "gadget-sim --board host-tall|host-tall-touch|host-one-button|host-wide|host-round|\n"
          "                   host-round-240\n"
          "           [--url http://HOST:PORT] [--pair CODE]\n"
          "           [--state FILE] [--demo] [--fixtures FILE] [--headless] [--battery]\n"
          "           [--script STEPS] [--screenshot OUT.bmp] [--exit-after MS]\n"
          "\n"
          "Script steps, comma separated: up down left right ok back talk approve decline stop\n"
          "(a tap), hold:KEY, touch:X:Y, touchhold:X:Y, drag:X:Y:X2:Y2 (a finger kept\n"
          "down for a second), wait:MS, shot:FILE.bmp, frames:PREFIX:COUNT:MS (COUNT shots\n"
          "MS apart), idle (the idle face now), power:battery|usb, down:KEY and up:KEY (a key\n"
          "kept down across other steps), and with --demo\n"
          "demo:drop|restore|revoke|version|calm|finish|fail|busy|new|leave.\n"
          "Settings, as the server would send them: set:rotation=0..3, set:screen=PERCENT,\n"
          "set:led=PERCENT, set:show=off|attention|all, set:pattern=solid|breathe|blink,\n"
          "set:multi=MS, set:hold=MS, set:debounce=MS, set:color.NAME=RRGGBB,\n"
          "bind:CONTROL:GESTURE:ACTION (adds one) and bind:none (back to the board's own).\n"
          "Window keys: arrows, Enter ok (hold works), Backspace/Esc back, Space talk,\n"
          "A approve, D decline, S stop.\n");
}

static int script_key(const char *name, size_t length) {
  for (size_t i = 0; i < sizeof(script_keys) / sizeof(script_keys[0]); i++) {
    if (strlen(script_keys[i].name) == length && strncmp(script_keys[i].name, name, length) == 0) {
      return script_keys[i].key;
    }
  }
  return -1;
}

static void script_press(int key, uint64_t now, uint64_t hold_ms) {
  gadget_controls_button(&app.controls, &app.inputs, (uint8_t)key, true, now);
  script.held_key = key;
  script.wait_until_ms = now + hold_ms;
}

static int name_index(const char *name, const char *const *names, int count) {
  for (int i = 0; i < count; i++) {
    if (strcmp(name, names[i]) == 0) return i;
  }
  return -1;
}

/* One setting changed as a `config` from the server would change it. */
static bool script_set(const char *step) {
  static const char *const shows[] = GADGET_LED_SHOW_NAMES;
  static const char *const patterns[] = GADGET_LED_PATTERN_NAMES;
  static const char *const colors[GADGET_COLOR_COUNT] = GADGET_COLOR_NAMES;
  static const char *const gestures[GADGET_GESTURE_COUNT] = GADGET_GESTURE_NAMES;
  static const char *const actions[GADGET_ACTION_COUNT] = GADGET_ACTION_NAMES;
  gadget_settings_t settings = app.settings;
  char gesture[16], action[16];
  int control = 0, index;
  if (strcmp(step, "bind:none") == 0) {
    settings.bind_count = 0;
  } else if (sscanf(step, "bind:%d:%15[a-z]:%15[a-z]", &control, gesture, action) == 3) {
    int g = name_index(gesture, gestures, GADGET_GESTURE_COUNT);
    int a = name_index(action, actions, GADGET_ACTION_COUNT);
    if (g < 0 || a < 0 || settings.bind_count == GADGET_MAX_BINDINGS) return false;
    settings.binds[settings.bind_count++] = (gadget_bind_t){(uint8_t)control, (uint8_t)g, (uint8_t)a};
  } else if (strncmp(step, "set:", 4) == 0 && strchr(step, '=') != NULL) {
    const char *value = strchr(step, '=') + 1;
    size_t key = (size_t)(value - 1 - (step + 4));
    long number = strtol(value, NULL, 10);
    if (strncmp(step + 4, "rotation", key) == 0) {
      settings.rotation = (uint8_t)number;
    } else if (strncmp(step + 4, "screen", key) == 0) {
      settings.screen = (uint8_t)number;
    } else if (strncmp(step + 4, "led", key) == 0) {
      settings.led_brightness = (uint8_t)number;
    } else if (strncmp(step + 4, "show", key) == 0 && (index = name_index(value, shows, 3)) >= 0) {
      settings.led_show = (uint8_t)index;
    } else if (strncmp(step + 4, "pattern", key) == 0 &&
               (index = name_index(value, patterns, 3)) >= 0) {
      settings.led_pattern = (uint8_t)index;
    } else if (strncmp(step + 4, "multi", key) == 0) {
      settings.multi_ms = (uint16_t)number;
    } else if (strncmp(step + 4, "hold", key) == 0) {
      settings.hold_ms = (uint16_t)number;
    } else if (strncmp(step + 4, "debounce", key) == 0) {
      settings.debounce_ms = (uint16_t)number;
    } else if (strncmp(step + 4, "color.", 6) == 0 && key > 6) {
      char name[16];
      snprintf(name, sizeof(name), "%.*s", (int)(key - 6), step + 10);
      if ((index = name_index(name, colors, GADGET_COLOR_COUNT)) < 0) return false;
      settings.colors[index] = (uint32_t)strtoul(value, NULL, 16);
    } else {
      return false;
    }
  } else {
    return false;
  }
  gadget_app_configure(&app, &settings);
  return true;
}

/* Runs script steps until one has to wait. False once the script is finished. */
static bool script_step(uint64_t now) {
  if (now < script.wait_until_ms) return true;
  if (script.frames_left > 0) {
    char path[240];
    snprintf(path, sizeof(path), "%s-%02d.bmp", script.frames, script.frames_taken++);
    gadget_ui_render(&ui);
    lv_timer_handler();
    if (!screen_save_bmp(path)) fprintf(stderr, "cannot write %s\n", path);
    script.frames_left--;
    script.wait_until_ms = now + script.frames_every_ms;
    return true;
  }
  if (script.touching) {
    screen_touch(0, 0, false);
    script.touching = false;
    script.wait_until_ms = now + TOUCH_TAP_MS;
    return true;
  }
  if (script.held_key >= 0) {
    gadget_controls_button(&app.controls, &app.inputs, (uint8_t)script.held_key, false, now);
    script.held_key = -1;
    script.wait_until_ms = now + TAP_MS;
    return true;
  }
  while (script.next != NULL && *script.next != '\0') {
    char step[256];
    size_t length = strcspn(script.next, ",");
    snprintf(step, sizeof(step), "%.*s", (int)length, script.next);
    script.next += length + (script.next[length] == ',' ? 1 : 0);
    int key = script_key(step, strlen(step));
    if (key >= 0) {
      script_press(key, now, TAP_MS);
    } else if (strncmp(step, "hold:", 5) == 0 && script_key(step + 5, strlen(step + 5)) >= 0) {
      script_press(script_key(step + 5, strlen(step + 5)), now, gadget_app_hold_ms(&app) + 150);
    } else if ((strncmp(step, "down:", 5) == 0 || strncmp(step, "up:", 3) == 0) &&
               script_key(strchr(step, ':') + 1, strlen(strchr(step, ':') + 1)) >= 0) {
      int held = script_key(strchr(step, ':') + 1, strlen(strchr(step, ':') + 1));
      gadget_controls_button(&app.controls, &app.inputs, (uint8_t)held, step[0] == 'd', now);
      continue;
    } else if (script_set(step)) {
      continue;
    } else if (strncmp(step, "touch", 5) == 0 && strchr(step, ':') != NULL) {
      int x = 0, y = 0;
      bool hold = strncmp(step, "touchhold:", 10) == 0;
      if (sscanf(strchr(step, ':'), ":%d:%d", &x, &y) != 2) {
        fprintf(stderr, "unknown script step: %s\n", step);
        continue;
      }
      screen_touch(x, y, true);
      script.touching = true;
      script.wait_until_ms = now + (hold ? gadget_app_hold_ms(&app) + 150 : TOUCH_TAP_MS);
    } else if (strncmp(step, "drag:", 5) == 0) {
      int x = 0, y = 0, x2 = 0, y2 = 0;
      if (sscanf(step, "drag:%d:%d:%d:%d", &x, &y, &x2, &y2) != 4) {
        fprintf(stderr, "unknown script step: %s\n", step);
        continue;
      }
      screen_touch(x, y, true);
      screen_touch(x2, y2, true);
      script.touching = true;
      script.wait_until_ms = now + 1000;
    } else if (strncmp(step, "frames:", 7) == 0) {
      int count = 0, every = 0;
      const char *rest = strrchr(step, ':');
      const char *middle = rest;
      while (middle > step + 7 && middle[-1] != ':') middle--;
      if (rest == NULL || middle <= step + 7 || sscanf(middle, "%d:%d", &count, &every) != 2) {
        fprintf(stderr, "unknown script step: %s\n", step);
        continue;
      }
      /* A second run with the same prefix carries on numbering where the first stopped. */
      char prefix[sizeof(script.frames)];
      snprintf(prefix, sizeof(prefix), "%.*s", (int)(middle - 1 - (step + 7)), step + 7);
      if (strcmp(prefix, script.frames) != 0) script.frames_taken = 0;
      strcpy(script.frames, prefix);
      script.frames_left = count;
      script.frames_every_ms = (uint64_t)every;
    } else if (strcmp(step, "idle") == 0) {
      if (!gadget_app_show_idle(&app)) fprintf(stderr, "idle: something needs the owner\n");
      continue;
    } else if (strncmp(step, "wait:", 5) == 0) {
      script.wait_until_ms = now + strtoull(step + 5, NULL, 10);
    } else if (strncmp(step, "shot:", 5) == 0) {
      gadget_ui_render(&ui);
      if (!screen_save_bmp(step + 5)) fprintf(stderr, "cannot write %s\n", step + 5);
      continue;
    } else if (strncmp(step, "power:", 6) == 0) {
      host.external = strcmp(step + 6, "battery") != 0;
      continue;
    } else if (strncmp(step, "demo:", 5) == 0 && demo_command(step + 5)) {
      continue;
    } else {
      fprintf(stderr, "unknown script step: %s\n", step);
      continue;
    }
    return true;
  }
  return false;
}

int main(int argc, char **argv) {
  const gadget_board_t *board = NULL;
  const char *url = NULL, *pair = NULL, *state = NULL, *screenshot = NULL;
  const char *fixtures = GADGET_FIXTURES_PATH;
  bool headless = false, demo = false;
  uint64_t exit_after = 0;
  char default_state[512];

  for (int i = 1; i < argc; i++) {
    const char *flag = argv[i];
    const char *value = i + 1 < argc ? argv[i + 1] : NULL;
    if (strcmp(flag, "--headless") == 0) {
      headless = true;
    } else if (strcmp(flag, "--demo") == 0) {
      demo = true;
    } else if (strcmp(flag, "--battery") == 0) {
      host.external = false;
    } else if (value == NULL) {
      usage();
      return 2;
    } else if (strcmp(flag, "--board") == 0) {
      for (size_t known = 0; known < sizeof(boards) / sizeof(boards[0]); known++) {
        if (strcmp(value, boards[known]->name) == 0) board = boards[known];
      }
      i++;
    } else if (strcmp(flag, "--url") == 0) {
      url = argv[++i];
    } else if (strcmp(flag, "--pair") == 0) {
      pair = argv[++i];
    } else if (strcmp(flag, "--state") == 0) {
      state = argv[++i];
    } else if (strcmp(flag, "--fixtures") == 0) {
      fixtures = argv[++i];
    } else if (strcmp(flag, "--script") == 0) {
      script.next = argv[++i];
    } else if (strcmp(flag, "--screenshot") == 0) {
      screenshot = argv[++i];
    } else if (strcmp(flag, "--exit-after") == 0) {
      exit_after = strtoull(argv[++i], NULL, 10);
    } else {
      usage();
      return 2;
    }
  }
  if (board == NULL) {
    usage();
    return 2;
  }
  signal(SIGPIPE, SIG_IGN);

  /* Nothing real is waited on in a headless demo, so its clock can run as fast as the loop. */
  host.virtual_time = demo && headless;
  if (demo) {
    if (!demo_load(fixtures)) {
      fprintf(stderr, "cannot read fixture frames from %s (use --fixtures)\n", fixtures);
      return 1;
    }
    host_storage_open("");
    host_storage.set(NULL, "url", "demo://");
    if (pair == NULL) host_storage.set(NULL, "token", "gdt_demo");
  } else {
    if (state == NULL) {
      const char *home = getenv("HOME");
      snprintf(default_state, sizeof(default_state), "%s/.gadget-sim-%s.state",
               home != NULL ? home : ".", board->name);
      state = default_state;
    }
    host_storage_open(state);
  }

  gadget_hal_t hal = {
      .board = board,
      .clock = &host_clock,
      .storage = &host_storage,
      .transport = demo ? &demo_transport : &host_transport,
      .display = &host_display,
      .led = board->led ? &host_led : NULL,
      .haptic = board->haptic ? &host_haptic : NULL,
      .buzzer = board->buzzer ? &host_buzzer : NULL,
      .audio_out = board->speaker ? &host_audio_out : NULL,
      .power = board->battery ? &host_power : NULL,
  };
  if (!screen_open(board, headless)) return 1;
  gadget_app_init(&app, &hal, FIRMWARE_VERSION);
  app.pair_hint = "Then start the simulator again with --pair CODE";
  host_display.set_brightness(NULL, app.settings.screen);
  gadget_ui_init(&ui, &app);
  if (url != NULL) gadget_app_set_url(&app, url);
  if (app.url[0] == '\0') {
    fprintf(stderr, "no server yet: pass --url http://HOST:PORT\n");
    return 2;
  }
  if (pair != NULL) {
    if (gadget_app_pair(&app, pair, "Simulator")) {
      host_log("paired as \"%s\"", app.model.name);
    } else {
      host_log("pairing failed: %s", app.note);
    }
  }

  bool scripted = script.next != NULL;
  gadget_conn_t conn = app.model.conn;
  for (;;) {
    uint64_t now = host_now_ms();
    if (!screen_pump(&app.controls, &app.inputs)) break;
    if (scripted && !script_step(now)) {
      scripted = false;
      if (exit_after == 0) break;
    }
    gadget_app_tick(&app);
    if (app.model.conn != conn) {
      static const char *const names[] = {"unpaired", "connecting", "online", "offline",
                                          "update firmware"};
      conn = app.model.conn;
      host_log("state: %s", names[conn]);
    }
    gadget_ui_render(&ui);
    lv_timer_handler();
    screen_present();
    if (exit_after > 0 && now >= exit_after) break;
    if (host.virtual_time) {
      host.virtual_ms += TICK_MS;
    } else {
      usleep(TICK_MS * 1000);
    }
  }
  gadget_ui_render(&ui);
  if (screenshot != NULL && !screen_save_bmp(screenshot)) {
    fprintf(stderr, "cannot write %s\n", screenshot);
    return 1;
  }
  screen_close();
  return 0;
}
