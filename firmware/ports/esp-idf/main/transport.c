/* The link to the server: esp_websocket_client for the socket, esp_http_client for pairing.
   The client runs its own task. Everything it sees crosses to the main loop as one message in a
   statically allocated buffer: a tag byte, then a frame's text when the tag is FRAME. */

#include <stdio.h>
#include <string.h>

#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_websocket_client.h"
#include "freertos/FreeRTOS.h"
#include "freertos/message_buffer.h"

#include "port.h"

#define TIMEOUT_MS 5000
#define HANDOFF_MS 1000
#define QUEUE_BYTES (2 * (GADGET_MAX_FRAME_BYTES + 1 + sizeof(size_t)))
#define WS_OPCODE_CONTINUATION 0x0
#define WS_OPCODE_TEXT 0x1

static const char *TAG = "link";

static struct {
  esp_websocket_client_handle_t client;
  char url[GADGET_URL_SIZE];
  char token[GADGET_TOKEN_SIZE];
  bool started;
  MessageBufferHandle_t queue;
  StaticMessageBuffer_t queue_state;
  uint8_t queue_storage[QUEUE_BYTES + 1];
  /* Owned by the client's task. */
  bool ended, text;
  size_t length;
  uint8_t message[1 + GADGET_MAX_FRAME_BYTES];
} ws;

static void post(gadget_link_event_t event, size_t length) {
  ws.message[0] = (uint8_t)event;
  if (xMessageBufferSend(ws.queue, ws.message, 1 + length, pdMS_TO_TICKS(HANDOFF_MS)) == 0) {
    ESP_LOGW(TAG, "main loop is not reading; dropped an event");
  }
}

static void end(gadget_link_event_t event) {
  if (ws.ended) return;
  ws.ended = true;
  post(event, 0);
}

static void on_data(const esp_websocket_event_data_t *data) {
  if (data->op_code != WS_OPCODE_TEXT && data->op_code != WS_OPCODE_CONTINUATION) return;
  if (data->payload_offset == 0 && data->op_code == WS_OPCODE_TEXT) {
    ws.text = true;
    ws.length = 0;
  }
  if (!ws.text) return;
  if (ws.length + (size_t)data->data_len > GADGET_MAX_FRAME_BYTES) {
    ESP_LOGW(TAG, "dropped a frame over %d bytes", GADGET_MAX_FRAME_BYTES);
    ws.text = false;
    return;
  }
  memcpy(ws.message + 1 + ws.length, data->data_ptr, (size_t)data->data_len);
  ws.length += (size_t)data->data_len;
  if (data->payload_offset + data->data_len >= data->payload_len && data->fin) {
    ws.text = false;
    post(GADGET_LINK_FRAME, ws.length);
  }
}

static void on_event(void *ctx, esp_event_base_t base, int32_t id, void *event) {
  const esp_websocket_event_data_t *data = event;
  (void)ctx;
  (void)base;
  switch (id) {
    case WEBSOCKET_EVENT_BEGIN:
      ws.ended = false;
      ws.text = false;
      break;
    case WEBSOCKET_EVENT_CONNECTED: post(GADGET_LINK_OPENED, 0); break;
    case WEBSOCKET_EVENT_DATA: on_data(data); break;
    case WEBSOCKET_EVENT_ERROR:
      if (data->error_handle.esp_ws_handshake_status_code == 401) end(GADGET_LINK_REJECTED);
      break;
    case WEBSOCKET_EVENT_DISCONNECTED:
    case WEBSOCKET_EVENT_CLOSED:
    case WEBSOCKET_EVENT_FINISH: end(GADGET_LINK_CLOSED); break;
    default: break;
  }
}

void transport_start(void) {
  /* Stopping a client whose task has already ended is routine here, and it warns every time. */
  esp_log_level_set("websocket_client", ESP_LOG_ERROR);
  ws.queue =
      xMessageBufferCreateStatic(sizeof(ws.queue_storage), ws.queue_storage, &ws.queue_state);
}

static void ws_close(void *ctx) {
  (void)ctx;
  /* Waits for the client's task to end, so nothing else is writing to the queue after this. */
  if (ws.started) esp_websocket_client_stop(ws.client);
  ws.started = false;
  xMessageBufferReset(ws.queue);
}

static void ws_fail(void) {
  uint8_t closed = GADGET_LINK_CLOSED;
  xMessageBufferSend(ws.queue, &closed, 1, 0);
}

static void ws_connect(void *ctx, const char *url, const char *token) {
  char uri[GADGET_URL_SIZE + sizeof(GADGET_SOCKET_PATH)];
  char headers[GADGET_TOKEN_SIZE + 32];
  const char *host = strstr(url, "://");
  ws_close(ctx);
  if (!wifi_connected() || host == NULL) {
    ws_fail();
    return;
  }
  /* The client is kept between attempts; only a new server or token is worth a new one. */
  if (ws.client != NULL && (strcmp(url, ws.url) != 0 || strcmp(token, ws.token) != 0)) {
    esp_websocket_client_destroy(ws.client);
    ws.client = NULL;
  }
  if (ws.client == NULL) {
    snprintf(uri, sizeof(uri), "%s%s%s", strncmp(url, "https", 5) == 0 ? "wss" : "ws", host,
             GADGET_SOCKET_PATH);
    snprintf(headers, sizeof(headers), "Authorization: Bearer %s\r\n", token);
    const esp_websocket_client_config_t config = {
        .uri = uri,
        .headers = headers,
        .disable_auto_reconnect = true,
        .disable_pingpong_discon = true,
        .buffer_size = 1024,
        .network_timeout_ms = TIMEOUT_MS,
    };
    ws.client = esp_websocket_client_init(&config);
    if (ws.client == NULL) {
      ws_fail();
      return;
    }
    esp_websocket_register_events(ws.client, WEBSOCKET_EVENT_ANY, on_event, NULL);
    snprintf(ws.url, sizeof(ws.url), "%s", url);
    snprintf(ws.token, sizeof(ws.token), "%s", token);
  }
  ws.started = esp_websocket_client_start(ws.client) == ESP_OK;
  if (!ws.started) ws_fail();
}

static bool ws_send(void *ctx, const char *text, size_t length) {
  (void)ctx;
  return ws.client != NULL && esp_websocket_client_is_connected(ws.client) &&
         esp_websocket_client_send_text(ws.client, text, (int)length, pdMS_TO_TICKS(TIMEOUT_MS)) ==
             (int)length;
}

static gadget_link_event_t ws_poll(void *ctx, char *buf, size_t cap, size_t *length) {
  (void)ctx;
  size_t got = xMessageBufferReceive(ws.queue, buf, cap, 0);
  if (got == 0) return GADGET_LINK_NONE;
  gadget_link_event_t event = (gadget_link_event_t)(uint8_t)buf[0];
  memmove(buf, buf + 1, got - 1);
  buf[got - 1] = '\0';
  *length = got - 1;
  return event;
}

static int http_post(void *ctx, const char *url, const char *path, const char *body, char *response,
                     size_t cap) {
  char full[GADGET_URL_SIZE + 64];
  int status = -1;
  (void)ctx;
  response[0] = '\0';
  if (!wifi_connected()) return -1;
  snprintf(full, sizeof(full), "%s%s", url, path);
  const esp_http_client_config_t config = {
      .url = full,
      .method = HTTP_METHOD_POST,
      .timeout_ms = TIMEOUT_MS,
  };
  esp_http_client_handle_t client = esp_http_client_init(&config);
  if (client == NULL) return -1;
  esp_http_client_set_header(client, "Content-Type", "application/json");
  int length = (int)strlen(body);
  if (esp_http_client_open(client, length) == ESP_OK &&
      esp_http_client_write(client, body, length) == length &&
      esp_http_client_fetch_headers(client) >= 0) {
    int read = esp_http_client_read_response(client, response, (int)cap - 1);
    if (read >= 0) {
      response[read] = '\0';
      status = esp_http_client_get_status_code(client);
    }
  }
  esp_http_client_cleanup(client);
  return status;
}

const gadget_transport_hal_t port_transport = {NULL,    ws_connect, ws_send,
                                               ws_poll, ws_close,   http_post};
