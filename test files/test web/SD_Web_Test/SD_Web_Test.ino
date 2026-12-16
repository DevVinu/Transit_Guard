
#include <WiFi.h>
#include <WebServer.h>
#include <SPI.h>
#include <SD.h>

#define WIFI_SSID     "404"
#define WIFI_PASSWORD "11111111"
#define SD_CS_PIN     5

WebServer server(80);
bool sdOk = false;

void sendCors(int code, const String &type, const String &body) {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  server.send(code, type, body);
}

String cardTypeName(uint8_t t) {
  if (t == CARD_MMC) return "MMC";
  if (t == CARD_SD) return "SDSC";
  if (t == CARD_SDHC) return "SDHC";
  return "UNKNOWN";
}

void handleStatus() {
  if (!sdOk) sdOk = SD.begin(SD_CS_PIN);
  if (!sdOk) {
    sendCors(200, "application/json", "{\"ok\":false}");
    return;
  }
  uint64_t totalMB = SD.totalBytes() / (1024ULL * 1024ULL);
  uint64_t usedMB = SD.usedBytes() / (1024ULL * 1024ULL);
  String json = "{\"ok\":true,\"cardType\":\"" + cardTypeName(SD.cardType()) +
                "\",\"totalMB\":" + String((unsigned long)totalMB) +
                ",\"usedMB\":" + String((unsigned long)usedMB) + "}";
  sendCors(200, "application/json", json);
}

void handleList() {
  if (!sdOk) { sendCors(200, "application/json", "[]"); return; }
  File root = SD.open("/");
  String json = "[";
  bool first = true;
  File f = root.openNextFile();
  while (f) {
    if (!f.isDirectory()) {
      if (!first) json += ",";
      json += "{\"name\":\"" + String(f.name()) + "\",\"size\":" + String((unsigned long)f.size()) + "}";
      first = false;
    }
    f = root.openNextFile();
  }
  json += "]";
  sendCors(200, "application/json", json);
}

void handleRead() {
  if (!sdOk) { sendCors(500, "text/plain", "SD card not mounted"); return; }
  String path = server.arg("file");
  if (!path.startsWith("/")) path = "/" + path;
  if (!SD.exists(path)) { sendCors(404, "text/plain", "File not found: " + path); return; }

  File f = SD.open(path, FILE_READ);
  String content;
  while (f.available()) content += (char)f.read();
  f.close();
  sendCors(200, "text/plain", content);
}

void handleWrite() {
  if (!sdOk) { sendCors(500, "text/plain", "SD card not mounted"); return; }
  String path = server.arg("file");
  String text = server.arg("text");
  String mode = server.arg("mode");
  if (!path.startsWith("/")) path = "/" + path;

  File f = SD.open(path, mode == "append" ? FILE_APPEND : FILE_WRITE);
  if (!f) { sendCors(500, "text/plain", "Failed to open file: " + path); return; }
  f.println(text);
  f.close();
  sendCors(200, "text/plain", (mode == "append" ? "Appended to " : "Wrote ") + path);
}

void handleDelete() {
  if (!sdOk) { sendCors(500, "text/plain", "SD card not mounted"); return; }
  String path = server.arg("file");
  if (!path.startsWith("/")) path = "/" + path;
  if (SD.remove(path)) sendCors(200, "text/plain", "Deleted " + path);
  else sendCors(404, "text/plain", "Could not delete " + path);
}

void setup() {
  Serial.begin(115200);
  delay(1000);

  sdOk = SD.begin(SD_CS_PIN);
  Serial.println(sdOk ? "SD Card OK" : "SD Card failed!");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.print("\nESP32 IP Address: http://");
  Serial.println(WiFi.localIP());

  server.on("/status", handleStatus);
  server.on("/list", handleList);
  server.on("/read", handleRead);
  server.on("/write", handleWrite);
  server.on("/delete", handleDelete);
  server.begin();
  Serial.println("SD Test Web Server started!");
}

void loop() {
  server.handleClient();
}
