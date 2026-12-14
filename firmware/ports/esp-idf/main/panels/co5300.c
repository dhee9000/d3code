/* A CO5300 AMOLED over QSPI, through Espressif's driver component. There is no backlight: the
   panel dims itself by command. */

#include "driver/spi_master.h"
#include "esp_err.h"
#include "esp_lcd_co5300.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"

#include "port.h"

#define QSPI_WRITE_COMMAND 0x02
#define COMMAND_BRIGHTNESS 0x51

/* Waveshare's sequence for this glass, from
   https://github.com/waveshareteam/Waveshare-ESP32-components/blob/master/bsp/esp32_s3_touch_amoled_1_75/esp32_s3_touch_amoled_1_75.c
   but starting dark: the first frame is drawn before the brightness is raised. */
static const co5300_lcd_init_cmd_t power_up[] = {
    {0xFE, (uint8_t[]){0x20}, 1, 0},
    {0x19, (uint8_t[]){0x10}, 1, 0},
    {0x1C, (uint8_t[]){0xA0}, 1, 0},
    {0xFE, (uint8_t[]){0x00}, 1, 0},
    {0xC4, (uint8_t[]){0x80}, 1, 0},
    {0x3A, (uint8_t[]){0x55}, 1, 0},
    {0x35, (uint8_t[]){0x00}, 1, 0},
    {0x53, (uint8_t[]){0x20}, 1, 0},
    {COMMAND_BRIGHTNESS, (uint8_t[]){0x00}, 1, 0},
    {0x63, (uint8_t[]){0xFF}, 1, 0},
    {0x11, NULL, 0, 120},
    {0x29, NULL, 0, 0},
};

void board_display_init(board_display_t *out) {
  const spi_bus_config_t bus = {
      .sclk_io_num = GADGET_PIN_LCD_SCLK,
      .data0_io_num = GADGET_PIN_LCD_D0,
      .data1_io_num = GADGET_PIN_LCD_D1,
      .data2_io_num = GADGET_PIN_LCD_D2,
      .data3_io_num = GADGET_PIN_LCD_D3,
      .max_transfer_sz = PORT_DRAW_BUFFER_PIXELS * 2,
      .flags = SPICOMMON_BUSFLAG_QUAD,
  };
  const esp_lcd_panel_io_spi_config_t io = {
      .cs_gpio_num = GADGET_PIN_LCD_CS,
      .dc_gpio_num = -1,
      .spi_mode = 0,
      .pclk_hz = GADGET_LCD_SPI_HZ,
      .trans_queue_depth = 10,
      .lcd_cmd_bits = 32,
      .lcd_param_bits = 8,
      .flags.quad_mode = true,
  };
  const co5300_vendor_config_t vendor = {
      .init_cmds = power_up,
      .init_cmds_size = sizeof(power_up) / sizeof(power_up[0]),
      .flags.use_qspi_interface = 1,
  };
  const esp_lcd_panel_dev_config_t panel = {
      .reset_gpio_num = GADGET_PIN_LCD_RST,
      .rgb_ele_order = LCD_RGB_ELEMENT_ORDER_RGB,
      .bits_per_pixel = 16,
      .vendor_config = (void *)&vendor,
  };
  ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
  ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &io, &out->io));
  ESP_ERROR_CHECK(esp_lcd_new_panel_co5300(out->io, &panel, &out->panel));
  ESP_ERROR_CHECK(esp_lcd_panel_reset(out->panel));
  ESP_ERROR_CHECK(esp_lcd_panel_init(out->panel));
  ESP_ERROR_CHECK(esp_lcd_panel_set_gap(out->panel, GADGET_LCD_OFFSET_X, GADGET_LCD_OFFSET_Y));
}

void board_display_brightness(const board_display_t *display, uint8_t percent) {
  uint8_t level = (uint8_t)(percent * 255 / 100);
  esp_lcd_panel_io_tx_param(display->io, QSPI_WRITE_COMMAND << 24 | COMMAND_BRIGHTNESS << 8, &level,
                            1);
}
