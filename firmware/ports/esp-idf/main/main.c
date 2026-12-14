#include "driver/gpio.h"
#include "esp_app_desc.h"
#include "esp_log.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "gadget/ui.h"
#include "port.h"

#include "gadget/board.h"

#define TICK_MS 10
#define HEAP_LOG_MS 60000

GADGET_BOARD_DEFINE(port_board);

static const char *TAG = "gadget";
static gadget_app_t app;
static gadget_ui_t ui;

/* What the unpaired screen says is still missing. */
static const char *setup_hint(void) {
  if (!wifi_configured()) return "No Wi-Fi yet.\nSet it up over USB.";
  if (!wifi_connected()) return "Joining Wi-Fi...";
  if (app.url[0] == '\0') return "No server yet.\nSet it over USB.";
  return "Not paired.\nSend the code over USB.";
}

static void log_heap(esp_log_level_t level) {
  ESP_LOG_LEVEL(level, TAG, "free heap %u, minimum %u", (unsigned)esp_get_free_heap_size(),
                (unsigned)esp_get_minimum_free_heap_size());
}

/* Pins that must hold a level from the first moment: a power latch, an amplifier's enable. */
static void boot_pins(void) {
#ifdef GADGET_BOOT_PINS
#define BOOT_PIN(pin, level)      \
  gpio_set_level((pin), (level)); \
  gpio_set_direction((pin), GPIO_MODE_OUTPUT);
  GADGET_BOOT_PINS(BOOT_PIN)
#undef BOOT_PIN
#endif
}

void app_main(void) {
  boot_pins();
  storage_start();
  power_start();
#ifdef GADGET_PIN_I2C_SDA
  i2c_start();
#endif
#ifdef GADGET_EXPANDER_ADDR
  expander_start();
#endif
#if GADGET_BOARD_BATTERY
  board_power_start();
#endif
  wifi_start();
  transport_start();
  display_start();
#if GADGET_BOARD_DISPLAY_TOUCH
  touch_start(&app.inputs);
#endif
  led_start();
  haptic_start();
#if GADGET_BOARD_BUZZER
  buzzer_start();
#endif

  const gadget_hal_t hal = {
    .board = &port_board,
    .clock = &port_clock,
    .storage = &port_storage,
    .transport = &port_transport,
    .display = &port_display,
#if GADGET_BOARD_LED
    .led = &port_led,
#endif
#if GADGET_BOARD_HAPTIC
    .haptic = &port_haptic,
#endif
#if GADGET_BOARD_BUZZER
    .buzzer = &port_buzzer,
#endif
#if GADGET_BOARD_BATTERY
    .power = &port_power,
#endif
    .sources =
        {
            &port_buttons,
#ifdef GADGET_PIN_ENCODER_A
            &port_encoder,
#endif
        },
  };
  gadget_app_init(&app, &hal, esp_app_get_description()->version);
  buttons_start(&port_board, &app.controls);
#ifdef GADGET_PIN_ENCODER_A
  encoder_start(&app.controls);
#endif
  gadget_ui_init(&ui, &app);
  ESP_LOGI(TAG, "%s, firmware %s", port_board.name, app.fw);

  bool lit = false, was_online = false;
  uint64_t heap_logged_ms = 0;
  for (;;) {
    const char *hint = setup_hint();
    if (hint != app.pair_hint) {
      app.pair_hint = hint;
      app.model.revision++;
    }
    setup_poll(&app);
    gadget_app_tick(&app);
    gadget_ui_render(&ui);
    lv_timer_handler();
    if (!lit) {
      lit = true;
      port_display.set_brightness(NULL, app.settings.screen);
    }
    power_poll();

    uint64_t now = port_clock.now_ms(NULL);
    if (app.model.conn == GADGET_CONN_ONLINE && !was_online) {
      was_online = true;
      log_heap(ESP_LOG_INFO);
    }
    if (now - heap_logged_ms >= HEAP_LOG_MS) {
      heap_logged_ms = now;
      log_heap(ESP_LOG_DEBUG);
    }
    vTaskDelay(pdMS_TO_TICKS(TICK_MS));
  }
}
