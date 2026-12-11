

#include <WiFi.h>
#include <Wire.h>
#include <BH1750.h>
#include <Adafruit_BMP280.h>
#include <Firebase_ESP_Client.h>

#define WIFI_SSID     "404"
#define WIFI_PASSWORD "11111111"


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
  bmpReady = bmp.begin(0x76) || bmp.begin(0x77);

 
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
  /
  if (millis() - lastSample >= 5) {
    lastSample = millis();
    Wire.beginTransmission(0x69);
    Wire.write(0x3B);
    Wire.endTransmission(false);
    Wire.requestFrom(0x69, 6, true);
    lastAx = ((int16_t)(Wire.read() << 8 | Wire.read())) / 4096.0;
    lastAy = ((int16_t)(Wire.read() << 8 | Wire.read())) / 4096.0;
    lastAz = ((int16_t)(Wire.read() << 8 | Wire.read())) / 4096.0;
    float g = sqrt(lastAx * lastAx + lastAy * lastAy + lastAz * lastAz);
    if (g > maxShockG) maxShockG = g;
  }

  if (Firebase.ready() && millis() - lastSend > 2000) {
    lastSend = millis();

    
    float lux = lightMeter.readLightLevel();

    //  shock level
    const char* shockLevel = "NORMAL";
    if (maxShockG >= 4.50)      shockLevel = "EXTREME SHOCK";
    else if (maxShockG >= 3.00) shockLevel = "HEAVY SHOCK";
    else if (maxShockG >= 2.00) shockLevel = "MEDIUM SHOCK";
    else if (maxShockG >= 1.50) shockLevel = "LOW SHOCK";
    else if (maxShockG >= 1.25) shockLevel = "MOVEMENT";

    
    FirebaseJson rootJson;
    rootJson.set("status/online", true);
    rootJson.set("light/lux", lux);
    rootJson.set("light/box_open", lux > 15.0);
    rootJson.set("motion/accel_x", lastAx);
    rootJson.set("motion/accel_y", lastAy);
    rootJson.set("motion/accel_z", lastAz);
    rootJson.set("motion/shock_g", maxShockG);
    rootJson.set("motion/shock_level", shockLevel);
    rootJson.set("motion/tamper_alert", maxShockG >= 1.50);

    if (bmpReady) {
      float temp = bmp.readTemperature();
      float pres = bmp.readPressure() / 100.0F;
      rootJson.set("environment/temperature", temp);
      rootJson.set("environment/pressure", pres);
      Serial.printf("Sent -> Light: %.1f lx | Shock: %.2f g (%s) | Temp: %.1f C | Pres: %.1f hPa\n",
                    lux, maxShockG, shockLevel, temp, pres);
    } else {
      Serial.printf("Sent -> Light: %.1f lx | Shock: %.2f g (%s) | BMP280: not found\n",
                    lux, maxShockG, shockLevel);
    }

    Firebase.RTDB.updateNode(&fbdo, "/transit_guard", &rootJson);
    maxShockG = 0;
  }
}
