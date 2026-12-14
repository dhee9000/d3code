#include "gadget/hal.h"

#include <string.h>

bool gadget_input_push(gadget_input_queue_t *queue, gadget_input_t input, gadget_edge_t edge) {
  if (queue->count == GADGET_INPUT_QUEUE_SIZE || input >= GADGET_IN_COUNT) return false;
  uint8_t tail = (uint8_t)((queue->head + queue->count) % GADGET_INPUT_QUEUE_SIZE);
  queue->events[tail] = (gadget_input_event_t){(uint8_t)input, (uint8_t)edge};
  queue->count++;
  return true;
}

bool gadget_input_click(gadget_input_queue_t *queue, gadget_input_t input) {
  if (queue->count + 2 > GADGET_INPUT_QUEUE_SIZE) return false;
  gadget_input_push(queue, input, GADGET_EDGE_PRESS);
  return gadget_input_push(queue, input, GADGET_EDGE_RELEASE);
}

bool gadget_input_pop(gadget_input_queue_t *queue, gadget_input_event_t *out) {
  if (queue->count == 0) return false;
  *out = queue->events[queue->head];
  queue->head = (uint8_t)((queue->head + 1) % GADGET_INPUT_QUEUE_SIZE);
  queue->count--;
  return true;
}

void gadget_controls_init(gadget_controls_t *controls, const gadget_board_t *board) {
  memset(controls, 0, sizeof(*controls));
  controls->board = board;
  for (int i = 0; i < board->control_count; i++) {
    const gadget_control_map_t *map = &board->controls[i];
    if (map->kind != GADGET_CONTROL_TAP && map->kind != GADGET_CONTROL_DOUBLE_TAP &&
        map->kind != GADGET_CONTROL_LONG) {
      continue;
    }
    int slot = 0;
    while (slot < GADGET_GESTURE_SLOTS && controls->gesture[slot].used &&
           controls->gesture[slot].control != map->control) {
      slot++;
    }
    if (slot == GADGET_GESTURE_SLOTS) continue;
    controls->gesture[slot].used = true;
    controls->gesture[slot].control = map->control;
  }
}

static void emit(const gadget_controls_t *controls, gadget_input_queue_t *queue, uint8_t control,
                 gadget_control_kind_t kind) {
  for (int i = 0; i < controls->board->control_count; i++) {
    const gadget_control_map_t *map = &controls->board->controls[i];
    if (map->control == control && map->kind == kind) {
      gadget_input_click(queue, (gadget_input_t)map->input);
    }
  }
}

void gadget_controls_button(gadget_controls_t *controls, gadget_input_queue_t *queue,
                            uint8_t control, bool down, uint64_t now_ms) {
  for (int i = 0; i < controls->board->control_count; i++) {
    const gadget_control_map_t *map = &controls->board->controls[i];
    if (map->control == control && map->kind == GADGET_CONTROL_BUTTON) {
      gadget_input_push(queue, (gadget_input_t)map->input,
                        down ? GADGET_EDGE_PRESS : GADGET_EDGE_RELEASE);
    }
  }
  for (int i = 0; i < GADGET_GESTURE_SLOTS; i++) {
    if (!controls->gesture[i].used || controls->gesture[i].control != control) continue;
    if (controls->gesture[i].down == down) continue;
    controls->gesture[i].down = down;
    if (down) {
      controls->gesture[i].long_sent = false;
    } else if (!controls->gesture[i].long_sent) {
      controls->gesture[i].taps++;
    }
    controls->gesture[i].changed_at = now_ms;
  }
}

void gadget_controls_turn(gadget_controls_t *controls, gadget_input_queue_t *queue, uint8_t control,
                          int detents) {
  gadget_control_kind_t kind = detents > 0 ? GADGET_CONTROL_TURN_CW : GADGET_CONTROL_TURN_CCW;
  for (int count = detents > 0 ? detents : -detents; count > 0; count--) {
    emit(controls, queue, control, kind);
  }
}

void gadget_controls_tick(gadget_controls_t *controls, gadget_input_queue_t *queue,
                          uint64_t now_ms) {
  for (int i = 0; i < GADGET_GESTURE_SLOTS; i++) {
    if (!controls->gesture[i].used) continue;
    uint64_t elapsed = now_ms - controls->gesture[i].changed_at;
    uint8_t control = controls->gesture[i].control;
    if (controls->gesture[i].down) {
      if (!controls->gesture[i].long_sent && elapsed >= GADGET_LONG_PRESS_MS) {
        controls->gesture[i].long_sent = true;
        controls->gesture[i].taps = 0;
        emit(controls, queue, control, GADGET_CONTROL_LONG);
      }
    } else if (controls->gesture[i].taps > 0 && elapsed >= GADGET_DOUBLE_TAP_MS) {
      emit(controls, queue, control,
           controls->gesture[i].taps >= 2 ? GADGET_CONTROL_DOUBLE_TAP : GADGET_CONTROL_TAP);
      controls->gesture[i].taps = 0;
    }
  }
}
