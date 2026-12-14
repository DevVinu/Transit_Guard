// Tab 2: MicroSD Card & Offline Saving

void initSdCard() {
  sdOk = SD.begin(SD_CS_PIN);
  if (sdOk) {
    Serial.println("SD Card Ready!");
  } else {
    Serial.println("SD Card Missing or Failed!");
  }
}

void appendLineToSd(const char *filePath, String line) {
  if (!sdOk) return;

  File file = SD.open(filePath, FILE_APPEND);
  if (file) {
    file.println(line);
    file.close();
  }
}

void saveCsvToSd(String ts, float lux, float temp, float press, float alt,
                 float shock, int mqRaw, float mqVolt, bool fix, double lat, double lng, float spd) {
  if (!sdOk) return;

  if (!SD.exists("/transit_log.csv")) {
    appendLineToSd("/transit_log.csv",
                   "timestamp,lux,temp_c,pressure_hpa,altitude_m,shock_g,mq_raw,mq_volt,gps_fix,lat,lng,speed_kmh");
  }

  String row = ts + ",";
  row += String(lux, 2) + ",";
  row += String(temp, 2) + ",";
  row += String(press, 2) + ",";
  row += String(alt, 2) + ",";
  row += String(shock, 2) + ",";
  row += String(mqRaw) + ",";
  row += String(mqVolt, 3) + ",";
  row += String(fix ? 1 : 0) + ",";
  row += String(lat, 6) + ",";
  row += String(lng, 6) + ",";
  row += String(spd, 2);

  appendLineToSd("/transit_log.csv", row);
}

void syncRtdbFromSd() {
  if (!sdOk || !firebaseStarted || WiFi.status() != WL_CONNECTED || !Firebase.ready()) return;
  if (!SD.exists("/offline_queue.jsonl")) return;

  File file = SD.open("/offline_queue.jsonl", FILE_READ);
  if (!file) return;

  String unsentLines = "";
  int sentCount = 0;

  while (file.available()) {
    String line = file.readStringUntil('\n');
    line.trim();
    if (line.length() == 0) continue;

    if (sentCount < 5 && WiFi.status() == WL_CONNECTED && Firebase.ready()) {
      FirebaseJson savedJson;
      savedJson.setJsonData(line);
      if (Firebase.RTDB.pushJSON(&fbdo, "/transit_guard_history", &savedJson)) {
        sentCount++;
      } else {
        unsentLines += line + "\n";
      }
    } else {
      unsentLines += line + "\n";
    }
  }
  file.close();

  SD.remove("/offline_queue.jsonl");
  if (unsentLines.length() > 0) {
    File out = SD.open("/offline_queue.jsonl", FILE_WRITE);
    if (out) {
      out.print(unsentLines);
      out.close();
    }
  }

  if (sentCount > 0) {
    Serial.print("Uploaded offline RTDB readings: ");
    Serial.println(sentCount);
  }
}

void syncFirestoreFromSd() {
  if (!sdOk || !firebaseStarted || WiFi.status() != WL_CONNECTED || !Firebase.ready()) return;
  if (!SD.exists("/firestore_queue.jsonl")) return;

  File file = SD.open("/firestore_queue.jsonl", FILE_READ);
  if (!file) return;

  String unsentLines = "";
  int sentCount = 0;

  while (file.available()) {
    String line = file.readStringUntil('\n');
    line.trim();
    if (line.length() == 0) continue;

    if (sentCount < 3 && WiFi.status() == WL_CONNECTED && Firebase.ready()) {
      if (Firebase.Firestore.createDocument(&fbdo, FIREBASE_PROJECT_ID, "", "readings", line.c_str())) {
        sentCount++;
      } else {
        unsentLines += line + "\n";
      }
    } else {
      unsentLines += line + "\n";
    }
  }
  file.close();

  SD.remove("/firestore_queue.jsonl");
  if (unsentLines.length() > 0) {
    File out = SD.open("/firestore_queue.jsonl", FILE_WRITE);
    if (out) {
      out.print(unsentLines);
      out.close();
    }
  }

  if (sentCount > 0) {
    Serial.print("Uploaded offline Firestore snapshots: ");
    Serial.println(sentCount);
  }
}
