#include <Wire.h>
#include <Adafruit_BME280.h>

Adafruit_BME280 bme;

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);

  if (!bme.begin(0x76) && !bme.begin(0x77)) {
    Serial.println("BME280 not found!");
    while (1);
  }
  Serial.println("BME280 OK");
}

void loop() {
  Serial.print("Temp: ");     Serial.print(bme.readTemperature()); Serial.print(" C | ");
  Serial.print("Humidity: "); Serial.print(bme.readHumidity());    Serial.print(" % | ");
  Serial.print("Pressure: "); Serial.print(bme.readPressure() / 100.0F); Serial.println(" hPa");
  delay(2000);
}
