// =============================================================
// Transit Guard — Live Firebase Dashboard Logic
// Replace firebaseConfig below with your project's config from
// Firebase Console -> Project Settings -> Your Apps (Web)
// =============================================================

const firebaseConfig = {
  apiKey: "AIzaSyBzI9l1vOoIpTzsYSbjZFPBwonYhBmg7Co",
  authDomain: "transitguard-aa784.firebaseapp.com",
  databaseURL: "https://transitguard-aa784-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "transitguard-aa784",
  storageBucket: "transitguard-aa784.firebasestorage.app",
  messagingSenderId: "438828011366",
  appId: "1:438828011366:web:44dcad6c0a22a98e6882a7"
};

const statusEl = document.getElementById("connectionStatus");
const statusTextEl = document.getElementById("connectionText");

function setBadge(id, text, level) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.className = "badge " + level;
}

const isConfigured = firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith("YOUR_");

if (!isConfigured) {
  statusEl.className = "status";
  statusTextEl.textContent = "Waiting for Firebase config (see app.js)";
} else {
  firebase.initializeApp(firebaseConfig);
  const db = firebase.database();

  // 1. Firebase Connection State
  db.ref(".info/connected").on("value", (snap) => {
    if (snap.val() === true) {
      statusEl.className = "status connected";
      statusTextEl.textContent = "Connected to Firebase";
    } else {
      statusEl.className = "status disconnected";
      statusTextEl.textContent = "Disconnected";
    }
  });

  // 2. Device Status & RTC Timestamp
  db.ref("transit_guard/status").on("value", (snap) => {
    const data = snap.val();
    if (!data) return;
    document.getElementById("deviceStatus").textContent = data.online ? "Online" : "Offline";
    document.getElementById("rtcTimestamp").textContent = data.timestamp || "0000-00-00 00:00:00";
  });

  // 3. Active Sensor: BH1750 Light Intensity
  db.ref("transit_guard/light").on("value", (snap) => {
    const data = snap.val();
    if (!data || data.lux === undefined) {
      document.getElementById("lightValue").textContent = "0.0 lx";
      setBadge("lightBadge", "No data", "offline");
      return;
    }
    const lux = Number(data.lux);
    document.getElementById("lightValue").textContent = lux.toFixed(1) + " lx";

    if (data.box_open || lux > 15) {
      setBadge("lightBadge", "BOX OPEN / TAMPER", "danger");
    } else {
      setBadge("lightBadge", "SEALED / DARK", "ok");
    }
  });

  // 4. Active Sensor: MPU-6050 Shock & Motion
  db.ref("transit_guard/motion").on("value", (snap) => {
    const data = snap.val();
    if (!data || data.shock_g === undefined) {
      document.getElementById("shockValue").textContent = "0.00 g";
      document.getElementById("accelXYZ").textContent = "X: 0.00 | Y: 0.00 | Z: 0.00";
      setBadge("motionBadge", "No data", "offline");
      return;
    }
    const g = Number(data.shock_g);
    const ax = Number(data.accel_x || 0).toFixed(2);
    const ay = Number(data.accel_y || 0).toFixed(2);
    const az = Number(data.accel_z || 0).toFixed(2);

    document.getElementById("shockValue").textContent = g.toFixed(2) + " g";
    document.getElementById("accelXYZ").textContent = `X: ${ax} | Y: ${ay} | Z: ${az}`;

    if (data.tamper_alert || g > 2.5) {
      setBadge("motionBadge", "SHOCK DETECTED", "danger");
    } else if (g > 1.5) {
      setBadge("motionBadge", "MOVEMENT", "warn");
    } else {
      setBadge("motionBadge", "NORMAL", "ok");
    }
  });

  // 5. Remaining Sensor: BME280 (stays 0 / Not connected until wired)
  db.ref("transit_guard/environment").on("value", (snap) => {
    const data = snap.val();
    if (!data) {
      document.getElementById("tempValue").textContent = "0.0 °C";
      document.getElementById("humidityValue").textContent = "0.0 %";
      document.getElementById("pressureValue").textContent = "0.0 hPa";
      setBadge("tempBadge", "Not connected", "offline");
      setBadge("humidityBadge", "Not connected", "offline");
      setBadge("pressureBadge", "Not connected", "offline");
      return;
    }

    if (data.temperature !== undefined) {
      const t = Number(data.temperature);
      document.getElementById("tempValue").textContent = t.toFixed(1) + " °C";
      setBadge("tempBadge", t > 35 || t < 2 ? "OUT OF RANGE" : "NORMAL", t > 35 || t < 2 ? "danger" : "ok");
    }
    if (data.humidity !== undefined) {
      const h = Number(data.humidity);
      document.getElementById("humidityValue").textContent = h.toFixed(1) + " %";
      setBadge("humidityBadge", h > 80 ? "HIGH" : "NORMAL", h > 80 ? "warn" : "ok");
    }
    if (data.pressure !== undefined) {
      const p = Number(data.pressure);
      document.getElementById("pressureValue").textContent = p.toFixed(1) + " hPa";
      setBadge("pressureBadge", "OK", "ok");
    }
  });

  // 6. Remaining Sensor: NEO-6M GPS (stays 0 / Not connected until wired)
  db.ref("transit_guard/gps").on("value", (snap) => {
    const data = snap.val();
    const mapLink = document.getElementById("gpsMapLink");

    if (!data || !data.fix) {
      document.getElementById("gpsCoords").textContent = "0.000000, 0.000000";
      document.getElementById("gpsMeta").textContent = "Speed: 0.0 km/h | Sats: 0";
      setBadge("gpsBadge", data ? "No GPS Fix" : "Not connected", "offline");
      mapLink.href = "#";
      mapLink.className = "map-link disabled";
      return;
    }

    const lat = Number(data.lat).toFixed(6);
    const lng = Number(data.lng).toFixed(6);
    const spd = Number(data.speed_kmh || 0).toFixed(1);
    const sats = data.sats || 0;

    document.getElementById("gpsCoords").textContent = `${lat}, ${lng}`;
    document.getElementById("gpsMeta").textContent = `Speed: ${spd} km/h | Sats: ${sats}`;
    setBadge("gpsBadge", "GPS LOCK", "ok");
    mapLink.href = `https://www.google.com/maps?q=${lat},${lng}`;
    mapLink.className = "map-link";
  });

  // 7. Remaining Module: MicroSD Logger (stays 0 / Not connected until wired)
  db.ref("transit_guard/sd").on("value", (snap) => {
    const data = snap.val();
    if (!data || data.records === undefined) {
      document.getElementById("sdLogsValue").textContent = "0";
      setBadge("sdBadge", "Not connected", "offline");
      return;
    }
    document.getElementById("sdLogsValue").textContent = data.records;
    setBadge("sdBadge", "LOGGING", "ok");
  });
}
