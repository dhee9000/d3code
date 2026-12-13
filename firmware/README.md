# Companion gadget firmware

Firmware for small boards that sit beside you and show what your agent threads are doing: a screen, a few buttons, a light, a buzz. A gadget connects to a T3 Code server over plain `ws://` on the LAN, lists the threads that need you, and lets you approve, decline or stop from the detail screen.

The wire protocol is defined in [`packages/contracts/src/gadget.ts`](../packages/contracts/src/gadget.ts). `core/include/gadget/protocol_gen.h` and `core/tests/fixtures/frames.json` are generated from it by `scripts/gadget-protocol-gen.ts`; never edit them by hand.

This tree is C, not part of the pnpm workspace, and builds with CMake alone.

## Layout

| Path           | What it is                                                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `core/`        | Portable C11: protocol, thread model, attention behaviors, app state machine. No OS, sockets, threads or heap; all state lives in one `gadget_app_t` (about 21 KB at 16 rows). |
| `core/ui/`     | LVGL 9 screens, one builder per layout class (`tall`, `round`) over the same model. A board with no display links none of it.                                                  |
| `core/tests/`  | CTest unit tests. They need neither LVGL nor SDL.                                                                                                                              |
| `boards/`      | One declarative header per board.                                                                                                                                              |
| `ports/host/`  | Desktop simulator: SDL2 window, keyboard and mouse, a small WebSocket and HTTP client over POSIX sockets.                                                                      |
| `third_party/` | Vendored sources with their licenses. LVGL is not vendored: CMake fetches the pinned tag into the build directory.                                                             |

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

The token is kept in `~/.gadget-sim-<board>.state` (or `--state FILE`), so later runs need only `--board`. The light, the motor and sounds are printed as log lines and shown in the strip under the panel. `GADGET_SIM_TRACE=1` logs every frame.

| Key                 | Input                                                  |
| ------------------- | ------------------------------------------------------ |
| Up, Down            | Move the selection; scroll the detail screen           |
| Enter               | `ok`: open a thread. Hold it on an approval to approve |
| Backspace or Escape | `back`. Hold to decline, or to stop a working thread   |
| Space               | `talk`: ask for a summary of the thread                |
| A, D, S             | `approve`, `decline`, `stop` (`host-round` only)       |
| Left, Right         | `left`, `right` (`host-round` only)                    |

`host-tall` has only the five buttons of the board it stands in for. On `host-round` the mouse is the touch screen. Holding `back` on the board screen turns quiet mode on and off.

For CI and screenshots, `--headless` renders without a window and `--script` plays inputs:

```sh
firmware/build/ports/host/gadget-sim --board host-tall --demo --headless \
  --script "wait:500,down,ok,wait:700,shot:/tmp/detail.bmp,hold:ok,wait:500" --screenshot /tmp/after.bmp
firmware/ports/host/screenshots.sh firmware/build/ports/host/gadget-sim /tmp/gadget-shots
```

`gadget-sim` with no arguments lists every flag and script step.

## Approving

An approval is answered only from the detail screen, for the ask the screen has reported drawing (`gadget_app_ask_shown`), after it has been up for half a second and scrolled to its end, and only with a deliberate input: holding `ok`, or an `approve` key or touch button. The press that opened the screen or woke the display never counts. Nothing is answered on a timeout, a disconnect or a reboot, and a command with no `ack` is reported as not confirmed.

## Add a board

1. Copy a file in `boards/` and edit it: display size, shape and layout class (or `GADGET_BOARD_DISPLAY 0`), how many rows to ask the server for, which of LED, haptic, mic, speaker and battery exist, and the `GADGET_BOARD_CONTROLS` table that maps each physical control to a logical input. A control is a `BUTTON` (press and release pass through, so holds work), a `TAP`, `DOUBLE_TAP` or `LONG` gesture on one button, or `TURN_CW` / `TURN_CCW` for an encoder.
2. In the port, include the board file and `gadget/board.h`, then `GADGET_BOARD_DEFINE(my_board);` to get a `gadget_board_t`. Feed raw control changes to `gadget_controls_button()` / `gadget_controls_turn()`; touch widgets send their own inputs.
3. For a single-board build, compile the core with `-DGADGET_BOARD_FILE="my-board.h"` so code for absent capabilities is left out.

A display of a new shape needs a builder beside `core/ui/ui_tall.c` and `ui_round.c`; anything else reuses those two.

## Known limits

- The built-in fonts cover ASCII. Common punctuation is swapped for its plain form; other characters draw as boxes.
- The simulator's WebSocket client does not verify `Sec-WebSocket-Accept` and has no TLS.
- Audio in and out are declared in the HAL and not implemented.
