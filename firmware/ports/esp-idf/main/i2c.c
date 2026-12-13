#include "driver/i2c_master.h"
#include "esp_err.h"

#include "port.h"

#define I2C_HZ 400000
#define I2C_TIMEOUT_MS 20

static i2c_master_bus_handle_t bus;

void i2c_start(void) {
  const i2c_master_bus_config_t config = {
      .i2c_port = I2C_NUM_0,
      .sda_io_num = GADGET_PIN_I2C_SDA,
      .scl_io_num = GADGET_PIN_I2C_SCL,
      .clk_source = I2C_CLK_SRC_DEFAULT,
      .glitch_ignore_cnt = 7,
      .flags.enable_internal_pullup = true,
  };
  ESP_ERROR_CHECK(i2c_new_master_bus(&config, &bus));
}

port_i2c_t i2c_device(uint8_t address) {
  const i2c_device_config_t config = {
      .dev_addr_length = I2C_ADDR_BIT_LEN_7,
      .device_address = address,
      .scl_speed_hz = I2C_HZ,
  };
  i2c_master_dev_handle_t device = NULL;
  ESP_ERROR_CHECK(i2c_master_bus_add_device(bus, &config, &device));
  return device;
}

bool i2c_write(port_i2c_t device, const uint8_t *data, size_t length) {
  return i2c_master_transmit(device, data, length, I2C_TIMEOUT_MS) == ESP_OK;
}

bool i2c_receive(port_i2c_t device, uint8_t *out, size_t length) {
  return i2c_master_receive(device, out, length, I2C_TIMEOUT_MS) == ESP_OK;
}

bool i2c_read(port_i2c_t device, const uint8_t *out, size_t out_length, uint8_t *in,
              size_t in_length) {
  return i2c_master_transmit_receive(device, out, out_length, in, in_length, I2C_TIMEOUT_MS) ==
         ESP_OK;
}
