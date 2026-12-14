/* Wi-Fi station. The network is kept by the Wi-Fi driver's own storage, not ours. */

#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

#include "esp_err.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_wifi.h"

#include "port.h"

static const char *TAG = "wifi";
static esp_netif_t *netif;
static atomic_bool configured, connected;

static void on_event(void *ctx, esp_event_base_t base, int32_t id, void *data) {
  (void)ctx;
  if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
    atomic_store(&connected, true);
    ESP_LOGI(TAG, "connected");
  } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
    /* The reason tells a wrong password (15, 204) from a network that is not there (201). */
    ESP_LOGW(TAG, "not joined, reason %d", ((const wifi_event_sta_disconnected_t *)data)->reason);
    atomic_store(&connected, false);
    if (atomic_load(&configured)) esp_wifi_connect();
  } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
    if (atomic_load(&configured)) esp_wifi_connect();
  }
}

void wifi_start(void) {
  wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
  wifi_config_t stored;
  ESP_ERROR_CHECK(esp_netif_init());
  ESP_ERROR_CHECK(esp_event_loop_create_default());
  netif = esp_netif_create_default_wifi_sta();
  ESP_ERROR_CHECK(esp_wifi_init(&init));
  ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_event, NULL));
  ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_event, NULL));
  ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
  atomic_store(&configured,
               esp_wifi_get_config(WIFI_IF_STA, &stored) == ESP_OK && stored.sta.ssid[0] != '\0');
  ESP_ERROR_CHECK(esp_wifi_start());
  /* Modem sleep between beacons costs a little latency and saves most of the radio's power. */
  esp_wifi_set_ps(WIFI_PS_MIN_MODEM);
}

bool wifi_configured(void) {
  return atomic_load(&configured);
}

bool wifi_connected(void) {
  return atomic_load(&connected);
}

bool wifi_set(const char *ssid, const char *password) {
  wifi_config_t config = {0};
  if (ssid[0] == '\0' || strlen(ssid) > sizeof(config.sta.ssid) ||
      strlen(password) > sizeof(config.sta.password)) {
    return false;
  }
  memcpy(config.sta.ssid, ssid, strlen(ssid));
  memcpy(config.sta.password, password, strlen(password));
  atomic_store(&configured, false);
  esp_wifi_disconnect();
  if (esp_wifi_set_config(WIFI_IF_STA, &config) != ESP_OK) return false;
  atomic_store(&configured, true);
  esp_wifi_connect();
  return true;
}

void wifi_forget(void) {
  atomic_store(&configured, false);
  esp_wifi_disconnect();
  esp_wifi_restore();
}

bool wifi_address(char *out, size_t cap) {
  esp_netif_ip_info_t info;
  if (!wifi_connected() || esp_netif_get_ip_info(netif, &info) != ESP_OK) return false;
  snprintf(out, cap, IPSTR, IP2STR(&info.ip));
  return true;
}

int wifi_rssi(void) {
  int rssi = 0;
  return wifi_connected() && esp_wifi_sta_get_rssi(&rssi) == ESP_OK ? rssi : 0;
}
