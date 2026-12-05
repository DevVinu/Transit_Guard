# Transit Guard — IoT Transport & Cargo Monitoring Device

## 1. Project Overview

**Transit Guard** is an ESP32-based IoT telemetry and black-box monitoring device designed to track and protect goods during transit (freight, cold-chain logistics, sensitive equipment, or fleet vehicles). It continuously monitors location, environmental conditions, physical handling, and container security, logging timestamped data locally to a microSD card so no telemetry is lost in areas without connectivity.

### Key Use Cases
- **Cold-Chain & Environmental Compliance:** Track temperature, humidity, and pressure spikes for pharmaceuticals, food, or sensitive electronics.
- **Shock, Drop & Handling Detection:** Detect impacts, excessive vibration, or package tip-over events using accelerometer/gyroscope thresholds.
- **Tamper / Unauthorized Opening Detection:** Detect sudden light exposure inside a sealed crate, parcel, or trailer.
- **Offline-First Black-Box Logging:** Maintain accurate timestamps (via RTC) and store full sensor logs on a microSD card even inside metal containers, tunnels, or dead zones, ready for sync over Wi-Fi.

---

## 2. Purchased Hardware Inventory

| Component | Role in Transit Guard | Interface | Notes |
| :--- | :--- | :--- | :--- |
| **ESP32 DevKit** | Main microcontroller, Wi-Fi/BLE connectivity, data processing | — | 3.3V logic; dual-core; supports Wi-Fi & Bluetooth |
| **NEO-6M GPS Module** | Latitude, longitude, speed, altitude, satellite UTC time | UART | Default 9600 baud; requires clear sky view for lock |
| **BME280** | Ambient temperature, relative humidity, barometric pressure | I2C (or SPI) | Ideal for cold-chain and weather/altitude tracking |
| **MPU-6050** | 3-axis accelerometer + 3-axis gyroscope (shock, tilt, vibration) | I2C | Supports hardware motion interrupt (`INT` pin) |
| **BH1750** | Digital ambient light intensity sensor (lux) | I2C | Used for container/box-open tamper detection |
| **DS3231 RTC Module** | High-precision Real-Time Clock with coin-cell backup | I2C | Keeps accurate time when GPS/Wi-Fi are unavailable |
| **MicroSD Card Module** | Local non-volatile storage for CSV/JSON telemetry logs | SPI | Stores offline logs and event alerts |

---

## 3. System Architecture & Bus Allocation

Because four of your sensors use **I2C**, one uses **UART**, and one uses **SPI**, all of them can connect cleanly to a single ESP32 DevKit without running out of pins.

```text
                       +-------------------+
                       |   ESP32 DevKit    |
                       +-------------------+
                      /          |          \
             [I2C Bus]       [UART2]       [VSPI Bus]
        (GPIO 21 / 22)    (GPIO 16 / 17)  (GPIO 5,18,19,23)
             |                   |               |
   +---------+---------+     NEO-6M GPS     MicroSD Module
   |    |        |     |
BME280  DS3231  MPU6050  BH1750
(0x76)  (0x68)  (0x69*)  (0x23)
```

### Important Hardware Note: I2C Address Conflict
Both the **DS3231** and the **MPU-6050** default to I2C address `0x68`.
- **Fix:** Connect the **MPU-6050 `AD0` pin to `3.3V`** (HIGH) instead of leaving it floating or tied to `GND`. This shifts the MPU-6050 address to **`0x69`**, avoiding any collision with the DS3231 (`0x68`).

### Suggested Pin Mapping (ESP32 DevKit)

| Bus / Function | ESP32 Pin | Connected Module Pin |
| :--- | :--- | :--- |
| **I2C SDA** | `GPIO 21` | `SDA` on BME280, MPU-6050, DS3231, BH1750 |
| **I2C SCL** | `GPIO 22` | `SCL` on BME280, MPU-6050, DS3231, BH1750 |
| **MPU-6050 Address** | `3.3V` | `AD0` on MPU-6050 (sets address to `0x69`) |
| **MPU-6050 Interrupt** *(optional)* | `GPIO 4` | `INT` on MPU-6050 (for wake-on-motion) |
| **UART2 RX** | `GPIO 16` | `TX` on NEO-6M GPS |
| **UART2 TX** | `GPIO 17` | `RX` on NEO-6M GPS |
| **SPI MOSI** | `GPIO 23` | `MOSI` on MicroSD Module |
| **SPI MISO** | `GPIO 19` | `MISO` on MicroSD Module |
| **SPI SCK** | `GPIO 18` | `SCK` on MicroSD Module |
| **SPI CS** | `GPIO 5` | `CS` on MicroSD Module |

> **Power & Logic Level Check:** ESP32 GPIO pins are **3.3V only (not 5V tolerant)**. Most BME280, MPU-6050, BH1750, and DS3231 modules work directly at 3.3V. Many MicroSD card modules and some NEO-6M boards have an onboard 5V-to-3.3V regulator on `VCC` (requiring `VIN`/`5V` on `VCC` while keeping data lines at 3.3V)—double-check each breakout board's datasheet/silkscreen before powering on.

---

## 4. Telemetry & Alert Logic

### Periodic Logging (e.g., every 5–30 seconds)
- **Timestamp:** ISO-8601 string from DS3231 (periodically synced to GPS UTC time when a fix is available).
- **Location:** Latitude, longitude, speed (km/h), altitude, satellite count (NEO-6M).
- **Environment:** Temperature (°C), humidity (%), pressure (hPa) (BME280).
- **Motion:** Acceleration X/Y/Z ($g$), tilt/orientation (MPU-6050).
- **Light:** Illuminance in lux (BH1750).

### Event-Driven Alerts (Immediate Log + Flag)
- **Impact / Drop:** Total acceleration magnitude $\sqrt{a_x^2 + a_y^2 + a_z^2}$ exceeds threshold (e.g., $> 2.5g$).
- **Tip-Over:** Roll or pitch angle exceeds safe tilt limit (e.g., $> 45^\circ$).
- **Tamper / Box Opened:** Sudden lux jump above dark-enclosure baseline (e.g., $> 10\text{ lx}$).
- **Cold-Chain Excursion:** Temperature or humidity goes outside configured min/max bounds.

---

## 5. Recommended Software Stack

- **Firmware Framework:** Arduino / PlatformIO (C++) or ESP-IDF
- **Suggested Libraries (Arduino/PlatformIO):**
  - `TinyGPSPlus` — NMEA parsing for NEO-6M
  - `Adafruit BME280 Library` — Temperature, humidity, pressure
  - `Adafruit MPU6050` — Accelerometer & gyroscope readings
  - `RTClib` (Adafruit) — DS3231 RTC read/write & time sync
  - `BH1750` (claws) — Lux readings
  - `SD` + `SPI` (built-in ESP32 core) — CSV/JSON logging to microSD
- **Data Format:** Daily rotating CSV files on the microSD card (e.g., `/logs/2026-12-05.csv`) for easy parsing, plus an optional JSON queue for Wi-Fi upload via MQTT or HTTP POST when a known network is in range.

---

## 6. Development Roadmap

1. **Phase 1 — Bench Wiring & I2C Scan**
   - Wire the I2C bus (with MPU-6050 `AD0` tied to `3.3V`) and run an I2C scanner sketch to confirm all 4 addresses (`0x23`, `0x68`, `0x69`, `0x76`/`0x77`).
2. **Phase 2 — Individual Sensor Bring-Up**
   - Verify NMEA/GPS fix outdoors with NEO-6M, SD card read/write speed, and baseline readings for BME280, MPU-6050, BH1750, and DS3231.
3. **Phase 3 — Unified Data Logger Firmware**
   - Combine all sensors into a single non-blocking loop (or FreeRTOS tasks) that writes timestamped CSV rows and event flags to the microSD card.
4. **Phase 4 — Power & Enclosure**
   - Add battery power (e.g., 18650 / LiPo + charging/protection circuit or vehicle 12V-to-5V buck converter), configure ESP32 sleep modes, and build a weather-resistant enclosure (keeping GPS antenna unobstructed and BME280/BH1750 positioned appropriately).
5. **Phase 5 — Connectivity & Dashboard**
   - Sync buffered SD logs to a cloud backend (MQTT / REST API / InfluxDB / Grafana or custom web dashboard) whenever Wi-Fi is available.
