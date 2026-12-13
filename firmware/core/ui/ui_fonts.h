#ifndef GADGET_UI_FONTS_H
#define GADGET_UI_FONTS_H

/* Montserrat Medium for Western and Central European text, in fonts/, written by
   tools/gen-fonts.sh. A board builds only the sizes its layout draws with: `tall` uses 12, 14
   and 16; `round` uses 16 and 20 from 400 px across and 12 and 14 below. Compile with
   -DGADGET_FONT_20=0 (or 12, or 16) to leave a size out; text of that size then uses the
   nearest one that is built. 14 is always built. */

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

#endif
