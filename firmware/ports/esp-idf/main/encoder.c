/* A quadrature encoder on the pulse counter. Its control number in the board file is its A pin. */

#include "driver/pulse_cnt.h"
#include "esp_err.h"

#include "port.h"

#define COUNT_LIMIT 1000
#define GLITCH_NS 1000

static struct {
  gadget_controls_t controls;
  pcnt_unit_handle_t unit;
  int pending;
} encoder;

void encoder_start(const gadget_board_t *board) {
  const pcnt_unit_config_t unit = {.high_limit = COUNT_LIMIT, .low_limit = -COUNT_LIMIT};
  const pcnt_glitch_filter_config_t filter = {.max_glitch_ns = GLITCH_NS};
  const pcnt_chan_config_t a = {
      .edge_gpio_num = GADGET_PIN_ENCODER_A,
      .level_gpio_num = GADGET_PIN_ENCODER_B,
  };
  const pcnt_chan_config_t b = {
      .edge_gpio_num = GADGET_PIN_ENCODER_B,
      .level_gpio_num = GADGET_PIN_ENCODER_A,
  };
  pcnt_channel_handle_t channel_a = NULL, channel_b = NULL;
  gadget_controls_init(&encoder.controls, board);
  ESP_ERROR_CHECK(pcnt_new_unit(&unit, &encoder.unit));
  ESP_ERROR_CHECK(pcnt_unit_set_glitch_filter(encoder.unit, &filter));
  ESP_ERROR_CHECK(pcnt_new_channel(encoder.unit, &a, &channel_a));
  ESP_ERROR_CHECK(pcnt_new_channel(encoder.unit, &b, &channel_b));
  pcnt_channel_set_edge_action(channel_a, PCNT_CHANNEL_EDGE_ACTION_DECREASE,
                               PCNT_CHANNEL_EDGE_ACTION_INCREASE);
  pcnt_channel_set_level_action(channel_a, PCNT_CHANNEL_LEVEL_ACTION_KEEP,
                                PCNT_CHANNEL_LEVEL_ACTION_INVERSE);
  pcnt_channel_set_edge_action(channel_b, PCNT_CHANNEL_EDGE_ACTION_INCREASE,
                               PCNT_CHANNEL_EDGE_ACTION_DECREASE);
  pcnt_channel_set_level_action(channel_b, PCNT_CHANNEL_LEVEL_ACTION_KEEP,
                                PCNT_CHANNEL_LEVEL_ACTION_INVERSE);
  ESP_ERROR_CHECK(pcnt_unit_enable(encoder.unit));
  ESP_ERROR_CHECK(pcnt_unit_clear_count(encoder.unit));
  ESP_ERROR_CHECK(pcnt_unit_start(encoder.unit));
}

static void poll(void *ctx, gadget_input_queue_t *queue, uint64_t now_ms) {
  int count = 0;
  (void)ctx;
  (void)now_ms;
  if (pcnt_unit_get_count(encoder.unit, &count) != ESP_OK || count == 0) return;
  pcnt_unit_clear_count(encoder.unit);
  encoder.pending += count;
  int detents = encoder.pending / GADGET_ENCODER_COUNTS_PER_DETENT;
  encoder.pending -= detents * GADGET_ENCODER_COUNTS_PER_DETENT;
  gadget_controls_turn(&encoder.controls, queue, GADGET_PIN_ENCODER_A, detents);
}

const gadget_input_source_t port_encoder = {NULL, poll};
