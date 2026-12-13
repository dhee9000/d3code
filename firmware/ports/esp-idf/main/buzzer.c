/* A passive piezo driven as a square wave. The backlight has LEDC timer 0; this is timer 1. */

#include "driver/ledc.h"
#include "esp_err.h"

#include "port.h"

#define BUZZER_BITS LEDC_TIMER_10_BIT
#define BUZZER_HALF (1u << 9)

void buzzer_start(void) {
  const ledc_timer_config_t timer = {
      .speed_mode = LEDC_LOW_SPEED_MODE,
      .timer_num = LEDC_TIMER_1,
      .duty_resolution = BUZZER_BITS,
      .freq_hz = 2000,
      .clk_cfg = LEDC_AUTO_CLK,
  };
  const ledc_channel_config_t channel = {
      .gpio_num = GADGET_PIN_BUZZER,
      .speed_mode = LEDC_LOW_SPEED_MODE,
      .channel = LEDC_CHANNEL_1,
      .timer_sel = LEDC_TIMER_1,
      .duty = 0,
  };
  ESP_ERROR_CHECK(ledc_timer_config(&timer));
  ESP_ERROR_CHECK(ledc_channel_config(&channel));
}

static void tone(void *ctx, uint16_t frequency_hz) {
  (void)ctx;
  if (frequency_hz > 0) ledc_set_freq(LEDC_LOW_SPEED_MODE, LEDC_TIMER_1, frequency_hz);
  ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_1, frequency_hz > 0 ? BUZZER_HALF : 0);
  ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_1);
}

const gadget_buzzer_hal_t port_buzzer = {NULL, tone};
