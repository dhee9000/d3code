/* An ST7789 on a write-only SPI bus. The pins, offset and colour settings are the board's. */

#include "esp_err.h"
#include "esp_lcd_panel_vendor.h"

#include "port.h"

void board_display_init(board_display_t *out) {
  const esp_lcd_panel_dev_config_t panel = {
      .reset_gpio_num = GADGET_PIN_LCD_RST,
      .rgb_ele_order = GADGET_LCD_BGR ? LCD_RGB_ELEMENT_ORDER_BGR : LCD_RGB_ELEMENT_ORDER_RGB,
      .bits_per_pixel = 16,
  };
  display_spi_io(out);
  ESP_ERROR_CHECK(esp_lcd_new_panel_st7789(out->io, &panel, &out->panel));
  display_panel_start(out);
}
