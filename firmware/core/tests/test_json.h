#ifndef GADGET_TEST_JSON_H
#define GADGET_TEST_JSON_H

/* Just enough JSON for tests to read the fixtures and compare frames by meaning. */

#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

#define JSMN_STATIC
#define JSMN_STRICT
#include "jsmn.h"

#define TJ_MAX_TOKENS 512

typedef struct {
  const char *js;
  jsmntok_t tokens[TJ_MAX_TOKENS];
  int count;
} tj_doc;

static bool tj_parse(tj_doc *doc, const char *js, size_t length) {
  jsmn_parser parser;
  jsmn_init(&parser);
  doc->js = js;
  doc->count = jsmn_parse(&parser, js, length, doc->tokens, TJ_MAX_TOKENS);
  return doc->count > 0;
}

static int tj_skip(const tj_doc *doc, int index) {
  int open = 1;
  while (open > 0) {
    open += doc->tokens[index].size - 1;
    index++;
  }
  return index;
}

static size_t tj_text(const tj_doc *doc, int index, char *out, size_t cap) {
  const char *in = doc->js + doc->tokens[index].start;
  const char *end = doc->js + doc->tokens[index].end;
  size_t length = 0;
  while (in < end && length + 4 < cap) {
    char c = *in++;
    if (c == '\\' && doc->tokens[index].type == JSMN_STRING) {
      c = *in++;
      if (c == 'n') {
        c = '\n';
      } else if (c == 't') {
        c = '\t';
      } else if (c == 'u') {
        char hex[5] = {in[0], in[1], in[2], in[3], 0};
        unsigned long point = strtoul(hex, NULL, 16);
        in += 4;
        if (point >= 0x800) {
          out[length++] = (char)(0xE0 | (point >> 12));
          out[length++] = (char)(0x80 | ((point >> 6) & 0x3F));
          c = (char)(0x80 | (point & 0x3F));
        } else if (point >= 0x80) {
          out[length++] = (char)(0xC0 | (point >> 6));
          c = (char)(0x80 | (point & 0x3F));
        } else {
          c = (char)point;
        }
      }
    }
    out[length++] = c;
  }
  out[length] = '\0';
  return length;
}

static int tj_get(const tj_doc *doc, int object, const char *key) {
  char name[64];
  int index = object + 1;
  if (object < 0 || doc->tokens[object].type != JSMN_OBJECT) return -1;
  for (int pair = 0; pair < doc->tokens[object].size; pair++) {
    tj_text(doc, index, name, sizeof(name));
    if (strcmp(name, key) == 0) return index + 1;
    index = tj_skip(doc, index + 1);
  }
  return -1;
}

/* The index-th element of an array token. */
static int tj_item(const tj_doc *doc, int array, int item) {
  int index = array + 1;
  if (array < 0 || item >= doc->tokens[array].size) return -1;
  while (item-- > 0) index = tj_skip(doc, index);
  return index;
}

static long long tj_int(const tj_doc *doc, int index) {
  char text[32];
  tj_text(doc, index, text, sizeof(text));
  return strtoll(text, NULL, 10);
}

static bool tj_true(const tj_doc *doc, int index) {
  return index >= 0 && doc->js[doc->tokens[index].start] == 't';
}

static bool tj_equal(const tj_doc *a, int ia, const tj_doc *b, int ib) {
  static char left[4096], right[4096];
  const jsmntok_t *ta = &a->tokens[ia];
  const jsmntok_t *tb = &b->tokens[ib];
  if (ta->type != tb->type || ta->size != tb->size) return false;
  if (ta->type == JSMN_OBJECT) {
    int key = ia + 1;
    for (int pair = 0; pair < ta->size; pair++) {
      char name[64];
      tj_text(a, key, name, sizeof(name));
      int other = tj_get(b, ib, name);
      if (other < 0 || !tj_equal(a, key + 1, b, other)) return false;
      key = tj_skip(a, key + 1);
    }
    return true;
  }
  if (ta->type == JSMN_ARRAY) {
    for (int item = 0; item < ta->size; item++) {
      if (!tj_equal(a, tj_item(a, ia, item), b, tj_item(b, ib, item))) return false;
    }
    return true;
  }
  tj_text(a, ia, left, sizeof(left));
  tj_text(b, ib, right, sizeof(right));
  return strcmp(left, right) == 0;
}

#endif
