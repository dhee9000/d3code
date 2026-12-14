# Companion gadget firmware

Firmware for small boards that sit beside you and show what your agent threads are doing: a screen, a few buttons, a light, a buzz. A gadget connects to a T3 Code server over plain `ws://` on the LAN, lists the threads that need you, and lets you approve, decline or stop from the detail screen.

The wire protocol is defined in [`packages/contracts/src/gadget.ts`](../packages/contracts/src/gadget.ts). `core/include/gadget/protocol_gen.h` and `core/tests/fixtures/frames.json` are generated from it by `scripts/gadget-protocol-gen.ts`; never edit them by hand.

This tree is C, not part of the pnpm workspace, and builds with CMake alone.

## Layout

| Path             | What it is                                                                                                                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/`          | Portable C11: protocol, thread model, attention behaviors, app state machine. No OS, sockets, threads or heap; all state lives in one `gadget_app_t` (about 24 KB at 16 rows).                                              |
| `core/ui/`       | LVGL 9 screens, one builder per layout class (`tall`, `wide`, `round`) over the same model. A board with no display links none of it.                                                                                       |
| `core/tests/`    | CTest unit tests. They need neither LVGL nor SDL.                                                                                                                                                                           |
| `boards/`        | One declarative header per board.                                                                                                                                                                                           |
| `ports/host/`    | Desktop simulator: SDL2 window, keyboard and mouse, a small WebSocket and HTTP client over POSIX sockets.                                                                                                                   |
| `ports/esp-idf/` | One ESP-IDF project for every ESP board: Wi-Fi, WebSocket, NVS, `esp_lcd` with LVGL, and setup over the USB serial console, plus a driver per panel, touch controller and power chip that only the boards using it compile. |
| `tools/`         | Scripts that regenerate checked-in files, such as the fonts.                                                                                                                                                                |
| `third_party/`   | Vendored sources with their licenses. LVGL is not vendored: CMake fetches the pinned tag into the build directory.                                                                                                          |

A port fills in `gadget_hal_t` (`core/include/gadget/hal.h`) with the capabilities its board has and leaves the rest `NULL`. It pushes logical input (`up`, `ok`, `approve`, ...) into the app's queue from as many sources as it likes, then calls `gadget_app_tick()` and, with a display, `gadget_ui_render()` in a loop.

## Build and test

Needs CMake 3.20+, a C11 compiler and, for the simulator, SDL2 (`brew install sdl2`, `apt install libsdl2-dev`).

```sh
cmake -S firmware -B firmware/build
cmake --build firmware/build -j
ctest --test-dir firmware/build --output-on-failure
```

C here is formatted with `clang-format` (`firmware/.clang-format`); the repo formatter handles only the Markdown and JSON.

`-DGADGET_BUILD_HOST=OFF` builds only the core and its tests, with no LVGL download and no SDL. `-DGADGET_WERROR=ON` turns warnings into errors, as CI does.

## Run the simulator

```sh
# No server: the fixture frames plus a few demo threads.
firmware/build/ports/host/gadget-sim --board host-round --demo

# Against a server. Get the code from Settings -> Gadgets -> Add gadget.
firmware/build/ports/host/gadget-sim --board host-tall --url http://127.0.0.1:3773 --pair ABCD2345
```

| Simulator board   | Stands in for                                                                      |
| ----------------- | ---------------------------------------------------------------------------------- |
| `host-tall`       | The Waveshare ESP32-C6-LCD-1.47 with five buttons.                                 |
| `host-tall-touch` | The Waveshare ESP32-S3-Touch-LCD-1.47: the same panel with touch.                  |
| `host-one-button` | The Waveshare ESP32-C6-LCD-1.47 as it ships: Enter is its one button.              |
| `host-wide`       | A panel built on its side (320x172), five buttons.                                 |
| `host-round`      | The Waveshare ESP32-S3-Touch-AMOLED-1.75, with keys for a handheld.                |
| `host-round-240`  | The M5Dial: Up and Down turn the dial, Enter is its press (tap, double tap, hold). |

The token is kept in `~/.gadget-sim-<board>.state` (or `--state FILE`), so later runs need only `--board`. The light, the motor and sounds are printed as log lines and shown in the strip under the panel. `GADGET_SIM_TRACE=1` logs every frame.

| Key                 | Input                                                  |
| ------------------- | ------------------------------------------------------ |
| Up, Down            | Move the selection; scroll the detail screen           |
| Enter               | `ok`: open a thread. Hold it on an approval to approve |
| Backspace or Escape | `back`. Hold to decline, or to stop a working thread   |
| Space               | `talk`: ask for a summary of the thread                |
| A, D, S             | `approve`, `decline`, `stop` (`host-round` only)       |
| Left, Right         | `left`, `right` (`host-round` only)                    |

`host-tall` has only the five buttons of the board it stands in for. On the touch boards the mouse is the finger: click a row to open it, keep the button down on Approve or Decline until it fills, drag the text to scroll, and swipe right or click the arrow to go back. Holding `back` on the board screen turns quiet mode on and off, and so does a finger held on the connection label.

For CI and screenshots, `--headless` renders without a window and `--script` plays inputs, touches included (`touch:X:Y`, `touchhold:X:Y`). `down:KEY` and `up:KEY` keep a key down across other steps, to catch a press half made. Settings can be changed as the server would change them, with no server: `set:rotation=1`, `set:screen=40`, `set:led=30`, `set:show=all`, `set:pattern=blink`, `set:multi=400`, `set:hold=900`, `set:debounce=30`, `set:color.approval=00ff80`, and `bind:CONTROL:GESTURE:ACTION` to add a binding (`bind:none` goes back to the board's own):

```sh
firmware/build/ports/host/gadget-sim --board host-tall --demo --headless \
  --script "wait:500,down,ok,wait:700,shot:/tmp/detail.bmp,hold:ok,wait:500" --screenshot /tmp/after.bmp
firmware/ports/host/screenshots.sh firmware/build/ports/host/gadget-sim /tmp/gadget-shots
```

`gadget-sim` with no arguments lists every flag and script step.

## ESP boards

`ports/esp-idf/` is one ESP-IDF v5.4 project. `-DGADGET_BOARD` picks the board and with it the chip, the drivers and the sdkconfig defaults; each board gets its own build directory.

| Board                                 | What it is                                                                                                                   | Controls                                                                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `waveshare-esp32-c6-lcd-147`          | Waveshare ESP32-C6-LCD-1.47 as it ships.                                                                                     | BOOT alone: tap for the next row or the next page of an ask (both wrap round), double tap to open a row and to go back, triple tap to decline, hold to approve or to stop. |
| `waveshare-esp32-c6-lcd-147-buttons`  | The same with buttons to GND on GPIO3 (Up), GPIO4 (Down), GPIO5 (OK) and GPIO17 (Talk), BOOT as Back, and a motor on GPIO16. | The same five keys as `host-tall`.                                                                                                                                         |
| `waveshare-esp32-s3-touch-amoled-175` | Waveshare ESP32-S3-Touch-AMOLED-1.75: a 466 px round AMOLED with touch and a battery gauge.                                  | Touch. BOOT is Back; PWR turns the screen off and on.                                                                                                                      |
| `m5stack-dial`                        | M5Stack Dial: a 240 px round touch screen inside a dial, with a buzzer.                                                      | Turn to move and scroll, press to open, press twice to go back, hold to approve or stop. Touch for the rest, declining included.                                           |
| `waveshare-esp32-s3-touch-lcd-147`    | Waveshare ESP32-S3-Touch-LCD-1.47: the tall 172x320 panel with touch and a battery.                                          | Touch. BOOT is Back.                                                                                                                                                       |

```sh
. ~/esp/esp-idf/export.sh
idf.py -C firmware/ports/esp-idf -B firmware/build/esp-c6 -DGADGET_BOARD=waveshare-esp32-c6-lcd-147 build
idf.py -C firmware/ports/esp-idf -B firmware/build/esp-c6 -p /dev/cu.usbmodem101 flash monitor
```

CI builds every board and uploads each as one `gadget-<board>.bin`, flashed with `esptool.py write_flash 0x0 gadget-<board>.bin`.

A gadget is set up over the same USB serial port `idf.py monitor` opens: one JSON object per line, each answered by one line of JSON starting `{"ok":`. What you type is not echoed, and the screen names the step still missing.

```text
{"cmd":"wifi","ssid":"My network","pass":"secret"}
{"cmd":"server","url":"http://192.168.1.5:3773"}
{"cmd":"pair","code":"ABCD2345"}
{"cmd":"status"}
{"cmd":"forget"}
```

`{"cmd":"turn","what":"1"}` turns the picture a quarter turn clockwise (0 to 3) on the spot, which is the quick way to find the right way up on a new board; the server's settings replace it when they next arrive.

The code comes from Settings -> Gadgets -> Add gadget and lasts five minutes. `status` reports the firmware, board, Wi-Fi state, address and signal, the server, whether it is paired, and free heap; it never shows the password or the token. `forget` drops the pairing, and `{"cmd":"forget","what":"all"}` also erases the network and the server, then restarts.

Flash is laid out with two app slots: 1920 KB each on 4 MB, 3840 KB on 8 MB and 6 MB on 16 MB (`partitions-*.csv`); updating over the air is not built yet. `-DGADGET_DEFINES="GADGET_BOARD_HAPTIC=1"` overrides a setting a board file leaves open, such as the AMOLED board's optional motor on GPIO16 or the M5Dial's LED. Light sleep while the screen is off is a switch under Gadget in `idf.py menuconfig`, off by default.

## Approving

An approval is answered only from the detail screen, for the ask the screen has reported drawing (`gadget_app_ask_shown`), after it has been up for half a second and scrolled to its end, and only with a deliberate input: holding `ok`, an `approve` key, or a finger kept on the Approve button until it fills. The press that opened the screen or woke the display never counts. Nothing is answered on a timeout, a disconnect or a reboot, and a command with no `ack` is reported as not confirmed.

## Settings

How one gadget looks and answers is the owner's, set on the Gadgets page and sent whole as a `config` frame after `welcome` and again on every change (`GadgetSettings` in `packages/contracts/src/gadget.ts`, `gadget/settings.h` here). The gadget keeps the last one it was sent (`config` in storage, versioned, so settings another layout wrote are dropped for the defaults) and applies it at start, before it has connected to anything.

| Setting    | What the gadget does with it                                                                                                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rotation` | Quarter turns clockwise from how the board was built to be held. The port turns the panel's scan (and any touch with it) and LVGL's resolution, and the layout follows the new shape: `tall` upright, `wide` on its side. A round panel turns in place. |
| `screen`   | Brightness while awake. Dimming and sleep still happen; a dimmed screen is a fifth of this.                                                                                                                                                             |
| `led`      | Brightness; `show` (`off`, `attention` for what needs the owner or just finished, `all` to light for work too); and `pattern` for what needs the owner (`solid`, `breathe`, or `blink`, each state's own rhythm).                                       |
| `colors`   | One per thread phase, plus offline and unpaired. The light, the phase colours on screen and the idle face's motes all use them.                                                                                                                         |
| `press`    | `multiMs`, the longest gap inside a double or triple press; `holdMs`, how long a hold is; `debounceMs`, how long a contact must stay put.                                                                                                               |
| `binds`    | Control, gesture and action. Not empty, they replace the board's own table.                                                                                                                                                                             |

What is sent is never trusted further than this:

- Every number is pulled into the contract's limits, and a name the firmware does not know keeps the default.
- A binding is kept only where its control exists and can make the gesture (a dial turns, a button is pressed). Approving and stopping only ever sit on a hold, and declining on a hold or a double or triple press. A button with nothing but a tap bound is a plain key again, and its holds work as on a five-button board.
- Bindings that leave no way to move through the threads or to open one are dropped for the board's own. A touch board needs neither, so its buttons may be left doing nothing.
- A hold that answers or stops never fires in under 600 ms, and a held key or finger never in under 700 ms, however short `holdMs` is. The rest of [Approving](#approving) is untouched by any setting.

`hello` tells the server what there is to set: `rotate`, the `controls` (a number, button or dial, and a name) and the board's own `binds`.

## Press feedback

While a button that reads gestures is in use, a chip in the footer's corner shows a pip for each press as it is counted, out of as many as that button can tell apart, and then the word for what the gadget took the press to mean ("Next", "Open", "Decline"). A hold that would do something here draws a line along the bottom edge (round the rim on a round panel) that fills until the hold fires, green for an approval and red for a decline or a stop; a hold that would do nothing draws none. A plain key shows only the hold. Dial turns show nothing: the selection moving is the answer. An understood press also gives the lightest tick of the motor and a blink of the light, unless quiet mode is on. It is drawn on LVGL's top layer by `core/ui/ui_press.c` from `gadget_app_press()`, over the screens and the idle face alike, and never over the text of a request.

A press is read sooner where it can be: a button with nothing bound to a double press does not wait to see whether one is coming.

## Add a board

1. Copy a file in `boards/` and edit it: display size, shape and layout class (or `GADGET_BOARD_DISPLAY 0`), how many rows to ask the server for, which of LED, haptic, buzzer, mic, speaker and battery exist, and the `GADGET_BOARD_CONTROLS` table that maps each physical control to a logical input. A control is a `BUTTON` (press and release pass through, so holds work), a `TAP`, `DOUBLE_TAP`, `TRIPLE_TAP` or `LONG` gesture on one button, or `TURN_CW` / `TURN_CCW` for an encoder. `GADGET_BOARD_CONTROL_NAMES` says what each button and dial is called on the settings page.
2. In the port, include the board file and `gadget/board.h`, then `GADGET_BOARD_DEFINE(my_board);` to get a `gadget_board_t`. Feed raw control changes to `gadget_controls_button()` / `gadget_controls_turn()`; touch widgets send their own inputs.
3. For a single-board build, compile the core with `-DGADGET_BOARD_FILE="my-board.h"` so code for absent capabilities is left out.

4. For an ESP board, add `ports/esp-idf/boards/<board>.cmake` beside the others: the chip (`GADGET_IDF_TARGET`), its sdkconfig fragments (flash size, PSRAM), any font sizes to leave out, and its drivers by file name under `ports/esp-idf/main/`: `GADGET_PANEL` (`panels/`), `GADGET_TOUCH` (`touch/`), `GADGET_POWER` (`power/`) and `GADGET_DRIVERS` for the rest (`i2c`, `encoder`, `buzzer`, `expander`). Pins go in the board header as `GADGET_PIN_*`, and a button's control number is its GPIO. `GADGET_LCD_BUFFER_LINES` sets the height of the two draw strips, and `GADGET_BOOT_PINS` lists pins to drive before anything else. Add the board to the matrix in `.github/workflows/firmware.yml`.

### A touch board

Set `GADGET_BOARD_DISPLAY_TOUCH 1` and both layouts grow their touch targets: rows open on a tap, the detail screen gets a back arrow and Approve, Decline, Stop and Summary buttons in place of the hint, and the board needs no key for any of them. In the ESP port, name the controller in `GADGET_TOUCH` and add `i2c` to `GADGET_DRIVERS`; the board header gives `GADGET_PIN_I2C_SDA` and `_SCL`, `GADGET_PIN_TOUCH_INT` (leave it out to poll instead), `GADGET_PIN_TOUCH_RST` if the controller has its own reset, and `GADGET_TOUCH_SWAP_XY`, `_MIRROR_X` and `_MIRROR_Y` to turn its coordinates to the screen's. A new controller is one file in `touch/` with `board_touch_init()` and `board_touch_read()`. Try the layout first on `host-tall-touch` or `host-round-240`.

A display of a new shape needs a builder beside `core/ui/ui_tall.c`, `ui_wide.c` and `ui_round.c`; anything else reuses those three. A panel mounted another way up needs no builder: the board file gives the width and height as the board is meant to be held, and `GADGET_LCD_SWAP_XY`, `GADGET_LCD_MIRROR_X` and `GADGET_LCD_MIRROR_Y` say how the controller scans to make that picture upright. The owner's rotation is worked out from there (`turn_panel` in `ports/esp-idf/main/display.c`), so there is no separate board for a panel on its side. `GADGET_LCD_ROTATES 0` pins a panel whose driver cannot turn.

## Fonts

The screens draw with Atkinson Hyperlegible Next (`core/ui/fonts/`, 4 bpp, no kerning), a face drawn to stay legible small: Medium for running text and SemiBold for titles, so a title stands out by weight at the same size. It covers Basic Latin, Latin-1 and Latin Extended-A, which is Western and Central European, plus typographic dashes, quotes, the ellipsis, bullet, euro and arrows; Montserrat lends the few letters the face lacks. A run of anything else (another script, emoji) is drawn as a single `·`, never as boxes.

Every size also carries the marks the screens use in place of words, from Phosphor: connection, how many threads need you, quiet, battery, one per thread phase, and back. `core/ui/ui_fonts.h` names them (`UI_ICON_*`). A mark stands alone only where colour and place already say what it is, as in the status line; the detail screen pairs each phase mark with its word, and being offline is always spelled out.

`firmware/tools/gen-fonts.sh` regenerates the files with a pinned `lv_font_conv` from downloads pinned by commit and checksum; edit the ranges and the mark list there. It takes the bit depth and `--kerning` as arguments.

The text sizes cost 14, 17, 22 and 31 KB of flash (12, 14, 16 and 20 px) and the title sizes 18, 22 and 37 KB (14, 16 and 22 px). `tall` and `wide` use 12, 14, 14b and 16b (71 KB); `round` uses 16, 20 and 22b from 400 px across, else 12, 14 and 14b. Leave one out with `-DGADGET_FONT_20=0` when compiling the screens, or `-DGADGET_FONT_OMIT="16;20;22B"` in this CMake build; text of that size falls back to the nearest one built, and 14 is always built. Point `LV_FONT_DEFAULT` at `gadget_font_14` as `ports/host/lv_conf.h` does and none of LVGL's fonts is linked.

A board with flash to spare can add one more font for other scripts with `-DGADGET_FONT_FALLBACK=<lv_font_t name>`: every size looks there for the glyphs it lacks. None ships. For scale, about 3,000 common CJK characters at 16 px take roughly 400 KB at 4 bpp or 200 KB at 2 bpp.

## The idle face

After 20 seconds without input on the thread list, when it is online and nothing needs the owner, the screen becomes a clock with a pond around it: one mote per thread, in its phase colour. Running threads swim, finished ones sink to the floor and sleep, and a thread that says something new makes its mote dart. A thread that starts to need the owner, a failure nobody has looked at, or a lost link brings the thread list straight back, and nothing can be answered from the idle face.

| Input                         | On the idle face                                         |
| ----------------------------- | -------------------------------------------------------- |
| Up, Down (or a dial)          | Stir the water one way or the other                      |
| Down with no Up (one button)  | A drop: a ring, and everything near it scatters          |
| Left, Right                   | A gust                                                   |
| Talk                          | A drop                                                   |
| A finger kept down            | The swimmers come to it, and scatter when it lifts       |
| OK, Back, a tap on the screen | Back to the threads (the face says so after any playing) |

`core/src/idle.c` is the pond: integer maths, no allocation, 25 steps a second, the same motion for the same seed and calls, and no knowledge of how it is drawn (`core/tests/test_idle.c`). `core/ui/ui_idle.c` paints it from one object that repaints only the patches where something changed, so a frame costs a few small rectangles, not the screen. Nothing steps while the display sleeps. The numerals move a few pixels every 15 seconds so they never mark an AMOLED panel.

The time is the server's: `welcome` carries Unix seconds and the server's offset from UTC, and the gadget counts on from there. With a server that sends no offset the face has no clock. It is shown as a 12-hour time.

The numerals are Fraunces 144pt Soft Black (`core/ui/fonts/gadget_clock_<size>.c`, digits and colon only, from `firmware/tools/gen-clock-font.sh`): 9 KB of flash at 64 px for a 240 px round panel, 15 KB at 84 px for the 172x320 panel either way up, and 36 KB at 132 px for 466 px round. A build for one board links only its own size.

In the simulator, `--demo --script "wait:1500,demo:calm,idle"` goes straight there (`demo:calm` answers what the demo threads are waiting on), `demo:finish`, `demo:busy`, `demo:new` and `demo:leave` move it, and `frames:PREFIX:COUNT:MS` saves a run of screenshots to look at motion.

## Known limits

- The ESP port has been built and never flashed. Panel offsets, colour inversion, colour order and mirroring, touch axes and the encoder's direction are from vendor code or inferred, and each is a one-line setting in the board file.
- The draw strips are in internal RAM on every board: this ESP-IDF's SPI driver cannot send from PSRAM without copying. The AMOLED's QSPI clock is 40 MHz, about 45 ms for a whole frame.
- The ESP32-S3-Touch-LCD-1.47 has no charger status line, so "on USB" means a USB host is attached; on a wall charger it behaves as on battery.
- The M5Dial reports no battery level. Its buzzer follows the motor's patterns and is not offered to the server as a speaker.
- Text outside the fonts' coverage (Greek, Cyrillic, CJK, emoji) shows as `·`. Accents written as separate combining marks are dropped rather than composed.
- The simulator's WebSocket client does not verify `Sec-WebSocket-Accept` and has no TLS.
- Audio in and out are declared in the HAL and not implemented.
