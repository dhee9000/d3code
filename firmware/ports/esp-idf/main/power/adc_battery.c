/* A battery read through a divider on an ADC pin: no gauge and no word from the charger. The
   percentage is a straight line between empty and full, and "on USB" means a USB host is there. */

#include "driver/usb_serial_jtag.h"
#include "esp_adc/adc_cali.h"
#include "esp_adc/adc_cali_scheme.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_err.h"

#include "port.h"

#define REFRESH_MS 5000
#define SAMPLES 8
#define EMPTY_MV 3300
#define FULL_MV 4150
/* Below this nothing is connected: the divider floats near ground. */
#define ABSENT_MV 2500

static struct {
  adc_oneshot_unit_handle_t unit;
  adc_cali_handle_t calibration;
  uint64_t read_ms;
  int percent;
} battery = {.percent = -1};

static void refresh(void) {
  uint64_t now = port_clock.now_ms(NULL);
  int sum = 0, raw = 0, millivolts = 0;
  if (battery.read_ms != 0 && now - battery.read_ms < REFRESH_MS) return;
  battery.read_ms = now;
  for (int i = 0; i < SAMPLES; i++) {
    if (adc_oneshot_read(battery.unit, GADGET_BATTERY_ADC_CHANNEL, &raw) != ESP_OK) return;
    sum += raw;
  }
  if (adc_cali_raw_to_voltage(battery.calibration, sum / SAMPLES, &millivolts) != ESP_OK) return;
  millivolts *= GADGET_BATTERY_DIVIDER;
  int percent = (millivolts - EMPTY_MV) * 100 / (FULL_MV - EMPTY_MV);
  if (percent < 0) percent = 0;
  if (percent > 100) percent = 100;
  battery.percent = millivolts < ABSENT_MV ? -1 : percent;
}

void board_power_start(void) {
  const adc_oneshot_unit_init_cfg_t unit = {.unit_id = ADC_UNIT_1};
  const adc_oneshot_chan_cfg_t channel = {.atten = ADC_ATTEN_DB_12,
                                          .bitwidth = ADC_BITWIDTH_DEFAULT};
  const adc_cali_curve_fitting_config_t calibration = {
      .unit_id = ADC_UNIT_1,
      .chan = GADGET_BATTERY_ADC_CHANNEL,
      .atten = ADC_ATTEN_DB_12,
      .bitwidth = ADC_BITWIDTH_DEFAULT,
  };
  ESP_ERROR_CHECK(adc_oneshot_new_unit(&unit, &battery.unit));
  ESP_ERROR_CHECK(adc_oneshot_config_channel(battery.unit, GADGET_BATTERY_ADC_CHANNEL, &channel));
  ESP_ERROR_CHECK(adc_cali_create_scheme_curve_fitting(&calibration, &battery.calibration));
  refresh();
}

static int battery_percent(void *ctx) {
  (void)ctx;
  refresh();
  return battery.percent;
}

static bool charging(void *ctx) {
  (void)ctx;
  return false;
}

static bool external(void *ctx) {
  (void)ctx;
  refresh();
  return battery.percent < 0 || usb_serial_jtag_is_connected();
}

const gadget_power_hal_t port_power = {NULL, battery_percent, charging, external};
