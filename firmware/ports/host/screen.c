#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <SDL.h>

#include "host.h"
#include "lvgl.h"

#define STRIP_H 28
#define OUTSIDE_565 0x2104

static struct {
  const gadget_board_t *board;
  int w, h, zoom;
  uint16_t *frame; /* what LVGL draws into */
  uint16_t *shown; /* the same after the panel's shape and brightness */
  int *edge;       /* per row, how far in the glass starts on a round panel */
  SDL_Window *window;
  SDL_Renderer *renderer;
  SDL_Texture *texture;
  lv_display_t *display;
  int mouse_x, mouse_y;
  bool mouse_down;
} screen;

static uint32_t tick_ms(void) {
  return (uint32_t)host_now_ms();
}

static void flush(lv_display_t *display, const lv_area_t *area, uint8_t *pixels) {
  (void)area;
  (void)pixels;
  lv_display_flush_ready(display);
}

static void read_pointer(lv_indev_t *indev, lv_indev_data_t *data) {
  (void)indev;
  data->point.x = screen.mouse_x;
  data->point.y = screen.mouse_y;
  data->state = screen.mouse_down ? LV_INDEV_STATE_PRESSED : LV_INDEV_STATE_RELEASED;
}

bool screen_open(const gadget_board_t *board, bool headless) {
  screen.board = board;
  screen.w = board->width;
  screen.h = board->height;
  screen.zoom = board->width < 300 && board->height < 400 ? 2 : 1;
  size_t pixels = (size_t)screen.w * (size_t)screen.h;
  screen.frame = calloc(pixels, sizeof(uint16_t));
  screen.shown = calloc(pixels, sizeof(uint16_t));
  /* Long enough for either way up. */
  screen.edge = calloc((size_t)(screen.w > screen.h ? screen.w : screen.h), sizeof(int));
  if (screen.frame == NULL || screen.shown == NULL || screen.edge == NULL) return false;
  for (int y = 0; board->round && y < screen.h; y++) {
    double radius = screen.w / 2.0;
    double dy = y + 0.5 - screen.h / 2.0;
    double half = radius * radius > dy * dy ? SDL_sqrt(radius * radius - dy * dy) : 0;
    screen.edge[y] = (int)(radius - half + 0.5);
  }

  lv_init();
  lv_tick_set_cb(tick_ms);
  lv_display_t *display = lv_display_create(screen.w, screen.h);
  screen.display = display;
  lv_display_set_buffers(display, screen.frame, NULL, (uint32_t)(pixels * sizeof(uint16_t)),
                         LV_DISPLAY_RENDER_MODE_DIRECT);
  lv_display_set_flush_cb(display, flush);
  if (board->touch) {
    lv_indev_t *pointer = lv_indev_create();
    lv_indev_set_type(pointer, LV_INDEV_TYPE_POINTER);
    lv_indev_set_read_cb(pointer, read_pointer);
  }
  if (headless) return true;

  if (SDL_Init(SDL_INIT_VIDEO) != 0) {
    fprintf(stderr, "SDL: %s\n", SDL_GetError());
    return false;
  }
  screen.window = SDL_CreateWindow(board->name, SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED,
                                   screen.w * screen.zoom, screen.h * screen.zoom + STRIP_H, 0);
  screen.renderer = screen.window != NULL ? SDL_CreateRenderer(screen.window, -1, 0) : NULL;
  screen.texture = screen.renderer != NULL
                       ? SDL_CreateTexture(screen.renderer, SDL_PIXELFORMAT_RGB565,
                                           SDL_TEXTUREACCESS_STREAMING, screen.w, screen.h)
                       : NULL;
  if (screen.texture == NULL) {
    fprintf(stderr, "SDL: %s\n", SDL_GetError());
    return false;
  }
  return true;
}

void screen_rotate(uint8_t quarter_turns) {
  int w = quarter_turns % 2 != 0 ? screen.board->height : screen.board->width;
  int h = quarter_turns % 2 != 0 ? screen.board->width : screen.board->height;
  if (screen.display == NULL || (w == screen.w && h == screen.h)) return;
  size_t bytes = (size_t)w * (size_t)h * sizeof(uint16_t);
  screen.w = w;
  screen.h = h;
  screen.zoom = w < 300 && h < 400 ? 2 : 1;
  memset(screen.frame, 0, bytes);
  lv_display_set_resolution(screen.display, w, h);
  lv_display_set_buffers(screen.display, screen.frame, NULL, (uint32_t)bytes,
                         LV_DISPLAY_RENDER_MODE_DIRECT);
  if (screen.window == NULL) return;
  SDL_DestroyTexture(screen.texture);
  SDL_SetWindowSize(screen.window, w * screen.zoom, h * screen.zoom + STRIP_H);
  screen.texture = SDL_CreateTexture(screen.renderer, SDL_PIXELFORMAT_RGB565,
                                     SDL_TEXTUREACCESS_STREAMING, w, h);
}

void screen_touch(int x, int y, bool down) {
  screen.mouse_x = x;
  screen.mouse_y = y;
  screen.mouse_down = down;
}

static int key_of(SDL_Keycode key) {
  switch (key) {
    case SDLK_UP: return HOST_KEY_UP;
    case SDLK_DOWN: return HOST_KEY_DOWN;
    case SDLK_LEFT: return HOST_KEY_LEFT;
    case SDLK_RIGHT: return HOST_KEY_RIGHT;
    case SDLK_RETURN:
    case SDLK_KP_ENTER: return HOST_KEY_ENTER;
    case SDLK_BACKSPACE:
    case SDLK_ESCAPE: return HOST_KEY_BACK;
    case SDLK_SPACE: return HOST_KEY_SPACE;
    case SDLK_a: return HOST_KEY_A;
    case SDLK_d: return HOST_KEY_D;
    case SDLK_s: return HOST_KEY_S;
    default: return -1;
  }
}

bool screen_pump(gadget_controls_t *controls, gadget_input_queue_t *queue) {
  SDL_Event event;
  if (screen.window == NULL) return true;
  while (SDL_PollEvent(&event)) {
    if (event.type == SDL_QUIT) return false;
    if ((event.type == SDL_KEYDOWN && !event.key.repeat) || event.type == SDL_KEYUP) {
      int key = key_of(event.key.keysym.sym);
      if (key >= 0) {
        gadget_controls_button(controls, queue, (uint8_t)key, event.type == SDL_KEYDOWN,
                               host_now_ms());
      }
    } else if (event.type == SDL_MOUSEBUTTONDOWN || event.type == SDL_MOUSEBUTTONUP) {
      screen.mouse_down = event.type == SDL_MOUSEBUTTONDOWN;
      screen.mouse_x = event.button.x / screen.zoom;
      screen.mouse_y = event.button.y / screen.zoom;
    } else if (event.type == SDL_MOUSEMOTION) {
      screen.mouse_x = event.motion.x / screen.zoom;
      screen.mouse_y = event.motion.y / screen.zoom;
    }
  }
  return true;
}

/* The frame as the panel would show it: cut to a circle, dimmed, or dark. */
static void compose(void) {
  int level = host.asleep ? 0 : host.brightness;
  for (int y = 0; y < screen.h; y++) {
    for (int x = 0; x < screen.w; x++) {
      uint16_t pixel = screen.frame[y * screen.w + x];
      if (x < screen.edge[y] || x >= screen.w - screen.edge[y]) {
        pixel = OUTSIDE_565;
      } else if (level < 100) {
        int r = (pixel >> 11) * level / 100;
        int g = ((pixel >> 5) & 0x3F) * level / 100;
        int b = (pixel & 0x1F) * level / 100;
        pixel = (uint16_t)((r << 11) | (g << 5) | b);
      }
      screen.shown[y * screen.w + x] = pixel;
    }
  }
}

void screen_present(void) {
  if (screen.window == NULL) return;
  compose();
  SDL_UpdateTexture(screen.texture, NULL, screen.shown, screen.w * (int)sizeof(uint16_t));
  SDL_SetRenderDrawColor(screen.renderer, 24, 24, 24, 255);
  SDL_RenderClear(screen.renderer);
  SDL_Rect panel = {0, 0, screen.w * screen.zoom, screen.h * screen.zoom};
  SDL_RenderCopy(screen.renderer, screen.texture, NULL, &panel);

  /* Below the panel: the LED's colour, then a block that lights while the motor runs. */
  SDL_Rect led = {8, panel.h + 6, 40, STRIP_H - 12};
  SDL_SetRenderDrawColor(screen.renderer, host.led[0], host.led[1], host.led[2], 255);
  SDL_RenderFillRect(screen.renderer, &led);
  SDL_SetRenderDrawColor(screen.renderer, 90, 90, 90, 255);
  SDL_RenderDrawRect(screen.renderer, &led);
  SDL_Rect motor = {56, panel.h + 6, 16, STRIP_H - 12};
  if (host.haptic > 0) {
    SDL_SetRenderDrawColor(screen.renderer, 255, 255, 255, 255);
    SDL_RenderFillRect(screen.renderer, &motor);
  }
  SDL_SetRenderDrawColor(screen.renderer, 90, 90, 90, 255);
  SDL_RenderDrawRect(screen.renderer, &motor);
  SDL_RenderPresent(screen.renderer);
}

static void put_le(unsigned char *out, uint32_t value, int bytes) {
  for (int i = 0; i < bytes; i++) out[i] = (unsigned char)(value >> (8 * i));
}

bool screen_save_bmp(const char *path) {
  unsigned char header[54] = {'B', 'M'};
  int stride = (screen.w * 3 + 3) & ~3;
  FILE *file = fopen(path, "wb");
  unsigned char *line = calloc(1, (size_t)stride);
  if (file == NULL || line == NULL) {
    if (file != NULL) fclose(file);
    free(line);
    return false;
  }
  lv_refr_now(NULL);
  compose();
  put_le(header + 2, (uint32_t)(54 + stride * screen.h), 4);
  put_le(header + 10, 54, 4);
  put_le(header + 14, 40, 4);
  put_le(header + 18, (uint32_t)screen.w, 4);
  put_le(header + 22, (uint32_t)screen.h, 4);
  put_le(header + 26, 1, 2);
  put_le(header + 28, 24, 2);
  put_le(header + 34, (uint32_t)(stride * screen.h), 4);
  fwrite(header, 1, sizeof(header), file);
  for (int y = screen.h - 1; y >= 0; y--) {
    for (int x = 0; x < screen.w; x++) {
      uint16_t pixel = screen.shown[y * screen.w + x];
      int r = pixel >> 11, g = (pixel >> 5) & 0x3F, b = pixel & 0x1F;
      line[x * 3] = (unsigned char)((b << 3) | (b >> 2));
      line[x * 3 + 1] = (unsigned char)((g << 2) | (g >> 4));
      line[x * 3 + 2] = (unsigned char)((r << 3) | (r >> 2));
    }
    fwrite(line, 1, (size_t)stride, file);
  }
  free(line);
  return fclose(file) == 0;
}

void screen_close(void) {
  if (screen.window != NULL) {
    SDL_DestroyTexture(screen.texture);
    SDL_DestroyRenderer(screen.renderer);
    SDL_DestroyWindow(screen.window);
    SDL_Quit();
  }
}
