// 07_neo6m_gps_test.ino - Simple NEO-6M GPS reading (RX=16, TX=17)

#include <TinyGPSPlus.h>

TinyGPSPlus gps;
unsigned long lastWaitPrint = 0;

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
  Serial.println("GPS Test Started (RX2=16, TX2=17)");
}

void loop() {
  while (Serial2.available() > 0) {
    gps.encode(Serial2.read());
  }

  if (gps.location.isUpdated()) {
    Serial.print("Lat: "); Serial.print(gps.location.lat(), 6);
    Serial.print(" | Lng: "); Serial.print(gps.location.lng(), 6);
    Serial.print(" | Sats: "); Serial.println(gps.satellites.value());
  } else if (millis() - lastWaitPrint >= 3000) {
    lastWaitPrint = millis();
    Serial.print("Waiting for GPS fix... Chars: ");
    Serial.print(gps.charsProcessed());
    Serial.print(" | Sats: ");
    Serial.println(gps.satellites.isValid() ? gps.satellites.value() : 0);
  }
}
