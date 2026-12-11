#include <Wire.h>
#include "RTClib.h"
#include <BH1750.h>

// combine RTC + BH1750 
RTC_DS3231 rtc;
BH1750 lightMeter;

void setup() {
  Serial.begin(115200);

  // Initialize I2C
  Wire.begin(21, 22);

  Serial.println(" RTC + BH1750 COMBINED TEST");

  // Initialize RTC
  if (!rtc.begin()) {
    Serial.println("DS3231 not found!");
    while (1);
  }

  Serial.println("DS3231 RTC OK");

  // Check RTC power
  if (rtc.lostPower()) {
    Serial.println("RTC lost power! Setting compile time...");
    rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
  }

  // Initialize BH1750
  if (!lightMeter.begin()) {
    Serial.println("BH1750 not found!");
    while (1);
  }

  Serial.println("BH1750 Light Sensor OK");

  Serial.println("--------------------------------");
  Serial.println("Both modules initialized!");
  Serial.println("--------------------------------");
}

void loop() {

  // Read current date and time
  DateTime now = rtc.now();

  // Read light intensity
  float lux = lightMeter.readLightLevel();

  // Display RTC data
  Serial.println("\nSENSOR READINGS");

  Serial.printf("Date: %04d-%02d-%02d\n",
                now.year(),
                now.month(),
                now.day());

  Serial.printf("Time: %02d:%02d:%02d\n",
                now.hour(),
                now.minute(),
                now.second());

  // Display light data
  Serial.print("Light Intensity: ");
  Serial.print(lux);
  Serial.println(" lx");

  delay(1000);
}
