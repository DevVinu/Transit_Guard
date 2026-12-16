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
let tripPeakShock = null;
let tripTopSpeed = null;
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
  ["cfgGasMax", "valGasMax", "gasMax", (v) => `${v} sensor units`]
];

function updateHints() {
  const tempRange = document.getElementById("tempRangeText");
  if (tempRange) tempRange.textContent = `Range: ${alertCfg.tempMin}°C – ${alertCfg.tempMax}°C`;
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
const routeLine = L.polyline(routeCoords, { color: "#8B5CF6", weight: 4 }).addTo(map);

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
        borderColor: "#8B5CF6", backgroundColor: "#8B5CF6",
        borderWidth: 2, tension: 0.35, pointRadius: 2
      },
      {
        label: "Temp (°C)", data: tempSeries, yAxisID: "yTemp",
        borderColor: "#A78BFA", backgroundColor: "#A78BFA",
        borderWidth: 2, tension: 0.35, pointRadius: 2
      }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: { legend: { display: false } },
    scales: {
      x: { ticks: { color: "#A1A1AA", font: { size: 11 }, maxTicksLimit: 5, maxRotation: 0 }, grid: { color: "rgba(161, 161, 170, 0.14)" } },
      yShock: { type: "linear", position: "left", ticks: { color: "#A78BFA", font: { size: 11 } }, grid: { color: "rgba(161, 161, 170, 0.14)" }, min: 0, suggestedMax: 5 },
      yTemp: { type: "linear", position: "right", ticks: { color: "#C4B5FD", font: { size: 11 } }, grid: { drawOnChartArea: false }, suggestedMin: 15, suggestedMax: 45 }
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
        if (point.temp !== null) {
          previous.temp = previous.temp === null ? point.temp : Math.max(previous.temp, point.temp);
        }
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
    temp: latestTempForChart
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
function updateGauge(gValue) {
  const fill = document.getElementById("shockGaugeFill");
  if (!fill) return;
  const maxArc = 251.33;
  const ratio = Number.isFinite(gValue) ? Math.min(1, Math.max(0, gValue / 5.0)) : 0;
  fill.style.strokeDashoffset = (maxArc * (1 - ratio)).toFixed(2);
  if (!Number.isFinite(gValue)) fill.style.stroke = "#52525B";
  else if (gValue >= alertCfg.shockHeavy) fill.style.stroke = "#F87171";
  else if (gValue >= alertCfg.shockLow) fill.style.stroke = "#FBBF24";
  else fill.style.stroke = "#8B5CF6";
}

function updateSummary() {
  document.getElementById("summaryAlertsValue").textContent = incidents.length;
  document.getElementById("peakShockVal").textContent = Number.isFinite(tripPeakShock) ? `${tripPeakShock.toFixed(2)} g` : "--";
  document.getElementById("topSpeedVal").textContent = Number.isFinite(tripTopSpeed) ? `${tripTopSpeed.toFixed(1)} km/h` : "--";
  const activeCount = Object.values(activeAlerts).filter(Boolean).length;
  const hasAnySensorData = hasNumericValue(lastLightData, "lux")
    || hasNumericValue(lastMotionData, "shock_g")
    || ["temperature", "pressure", "altitude"].some((key) => hasNumericValue(lastEnvData, key))
    || (lastGpsData?.fix === true && hasNumericValue(lastGpsData, "lat") && hasNumericValue(lastGpsData, "lng"))
    || hasNumericValue(lastGasData, "raw");
  const condition = activeCount > 0 ? "ATTENTION REQUIRED" : hasAnySensorData ? "MONITORING" : "NO DATA";
  const conditionClass = activeCount > 0 ? "danger" : hasAnySensorData ? "good" : "offline";
  document.getElementById("tripCondition").textContent = condition;
  document.getElementById("tripCondition").className = `condition-value ${conditionClass}`;
}

function hasNumericValue(data, key) {
  return data?.[key] !== undefined && data[key] !== null && Number.isFinite(Number(data[key]));
}

updateSummary();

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
  tripPeakShock = null;
  tripTopSpeed = null;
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
  const explanationElement = document.getElementById("lightExplanation");
  if (!hasNumericValue(lastLightData, "lux")) {
    valueElement.textContent = "NO DATA";
    valueElement.className = "condition-value offline";
    explanationElement.textContent = "";
    activeAlerts.light = null;
    prevBoxOpen = false;
    updateAlertBanner();
    return;
  }
  const lux = Number(lastLightData.lux);
  const lightDetected = lux > alertCfg.lightMax;
  valueElement.textContent = lightDetected ? "POSSIBLE OPENING" : "DARK";
  valueElement.className = `condition-value ${lightDetected ? "warn" : "good"}`;
  explanationElement.textContent = lightDetected
    ? "Light detected; check the package."
    : "No unusual light detected inside the box.";
  if (lightDetected) {
    activeAlerts.light = `Unusual light level detected (${lux.toFixed(1)} lx)`;
    if (shouldLog && !prevBoxOpen) logIncident("CHECK BOX", `${lux.toFixed(1)} lx (configured alert level: ${alertCfg.lightMax} lx)`);
  } else {
    activeAlerts.light = null;
  }
  prevBoxOpen = lightDetected;
  updateAlertBanner();
}

function evaluateMotion(shouldLog) {
  const orientationElement = document.getElementById("orientationValue");
  const orientationDetail = document.getElementById("orientationDetail");
  const shockCondition = document.getElementById("shockCondition");
  if (!hasNumericValue(lastMotionData, "shock_g")) {
    shockCondition.textContent = "NO DATA";
    shockCondition.className = "condition-value offline";
    document.getElementById("shockExplanation").textContent = "";
    updateGauge(null);
    orientationElement.textContent = "NO DATA";
    orientationElement.className = "condition-value offline";
    orientationDetail.textContent = "";
    activeAlerts.motion = null;
    activeAlerts.orientation = null;
    prevMotionAlert = false;
    prevTiltAlert = false;
    updateAlertBanner();
    return;
  }

  const g = Number(lastMotionData.shock_g);
  const hasAcceleration = ["accel_x", "accel_y", "accel_z"].every((key) => hasNumericValue(lastMotionData, key));
  const accelX = hasAcceleration ? Number(lastMotionData.accel_x) : null;
  const accelY = hasAcceleration ? Number(lastMotionData.accel_y) : null;
  const accelZ = hasAcceleration ? Number(lastMotionData.accel_z) : null;
  if (tripPeakShock === null || g > tripPeakShock) tripPeakShock = g;
  updateGauge(g);

  let tier = "normal", label = "NORMAL", conditionClass = "good";
  let explanation = "No unusual impact detected.";
  if (g >= alertCfg.shockExtreme) {
    tier = "extreme"; label = "CRITICAL IMPACT"; conditionClass = "danger";
    explanation = "Check the package before delivery.";
  } else if (g >= alertCfg.shockHeavy) {
    tier = "heavy"; label = "HIGH IMPACT"; conditionClass = "danger";
    explanation = "Inspect the package for damage.";
  } else if (g >= alertCfg.shockMed) {
    tier = "medium"; label = "IMPACT DETECTED"; conditionClass = "warn";
    explanation = "An impact needs attention.";
  } else if (g >= alertCfg.shockLow) {
    tier = "low"; label = "MINOR IMPACT"; conditionClass = "warn";
    explanation = "A minor impact was recorded.";
  } else if (g >= alertCfg.shockMove) {
    tier = "movement"; label = "MOVEMENT"; conditionClass = "warn";
    explanation = "Cargo movement detected.";
  }
  shockCondition.textContent = label;
  shockCondition.className = `condition-value ${conditionClass}`;
  document.getElementById("shockExplanation").textContent = explanation;

  const motionAlert = SHOCK_RANK[tier] >= SHOCK_RANK[alertCfg.shockAlertMin];
  if (motionAlert) {
    activeAlerts.motion = `${label} (${g.toFixed(2)} g)`;
    if (shouldLog && !prevMotionAlert) logIncident(label, `Peak impact ${g.toFixed(2)} g`);
  } else activeAlerts.motion = null;
  prevMotionAlert = motionAlert;

  const magnitude = hasAcceleration ? Math.sqrt(accelX * accelX + accelY * accelY + accelZ * accelZ) : 0;
  if (magnitude > 0.2) {
    const cosZ = Math.max(-1, Math.min(1, accelZ / magnitude));
    const tiltDeg = Math.round((Math.acos(cosZ) * 180) / Math.PI);
    let positionText = "NORMAL POSITION", valueClass = "good";
    if (tiltDeg >= 120) {
      positionText = "UNUSUAL ORIENTATION"; valueClass = "danger";
    } else if (tiltDeg >= 75) {
      positionText = "UNUSUAL ORIENTATION"; valueClass = "danger";
    } else if (tiltDeg > alertCfg.tiltMax) {
      positionText = "TILTED"; valueClass = "warn";
    }
    orientationElement.textContent = positionText;
    orientationElement.className = `condition-value ${valueClass}`;
    orientationDetail.textContent = `Tilt ${tiltDeg}°`;
    const wrongDirection = tiltDeg > alertCfg.tiltMax;
    if (wrongDirection) {
      activeAlerts.orientation = `Wrong orientation: ${positionText} (${tiltDeg}°)`;
      if (shouldLog && !prevTiltAlert) logIncident("ORIENTATION", `${positionText} (${tiltDeg}° > ${alertCfg.tiltMax}°)`);
    } else activeAlerts.orientation = null;
    prevTiltAlert = wrongDirection;
  } else {
    orientationElement.textContent = "NO DATA";
    orientationElement.className = "condition-value offline";
    orientationDetail.textContent = "";
    activeAlerts.orientation = null;
    prevTiltAlert = false;
  }

  if (shouldLog) pushChartPoint(g);
  updateAlertBanner();
}

function evaluateEnv(shouldLog) {
  const tempElement = document.getElementById("tempValue");
  const tempCondition = document.getElementById("tempCondition");
  const hasTemperature = hasNumericValue(lastEnvData, "temperature");
  if (!hasTemperature) {
    latestTempForChart = null;
    tempCondition.textContent = "NO DATA";
    tempCondition.className = "condition-value offline";
    tempElement.textContent = "";
    tempElement.className = "kpi-value offline";
    activeAlerts.temp = null;
    prevTempAlert = false;
  } else {
    const temperature = Number(lastEnvData.temperature);
    latestTempForChart = temperature;
    tempElement.textContent = `${temperature.toFixed(1)}°C`;
    const outOfRange = temperature > alertCfg.tempMax || temperature < alertCfg.tempMin;
    tempElement.className = outOfRange ? "kpi-value danger" : "kpi-value green";
    tempCondition.textContent = outOfRange
      ? temperature > alertCfg.tempMax ? "TOO HIGH" : "TOO LOW"
      : "SAFE";
    tempCondition.className = `condition-value ${outOfRange ? "danger" : "good"}`;
    if (outOfRange) {
      activeAlerts.temp = `Temp alert (${temperature.toFixed(1)} °C)`;
      if (shouldLog && !prevTempAlert) logIncident("TEMP ALERT", `${temperature.toFixed(1)} °C (safe ${alertCfg.tempMin}–${alertCfg.tempMax} °C)`);
    } else {
      activeAlerts.temp = null;
    }
    prevTempAlert = outOfRange;
  }
  const environmentDetails = document.getElementById("environmentDetails");
  const hasPressure = hasNumericValue(lastEnvData, "pressure");
  const hasAltitude = hasNumericValue(lastEnvData, "altitude");
  const details = [];
  if (hasPressure) {
    const pressure = Number(lastEnvData.pressure);
    details.push(`Pressure ${pressure.toFixed(1)} hPa`);
  }
  if (hasAltitude) details.push(`Altitude ${Number(lastEnvData.altitude).toFixed(1)} m`);
  environmentDetails.textContent = details.join(" · ");
  updateAlertBanner();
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
  const speedCondition = document.getElementById("speedCondition");
  if (!lastGpsData || !lastGpsData.fix || !hasNumericValue(lastGpsData, "lat") || !hasNumericValue(lastGpsData, "lng")) {
    latestLatLng = null;
    recenterBtn.disabled = true;
    currentCoords = "No GPS fix";
    document.getElementById("mapStatusText").textContent = "NO FIX";
    document.getElementById("mapStatusText").className = "map-status-text offline";
    speedElement.textContent = "";
    speedElement.className = "kpi-value offline";
    speedCondition.textContent = "NO GPS DATA";
    speedCondition.className = "condition-value offline";
    mapLink.href = "#";
    mapLink.className = "mini-btn disabled";
    activeAlerts.speed = null;
    prevOverspeed = false;
    updateAlertBanner();
    return;
  }

  const latitude = Number(lastGpsData.lat);
  const longitude = Number(lastGpsData.lng);
  const hasSpeed = hasNumericValue(lastGpsData, "speed_kmh");
  const speedNumber = hasSpeed ? Number(lastGpsData.speed_kmh) : null;
  const speed = hasSpeed ? speedNumber.toFixed(1) : "--";
  const satellites = lastGpsData.sats || 0;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

  if (hasSpeed && (tripTopSpeed === null || speedNumber > tripTopSpeed)) tripTopSpeed = speedNumber;
  latestLatLng = [latitude, longitude];
  recenterBtn.disabled = false;
  currentCoords = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  document.getElementById("mapStatusText").textContent = "LIVE";
  document.getElementById("mapStatusText").className = "map-status-text good";

  const overspeed = hasSpeed && speedNumber > alertCfg.speedMax;
  speedElement.textContent = hasSpeed ? `${speed} km/h` : "";
  if (!hasSpeed) {
    speedElement.className = "kpi-value offline";
    speedCondition.textContent = "NO SPEED DATA";
    speedCondition.className = "condition-value offline";
    activeAlerts.speed = null;
    prevOverspeed = false;
  } else if (overspeed) {
    speedElement.className = "kpi-value danger";
    speedCondition.textContent = "UNUSUAL SPEED";
    speedCondition.className = "condition-value danger";
    activeAlerts.speed = `Overspeed (${speed} km/h)`;
    if (shouldLog && !prevOverspeed) logIncident("OVERSPEED", `${speed} km/h (limit ${alertCfg.speedMax} km/h)`);
  } else {
    const moving = speedNumber >= 2.0;
    speedElement.className = "kpi-value";
    speedCondition.textContent = moving ? "MOVING" : "STATIONARY";
    speedCondition.className = "condition-value good";
    activeAlerts.speed = null;
  }
  if (hasSpeed) prevOverspeed = overspeed;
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
  const explanationEl = document.getElementById("gasExplanation");
  if (!hasNumericValue(lastGasData, "raw")) {
    gasEl.textContent = "NO DATA";
    gasEl.className = "condition-value offline";
    explanationEl.textContent = "";
    activeAlerts.gas = null;
    prevGasAlert = false;
    updateAlertBanner();
    return;
  }

  const raw = Number(lastGasData.raw);
  const isHigh = raw > alertCfg.gasMax;
  gasEl.textContent = isHigh ? "CHECK PACKAGE" : "NO ALERT";
  gasEl.className = `condition-value ${isHigh ? "warn" : "good"}`;

  if (isHigh) {
    explanationEl.textContent = "Air sensor alert; inspect shipment.";
    activeAlerts.gas = "Unusual air sensor reading; manual package inspection recommended.";
    if (shouldLog && !prevGasAlert) {
      logIncident("AIR SENSOR ALERT", `Reading exceeded the configured alert setting of ${alertCfg.gasMax}. Manual inspection recommended.`);
    }
  } else if (isElevated) {
    setBadge("gasBadge", "ELEVATED", "warn");
    activeAlerts.gas = null;
  } else {
    explanationEl.textContent = "No alert. Air safety is not confirmed.";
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

// Firebase Authentication and Realtime Database
const requiredFirebaseOptions = ["apiKey", "authDomain", "databaseURL", "projectId", "appId"];
const firebaseConfigReady = requiredFirebaseOptions.every((key) => Boolean(firebaseConfig[key]));

if (!firebaseConfigReady) {
  statusEl.className = "status disconnected";
  statusEl.title = "Firebase web app configuration is required to load live data.";
  statusTextEl.textContent = "Web config required";
  document.getElementById("deviceStatus").textContent = "Unavailable";
} else {
  firebase.initializeApp(firebaseConfig);
  const auth = firebase.auth();
  const db = firebase.database();

  function attachDatabaseListeners() {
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
      statusTextEl.textContent = "Sign-in required";
      return;
    }

    auth.signInWithEmailAndPassword(email.trim(), password)
      .then(() => {
        // onAuthStateChanged will attach the database listeners.
      })
      .catch((error) => {
        console.error("Firebase sign-in failed:", error.code, error.message);
        alert(`Firebase login failed: ${error.message}`);
        statusTextEl.textContent = "Authentication failed";
      });
  });
}
