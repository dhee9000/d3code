#ifndef GADGET_UI_FONTS_H
#define GADGET_UI_FONTS_H

/* Atkinson Hyperlegible Next for Western and Central European text, in fonts/, written by
   tools/gen-fonts.sh: Medium for running text (12, 14, 16, 20) and SemiBold for titles (14b,
   16b, 22b), each with the Phosphor marks below. A board builds only what its layout draws
   with: `tall` and `wide` use 12, 14, 14b and 16b; `round` uses 16, 20 and 22b from 400 px
   across and 12, 14 and 14b below. Compile with -DGADGET_FONT_20=0 (or 12, 16, 14B, 16B, 22B)
   to leave one out; text of that size then uses the nearest one that is built. 14 is always
   built. */

#include "lvgl.h"

#ifndef GADGET_FONT_12
#define GADGET_FONT_12 1
#endif
#ifndef GADGET_FONT_16
#define GADGET_FONT_16 1
#endif
#ifndef GADGET_FONT_20
#define GADGET_FONT_20 1
#endif
#ifndef GADGET_FONT_14B
#define GADGET_FONT_14B 1
#endif
#ifndef GADGET_FONT_16B
#define GADGET_FONT_16B 1
#endif
#ifndef GADGET_FONT_22B
#define GADGET_FONT_22B 1
#endif

/* A board with flash to spare names one more font, for CJK say, with
   -DGADGET_FONT_FALLBACK=my_font and links it. Every size looks there for what it lacks. */
#ifdef GADGET_FONT_FALLBACK
LV_FONT_DECLARE(GADGET_FONT_FALLBACK)
#define GADGET_FONT_FALLBACK_PTR (&GADGET_FONT_FALLBACK)
#else
#define GADGET_FONT_FALLBACK_PTR NULL
#endif

LV_FONT_DECLARE(gadget_font_14)
#define UI_FONT_14 (&gadget_font_14)

#if GADGET_FONT_12
LV_FONT_DECLARE(gadget_font_12)
#define UI_FONT_12 (&gadget_font_12)
#else
#define UI_FONT_12 UI_FONT_14
#endif

#if GADGET_FONT_16
LV_FONT_DECLARE(gadget_font_16)
#define UI_FONT_16 (&gadget_font_16)
#else
#define UI_FONT_16 UI_FONT_14
#endif

#if GADGET_FONT_20
LV_FONT_DECLARE(gadget_font_20)
#define UI_FONT_20 (&gadget_font_20)
#else
#define UI_FONT_20 UI_FONT_16
#endif

#if GADGET_FONT_14B
LV_FONT_DECLARE(gadget_font_14b)
#define UI_FONT_14B (&gadget_font_14b)
#else
#define UI_FONT_14B UI_FONT_14
#endif

#if GADGET_FONT_16B
LV_FONT_DECLARE(gadget_font_16b)
#define UI_FONT_16B (&gadget_font_16b)
#else
#define UI_FONT_16B UI_FONT_14B
#endif

#if GADGET_FONT_22B
LV_FONT_DECLARE(gadget_font_22b)
#define UI_FONT_22B (&gadget_font_22b)
#else
#define UI_FONT_22B UI_FONT_16B
#endif

/* The marks every size carries, as UTF-8 for use inside a string. U+F100 onwards is where
   gen-fonts.sh puts them; the arrows sit at their own code points, U+2190 to U+2193. */
#define UI_ICON_ONLINE "\xEF\x84\x80"
#define UI_ICON_CONNECTING "\xEF\x84\x81"
#define UI_ICON_OFFLINE "\xEF\x84\x82"
#define UI_ICON_NEEDS_YOU "\xEF\x84\x83"
#define UI_ICON_QUIET "\xEF\x84\x84"
#define UI_ICON_BATTERY_0 "\xEF\x84\x85"
#define UI_ICON_BATTERY_1 "\xEF\x84\x86"
#define UI_ICON_BATTERY_2 "\xEF\x84\x87"
#define UI_ICON_BATTERY_3 "\xEF\x84\x88"
#define UI_ICON_BATTERY_4 "\xEF\x84\x89"
#define UI_ICON_CHARGING "\xEF\x84\x8A"
#define UI_ICON_WORKING "\xEF\x84\x8B"
#define UI_ICON_APPROVAL "\xEF\x84\x8C"
#define UI_ICON_QUESTION "\xEF\x84\x8D"
#define UI_ICON_DONE "\xEF\x84\x8E"
#define UI_ICON_FAILED "\xEF\x84\x8F"
#define UI_ICON_BACK "\xEF\x84\x90"
#define UI_ICON_UNPAIRED "\xEF\x84\x91"

#endif
