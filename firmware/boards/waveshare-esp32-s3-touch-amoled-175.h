/* Waveshare ESP32-S3-Touch-AMOLED-1.75: ESP32-S3R8 (16 MB flash, 8 MB octal PSRAM), a 466x466
   round CO5300 AMOLED over QSPI, CST9217 touch, an AXP2101 with a battery gauge, and two buttons.
   Pins are from the vendor's BSP header and schematic. */
#define GADGET_BOARD_NAME "waveshare-esp32-s3-touch-amoled-175"

#define GADGET_BOARD_DISPLAY 1
#define GADGET_BOARD_DISPLAY_W 466
#define GADGET_BOARD_DISPLAY_H 466
#define GADGET_BOARD_DISPLAY_ROUND 1
#define GADGET_BOARD_DISPLAY_COLOR 1
#define GADGET_BOARD_DISPLAY_TOUCH 1
#define GADGET_BOARD_LAYOUT ROUND
#define GADGET_BOARD_ROWS 8

#define GADGET_BOARD_LED 0
/* 1 with a vibration motor (through a transistor) on header pin GADGET_PIN_HAPTIC. */
#ifndef GADGET_BOARD_HAPTIC
#define GADGET_BOARD_HAPTIC 0
#endif
#define GADGET_PIN_HAPTIC 16
/* The ES8311 codec, ES7210 microphones and amplifier are on the board (I2C 0x18 and 0x40; I2S
   MCLK 42, BCLK 9, WS 45, DOUT 8, DIN 10). They stay undeclared until the audio HAL exists, so
   `hello` never offers the server a microphone or speaker the firmware cannot run. */
#define GADGET_BOARD_MIC 0
#define GADGET_BOARD_SPEAKER 0
#define GADGET_BOARD_BATTERY 1

/* X(gpio, level) driven before anything else: the amplifier's enable, held off. */
#define GADGET_BOOT_PINS(X) X(46, 0)

#define GADGET_PIN_LCD_CS 12
#define GADGET_PIN_LCD_SCLK 38
#define GADGET_PIN_LCD_D0 4
#define GADGET_PIN_LCD_D1 5
#define GADGET_PIN_LCD_D2 6
#define GADGET_PIN_LCD_D3 7
#define GADGET_PIN_LCD_RST 39
/* The vendor runs this panel at 40 MHz; the data pins are not the SPI2 IOMUX pins, so the GPIO
   matrix is in the path and faster is not promised. A whole frame then takes about 45 ms. */
#define GADGET_LCD_SPI_HZ (40 * 1000 * 1000)
#define GADGET_LCD_OFFSET_X 6
#define GADGET_LCD_OFFSET_Y 0
/* The controller takes windows only from an even column and row to an odd one. */
#define GADGET_LCD_EVEN_AREAS 1
/* Two strips this tall are kept in internal RAM for DMA: 2 x 466 x 40 x 2 = 74.6 KB. */
#define GADGET_LCD_BUFFER_LINES 40

#define GADGET_PIN_I2C_SDA 15
#define GADGET_PIN_I2C_SCL 14
#define GADGET_PIN_TOUCH_INT 11
#define GADGET_PIN_TOUCH_RST 40
#define GADGET_TOUCH_SWAP_XY 0
#define GADGET_TOUCH_MIRROR_X 1
#define GADGET_TOUCH_MIRROR_Y 1

/* A TCA9554 at 0x20 reads the PWR button on EXIO4, high while pressed. */
#define GADGET_EXPANDER_ADDR 0x20
#define GADGET_EXPANDER_BUTTONS_ACTIVE_HIGH 1
#define GADGET_CONTROL_PWR GADGET_CONTROL_EXPANDER(4)

#define GADGET_BUTTONS_ACTIVE_LOW 1
#define GADGET_PIN_BOOT 0

/* X(control, kind, logical input, label). Touch does the rest. */
#define GADGET_BOARD_CONTROLS(X)           \
  X(GADGET_PIN_BOOT, BUTTON, BACK, "BOOT") \
  X(GADGET_CONTROL_PWR, BUTTON, SLEEP, "PWR")
