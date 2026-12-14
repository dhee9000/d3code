#include "sdkconfig.h"

#include "port.h"

#if CONFIG_GADGET_LIGHT_SLEEP
#include "driver/usb_serial_jtag.h"
#include "esp_err.h"
#include "esp_pm.h"
#include "soc/soc_caps.h"

static esp_pm_lock_handle_t awake;
static bool held;

void power_start(void) {
  const esp_pm_config_t config = {
      .max_freq_mhz = CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ,
      .min_freq_mhz = CONFIG_XTAL_FREQ,
      .light_sleep_enable = true,
  };
  ESP_ERROR_CHECK(esp_pm_lock_create(ESP_PM_NO_LIGHT_SLEEP, 0, "gadget", &awake));
  ESP_ERROR_CHECK(esp_pm_lock_acquire(awake));
  held = true;
  ESP_ERROR_CHECK(esp_pm_configure(&config));
}

void power_poll(void) {
  /* Light sleep stops the USB console and the backlight's PWM clock. */
  bool wanted = !display_asleep();
#if SOC_USB_SERIAL_JTAG_SUPPORTED
  wanted = wanted || usb_serial_jtag_is_connected();
#endif
  if (wanted == held) return;
  held = wanted;
  if (wanted) {
    esp_pm_lock_acquire(awake);
  } else {
    esp_pm_lock_release(awake);
  }
}
#else
void power_start(void) {
}

void power_poll(void) {
}
#endif
