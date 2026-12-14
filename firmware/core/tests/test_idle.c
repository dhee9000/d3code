#include "gadget/idle.h"

#include <stdlib.h>

#include "gadget/protocol_gen.h"
#include "test.h"

#define BOX_X 86
#define BOX_Y 124
#define BOX_W 54
#define BOX_H 60
#define FLOOR 280

static void fill(gadget_idle_t *idle, uint16_t width, uint16_t height, bool round, uint32_t seed) {
  gadget_idle_init(idle, width, height, round, seed);
  gadget_idle_set_box(idle, width / 2, round ? height / 2 : BOX_Y, round ? width / 4 : BOX_W,
                      round ? height / 8 : BOX_H);
  if (!round) gadget_idle_set_floor(idle, FLOOR);
  for (int slot = 0; slot < GADGET_IDLE_MOTES; slot++) {
    uint8_t phase = slot % 4 == 3 ? GADGET_PHASE_DONE
                                  : slot % 7 == 6 ? GADGET_PHASE_FAILED : GADGET_PHASE_WORKING;
    gadget_idle_thread(idle, slot, true, phase, 1000u + (uint32_t)slot, 1);
  }
}

/* Whatever the owner does to it, every mote stays in the pond and off the numerals. */
static void check_in_place(const gadget_idle_t *idle) {
  int radius = idle->radius;
  for (int slot = 0; slot < GADGET_IDLE_MOTES; slot++) {
    const gadget_mote_t *mote = &idle->motes[slot];
    if (mote->state == GADGET_MOTE_ABSENT || mote->delay > 0) continue;
    int x = GADGET_FIX_INT(mote->x), y = GADGET_FIX_INT(mote->y);
    if (idle->round) {
      long dx = x - idle->width / 2, dy = y - idle->height / 2;
      long reach = idle->width / 2 - radius + 1;
      CHECK(dx * dx + dy * dy <= reach * reach);
    } else {
      CHECK(x >= radius - 1 && x <= idle->width - radius + 1);
      CHECK(y >= radius - 1 && y <= idle->floor_y - radius + 1);
    }
    CHECK(abs(x - idle->box_x) >= idle->box_w + radius || abs(y - idle->box_y) >= idle->box_h + radius);
  }
}

static void disturb(gadget_idle_t *idle, int step) {
  if (step % 97 == 0) gadget_idle_drop(idle);
  if (step % 131 == 0) gadget_idle_stir(idle, step % 2 == 0 ? 1 : -1);
  if (step % 173 == 0) gadget_idle_gust(idle, step % 2 == 0 ? 1 : -1);
  if (step % 211 == 0) gadget_idle_pulse(idle, idle->box_x, idle->box_y, idle->height / 2);
  if (step % 400 == 100) gadget_idle_touch(idle, true, step % idle->width, step % idle->height);
  if (step % 400 == 160) gadget_idle_touch(idle, false, 0, 0);
  if (step % 600 == 300) {
    int slot = step / 600 % GADGET_IDLE_MOTES;
    gadget_idle_thread(idle, slot, true, GADGET_PHASE_DONE, 1000u + (uint32_t)slot, 2);
  }
  if (step % 900 == 450) gadget_idle_thread(idle, step / 900 % GADGET_IDLE_MOTES, false, 0, 0, 0);
}

static void test_stays_in_place(void) {
  static gadget_idle_t idle;
  static const struct {
    uint16_t width, height;
    bool round;
  } panels[] = {{172, 320, false}, {320, 172, false}, {240, 240, true}, {466, 466, true}};
  for (size_t panel = 0; panel < sizeof(panels) / sizeof(panels[0]); panel++) {
    for (uint32_t seed = 1; seed <= 6; seed++) {
      fill(&idle, panels[panel].width, panels[panel].height, panels[panel].round, seed * 7919u);
      if (!panels[panel].round && panels[panel].height < 200) {
        gadget_idle_set_box(&idle, 160, 75, 120, 28);
        gadget_idle_set_floor(&idle, 150);
      }
      for (int step = 0; step < 3000; step++) {
        disturb(&idle, step);
        gadget_idle_step(&idle);
        check_in_place(&idle);
      }
    }
  }
}

static void test_same_seed_same_motion(void) {
  static gadget_idle_t one, two, other;
  fill(&one, 172, 320, false, 42);
  fill(&two, 172, 320, false, 42);
  fill(&other, 172, 320, false, 43);
  for (int step = 0; step < 1500; step++) {
    disturb(&one, step);
    disturb(&two, step);
    disturb(&other, step);
    gadget_idle_step(&one);
    gadget_idle_step(&two);
    gadget_idle_step(&other);
  }
  CHECK(memcmp(one.motes, two.motes, sizeof(one.motes)) == 0);
  CHECK(memcmp(one.motes, other.motes, sizeof(one.motes)) != 0);
}

static void test_nothing_moves_in_the_dark(void) {
  static gadget_idle_t idle, before;
  fill(&idle, 172, 320, false, 9);
  CHECK(gadget_idle_advance(&idle, 1000, true) == 0);
  CHECK(gadget_idle_advance(&idle, 1000 + 3 * GADGET_IDLE_STEP_MS, true) == 3);
  before = idle;
  for (uint64_t now = 2000; now < 60000; now += 10) {
    CHECK(gadget_idle_advance(&idle, now, false) == 0);
  }
  CHECK(memcmp(before.motes, idle.motes, sizeof(idle.motes)) == 0 && before.tick == idle.tick);
  /* Waking does not replay the minute it slept through. */
  CHECK(gadget_idle_advance(&idle, 60000, true) == 0);
  CHECK(gadget_idle_advance(&idle, 60000 + GADGET_IDLE_STEP_MS, true) == 1);
  /* Nor does a stall: a second late is four steps, not twenty-five. */
  CHECK(gadget_idle_advance(&idle, 62000, true) == 4);
  CHECK(gadget_idle_advance(&idle, 62010, true) == 0);
}

static void test_threads_come_and_go(void) {
  static gadget_idle_t idle;
  gadget_idle_init(&idle, 172, 320, false, 5);
  gadget_idle_set_box(&idle, BOX_X, BOX_Y, BOX_W, BOX_H);
  gadget_idle_set_floor(&idle, FLOOR);
  gadget_idle_thread(&idle, 0, true, GADGET_PHASE_WORKING, 77, 1);
  for (int step = 0; step < 50; step++) gadget_idle_step(&idle);
  CHECK(idle.motes[0].state == GADGET_MOTE_ALIVE && !idle.motes[0].resting);

  /* Finishing throws sparks, and then it settles on the floor and stays there. */
  gadget_idle_thread(&idle, 0, true, GADGET_PHASE_DONE, 77, 1);
  int sparks = 0;
  for (int i = 0; i < GADGET_IDLE_SPARKS; i++) sparks += idle.sparks[i].life > 0 ? 1 : 0;
  CHECK(sparks > 0);
  for (int step = 0; step < 1500; step++) gadget_idle_step(&idle);
  CHECK(idle.motes[0].resting);
  CHECK(GADGET_FIX_INT(idle.motes[0].y) >= FLOOR - 2 * idle.radius);

  /* A drop on top of it wakes it, and it goes back to bed afterwards. */
  gadget_idle_pulse(&idle, GADGET_FIX_INT(idle.motes[0].x), GADGET_FIX_INT(idle.motes[0].y), 40);
  gadget_idle_step(&idle);
  CHECK(!idle.motes[0].resting);
  for (int step = 0; step < 1500; step++) gadget_idle_step(&idle);
  CHECK(idle.motes[0].resting);

  gadget_idle_thread(&idle, 0, false, 0, 0, 0);
  for (int step = 0; step < 30; step++) gadget_idle_step(&idle);
  CHECK(idle.motes[0].state == GADGET_MOTE_ABSENT);
}

int main(void) {
  test_stays_in_place();
  test_same_seed_same_motion();
  test_nothing_moves_in_the_dark();
  test_threads_come_and_go();
  printf("idle state: %zu bytes\n", sizeof(gadget_idle_t));
  return TEST_RESULT();
}
