/* An ST7789 alone on a write-only SPI bus. The pins, offset and colour settings are the board's. */

#include "driver/spi_master.h"
#include "esp_err.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"
#include "esp_lcd_panel_vendor.h"

#include "port.h"

void board_display_init(board_display_t *out) {
  const spi_bus_config_t bus = {
      .sclk_io_num = GADGET_PIN_LCD_SCLK,
      .mosi_io_num = GADGET_PIN_LCD_MOSI,
      .miso_io_num = -1,
      .quadwp_io_num = -1,
      .quadhd_io_num = -1,
      .max_transfer_sz = PORT_DRAW_BUFFER_PIXELS * 2,
  };
  const esp_lcd_panel_io_spi_config_t io = {
      .cs_gpio_num = GADGET_PIN_LCD_CS,
      .dc_gpio_num = GADGET_PIN_LCD_DC,
      .spi_mode = 0,
      .pclk_hz = GADGET_LCD_SPI_HZ,
      .trans_queue_depth = 10,
      .lcd_cmd_bits = 8,
      .lcd_param_bits = 8,
  };
  const esp_lcd_panel_dev_config_t panel = {
      .reset_gpio_num = GADGET_PIN_LCD_RST,
      .rgb_ele_order = GADGET_LCD_BGR ? LCD_RGB_ELEMENT_ORDER_BGR : LCD_RGB_ELEMENT_ORDER_RGB,
      .bits_per_pixel = 16,
  };
  ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
  ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &io, &out->io));
  ESP_ERROR_CHECK(esp_lcd_new_panel_st7789(out->io, &panel, &out->panel));
  ESP_ERROR_CHECK(esp_lcd_panel_reset(out->panel));
  ESP_ERROR_CHECK(esp_lcd_panel_init(out->panel));
  ESP_ERROR_CHECK(esp_lcd_panel_invert_color(out->panel, GADGET_LCD_INVERT));
  ESP_ERROR_CHECK(esp_lcd_panel_set_gap(out->panel, GADGET_LCD_OFFSET_X, GADGET_LCD_OFFSET_Y));
  ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(out->panel, true));
}
