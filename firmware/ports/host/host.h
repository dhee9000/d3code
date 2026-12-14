#ifndef GADGET_HOST_H
#define GADGET_HOST_H

#include "gadget/app.h"

/* The simulator's physical controls: keyboard keys, numbered for the board files. */
enum {
  HOST_KEY_UP,
  HOST_KEY_DOWN,
  HOST_KEY_LEFT,
  HOST_KEY_RIGHT,
  HOST_KEY_ENTER,
  HOST_KEY_BACK,
  HOST_KEY_SPACE,
  HOST_KEY_A,
  HOST_KEY_D,
  HOST_KEY_S,
  HOST_KEY_COUNT
};

typedef struct {
  bool virtual_time;
  uint64_t virtual_ms;
  uint8_t led[3];
  uint8_t haptic;
  uint8_t brightness;
  bool asleep;
  int battery;
  bool external;
} host_state_t;

extern host_state_t host;

extern const gadget_board_t host_board_tall;
extern const gadget_board_t host_board_one_button;
extern const gadget_board_t host_board_tall_touch;
extern const gadget_board_t host_board_wide;
extern const gadget_board_t host_board_round;
extern const gadget_board_t host_board_round_240;

uint64_t host_now_ms(void);
uint32_t host_random(void);
void host_log(const char *format, ...);
/* An empty path keeps the values in memory only. */
void host_storage_open(const char *path);

extern const gadget_clock_hal_t host_clock;
extern const gadget_storage_hal_t host_storage;
extern const gadget_display_hal_t host_display;
extern const gadget_led_hal_t host_led;
extern const gadget_haptic_hal_t host_haptic;
extern const gadget_buzzer_hal_t host_buzzer;
extern const gadget_audio_out_hal_t host_audio_out;
extern const gadget_power_hal_t host_power;

extern const gadget_transport_hal_t host_transport;

/* A server that lives in the process: it answers with the fixture frames and a few more. */
extern const gadget_transport_hal_t demo_transport;
bool demo_load(const char *fixtures_path);
/* "drop", "restore", "revoke" or "version", and what moves the idle face: "calm", "finish",
   "fail", "busy", "new" and "leave". */
bool demo_command(const char *verb);

bool screen_open(const gadget_board_t *board, bool headless);
/* Shows the picture as the owner would hold the gadget to read it: a panel turned a quarter
   swaps its width and height. Half a turn looks the same here. */
void screen_rotate(uint8_t quarter_turns);
/* Handles window events. False once the window is closed. */
bool screen_pump(gadget_controls_t *controls, gadget_input_queue_t *queue);
/* A finger for the script, where the window has the mouse. */
void screen_touch(int x, int y, bool down);
void screen_present(void);
bool screen_save_bmp(const char *path);
void screen_close(void);

#endif
