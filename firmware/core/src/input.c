#include "gadget/hal.h"

#include <string.h>

bool gadget_input_push(gadget_input_queue_t *queue, gadget_input_t input, gadget_edge_t edge) {
  if (queue->count == GADGET_INPUT_QUEUE_SIZE || input >= GADGET_IN_COUNT) return false;
  uint8_t tail = (uint8_t)((queue->head + queue->count) % GADGET_INPUT_QUEUE_SIZE);
  queue->events[tail] = (gadget_input_event_t){(uint8_t)input, (uint8_t)edge, 0};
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

bool gadget_input_gesture(gadget_input_queue_t *queue, gadget_input_t input, uint8_t gesture) {
  if (queue->count + 2 > GADGET_INPUT_QUEUE_SIZE || input >= GADGET_IN_COUNT) return false;
  uint8_t tail = (uint8_t)((queue->head + queue->count) % GADGET_INPUT_QUEUE_SIZE);
  gadget_input_push(queue, input, GADGET_EDGE_PRESS);
  queue->events[tail].gesture = gesture;
  return gadget_input_push(queue, input, GADGET_EDGE_RELEASE);
}

static bool answers(uint8_t input) {
  return input == GADGET_IN_APPROVE || input == GADGET_IN_DECLINE || input == GADGET_IN_STOP;
}

/* Works out which controls are read for gestures, how many presses each can tell apart, and how
   long each must be held. */
static void lay_out(gadget_controls_t *controls) {
  const gadget_board_t *board = controls->board;
  controls->revision = board->revision;
  memset(controls->gesture, 0, sizeof(controls->gesture));
  memset(&controls->press, 0, sizeof(controls->press));
  for (int i = 0; i < board->control_count; i++) {
    const gadget_control_map_t *map = &board->controls[i];
    uint8_t taps = map->kind == GADGET_CONTROL_TAP          ? 1
                   : map->kind == GADGET_CONTROL_DOUBLE_TAP ? 2
                   : map->kind == GADGET_CONTROL_TRIPLE_TAP ? 3
                                                            : 0;
    if (taps == 0 && map->kind != GADGET_CONTROL_LONG) continue;
    int slot = 0;
    while (slot < GADGET_GESTURE_SLOTS && controls->gesture[slot].used &&
           controls->gesture[slot].control != map->control) {
      slot++;
    }
    if (slot == GADGET_GESTURE_SLOTS) continue;
    if (!controls->gesture[slot].used) {
      controls->gesture[slot].used = true;
      controls->gesture[slot].control = map->control;
      controls->gesture[slot].hold_ms = board->hold_ms;
    }
    if (taps > controls->gesture[slot].max_taps) controls->gesture[slot].max_taps = taps;
    if (map->kind == GADGET_CONTROL_LONG) {
      controls->gesture[slot].has_long = true;
      /* A hold that answers is never a quick one. */
      if (answers(map->input) && controls->gesture[slot].hold_ms < GADGET_ANSWER_HOLD_MS) {
        controls->gesture[slot].hold_ms = GADGET_ANSWER_HOLD_MS;
      }
    }
  }
}

void gadget_controls_init(gadget_controls_t *controls, const gadget_board_t *board) {
  memset(controls, 0, sizeof(*controls));
  controls->board = board;
  lay_out(controls);
}

static void emit(gadget_controls_t *controls, gadget_input_queue_t *queue, uint8_t control,
                 gadget_control_kind_t kind, uint64_t now_ms) {
  for (int i = 0; i < controls->board->control_count; i++) {
    const gadget_control_map_t *map = &controls->board->controls[i];
    if (map->control == control && map->kind == kind) {
      gadget_input_gesture(queue, (gadget_input_t)map->input, (uint8_t)kind);
    }
  }
  if (kind != GADGET_CONTROL_TURN_CW && kind != GADGET_CONTROL_TURN_CCW &&
      controls->press.control == control) {
    controls->press.gesture = (uint8_t)kind;
    controls->press.done_ms = now_ms;
  }
}

static void emit_taps(gadget_controls_t *controls, gadget_input_queue_t *queue, int slot,
                      uint64_t now_ms) {
  uint8_t taps = controls->gesture[slot].taps;
  controls->gesture[slot].taps = 0;
  emit(controls, queue, controls->gesture[slot].control,
       taps >= 3   ? GADGET_CONTROL_TRIPLE_TAP
       : taps == 2 ? GADGET_CONTROL_DOUBLE_TAP
                   : GADGET_CONTROL_TAP,
       now_ms);
}

void gadget_controls_button(gadget_controls_t *controls, gadget_input_queue_t *queue,
                            uint8_t control, bool down, uint64_t now_ms) {
  if (controls->revision != controls->board->revision) lay_out(controls);
  for (int i = 0; i < controls->board->control_count; i++) {
    const gadget_control_map_t *map = &controls->board->controls[i];
    if (map->control == control && map->kind == GADGET_CONTROL_BUTTON) {
      gadget_input_push(queue, (gadget_input_t)map->input,
                        down ? GADGET_EDGE_PRESS : GADGET_EDGE_RELEASE);
    }
  }
  for (int i = 0; i < GADGET_GESTURE_SLOTS; i++) {
    gadget_press_t *press = &controls->press;
    if (!controls->gesture[i].used || controls->gesture[i].control != control) continue;
    if (controls->gesture[i].down == down) continue;
    controls->gesture[i].down = down;
    controls->gesture[i].changed_at = now_ms;
    if (down) {
      controls->gesture[i].long_sent = false;
      *press = (gadget_press_t){
          .active = true,
          .down = true,
          .holds = controls->gesture[i].has_long,
          .control = control,
          .taps = (uint8_t)(controls->gesture[i].taps + 1),
          .max_taps = controls->gesture[i].max_taps,
          .hold_ms = controls->gesture[i].hold_ms,
          .down_ms = now_ms,
      };
      continue;
    }
    if (press->control == control) press->down = false;
    if (controls->gesture[i].long_sent) continue;
    controls->gesture[i].taps++;
    /* With nothing bound to more presses than this there is no reason to wait for them. */
    if (controls->gesture[i].taps >= controls->gesture[i].max_taps) {
      emit_taps(controls, queue, i, now_ms);
    }
  }
}

void gadget_controls_turn(gadget_controls_t *controls, gadget_input_queue_t *queue, uint8_t control,
                          int detents) {
  gadget_control_kind_t kind = detents > 0 ? GADGET_CONTROL_TURN_CW : GADGET_CONTROL_TURN_CCW;
  if (controls->revision != controls->board->revision) lay_out(controls);
  for (int count = detents > 0 ? detents : -detents; count > 0; count--) {
    emit(controls, queue, control, kind, 0);
  }
}

void gadget_controls_tick(gadget_controls_t *controls, gadget_input_queue_t *queue,
                          uint64_t now_ms) {
  if (controls->revision != controls->board->revision) lay_out(controls);
  for (int i = 0; i < GADGET_GESTURE_SLOTS; i++) {
    if (!controls->gesture[i].used) continue;
    uint64_t elapsed = now_ms - controls->gesture[i].changed_at;
    uint8_t control = controls->gesture[i].control;
    if (controls->gesture[i].down) {
      if (controls->gesture[i].has_long && !controls->gesture[i].long_sent &&
          elapsed >= controls->gesture[i].hold_ms) {
        controls->gesture[i].long_sent = true;
        controls->gesture[i].taps = 0;
        if (controls->press.control == control) controls->press.held = true;
        emit(controls, queue, control, GADGET_CONTROL_LONG, now_ms);
      }
    } else if (controls->gesture[i].taps > 0 && elapsed >= controls->board->multi_ms) {
      emit_taps(controls, queue, i, now_ms);
    }
  }
}
