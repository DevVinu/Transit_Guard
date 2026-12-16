// Tab 3: Wi-Fi, Internet Clock (NTP), Realtime Database & Firestore

void startOnlineServices() {
  if (WiFi.status() != WL_CONNECTED) return;

  if (rtcOk && !rtcSyncedNtp) {
    configTime(GMT_OFFSET_SEC, 0, "pool.ntp.org", "time.nist.gov");
    struct tm timeInfo;
    if (getLocalTime(&timeInfo, 2000)) {
      rtc.adjust(DateTime(timeInfo.tm_year + 1900, timeInfo.tm_mon + 1, timeInfo.tm_mday,
                          timeInfo.tm_hour, timeInfo.tm_min, timeInfo.tm_sec));
      rtcSyncedNtp = true;
      Serial.println("RTC Clock synced from internet!");
    }
  }

  if (!firebaseStarted) {
    config.api_key = API_KEY;
    config.database_url = DATABASE_URL;
    auth.user.email = USER_EMAIL;
    auth.user.password = USER_PASSWORD;
    config.timeout.serverResponse = 10 * 1000;

    Firebase.begin(&config, &auth);
    Firebase.reconnectNetwork(true);
    firebaseStarted = true;
    Serial.println("Firebase started!");
  }
}

void checkWifiConnection() {
  if (WiFi.status() != WL_CONNECTED) {
    if (millis() - lastWifiRetry >= 15000) {
      lastWifiRetry = millis();
      WiFi.reconnect();
    }
  } else {
    if (!firebaseStarted || !rtcSyncedNtp) {
      startOnlineServices();
    }
  }
}

bool sendToRtdbOrSd(FirebaseJson &json) {
  bool isOnline = false;

  if (WiFi.status() == WL_CONNECTED && firebaseStarted && Firebase.ready()) {
    syncRtdbFromSd();
    syncFirestoreFromSd();
    isOnline = Firebase.RTDB.updateNode(&fbdo, "/transit_guard", &json);
  }

  if (!isOnline) {
    String rawText;
    json.toString(rawText, false);
    appendLineToSd("/offline_queue.jsonl", rawText);
  }

  return isOnline;
}

void saveToFirestoreOrSd(bool isOnline, String ts, float temp, float press, float lux,
                         float shock, int mqRaw, double lat, double lng, float spd) {
  if (millis() - lastFirestoreSend < FIRESTORE_INTERVAL_MS) return;
  lastFirestoreSend = millis();

  FirebaseJson doc;
  doc.set("fields/timestamp/stringValue", ts);
  doc.set("fields/temperature/doubleValue", temp);
  doc.set("fields/pressure/doubleValue", press);
  doc.set("fields/lux/doubleValue", lux);
  doc.set("fields/shock_g/doubleValue", shock);
  doc.set("fields/gas_raw/integerValue", mqRaw);
  doc.set("fields/lat/doubleValue", lat);
  doc.set("fields/lng/doubleValue", lng);
  doc.set("fields/speed_kmh/doubleValue", spd);

  String docText;
  doc.toString(docText, false);

  bool saved = false;
  if (isOnline) {
    saved = Firebase.Firestore.createDocument(&fbdo, FIREBASE_PROJECT_ID, "", "readings", docText.c_str());
  }

  if (!saved) {
    appendLineToSd("/firestore_queue.jsonl", docText);
  }
}
