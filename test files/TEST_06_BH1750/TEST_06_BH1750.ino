// 06_bh1750_test.ino - Simple BH1750 light reading (SDA=21, SCL=22)

#include <Wire.h>
#include <BH1750.h>

BH1750 lightMeter;

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);

  if (!lightMeter.begin()) {
    Serial.println("BH1750 not found!");
    while (1);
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
