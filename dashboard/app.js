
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

let currentRtcTime = "0000-00-00 00:00:00";
let currentCoords = "No GPS fix";
let activeAlerts = { light: null, motion: null, temp: null };
const incidents = [];


const map = L.map("map").setView([7.8731, 80.7718], 7);
L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", {
  maxZoom: 19,
  attribution: "Tiles &copy; Esri"
}).addTo(map);

let gpsMarker = null;
const routeCoords = [];
const routeLine = L.polyline(routeCoords, { color: "#2563eb", weight: 3 }).addTo(map);

function setBadge(id, text, level) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.className = "badge " + level;
}

function updateAlertBanner() {
  const banner = document.getElementById("alertBanner");
  const msgEl = document.getElementById("alertMessage");
  const messages = Object.values(activeAlerts).filter(Boolean);

  if (messages.length === 0) {
    banner.classList.add("hidden");
  } else {
    banner.classList.remove("hidden");
    msgEl.textContent = messages.join(" | ");
  }
}

function logIncident(eventType, details) {
  const tbody = document.getElementById("incidentTableBody");
  const emptyRow = tbody.querySelector(".empty-row");
  if (emptyRow) emptyRow.remove();

  incidents.unshift({
    time: currentRtcTime,
    event: eventType,
    details: details,
    location: currentCoords
  });

  if (incidents.length > 50) incidents.pop();

  tbody.innerHTML = incidents
    .map(
      (item) => `
      <tr>
        <td>${item.time}</td>
        <td><strong>${item.event}</strong></td>
        <td>${item.details}</td>
        <td>${item.location}</td>
      </tr>`
    )
    .join("");
}

// Export CSV button
document.getElementById("exportCsvBtn").addEventListener("click", () => {
  if (incidents.length === 0) {
    alert("No incidents recorded yet.");
    return;
  }
  const header = "Time,Event,Details,Location\n";
  const rows = incidents
    .map((i) => `"${i.time}","${i.event}","${i.details}","${i.location}"`)
    .join("\n");

  const blob = new Blob([header + rows], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "transit_guard_incidents.csv";
  a.click();
  URL.revokeObjectURL(url);
});

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const db = firebase.database();


db.ref(".info/connected").on("value", (snap) => {
  if (snap.val() === true) {
    statusEl.className = "status connected";
    statusTextEl.textContent = "Connected to Firebase";
  } else {
    statusEl.className = "status disconnected";
    statusTextEl.textContent = "Disconnected";
  }
});


db.ref("transit_guard/status").on("value", (snap) => {
  const data = snap.val();
  if (!data) return;
  document.getElementById("deviceStatus").textContent = data.online ? "Online" : "Offline";
  currentRtcTime = data.timestamp || "0000-00-00 00:00:00";
  document.getElementById("rtcTimestamp").textContent = currentRtcTime;
});


let prevBoxOpen = false;
db.ref("transit_guard/light").on("value", (snap) => {
  const data = snap.val();
  if (!data || data.lux === undefined) {
    document.getElementById("lightValue").textContent = "0.0 lx";
    setBadge("lightBadge", "No data", "offline");
    return;
  }
  const lux = Number(data.lux);
  const isOpen = Boolean(data.box_open || lux > 15);
  document.getElementById("lightValue").textContent = lux.toFixed(1) + " lx";

  if (isOpen) {
    setBadge("lightBadge", "BOX OPEN / TAMPER", "danger");
    activeAlerts.light = `Box opened (${lux.toFixed(1)} lx)`;
    if (!prevBoxOpen) logIncident("BOX OPEN", `${lux.toFixed(1)} lx detected`);
  } else {
    setBadge("lightBadge", "SEALED / DARK", "ok");
    activeAlerts.light = null;
  }
  prevBoxOpen = isOpen;
  updateAlertBanner();
});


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

  let level = "NORMAL";
  if (g >= 4.5) {
    level = "EXTREME SHOCK";
    setBadge("motionBadge", level, "shock-extreme");
  } else if (g >= 3.0) {
    level = "HEAVY SHOCK";
    setBadge("motionBadge", level, "danger");
  } else if (g >= 2.0) {
    level = "MEDIUM SHOCK";
    setBadge("motionBadge", level, "shock-med");
  } else if (g >= 1.5) {
    level = "LOW SHOCK";
    setBadge("motionBadge", level, "shock-low");
  } else if (g >= 1.25) {
    level = "MOVEMENT";
    setBadge("motionBadge", level, "warn");
  } else {
    setBadge("motionBadge", "NORMAL", "ok");
  }

  if (g >= 1.5) {
    activeAlerts.motion = `${level} (${g.toFixed(2)} g)`;
    logIncident(level, `Peak impact ${g.toFixed(2)} g`);
  } else {
    activeAlerts.motion = null;
  }
  updateAlertBanner();
});


db.ref("transit_guard/environment").on("value", (snap) => {
  const data = snap.val();
  if (!data) {
    document.getElementById("tempValue").textContent = "0.0 °C";
    document.getElementById("pressureValue").textContent = "0.0 hPa";
    document.getElementById("altitudeValue").textContent = "Altitude: 0.0 m";
    setBadge("tempBadge", "Not connected", "offline");
    setBadge("pressureBadge", "Not connected", "offline");
    return;
  }

  if (data.temperature !== undefined) {
    const t = Number(data.temperature);
    document.getElementById("tempValue").textContent = t.toFixed(1) + " °C";
    if (t > 35 || t < 2) {
      setBadge("tempBadge", "OUT OF RANGE", "danger");
      activeAlerts.temp = `Temperature alert (${t.toFixed(1)} °C)`;
    } else {
      setBadge("tempBadge", "NORMAL", "ok");
      activeAlerts.temp = null;
    }
    updateAlertBanner();
  }

  if (data.pressure !== undefined) {
    const p = Number(data.pressure);
    const alt = data.altitude !== undefined ? Number(data.altitude).toFixed(1) : "0.0";
    document.getElementById("pressureValue").textContent = p.toFixed(1) + " hPa";
    document.getElementById("altitudeValue").textContent = `Altitude: ${alt} m`;
    setBadge("pressureBadge", "OK", "ok");
  }
});


db.ref("transit_guard/gps").on("value", (snap) => {
  const data = snap.val();
  const mapLink = document.getElementById("gpsMapLink");

  if (!data || !data.fix) {
    currentCoords = "No GPS fix";
    document.getElementById("gpsCoords").textContent = "0.000000, 0.000000";
    document.getElementById("gpsMeta").textContent =
      data ? `Speed: 0.0 km/h | Sats: ${data.sats || 0}` : "Speed: 0.0 km/h | Sats: 0";
    setBadge("gpsBadge", data ? "Waiting for Fix" : "Not connected", "offline");
    setBadge("mapStatusBadge", data ? "Waiting for GPS fix" : "GPS not connected", "offline");
    mapLink.href = "#";
    mapLink.className = "map-link disabled";
    return;
  }

  const lat = Number(data.lat);
  const lng = Number(data.lng);
  const spd = Number(data.speed_kmh || 0).toFixed(1);
  const sats = data.sats || 0;

  currentCoords = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  document.getElementById("gpsCoords").textContent = currentCoords;
  document.getElementById("gpsMeta").textContent = `Speed: ${spd} km/h | Sats: ${sats}`;
  setBadge("gpsBadge", "GPS LOCK", "ok");
  setBadge("mapStatusBadge", `Live (${sats} sats)`, "ok");

  mapLink.href = `https://www.google.com/maps?q=${lat},${lng}`;
  mapLink.className = "map-link";

  
  const latLng = [lat, lng];
  if (!gpsMarker) {
    gpsMarker = L.marker(latLng).addTo(map);
    map.setView(latLng, 16);
  } else {
    gpsMarker.setLatLng(latLng);
    map.panTo(latLng);
  }
  gpsMarker
    .bindPopup(`<b>Transit Guard</b><br>Lat: ${lat.toFixed(6)}<br>Lng: ${lng.toFixed(6)}<br>Speed: ${spd} km/h`)
    .openPopup();

  routeCoords.push(latLng);
  routeLine.setLatLngs(routeCoords);
});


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
