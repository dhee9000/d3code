/* Setup over the serial console: one JSON object per line in, one per line out.
     {"cmd":"wifi","ssid":"..","pass":".."}   {"cmd":"server","url":"http://192.168.1.5:3773"}
     {"cmd":"pair","code":"XXXXXXXX"}         {"cmd":"status"}
     {"cmd":"forget"} forgets the pairing; {"cmd":"forget","what":"all"} everything, then restarts.
     {"cmd":"turn","what":"1"} turns the picture, in quarter turns clockwise, until the server's
     settings next say otherwise.
   Passwords and tokens are never written back. */

#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include "esp_system.h"

#include "port.h"

#define LINE_SIZE 256

static void reply(const char *json) {
  fputs(json, stdout);
  fputc('\n', stdout);
  fflush(stdout);
}

static void reply_ok(void) {
  reply("{\"ok\":true}");
}

static void reply_error(const char *error) {
  char quoted[GADGET_NOTE_SIZE * 2];
  char out[sizeof(quoted) + 32];
  if (gadget_encode_string(quoted, sizeof(quoted), error) == 0) strcpy(quoted, "\"failed\"");
  snprintf(out, sizeof(out), "{\"ok\":false,\"error\":%s}", quoted);
  reply(out);
}

static const char *link_name(const gadget_app_t *app) {
  switch (app->model.conn) {
    case GADGET_CONN_UNPAIRED: return "unpaired";
    case GADGET_CONN_CONNECTING: return "connecting";
    case GADGET_CONN_ONLINE: return "online";
    case GADGET_CONN_UPDATE: return "update";
    default: return "offline";
  }
}

static void status(const gadget_app_t *app) {
  char out[512], url[GADGET_URL_SIZE * 2], address[16] = "";
  wifi_address(address, sizeof(address));
  if (gadget_encode_string(url, sizeof(url), app->url) == 0) strcpy(url, "\"\"");
  snprintf(out, sizeof(out),
           "{\"ok\":true,\"fw\":\"%s\",\"board\":\"%s\",\"wifi\":\"%s\",\"ip\":\"%s\",\"rssi\":%d,"
           "\"server\":%s,\"paired\":%s,\"link\":\"%s\",\"heap\":%u,\"min_heap\":%u}",
           app->fw, app->hal.board->name,
           wifi_connected()    ? "connected"
           : wifi_configured() ? "connecting"
                               : "unset",
           address, wifi_rssi(), url, app->token[0] != '\0' ? "true" : "false", link_name(app),
           (unsigned)esp_get_free_heap_size(), (unsigned)esp_get_minimum_free_heap_size());
  reply(out);
}

static void run(gadget_app_t *app, char *line, size_t length) {
  static const char *const keys[] = {"cmd", "ssid", "pass", "url", "code", "what"};
  const char *value[6];
  if (!gadget_decode_strings(line, length, keys, value, 6) || value[0] == NULL) {
    reply_error("expected one JSON object with a cmd");
    return;
  }
  const char *cmd = value[0], *ssid = value[1], *pass = value[2], *url = value[3];
  const char *code = value[4], *what = value[5];
  if (strcmp(cmd, "status") == 0) {
    status(app);
  } else if (strcmp(cmd, "wifi") == 0) {
    if (ssid == NULL || !wifi_set(ssid, pass != NULL ? pass : "")) {
      reply_error("ssid is 1 to 32 bytes, pass at most 64");
    } else {
      reply_ok();
    }
  } else if (strcmp(cmd, "server") == 0) {
    if (url == NULL || strncmp(url, "http://", 7) != 0 || strlen(url) >= GADGET_URL_SIZE ||
        url[strlen(url) - 1] == '/') {
      reply_error("url looks like http://192.168.1.5:3773, with no trailing slash");
    } else {
      gadget_app_set_url(app, url);
      reply_ok();
    }
  } else if (strcmp(cmd, "pair") == 0) {
    if (code == NULL) {
      reply_error("code is missing");
    } else if (!wifi_connected()) {
      reply_error("no Wi-Fi yet");
    } else if (app->url[0] == '\0') {
      reply_error("no server yet");
    } else if (gadget_app_pair(app, code, NULL)) {
      reply_ok();
    } else {
      reply_error(app->note);
    }
  } else if (strcmp(cmd, "turn") == 0) {
    gadget_settings_t settings = app->settings;
    if (what == NULL || what[0] < '0' || what[0] > '3' || what[1] != '\0') {
      reply_error("what is 0, 1, 2 or 3 quarter turns");
    } else if (port_display.set_rotation == NULL) {
      reply_error("this screen does not turn");
    } else {
      settings.rotation = (uint8_t)(what[0] - '0');
      gadget_app_configure(app, &settings);
      reply_ok();
    }
  } else if (strcmp(cmd, "forget") == 0) {
    gadget_app_unpair(app);
    if (what != NULL && strcmp(what, "all") == 0) {
      storage_erase();
      wifi_forget();
      reply_ok();
      esp_restart();
    }
    reply_ok();
  } else {
    reply_error("unknown cmd: wifi, server, pair, status, turn or forget");
  }
}

void setup_poll(gadget_app_t *app) {
  static char line[LINE_SIZE];
  static size_t length;
  static bool overflow;
  char chunk[64];
  ssize_t got = read(STDIN_FILENO, chunk, sizeof(chunk));
  for (ssize_t i = 0; i < got; i++) {
    char c = chunk[i];
    if (c != '\n' && c != '\r') {
      if (length + 1 < sizeof(line)) {
        line[length++] = c;
      } else {
        overflow = true;
      }
      continue;
    }
    if (overflow) {
      reply_error("line too long");
    } else if (length > 0) {
      line[length] = '\0';
      run(app, line, length);
    }
    /* A line can carry the Wi-Fi password. */
    memset(line, 0, sizeof(line));
    length = 0;
    overflow = false;
  }
}
