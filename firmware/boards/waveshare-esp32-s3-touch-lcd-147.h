/* Waveshare ESP32-S3-Touch-LCD-1.47: ESP32-S3R8 (16 MB flash, 8 MB octal PSRAM), a 172x320 JD9853
   with AXS5106L touch, a battery sensed through a divider, and BOOT as its only button.
   Pins are from the vendor's demo (github.com/waveshareteam/ESP32-S3-Touch-LCD-1.47). */
#define GADGET_BOARD_NAME "waveshare-esp32-s3-touch-lcd-147"

#define GADGET_BOARD_DISPLAY 1
#define GADGET_BOARD_DISPLAY_W 172
#define GADGET_BOARD_DISPLAY_H 320
#define GADGET_BOARD_DISPLAY_ROUND 0
#define GADGET_BOARD_DISPLAY_COLOR 1
#define GADGET_BOARD_DISPLAY_TOUCH 1
#define GADGET_BOARD_LAYOUT TALL
#define GADGET_BOARD_ROWS 8

#define GADGET_BOARD_LED 0
#define GADGET_BOARD_HAPTIC 0
#define GADGET_BOARD_MIC 0
#define GADGET_BOARD_SPEAKER 0
#define GADGET_BOARD_BATTERY 1

#define GADGET_PIN_LCD_MOSI 39
#define GADGET_PIN_LCD_SCLK 38
#define GADGET_PIN_LCD_CS 21
#define GADGET_PIN_LCD_DC 45
#define GADGET_PIN_LCD_RST 40
#define GADGET_PIN_BACKLIGHT 46
#define GADGET_BACKLIGHT_ACTIVE_HIGH 1
#define GADGET_LCD_SPI_HZ (40 * 1000 * 1000)
/* Not yet confirmed on hardware. The glass is 172 of the controller's 240 columns: the vendor's
   Arduino code offsets by 34, while its ESP-IDF demo sets none. A picture shifted sideways wants
   0 here; a negative one wants INVERT flipped, and red swapped with blue wants BGR flipped. */
#define GADGET_LCD_OFFSET_X 34
#define GADGET_LCD_OFFSET_Y 0
#define GADGET_LCD_INVERT 1
#define GADGET_LCD_BGR 0
/* Two strips of 172 x 64 x 2 = 22 KB each, in internal RAM for DMA. */
#define GADGET_LCD_BUFFER_LINES 64

#define GADGET_PIN_I2C_SDA 42
#define GADGET_PIN_I2C_SCL 41
#define GADGET_PIN_TOUCH_INT 48
#define GADGET_PIN_TOUCH_RST 47
#define GADGET_TOUCH_SWAP_XY 0
#define GADGET_TOUCH_MIRROR_X 1
#define GADGET_TOUCH_MIRROR_Y 0

/* GPIO12 is ADC1 channel 11 on the ESP32-S3 and reads a third of the battery's voltage. There
   is no charger status line: on USB power is whatever a USB host says. */
#define GADGET_BATTERY_ADC_CHANNEL 11
#define GADGET_BATTERY_DIVIDER 3

#define GADGET_BUTTONS_ACTIVE_LOW 1
#define GADGET_PIN_BOOT 0

/* X(control, kind, logical input, label). Touch does the rest. */
#define GADGET_BOARD_CONTROLS(X) X(GADGET_PIN_BOOT, BUTTON, BACK, "BOOT")
