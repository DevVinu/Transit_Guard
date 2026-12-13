#include <WiFi.h>
#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <BH1750.h>
#include <Adafruit_BMP280.h>
#include <RTClib.h>
#include <TinyGPSPlus.h>
#include <Firebase_ESP_Client.h>

#define WIFI_SSID     "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

#define API_KEY       "YOUR_FIREBASE_WEB_API_KEY"
#define DATABASE_URL  "https://YOUR_PROJECT-default-rtdb.asia-southeast1.firebasedatabase.app/"
#define USER_EMAIL    "YOUR_FIREBASE_AUTH_EMAIL"
#define USER_PASSWORD "YOUR_FIREBASE_AUTH_PASSWORD"

#define SD_CS_PIN     5
#define MQ_PIN        34

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

BH1750 lightMeter;
Adafruit_BMP280 bmp;
RTC_DS3231 rtc;
TinyGPSPlus gps;

bool bhOk, bmpOk, rtcOk, mpuOk, sdOk;
bool firebaseStarted = false;
unsigned long lastSend = 0, lastSample = 0, lastWifiRetry = 0;
float maxG = 0, ax = 0, ay = 0, az = 0;

// Queue helper: appends one JSON line to /offline_queue.jsonl on SD
void queueOfflineReading(const String &jsonStr) {
  if (!sdOk) return;
  File q = SD.open("/offline_queue.jsonl", FILE_APPEND);
  if (q) {
    q.println(jsonStr);
    q.close();
  }
}

// Permanent CSV log helper: appends every reading to /transit_log.csv
void appendCsvLog(const char *ts, float lux, float temp, float press, float alt,
                  float shock, int mqRaw, float mqVolt, bool fix, double lat, double lng, float spd) {
  if (!sdOk) return;
  bool newFile = !SD.exists("/transit_log.csv");
  File f = SD.open("/transit_log.csv", FILE_APPEND);
  if (!f) return;
  if (newFile) {
    f.println("timestamp,lux,temp_c,pressure_hpa,altitude_m,shock_g,mq_raw,mq_volt,gps_fix,lat,lng,speed_kmh");
  }
  f.printf("%s,%.2f,%.2f,%.2f,%.2f,%.2f,%d,%.3f,%d,%.6f,%.6f,%.2f\n",
           ts, lux, temp, press, alt, shock, mqRaw, mqVolt, fix ? 1 : 0, lat, lng, spd);
  f.close();
}

// Uploads buffered offline readings to /transit_guard_history when Wi-Fi & Firebase are ready
void syncOfflineQueue() {
  if (!sdOk || !firebaseStarted || WiFi.status() != WL_CONNECTED || !Firebase.ready()) return;
  if (!SD.exists("/offline_queue.jsonl")) return;

  File q = SD.open("/offline_queue.jsonl", FILE_READ);
  if (!q) return;

  // Read remaining lines if any fail mid-sync
  String remaining = "";
  int uploaded = 0;
  bool failed = false;

  while (q.available()) {
    String line = q.readStringUntil('\n');
    line.trim();
    if (line.length() == 0) continue;

    if (!failed && WiFi.status() == WL_CONNECTED && Firebase.ready()) {
      FirebaseJson queuedJson;
      queuedJson.setJsonData(line);
      if (Firebase.RTDB.pushJSON(&fbdo, "/transit_guard_history", &queuedJson)) {
        uploaded++;
      } else {
        failed = true;
        remaining += line + "\n";
      }
    } else {
      remaining += line + "\n";
    }

    // Keep GPS & MPU responsive during large syncs (sync up to 5 per cycle)
    if (uploaded >= 5 && q.available()) {
      while (q.available()) {
        String rest = q.readStringUntil('\n');
        rest.trim();
        if (rest.length() > 0) remaining += rest + "\n";
      }
      break;
    }
  }
  q.close();

  SD.remove("/offline_queue.jsonl");
  if (remaining.length() > 0) {
    File out = SD.open("/offline_queue.jsonl", FILE_WRITE);
    if (out) {
      out.print(remaining);
      out.close();
    }
  }

  if (uploaded > 0) {
    Serial.printf("Synced %d offline reading(s) to Firebase history.\n", uploaded);
  }
}

void startFirebaseIfConnected() {
  if (firebaseStarted || WiFi.status() != WL_CONNECTED) return;
  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;
  auth.user.email = USER_EMAIL;
  auth.user.password = USER_PASSWORD;
  config.timeout.serverResponse = 10 * 1000;
  Firebase.begin(&config, &auth);
  Firebase.reconnectNetwork(true);
  firebaseStarted = true;
  Serial.println("Firebase initialized.");
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  Wire.setTimeOut(100);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
  analogReadResolution(12);

  // Start I2C sensors
  bhOk  = lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, 0x23, &Wire);
  bmpOk = bmp.begin(0x76) || bmp.begin(0x77);
  rtcOk = rtc.begin(&Wire);
  if (rtcOk && rtc.lostPower()) rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));

  // Wake MPU-6050 (0x69) & set +-8g range
  Wire.beginTransmission(0x69);
  Wire.write(0x6B);
  Wire.write(0);
  mpuOk = (Wire.endTransmission() == 0);
  if (mpuOk) {
    Wire.beginTransmission(0x69);
    Wire.write(0x1C);
    Wire.write(0x10);
    Wire.endTransmission();
  }

  // Start MicroSD card (CS = GPIO 5)
  sdOk = SD.begin(SD_CS_PIN);
  Serial.println(sdOk ? "SD Card Ready!" : "SD Card failed or missing.");

  // Non-blocking Wi-Fi start (wait up to 6s so offline boot still logs to SD)
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long wifiStart = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - wifiStart < 6000) {
    delay(250);
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("Wi-Fi Connected!");
    startFirebaseIfConnected();
  } else {
    Serial.println("No Wi-Fi at boot -> Running in offline SD logging mode.");
  }
}

void loop() {
  // Read GPS
  while (Serial2.available()) gps.encode(Serial2.read());

  // Reconnect Wi-Fi periodically if offline
  if (WiFi.status() != WL_CONNECTED && millis() - lastWifiRetry >= 15000) {
    lastWifiRetry = millis();
    WiFi.reconnect();
  } else if (WiFi.status() == WL_CONNECTED && !firebaseStarted) {
    Serial.println("Wi-Fi Reconnected!");
    startFirebaseIfConnected();
  }

  // MPU-6050 every 5ms
  if (mpuOk && millis() - lastSample >= 5) {
    lastSample = millis();
    Wire.beginTransmission(0x69);
    Wire.write(0x3B);
    Wire.endTransmission(false);
    Wire.requestFrom(0x69, 6, true);
    ax = ((int16_t)(Wire.read() << 8 | Wire.read())) / 4096.0;
    ay = ((int16_t)(Wire.read() << 8 | Wire.read())) / 4096.0;
    az = ((int16_t)(Wire.read() << 8 | Wire.read())) / 4096.0;
    float g = sqrt(ax * ax + ay * ay + az * az);
    if (g > maxG) maxG = g;
  }

  // Read, log to SD, and upload/queue every 2 seconds
  if (millis() - lastSend >= 2000) {
    lastSend = millis();
    FirebaseJson json;
    json.set("status/online", true);

    char ts[20] = "0000-00-00 00:00:00";
    if (rtcOk) {
      DateTime now = rtc.now();
      snprintf(ts, sizeof(ts), "%04d-%02d-%02d %02d:%02d:%02d",
               now.year(), now.month(), now.day(), now.hour(), now.minute(), now.second());
    }
    json.set("status/timestamp", ts);

    float lux = bhOk ? lightMeter.readLightLevel() : 0.0;
    if (bhOk) json.set("light/lux", lux);

    if (mpuOk) {
      json.set("motion/accel_x", ax);
      json.set("motion/accel_y", ay);
      json.set("motion/accel_z", az);
      json.set("motion/shock_g", maxG);
    }

    float temp = 0.0, press = 0.0, alt = 0.0;
    if (bmpOk) {
      temp = bmp.readTemperature();
      press = bmp.readPressure() / 100.0F;
      alt = bmp.readAltitude(1013.25);
      json.set("environment/temperature", temp);
      json.set("environment/pressure", press);
      json.set("environment/altitude", alt);
    }

    // MQ Gas Sensor (GPIO 34 via 10k + 20k voltage divider)
    int mqRaw = analogRead(MQ_PIN);
    float mqVolt = (mqRaw / 4095.0) * 3.3;
    json.set("air_quality/raw", mqRaw);
    json.set("air_quality/voltage", mqVolt);

    bool fix = gps.location.isValid();
    double lat = fix ? gps.location.lat() : 0.0;
    double lng = fix ? gps.location.lng() : 0.0;
    float spd = (fix && gps.speed.isValid()) ? gps.speed.kmph() : 0.0;

    json.set("gps/fix", fix);
    json.set("gps/sats", gps.satellites.isValid() ? (int)gps.satellites.value() : 0);
    if (fix) {
      json.set("gps/lat", lat);
      json.set("gps/lng", lng);
      json.set("gps/speed_kmh", spd);
    }

    // Always append to permanent SD CSV log
    appendCsvLog(ts, lux, temp, press, alt, maxG, mqRaw, mqVolt, fix, lat, lng, spd);

    // Upload to Firebase if online, otherwise queue on SD for later sync
    bool uploadedOnline = false;
    if (WiFi.status() == WL_CONNECTED && firebaseStarted && Firebase.ready()) {
      syncOfflineQueue();
      uploadedOnline = Firebase.RTDB.updateNode(&fbdo, "/transit_guard", &json);
    }

    if (!uploadedOnline) {
      String rawJson;
      json.toString(rawJson, false);
      queueOfflineReading(rawJson);
      Serial.printf("OFFLINE (Saved to SD) -> Shock: %.2fg | MQ: %d | Fix: %s\n",
                    maxG, mqRaw, fix ? "YES" : "NO");
    } else {
      Serial.printf("ONLINE (Uploaded) -> Shock: %.2fg | MQ: %d | Fix: %s\n",
                    maxG, mqRaw, fix ? "YES" : "NO");
    }

    maxG = 0;
  }
}
