// MQ_Gas_Test.ino - Standalone test for MQ-2 / MQ-135 on GPIO 34
// Wiring:
//   VCC -> 5V (Buck converter OUT+ / ESP32 VIN)
//   GND -> GND
//   AO  -> 10k + 20k voltage divider -> GPIO 34 (ADC1)

#define MQ_PIN 34

void setup() {
  Serial.begin(115200);
  analogReadResolution(12); // 0 - 4095
  Serial.println("MQ Gas Sensor Test Started (GPIO 34)");
  Serial.println("Allow 1-2 minutes for heater warm-up...");
}

void loop() {
  int raw = analogRead(MQ_PIN);
  float pinVolt = (raw / 4095.0) * 3.3;       // Voltage at GPIO 34 (0 - 3.3V)
  float sensorVolt = pinVolt * (30.0 / 20.0); // Estimated AO voltage (10k + 20k divider)

  Serial.printf("Raw ADC: %4d | GPIO34: %.2f V | Est. AO: %.2f V\n",
                raw, pinVolt, sensorVolt);
  delay(1000);
}
