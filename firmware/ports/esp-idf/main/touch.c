/* The touch screen as an LVGL pointer. The controller is read only after its interrupt line has
   fallen and for as long as it then reports a finger, so an idle or sleeping chip is left alone. */

#include "driver/gpio.h"
#include "esp_attr.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lvgl.h"

#include "port.h"

static struct {
  gadget_input_queue_t *queue;
  volatile bool edge;
  bool down, swallowed;
  lv_point_t point;
} touch;

#ifdef GADGET_PIN_TOUCH_INT
static void IRAM_ATTR on_edge(void *ctx) {
  (void)ctx;
  touch.edge = true;
}
#endif

static void read_pointer(lv_indev_t *indev, lv_indev_data_t *data) {
  uint16_t x = 0, y = 0;
  (void)indev;
#ifdef GADGET_PIN_TOUCH_INT
  bool due = touch.edge || touch.down;
#else
  bool due = true;
#endif
  if (due) {
    touch.edge = false;
    touch.down = board_touch_read(&x, &y);
  }
  if (touch.down) {
    if (GADGET_TOUCH_SWAP_XY) {
      uint16_t swap = x;
      x = y;
      y = swap;
    }
    if (x >= GADGET_BOARD_DISPLAY_W) x = GADGET_BOARD_DISPLAY_W - 1;
    if (y >= GADGET_BOARD_DISPLAY_H) y = GADGET_BOARD_DISPLAY_H - 1;
    int32_t across = GADGET_TOUCH_MIRROR_X ? GADGET_BOARD_DISPLAY_W - 1 - x : x;
    int32_t down = GADGET_TOUCH_MIRROR_Y ? GADGET_BOARD_DISPLAY_H - 1 - y : y;
    /* The glass does not turn with the picture: a finger is found on the panel as built, then
       placed in the picture as the owner has turned it. */
    switch (display_rotation()) {
      case 1: touch.point = (lv_point_t){down, GADGET_BOARD_DISPLAY_W - 1 - across}; break;
      case 2:
        touch.point = (lv_point_t){GADGET_BOARD_DISPLAY_W - 1 - across,
                                   GADGET_BOARD_DISPLAY_H - 1 - down};
        break;
      case 3: touch.point = (lv_point_t){GADGET_BOARD_DISPLAY_H - 1 - down, across}; break;
      default: touch.point = (lv_point_t){across, down}; break;
    }
    /* The app ignores the press that wakes a dark screen, whatever key it is; the rest of this
       touch is kept from LVGL so it cannot land on a button nobody could see. */
    if (display_asleep() && !touch.swallowed) {
      touch.swallowed = true;
      gadget_input_click(touch.queue, GADGET_IN_OK);
    }
  } else {
    touch.swallowed = false;
  }
  data->point = touch.point;
  data->state = touch.down && !touch.swallowed ? LV_INDEV_STATE_PRESSED : LV_INDEV_STATE_RELEASED;
}

void touch_start(gadget_input_queue_t *queue) {
  touch.queue = queue;
#ifdef GADGET_PIN_TOUCH_RST
  const gpio_config_t reset = {
      .pin_bit_mask = 1ull << GADGET_PIN_TOUCH_RST,
      .mode = GPIO_MODE_OUTPUT,
  };
  gpio_config(&reset);
  gpio_set_level(GADGET_PIN_TOUCH_RST, 0);
  vTaskDelay(pdMS_TO_TICKS(10));
  gpio_set_level(GADGET_PIN_TOUCH_RST, 1);
  vTaskDelay(pdMS_TO_TICKS(60));
#endif
  board_touch_init();
#ifdef GADGET_PIN_TOUCH_INT
  const gpio_config_t interrupt = {
      .pin_bit_mask = 1ull << GADGET_PIN_TOUCH_INT,
      .mode = GPIO_MODE_INPUT,
      .pull_up_en = GPIO_PULLUP_ENABLE,
      .intr_type = GPIO_INTR_NEGEDGE,
  };
  gpio_config(&interrupt);
  gpio_install_isr_service(0);
  gpio_isr_handler_add(GADGET_PIN_TOUCH_INT, on_edge, NULL);
#endif
  lv_indev_t *pointer = lv_indev_create();
  lv_indev_set_type(pointer, LV_INDEV_TYPE_POINTER);
  lv_indev_set_read_cb(pointer, read_pointer);
}
