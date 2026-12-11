

#include <WiFi.h>
#include <Wire.h>
#include <BH1750.h>
#include <Adafruit_BMP280.h>
#include <Firebase_ESP_Client.h>

#define WIFI_SSID     "404"
#define WIFI_PASSWORD "11111111"

#define API_KEY       "AIzaSyBzI9l1vOoIpTzsYSbjZFPBwonYhBmg7Co"
#define DATABASE_URL  "https://transitguard-aa784-default-rtdb.asia-southeast1.firebasedatabase.app/"
#define USER_EMAIL    "vinudana@gmail.com"
#define USER_PASSWORD "123456"

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;
BH1750 lightMeter;
Adafruit_BMP280 bmp;
bool bmpReady = false;

unsigned long lastSend = 0;
unsigned long lastSample = 0;
float maxShockG = 0;
float lastAx = 0, lastAy = 0, lastAz = 0;

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  Wire.setTimeOut(100);

  lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, 0x23, &Wire);

  // Wake up MPU-6050 at 0x69 (AD0 = 3.3V)
  Wire.beginTransmission(0x69);
  Wire.write(0x6B);
  Wire.write(0);
  Wire.endTransmission();


  Wire.beginTransmission(0x69);
  Wire.write(0x1C);
  Wire.write(0x10);
  Wire.endTransmission();

  // Connect Wi-Fi
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWi-Fi Connected!");

  // Connect Firebase
  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;
  auth.user.email = USER_EMAIL;
  auth.user.password = USER_PASSWORD;
  Firebase.begin(&config, &auth);
  Firebase.reconnectNetwork(true);
}

void loop() {
  if (Firebase.ready() && millis() - lastSend > 2000) {
    lastSend = millis();

    // 1. Read BH1750 Light
    float lux = lightMeter.readLightLevel();

    // 2. Read MPU-6050 Accel
    Wire.beginTransmission(0x69);
    Wire.write(0x3B);
    Wire.endTransmission(false);
    Wire.requestFrom(0x69, 6, true);
    float ax = ((int16_t)(Wire.read() << 8 | Wire.read())) / 16384.0;
    float ay = ((int16_t)(Wire.read() << 8 | Wire.read())) / 16384.0;
    float az = ((int16_t)(Wire.read() << 8 | Wire.read())) / 16384.0;
    float shockG = sqrt(ax * ax + ay * ay + az * az);

    // 3. Send to Firebase
    FirebaseJson lightJson;
    lightJson.set("lux", lux);
    lightJson.set("box_open", lux > 15.0);
    Firebase.RTDB.setJSON(&fbdo, "/transit_guard/light", &lightJson);

    FirebaseJson motionJson;
    motionJson.set("accel_x", ax);
    motionJson.set("accel_y", ay);
    motionJson.set("accel_z", az);
    motionJson.set("shock_g", shockG);
    motionJson.set("tamper_alert", shockG > 2.5);
    Firebase.RTDB.setJSON(&fbdo, "/transit_guard/motion", &motionJson);

    Firebase.RTDB.setBool(&fbdo, "/transit_guard/status/online", true);

    Serial.printf("Sent -> Light: %.1f lx | Shock: %.2f g\n", lux, shockG);
  }
}
