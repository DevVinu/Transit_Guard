// Tab 1: Sensors (Light, Temp/Pressure, Clock, Shock, Gas, GPS)

void initSensors() {
  Wire.begin(21, 22);
  Wire.setTimeOut(100);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
  analogReadResolution(12);

  bhOk = lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, 0x23, &Wire);

  if (bmp.begin(0x76) || bmp.begin(0x77)) {
    bmpOk = true;
  } else {
    bmpOk = false;
  }

  rtcOk = rtc.begin(&Wire);
  if (rtcOk && rtc.lostPower()) {
    rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
  }

  Wire.beginTransmission(0x69);
  Wire.write(0x6B);
  Wire.write(0);
  if (Wire.endTransmission() == 0) {
    mpuOk = true;
    Wire.beginTransmission(0x69);
    Wire.write(0x1C);
    Wire.write(0x10);
    Wire.endTransmission();
  } else {
    mpuOk = false;
  }
}

void sampleMpu() {
  if (!mpuOk) return;
  if (millis() - lastSample < 5) return;
  lastSample = millis();

  Wire.beginTransmission(0x69);
  Wire.write(0x3B);
  Wire.endTransmission(false);
  Wire.requestFrom(0x69, 6, true);

  int16_t rawX = (Wire.read() << 8) | Wire.read();
  int16_t rawY = (Wire.read() << 8) | Wire.read();
  int16_t rawZ = (Wire.read() << 8) | Wire.read();

  ax = rawX / 4096.0;
  ay = rawY / 4096.0;
  az = rawZ / 4096.0;

  float totalG = sqrt(ax * ax + ay * ay + az * az);
  if (totalG > maxG) {
    maxG = totalG;
  }
}

String getRtcTimestamp() {
  if (!rtcOk) {
    return "0000-00-00 00:00:00";
  }
  DateTime now = rtc.now();
  char text[20];
  sprintf(text, "%04d-%02d-%02d %02d:%02d:%02d",
          now.year(), now.month(), now.day(),
          now.hour(), now.minute(), now.second());
  return String(text);
}
