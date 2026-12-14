/* A TCA9554 used only for its inputs, which is how it comes out of reset. */

#include "port.h"

#define TCA9554_INPUT_PORT 0x00
#define REFRESH_MS 30

static struct {
  port_i2c_t device;
  uint64_t read_ms;
  uint8_t inputs;
} expander;

void expander_start(void) {
  expander.device = i2c_device(GADGET_EXPANDER_ADDR);
}

bool expander_level(uint8_t bit) {
  static const uint8_t input_port = TCA9554_INPUT_PORT;
  uint64_t now = port_clock.now_ms(NULL);
  if (expander.read_ms == 0 || now - expander.read_ms >= REFRESH_MS) {
    uint8_t inputs = 0;
    expander.read_ms = now;
    if (i2c_read(expander.device, &input_port, 1, &inputs, 1)) expander.inputs = inputs;
  }
  return (expander.inputs >> bit & 1) != 0;
}
