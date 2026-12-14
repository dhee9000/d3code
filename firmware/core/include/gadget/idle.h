#ifndef GADGET_IDLE_H
#define GADGET_IDLE_H

/* The idle face's pond: one mote per thread, swimming around the clock. Integer maths only, no
   allocation, and the same seed and calls always give the same motion. It knows nothing of
   threads beyond a phase and two hashes, and nothing of how it is drawn. */

#include <stdbool.h>
#include <stdint.h>

#ifndef GADGET_IDLE_MOTES
#define GADGET_IDLE_MOTES 16
#endif
#define GADGET_IDLE_SPARKS 12
#define GADGET_IDLE_RINGS 4
#define GADGET_IDLE_TAIL 3
/* 25 steps a second: smooth enough for slow swimmers, and a frame the ESP32-C6 has time for. */
#define GADGET_IDLE_STEP_MS 40

/* Pixels in 16.16 fixed point. */
typedef int32_t gadget_fix_t;
#define GADGET_FIX(n) ((gadget_fix_t)((n) * 65536))
#define GADGET_FIX_INT(f) ((int)((f) >> 16))

typedef enum {
  GADGET_MOTE_ABSENT,
  GADGET_MOTE_ARRIVING,
  GADGET_MOTE_ALIVE,
  GADGET_MOTE_LEAVING
} gadget_mote_state_t;

typedef struct {
  gadget_fix_t x, y, vx, vy;
  gadget_fix_t tail_x[GADGET_IDLE_TAIL], tail_y[GADGET_IDLE_TAIL];
  uint32_t id_hash, activity, seed;
  uint16_t heading; /* where its wandering wants to go; 65536 is a full turn */
  uint16_t delay;   /* steps before it shows */
  uint16_t awake;   /* steps a resting mote stays up after being disturbed */
  uint16_t follow_steps;
  int8_t follow; /* the mote it is trailing, or -1 */
  int8_t spot;   /* its place on the floor, or -1 */
  uint8_t state;
  uint8_t phase;
  uint8_t grow;   /* 0 to 255 as it appears and back as it goes */
  uint8_t excite; /* fades; raised when its thread does something */
  uint8_t blink;  /* steps its eye stays shut */
  uint8_t stuck;  /* steps it has gone nowhere */
  uint8_t pace, turn, social; /* character, fixed for its life */
  bool resting;
} gadget_mote_t;

typedef struct {
  gadget_fix_t x, y, vx, vy;
  uint8_t life, life0; /* steps left, steps given */
  uint8_t phase;
} gadget_spark_t;

typedef struct {
  gadget_fix_t x, y, radius, grow;
  uint8_t life, life0;
  uint8_t phase; /* GADGET_IDLE_PLAIN for one no thread caused */
} gadget_ring_t;

#define GADGET_IDLE_PLAIN 255

typedef struct {
  gadget_mote_t motes[GADGET_IDLE_MOTES];
  gadget_spark_t sparks[GADGET_IDLE_SPARKS];
  gadget_ring_t rings[GADGET_IDLE_RINGS];
  uint16_t width, height;
  bool round;
  uint16_t radius; /* of a mote's body, in pixels */
  /* What the motes keep out of: the numerals, as a centre and half extents in pixels. */
  int16_t box_x, box_y, box_w, box_h;
  int16_t floor_y; /* where finished motes rest on a rectangular panel */
  uint32_t rng;
  uint32_t tick;    /* steps taken */
  uint64_t last_ms; /* when the last step was due */
  bool running;     /* false before the first step and after a pause */
  int32_t swirl;    /* a stir from the owner, radians per step in 16.16, fading */
  gadget_fix_t gust_x, gust_y;
  bool touching;
  gadget_fix_t touch_x, touch_y;
  uint8_t calm; /* 255 by day; lower slows everything */
} gadget_idle_t;

/* Empties the pond. `seed` should differ from one visit to the next. */
void gadget_idle_init(gadget_idle_t *idle, uint16_t width, uint16_t height, bool round,
                      uint32_t seed);
void gadget_idle_set_box(gadget_idle_t *idle, int x, int y, int half_width, int half_height);
void gadget_idle_set_floor(gadget_idle_t *idle, int y);
void gadget_idle_set_calm(gadget_idle_t *idle, uint8_t calm);

/* Says what one thread is now. A new one swims in, a finished one throws sparks and sinks to
   rest, a changed `activity` makes it dart, and one that is gone shrinks away. `phase` is a
   gadget_phase_t. */
void gadget_idle_thread(gadget_idle_t *idle, int slot, bool present, uint8_t phase,
                        uint32_t id_hash, uint32_t activity);

/* The owner playing with it. */
void gadget_idle_stir(gadget_idle_t *idle, int direction); /* +1 clockwise, -1 the other way */
void gadget_idle_gust(gadget_idle_t *idle, int direction); /* +1 to the right, -1 to the left */
/* A drop at a place of the pond's choosing: a ring, and everything near it scatters. */
void gadget_idle_drop(gadget_idle_t *idle);
void gadget_idle_pulse(gadget_idle_t *idle, int x, int y, int reach);
/* A finger: the swimmers come to it while it is down and scatter when it lifts. */
void gadget_idle_touch(gadget_idle_t *idle, bool down, int x, int y);

/* Takes the steps due at `now_ms` and returns how many. With `awake` false (the screen is dark)
   nothing moves, and nothing catches up afterwards. */
int gadget_idle_advance(gadget_idle_t *idle, uint64_t now_ms, bool awake);
void gadget_idle_step(gadget_idle_t *idle);

/* Unit vector for an angle, each part in 16.16. */
void gadget_idle_direction(uint16_t angle, gadget_fix_t *x, gadget_fix_t *y);
/* Length of a vector in 16.16. */
gadget_fix_t gadget_idle_length(gadget_fix_t x, gadget_fix_t y);

#endif
