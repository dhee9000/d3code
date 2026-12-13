/* The small capabilities: clock, storage, the light and the motor. */

#include "driver/gpio.h"
#include "esp_err.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "nvs.h"
#include "nvs_flash.h"

#include "port.h"

static uint64_t clock_now(void *ctx) {
  (void)ctx;
  return (uint64_t)(esp_timer_get_time() / 1000);
}

static uint32_t clock_random(void *ctx) {
  (void)ctx;
  return esp_random();
}

const gadget_clock_hal_t port_clock = {NULL, clock_now, clock_random};

static nvs_handle_t store;

void storage_start(void) {
  esp_err_t result = nvs_flash_init();
  if (result == ESP_ERR_NVS_NO_FREE_PAGES || result == ESP_ERR_NVS_NEW_VERSION_FOUND) {
    ESP_ERROR_CHECK(nvs_flash_erase());
    result = nvs_flash_init();
  }
  ESP_ERROR_CHECK(result);
  ESP_ERROR_CHECK(nvs_open("gadget", NVS_READWRITE, &store));
}

void storage_erase(void) {
  nvs_erase_all(store);
  nvs_commit(store);
}

static bool storage_get(void *ctx, const char *key, char *out, size_t cap) {
  (void)ctx;
  return nvs_get_str(store, key, out, &cap) == ESP_OK;
}

static bool storage_set(void *ctx, const char *key, const char *value) {
  (void)ctx;
  esp_err_t result = value != NULL ? nvs_set_str(store, key, value) : nvs_erase_key(store, key);
  if (result != ESP_OK && !(value == NULL && result == ESP_ERR_NVS_NOT_FOUND)) return false;
  return nvs_commit(store) == ESP_OK;
}

const gadget_storage_hal_t port_storage = {NULL, storage_get, storage_set};

#if GADGET_BOARD_LED
#include "led_strip.h"

static led_strip_handle_t strip;

void led_start(void) {
  const led_strip_config_t config = {
      .strip_gpio_num = GADGET_PIN_LED,
      .max_leds = 1,
      .led_model = LED_MODEL_WS2812,
      .color_component_format = LED_STRIP_COLOR_COMPONENT_FMT_GRB,
  };
  const led_strip_rmt_config_t rmt = {.resolution_hz = 10 * 1000 * 1000};
  ESP_ERROR_CHECK(led_strip_new_rmt_device(&config, &rmt, &strip));
  led_strip_clear(strip);
}

static void led_set(void *ctx, uint8_t r, uint8_t g, uint8_t b) {
  (void)ctx;
  /* At full drive a bare WS2812 a hand's width from the owner's eyes is far too bright. */
  led_strip_set_pixel(strip, 0, r * GADGET_LED_MAX_PERCENT / 100, g * GADGET_LED_MAX_PERCENT / 100,
                      b * GADGET_LED_MAX_PERCENT / 100);
  led_strip_refresh(strip);
}

const gadget_led_hal_t port_led = {NULL, led_set};
#else
void led_start(void) {
}
#endif

#if GADGET_BOARD_HAPTIC
void haptic_start(void) {
  const gpio_config_t config = {
      .pin_bit_mask = 1ull << GADGET_PIN_HAPTIC,
      .mode = GPIO_MODE_OUTPUT,
  };
  gpio_set_level(GADGET_PIN_HAPTIC, 0);
  ESP_ERROR_CHECK(gpio_config(&config));
}

static void haptic_set(void *ctx, uint8_t strength) {
  (void)ctx;
  gpio_set_level(GADGET_PIN_HAPTIC, strength > 0);
}

const gadget_haptic_hal_t port_haptic = {NULL, haptic_set};
#else
void haptic_start(void) {
}
#endif
