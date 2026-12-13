#include "driver/ledc.h"
#include "esp_err.h"
#include "esp_heap_caps.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"
#include "esp_timer.h"
#include "lvgl.h"

#include "port.h"

#define BACKLIGHT_HZ 5000
#define BACKLIGHT_BITS LEDC_TIMER_10_BIT
#define BACKLIGHT_MAX ((1u << 10) - 1)

static struct {
  board_display_t board;
  uint8_t percent;
  bool asleep;
} display;

static void backlight(uint8_t percent) {
  ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0, BACKLIGHT_MAX * percent / 100);
  ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0);
}

static void set_brightness(void *ctx, uint8_t percent) {
  (void)ctx;
  display.percent = percent > 100 ? 100 : percent;
  if (!display.asleep) backlight(display.percent);
}

static void set_sleep(void *ctx, bool asleep) {
  (void)ctx;
  display.asleep = asleep;
  if (asleep) backlight(0);
  esp_lcd_panel_disp_on_off(display.board.panel, !asleep);
  if (!asleep) backlight(display.percent);
}

const gadget_display_hal_t port_display = {NULL, set_brightness, set_sleep};

bool display_asleep(void) {
  return display.asleep;
}

static uint32_t tick_ms(void) {
  return (uint32_t)(esp_timer_get_time() / 1000);
}

/* Runs in the SPI interrupt once the last byte of a flush has gone out. */
static bool on_flushed(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t *event,
                       void *ctx) {
  (void)io;
  (void)event;
  lv_display_flush_ready(ctx);
  return false;
}

static void flush(lv_display_t *lv, const lv_area_t *area, uint8_t *pixels) {
  (void)lv;
  /* LVGL draws RGB565 in the CPU's byte order; the panel takes the high byte first. */
  lv_draw_sw_rgb565_swap(pixels, lv_area_get_size(area));
  esp_lcd_panel_draw_bitmap(display.board.panel, area->x1, area->y1, area->x2 + 1, area->y2 + 1,
                            pixels);
}

void display_start(void) {
  const ledc_timer_config_t timer = {
      .speed_mode = LEDC_LOW_SPEED_MODE,
      .timer_num = LEDC_TIMER_0,
      .duty_resolution = BACKLIGHT_BITS,
      .freq_hz = BACKLIGHT_HZ,
      .clk_cfg = LEDC_AUTO_CLK,
  };
  const ledc_channel_config_t channel = {
      .gpio_num = GADGET_PIN_BACKLIGHT,
      .speed_mode = LEDC_LOW_SPEED_MODE,
      .channel = LEDC_CHANNEL_0,
      .timer_sel = LEDC_TIMER_0,
      .duty = 0,
      .flags.output_invert = !GADGET_BACKLIGHT_ACTIVE_HIGH,
  };
  ESP_ERROR_CHECK(ledc_timer_config(&timer));
  ESP_ERROR_CHECK(ledc_channel_config(&channel));
  display.percent = 100;
  board_display_init(&display.board);

  lv_init();
  lv_tick_set_cb(tick_ms);
  lv_display_t *lv = lv_display_create(GADGET_BOARD_DISPLAY_W, GADGET_BOARD_DISPLAY_H);
  uint32_t bytes = PORT_DRAW_BUFFER_PIXELS * sizeof(uint16_t);
  void *first = heap_caps_malloc(bytes, MALLOC_CAP_DMA);
  void *second = heap_caps_malloc(bytes, MALLOC_CAP_DMA);
  ESP_ERROR_CHECK(first != NULL && second != NULL ? ESP_OK : ESP_ERR_NO_MEM);
  lv_display_set_buffers(lv, first, second, bytes, LV_DISPLAY_RENDER_MODE_PARTIAL);
  lv_display_set_flush_cb(lv, flush);
  const esp_lcd_panel_io_callbacks_t callbacks = {.on_color_trans_done = on_flushed};
  ESP_ERROR_CHECK(esp_lcd_panel_io_register_event_callbacks(display.board.io, &callbacks, lv));
}
