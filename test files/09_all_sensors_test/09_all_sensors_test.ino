

#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <BH1750.h>
#include <Adafruit_BMP280.h>
#include <RTClib.h>
#include <TinyGPSPlus.h>

#define MPU_ADDR  0x69
#define SD_CS_PIN 5
#define MQ_PIN    34

BH1750 lightMeter;
Adafruit_BMP280 bmp;
RTC_DS3231 rtc;
TinyGPSPlus gps;

bool bhReady  = false;
bool bmpReady = false;
bool rtcReady = false;
bool mpuReady = false;
bool sdReady  = false;

unsigned long lastSample = 0;
unsigned long lastPrint  = 0;
float maxShockG = 0;

void setup() {
  Serial.begin(115200);
  delay(1000);

  Wire.begin(21, 22);
  Wire.setTimeOut(100);
  Serial2.begin(9600, SERIAL_8N1, 16, 17); // NEO-6M GPS
  analogReadResolution(12);

  Serial.println("\n=== Transit Guard: All-Sensors + SD Test ===");

  bhReady  = lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, 0x23, &Wire);
  bmpReady = bmp.begin(0x76) || bmp.begin(0x77);
  rtcReady = rtc.begin(&Wire);
  if (rtcReady && rtc.lostPower()) {
    rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
  }

 
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x6B);
  Wire.write(0);
  mpuReady = (Wire.endTransmission() == 0);
  if (mpuReady) {
    Wire.beginTransmission(MPU_ADDR);
    Wire.write(0x1C);
    Wire.write(0x10);
    Wire.endTransmission();
  }

  sdReady = SD.begin(SD_CS_PIN);

  Serial.println(bhReady  ? "[OK] BH1750"   : "[MISS] BH1750");
  Serial.println(bmpReady ? "[OK] BMP280"   : "[MISS] BMP280");
  Serial.println(rtcReady ? "[OK] DS3231"   : "[MISS] DS3231");
  Serial.println(mpuReady ? "[OK] MPU-6050" : "[MISS] MPU-6050");
  Serial.println(sdReady  ? "[OK] MicroSD"  : "[MISS] MicroSD");
  Serial.println("[OK] MQ Gas Sensor on GPIO 34");
  Serial.println("[OK] NEO-6M GPS listening on RX2=16, TX2=17");
  Serial.println("");
 
}

void loop() {
  
  while (Serial2.available() > 0) {
    gps.encode(Serial2.read());
  }

  
  if (mpuReady && millis() - lastSample >= 5) {
    lastSample = millis();
    Wire.beginTransmission(MPU_ADDR);
    Wire.write(0x3B);
    Wire.endTransmission(false);
    Wire.requestFrom(MPU_ADDR, 6, true);
    float ax = ((int16_t)(Wire.read() << 8 | Wire.read())) / 4096.0;
    float ay = ((int16_t)(Wire.read() << 8 | Wire.read())) / 4096.0;
    float az = ((int16_t)(Wire.read() << 8 | Wire.read())) / 4096.0;
    float g = sqrt(ax * ax + ay * ay + az * az);
    if (g > maxShockG) maxShockG = g;
  }


  if (millis() - lastPrint >= 2000) {
    lastPrint = millis();

    if (rtcReady) {
      DateTime now = rtc.now();
      Serial.printf("RTC  : %04d-%02d-%02d %02d:%02d:%02d\n",
                    now.year(), now.month(), now.day(),
                    now.hour(), now.minute(), now.second());
    }

    if (bhReady) {
      float lux = lightMeter.readLightLevel();
      Serial.printf("LIGHT: %.1f lx (%s)\n", lux, lux > 15.0 ? "OPEN" : "SEALED");
    }

    if (bmpReady) {
      Serial.printf("ENV  : %.2f C | %.2f hPa | %.1f m\n",
                    bmp.readTemperature(), bmp.readPressure() / 100.0F, bmp.readAltitude(1013.25));
    }

    if (mpuReady) {
      const char* lvl = "NORMAL";
      if (maxShockG >= 4.50)      lvl = "EXTREME SHOCK";
      else if (maxShockG >= 3.00) lvl = "HEAVY SHOCK";
      else if (maxShockG >= 2.00) lvl = "MEDIUM SHOCK";
      else if (maxShockG >= 1.50) lvl = "LOW SHOCK";
      else if (maxShockG >= 1.25) lvl = "MOVEMENT";
      Serial.printf("SHOCK: %.2f g (%s)\n", maxShockG, lvl);
      maxShockG = 0;
    }

    int mqRaw = analogRead(MQ_PIN);
    float mqVolt = (mqRaw / 4095.0) * 3.3;
    Serial.printf("GAS  : %4d raw | %.2f V (GPIO34)\n", mqRaw, mqVolt);

    if (gps.location.isValid()) {
      Serial.printf("GPS  : %.6f, %.6f | %.1f km/h | Sats: %u\n",
                    gps.location.lat(), gps.location.lng(),
                    gps.speed.kmph(), gps.satellites.value());
    } else {
      Serial.printf("GPS  : Waiting for fix (Chars: %lu, Sats: %u)\n",
                    gps.charsProcessed(), gps.satellites.isValid() ? gps.satellites.value() : 0);
    }

    
  }
}
