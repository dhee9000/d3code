/* FocalTech FT5x06 family (the M5Dial's FT3267): TD_STATUS at 0x02 counts the fingers and the
   first one's position follows it. */

#include "port.h"

#define FT5X06_ADDR 0x38
#define FT5X06_TD_STATUS 0x02
#define FT5X06_MAX_POINTS 5

static port_i2c_t device;

void board_touch_init(void) {
  device = i2c_device(FT5X06_ADDR);
}

bool board_touch_read(uint16_t *x, uint16_t *y) {
  static const uint8_t status = FT5X06_TD_STATUS;
  uint8_t report[5];
  if (!i2c_read(device, &status, 1, report, sizeof(report))) return false;
  uint8_t points = report[0] & 0x0F;
  if (points == 0 || points > FT5X06_MAX_POINTS) return false;
  *x = (uint16_t)((report[1] & 0x0F) << 8 | report[2]);
  *y = (uint16_t)((report[3] & 0x0F) << 8 | report[4]);
  return true;
}
