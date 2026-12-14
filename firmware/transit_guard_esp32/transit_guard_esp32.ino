// Main Tab: Transit Guard ESP32 Firmware

#include <WiFi.h>
#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <BH1750.h>
#include <Adafruit_BMP280.h>
#include <RTClib.h>
#include <TinyGPSPlus.h>
#include <Firebase_ESP_Client.h>
#include <time.h>

#define WIFI_SSID             "404"
#define WIFI_PASSWORD         "11111111"
#define API_KEY               "AIzaSyBzI9l1vOoIpTzsYSbjZFPBwonYhBmg7Co"
#define DATABASE_URL          "https://transitguard-aa784-default-rtdb.asia-southeast1.firebasedatabase.app/"
#define FIREBASE_PROJECT_ID   "transitguard-aa784"
#define USER_EMAIL            "vinudana@gmail.com"
#define USER_PASSWORD         "123456"

#define SD_CS_PIN             5
#define MQ_PIN                34
#define GMT_OFFSET_SEC        19800
#define FIRESTORE_INTERVAL_MS 60000

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;
BH1750 lightMeter;
Adafruit_BMP280 bmp;
RTC_DS3231 rtc;
TinyGPSPlus gps;

bool bhOk = false, bmpOk = false, rtcOk = false, mpuOk = false, sdOk = false;
bool firebaseStarted = false;
bool rtcSyncedNtp = false;
unsigned long lastSend = 0, lastSample = 0, lastWifiRetry = 0, lastFirestoreSend = 0;
float maxG = 0, ax = 0, ay = 0, az = 0;

void setup() {
  Serial.begin(115200);
  initSensors();
  initSdCard();

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long startWait = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startWait < 6000) {
    delay(250);
  }

  if (WiFi.status() == WL_CONNECTED) {
    startOnlineServices();
  } else {
    Serial.println("No Wi-Fi -> Running in Offline SD Mode.");
  }
}

void loop() {
  while (Serial2.available()) {
    gps.encode(Serial2.read());
  }
  sampleMpu();
  checkWifiConnection();

  if (millis() - lastSend < 2000) return;
  lastSend = millis();

  String ts = getRtcTimestamp();

  float lux = 0.0;
  if (bhOk) lux = lightMeter.readLightLevel();

  float temp = 0.0, press = 0.0, alt = 0.0;
  if (bmpOk) {
    temp  = bmp.readTemperature();
    press = bmp.readPressure() / 100.0F;
    alt   = bmp.readAltitude(1013.25);
  }

  int mqRaw = analogRead(MQ_PIN);
  float mqVolt = (mqRaw / 4095.0) * 3.3;
  float mqSensorVolt = mqVolt * 1.5;

  bool fix = gps.location.isValid();
  double lat = 0.0, lng = 0.0;
  float spd = 0.0;
  if (fix) {
    lat = gps.location.lat();
    lng = gps.location.lng();
    if (gps.speed.isValid()) spd = gps.speed.kmph();
  }
  int sats = 0;
  if (gps.satellites.isValid()) sats = gps.satellites.value();

  saveCsvToSd(ts, lux, temp, press, alt, maxG, mqRaw, mqVolt, fix, lat, lng, spd);

  FirebaseJson json;
  json.set("status/online", true);
  json.set("status/timestamp", ts);
  if (bhOk) json.set("light/lux", lux);
  if (mpuOk) {
    json.set("motion/accel_x", ax);
    json.set("motion/accel_y", ay);
    json.set("motion/accel_z", az);
    json.set("motion/shock_g", maxG);
  }
  if (bmpOk) {
    json.set("environment/temperature", temp);
    json.set("environment/pressure", press);
    json.set("environment/altitude", alt);
  }
  json.set("air_quality/raw", mqRaw);
  json.set("air_quality/voltage", mqVolt);
  json.set("air_quality/sensor_volt", mqSensorVolt);

  json.set("sd/ok", sdOk);
  if (sdOk) {
    json.set("sd/used_mb", (int)(SD.usedBytes() / (1024ULL * 1024ULL)));
    json.set("sd/total_mb", (int)(SD.totalBytes() / (1024ULL * 1024ULL)));
    json.set("sd/queued", SD.exists("/offline_queue.jsonl"));
  }

  json.set("gps/fix", fix);
  json.set("gps/sats", sats);
  if (fix) {
    json.set("gps/lat", lat);
    json.set("gps/lng", lng);
    json.set("gps/speed_kmh", spd);
  }

  bool isOnline = sendToRtdbOrSd(json);
  saveToFirestoreOrSd(isOnline, ts, temp, press, lux, maxG, mqRaw, lat, lng, spd);

  if (isOnline) {
    Serial.print("ONLINE  -> ");
  } else {
    Serial.print("OFFLINE -> ");
  }
  Serial.printf("Shock: %.2fg | MQ: %d | Fix: %s\n", maxG, mqRaw, fix ? "YES" : "NO");

  maxG = 0;
}
