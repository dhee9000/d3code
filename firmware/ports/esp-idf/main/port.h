#ifndef GADGET_PORT_H
#define GADGET_PORT_H

#include "esp_lcd_types.h"
#include "gadget/app.h"

/* LVGL draws into two strips this tall, which the SPI driver sends by DMA. They come from
   internal RAM on every board: this ESP-IDF cannot send from PSRAM without copying, so PSRAM
   takes the rest of the heap instead and leaves room here for taller strips. */
#ifndef GADGET_LCD_BUFFER_LINES
#define GADGET_LCD_BUFFER_LINES (GADGET_BOARD_DISPLAY_H / 10)
#endif
#define PORT_DRAW_BUFFER_PIXELS (GADGET_BOARD_DISPLAY_W * GADGET_LCD_BUFFER_LINES)

#ifndef GADGET_LCD_MIRROR_X
#define GADGET_LCD_MIRROR_X 0
#endif
#ifndef GADGET_LCD_MIRROR_Y
#define GADGET_LCD_MIRROR_Y 0
#endif
/* How the panel is mounted on the board as built: these three make its picture upright with no
   rotation set. The owner's rotation is worked out on top of them. */
#ifndef GADGET_LCD_SWAP_XY
#define GADGET_LCD_SWAP_XY 0
#endif
/* Whether the picture can be turned in quarter turns: the plain SPI panels can, through the
   controller's own scan direction. A board says 0 to pin it. */
#ifndef GADGET_LCD_ROTATES
#ifdef GADGET_PIN_LCD_DC
#define GADGET_LCD_ROTATES 1
#else
#define GADGET_LCD_ROTATES 0
#endif
#endif
#ifndef GADGET_LCD_EVEN_AREAS
#define GADGET_LCD_EVEN_AREAS 0
#endif

extern const gadget_board_t port_board;
extern const gadget_clock_hal_t port_clock;
extern const gadget_storage_hal_t port_storage;
extern const gadget_transport_hal_t port_transport;
extern const gadget_display_hal_t port_display;
extern const gadget_led_hal_t port_led;
extern const gadget_haptic_hal_t port_haptic;
extern const gadget_buzzer_hal_t port_buzzer;
extern const gadget_power_hal_t port_power;
extern const gadget_input_source_t port_buttons;
extern const gadget_input_source_t port_encoder;

void storage_start(void);
void storage_erase(void);
void led_start(void);
void haptic_start(void);
void buzzer_start(void);
/* Both read the board as built for what is wired where, and feed the app's controls, which know
   what each press means now. Call after the app is up. */
void buttons_start(const gadget_board_t *built, gadget_controls_t *controls);
void encoder_start(gadget_controls_t *controls);
void transport_start(void);

/* Starts LVGL on the board's panel with the backlight off, so the first frame is never noise. */
void display_start(void);
bool display_asleep(void);
/* Quarter turns clockwise the picture is turned by, for touch to follow. */
uint8_t display_rotation(void);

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

/* One file in panels/ per controller: brings the panel up, showing nothing. */
typedef struct {
  esp_lcd_panel_io_handle_t io;
  esp_lcd_panel_handle_t panel;
} board_display_t;

void board_display_init(board_display_t *out);
/* For a panel with no backlight pin. */
void board_display_brightness(const board_display_t *display, uint8_t percent);
/* For the panels on a plain SPI bus with a D/C line: the bus and its panel IO, then reset,
   init and the board's inversion, offset and mirroring. */
void display_spi_io(board_display_t *out);
void display_panel_start(const board_display_t *display);

/* The shared I2C bus, for touch, power and expander chips. Calls fail quietly: a chip that is
   asleep or absent is an answer, not an error. */
typedef struct i2c_master_dev_t *port_i2c_t;
void i2c_start(void);
port_i2c_t i2c_device(uint8_t address);
bool i2c_write(port_i2c_t device, const uint8_t *data, size_t length);
bool i2c_receive(port_i2c_t device, uint8_t *out, size_t length);
/* Writes `out_length` bytes, then reads after a repeated start. */
bool i2c_read(port_i2c_t device, const uint8_t *out, size_t out_length, uint8_t *in,
              size_t in_length);

/* One file in touch/ per controller. A read is true with a finger down, in the controller's own
   coordinates; touch.c turns them to the screen's and feeds LVGL. */
void board_touch_init(void);
bool board_touch_read(uint16_t *x, uint16_t *y);
/* A touch on a dark screen wakes it and does nothing else. */
void touch_start(gadget_input_queue_t *queue);

/* One file in power/ per way of knowing the battery. */
void board_power_start(void);

/* A button on the I2C expander is numbered from here in the board's control table. */
#define GADGET_CONTROL_EXPANDER(bit) (64 + (bit))
void expander_start(void);
bool expander_level(uint8_t bit);

#endif
