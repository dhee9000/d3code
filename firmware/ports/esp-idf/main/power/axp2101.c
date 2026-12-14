/* X-Powers AXP2101: only the three things the screens and the power policy ask. Register names
   are the datasheet's. */

#include "port.h"

#define AXP2101_ADDR 0x34
#define AXP2101_PMU_STATUS_1 0x00
#define AXP2101_VBUS_GOOD (1u << 5)
#define AXP2101_BATTERY_PRESENT (1u << 3)
#define AXP2101_PMU_STATUS_2 0x01
#define AXP2101_CURRENT_DIRECTION(status) (((status) >> 5) & 0x03)
#define AXP2101_CHARGING 1
#define AXP2101_BATTERY_PERCENTAGE 0xA4

#define REFRESH_MS 2000

static struct {
  port_i2c_t device;
  uint64_t read_ms;
  int percent;
  bool charging, external;
} axp = {.percent = -1, .external = true};

static bool read_register(uint8_t address, uint8_t *value) {
  return i2c_read(axp.device, &address, 1, value, 1);
}

static void refresh(void) {
  uint64_t now = port_clock.now_ms(NULL);
  uint8_t status = 0, direction = 0, percent = 0;
  if (axp.read_ms != 0 && now - axp.read_ms < REFRESH_MS) return;
  axp.read_ms = now;
  if (!read_register(AXP2101_PMU_STATUS_1, &status) ||
      !read_register(AXP2101_PMU_STATUS_2, &direction) ||
      !read_register(AXP2101_BATTERY_PERCENTAGE, &percent)) {
    return;
  }
  bool present = (status & AXP2101_BATTERY_PRESENT) != 0;
  axp.external = (status & AXP2101_VBUS_GOOD) != 0 || !present;
  axp.charging = present && AXP2101_CURRENT_DIRECTION(direction) == AXP2101_CHARGING;
  axp.percent = present && percent <= 100 ? percent : -1;
}

void board_power_start(void) {
  axp.device = i2c_device(AXP2101_ADDR);
  refresh();
}

static int battery_percent(void *ctx) {
  (void)ctx;
  refresh();
  return axp.percent;
}

static bool charging(void *ctx) {
  (void)ctx;
  refresh();
  return axp.charging;
}

static bool external(void *ctx) {
  (void)ctx;
  refresh();
  return axp.external;
}

const gadget_power_hal_t port_power = {NULL, battery_percent, charging, external};
