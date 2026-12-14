/* Plain ws:// and http:// over POSIX sockets: enough of RFC 6455 and HTTP/1.1 for a LAN gadget.
   The handshake's Sec-WebSocket-Accept is not verified and there is no TLS. */

#include <errno.h>
#include <fcntl.h>
#include <netdb.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <unistd.h>

#include "host.h"

#define CONNECT_TIMEOUT_MS 3000
#define IO_TIMEOUT_MS 5000
#define RX_SIZE 8192

static struct {
  int fd;
  bool open;
  bool eof;
  gadget_link_event_t pending;
  unsigned char rx[RX_SIZE];
  size_t rx_len;
  char message[GADGET_MAX_FRAME_BYTES + 1];
  size_t message_len;
  int message_opcode;
} ws = {.fd = -1};

/* GADGET_SIM_TRACE=1 logs every frame in both directions. */
static bool trace(void) {
  static int enabled = -1;
  if (enabled < 0) enabled = getenv("GADGET_SIM_TRACE") != NULL;
  return enabled == 1;
}

static bool wait_fd(int fd, short events, int timeout_ms) {
  struct pollfd waiting = {.fd = fd, .events = events};
  return poll(&waiting, 1, timeout_ms) > 0 && (waiting.revents & (events | POLLHUP)) != 0;
}

static bool write_all(int fd, const void *data, size_t length) {
  const char *bytes = data;
  while (length > 0) {
    ssize_t sent = send(fd, bytes, length, 0);
    if (sent > 0) {
      bytes += sent;
      length -= (size_t)sent;
    } else if (sent < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
      if (!wait_fd(fd, POLLOUT, IO_TIMEOUT_MS)) return false;
    } else if (sent < 0 && errno == EINTR) {
      continue;
    } else {
      return false;
    }
  }
  return true;
}

/* http://host[:port], ws://host[:port], or a bare host[:port]. */
static bool parse_url(const char *url, char *host_name, size_t cap, char *port, size_t port_cap) {
  const char *start = strstr(url, "://");
  start = start != NULL ? start + 3 : url;
  size_t length = strcspn(start, "/");
  const char *colon = memchr(start, ':', length);
  size_t host_length = colon != NULL ? (size_t)(colon - start) : length;
  if (host_length == 0 || host_length >= cap) return false;
  memcpy(host_name, start, host_length);
  host_name[host_length] = '\0';
  if (colon != NULL) {
    size_t port_length = length - host_length - 1;
    if (port_length == 0 || port_length >= port_cap) return false;
    memcpy(port, colon + 1, port_length);
    port[port_length] = '\0';
  } else {
    snprintf(port, port_cap, "80");
  }
  return true;
}

static int open_socket(const char *url, char *host_header, size_t cap) {
  char host_name[128], port[8];
  struct addrinfo hints = {.ai_socktype = SOCK_STREAM};
  struct addrinfo *addresses = NULL;
  int fd = -1;
  if (!parse_url(url, host_name, sizeof(host_name), port, sizeof(port))) return -1;
  snprintf(host_header, cap, "%s:%s", host_name, port);
  if (getaddrinfo(host_name, port, &hints, &addresses) != 0) return -1;
  for (struct addrinfo *address = addresses; address != NULL && fd < 0;
       address = address->ai_next) {
    int candidate = socket(address->ai_family, address->ai_socktype, address->ai_protocol);
    if (candidate < 0) continue;
    fcntl(candidate, F_SETFL, fcntl(candidate, F_GETFL, 0) | O_NONBLOCK);
#ifdef SO_NOSIGPIPE
    setsockopt(candidate, SOL_SOCKET, SO_NOSIGPIPE, &(int){1}, sizeof(int));
#endif
    int result = connect(candidate, address->ai_addr, address->ai_addrlen);
    int error = 0;
    socklen_t error_size = sizeof(error);
    if (result == 0 ||
        (errno == EINPROGRESS && wait_fd(candidate, POLLOUT, CONNECT_TIMEOUT_MS) &&
         getsockopt(candidate, SOL_SOCKET, SO_ERROR, &error, &error_size) == 0 && error == 0)) {
      fd = candidate;
    } else {
      close(candidate);
    }
  }
  freeaddrinfo(addresses);
  return fd;
}

/* Reads until the blank line that ends the headers. Returns the header length, with whatever
   followed it left in the buffer after that. */
static size_t read_headers(int fd, char *buffer, size_t cap, size_t *length) {
  *length = 0;
  while (*length + 1 < cap) {
    buffer[*length] = '\0';
    char *end = strstr(buffer, "\r\n\r\n");
    if (end != NULL) return (size_t)(end - buffer) + 4;
    if (!wait_fd(fd, POLLIN, IO_TIMEOUT_MS)) return 0;
    ssize_t got = recv(fd, buffer + *length, cap - 1 - *length, 0);
    if (got <= 0) return 0;
    *length += (size_t)got;
  }
  return 0;
}

static int status_of(const char *response) {
  return strncmp(response, "HTTP/1.", 7) == 0 && strlen(response) >= 12 ? atoi(response + 9) : -1;
}

static void base64(const unsigned char *in, size_t length, char *out) {
  static const char table[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  size_t o = 0;
  for (size_t i = 0; i < length; i += 3) {
    unsigned value = (unsigned)in[i] << 16;
    if (i + 1 < length) value |= (unsigned)in[i + 1] << 8;
    if (i + 2 < length) value |= in[i + 2];
    out[o++] = table[(value >> 18) & 63];
    out[o++] = table[(value >> 12) & 63];
    out[o++] = i + 1 < length ? table[(value >> 6) & 63] : '=';
    out[o++] = i + 2 < length ? table[value & 63] : '=';
  }
  out[o] = '\0';
}

static void ws_reset(void) {
  if (ws.fd >= 0) close(ws.fd);
  ws.fd = -1;
  ws.open = false;
  ws.eof = false;
  ws.rx_len = 0;
  ws.message_len = 0;
  ws.message_opcode = 0;
}

static void ws_connect(void *ctx, const char *url, const char *token) {
  char host_header[160], request[768], response[2048], key[32];
  unsigned char nonce[16];
  size_t length = 0;
  (void)ctx;
  ws_reset();
  ws.pending = GADGET_LINK_CLOSED;
  ws.fd = open_socket(url, host_header, sizeof(host_header));
  if (ws.fd < 0) {
    host_log("link: cannot reach %s", url);
    return;
  }
  for (size_t i = 0; i < sizeof(nonce); i++) nonce[i] = (unsigned char)host_random();
  base64(nonce, sizeof(nonce), key);
  int request_length = snprintf(request, sizeof(request),
                                "GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\n"
                                "Connection: Upgrade\r\nSec-WebSocket-Key: %s\r\n"
                                "Sec-WebSocket-Version: 13\r\nAuthorization: Bearer %s\r\n\r\n",
                                GADGET_SOCKET_PATH, host_header, key, token);
  size_t headers = 0;
  if (request_length < (int)sizeof(request) && write_all(ws.fd, request, (size_t)request_length)) {
    headers = read_headers(ws.fd, response, sizeof(response), &length);
  }
  int status = headers > 0 ? status_of(response) : -1;
  if (status != 101) {
    host_log("link: upgrade answered %d", status);
    ws_reset();
    if (status == 401) ws.pending = GADGET_LINK_REJECTED;
    return;
  }
  memcpy(ws.rx, response + headers, length - headers);
  ws.rx_len = length - headers;
  ws.open = true;
  ws.pending = GADGET_LINK_OPENED;
  host_log("link: open");
}

static bool ws_write_frame(int opcode, const void *payload, size_t length) {
  unsigned char frame[14 + GADGET_MAX_FRAME_BYTES];
  unsigned char mask[4];
  size_t header = 2;
  if (!ws.open || length > GADGET_MAX_FRAME_BYTES) return false;
  frame[0] = (unsigned char)(0x80 | opcode);
  if (length < 126) {
    frame[1] = (unsigned char)(0x80 | length);
  } else {
    frame[1] = 0x80 | 126;
    frame[2] = (unsigned char)(length >> 8);
    frame[3] = (unsigned char)length;
    header = 4;
  }
  for (int i = 0; i < 4; i++) frame[header + (size_t)i] = mask[i] = (unsigned char)host_random();
  header += 4;
  for (size_t i = 0; i < length; i++) {
    frame[header + i] = ((const unsigned char *)payload)[i] ^ mask[i % 4];
  }
  return write_all(ws.fd, frame, header + length);
}

static bool ws_send(void *ctx, const char *text, size_t length) {
  (void)ctx;
  if (trace()) host_log("tx: %.*s", (int)length, text);
  return ws_write_frame(0x1, text, length);
}

static void ws_close(void *ctx) {
  (void)ctx;
  if (ws.open) {
    unsigned char going_away[2] = {0x03, 0xE9};
    ws_write_frame(0x8, going_away, sizeof(going_away));
    host_log("link: closed");
  }
  ws_reset();
  ws.pending = GADGET_LINK_NONE;
}

static gadget_link_event_t ws_fail(const char *why) {
  host_log("link: %s", why);
  ws_reset();
  return GADGET_LINK_CLOSED;
}

static gadget_link_event_t ws_poll(void *ctx, char *buf, size_t cap, size_t *out_length) {
  (void)ctx;
  if (ws.pending != GADGET_LINK_NONE) {
    gadget_link_event_t event = ws.pending;
    ws.pending = GADGET_LINK_NONE;
    return event;
  }
  if (!ws.open) return GADGET_LINK_NONE;

  while (!ws.eof && ws.rx_len < sizeof(ws.rx)) {
    ssize_t got = recv(ws.fd, ws.rx + ws.rx_len, sizeof(ws.rx) - ws.rx_len, 0);
    if (got > 0) {
      ws.rx_len += (size_t)got;
    } else if (got == 0) {
      ws.eof = true;
    } else if (errno == EINTR) {
      continue;
    } else if (errno == EAGAIN || errno == EWOULDBLOCK) {
      break;
    } else {
      ws.eof = true;
    }
  }

  for (;;) {
    if (ws.rx_len < 2) break;
    bool fin = (ws.rx[0] & 0x80) != 0;
    int opcode = ws.rx[0] & 0x0F;
    bool masked = (ws.rx[1] & 0x80) != 0;
    uint64_t length = ws.rx[1] & 0x7F;
    size_t header = 2;
    if (length == 126) {
      if (ws.rx_len < 4) break;
      length = ((uint64_t)ws.rx[2] << 8) | ws.rx[3];
      header = 4;
    } else if (length == 127) {
      if (ws.rx_len < 10) break;
      length = 0;
      for (int i = 0; i < 8; i++) length = (length << 8) | ws.rx[2 + i];
      header = 10;
    }
    if (masked) header += 4;
    if (length > sizeof(ws.rx) - header) return ws_fail("frame too large");
    if (ws.rx_len < header + length) break;

    unsigned char *payload = ws.rx + header;
    if (masked) {
      for (uint64_t i = 0; i < length; i++) payload[i] ^= ws.rx[header - 4 + i % 4];
    }
    gadget_link_event_t event = GADGET_LINK_NONE;
    if (opcode == 0x8) {
      ws_write_frame(0x8, payload, length >= 2 ? 2 : 0);
      return ws_fail("server closed the socket");
    } else if (opcode == 0x9) {
      ws_write_frame(0xA, payload, (size_t)length);
    } else if (opcode <= 0x2) {
      if (opcode != 0x0) {
        ws.message_opcode = opcode;
        ws.message_len = 0;
      }
      if (ws.message_len + length > GADGET_MAX_FRAME_BYTES) return ws_fail("message too large");
      memcpy(ws.message + ws.message_len, payload, (size_t)length);
      ws.message_len += (size_t)length;
      if (fin && ws.message_opcode == 0x1 && ws.message_len < cap) {
        memcpy(buf, ws.message, ws.message_len);
        buf[ws.message_len] = '\0';
        *out_length = ws.message_len;
        if (trace()) host_log("rx: %s", buf);
        event = GADGET_LINK_FRAME;
      }
      if (fin) ws.message_len = 0;
    }
    memmove(ws.rx, payload + length, ws.rx_len - header - (size_t)length);
    ws.rx_len -= header + (size_t)length;
    if (event != GADGET_LINK_NONE) return event;
  }
  return ws.eof ? ws_fail("connection lost") : GADGET_LINK_NONE;
}

static size_t unchunk(char *body, size_t length) {
  size_t in = 0, out = 0;
  while (in < length) {
    char *end = NULL;
    unsigned long size = strtoul(body + in, &end, 16);
    char *line_end = strstr(body + in, "\r\n");
    if (end == body + in || line_end == NULL || size == 0) break;
    in = (size_t)(line_end - body) + 2;
    if (in + size > length) size = length - in;
    memmove(body + out, body + in, size);
    out += size;
    in += size + 2;
  }
  body[out] = '\0';
  return out;
}

static const char *header_value(const char *headers, const char *name) {
  size_t name_length = strlen(name);
  for (const char *line = strstr(headers, "\r\n"); line != NULL; line = strstr(line + 2, "\r\n")) {
    if (strncasecmp(line + 2, name, name_length) == 0 && line[2 + name_length] == ':') {
      const char *value = line + 3 + name_length;
      while (*value == ' ') value++;
      return value;
    }
  }
  return NULL;
}

static int http_post(void *ctx, const char *url, const char *path, const char *body, char *response,
                     size_t cap) {
  static char buffer[RX_SIZE];
  char host_header[160], request[1024];
  size_t length = 0;
  (void)ctx;
  response[0] = '\0';
  int fd = open_socket(url, host_header, sizeof(host_header));
  if (fd < 0) return -1;
  int request_length = snprintf(request, sizeof(request),
                                "POST %s HTTP/1.1\r\nHost: %s\r\nContent-Type: application/json\r\n"
                                "Content-Length: %zu\r\nConnection: close\r\n\r\n%s",
                                path, host_header, strlen(body), body);
  size_t headers = 0;
  if (request_length < (int)sizeof(request) && write_all(fd, request, (size_t)request_length)) {
    headers = read_headers(fd, buffer, sizeof(buffer), &length);
  }
  if (headers == 0) {
    close(fd);
    return -1;
  }
  int status = status_of(buffer);
  buffer[headers - 2] = '\0';
  const char *declared = header_value(buffer, "Content-Length");
  const char *encoding = header_value(buffer, "Transfer-Encoding");
  bool chunked = encoding != NULL && strncasecmp(encoding, "chunked", 7) == 0;
  size_t wanted = declared != NULL ? headers + strtoul(declared, NULL, 10) : sizeof(buffer) - 1;
  if (wanted > sizeof(buffer) - 1) wanted = sizeof(buffer) - 1;
  while (length < wanted) {
    buffer[length] = '\0';
    if (chunked && length >= headers + 5 && strcmp(buffer + length - 5, "0\r\n\r\n") == 0) break;
    if (!wait_fd(fd, POLLIN, IO_TIMEOUT_MS)) break;
    ssize_t got = recv(fd, buffer + length, wanted - length, 0);
    if (got <= 0) break;
    length += (size_t)got;
  }
  close(fd);
  buffer[length] = '\0';
  size_t body_length = chunked ? unchunk(buffer + headers, length - headers) : length - headers;
  if (body_length >= cap) return -1;
  memcpy(response, buffer + headers, body_length);
  response[body_length] = '\0';
  return status;
}

const gadget_transport_hal_t host_transport = {NULL,    ws_connect, ws_send,
                                               ws_poll, ws_close,   http_post};
