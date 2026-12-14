const firebaseConfig = {
  apiKey: "AIzaSyBzI9l1vOoIpTzsYSbjZFPBwonYhBmg7Co",
  authDomain: "transitguard-aa784.firebaseapp.com",
  databaseURL: "https://transitguard-aa784-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "transitguard-aa784",
  storageBucket: "transitguard-aa784.firebasestorage.app",
  messagingSenderId: "438828011366",
  appId: "1:438828011366:web:44dcad6c0a22a98e6882a7"
};

const DEFAULT_CONFIG = {
  lightMax: 15,
  tempMin: 2,
  tempMax: 35,
  speedMax: 80,
  shockMove: 1.25,
  shockLow: 1.50,
  shockMed: 2.00,
  shockHeavy: 3.00,
  shockExtreme: 4.50,
  tiltMax: 45,
  gasMax: 1800,
  shockAlertMin: "low"
};

const SHOCK_RANK = { normal: 0, movement: 1, low: 2, medium: 3, heavy: 4, extreme: 5 };

function loadAlertConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem("transit_guard_cfg"));
    return saved ? { ...DEFAULT_CONFIG, ...saved } : { ...DEFAULT_CONFIG };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

let alertCfg = loadAlertConfig();

function saveAlertConfig() {
  localStorage.setItem("transit_guard_cfg", JSON.stringify(alertCfg));
}

// DOM references
const statusEl = document.getElementById("connectionStatus");
const statusTextEl = document.getElementById("connectionText");
const recenterBtn = document.getElementById("recenterBtn");
const loaderScreen = document.getElementById("loaderScreen");

// Dashboard state
let currentRtcTime = "0000-00-00 00:00:00";
let currentCoords = "No GPS fix";
let latestLatLng = null;
let tripPeakShock = 0;
let tripTopSpeed = 0;
let latestTempForChart = null;
let activeAlerts = { light: null, motion: null, orientation: null, temp: null, speed: null, gas: null };
const incidents = [];

let lastLightData = null;
let lastMotionData = null;
let lastEnvData = null;
let lastGpsData = null;
let lastGasData = null;

// Navigation tabs
const navTabs = document.querySelectorAll(".nav-tab");
const viewDashboard = document.getElementById("viewDashboard");
const viewLogs = document.getElementById("viewLogs");
const viewSettings = document.getElementById("viewSettings");

navTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    navTabs.forEach((item) => item.classList.remove("active"));
    tab.classList.add("active");
    const target = tab.dataset.view;
    [viewDashboard, viewLogs, viewSettings].forEach((view) => view.classList.add("hidden"));
    const activeView = target === "dashboard" ? viewDashboard : target === "logs" ? viewLogs : viewSettings;
    activeView.classList.remove("hidden");
    activeView.style.animation = "none";
    void activeView.offsetWidth;
    activeView.style.animation = "";
    if (target === "dashboard" && typeof map !== "undefined") {
      setTimeout(() => map.invalidateSize(), 120);
    }
  });
});

// Threshold sliders
const sliderMap = [
  ["cfgLightMax", "valLightMax", "lightMax", (v) => `${v} lx`],
  ["cfgTempMin", "valTempMin", "tempMin", (v) => `${v} °C`],
  ["cfgTempMax", "valTempMax", "tempMax", (v) => `${v} °C`],
  ["cfgSpeedMax", "valSpeedMax", "speedMax", (v) => `${v} km/h`],
  ["cfgShockMove", "valShockMove", "shockMove", (v) => `${v.toFixed(2)} g`],
  ["cfgShockLow", "valShockLow", "shockLow", (v) => `${v.toFixed(2)} g`],
  ["cfgShockMed", "valShockMed", "shockMed", (v) => `${v.toFixed(2)} g`],
  ["cfgShockHeavy", "valShockHeavy", "shockHeavy", (v) => `${v.toFixed(2)} g`],
  ["cfgShockExtreme", "valShockExtreme", "shockExtreme", (v) => `${v.toFixed(2)} g`],
  ["cfgTiltMax", "valTiltMax", "tiltMax", (v) => `${v}°`],
  ["cfgGasMax", "valGasMax", "gasMax", (v) => `${v} raw`]
];

function updateHints() {
  const tempRange = document.getElementById("tempRangeText");
  if (tempRange) tempRange.textContent = `Safe: ${alertCfg.tempMin}°C – ${alertCfg.tempMax}°C`;
  const hintEl = document.getElementById("shockHint");
  if (hintEl) {
    const trigger = {
      movement: alertCfg.shockMove,
      low: alertCfg.shockLow,
      medium: alertCfg.shockMed,
      heavy: alertCfg.shockHeavy,
      extreme: alertCfg.shockExtreme
    }[alertCfg.shockAlertMin] || alertCfg.shockLow;
    hintEl.textContent = `Triggers at ≥ ${Number(trigger).toFixed(2)} g`;
  }
}

function syncSliders() {
  sliderMap.forEach(([inputId, labelId, key, format]) => {
    const input = document.getElementById(inputId);
    const label = document.getElementById(labelId);
    if (input) input.value = alertCfg[key];
    if (label) label.textContent = format(Number(alertCfg[key]));
  });
  const select = document.getElementById("cfgShockAlertMin");
  if (select) select.value = alertCfg.shockAlertMin;
  updateHints();
}

sliderMap.forEach(([inputId, labelId, key, format]) => {
  const input = document.getElementById(inputId);
  if (!input) return;
  input.addEventListener("input", (event) => {
    const value = parseFloat(event.target.value);
    alertCfg[key] = value;
    const label = document.getElementById(labelId);
    if (label) label.textContent = format(value);
    saveAlertConfig();
    updateHints();
    evaluateAll();
  });
});

const shockAlertSelect = document.getElementById("cfgShockAlertMin");
if (shockAlertSelect) {
  shockAlertSelect.addEventListener("change", (event) => {
    alertCfg.shockAlertMin = event.target.value;
    saveAlertConfig();
    updateHints();
    evaluateAll();
  });
}

const resetCfgBtn = document.getElementById("resetCfgBtn");
if (resetCfgBtn) {
  resetCfgBtn.addEventListener("click", () => {
    alertCfg = { ...DEFAULT_CONFIG };
    saveAlertConfig();
    syncSliders();
    evaluateAll();
  });
}
syncSliders();

// Leaflet map
const googleStreets = L.tileLayer(
  "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}",
  { maxZoom: 20, attribution: "Map &copy; Google" }
);
const googleHybrid = L.tileLayer(
  "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
  { maxZoom: 20, attribution: "Satellite &copy; Google" }
);
const cartoDark = L.tileLayer(
  "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
  { maxZoom: 19, subdomains: "abcd", attribution: "&copy; OpenStreetMap &copy; CARTO" }
);
const cartoVoyager = L.tileLayer(
  "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
  { maxZoom: 19, subdomains: "abcd", attribution: "&copy; OpenStreetMap &copy; CARTO" }
);

const map = L.map("map", {
  center: [7.8731, 80.7718],
  zoom: 8,
  layers: [googleStreets]
});

L.control.layers({
  "Google Streets": googleStreets,
  "Google Satellite": googleHybrid,
  "Dark Mode": cartoDark,
  "Clean Light": cartoVoyager
}).addTo(map);

let gpsMarker = null;
const routeCoords = [];
const routeLine = L.polyline(routeCoords, { color: "#22c55e", weight: 4 }).addTo(map);

if (recenterBtn) {
  recenterBtn.addEventListener("click", () => {
    if (latestLatLng) map.setView(latestLatLng, 16);
  });
}

// Chart.js live trend chart
const chartLabels = [];
const shockSeries = [];
const tempSeries = [];
const chartCanvas = document.getElementById("telemetryChart");
const telemetryChart = new Chart(chartCanvas, {
  type: "line",
  data: {
    labels: chartLabels,
    datasets: [
      {
        label: "Shock (g)", data: shockSeries, yAxisID: "yShock",
        borderColor: "#22c55e", backgroundColor: "#22c55e",
        borderWidth: 2, tension: 0.35, pointRadius: 3
      },
      {
        label: "Temp (°C)", data: tempSeries, yAxisID: "yTemp",
        borderColor: "#e4e4e7", backgroundColor: "#e4e4e7",
        borderWidth: 2, tension: 0.35, pointRadius: 3
      }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: { legend: { display: false } },
    scales: {
      x: { ticks: { color: "#71717a", maxTicksLimit: 5, maxRotation: 0 }, grid: { color: "#27272a" } },
      yShock: { type: "linear", position: "left", ticks: { color: "#22c55e" }, grid: { color: "#27272a" }, min: 0, suggestedMax: 5 },
      yTemp: { type: "linear", position: "right", ticks: { color: "#a1a1aa" }, grid: { drawOnChartArea: false }, suggestedMin: 15, suggestedMax: 45 }
    }
  }
});

const MAX_CHART_POINTS = 20;
const rawChartHistory = [];
let chartTimeScale = "sec";

function formatBucketKey(dateObj, scale) {
  const pad = (number) => String(number).padStart(2, "0");
  if (scale === "day") return `${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}`;
  if (scale === "hour") return `${pad(dateObj.getHours())}:00`;
  if (scale === "min") return `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
  return `${pad(dateObj.getMinutes())}:${pad(dateObj.getSeconds())}`;
}

function rebuildChart() {
  chartLabels.length = 0;
  shockSeries.length = 0;
  tempSeries.length = 0;

  if (chartTimeScale === "sec") {
    rawChartHistory.slice(-MAX_CHART_POINTS).forEach((point) => {
      chartLabels.push(formatBucketKey(point.ts, "sec"));
      shockSeries.push(point.shock);
      tempSeries.push(point.temp);
    });
  } else {
    const buckets = new Map();
    rawChartHistory.forEach((point) => {
      const key = formatBucketKey(point.ts, chartTimeScale);
      const previous = buckets.get(key);
      if (!previous) buckets.set(key, { shock: point.shock, temp: point.temp });
      else {
        previous.shock = Math.max(previous.shock, point.shock);
        previous.temp = point.temp;
      }
    });
    Array.from(buckets.entries()).slice(-MAX_CHART_POINTS).forEach(([label, values]) => {
      chartLabels.push(label);
      shockSeries.push(values.shock);
      tempSeries.push(values.temp);
    });
  }
  telemetryChart.update();
}

function pushChartPoint(shockValue) {
  rawChartHistory.push({
    ts: new Date(),
    shock: shockValue,
    temp: latestTempForChart !== null ? latestTempForChart : 0
  });
  if (rawChartHistory.length > 500) rawChartHistory.shift();
  rebuildChart();
}

const chartTimeScaleSelect = document.getElementById("chartTimeScale");
if (chartTimeScaleSelect) {
  chartTimeScaleSelect.addEventListener("change", (event) => {
    chartTimeScale = event.target.value;
    rebuildChart();
  });
}

const toggleShockLine = document.getElementById("toggleShockLine");
if (toggleShockLine) {
  toggleShockLine.addEventListener("change", (event) => {
    telemetryChart.setDatasetVisibility(0, event.target.checked);
    telemetryChart.update();
  });
}
const toggleTempLine = document.getElementById("toggleTempLine");
if (toggleTempLine) {
  toggleTempLine.addEventListener("change", (event) => {
    telemetryChart.setDatasetVisibility(1, event.target.checked);
    telemetryChart.update();
  });
}

// UI helper functions
function setBadge(id, text, level) {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = text;
  element.className = "badge " + level;
}

function updateGauge(gValue) {
  const fill = document.getElementById("shockGaugeFill");
  if (!fill) return;
  const maxArc = 251.33;
  const ratio = Math.min(1, Math.max(0, gValue / 5.0));
  fill.style.strokeDashoffset = (maxArc * (1 - ratio)).toFixed(2);
  if (gValue >= alertCfg.shockHeavy) fill.style.stroke = "#ef4444";
  else if (gValue >= alertCfg.shockLow) fill.style.stroke = "#f59e0b";
  else fill.style.stroke = "#22c55e";
}

function updateSummary() {
  document.getElementById("summaryAlertsValue").textContent = incidents.length;
  document.getElementById("peakShockVal").textContent = `${tripPeakShock.toFixed(2)} g`;
  document.getElementById("topSpeedVal").textContent = `${tripTopSpeed.toFixed(1)} km/h`;
  const activeCount = Object.values(activeAlerts).filter(Boolean).length;
  setBadge("summaryBadge", activeCount > 0 ? `${activeCount} Active` : "Monitoring", activeCount > 0 ? "danger" : "ok");
}

let dismissedAlertKey = "";

const closeAlertBtn = document.getElementById("closeAlertBtn");
if (closeAlertBtn) {
  closeAlertBtn.addEventListener("click", () => {
    dismissedAlertKey = Object.values(activeAlerts).filter(Boolean).join("|");
    document.getElementById("alertBanner").classList.add("hidden");
  });
}

function updateAlertBanner() {
  const banner = document.getElementById("alertBanner");
  const messageElement = document.getElementById("alertMessage");
  const messages = Object.values(activeAlerts).filter(Boolean);
  const currentKey = messages.join("|");

  if (messages.length === 0) {
    dismissedAlertKey = "";
    banner.classList.add("hidden");
  } else if (currentKey === dismissedAlertKey) {
    banner.classList.add("hidden");
  } else {
    banner.classList.remove("hidden");
    messageElement.innerHTML = messages.map((m) => `<span class="alert-pill">${m}</span>`).join("");
  }
  updateSummary();
}

function renderIncidents() {
  const tbody = document.getElementById("incidentTableBody");
  document.getElementById("incidentCount").textContent = `${incidents.length} ${incidents.length === 1 ? "event" : "events"}`;
  if (incidents.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="4">No tamper or shock incidents recorded yet.</td></tr>';
    updateSummary();
    return;
  }
  tbody.innerHTML = incidents.map((item) => `
    <tr>
      <td>${item.time}</td>
      <td><strong>${item.event}</strong></td>
      <td>${item.details}</td>
      <td>${item.location}</td>
    </tr>`).join("");
  updateSummary();
}

function logIncident(eventType, details) {
  incidents.unshift({ time: currentRtcTime, event: eventType, details, location: currentCoords });
  if (incidents.length > 50) incidents.pop();
  renderIncidents();

  if (typeof fs !== "undefined" && auth.currentUser) {
    fs.collection("incidents").add({
      timestamp: currentRtcTime,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      event: eventType,
      details,
      location: currentCoords
    }).catch((err) => console.warn("Firestore incident save failed:", err.message));
  }
}

const clearLogBtn = document.getElementById("clearLogBtn");
if (clearLogBtn) clearLogBtn.addEventListener("click", () => {
  incidents.length = 0;
  renderIncidents();
});

const resetPeaksBtn = document.getElementById("resetPeaksBtn");
if (resetPeaksBtn) resetPeaksBtn.addEventListener("click", () => {
  tripPeakShock = 0;
  tripTopSpeed = 0;
  updateSummary();
});

const exportCsvBtn = document.getElementById("exportCsvBtn");
if (exportCsvBtn) exportCsvBtn.addEventListener("click", () => {
  if (incidents.length === 0) return alert("No incidents recorded yet.");
  const header = "Time,Event,Details,Location\n";
  const escapeCsv = (value) => `"${String(value).replace(/"/g, '""')}"`;
  const rows = incidents.map((item) => [item.time, item.event, item.details, item.location].map(escapeCsv).join(",")).join("\n");
  const blob = new Blob([header + rows], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "transit_guard_report.csv";
  anchor.click();
  URL.revokeObjectURL(url);
});

// Alert evaluators
let prevBoxOpen = false;
let prevMotionAlert = false;
let prevTiltAlert = false;
let prevTempAlert = false;
let prevOverspeed = false;

function evaluateLight(shouldLog) {
  const valueElement = document.getElementById("lightValue");
  if (!lastLightData || lastLightData.lux === undefined) {
    valueElement.textContent = "NO DATA";
    valueElement.className = "kpi-value";
    setBadge("lightBadge", "No data", "offline");
    activeAlerts.light = null;
    prevBoxOpen = false;
    updateAlertBanner();
    return;
  }
  const lux = Number(lastLightData.lux);
  const isOpen = lux > alertCfg.lightMax;
  valueElement.textContent = isOpen ? "OPEN" : "CLOSED";
  valueElement.className = isOpen ? "kpi-value danger" : "kpi-value green";
  if (isOpen) {
    setBadge("lightBadge", "TAMPER", "danger");
    activeAlerts.light = `Box opened (${lux.toFixed(1)} lx)`;
    if (shouldLog && !prevBoxOpen) logIncident("BOX OPEN", `${lux.toFixed(1)} lx (> ${alertCfg.lightMax} lx)`);
  } else {
    setBadge("lightBadge", "SEALED", "ok");
    activeAlerts.light = null;
  }
  prevBoxOpen = isOpen;
  updateAlertBanner();
}

function evaluateMotion(shouldLog) {
  const orientationElement = document.getElementById("orientationValue");
  if (!lastMotionData || lastMotionData.shock_g === undefined) {
    document.getElementById("shockValue").textContent = "0.00 g";
    document.getElementById("accelXYZ").textContent = "X:0.0 Y:0.0 Z:0.0";
    updateGauge(0);
    setBadge("motionBadge", "No data", "offline");
    orientationElement.textContent = "NO DATA";
    orientationElement.className = "kpi-value";
    setBadge("orientationBadge", "No data", "offline");
    activeAlerts.motion = null;
    activeAlerts.orientation = null;
    prevMotionAlert = false;
    prevTiltAlert = false;
    updateAlertBanner();
    return;
  }

  const g = Number(lastMotionData.shock_g);
  const accelX = Number(lastMotionData.accel_x || 0);
  const accelY = Number(lastMotionData.accel_y || 0);
  const accelZ = Number(lastMotionData.accel_z || 0);
  if (g > tripPeakShock) tripPeakShock = g;
  updateGauge(g);
  document.getElementById("shockValue").textContent = `${g.toFixed(2)} g`;
  document.getElementById("accelXYZ").textContent = `X:${accelX.toFixed(1)} Y:${accelY.toFixed(1)} Z:${accelZ.toFixed(1)}`;

  let tier = "normal", label = "NORMAL", badgeClass = "ok";
  if (g >= alertCfg.shockExtreme) { tier = "extreme"; label = "EXTREME SHOCK"; badgeClass = "shock-extreme"; }
  else if (g >= alertCfg.shockHeavy) { tier = "heavy"; label = "HEAVY SHOCK"; badgeClass = "danger"; }
  else if (g >= alertCfg.shockMed) { tier = "medium"; label = "MEDIUM SHOCK"; badgeClass = "shock-med"; }
  else if (g >= alertCfg.shockLow) { tier = "low"; label = "LOW SHOCK"; badgeClass = "shock-low"; }
  else if (g >= alertCfg.shockMove) { tier = "movement"; label = "MOVEMENT"; badgeClass = "warn"; }
  setBadge("motionBadge", label, badgeClass);

  const motionAlert = SHOCK_RANK[tier] >= SHOCK_RANK[alertCfg.shockAlertMin];
  if (motionAlert) {
    activeAlerts.motion = `${label} (${g.toFixed(2)} g)`;
    if (shouldLog && !prevMotionAlert) logIncident(label, `Peak impact ${g.toFixed(2)} g`);
  } else activeAlerts.motion = null;
  prevMotionAlert = motionAlert;

  const magnitude = Math.sqrt(accelX * accelX + accelY * accelY + accelZ * accelZ);
  if (magnitude > 0.2) {
    const cosZ = Math.max(-1, Math.min(1, accelZ / magnitude));
    const tiltDeg = Math.round((Math.acos(cosZ) * 180) / Math.PI);
    let positionText = "UPRIGHT", positionBadge = "NORMAL", positionBadgeClass = "ok", valueClass = "kpi-value green";
    if (tiltDeg >= 120) {
      positionText = "UPSIDE DOWN"; positionBadge = "WRONG SIDE"; positionBadgeClass = "danger"; valueClass = "kpi-value danger";
    } else if (tiltDeg >= 75) {
      positionText = "SIDEWAYS"; positionBadge = "FLIPPED"; positionBadgeClass = "danger"; valueClass = "kpi-value danger";
    } else if (tiltDeg > alertCfg.tiltMax) {
      positionText = "TILTED"; positionBadge = "WARNING"; positionBadgeClass = "warn"; valueClass = "kpi-value";
    }
    orientationElement.textContent = positionText;
    orientationElement.className = valueClass;
    setBadge("orientationBadge", positionBadge, positionBadgeClass);
    const wrongDirection = tiltDeg > alertCfg.tiltMax;
    if (wrongDirection) {
      activeAlerts.orientation = `Wrong orientation: ${positionText} (${tiltDeg}°)`;
      if (shouldLog && !prevTiltAlert) logIncident("ORIENTATION", `${positionText} (${tiltDeg}° > ${alertCfg.tiltMax}°)`);
    } else activeAlerts.orientation = null;
    prevTiltAlert = wrongDirection;
  }

  if (shouldLog) pushChartPoint(g);
  updateAlertBanner();
}

function evaluateEnv(shouldLog) {
  const tempElement = document.getElementById("tempValue");
  if (!lastEnvData) {
    tempElement.textContent = "0.0°C";
    tempElement.className = "kpi-value green";
    document.getElementById("pressureValue").innerHTML = "0.0 <small>hPa</small>";
    document.getElementById("altitudeValue").textContent = "Altitude: 0.0 m";
    setBadge("tempBadge", "Offline", "offline");
    activeAlerts.temp = null;
    prevTempAlert = false;
    updateAlertBanner();
    return;
  }
  if (lastEnvData.temperature !== undefined) {
    const temperature = Number(lastEnvData.temperature);
    latestTempForChart = temperature;
    tempElement.textContent = `${temperature.toFixed(1)}°C`;
    const outOfRange = temperature > alertCfg.tempMax || temperature < alertCfg.tempMin;
    tempElement.className = outOfRange ? "kpi-value danger" : "kpi-value green";
    if (outOfRange) {
      setBadge("tempBadge", temperature > alertCfg.tempMax ? "HIGH TEMP" : "LOW TEMP", "danger");
      activeAlerts.temp = `Temp alert (${temperature.toFixed(1)} °C)`;
      if (shouldLog && !prevTempAlert) logIncident("TEMP ALERT", `${temperature.toFixed(1)} °C (safe ${alertCfg.tempMin}–${alertCfg.tempMax} °C)`);
    } else {
      setBadge("tempBadge", "NORMAL", "ok");
      activeAlerts.temp = null;
    }
    prevTempAlert = outOfRange;
    updateAlertBanner();
  }
  if (lastEnvData.pressure !== undefined) {
    const pressure = Number(lastEnvData.pressure);
    const altitude = lastEnvData.altitude !== undefined ? Number(lastEnvData.altitude).toFixed(1) : "0.0";
    document.getElementById("pressureValue").innerHTML = `${pressure.toFixed(1)} <small>hPa</small>`;
    document.getElementById("altitudeValue").textContent = `Altitude: ${altitude} m`;
  }
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

let lastAcceptedGps = null;

function evaluateGps(shouldLog) {
  const mapLink = document.getElementById("gpsMapLink");
  const speedElement = document.getElementById("speedValue");
  if (!lastGpsData || !lastGpsData.fix || lastGpsData.lat === undefined || lastGpsData.lng === undefined) {
    latestLatLng = null;
    recenterBtn.disabled = true;
    currentCoords = "No GPS fix";
    speedElement.innerHTML = "0.0 <small>km/h</small>";
    speedElement.className = "kpi-value green";
    setBadge("gpsBadge", lastGpsData ? "No Fix" : "No GPS", "offline");
    setBadge("mapStatusBadge", lastGpsData ? "Waiting for Fix" : "No GPS Fix", "offline");
    mapLink.href = "#";
    mapLink.className = "mini-btn disabled";
    activeAlerts.speed = null;
    prevOverspeed = false;
    updateAlertBanner();
    return;
  }

  let latitude = Number(lastGpsData.lat);
  let longitude = Number(lastGpsData.lng);
  let speedNumber = Number(lastGpsData.speed_kmh || 0);
  const satellites = Number(lastGpsData.sats || 0);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || (latitude === 0 && longitude === 0)) return;

  // 1. Require at least 4 satellites for reliable 3D accuracy
  if (satellites > 0 && satellites < 4) {
    setBadge("mapStatusBadge", `Weak Fix (${satellites} sats)`, "warn");
    return;
  }

  // 2. Website-side jitter & glitch filter (keeps .ino raw-only)
  if (lastAcceptedGps) {
    const distM = haversineMeters(lastAcceptedGps[0], lastAcceptedGps[1], latitude, longitude);
    if (distM > 500) {
      // Reject sudden impossible teleport spikes
      return;
    }
    if (distM < 8 && speedNumber < 2.5) {
      // Stationary deadband: clamp jitter & drift speed to 0
      latitude = lastAcceptedGps[0];
      longitude = lastAcceptedGps[1];
      speedNumber = 0;
    } else {
      // Smooth slight zig-zags with EMA (alpha = 0.35)
      latitude = lastAcceptedGps[0] * 0.65 + latitude * 0.35;
      longitude = lastAcceptedGps[1] * 0.65 + longitude * 0.35;
    }
  }
  lastAcceptedGps = [latitude, longitude];
  if (speedNumber < 1.5) speedNumber = 0;

  const speed = speedNumber.toFixed(1);

  if (speedNumber > tripTopSpeed) tripTopSpeed = speedNumber;
  latestLatLng = [latitude, longitude];
  recenterBtn.disabled = false;
  currentCoords = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  speedElement.innerHTML = `${speed} <small>km/h</small>`;
  setBadge("mapStatusBadge", `Live (${satellites} sats)`, "ok");

  const overspeed = speedNumber > alertCfg.speedMax;
  speedElement.className = overspeed ? "kpi-value danger" : "kpi-value green";
  if (overspeed) {
    setBadge("gpsBadge", "OVERSPEED", "danger");
    activeAlerts.speed = `Overspeed (${speed} km/h)`;
    if (shouldLog && !prevOverspeed) logIncident("OVERSPEED", `${speed} km/h (limit ${alertCfg.speedMax} km/h)`);
  } else {
    setBadge("gpsBadge", speedNumber >= 2.0 ? "MOVING" : "STATIONARY", "ok");
    activeAlerts.speed = null;
  }
  prevOverspeed = overspeed;
  updateAlertBanner();

  mapLink.href = `https://www.google.com/maps?q=${latitude},${longitude}`;
  mapLink.className = "mini-btn";
  if (shouldLog) {
    const firstMarker = !gpsMarker;
    if (firstMarker) {
      gpsMarker = L.marker(latestLatLng).addTo(map);
      map.setView(latestLatLng, 16);
    } else {
      gpsMarker.setLatLng(latestLatLng);
      map.panTo(latestLatLng);
    }
    gpsMarker.bindPopup(`<b>Transit Guard</b><br>Speed: ${speed} km/h<br>Sats: ${satellites}`);
    if (firstMarker) gpsMarker.openPopup();
    routeCoords.push(latestLatLng);
    routeLine.setLatLngs(routeCoords);
    setTimeout(() => map.invalidateSize(), 100);
  }
}

let prevGasAlert = false;
function evaluateGas(shouldLog) {
  const gasEl = document.getElementById("gasValue");
  const voltEl = document.getElementById("gasVoltText");
  if (!lastGasData || lastGasData.raw === undefined) {
    gasEl.innerHTML = "0 <small>raw</small>";
    gasEl.className = "kpi-value green";
    voltEl.textContent = "0.00 V (ADC)";
    setBadge("gasBadge", "No data", "offline");
    activeAlerts.gas = null;
    updateAlertBanner();
    return;
  }

  const raw = Number(lastGasData.raw);
  const volt = lastGasData.voltage !== undefined ? Number(lastGasData.voltage) : (raw / 4095) * 3.3;
  const aoVolt = lastGasData.sensor_volt !== undefined ? Number(lastGasData.sensor_volt) : volt * 1.5;
  gasEl.innerHTML = `${raw} <small>raw</small>`;
  voltEl.textContent = `${volt.toFixed(2)} V (ADC) · ${aoVolt.toFixed(2)} V (AO) · Limit: ${alertCfg.gasMax}`;

  const isHigh = raw >= alertCfg.gasMax;
  const isElevated = !isHigh && raw >= alertCfg.gasMax * 0.75;
  gasEl.className = isHigh ? "kpi-value danger" : "kpi-value green";

  if (isHigh) {
    setBadge("gasBadge", "GAS ALERT", "danger");
    activeAlerts.gas = `Gas/Spoilage detected (${raw} raw)`;
    if (shouldLog && !prevGasAlert) {
      logIncident("GAS ALERT", `${raw} raw / ${aoVolt.toFixed(2)} V AO (limit ${alertCfg.gasMax})`);
    }
  } else if (isElevated) {
    setBadge("gasBadge", "ELEVATED", "warn");
    activeAlerts.gas = null;
  } else {
    setBadge("gasBadge", "FRESH / OK", "ok");
    activeAlerts.gas = null;
  }
  prevGasAlert = isHigh;
  updateAlertBanner();
}

function evaluateAll() {
  evaluateLight(false);
  evaluateMotion(false);
  evaluateEnv(false);
  evaluateGps(false);
  evaluateGas(false);
}

// Loading screen: start after the map and dashboard are initialized.
setTimeout(() => {
  if (!loaderScreen) return;
  loaderScreen.classList.add("fade-out");
  setTimeout(() => map.invalidateSize(), 200);
}, 1200);

// Firebase Authentication, Realtime Database, and Cloud Firestore
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.database();
const fs = firebase.firestore();
let historyLoaded = false;

async function loadPreviousHistory() {
  if (historyLoaded) return;
  historyLoaded = true;
  try {
    const incSnap = await fs.collection("incidents")
      .orderBy("createdAt", "desc")
      .limit(50)
      .get();

    if (!incSnap.empty) {
      incidents.length = 0;
      incSnap.forEach((doc) => {
        const d = doc.data();
        incidents.push({
          time: d.timestamp || "-",
          event: d.event || "-",
          details: d.details || "-",
          location: d.location || "No GPS fix"
        });
      });
      renderIncidents();
    }

    const readSnap = await fs.collection("readings")
      .orderBy("timestamp", "desc")
      .limit(30)
      .get();

    if (!readSnap.empty) {
      const docs = [];
      readSnap.forEach((doc) => docs.push(doc.data()));
      docs.reverse().forEach((d) => {
        const parsed = d.timestamp ? new Date(String(d.timestamp).replace(" ", "T")) : new Date();
        rawChartHistory.push({
          ts: Number.isNaN(parsed.getTime()) ? new Date() : parsed,
          shock: Number(d.shock_g || 0),
          temp: Number(d.temperature || 0)
        });

        const hLat = Number(d.lat);
        const hLng = Number(d.lng);
        if (Number.isFinite(hLat) && Number.isFinite(hLng) && (hLat !== 0 || hLng !== 0)) {
          routeCoords.push([hLat, hLng]);
        }
      });
      rebuildChart();

      if (routeCoords.length > 0 && !latestLatLng) {
        const lastPt = routeCoords[routeCoords.length - 1];
        latestLatLng = lastPt;
        recenterBtn.disabled = false;
        const mapLink = document.getElementById("gpsMapLink");
        if (mapLink) {
          mapLink.href = `https://www.google.com/maps?q=${lastPt[0]},${lastPt[1]}`;
          mapLink.className = "mini-btn";
        }
        routeLine.setLatLngs(routeCoords);
        if (!gpsMarker) {
          gpsMarker = L.marker(lastPt).addTo(map);
        } else {
          gpsMarker.setLatLng(lastPt);
        }
        gpsMarker.bindPopup(`<b>Last Known Location</b><br>${lastPt[0].toFixed(5)}, ${lastPt[1].toFixed(5)}`).openPopup();
        map.setView(lastPt, 15);
        setBadge("mapStatusBadge", "Last Known", "warn");
        setTimeout(() => map.invalidateSize(), 100);
      }
    }
  } catch (err) {
    console.warn("Could not load Firestore history:", err.message);
  }
}

function attachDatabaseListeners() {
  console.log("Firebase authentication successful. Attaching database listeners...");
  loadPreviousHistory();

  db.ref(".info/connected").on("value", (snapshot) => {
    const connected = snapshot.val() === true;
    statusEl.className = connected ? "status connected" : "status disconnected";
    statusTextEl.textContent = connected ? "Connected" : "Disconnected";
  });

  db.ref("transit_guard/status").on("value", (snapshot) => {
    const data = snapshot.val();
    if (!data) return;
    document.getElementById("deviceStatus").textContent = data.online ? "Online" : "Offline";
    currentRtcTime = data.timestamp || "0000-00-00 00:00:00";
    document.getElementById("rtcTimestamp").textContent = currentRtcTime;
  });

  db.ref("transit_guard/light").on("value", (snapshot) => {
    lastLightData = snapshot.val();
    evaluateLight(true);
  });
  db.ref("transit_guard/motion").on("value", (snapshot) => {
    lastMotionData = snapshot.val();
    evaluateMotion(true);
  });
  db.ref("transit_guard/environment").on("value", (snapshot) => {
    lastEnvData = snapshot.val();
    evaluateEnv(true);
  });
  db.ref("transit_guard/air_quality").on("value", (snapshot) => {
    lastGasData = snapshot.val();
    evaluateGas(true);
  });
  db.ref("transit_guard/sd").on("value", (snapshot) => {
    const sd = snapshot.val();
    const el = document.getElementById("sdCardStatus");
    if (!el) return;
    if (!sd) { el.textContent = "Unknown"; return; }
    el.textContent = sd.ok
      ? `OK (${sd.used_mb || 0} / ${sd.total_mb || 0} MB${sd.queued ? " · Syncing" : ""})`
      : "Failed / Missing";
  });
  db.ref("transit_guard/gps").on("value", (snapshot) => {
    lastGpsData = snapshot.val();
    evaluateGps(true);
  });
}

// Reuse an existing signed-in session; otherwise ask for credentials for this test.
auth.onAuthStateChanged((user) => {
  if (user) {
    attachDatabaseListeners();
    return;
  }

  const email = prompt("Enter your Firebase Authentication email:");
  const password = prompt("Enter your Firebase Authentication password:");
  if (!email || !password) {
    console.error("Firebase sign-in cancelled. Dashboard data cannot load until you sign in.");
    statusTextEl.textContent = "Sign-in required";
    return;
  }

  auth.signInWithEmailAndPassword(email.trim(), password)
    .then(() => {
      // onAuthStateChanged will attach the database listeners.
      console.log("Firebase sign-in successful.");
    })
    .catch((error) => {
      console.error("Firebase sign-in failed:", error.code, error.message);
      alert(`Firebase login failed: ${error.message}`);
      statusTextEl.textContent = "Authentication failed";
    });
});
