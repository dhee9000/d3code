/* Hynitron CST9217 (CST92xx family). The report layout and the acknowledge that follows each
   read are as in
   https://github.com/lewisxhe/SensorLib/blob/master/src/touch/TouchDrvCST92xx.cpp */

#include "port.h"

#define CST9217_ADDR 0x5A
#define CST9217_ACK 0xAB
#define CST9217_FINGER_DOWN 0x06

static port_i2c_t device;

void board_touch_init(void) {
  device = i2c_device(CST9217_ADDR);
}

bool board_touch_read(uint16_t *x, uint16_t *y) {
  static const uint8_t read_report[] = {0xD0, 0x00};
  static const uint8_t acknowledge[] = {0xD0, 0x00, CST9217_ACK};
  uint8_t report[7];
  if (!i2c_read(device, read_report, sizeof(read_report), report, sizeof(report))) return false;
  i2c_write(device, acknowledge, sizeof(acknowledge));
  if (report[6] != CST9217_ACK || (report[5] & 0x7F) == 0) return false;
  if ((report[0] & 0x0F) != CST9217_FINGER_DOWN) return false;
  *x = (uint16_t)(report[1] << 4 | report[3] >> 4);
  *y = (uint16_t)(report[2] << 4 | (report[3] & 0x0F));
  return true;
}
