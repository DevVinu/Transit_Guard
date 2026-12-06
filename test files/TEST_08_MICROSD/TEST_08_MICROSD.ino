// 08_microsd_test.ino - Simple MicroSD write & read test (CS=5)

#include <SPI.h>
#include <SD.h>

void setup() {
  Serial.begin(115200);

  if (!SD.begin(5)) {
    Serial.println("SD Card failed!");
    return;
  }
  Serial.println("SD Card OK");

  File file = SD.open("/test.txt", FILE_WRITE);
  if (file) {
    file.println("Hello from ESP32!");
    file.close();
    Serial.println("Write OK");
  }

  file = SD.open("/test.txt");
  if (file) {
    Serial.print("Read: ");
    while (file.available()) Serial.write(file.read());
    file.close();
  }
}

void loop() {}
