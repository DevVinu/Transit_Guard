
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
let alertCfg = loadAlertConfig();

function loadAlertConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem("transit_guard_cfg"));
    return saved ? { ...DEFAULT_CONFIG, ...saved } : { ...DEFAULT_CONFIG };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function saveAlertConfig() {
  localStorage.setItem("transit_guard_cfg", JSON.stringify(alertCfg));
}

// DOM Refs
const statusEl = document.getElementById("connectionStatus");
const statusTextEl = document.getElementById("connectionText");
const recenterBtn = document.getElementById("recenterBtn");
const loaderScreen = document.getElementById("loaderScreen");

// State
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

// Tab Navigation (Dashboard / Logs / Settings)
const navTabs = document.querySelectorAll(".nav-tab");
const viewDashboard = document.getElementById("viewDashboard");
const viewLogs = document.getElementById("viewLogs");
const viewSettings = document.getElementById("viewSettings");

navTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    navTabs.forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    const target = tab.dataset.view;

    [viewDashboard, viewLogs, viewSettings].forEach((v) => v.classList.add("hidden"));
    const activeView = target === "dashboard" ? viewDashboard : target === "logs" ? viewLogs : viewSettings;
    activeView.classList.remove("hidden");

    // Re-trigger page transition animation
    activeView.style.animation = "none";
    void activeView.offsetWidth;
    activeView.style.animation = "";

    if (target === "dashboard") setTimeout(() => map.invalidateSize(), 120);
  });
});

// Threshold Sliders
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

function syncSliders() {
  sliderMap.forEach(([inputId, labelId, key, fmt]) => {
    document.getElementById(inputId).value = alertCfg[key];
    document.getElementById(labelId).textContent = fmt(Number(alertCfg[key]));
  });
  const sel = document.getElementById("cfgShockAlertMin");
  if (sel) sel.value = alertCfg.shockAlertMin;
  updateHints();
}

function updateHints() {
  document.getElementById("tempRangeText").textContent = `Safe: ${alertCfg.tempMin}°C – ${alertCfg.tempMax}°C`;
  const hintEl = document.getElementById("shockHint");
  if (hintEl) {
    const trig = {
      movement: alertCfg.shockMove,
      low: alertCfg.shockLow,
      medium: alertCfg.shockMed,
      heavy: alertCfg.shockHeavy,
      extreme: alertCfg.shockExtreme
    }[alertCfg.shockAlertMin] || alertCfg.shockLow;
    hintEl.textContent = `Triggers at ≥ ${Number(trig).toFixed(2)} g`;
  }
}

sliderMap.forEach(([inputId, labelId, key, fmt]) => {
  document.getElementById(inputId).addEventListener("input", (e) => {
    const val = parseFloat(e.target.value);
    alertCfg[key] = val;
    document.getElementById(labelId).textContent = fmt(val);
    saveAlertConfig();
    updateHints();
    evaluateAll();
  });
});

const shockAlertSelect = document.getElementById("cfgShockAlertMin");
if (shockAlertSelect) {
  shockAlertSelect.addEventListener("change", (e) => {
    alertCfg.shockAlertMin = e.target.value;
    saveAlertConfig();
    updateHints();
    evaluateAll();
  });
}

document.getElementById("resetCfgBtn").addEventListener("click", () => {
  alertCfg = { ...DEFAULT_CONFIG };
  saveAlertConfig();
  syncSliders();
  evaluateAll();
});

syncSliders();

// Loading Screen
setTimeout(() => {
  if (!loaderScreen) return;
  loaderScreen.classList.add("fade-out");
  setTimeout(() => map.invalidateSize(), 200);
}, 1200);

// Multi-Layer Leaflet Map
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

recenterBtn.addEventListener("click", () => {
  if (latestLatLng) map.setView(latestLatLng, 16);
});

// Live Trend Chart (Chart.js)
const chartLabels = [];
const shockSeries = [];
const tempSeries = [];

const telemetryChart = new Chart(document.getElementById("telemetryChart"), {
  type: "line",
  data: {
    labels: chartLabels,
    datasets: [
      {
        label: "Shock (g)",
        data: shockSeries,
        yAxisID: "yShock",
        borderColor: "#22c55e",
        backgroundColor: "#22c55e",
        borderWidth: 2,
        tension: 0.35,
        pointRadius: 3
      },
      {
        label: "Temp (°C)",
        data: tempSeries,
        yAxisID: "yTemp",
        borderColor: "#e4e4e7",
        backgroundColor: "#e4e4e7",
        borderWidth: 2,
        tension: 0.35,
        pointRadius: 3
      }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: {
      legend: { display: false }
    },
    scales: {
      x: { ticks: { color: "#71717a", maxTicksLimit: 5, maxRotation: 0 }, grid: { color: "#27272a" } },
      yShock: {
        type: "linear",
        position: "left",
        ticks: { color: "#22c55e" },
        grid: { color: "#27272a" },
        min: 0,
        suggestedMax: 5
      },
      yTemp: {
        type: "linear",
        position: "right",
        ticks: { color: "#a1a1aa" },
        grid: { drawOnChartArea: false },
        suggestedMin: 15,
        suggestedMax: 45
      }
    }
  }
});

const MAX_CHART_POINTS = 20;
const rawChartHistory = [];
let chartTimeScale = "sec";

function formatBucketKey(dateObj, scale) {
  const pad = (n) => String(n).padStart(2, "0");
  if (scale === "day") {
    return `${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}`;
  }
  if (scale === "hour") {
    return `${pad(dateObj.getHours())}:00`;
  }
  if (scale === "min") {
    return `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
  }
  return `${pad(dateObj.getMinutes())}:${pad(dateObj.getSeconds())}`;
}

function rebuildChart() {
  chartLabels.length = 0;
  shockSeries.length = 0;
  tempSeries.length = 0;

  if (chartTimeScale === "sec") {
    const recent = rawChartHistory.slice(-MAX_CHART_POINTS);
    recent.forEach((p) => {
      chartLabels.push(formatBucketKey(p.ts, "sec"));
      shockSeries.push(p.shock);
      tempSeries.push(p.temp);
    });
  } else {
    const buckets = new Map();
    rawChartHistory.forEach((p) => {
      const key = formatBucketKey(p.ts, chartTimeScale);
      const prev = buckets.get(key);
      if (!prev) {
        buckets.set(key, { shock: p.shock, temp: p.temp });
      } else {
        prev.shock = Math.max(prev.shock, p.shock);
        prev.temp = p.temp;
      }
    });
    const entries = Array.from(buckets.entries()).slice(-MAX_CHART_POINTS);
    entries.forEach(([label, vals]) => {
      chartLabels.push(label);
      shockSeries.push(vals.shock);
      tempSeries.push(vals.temp);
    });
  }

  telemetryChart.update();
}

function pushChartPoint(shockVal) {
  rawChartHistory.push({
    ts: new Date(),
    shock: shockVal,
    temp: latestTempForChart !== null ? latestTempForChart : 0
  });
  if (rawChartHistory.length > 500) rawChartHistory.shift();
  rebuildChart();
}

document.getElementById("chartTimeScale").addEventListener("change", (e) => {
  chartTimeScale = e.target.value;
  rebuildChart();
});

document.getElementById("toggleShockLine").addEventListener("change", (e) => {
  telemetryChart.setDatasetVisibility(0, e.target.checked);
  telemetryChart.update();
});

document.getElementById("toggleTempLine").addEventListener("change", (e) => {
  telemetryChart.setDatasetVisibility(1, e.target.checked);
  telemetryChart.update();
});

// UI Helpers
function setBadge(id, text, level) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.className = "badge " + level;
}

function updateGauge(gVal) {
  const fill = document.getElementById("shockGaugeFill");
  const maxArc = 251.33;
  const ratio = Math.min(1, Math.max(0, gVal / 5.0));
  fill.style.strokeDashoffset = (maxArc * (1 - ratio)).toFixed(2);

  if (gVal >= alertCfg.shockHeavy) fill.style.stroke = "#ef4444";
  else if (gVal >= alertCfg.shockLow) fill.style.stroke = "#f59e0b";
  else fill.style.stroke = "#22c55e";
}

function updateSummary() {
  document.getElementById("summaryAlertsValue").textContent = incidents.length;
  document.getElementById("peakShockVal").textContent = `${tripPeakShock.toFixed(2)} g`;
  document.getElementById("topSpeedVal").textContent = `${tripTopSpeed.toFixed(1)} km/h`;

  const activeCount = Object.values(activeAlerts).filter(Boolean).length;
  setBadge("summaryBadge", activeCount > 0 ? `${activeCount} Active` : "Monitoring", activeCount > 0 ? "danger" : "ok");
}

function updateAlertBanner() {
  const banner = document.getElementById("alertBanner");
  const msgEl = document.getElementById("alertMessage");
  const messages = Object.values(activeAlerts).filter(Boolean);
  if (messages.length === 0) {
    banner.classList.add("hidden");
  } else {
    banner.classList.remove("hidden");
    msgEl.textContent = messages.join("  |  ");
  }
  updateSummary();
}

function renderIncidents() {
  const tbody = document.getElementById("incidentTableBody");
  document.getElementById("incidentCount").textContent =
    incidents.length + (incidents.length === 1 ? " event" : " events");

  if (incidents.length === 0) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="4">No tamper or shock incidents recorded yet.</td></tr>`;
    updateSummary();
    return;
  }

  tbody.innerHTML = incidents
    .map(
      (i) => `
      <tr>
        <td>${i.time}</td>
        <td><strong>${i.event}</strong></td>
        <td>${i.details}</td>
        <td>${i.location}</td>
      </tr>`
    )
    .join("");
  updateSummary();
}

function logIncident(eventType, details) {
  incidents.unshift({ time: currentRtcTime, event: eventType, details, location: currentCoords });
  if (incidents.length > 50) incidents.pop();
  renderIncidents();
}

document.getElementById("clearLogBtn").addEventListener("click", () => {
  incidents.length = 0;
  renderIncidents();
});

document.getElementById("resetPeaksBtn").addEventListener("click", () => {
  tripPeakShock = 0;
  tripTopSpeed = 0;
  updateSummary();
});

document.getElementById("exportCsvBtn").addEventListener("click", () => {
  if (incidents.length === 0) return alert("No incidents recorded yet.");
  const header = "Time,Event,Details,Location\n";
  const rows = incidents.map((i) => `"${i.time}","${i.event}","${i.details}","${i.location}"`).join("\n");
  const blob = new Blob([header + rows], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "transit_guard_report.csv";
  a.click();
  URL.revokeObjectURL(url);
});

// Evaluators (100% Web-Side)
let prevBoxOpen = false;
function evaluateLight(shouldLog) {
  const valEl = document.getElementById("lightValue");
  if (!lastLightData || lastLightData.lux === undefined) {
    valEl.textContent = "NO DATA";
    valEl.className = "kpi-value";
    setBadge("lightBadge", "No data", "offline");
    activeAlerts.light = null;
    updateAlertBanner();
    return;
  }
  const lux = Number(lastLightData.lux);
  const isOpen = lux > alertCfg.lightMax;
  valEl.textContent = isOpen ? "OPEN" : "CLOSED";
  valEl.className = isOpen ? "kpi-value danger" : "kpi-value green";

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

let prevTiltAlert = false;
function evaluateMotion(shouldLog) {
  const orientEl = document.getElementById("orientationValue");

  if (!lastMotionData || lastMotionData.shock_g === undefined) {
    document.getElementById("shockValue").textContent = "0.00 g";
    document.getElementById("accelXYZ").textContent = "X:0.0 Y:0.0 Z:0.0";
    updateGauge(0);
    setBadge("motionBadge", "No data", "offline");
    orientEl.textContent = "NO DATA";
    orientEl.className = "kpi-value";
    setBadge("orientationBadge", "No data", "offline");
    activeAlerts.motion = null;
    activeAlerts.orientation = null;
    updateAlertBanner();
    return;
  }

  const g = Number(lastMotionData.shock_g);
  const ax = Number(lastMotionData.accel_x || 0);
  const ay = Number(lastMotionData.accel_y || 0);
  const az = Number(lastMotionData.accel_z || 0);

  if (g > tripPeakShock) tripPeakShock = g;
  updateGauge(g);

  document.getElementById("shockValue").textContent = g.toFixed(2) + " g";
  document.getElementById("accelXYZ").textContent =
    `X:${ax.toFixed(1)} Y:${ay.toFixed(1)} Z:${az.toFixed(1)}`;

  let tier = "normal", label = "NORMAL", badgeClass = "ok";
  if (g >= alertCfg.shockExtreme) { tier = "extreme"; label = "EXTREME SHOCK"; badgeClass = "shock-extreme"; }
  else if (g >= alertCfg.shockHeavy) { tier = "heavy"; label = "HEAVY SHOCK"; badgeClass = "danger"; }
  else if (g >= alertCfg.shockMed) { tier = "medium"; label = "MEDIUM SHOCK"; badgeClass = "shock-med"; }
  else if (g >= alertCfg.shockLow) { tier = "low"; label = "LOW SHOCK"; badgeClass = "shock-low"; }
  else if (g >= alertCfg.shockMove) { tier = "movement"; label = "MOVEMENT"; badgeClass = "warn"; }

  setBadge("motionBadge", label, badgeClass);

  if (SHOCK_RANK[tier] >= SHOCK_RANK[alertCfg.shockAlertMin]) {
    activeAlerts.motion = `${label} (${g.toFixed(2)} g)`;
    if (shouldLog) logIncident(label, `Peak impact ${g.toFixed(2)} g`);
  } else {
    activeAlerts.motion = null;
  }

  // Cargo Orientation / Direction from MPU-6050 gravity vector
  const mag = Math.sqrt(ax * ax + ay * ay + az * az);
  if (mag > 0.2) {
    const cosZ = Math.max(-1, Math.min(1, az / mag));
    const tiltDeg = Math.round((Math.acos(cosZ) * 180) / Math.PI);

    let posText = "UPRIGHT";
    let posBadge = "NORMAL";
    let posBadgeClass = "ok";
    let posValClass = "kpi-value green";

    if (tiltDeg >= 120) {
      posText = "UPSIDE DOWN";
      posBadge = "WRONG SIDE";
      posBadgeClass = "danger";
      posValClass = "kpi-value danger";
    } else if (tiltDeg >= 75) {
      posText = "SIDEWAYS";
      posBadge = "FLIPPED";
      posBadgeClass = "danger";
      posValClass = "kpi-value danger";
    } else if (tiltDeg > alertCfg.tiltMax) {
      posText = "TILTED";
      posBadge = "WARNING";
      posBadgeClass = "warn";
      posValClass = "kpi-value";
    }

    orientEl.textContent = posText;
    orientEl.className = posValClass;
    setBadge("orientationBadge", posBadge, posBadgeClass);

    const isWrongDir = tiltDeg > alertCfg.tiltMax;
    if (isWrongDir) {
      activeAlerts.orientation = `Wrong orientation: ${posText} (${tiltDeg}°)`;
      if (shouldLog && !prevTiltAlert) {
        logIncident("ORIENTATION", `${posText} (${tiltDeg}° > ${alertCfg.tiltMax}°)`);
      }
    } else {
      activeAlerts.orientation = null;
    }
    prevTiltAlert = isWrongDir;
  }

  if (shouldLog) pushChartPoint(g);
  updateAlertBanner();
}

let prevTempAlert = false;
function evaluateEnv(shouldLog) {
  const tempEl = document.getElementById("tempValue");
  if (!lastEnvData) {
    tempEl.textContent = "0.0°C";
    tempEl.className = "kpi-value green";
    document.getElementById("pressureValue").innerHTML = "0.0 <small>hPa</small>";
    document.getElementById("altitudeValue").textContent = "Altitude: 0.0 m";
    setBadge("tempBadge", "Offline", "offline");
    activeAlerts.temp = null;
    updateAlertBanner();
    return;
  }

  if (lastEnvData.temperature !== undefined) {
    const t = Number(lastEnvData.temperature);
    latestTempForChart = t;
    tempEl.textContent = t.toFixed(1) + "°C";
    const isOut = t > alertCfg.tempMax || t < alertCfg.tempMin;
    tempEl.className = isOut ? "kpi-value danger" : "kpi-value green";

    if (isOut) {
      setBadge("tempBadge", t > alertCfg.tempMax ? "HIGH TEMP" : "LOW TEMP", "danger");
      activeAlerts.temp = `Temp alert (${t.toFixed(1)} °C)`;
      if (shouldLog && !prevTempAlert) {
        logIncident("TEMP ALERT", `${t.toFixed(1)} °C (safe ${alertCfg.tempMin}–${alertCfg.tempMax} °C)`);
      }
    } else {
      setBadge("tempBadge", "NORMAL", "ok");
      activeAlerts.temp = null;
    }
    prevTempAlert = isOut;
    updateAlertBanner();
  }

  if (lastEnvData.pressure !== undefined) {
    const p = Number(lastEnvData.pressure);
    const alt = lastEnvData.altitude !== undefined ? Number(lastEnvData.altitude).toFixed(1) : "0.0";
    document.getElementById("pressureValue").innerHTML = `${p.toFixed(1)} <small>hPa</small>`;
    document.getElementById("altitudeValue").textContent = `Altitude: ${alt} m`;
  }
}

let prevOverspeed = false;
function evaluateGps(shouldLog) {
  const mapLink = document.getElementById("gpsMapLink");
  const spdEl = document.getElementById("speedValue");

  if (!lastGpsData || !lastGpsData.fix) {
    latestLatLng = null;
    recenterBtn.disabled = true;
    currentCoords = "No GPS fix";
    spdEl.innerHTML = "0.0 <small>km/h</small>";
    spdEl.className = "kpi-value green";
    setBadge("gpsBadge", lastGpsData ? "No Fix" : "No GPS", "offline");
    setBadge("mapStatusBadge", lastGpsData ? "Waiting for Fix" : "No GPS Fix", "offline");
    mapLink.href = "#";
    mapLink.className = "mini-btn disabled";
    activeAlerts.speed = null;
    updateAlertBanner();
    return;
  }

  const lat = Number(lastGpsData.lat);
  const lng = Number(lastGpsData.lng);
  const spdNum = Number(lastGpsData.speed_kmh || 0);
  const spd = spdNum.toFixed(1);
  const sats = lastGpsData.sats || 0;

  if (spdNum > tripTopSpeed) tripTopSpeed = spdNum;
  latestLatLng = [lat, lng];
  recenterBtn.disabled = false;
  currentCoords = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

  spdEl.innerHTML = `${spd} <small>km/h</small>`;
  setBadge("mapStatusBadge", `Live (${sats} sats)`, "ok");

  const isOverspeed = spdNum > alertCfg.speedMax;
  spdEl.className = isOverspeed ? "kpi-value danger" : "kpi-value green";

  if (isOverspeed) {
    setBadge("gpsBadge", "OVERSPEED", "danger");
    activeAlerts.speed = `Overspeed (${spd} km/h)`;
    if (shouldLog && !prevOverspeed) logIncident("OVERSPEED", `${spd} km/h (limit ${alertCfg.speedMax} km/h)`);
  } else {
    setBadge("gpsBadge", spdNum >= 2.0 ? "MOVING" : "STATIONARY", "ok");
    activeAlerts.speed = null;
  }
  prevOverspeed = isOverspeed;
  updateAlertBanner();

  mapLink.href = `https://www.google.com/maps?q=${lat},${lng}`;
  mapLink.className = "mini-btn";

  if (shouldLog) {
    if (!gpsMarker) {
      gpsMarker = L.marker(latestLatLng).addTo(map);
      map.setView(latestLatLng, 16);
    } else {
      gpsMarker.setLatLng(latestLatLng);
      map.panTo(latestLatLng);
    }
    gpsMarker.bindPopup(`<b>Transit Guard</b><br>Speed: ${spd} km/h<br>Sats: ${sats}`).openPopup();
    routeCoords.push(latestLatLng);
    routeLine.setLatLngs(routeCoords);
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
  gasEl.innerHTML = `${raw} <small>raw</small>`;
  voltEl.textContent = `${volt.toFixed(2)} V (ADC) · Limit: ${alertCfg.gasMax}`;

  const isHigh = raw > alertCfg.gasMax;
  gasEl.className = isHigh ? "kpi-value danger" : "kpi-value green";

  if (isHigh) {
    setBadge("gasBadge", "GAS ALERT", "danger");
    activeAlerts.gas = `Gas/Spoilage detected (${raw} raw)`;
    if (shouldLog && !prevGasAlert) {
      logIncident("GAS ALERT", `${raw} raw / ${volt.toFixed(2)} V (limit ${alertCfg.gasMax})`);
    }
  } else {
    setBadge("gasBadge", "NORMAL", "ok");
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

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const db = firebase.database();

db.ref(".info/connected").on("value", (snap) => {
  statusEl.className = snap.val() === true ? "status connected" : "status disconnected";
  statusTextEl.textContent = snap.val() === true ? "Connected" : "Disconnected";
});

db.ref("transit_guard/status").on("value", (snap) => {
  const data = snap.val();
  if (!data) return;
  document.getElementById("deviceStatus").textContent = data.online ? "Online" : "Offline";
  currentRtcTime = data.timestamp || "0000-00-00 00:00:00";
  document.getElementById("rtcTimestamp").textContent = currentRtcTime;
});

db.ref("transit_guard/light").on("value", (snap) => { lastLightData = snap.val(); evaluateLight(true); });
db.ref("transit_guard/motion").on("value", (snap) => { lastMotionData = snap.val(); evaluateMotion(true); });
db.ref("transit_guard/environment").on("value", (snap) => { lastEnvData = snap.val(); evaluateEnv(true); });
db.ref("transit_guard/air_quality").on("value", (snap) => { lastGasData = snap.val(); evaluateGas(true); });
db.ref("transit_guard/gps").on("value", (snap) => { lastGpsData = snap.val(); evaluateGps(true); });
