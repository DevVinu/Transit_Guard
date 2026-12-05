
#include <Wire.h>

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  Serial.println("I2C Scanner Ready");
}

void loop() {
  Serial.println("Scanning...");
  int count = 0;

  for (byte addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      Serial.print("Found: 0x");
      Serial.println(addr, HEX);
      count++;
    }
  }

  if (count == 0) Serial.println("No I2C devices found");
  delay(3000);
}
