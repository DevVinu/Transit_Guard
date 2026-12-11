// 07_neo6m_gps_test.ino - Simple NEO-6M GPS reading (RX=16, TX=17)

#include <TinyGPSPlus.h>

TinyGPSPlus gps;

void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
  Serial.println("GPS Test Started");
}

void loop() {
  while (Serial2.available() > 0) {
    gps.encode(Serial2.read());
  }

  if (gps.location.isUpdated()) {
    Serial.print("Lat: "); Serial.print(gps.location.lat(), 6);
    Serial.print(" | Lng: "); Serial.print(gps.location.lng(), 6);
    Serial.print(" | Sats: "); Serial.println(gps.satellites.value());
  } else if (millis() % 3000 == 0) {
    Serial.print("Waiting for GPS fix... Chars: ");
    Serial.println(gps.charsProcessed());
    delay(1);
  }
}
