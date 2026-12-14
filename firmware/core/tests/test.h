#ifndef GADGET_TEST_H
#define GADGET_TEST_H

#include <stdio.h>
#include <string.h>

static int test_failures;

#define CHECK(condition)                                          \
  do {                                                            \
    if (!(condition)) {                                           \
      printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #condition); \
      test_failures++;                                            \
    }                                                             \
  } while (0)

#define CHECK_STR(actual, expected)                                                              \
  do {                                                                                           \
    const char *actual_ = (actual);                                                              \
    const char *expected_ = (expected);                                                          \
    if (actual_ == NULL || strcmp(actual_, expected_) != 0) {                                    \
      printf("FAIL %s:%d: \"%s\" != \"%s\"\n", __FILE__, __LINE__, actual_ ? actual_ : "(null)", \
             expected_);                                                                         \
      test_failures++;                                                                           \
    }                                                                                            \
  } while (0)

#define TEST_RESULT() (test_failures == 0 ? (printf("ok\n"), 0) : 1)

#endif
