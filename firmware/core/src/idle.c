#include "gadget/idle.h"

#include <string.h>

#include "gadget/protocol_gen.h"

#define QUARTER 16384
#define HALF 32768

typedef gadget_fix_t fix_t;

static const int16_t quarter_sine[65] = {
    0,     804,   1608,  2410,  3212,  4011,  4808,  5602,  6393,  7179,  7962,
    8739,  9512,  10278, 11039, 11793, 12539, 13279, 14010, 14732, 15446, 16151,
    16846, 17530, 18204, 18868, 19519, 20159, 20787, 21403, 22005, 22594, 23170,
    23731, 24279, 24811, 25329, 25832, 26319, 26790, 27245, 27683, 28105, 28510,
    28898, 29268, 29621, 29956, 30273, 30571, 30852, 31113, 31356, 31580, 31785,
    31971, 32137, 32285, 32412, 32521, 32609, 32678, 32728, 32757, 32767,
};

static fix_t mul(fix_t a, fix_t b) {
  return (fix_t)(((int64_t)a * b) >> 16);
}

static fix_t absf(fix_t value) {
  return value < 0 ? -value : value;
}

/* Sine in 16.16 for an angle where 65536 is a full turn. */
static fix_t sine(uint16_t angle) {
  uint32_t within = angle & (HALF - 1);
  if (within > QUARTER) within = HALF - within;
  uint32_t index = within >> 8, part = within & 255;
  int32_t low = quarter_sine[index], high = quarter_sine[index < 64 ? index + 1 : 64];
  int32_t value = (low + ((high - low) * (int32_t)part) / 256) * 2;
  return angle & HALF ? -value : value;
}

void gadget_idle_direction(uint16_t angle, fix_t *x, fix_t *y) {
  *x = sine((uint16_t)(angle + QUARTER));
  *y = sine(angle);
}

gadget_fix_t gadget_idle_length(fix_t x, fix_t y) {
  uint64_t square = (uint64_t)((int64_t)x * x) + (uint64_t)((int64_t)y * y);
  uint64_t root = 0, bit = (uint64_t)1 << 62;
  while (bit > square) bit >>= 2;
  while (bit != 0) {
    if (square >= root + bit) {
      square -= root + bit;
      root = (root >> 1) + bit;
    } else {
      root >>= 1;
    }
    bit >>= 2;
  }
  return (fix_t)root;
}

/* The angle of a vector, good to about a degree. */
static uint16_t angle_of(fix_t x, fix_t y) {
  fix_t ax = absf(x), ay = absf(y);
  if (ax == 0 && ay == 0) return 0;
  /* The ratio of the shorter side to the longer in 0..4096, then a curve fitted to arctan. */
  int32_t ratio = (int32_t)(((int64_t)(ax < ay ? ax : ay) << 12) / (ax < ay ? ay : ax));
  int32_t angle = (ratio * (8192 + ((2847 * (4096 - ratio)) >> 12))) >> 12;
  if (ay > ax) angle = QUARTER - angle;
  if (x < 0) angle = HALF - angle;
  if (y < 0) angle = -angle;
  return (uint16_t)angle;
}

static uint32_t mix(uint32_t value) {
  value ^= value >> 16;
  value *= 0x7FEB352Du;
  value ^= value >> 15;
  value *= 0x846CA68Bu;
  value ^= value >> 16;
  return value;
}

static uint32_t rnd(gadget_idle_t *idle) {
  uint32_t state = idle->rng;
  state ^= state << 13;
  state ^= state >> 17;
  state ^= state << 5;
  idle->rng = state;
  return state;
}

/* A value in 0..65535 that drifts smoothly as `at` grows; 256 of `at` is one new value. */
static int32_t drift(uint32_t seed, uint32_t at) {
  uint32_t knot = at >> 8, part = at & 255;
  int32_t from = (int32_t)(mix(seed + knot) & 0xFFFF);
  int32_t to = (int32_t)(mix(seed + knot + 1) & 0xFFFF);
  int32_t ease = (int32_t)(part * part * (768 - 2 * part)) >> 8; /* smoothstep, 0..65536 */
  return from + (int32_t)(((int64_t)(to - from) * ease) >> 16);
}

static bool restful_phase(uint8_t phase) {
  return phase == GADGET_PHASE_DONE || phase == GADGET_PHASE_FAILED;
}

static bool visible(const gadget_mote_t *mote) {
  return mote->state != GADGET_MOTE_ABSENT && mote->delay == 0;
}

static fix_t body(const gadget_idle_t *idle) {
  return GADGET_FIX(idle->radius);
}

/* How far a swimmer goes in a step when nothing hurries or slows it. */
static fix_t cruise(const gadget_idle_t *idle) {
  return (fix_t)(((int64_t)body(idle) * idle->calm) / (255 * 10));
}

void gadget_idle_init(gadget_idle_t *idle, uint16_t width, uint16_t height, bool round,
                      uint32_t seed) {
  uint16_t least = width < height ? width : height;
  memset(idle, 0, sizeof(*idle));
  idle->width = width;
  idle->height = height;
  idle->round = round;
  idle->radius = (uint16_t)(least / (round ? 30 : 26) + 1);
  idle->rng = seed != 0 ? seed : 0x9E3779B9u;
  idle->calm = 255;
  idle->box_x = (int16_t)(width / 2);
  idle->box_y = (int16_t)(height / 2);
  idle->box_w = (int16_t)(width / 4);
  idle->box_h = (int16_t)(height / 8);
  idle->floor_y = (int16_t)height;
  for (int i = 0; i < GADGET_IDLE_MOTES; i++) {
    idle->motes[i].follow = -1;
    idle->motes[i].spot = -1;
  }
}

void gadget_idle_set_box(gadget_idle_t *idle, int x, int y, int half_width, int half_height) {
  idle->box_x = (int16_t)x;
  idle->box_y = (int16_t)y;
  idle->box_w = (int16_t)half_width;
  idle->box_h = (int16_t)half_height;
}

void gadget_idle_set_floor(gadget_idle_t *idle, int y) {
  idle->floor_y = (int16_t)y;
}

void gadget_idle_set_calm(gadget_idle_t *idle, uint8_t calm) {
  idle->calm = calm < 64 ? 64 : calm;
}

static void add_ring(gadget_idle_t *idle, fix_t x, fix_t y, int reach, uint8_t life,
                     uint8_t phase) {
  gadget_ring_t *ring = &idle->rings[0];
  for (int i = 0; i < GADGET_IDLE_RINGS; i++) {
    if (idle->rings[i].life < ring->life) ring = &idle->rings[i];
  }
  ring->x = x;
  ring->y = y;
  ring->radius = body(idle) / 2;
  ring->grow = (GADGET_FIX(reach) - ring->radius) / life;
  ring->life = ring->life0 = life;
  ring->phase = phase;
}

static void add_sparks(gadget_idle_t *idle, const gadget_mote_t *mote, int count) {
  fix_t pace = body(idle) / 10;
  for (int i = 0; i < GADGET_IDLE_SPARKS && count > 0; i++) {
    gadget_spark_t *spark = &idle->sparks[i];
    fix_t x, y;
    if (spark->life > 0) continue;
    uint32_t roll = rnd(idle);
    gadget_idle_direction((uint16_t)roll, &x, &y);
    fix_t speed = pace * (int32_t)(5 + (roll >> 16) % 8);
    spark->x = mote->x;
    spark->y = mote->y;
    spark->vx = mul(x, speed);
    spark->vy = mul(y, speed) - pace * 3;
    spark->life = spark->life0 = (uint8_t)(16 + (roll >> 24) % 12);
    spark->phase = mote->phase;
    count--;
  }
}

/* Where the floor has room for a resting mote. Places fill from the middle outward. */
static void spot_position(const gadget_idle_t *idle, int spot, fix_t *x, fix_t *y) {
  int radius = idle->radius;
  int pitch = radius * 5 / 2;
  if (idle->round) {
    int rim = idle->width / 2 - radius - 3;
    /* A third of a turn across the bottom, in as many rows as it takes. */
    int per_row = (rim * 2) / pitch;
    if (per_row < 1) per_row = 1;
    int row = spot / per_row, place = spot % per_row;
    int along = ((place + 1) / 2) * (place % 2 != 0 ? 1 : -1);
    int reach = rim - row * (radius * 9 / 4);
    if (reach < radius) reach = radius;
    fix_t ux, uy;
    gadget_idle_direction((uint16_t)(QUARTER + along * (pitch * 10430 / reach)), &ux, &uy);
    *x = GADGET_FIX(idle->width / 2) + ux * reach;
    *y = GADGET_FIX(idle->height / 2) + uy * reach;
    return;
  }
  int per_row = (idle->width - radius * 2) / pitch;
  if (per_row < 1) per_row = 1;
  int row = spot / per_row, place = spot % per_row;
  int along = ((place + 1) / 2) * (place % 2 != 0 ? 1 : -1);
  *x = GADGET_FIX(idle->width / 2 + along * pitch + (row % 2 != 0 ? pitch / 2 : 0));
  *y = GADGET_FIX(idle->floor_y - radius - row * (radius * 9 / 4));
}

static int8_t take_spot(const gadget_idle_t *idle, int slot) {
  for (int8_t spot = 0; spot < GADGET_IDLE_MOTES; spot++) {
    bool taken = false;
    for (int i = 0; i < GADGET_IDLE_MOTES; i++) {
      taken = taken || (i != slot && idle->motes[i].state != GADGET_MOTE_ABSENT &&
                        idle->motes[i].spot == spot);
    }
    if (!taken) return spot;
  }
  return 0;
}

static void spawn(gadget_idle_t *idle, gadget_mote_t *mote, uint8_t phase, uint32_t id_hash,
                  uint32_t activity) {
  uint32_t roll = rnd(idle);
  uint32_t character = mix(id_hash ^ idle->rng);
  fix_t radius = body(idle);
  int waiting = 0;
  for (int i = 0; i < GADGET_IDLE_MOTES; i++) {
    if (idle->motes[i].state == GADGET_MOTE_ARRIVING) waiting++;
  }
  memset(mote, 0, sizeof(*mote));
  mote->state = GADGET_MOTE_ARRIVING;
  mote->phase = phase;
  mote->id_hash = id_hash;
  mote->activity = activity;
  mote->seed = character;
  mote->pace = (uint8_t)character;
  mote->turn = (uint8_t)(character >> 8);
  mote->social = (uint8_t)(character >> 16);
  mote->follow = -1;
  mote->spot = -1;
  mote->delay = (uint16_t)(waiting * 6);
  if (idle->round) {
    fix_t ux, uy;
    int rim = idle->width / 2 - idle->radius - 1;
    gadget_idle_direction((uint16_t)roll, &ux, &uy);
    mote->x = GADGET_FIX(idle->width / 2) + ux * rim;
    mote->y = GADGET_FIX(idle->height / 2) + uy * rim;
    mote->heading = (uint16_t)(roll + HALF);
  } else if ((roll & 3) == 0) {
    mote->x = radius + (fix_t)((roll >> 8) % (uint32_t)(GADGET_FIX(idle->width) - 2 * radius));
    mote->y = radius;
    mote->heading = QUARTER;
  } else {
    bool left = (roll & 4) != 0;
    int span = idle->floor_y - idle->radius * 4;
    mote->x = left ? radius : GADGET_FIX(idle->width) - radius;
    mote->y = radius + GADGET_FIX((int)((roll >> 8) % (uint32_t)(span > 1 ? span : 1)));
    mote->heading = left ? 0 : HALF;
  }
  mote->heading = (uint16_t)(mote->heading + (int32_t)((roll >> 12) % 8192) - 4096);
  for (int i = 0; i < GADGET_IDLE_TAIL; i++) {
    mote->tail_x[i] = mote->x;
    mote->tail_y[i] = mote->y;
  }
}

void gadget_idle_thread(gadget_idle_t *idle, int slot, bool present, uint8_t phase,
                        uint32_t id_hash, uint32_t activity) {
  if (slot < 0 || slot >= GADGET_IDLE_MOTES) return;
  gadget_mote_t *mote = &idle->motes[slot];
  bool here = mote->state == GADGET_MOTE_ARRIVING || mote->state == GADGET_MOTE_ALIVE;
  if (!present) {
    if (here) mote->state = GADGET_MOTE_LEAVING;
    return;
  }
  if (!here || mote->id_hash != id_hash) {
    spawn(idle, mote, phase, id_hash, activity);
    return;
  }
  if (mote->phase != phase) {
    bool was_restful = restful_phase(mote->phase);
    mote->phase = phase;
    mote->excite = 255;
    mote->awake = 0;
    if (!restful_phase(phase)) mote->spot = -1;
    if (mote->delay == 0) {
      if (phase == GADGET_PHASE_DONE) add_sparks(idle, mote, 8);
      add_ring(idle, mote->x, mote->y, idle->radius * (was_restful ? 3 : 5), 16, phase);
    }
  } else if (mote->activity != activity) {
    /* The thread said something new: its mote darts off somewhere else. */
    mote->excite = 200;
    mote->heading = (uint16_t)(mote->heading + (rnd(idle) % HALF) - QUARTER);
    if (mote->delay == 0) add_ring(idle, mote->x, mote->y, idle->radius * 3, 12, phase);
  }
  mote->activity = activity;
}

void gadget_idle_stir(gadget_idle_t *idle, int direction) {
  idle->swirl += direction * 1800;
  if (idle->swirl > 5400) idle->swirl = 5400;
  if (idle->swirl < -5400) idle->swirl = -5400;
  for (int i = 0; i < GADGET_IDLE_MOTES; i++) {
    gadget_mote_t *mote = &idle->motes[i];
    if (visible(mote) && restful_phase(mote->phase) && mote->awake < 60) {
      mote->awake = (uint16_t)(60 + rnd(idle) % 90);
    }
  }
}

void gadget_idle_gust(gadget_idle_t *idle, int direction) {
  idle->gust_x += direction * cruise(idle) * 6;
  idle->gust_y -= cruise(idle) * (int32_t)(rnd(idle) % 3);
}

void gadget_idle_pulse(gadget_idle_t *idle, int x, int y, int reach) {
  fix_t px = GADGET_FIX(x), py = GADGET_FIX(y), range = GADGET_FIX(reach);
  fix_t push = body(idle) * 6 / 10;
  for (int i = 0; i < GADGET_IDLE_MOTES; i++) {
    gadget_mote_t *mote = &idle->motes[i];
    if (!visible(mote)) continue;
    fix_t ox = mote->x - px, oy = mote->y - py;
    fix_t distance = gadget_idle_length(ox, oy);
    if (distance >= range) continue;
    fix_t share = (fix_t)(((int64_t)(range - distance) << 16) / range);
    if (distance < 256) {
      gadget_idle_direction((uint16_t)rnd(idle), &ox, &oy);
      distance = GADGET_FIX(1);
    }
    mote->vx += (fix_t)(((int64_t)ox * mul(push, share)) / distance);
    mote->vy += (fix_t)(((int64_t)oy * mul(push, share)) / distance);
    if (mote->excite < 140) mote->excite = 140;
    if (restful_phase(mote->phase)) mote->awake = (uint16_t)(75 + rnd(idle) % 100);
  }
  add_ring(idle, px, py, reach, 20, GADGET_IDLE_PLAIN);
}

void gadget_idle_drop(gadget_idle_t *idle) {
  int radius = idle->radius;
  /* Near a swimmer when there is one, so a tap is never wasted on empty water. */
  int near = -1, seen = 0;
  for (int i = 0; i < GADGET_IDLE_MOTES; i++) {
    if (visible(&idle->motes[i]) && rnd(idle) % (uint32_t)++seen == 0) near = i;
  }
  int x, y;
  if (near >= 0) {
    x = GADGET_FIX_INT(idle->motes[near].x) + (int)(rnd(idle) % (uint32_t)(radius * 6)) -
        radius * 3;
    y = GADGET_FIX_INT(idle->motes[near].y) + (int)(rnd(idle) % (uint32_t)(radius * 6)) -
        radius * 3;
  } else {
    x = (int)(rnd(idle) % idle->width);
    y = (int)(rnd(idle) % idle->height);
  }
  gadget_idle_pulse(idle, x, y, radius * 8);
}

void gadget_idle_touch(gadget_idle_t *idle, bool down, int x, int y) {
  if (!down && idle->touching) {
    gadget_idle_pulse(idle, GADGET_FIX_INT(idle->touch_x), GADGET_FIX_INT(idle->touch_y),
                      idle->radius * 6);
  }
  idle->touching = down;
  idle->touch_x = GADGET_FIX(x);
  idle->touch_y = GADGET_FIX(y);
}

/* Turns `heading` a share of the way to `target`, the short way round. */
static uint16_t turn_to(uint16_t heading, uint16_t target, int share) {
  int16_t delta = (int16_t)(target - heading);
  return (uint16_t)(heading + delta / share);
}

static void keep_in_pond(const gadget_idle_t *idle, gadget_mote_t *mote) {
  fix_t radius = body(idle);
  if (idle->round) {
    fix_t cx = GADGET_FIX(idle->width / 2), cy = GADGET_FIX(idle->height / 2);
    fix_t reach = GADGET_FIX(idle->width / 2 - 1) - radius;
    fix_t ox = mote->x - cx, oy = mote->y - cy;
    fix_t distance = gadget_idle_length(ox, oy);
    if (distance <= reach) return;
    mote->x = cx + (fix_t)(((int64_t)ox * reach) / distance);
    mote->y = cy + (fix_t)(((int64_t)oy * reach) / distance);
    /* Off the rim like a ball off a cushion. */
    uint16_t outward = angle_of(ox, oy);
    mote->heading = (uint16_t)(2 * (outward + QUARTER) - mote->heading);
    fix_t along = (fix_t)(((int64_t)mote->vx * ox + (int64_t)mote->vy * oy) / distance);
    if (along > 0) {
      mote->vx -= (fix_t)(((int64_t)ox * along) / distance);
      mote->vy -= (fix_t)(((int64_t)oy * along) / distance);
    }
    return;
  }
  fix_t right = GADGET_FIX(idle->width) - radius, bottom = GADGET_FIX(idle->floor_y) - radius;
  if (mote->x < radius || mote->x > right) {
    mote->x = mote->x < radius ? radius : right;
    mote->heading = (uint16_t)(HALF - mote->heading);
    mote->vx = -mote->vx / 2;
  }
  if (mote->y < radius || mote->y > bottom) {
    mote->y = mote->y < radius ? radius : bottom;
    mote->heading = (uint16_t)(0 - mote->heading);
    mote->vy = -mote->vy / 2;
  }
}

/* The numerals are solid: nothing ends a step inside them, and a swimmer coming near turns to
   run along the nearest edge instead of into it. */
static void keep_off_numerals(const gadget_idle_t *idle, gadget_mote_t *mote, bool steer) {
  fix_t radius = body(idle);
  fix_t half_w = GADGET_FIX(idle->box_w + 1) + radius, half_h = GADGET_FIX(idle->box_h + 1) + radius;
  fix_t qx = mote->x - GADGET_FIX(idle->box_x), qy = mote->y - GADGET_FIX(idle->box_y);
  fix_t over_x = half_w - absf(qx), over_y = half_h - absf(qy);
  if (over_x > 0 && over_y > 0) {
    if (over_x < over_y) {
      mote->x += qx < 0 ? -over_x : over_x;
      if ((mote->vx < 0) != (qx < 0)) mote->vx = 0;
      mote->heading = (uint16_t)(HALF - mote->heading);
    } else {
      mote->y += qy < 0 ? -over_y : over_y;
      if ((mote->vy < 0) != (qy < 0)) mote->vy = 0;
      mote->heading = (uint16_t)(0 - mote->heading);
    }
    return;
  }
  fix_t band = radius * 5 / 2;
  if (!steer || over_x <= -band || over_y <= -band) return;
  fix_t ux, uy;
  gadget_idle_direction(mote->heading, &ux, &uy);
  if (over_y > 0 || (over_x <= 0 && over_x > over_y)) {
    /* Beside it: run up or down, whichever it was already tending to. */
    if ((ux < 0) != (qx < 0)) mote->heading = turn_to(mote->heading, uy < 0 ? 3 * QUARTER : QUARTER, 5);
  } else if ((uy < 0) != (qy < 0)) {
    mote->heading = turn_to(mote->heading, ux < 0 ? HALF : 0, 5);
  }
}

/* A mote on its way down goes round the numerals, not at them. */
static void route_to_rest(const gadget_idle_t *idle, const gadget_mote_t *mote, fix_t *tx,
                          fix_t *ty) {
  fix_t radius = body(idle);
  fix_t half_w = GADGET_FIX(idle->box_w + 2) + radius, half_h = GADGET_FIX(idle->box_h + 2) + radius;
  fix_t box_x = GADGET_FIX(idle->box_x), box_y = GADGET_FIX(idle->box_y);
  bool above = mote->y < box_y + half_h, target_below = *ty > box_y + half_h;
  if (!above || !target_below) return;
  if (absf(mote->x - box_x) < half_w + radius / 2) {
    *tx = mote->x < box_x ? box_x - half_w - radius : box_x + half_w + radius;
    *ty = mote->y + radius;
  } else {
    *tx = mote->x;
    *ty = box_y + half_h + radius;
  }
}

static void step_mote(gadget_idle_t *idle, int slot) {
  gadget_mote_t *mote = &idle->motes[slot];
  fix_t radius = body(idle), pace = cruise(idle);
  fix_t want_x = 0, want_y = 0;
  if (mote->state == GADGET_MOTE_ABSENT) return;
  if (mote->delay > 0) {
    mote->delay--;
    return;
  }
  if (mote->state == GADGET_MOTE_ARRIVING) {
    mote->grow = (uint8_t)(mote->grow > 235 ? 255 : mote->grow + 20);
    if (mote->grow == 255) mote->state = GADGET_MOTE_ALIVE;
  } else if (mote->state == GADGET_MOTE_LEAVING) {
    if (mote->grow <= 24) {
      mote->state = GADGET_MOTE_ABSENT;
      mote->spot = -1;
      return;
    }
    mote->grow = (uint8_t)(mote->grow - 24);
  }
  mote->excite = (uint8_t)(mote->excite > 2 ? mote->excite - 2 : 0);
  if (mote->blink > 0) {
    mote->blink--;
  } else if (rnd(idle) % 160 == 0) {
    mote->blink = 4;
  }
  if (mote->awake > 0) mote->awake--;

  bool restful = restful_phase(mote->phase) && mote->awake == 0;
  mote->resting = false;
  if (restful) {
    fix_t tx, ty;
    if (mote->spot < 0) mote->spot = take_spot(idle, slot);
    spot_position(idle, mote->spot, &tx, &ty);
    fix_t home = gadget_idle_length(tx - mote->x, ty - mote->y);
    mote->resting = home < radius / 2;
    if (!mote->resting) route_to_rest(idle, mote, &tx, &ty);
    fix_t ox = tx - mote->x, oy = ty - mote->y;
    fix_t distance = gadget_idle_length(ox, oy);
    if (distance > 64) {
      fix_t speed = distance / 8 < pace * 12 / 10 ? distance / 8 : pace * 12 / 10;
      want_x = (fix_t)(((int64_t)ox * speed) / distance);
      want_y = (fix_t)(((int64_t)oy * speed) / distance);
      if (!mote->resting) mote->heading = turn_to(mote->heading, angle_of(ox, oy), 4);
    }
    /* A failed thread does not sleep easily. */
    if (mote->resting && mote->phase == GADGET_PHASE_FAILED && rnd(idle) % 45 == 0) {
      mote->vx += (fix_t)(rnd(idle) % (uint32_t)(radius / 2)) - radius / 4;
    }
  } else {
    fix_t ux, uy;
    int32_t lean = drift(mote->seed, idle->tick * (uint32_t)(10 + mote->turn / 8)) - HALF;
    mote->heading = (uint16_t)(mote->heading + lean / 26);
    fix_t speed = (fix_t)(((int64_t)pace * (150 + mote->pace)) / 256);
    speed += (fix_t)(((int64_t)speed * mote->excite) / 110);
    if (mote->follow >= 0) {
      const gadget_mote_t *other = &idle->motes[mote->follow];
      bool gone = !visible(other) || other->state == GADGET_MOTE_LEAVING || other->resting;
      if (gone || mote->follow_steps == 0) {
        mote->follow = -1;
      } else {
        fix_t ox = other->x - mote->x, oy = other->y - mote->y;
        mote->follow_steps--;
        if (gadget_idle_length(ox, oy) > radius * 3) {
          mote->heading = turn_to(mote->heading, angle_of(ox, oy), 6);
          speed += speed / 4;
        }
      }
    } else if (rnd(idle) % 90000 < mote->social) {
      int other = (int)(rnd(idle) % GADGET_IDLE_MOTES);
      if (other != slot && visible(&idle->motes[other]) && !idle->motes[other].resting) {
        mote->follow = (int8_t)other;
        mote->follow_steps = (uint16_t)(40 + rnd(idle) % 90);
      }
    } else {
      /* Each has somewhere it means to be, and that place wanders too, so they spread out over
         the pond and no lap is like the last. */
      fix_t ox = GADGET_FIX(idle->width / 2) - mote->x, oy = GADGET_FIX(idle->height / 2) - mote->y;
      uint32_t when = idle->tick * (uint32_t)(2 + mote->pace % 3);
      int32_t span = idle->round ? 7 : 10;
      ox += (drift(mote->seed + 77, when) - HALF) * ((idle->width / 2 - idle->radius) * span / 10);
      oy += (drift(mote->seed + 191, when) - HALF) * ((idle->height / 2 - idle->radius) * span / 10);
      if (gadget_idle_length(ox, oy) > radius * 4) {
        mote->heading = turn_to(mote->heading, angle_of(ox, oy), 28);
      }
    }
    if (idle->touching) {
      fix_t ox = idle->touch_x - mote->x, oy = idle->touch_y - mote->y;
      if (gadget_idle_length(ox, oy) > radius * 2) {
        mote->heading = turn_to(mote->heading, angle_of(ox, oy), 3);
        speed += speed / 2;
      }
    }
    keep_off_numerals(idle, mote, true);
    gadget_idle_direction(mote->heading, &ux, &uy);
    want_x = mul(ux, speed);
    want_y = mul(uy, speed);
  }
  mote->vx += (want_x - mote->vx) / 8;
  mote->vy += (want_y - mote->vy) / 8;
  fix_t from_x = mote->x, from_y = mote->y;

  if (!mote->resting) {
    /* The water itself turns, slowly and never the same way for long, and faster when stirred. */
    fix_t rx = mote->x - GADGET_FIX(idle->width / 2), ry = mote->y - GADGET_FIX(idle->height / 2);
    int32_t current = (drift(idle->rng ^ 0xA5A5u, idle->tick) - HALF) / 220;
    current = idle->swirl + (int32_t)(((int64_t)current * idle->calm) / 255);
    if (restful) current = idle->swirl / 2;
    mote->x += -mul(ry, current) + idle->gust_x;
    mote->y += mul(rx, current) + idle->gust_y;
  } else if (idle->touching &&
             gadget_idle_length(idle->touch_x - mote->x, idle->touch_y - mote->y) < radius * 5) {
    mote->awake = (uint16_t)(60 + rnd(idle) % 80);
  }
  mote->x += mote->vx;
  mote->y += mote->vy;
  keep_in_pond(idle, mote);
  keep_off_numerals(idle, mote, false);

  /* A swimmer that is getting nowhere (wedged in a corner, say) picks a new way out. */
  if (!restful && gadget_idle_length(mote->x - from_x, mote->y - from_y) < pace / 4) {
    if (++mote->stuck > 20) {
      mote->stuck = 0;
      mote->excite = 160;
      mote->heading = (uint16_t)(angle_of(GADGET_FIX(idle->width / 2) - mote->x,
                                          GADGET_FIX(idle->height / 2) - mote->y) +
                                 rnd(idle) % QUARTER - QUARTER / 2);
    }
  } else {
    mote->stuck = 0;
  }

  /* The tail is towed: each piece is pulled along by the one ahead, so it bends through turns. */
  fix_t ahead_x = mote->x, ahead_y = mote->y;
  for (int i = 0; i < GADGET_IDLE_TAIL; i++) {
    fix_t slack = i == 0 ? radius : radius * 3 / 4;
    fix_t ox = mote->tail_x[i] - ahead_x, oy = mote->tail_y[i] - ahead_y;
    fix_t distance = gadget_idle_length(ox, oy);
    if (distance > slack) {
      mote->tail_x[i] = ahead_x + (fix_t)(((int64_t)ox * slack) / distance);
      mote->tail_y[i] = ahead_y + (fix_t)(((int64_t)oy * slack) / distance);
    }
    ahead_x = mote->tail_x[i];
    ahead_y = mote->tail_y[i];
  }
}

/* Swimmers give each other room. */
static void separate(gadget_idle_t *idle) {
  fix_t room = body(idle) * 27 / 10;
  for (int i = 0; i < GADGET_IDLE_MOTES; i++) {
    gadget_mote_t *one = &idle->motes[i];
    if (!visible(one)) continue;
    for (int j = i + 1; j < GADGET_IDLE_MOTES; j++) {
      gadget_mote_t *two = &idle->motes[j];
      if (!visible(two) || (one->resting && two->resting)) continue;
      /* One on its way to bed has the right of way over one out swimming. */
      bool one_yields = !one->resting && !(restful_phase(one->phase) && one->awake == 0 &&
                                           !restful_phase(two->phase));
      bool two_yields = !two->resting && !(restful_phase(two->phase) && two->awake == 0 &&
                                           !restful_phase(one->phase));
      fix_t ox = two->x - one->x, oy = two->y - one->y;
      if (absf(ox) >= room || absf(oy) >= room) continue;
      fix_t distance = gadget_idle_length(ox, oy);
      if (distance >= room) continue;
      if (distance < 256) {
        gadget_idle_direction((uint16_t)(mix((uint32_t)(i * 31 + j) + idle->tick)), &ox, &oy);
        distance = GADGET_FIX(1);
      }
      fix_t push = (room - distance) / (one_yields && two_yields ? 6 : 3);
      fix_t px = (fix_t)(((int64_t)ox * push) / distance);
      fix_t py = (fix_t)(((int64_t)oy * push) / distance);
      if (one_yields) {
        one->x -= px;
        one->y -= py;
      }
      if (two_yields) {
        two->x += px;
        two->y += py;
      }
    }
  }
  for (int i = 0; i < GADGET_IDLE_MOTES; i++) {
    gadget_mote_t *mote = &idle->motes[i];
    if (!visible(mote) || mote->resting) continue;
    keep_in_pond(idle, mote);
    keep_off_numerals(idle, mote, false);
  }
}

/* Now and then something happens that nobody asked for. */
static void happen(gadget_idle_t *idle) {
  uint32_t roll = rnd(idle);
  gadget_mote_t *mote = &idle->motes[(roll >> 8) % GADGET_IDLE_MOTES];
  if (!visible(mote) || mote->state != GADGET_MOTE_ALIVE) return;
  if (roll % 700 == 0 && !restful_phase(mote->phase)) {
    mote->excite = 220;
    mote->heading = (uint16_t)(mote->heading + (roll >> 12));
  } else if (roll % 2200 == 1 && mote->resting) {
    /* A sleeper gets up for a turn about the pond. */
    mote->awake = (uint16_t)(120 + (roll >> 16) % 150);
  }
}

void gadget_idle_step(gadget_idle_t *idle) {
  fix_t drag = body(idle) / 80;
  idle->tick++;
  for (int i = 0; i < GADGET_IDLE_MOTES; i++) step_mote(idle, i);
  separate(idle);
  happen(idle);
  idle->swirl -= idle->swirl / 24;
  if (idle->swirl > -24 && idle->swirl < 24) idle->swirl = 0;
  idle->gust_x -= idle->gust_x / 10;
  idle->gust_y -= idle->gust_y / 10;
  if (absf(idle->gust_x) < 64) idle->gust_x = 0;
  if (absf(idle->gust_y) < 64) idle->gust_y = 0;
  for (int i = 0; i < GADGET_IDLE_SPARKS; i++) {
    gadget_spark_t *spark = &idle->sparks[i];
    if (spark->life == 0) continue;
    spark->life--;
    spark->x += spark->vx;
    spark->y += spark->vy;
    spark->vx -= spark->vx / 10;
    spark->vy += drag - spark->vy / 10;
  }
  for (int i = 0; i < GADGET_IDLE_RINGS; i++) {
    gadget_ring_t *ring = &idle->rings[i];
    if (ring->life == 0) continue;
    ring->life--;
    ring->radius += ring->grow;
  }
}

int gadget_idle_advance(gadget_idle_t *idle, uint64_t now_ms, bool awake) {
  int steps = 0;
  if (!awake) {
    idle->running = false;
    return 0;
  }
  if (!idle->running || now_ms < idle->last_ms) idle->last_ms = now_ms;
  idle->running = true;
  /* A stall is not made up for: four steps at most, then the clock is let go. */
  while (now_ms - idle->last_ms >= GADGET_IDLE_STEP_MS && steps < 4) {
    idle->last_ms += GADGET_IDLE_STEP_MS;
    gadget_idle_step(idle);
    steps++;
  }
  if (now_ms - idle->last_ms >= GADGET_IDLE_STEP_MS) idle->last_ms = now_ms;
  return steps;
}
