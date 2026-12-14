/* AXS5106L. The report and the way it is fetched, a write and then a separate read, follow
   Waveshare's driver (Apache-2.0):
   https://github.com/waveshareteam/ESP32-S3-Touch-LCD-1.47/blob/main/examples/esp-idf/01_factory/components/esp_lcd_touch_axs5106/esp_lcd_touch_axs5106.c
 */

#include "port.h"

#define AXS5106_ADDR 0x63
#define AXS5106_TOUCH_POINTS 0x01

static port_i2c_t device;

void board_touch_init(void) {
  device = i2c_device(AXS5106_ADDR);
}

bool board_touch_read(uint16_t *x, uint16_t *y) {
  static const uint8_t points = AXS5106_TOUCH_POINTS;
  uint8_t report[6];
  if (!i2c_write(device, &points, 1) || !i2c_receive(device, report, sizeof(report))) return false;
  if ((report[1] & 0x0F) == 0) return false;
  *x = (uint16_t)((report[2] & 0x0F) << 8 | report[3]);
  *y = (uint16_t)((report[4] & 0x0F) << 8 | report[5]);
  return true;
}
