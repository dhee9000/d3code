/* Buttons, polled and debounced for as long as the owner's settings say. A control's number in the board file is its GPIO, or
   GADGET_CONTROL_EXPANDER(bit) for one behind the I2C expander. */

#include "driver/gpio.h"

#include "port.h"

#define MAX_BUTTONS 8

static struct {
  gadget_controls_t *controls;
  uint8_t count;
  struct {
    uint8_t gpio;
    bool down, raw;
    uint64_t raw_since;
  } button[MAX_BUTTONS];
} buttons;

static bool is_button(const gadget_control_map_t *map) {
  return map->kind != GADGET_CONTROL_TURN_CW && map->kind != GADGET_CONTROL_TURN_CCW;
}

static bool pressed(uint8_t control) {
#ifdef GADGET_EXPANDER_ADDR
  if (control >= GADGET_CONTROL_EXPANDER(0)) {
    return expander_level(control - GADGET_CONTROL_EXPANDER(0)) ==
           GADGET_EXPANDER_BUTTONS_ACTIVE_HIGH;
  }
#endif
  return (gpio_get_level(control) != 0) != GADGET_BUTTONS_ACTIVE_LOW;
}

void buttons_start(const gadget_board_t *board, gadget_controls_t *controls) {
  buttons.controls = controls;
  for (int i = 0; i < board->control_count; i++) {
    uint8_t gpio = board->controls[i].control;
    int known = 0;
    if (!is_button(&board->controls[i])) continue;
    while (known < buttons.count && buttons.button[known].gpio != gpio) known++;
    if (known < buttons.count || buttons.count == MAX_BUTTONS) continue;
    buttons.button[buttons.count++].gpio = gpio;
    if (gpio >= GADGET_CONTROL_EXPANDER(0)) continue;
    const gpio_config_t config = {
        .pin_bit_mask = 1ull << gpio,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GADGET_BUTTONS_ACTIVE_LOW ? GPIO_PULLUP_ENABLE : GPIO_PULLUP_DISABLE,
        .pull_down_en = GADGET_BUTTONS_ACTIVE_LOW ? GPIO_PULLDOWN_DISABLE : GPIO_PULLDOWN_ENABLE,
    };
    gpio_config(&config);
  }
}

static void poll(void *ctx, gadget_input_queue_t *queue, uint64_t now_ms) {
  (void)ctx;
  for (int i = 0; i < buttons.count; i++) {
    bool raw = pressed(buttons.button[i].gpio);
    if (raw != buttons.button[i].raw) {
      buttons.button[i].raw = raw;
      buttons.button[i].raw_since = now_ms;
    }
    if (raw != buttons.button[i].down &&
        now_ms - buttons.button[i].raw_since >= buttons.controls->board->debounce_ms) {
      buttons.button[i].down = raw;
      gadget_controls_button(buttons.controls, queue, buttons.button[i].gpio, raw, now_ms);
    }
  }
}

const gadget_input_source_t port_buttons = {NULL, poll};
