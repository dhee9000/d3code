#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define JSMN_STATIC
#define JSMN_STRICT
#include "jsmn.h"

#include "host.h"

#define QUEUE_SIZE 24
#define FRAME_SIZE 768
#define REPLY_DELAY_MS 250

/* Rows beyond the fixtures, so the board shows every phase and an ask long enough to scroll. */
static const char *const extra_rows[] = {
    "{\"t\":\"thread\",\"row\":{\"id\":\"demo-release\",\"title\":\"Ship the release notes\","
    "\"project\":\"website\",\"phase\":\"approval\",\"request\":\"a1b2c3d4e5f6\",\"ask\":\"The "
    "agent "
    "asked to run a command.\\ngit push origin main --force-with-lease\\nThis rewrites the remote "
    "branch, so anyone who pulled since the last release will need to reset. Working directory: "
    "~/Repos/website\",\"at\":1797175040}}",
    /* Accents, typographic punctuation and a decomposed accent, to show what the fonts cover. */
    "{\"t\":\"thread\",\"row\":{\"id\":\"demo-billing\","
    "\"title\":\"Señor Łukasz naïve façade — “quoted” … → done\","
    "\"project\":\"café-Österreich\",\"phase\":\"failed\","
    "\"ask\":\"Ærø, Ålesund et l’été : « ça coûte 5 € », „Größe“ ≤ 3 × 2. "
    "Čeština, żółć, ő, ş, ț, cafe\\u0301. Ελληνικά and русский are not "
    "covered 🙂.\",\"at\":1797175030}}",
    "{\"t\":\"thread\",\"row\":{\"id\":\"demo-settings\",\"title\":\"Refactor the settings page\","
    "\"project\":\"t3code\",\"phase\":\"done\",\"line\":\"Split the page into four panels; all "
    "tests pass.\",\"at\":1797175020}}",
    "{\"t\":\"thread\",\"row\":{\"id\":\"demo-changelog\",\"title\":\"Write the changelog\","
    "\"project\":\"docs\",\"phase\":\"working\",\"line\":\"Reading the last forty merged pull "
    "requests and grouping them by area before drafting the notes for this release.\","
    "\"at\":1797175010}}",
    "{\"t\":\"thread\",\"row\":{\"id\":\"demo-deps\",\"title\":\"Bump dependencies and fix what "
    "breaks\","
    "\"project\":\"infra\",\"phase\":\"working\",\"at\":1797175000}}",
};

static struct {
  char fixtures[16384];
  jsmntok_t tokens[512];
  int server_frames;
  bool open, down;
  gadget_link_event_t pending;
  struct {
    uint64_t due_ms;
    char text[FRAME_SIZE];
  } queue[QUEUE_SIZE];
  int head, count;
} demo;

static void enqueue(const char *text, size_t length, uint64_t delay_ms) {
  if (demo.count == QUEUE_SIZE || length >= FRAME_SIZE) return;
  int tail = (demo.head + demo.count++) % QUEUE_SIZE;
  demo.queue[tail].due_ms = host_now_ms() + delay_ms;
  memcpy(demo.queue[tail].text, text, length);
  demo.queue[tail].text[length] = '\0';
}

static int skip_token(int index) {
  int open = 1;
  while (open > 0) {
    open += demo.tokens[index].size - 1;
    index++;
  }
  return index;
}

bool demo_load(const char *fixtures_path) {
  jsmn_parser parser;
  FILE *file = fopen(fixtures_path, "rb");
  if (file == NULL) return false;
  size_t length = fread(demo.fixtures, 1, sizeof(demo.fixtures) - 1, file);
  fclose(file);
  jsmn_init(&parser);
  int count = jsmn_parse(&parser, demo.fixtures, length, demo.tokens, 512);
  if (count < 3 || demo.tokens[0].type != JSMN_OBJECT) return false;
  for (int index = 1; index < count; index = skip_token(index + 1)) {
    const jsmntok_t *key = &demo.tokens[index];
    if (key->end - key->start == 6 && strncmp(demo.fixtures + key->start, "server", 6) == 0) {
      demo.server_frames = index + 1;
      return demo.tokens[index + 1].type == JSMN_ARRAY;
    }
  }
  return false;
}

static bool token_is(int index, const char *text) {
  size_t length = (size_t)(demo.tokens[index].end - demo.tokens[index].start);
  return strlen(text) == length &&
         strncmp(demo.fixtures + demo.tokens[index].start, text, length) == 0;
}

static bool frame_is(int frame, const char *type) {
  int key = frame + 1;
  for (int pair = 0; pair < demo.tokens[frame].size; pair++) {
    if (token_is(key, "t")) return token_is(key + 1, type);
    key = skip_token(key + 1);
  }
  return false;
}

/* Sends the fixture's server frames of one type, in order. */
static void enqueue_fixtures(const char *type) {
  int frame = demo.server_frames + 1;
  for (int i = 0; i < demo.tokens[demo.server_frames].size; i++) {
    if (frame_is(frame, type)) {
      enqueue(demo.fixtures + demo.tokens[frame].start,
              (size_t)(demo.tokens[frame].end - demo.tokens[frame].start), 0);
    }
    frame = skip_token(frame);
  }
}

static void demo_connect(void *ctx, const char *url, const char *token) {
  (void)ctx;
  (void)url;
  (void)token;
  demo.count = 0;
  demo.open = !demo.down;
  demo.pending = demo.down ? GADGET_LINK_CLOSED : GADGET_LINK_OPENED;
}

static bool field(const char *frame, const char *key, char *out, size_t cap) {
  char needle[24];
  snprintf(needle, sizeof(needle), "\"%s\":", key);
  const char *value = strstr(frame, needle);
  if (value == NULL) return false;
  value += strlen(needle);
  if (*value == '"') value++;
  size_t length = strcspn(value, "\",}");
  if (length >= cap) return false;
  memcpy(out, value, length);
  out[length] = '\0';
  return true;
}

static void reply(const char *format, const char *a, const char *b) {
  char text[FRAME_SIZE];
  int length = snprintf(text, sizeof(text), format, a, b);
  if (length > 0 && length < (int)sizeof(text)) enqueue(text, (size_t)length, REPLY_DELAY_MS);
}

static bool demo_send(void *ctx, const char *frame, size_t length) {
  char type[16], id[16], thread[GADGET_THREAD_ID_SIZE];
  (void)ctx;
  (void)length;
  if (!demo.open || !field(frame, "t", type, sizeof(type))) return false;
  if (strcmp(type, "hello") == 0) {
    enqueue_fixtures("welcome");
    enqueue_fixtures("thread");
    for (size_t i = 0; i < sizeof(extra_rows) / sizeof(extra_rows[0]); i++) {
      enqueue(extra_rows[i], strlen(extra_rows[i]), 0);
    }
    return true;
  }
  if (!field(frame, "id", id, sizeof(id)) || !field(frame, "thread", thread, sizeof(thread))) {
    return true;
  }
  reply("{\"t\":\"ack\",\"id\":%s,\"ok\":true}", id, "");
  if (strcmp(type, "summarize") == 0) {
    reply(
        "{\"t\":\"summary\",\"thread\":\"%s\",\"text\":\"It has edited four files and is running "
        "the "
        "tests. Nothing needs you yet.\"}",
        thread, "");
  } else if (strcmp(type, "status") != 0) {
    reply(
        "{\"t\":\"thread\",\"row\":{\"id\":\"%s\",\"title\":\"Carrying on after your answer\","
        "\"project\":\"demo\",\"phase\":\"%s\",\"at\":1797175100}}",
        thread, strcmp(type, "stop") == 0 ? "done" : "working");
  }
  return true;
}

static gadget_link_event_t demo_poll(void *ctx, char *buf, size_t cap, size_t *length) {
  (void)ctx;
  if (demo.pending != GADGET_LINK_NONE) {
    gadget_link_event_t event = demo.pending;
    demo.pending = GADGET_LINK_NONE;
    return event;
  }
  if (!demo.open || demo.count == 0 || demo.queue[demo.head].due_ms > host_now_ms()) {
    return GADGET_LINK_NONE;
  }
  *length = strlen(demo.queue[demo.head].text);
  if (*length >= cap) return GADGET_LINK_NONE;
  memcpy(buf, demo.queue[demo.head].text, *length + 1);
  demo.head = (demo.head + 1) % QUEUE_SIZE;
  demo.count--;
  return GADGET_LINK_FRAME;
}

static void demo_close(void *ctx) {
  (void)ctx;
  demo.open = false;
  demo.pending = GADGET_LINK_NONE;
  demo.count = 0;
}

static int demo_post(void *ctx, const char *url, const char *path, const char *body, char *response,
                     size_t cap) {
  (void)ctx;
  (void)url;
  (void)path;
  (void)body;
  snprintf(response, cap, "{\"id\":\"demo\",\"name\":\"Demo gadget\",\"token\":\"gdt_demo\"}");
  return 200;
}

static void send_row(const char *id, const char *title, const char *project, const char *phase,
                     const char *line) {
  static int64_t at = 1797175200;
  char text[FRAME_SIZE];
  int length = snprintf(text, sizeof(text),
                        "{\"t\":\"thread\",\"row\":{\"id\":\"%s\",\"title\":\"%s\","
                        "\"project\":\"%s\",\"phase\":\"%s\",\"line\":\"%s\",\"at\":%lld}}",
                        id, title, project, phase, line, (long long)at++);
  if (length > 0 && length < (int)sizeof(text)) enqueue(text, (size_t)length, 0);
}

bool demo_command(const char *verb) {
  if (strcmp(verb, "drop") == 0) {
    demo.down = true;
    if (demo.open) demo.pending = GADGET_LINK_CLOSED;
    demo.open = false;
  } else if (strcmp(verb, "restore") == 0) {
    demo.down = false;
  } else if (strcmp(verb, "revoke") == 0) {
    enqueue_fixtures("bye");
  } else if (strcmp(verb, "version") == 0) {
    reply("{\"t\":\"bye\",\"reason\":\"version\",\"v\":%s%s}", "2", "");
  } else if (strcmp(verb, "calm") == 0) {
    /* Everything waiting is answered and the failure is cleared away, so the idle face can show. */
    send_row("mcp:019d9fbb-44e3-4342-acbe-5f8323ffdd43", "Fix the flaky login test", "t3code",
             "working", "Running the login suite twenty times to catch the flake.");
    send_row("thread-2", "Pick a schema style", "Scratch", "done", "Went with strict schemas.");
    send_row("demo-release", "Ship the release notes", "website", "working",
             "Pushing the branch and opening the release page.");
    reply("{\"t\":\"gone\",\"id\":\"%s\"%s}", "demo-billing", "");
  } else if (strcmp(verb, "finish") == 0) {
    send_row("demo-changelog", "Write the changelog", "docs", "done", "The changelog is written.");
  } else if (strcmp(verb, "fail") == 0) {
    send_row("demo-deps", "Bump dependencies and fix what breaks", "infra", "failed", "");
  } else if (strcmp(verb, "busy") == 0) {
    static int turn;
    send_row("demo-release", "Ship the release notes", "website", "working",
             ++turn % 2 != 0 ? "Waiting for the checks on the release branch."
                             : "Checks passed; tagging the release.");
  } else if (strcmp(verb, "new") == 0) {
    send_row("demo-new", "Profile the slow startup", "t3code", "working",
             "Taking a trace of the first three seconds.");
  } else if (strcmp(verb, "leave") == 0) {
    reply("{\"t\":\"gone\",\"id\":\"%s\"%s}", "demo-deps", "");
  } else {
    return false;
  }
  return true;
}

const gadget_transport_hal_t demo_transport = {NULL,      demo_connect, demo_send,
                                               demo_poll, demo_close,   demo_post};
