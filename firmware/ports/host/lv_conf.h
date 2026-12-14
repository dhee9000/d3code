#ifndef LV_CONF_H
#define LV_CONF_H

/* Only what differs from LVGL's defaults. RGB565 matches the panels the boards use. */
#define LV_COLOR_DEPTH 16
#define LV_MEM_SIZE (256 * 1024U)
#define LV_DEF_REFR_PERIOD 16
#define LV_USE_LOG 0

/* The screens bring their own fonts (core/ui/fonts), so none of LVGL's is linked. */
#define LV_FONT_MONTSERRAT_14 0
#define LV_FONT_CUSTOM_DECLARE LV_FONT_DECLARE(gadget_font_14)
#define LV_FONT_DEFAULT &gadget_font_14

#define LV_BUILD_EXAMPLES 0

#endif
