#include "driver/ledc.h"
#include "driver/spi_master.h"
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

#ifdef GADGET_PIN_BACKLIGHT
static void backlight_start(void) {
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
}

static void backlight(uint8_t percent) {
  ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0, BACKLIGHT_MAX * percent / 100);
  ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0);
}
#else
static void backlight_start(void) {
}

static void backlight(uint8_t percent) {
  board_display_brightness(&display.board, percent);
}
#endif

#ifdef GADGET_PIN_LCD_DC
void display_spi_io(board_display_t *out) {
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
  ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
  ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &io, &out->io));
}

void display_panel_start(const board_display_t *board) {
  ESP_ERROR_CHECK(esp_lcd_panel_reset(board->panel));
  ESP_ERROR_CHECK(esp_lcd_panel_init(board->panel));
  ESP_ERROR_CHECK(esp_lcd_panel_invert_color(board->panel, GADGET_LCD_INVERT));
  ESP_ERROR_CHECK(esp_lcd_panel_set_gap(board->panel, GADGET_LCD_OFFSET_X, GADGET_LCD_OFFSET_Y));
#if GADGET_LCD_SWAP_XY
  ESP_ERROR_CHECK(esp_lcd_panel_swap_xy(board->panel, true));
#endif
  ESP_ERROR_CHECK(esp_lcd_panel_mirror(board->panel, GADGET_LCD_MIRROR_X != GADGET_LCD_FLIP,
                                       GADGET_LCD_MIRROR_Y != GADGET_LCD_FLIP));
  ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(board->panel, true));
}
#endif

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

#if GADGET_LCD_EVEN_AREAS
/* Grows every redrawn area to start on an even pixel and end on an odd one. */
static void round_area(lv_event_t *event) {
  lv_area_t *area = lv_event_get_param(event);
  area->x1 &= ~1;
  area->y1 &= ~1;
  area->x2 |= 1;
  area->y2 |= 1;
}
#endif

void display_start(void) {
  backlight_start();
  display.percent = 100;
  board_display_init(&display.board);

  lv_init();
  lv_tick_set_cb(tick_ms);
  lv_display_t *lv = lv_display_create(GADGET_BOARD_DISPLAY_W, GADGET_BOARD_DISPLAY_H);
  uint32_t bytes = PORT_DRAW_BUFFER_PIXELS * sizeof(uint16_t);
  void *first = heap_caps_malloc(bytes, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
  void *second = heap_caps_malloc(bytes, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
  ESP_ERROR_CHECK(first != NULL && second != NULL ? ESP_OK : ESP_ERR_NO_MEM);
  lv_display_set_buffers(lv, first, second, bytes, LV_DISPLAY_RENDER_MODE_PARTIAL);
  lv_display_set_flush_cb(lv, flush);
#if GADGET_LCD_EVEN_AREAS
  lv_display_add_event_cb(lv, round_area, LV_EVENT_INVALIDATE_AREA, NULL);
#endif
  const esp_lcd_panel_io_callbacks_t callbacks = {.on_color_trans_done = on_flushed};
  ESP_ERROR_CHECK(esp_lcd_panel_io_register_event_callbacks(display.board.io, &callbacks, lv));
}
