set(firmware ${CMAKE_CURRENT_LIST_DIR}/../../..)
file(GLOB core_sources ${firmware}/core/src/*.c)
file(GLOB ui_sources ${firmware}/core/ui/*.c ${firmware}/core/ui/fonts/*.c)

# The board's entry in ../boards names what it has; only that is compiled.
idf_build_get_property(panel GADGET_PANEL)
idf_build_get_property(touch GADGET_TOUCH)
idf_build_get_property(power GADGET_POWER)
idf_build_get_property(drivers GADGET_DRIVERS)
idf_build_get_property(defines GADGET_DEFINES)

set(board_sources panels/${panel}.c)
set(board_requires)
if(panel STREQUAL "gc9a01" OR panel STREQUAL "co5300")
  list(APPEND board_requires esp_lcd_${panel})
endif()
if(touch)
  list(APPEND board_sources touch.c touch/${touch}.c)
endif()
if(power)
  list(APPEND board_sources power/${power}.c)
endif()
if(power STREQUAL "adc_battery")
  list(APPEND board_requires esp_adc)
endif()
foreach(driver ${drivers})
  list(APPEND board_sources ${driver}.c)
endforeach()
if("i2c" IN_LIST drivers)
  list(APPEND board_requires esp_driver_i2c)
endif()
if("encoder" IN_LIST drivers)
  list(APPEND board_requires esp_driver_pcnt)
endif()

idf_component_register(
  SRCS
    main.c
    buttons.c
    display.c
    hal.c
    power.c
    setup.c
    transport.c
    wifi.c
    ${board_sources}
    ${core_sources}
    ${ui_sources}
  INCLUDE_DIRS . ${firmware}/core/include ${firmware}/boards
  PRIV_INCLUDE_DIRS ${firmware}/third_party/jsmn
  PRIV_REQUIRES
    esp_app_format
    esp_driver_gpio
    esp_driver_ledc
    esp_driver_spi
    esp_driver_usb_serial_jtag
    esp_event
    esp_http_client
    esp_lcd
    esp_netif
    esp_pm
    esp_timer
    esp_wifi
    nvs_flash
    ${board_requires}
)

target_compile_definitions(${COMPONENT_LIB} PUBLIC GADGET_BOARD_FILE="${GADGET_BOARD}.h" ${defines})
foreach(size ${GADGET_FONT_OMIT})
  target_compile_definitions(${COMPONENT_LIB} PUBLIC GADGET_FONT_${size}=0)
endforeach()
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wshadow)
