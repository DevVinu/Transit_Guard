// 06_bh1750_test.ino - Simple BH1750 light reading (SDA=21, SCL=22)

#include <Wire.h>
#include <BH1750.h>

BH1750 lightMeter;

void setup() {
  Serial.begin(115200);
  delay(1000);
  Wire.begin(21, 22);

  if (!lightMeter.begin()) {
    Serial.println("BH1750 not found! Check SDA=21, SCL=22, VCC=3.3V, ADDR=GND");
    while (1) delay(1000);
  }
  Serial.println("BH1750 OK");
}

void loop() {
  float lux = lightMeter.readLightLevel();
  Serial.print("Light: ");
  Serial.print(lux);
  Serial.println(" lx");
  delay(1000);
}
