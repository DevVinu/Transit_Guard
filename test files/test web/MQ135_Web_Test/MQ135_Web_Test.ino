
#include <WiFi.h>
#include <WebServer.h>

#define WIFI_SSID     "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"
#define MQ_PIN        34

WebServer server(80);

void sendCors(int code, const String &type, const String &body) {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
  server.send(code, type, body);
}

void handleGas() {
  int raw = analogRead(MQ_PIN);
  float pinVolt = (raw / 4095.0) * 3.3;       
  float sensorVolt = pinVolt * (30.0 / 20.0); 
  unsigned long uptimeSec = millis() / 1000;

  String json = "{\"raw\":" + String(raw) +
                ",\"pinVolt\":" + String(pinVolt, 3) +
                ",\"sensorVolt\":" + String(sensorVolt, 3) +
                ",\"uptimeSec\":" + String(uptimeSec) + "}";
  sendCors(200, "application/json", json);
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  analogReadResolution(12); 

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.print("\nESP32 IP Address: http://");
  Serial.println(WiFi.localIP());

  server.on("/gas", handleGas);
  server.begin();
  Serial.println("MQ-135 Test Web Server started!");
}

void loop() {
  server.handleClient();
}
