
#include <WiFi.h>
#include <Wire.h>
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

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

BH1750 lightMeter;
Adafruit_BMP280 bmp;
RTC_DS3231 rtc;
TinyGPSPlus gps;

bool bhOk, bmpOk, rtcOk, mpuOk;
unsigned long lastSend = 0, lastSample = 0;
float maxG = 0, ax = 0, ay = 0, az = 0;

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  Wire.setTimeOut(100);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);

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

  // Connect Wi-Fi & Firebase
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(500);
  Serial.println("Wi-Fi Connected!");

  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;
  auth.user.email = USER_EMAIL;
  auth.user.password = USER_PASSWORD;
  Firebase.begin(&config, &auth);
  Firebase.reconnectNetwork(true);
}

void loop() {
  //Read GPS 
  while (Serial2.available()) gps.encode(Serial2.read());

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

  // Upload raw readings to Firebase every 2 seconds
  if (Firebase.ready() && millis() - lastSend >= 2000) {
    lastSend = millis();
    FirebaseJson json;
    json.set("status/online", true);

    if (rtcOk) {
      DateTime now = rtc.now();
      char ts[20];
      snprintf(ts, sizeof(ts), "%04d-%02d-%02d %02d:%02d:%02d",
               now.year(), now.month(), now.day(), now.hour(), now.minute(), now.second());
      json.set("status/timestamp", ts);
    }

    if (bhOk) json.set("light/lux", lightMeter.readLightLevel());

    if (mpuOk) {
      json.set("motion/accel_x", ax);
      json.set("motion/accel_y", ay);
      json.set("motion/accel_z", az);
      json.set("motion/shock_g", maxG);
    }

    if (bmpOk) {
      json.set("environment/temperature", bmp.readTemperature());
      json.set("environment/pressure", bmp.readPressure() / 100.0F);
      json.set("environment/altitude", bmp.readAltitude(1013.25));
    }

    bool fix = gps.location.isValid();
    json.set("gps/fix", fix);
    json.set("gps/sats", gps.satellites.isValid() ? (int)gps.satellites.value() : 0);
    if (fix) {
      json.set("gps/lat", gps.location.lat());
      json.set("gps/lng", gps.location.lng());
      json.set("gps/speed_kmh", gps.speed.isValid() ? gps.speed.kmph() : 0.0);
    }

    Firebase.RTDB.updateNode(&fbdo, "/transit_guard", &json);
    Serial.printf("Uploaded -> Shock: %.2fg | Fix: %s\n", maxG, fix ? "YES" : "NO");
    maxG = 0;
  }
}
