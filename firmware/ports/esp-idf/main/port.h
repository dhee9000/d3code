#ifndef GADGET_PORT_H
#define GADGET_PORT_H

#include "esp_lcd_types.h"
#include "gadget/app.h"

/* Two of these are allocated, so a board with no PSRAM never holds a whole frame. */
#define PORT_DRAW_BUFFER_PIXELS (GADGET_BOARD_DISPLAY_W * GADGET_BOARD_DISPLAY_H / 10)

extern const gadget_board_t port_board;
extern const gadget_clock_hal_t port_clock;
extern const gadget_storage_hal_t port_storage;
extern const gadget_transport_hal_t port_transport;
extern const gadget_display_hal_t port_display;
extern const gadget_led_hal_t port_led;
extern const gadget_haptic_hal_t port_haptic;
extern const gadget_input_source_t port_buttons;

void storage_start(void);
void storage_erase(void);
void led_start(void);
void haptic_start(void);
void buttons_start(const gadget_board_t *board);
void transport_start(void);

/* Starts LVGL on the board's panel with the backlight off, so the first frame is never noise. */
void display_start(void);
bool display_asleep(void);

void wifi_start(void);
bool wifi_configured(void);
bool wifi_connected(void);
/* Stores the network and joins it. An empty password is an open network. */
bool wifi_set(const char *ssid, const char *password);
void wifi_forget(void);
/* False with no address yet. */
bool wifi_address(char *out, size_t cap);
int wifi_rssi(void);

void power_start(void);
void power_poll(void);

/* Answers any setup command waiting on the serial console. */
void setup_poll(gadget_app_t *app);

/* Board support, one file per kind of panel in boards/: brings the panel up, showing nothing. */
typedef struct {
  esp_lcd_panel_io_handle_t io;
  esp_lcd_panel_handle_t panel;
} board_display_t;

void board_display_init(board_display_t *out);

#endif
