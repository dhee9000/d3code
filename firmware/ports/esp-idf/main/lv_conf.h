#ifndef LV_CONF_H
#define LV_CONF_H

/* Everything else is Kconfig (sdkconfig.defaults). The screens bring their own fonts, and
   Kconfig has no way to name one as the default. */
#define LV_FONT_MONTSERRAT_14 0
#define LV_FONT_CUSTOM_DECLARE LV_FONT_DECLARE(gadget_font_14)
#define LV_FONT_DEFAULT &gadget_font_14

#endif
