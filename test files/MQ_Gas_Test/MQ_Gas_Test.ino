
#define MQ_PIN 34

void setup() {
  Serial.begin(115200);
  analogReadResolution(12); 
  Serial.println("MQ Gas Sensor Test Started (GPIO 34)");
  Serial.println("Allow 1-2 minutes for heater warm-up...");
}

void loop() {
  int raw = analogRead(MQ_PIN);
  float pinVolt = (raw / 4095.0) * 3.3;       
  float sensorVolt = pinVolt * (30.0 / 20.0); 

  Serial.printf("Raw ADC: %4d | GPIO34: %.2f V | Est. AO: %.2f V\n",
                raw, pinVolt, sensorVolt);
  delay(1000);
}
