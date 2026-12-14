/* A JD9853 on a write-only SPI bus. Past its power-up sequence it takes the standard MIPI DCS
   commands, so this is a small esp_lcd panel around that sequence.
   The sequence is Waveshare's, Apache-2.0, from
   https://github.com/waveshareteam/ESP32-S3-Touch-LCD-1.47/blob/main/examples/esp-idf/01_factory/components/esp_lcd_jd9853/esp_lcd_jd9853.c
 */

#include "driver/gpio.h"
#include "esp_err.h"
#include "esp_lcd_panel_commands.h"
#include "esp_lcd_panel_interface.h"
#include "esp_lcd_panel_io.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "port.h"

typedef struct {
  uint8_t command;
  uint8_t length;
  uint8_t data[32];
} step_t;

static const step_t power_up[] = {
    {0xDF, 2, {0x98, 0x53}},
    {0xDF, 2, {0x98, 0x53}},
    {0xB2, 1, {0x23}},
    {0xB7, 4, {0x00, 0x47, 0x00, 0x6F}},
    {0xBB, 6, {0x1C, 0x1A, 0x55, 0x73, 0x63, 0xF0}},
    {0xC0, 2, {0x44, 0xA4}},
    {0xC1, 1, {0x16}},
    {0xC3, 8, {0x7D, 0x07, 0x14, 0x06, 0xCF, 0x71, 0x72, 0x77}},
    {0xC4, 12, {0x00, 0x00, 0xA0, 0x79, 0x0B, 0x0A, 0x16, 0x79, 0x0B, 0x0A, 0x16, 0x82}},
    {0xC8, 32, {0x3F, 0x32, 0x29, 0x29, 0x27, 0x2B, 0x27, 0x28, 0x28, 0x26, 0x25,
                0x17, 0x12, 0x0D, 0x04, 0x00, 0x3F, 0x32, 0x29, 0x29, 0x27, 0x2B,
                0x27, 0x28, 0x28, 0x26, 0x25, 0x17, 0x12, 0x0D, 0x04, 0x00}},
    {0xD0, 5, {0x04, 0x06, 0x6B, 0x0F, 0x00}},
    {0xD7, 2, {0x00, 0x30}},
    {0xE6, 1, {0x14}},
    {0xDE, 1, {0x01}},
    {0xB7, 5, {0x03, 0x13, 0xEF, 0x35, 0x35}},
    {0xC1, 3, {0x14, 0x15, 0xC0}},
    {0xC2, 2, {0x06, 0x3A}},
    {0xC4, 2, {0x72, 0x12}},
    {0xBE, 1, {0x00}},
    {0xDE, 1, {0x02}},
    {0xE5, 3, {0x00, 0x02, 0x00}},
    {0xE5, 3, {0x01, 0x02, 0x00}},
    {0xDE, 1, {0x00}},
    {0x35, 1, {0x00}},
    {0xDE, 1, {0x02}},
    {0xE5, 3, {0x00, 0x02, 0x00}},
    {0xDE, 1, {0x00}},
};

static struct {
  esp_lcd_panel_t base;
  esp_lcd_panel_io_handle_t io;
  int gap_x, gap_y;
  uint8_t madctl;
} jd9853;

static esp_err_t reset(esp_lcd_panel_t *panel) {
  (void)panel;
  gpio_set_level(GADGET_PIN_LCD_RST, 0);
  vTaskDelay(pdMS_TO_TICKS(10));
  gpio_set_level(GADGET_PIN_LCD_RST, 1);
  vTaskDelay(pdMS_TO_TICKS(120));
  return ESP_OK;
}

static esp_err_t init(esp_lcd_panel_t *panel) {
  (void)panel;
  esp_lcd_panel_io_tx_param(jd9853.io, LCD_CMD_SLPOUT, NULL, 0);
  vTaskDelay(pdMS_TO_TICKS(120));
  for (size_t i = 0; i < sizeof(power_up) / sizeof(power_up[0]); i++) {
    esp_lcd_panel_io_tx_param(jd9853.io, power_up[i].command, power_up[i].data, power_up[i].length);
  }
  esp_lcd_panel_io_tx_param(jd9853.io, LCD_CMD_MADCTL, &jd9853.madctl, 1);
  return esp_lcd_panel_io_tx_param(jd9853.io, LCD_CMD_COLMOD, (uint8_t[]){0x05}, 1);
}

static esp_err_t draw_bitmap(esp_lcd_panel_t *panel, int x1, int y1, int x2, int y2,
                             const void *pixels) {
  (void)panel;
  size_t bytes = (size_t)(x2 - x1) * (size_t)(y2 - y1) * 2;
  x1 += jd9853.gap_x;
  x2 += jd9853.gap_x - 1;
  y1 += jd9853.gap_y;
  y2 += jd9853.gap_y - 1;
  esp_lcd_panel_io_tx_param(jd9853.io, LCD_CMD_CASET,
                            (uint8_t[]){x1 >> 8, x1 & 0xFF, x2 >> 8, x2 & 0xFF}, 4);
  esp_lcd_panel_io_tx_param(jd9853.io, LCD_CMD_RASET,
                            (uint8_t[]){y1 >> 8, y1 & 0xFF, y2 >> 8, y2 & 0xFF}, 4);
  return esp_lcd_panel_io_tx_color(jd9853.io, LCD_CMD_RAMWR, pixels, bytes);
}

static esp_err_t invert_color(esp_lcd_panel_t *panel, bool invert) {
  (void)panel;
  return esp_lcd_panel_io_tx_param(jd9853.io, invert ? LCD_CMD_INVON : LCD_CMD_INVOFF, NULL, 0);
}

static esp_err_t mirror(esp_lcd_panel_t *panel, bool x, bool y) {
  (void)panel;
  jd9853.madctl &= (uint8_t) ~(LCD_CMD_MX_BIT | LCD_CMD_MY_BIT);
  jd9853.madctl |= (uint8_t)((x ? LCD_CMD_MX_BIT : 0) | (y ? LCD_CMD_MY_BIT : 0));
  return esp_lcd_panel_io_tx_param(jd9853.io, LCD_CMD_MADCTL, &jd9853.madctl, 1);
}

static esp_err_t swap_xy(esp_lcd_panel_t *panel, bool swap) {
  (void)panel;
  jd9853.madctl &= (uint8_t)~LCD_CMD_MV_BIT;
  jd9853.madctl |= (uint8_t)(swap ? LCD_CMD_MV_BIT : 0);
  return esp_lcd_panel_io_tx_param(jd9853.io, LCD_CMD_MADCTL, &jd9853.madctl, 1);
}

static esp_err_t set_gap(esp_lcd_panel_t *panel, int x, int y) {
  (void)panel;
  jd9853.gap_x = x;
  jd9853.gap_y = y;
  return ESP_OK;
}

static esp_err_t disp_on_off(esp_lcd_panel_t *panel, bool on) {
  (void)panel;
  return esp_lcd_panel_io_tx_param(jd9853.io, on ? LCD_CMD_DISPON : LCD_CMD_DISPOFF, NULL, 0);
}

void board_display_init(board_display_t *out) {
  const gpio_config_t reset_pin = {
      .pin_bit_mask = 1ull << GADGET_PIN_LCD_RST,
      .mode = GPIO_MODE_OUTPUT,
  };
  ESP_ERROR_CHECK(gpio_config(&reset_pin));
  display_spi_io(out);
  jd9853.io = out->io;
  jd9853.madctl = GADGET_LCD_BGR ? LCD_CMD_BGR_BIT : 0;
  jd9853.base.reset = reset;
  jd9853.base.init = init;
  jd9853.base.draw_bitmap = draw_bitmap;
  jd9853.base.invert_color = invert_color;
  jd9853.base.mirror = mirror;
  jd9853.base.swap_xy = swap_xy;
  jd9853.base.set_gap = set_gap;
  jd9853.base.disp_on_off = disp_on_off;
  out->panel = &jd9853.base;
  display_panel_start(out);
}
