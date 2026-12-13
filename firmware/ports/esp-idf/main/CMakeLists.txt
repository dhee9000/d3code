set(firmware ${CMAKE_CURRENT_LIST_DIR}/../../..)
file(GLOB core_sources ${firmware}/core/src/*.c)
file(GLOB ui_sources ${firmware}/core/ui/*.c ${firmware}/core/ui/fonts/*.c)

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
    ../boards/${GADGET_BOARD_SUPPORT}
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
)

target_compile_definitions(${COMPONENT_LIB} PUBLIC GADGET_BOARD_FILE="${GADGET_BOARD}.h")
foreach(size ${GADGET_FONT_OMIT})
  target_compile_definitions(${COMPONENT_LIB} PUBLIC GADGET_FONT_${size}=0)
endforeach()
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wshadow)
