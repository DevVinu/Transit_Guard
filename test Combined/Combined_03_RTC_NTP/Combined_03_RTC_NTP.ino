#include <WiFi.h>
#include <Wire.h>
#include <RTClib.h>
#include <time.h>

#define WIFI_SSID           "YOUR_WIFI_SSID"
#define WIFI_PASSWORD       "YOUR_WIFI_PASSWORD"
#define GMT_OFFSET_SEC      19800 // +05:30 (Sri Lanka / India)
#define DAYLIGHT_OFFSET_SEC 0

RTC_DS3231 rtc;

void setup() {
  Serial.begin(115200);
  delay(1000);
  Wire.begin(21, 22);

  Serial.println("=== RTC + NTP (time.h) COMBINED TEST ===");

  if (!rtc.begin()) {
    Serial.println("DS3231 not found!");
    while (1) delay(1000);
  }
  Serial.println("DS3231 RTC OK");

  Serial.print("Connecting to Wi-Fi");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 10000) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET_SEC, "pool.ntp.org", "time.nist.gov");
    struct tm timeinfo;
    if (getLocalTime(&timeinfo, 5000)) {
      rtc.adjust(DateTime(timeinfo.tm_year + 1900, timeinfo.tm_mon + 1, timeinfo.tm_mday,
                          timeinfo.tm_hour, timeinfo.tm_min, timeinfo.tm_sec));
      Serial.println("RTC synced from internet (NTP)!");
    } else {
      Serial.println("Failed to get NTP time.");
    }
  } else {
    Serial.println("No Wi-Fi -> Reading existing RTC time.");
  }
}

void loop() {
  DateTime now = rtc.now();
  Serial.printf("RTC Time: %04d-%02d-%02d %02d:%02d:%02d\n",
                now.year(), now.month(), now.day(),
                now.hour(), now.minute(), now.second());
  delay(1000);
}
