
// NEO-6M GPS + MicroSD Card Test

#include <TinyGPSPlus.h>
#include <SPI.h>
#include <SD.h>

// GPS configuration
#define GPS_RX 16
#define GPS_TX 17

// MicroSD configuration
#define SD_CS 5

TinyGPSPlus gps;

File gpsFile;

void setup() {
  Serial.begin(115200);

  // Start GPS
  Serial2.begin(9600, SERIAL_8N1, GPS_RX, GPS_TX);

  Serial.println(" GPS + MICROSD COMBINED TEST");

  // Initialize MicroSD
  Serial.println("Initializing MicroSD...");

  if (!SD.begin(SD_CS)) {
    Serial.println("ERROR: SD Card failed!");
  } else {
    Serial.println("SD Card OK!");

    gpsFile = SD.open("/gps_log.txt", FILE_APPEND);

    if (gpsFile) {
      gpsFile.println("\nGPS Test Started");
      gpsFile.close();
      Serial.println("GPS log file ready!");
    } else {
      Serial.println("ERROR: Cannot open GPS log file!");
    }
  }

  Serial.println("GPS Test Started!");
  Serial.println("Waiting for GPS signal...");
}

void loop() {

  // Read GPS data
  while (Serial2.available() > 0) {
    gps.encode(Serial2.read());
  }

  // Check for new GPS location
  if (gps.location.isUpdated()) {

    double latitude = gps.location.lat();
    double longitude = gps.location.lng();
    int satellites = gps.satellites.value();

    // Display GPS data
    Serial.println("\nGPS LOCATION UPDATED");
    Serial.print("Latitude: ");
    Serial.println(latitude, 6);

    Serial.print("Longitude: ");
    Serial.println(longitude, 6);

    Serial.print("Satellites: ");
    Serial.println(satellites);

    Serial.println("--------------------------------");

    // Save GPS data to MicroSD
    if (SD.cardType() != CARD_NONE) {

      gpsFile = SD.open("/gps_log.txt", FILE_APPEND);

      if (gpsFile) {

        gpsFile.print("Latitude: ");
        gpsFile.print(latitude, 6);

        gpsFile.print(" | Longitude: ");
        gpsFile.print(longitude, 6);

        gpsFile.print(" | Satellites: ");
        gpsFile.println(satellites);

        gpsFile.close();

        Serial.println("SD Card: GPS data saved!");
      }
      else {
        Serial.println("ERROR: Cannot write to SD Card!");
      }
    }
  }

  // Display GPS waiting status
  static unsigned long lastStatus = 0;

  if (millis() - lastStatus >= 3000) {
    lastStatus = millis();

    if (!gps.location.isValid()) {
      Serial.print("Waiting for GPS fix... Characters: ");
      Serial.println(gps.charsProcessed());
    }
  }
}
