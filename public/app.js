"use strict";

const CATEGORY_ORDER = [
  "Commercial passenger",
  "Cargo",
  "Business aviation",
  "Private / general aviation",
  "Military / government",
  "Helicopter / rotorcraft",
  "Light / sport",
  "Drone / UAV",
  "Airport ground vehicle",
  "Ground / surface",
  "No callsign",
  "Unknown operator"
];

const CATEGORY_COLORS = {
  "Commercial passenger": "#0f8b8d",
  Cargo: "#c26a00",
  "Business aviation": "#5b7cfa",
  "Private / general aviation": "#2f855a",
  "Military / government": "#c2410c",
  "Helicopter / rotorcraft": "#b45309",
  "Light / sport": "#7c3aed",
  "Drone / UAV": "#be185d",
  "Airport ground vehicle": "#737373",
  "Ground / surface": "#78716c",
  "No callsign": "#4b5563",
  "Unknown operator": "#6b7280"
};

const EMPTY_FEATURES = { type: "FeatureCollection", features: [] };
const MAX_LIST_ITEMS = 220;
const TRAIL_LIMIT = 420;
const REFRESH_MS = 20_000;
const API_ROOT = "";

const state = {
  map: null,
  mapLoaded: false,
  aircraft: [],
  filtered: [],
  airports: [],
  staticAirports: null,
  knownOperators: [],
  selectedAirport: null,
  selectedId: "",
  selectedTrack: null,
  pendingRouteFit: false,
  trackHistory: new Map(),
  trackApiCache: new Map(),
  didInitialFit: false,
  facets: {
    operators: [],
    countries: [],
    categories: [],
    types: []
  },
  metadata: {
    ready: false,
    state: "idle",
    indexed: 0,
    types: 0
  },
  filters: {
    search: "",
    operator: "all",
    type: "all",
    category: "all",
    country: "all",
    weird: "all",
    altitude: "all",
    status: "all",
    radiusKm: 250,
    minSpeedKt: 0,
    unknownOnly: false,
    trailMode: "selected",
    iconScaleMode: "uniform",
    altitudeLabels: true
  }
};

const els = {};
const numberFormatter = new Intl.NumberFormat();

document.addEventListener("DOMContentLoaded", init);

function init() {
  cacheElements();
  bindControls();
  initMap();
  loadAirportOptions("").catch((error) => setStatus(`Airport index failed: ${error.message}`));
  checkMetadataStatus();
  refreshAircraft();

  window.setInterval(() => {
    if (els.autoRefresh.checked && !document.hidden) {
      refreshAircraft({ quiet: true });
    }
  }, REFRESH_MS);

  window.setInterval(() => {
    if (!state.metadata.ready && !document.hidden) {
      checkMetadataStatus();
    }
  }, 10_000);
}

function cacheElements() {
  for (const id of [
    "statusText",
    "sourcePill",
    "refreshBtn",
    "resetBtn",
    "totalStat",
    "visibleStat",
    "operatorStat",
    "unknownStat",
    "searchInput",
    "operatorSelect",
    "typeSelect",
    "categorySelect",
    "countrySelect",
    "weirdSelect",
    "airportInput",
    "airportOptions",
    "clearAirportBtn",
    "radiusInput",
    "radiusValue",
    "altitudeSelect",
    "statusSelect",
    "speedInput",
    "speedValue",
    "trailMode",
    "iconScaleMode",
    "unknownOnly",
    "altitudeLabels",
    "autoRefresh",
    "metadataStatus",
    "planeLookupInput",
    "planeLookupResults",
    "listCount",
    "aircraftList",
    "selectedPanel"
  ]) {
    els[id] = document.getElementById(id);
  }
}

function bindControls() {
  els.refreshBtn.addEventListener("click", () => refreshAircraft());
  els.resetBtn.addEventListener("click", resetFilters);

  const applyOnInput = debounce(() => {
    readFilters();
    applyFilters();
  }, 130);

  els.searchInput.addEventListener("input", applyOnInput);
  els.operatorSelect.addEventListener("change", () => handleFilterChange(true));
  els.typeSelect.addEventListener("change", () => handleFilterChange(true));
  els.categorySelect.addEventListener("change", () => handleFilterChange(true));
  els.countrySelect.addEventListener("change", () => handleFilterChange(true));
  els.weirdSelect.addEventListener("change", () => handleFilterChange(true));
  els.altitudeSelect.addEventListener("change", () => handleFilterChange(true));
  els.statusSelect.addEventListener("change", () => handleFilterChange(true));
  els.trailMode.addEventListener("change", () => {
    readFilters();
    updateTrails();
  });
  els.iconScaleMode.addEventListener("change", () => handleFilterChange(false));
  els.unknownOnly.addEventListener("change", () => handleFilterChange(true));
  els.altitudeLabels.addEventListener("change", () => handleFilterChange(false));

  els.radiusInput.addEventListener("input", () => {
    els.radiusValue.textContent = `${els.radiusInput.value} km`;
    handleFilterChange(false);
  });

  els.speedInput.addEventListener("input", () => {
    els.speedValue.textContent = `${els.speedInput.value} kt`;
    handleFilterChange(false);
  });

  const airportInputChanged = debounce(async () => {
    await loadAirportOptions(els.airportInput.value.trim());
    resolveAirportSelection(false);
  }, 220);

  els.airportInput.addEventListener("input", airportInputChanged);
  els.airportInput.addEventListener("change", () => resolveAirportSelection(true));
  els.clearAirportBtn.addEventListener("click", () => {
    state.selectedAirport = null;
    els.airportInput.value = "";
    handleFilterChange(true);
  });

  els.planeLookupInput.addEventListener("input", debounce(() => {
    searchPlaneDatabase(els.planeLookupInput.value.trim());
  }, 240));
}

function handleFilterChange(fit) {
  readFilters();
  applyFilters({ fit });
}

function readFilters() {
  state.filters.search = els.searchInput.value.trim().toLowerCase();
  state.filters.operator = els.operatorSelect.value || "all";
  state.filters.type = els.typeSelect.value || "all";
  state.filters.category = els.categorySelect.value || "all";
  state.filters.country = els.countrySelect.value || "all";
  state.filters.weird = els.weirdSelect.value || "all";
  state.filters.altitude = els.altitudeSelect.value || "all";
  state.filters.status = els.statusSelect.value || "all";
  state.filters.radiusKm = Number(els.radiusInput.value) || 250;
  state.filters.minSpeedKt = Number(els.speedInput.value) || 0;
  state.filters.unknownOnly = els.unknownOnly.checked;
  state.filters.trailMode = els.trailMode.value || "selected";
  state.filters.iconScaleMode = els.iconScaleMode.value || "uniform";
  state.filters.altitudeLabels = els.altitudeLabels.checked;
}

function resetFilters() {
  els.searchInput.value = "";
  els.operatorSelect.value = "all";
  els.typeSelect.value = "all";
  els.categorySelect.value = "all";
  els.countrySelect.value = "all";
  els.weirdSelect.value = "all";
  els.airportInput.value = "";
  els.radiusInput.value = "250";
  els.radiusValue.textContent = "250 km";
  els.altitudeSelect.value = "all";
  els.statusSelect.value = "all";
  els.speedInput.value = "0";
  els.speedValue.textContent = "0 kt";
  els.trailMode.value = "selected";
  els.unknownOnly.checked = false;
  els.iconScaleMode.value = "uniform";
  els.altitudeLabels.checked = true;
  state.selectedAirport = null;
  readFilters();
  applyFilters({ fit: true });
}

function initMap() {
  if (!window.maplibregl) {
    setStatus("Map library failed to load");
    return;
  }

  state.map = new maplibregl.Map({
    container: "map",
    center: [-35, 25],
    zoom: 1.7,
    minZoom: 1,
    style: {
      version: 8,
      glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
      sources: {
        carto: {
          type: "raster",
          tiles: [
            "https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png",
            "https://b.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png",
            "https://c.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png",
            "https://d.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png"
          ],
          tileSize: 256,
          attribution: "&copy; OpenStreetMap contributors &copy; CARTO"
        }
      },
      layers: [{ id: "carto", type: "raster", source: "carto" }]
    }
  });

  state.map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "bottom-right");
  state.map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: "imperial" }), "bottom-left");

  state.map.on("load", () => {
    state.mapLoaded = true;
    addPlaneIcon();
    addMapSourcesAndLayers();
    updateMap();
  });
}

function addPlaneIcon() {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2);
  ctx.beginPath();
  ctx.moveTo(0, -13);
  ctx.lineTo(7, 12);
  ctx.lineTo(0, 8);
  ctx.lineTo(-7, 12);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "rgba(24, 33, 30, 0.55)";
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  state.map.addImage("plane-icon", ctx.getImageData(0, 0, size, size), { pixelRatio: 2 });
}

function addMapSourcesAndLayers() {
  state.map.addSource("flights", { type: "geojson", data: EMPTY_FEATURES });
  state.map.addSource("trails", { type: "geojson", data: EMPTY_FEATURES });
  state.map.addSource("breadcrumbs", { type: "geojson", data: EMPTY_FEATURES });
  state.map.addSource("airportRadius", { type: "geojson", data: EMPTY_FEATURES });

  state.map.addLayer({
    id: "airport-radius-fill",
    type: "fill",
    source: "airportRadius",
    paint: {
      "fill-color": "#0f8b8d",
      "fill-opacity": 0.08
    }
  });

  state.map.addLayer({
    id: "airport-radius-line",
    type: "line",
    source: "airportRadius",
    paint: {
      "line-color": "#0f8b8d",
      "line-width": 2,
      "line-opacity": 0.55
    }
  });

  state.map.addLayer({
    id: "trail-lines",
    type: "line",
    source: "trails",
    layout: {
      "line-cap": "round",
      "line-join": "round"
    },
    paint: {
      "line-color": ["coalesce", ["get", "color"], "#0f8b8d"],
      "line-width": ["interpolate", ["linear"], ["zoom"], 1, 1.2, 6, 2.5, 10, 3.5],
      "line-opacity": 0.58
    }
  });

  state.map.addLayer({
    id: "breadcrumb-dots",
    type: "circle",
    source: "breadcrumbs",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 0.9, 6, 1.8, 10, 2.8],
      "circle-color": ["coalesce", ["get", "color"], "#f59e0b"],
      "circle-opacity": ["interpolate", ["linear"], ["get", "age"], 0, 0.48, 1, 0.14],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 0
    }
  });

  state.map.addLayer({
    id: "flight-hitbox",
    type: "circle",
    source: "flights",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, ["*", ["coalesce", ["get", "iconScale"], 1], 10], 6, ["*", ["coalesce", ["get", "iconScale"], 1], 13], 10, ["*", ["coalesce", ["get", "iconScale"], 1], 16]],
      "circle-color": "#ffffff",
      "circle-opacity": 0.01
    }
  });

  state.map.addLayer({
    id: "flight-dots",
    type: "circle",
    source: "flights",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, ["*", ["coalesce", ["get", "iconScale"], 1], 3.4], 5, ["*", ["coalesce", ["get", "iconScale"], 1], 5.2], 9, ["*", ["coalesce", ["get", "iconScale"], 1], 7.2]],
      "circle-color": ["coalesce", ["get", "color"], "#6b7280"],
      "circle-opacity": ["case", ["boolean", ["get", "onGround"], false], 0.45, 0.9],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1
    }
  });

  state.map.addLayer({
    id: "selected-halo",
    type: "circle",
    source: "flights",
    filter: ["==", ["get", "id"], ""],
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, ["*", ["coalesce", ["get", "iconScale"], 1], 10], 6, ["*", ["coalesce", ["get", "iconScale"], 1], 14], 10, ["*", ["coalesce", ["get", "iconScale"], 1], 19]],
      "circle-color": "#f59e0b",
      "circle-opacity": 0.18,
      "circle-stroke-color": "#f59e0b",
      "circle-stroke-width": 2
    }
  });

  state.map.addLayer({
    id: "flight-symbol",
    type: "symbol",
    source: "flights",
    layout: {
      "icon-image": "plane-icon",
      "icon-size": ["interpolate", ["linear"], ["zoom"], 1, ["*", ["coalesce", ["get", "iconScale"], 1], 0.48], 6, ["*", ["coalesce", ["get", "iconScale"], 1], 0.8], 10, ["*", ["coalesce", ["get", "iconScale"], 1], 1.08]],
      "icon-rotate": ["get", "track"],
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true
    },
    paint: {
      "icon-opacity": ["case", ["boolean", ["get", "onGround"], false], 0.35, 0.9]
    }
  });

  state.map.addLayer({
    id: "flight-altitude-labels",
    type: "symbol",
    source: "flights",
    layout: {
      "icon-image": "plane-icon",
      "icon-size": ["interpolate", ["linear"], ["zoom"], 1, ["*", ["coalesce", ["get", "iconScale"], 1], 0.52], 6, ["*", ["coalesce", ["get", "iconScale"], 1], 0.86], 10, ["*", ["coalesce", ["get", "iconScale"], 1], 1.16]],
      "icon-rotate": ["get", "track"],
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": false,
      "icon-ignore-placement": false,
      "text-field": ["get", "altitudeLabel"],
      "text-font": ["Noto Sans Regular"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 1, 9, 6, 10.5, 10, 12],
      "text-offset": [0, -1.35],
      "text-anchor": "bottom",
      "text-allow-overlap": false,
      "text-ignore-placement": false,
      "text-optional": true
    },
    paint: {
      "icon-opacity": 0,
      "text-color": "#17211d",
      "text-halo-color": "#ffffff",
      "text-halo-width": 1.4,
      "text-opacity": ["case", ["==", ["get", "altitudeLabel"], ""], 0, 0.92]
    }
  });

  state.map.on("click", "flight-hitbox", (event) => {
    const feature = event.features && event.features[0];
    if (feature && feature.properties) {
      selectAircraft(feature.properties.id, true);
    }
  });

  state.map.on("mouseenter", "flight-hitbox", () => {
    state.map.getCanvas().style.cursor = "pointer";
  });

  state.map.on("mouseleave", "flight-hitbox", () => {
    state.map.getCanvas().style.cursor = "";
  });
}

async function refreshAircraft(options = {}) {
  const quiet = Boolean(options.quiet);
  if (!quiet) {
    setStatus("Refreshing live aircraft...");
    els.refreshBtn.disabled = true;
  }

  try {
    const payload = await fetchAircraftPayload();

    state.aircraft = Array.isArray(payload.aircraft) ? payload.aircraft : [];
    state.knownOperators = Array.isArray(payload.knownOperators) ? payload.knownOperators : [];
    state.facets = payload.facets || state.facets;
    state.metadata = payload.metadata || state.metadata;

    ingestTracks(state.aircraft);
    populateFacetControls();
    renderMetadataStatus();
    readFilters();
    applyFilters({ fit: !state.didInitialFit });
    updateStats(payload.stats || {});

    const time = payload.sourceTime ? new Date(payload.sourceTime * 1000).toLocaleTimeString() : new Date().toLocaleTimeString();
    const stale = payload.staticSnapshot ? "Pages snapshot" : payload.stale ? "stale cache" : "live";
    const metaSuffix = state.metadata.ready ? ` - ${Number(payload.stats?.metadataMatched || 0).toLocaleString()} type matches` : " - type index loading";
    setStatus(`${state.filtered.length.toLocaleString()} visible of ${state.aircraft.length.toLocaleString()} aircraft - ${stale} ${time}${metaSuffix}`);
    els.sourcePill.textContent = payload.stale ? "OpenSky cached" : "OpenSky live";
  } catch (error) {
    setStatus(`Live aircraft failed: ${error.message}`);
    els.sourcePill.textContent = "Offline";
  } finally {
    els.refreshBtn.disabled = false;
  }
}

async function fetchAircraftPayload() {
  try {
    const response = await fetch(`${API_ROOT}api/aircraft`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    const response = await fetch("static-data/aircraft.json", { cache: "no-store" });
    if (!response.ok) throw error;
    const payload = await response.json();
    return { ...payload, staticSnapshot: true };
  }
}

async function checkMetadataStatus() {
  try {
    const response = await fetch(`${API_ROOT}api/metadata/status`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const previousReady = state.metadata.ready;
    state.metadata = await response.json();
    renderMetadataStatus();
    if (!previousReady && state.metadata.ready && state.aircraft.length > 0) {
      refreshAircraft({ quiet: true });
    }
  } catch {
    els.metadataStatus.textContent = "Metadata unavailable";
  }
}

function renderMetadataStatus() {
  if (!els.metadataStatus) return;
  if (state.metadata.ready) {
    els.metadataStatus.textContent = `${formatCount(state.metadata.indexed)} planes indexed`;
    return;
  }
  if (state.metadata.state === "downloading") {
    els.metadataStatus.textContent = "Downloading index...";
    return;
  }
  if (state.metadata.state === "indexing") {
    els.metadataStatus.textContent = "Indexing planes...";
    return;
  }
  if (state.metadata.state === "error") {
    els.metadataStatus.textContent = "Metadata error";
    return;
  }
  els.metadataStatus.textContent = "Preparing index...";
}

async function loadAirportOptions(query) {
  const payload = await fetchAirportPayload(query);
  state.airports = Array.isArray(payload.airports) ? payload.airports : [];
  renderAirportOptions();
}

async function fetchAirportPayload(query) {
  try {
    const response = await fetch(`${API_ROOT}api/airports?query=${encodeURIComponent(query || "")}&limit=160`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    if (!state.staticAirports) {
      const response = await fetch("static-data/airports.json", { cache: "no-store" });
      if (!response.ok) throw error;
      const payload = await response.json();
      state.staticAirports = Array.isArray(payload.airports) ? payload.airports : [];
    }
    const normalized = String(query || "").trim().toLowerCase();
    const airports = normalized
      ? state.staticAirports.filter((airport) => `${airport.iata} ${airport.icao} ${airport.ident} ${airport.name} ${airport.municipality} ${airport.country} ${airport.label}`.toLowerCase().includes(normalized))
      : state.staticAirports;
    return { source: "Static Pages airport snapshot", airports: airports.slice(0, 160) };
  }
}

function renderAirportOptions() {
  els.airportOptions.innerHTML = "";
  const fragment = document.createDocumentFragment();
  for (const airport of state.airports) {
    const option = document.createElement("option");
    option.value = airport.label;
    option.label = airport.iata || airport.icao || airport.ident || airport.name;
    fragment.appendChild(option);
  }
  els.airportOptions.appendChild(fragment);
}

async function resolveAirportSelection(fit) {
  const value = els.airportInput.value.trim();
  if (!value) {
    state.selectedAirport = null;
    handleFilterChange(fit);
    return;
  }

  let match = matchAirport(value);
  if (!match && value.length >= 2) {
    await loadAirportOptions(value);
    match = matchAirport(value);
  }

  if (match) {
    state.selectedAirport = match;
    els.airportInput.value = match.label;
    handleFilterChange(fit);
  }
}

function matchAirport(value) {
  const normalized = value.toLowerCase();
  return state.airports.find((airport) => {
    return airport.label.toLowerCase() === normalized ||
      airport.iata.toLowerCase() === normalized ||
      airport.icao.toLowerCase() === normalized ||
      airport.ident.toLowerCase() === normalized;
  });
}

function populateFacetControls() {
  const operatorCounts = new Map((state.facets.operators || []).map((item) => [item.name, item.count]));
  const operatorNames = new Set();
  for (const operator of state.knownOperators) operatorNames.add(operator.name);
  for (const item of state.facets.operators || []) operatorNames.add(item.name);

  populateSelect(els.operatorSelect, [
    { value: "all", label: "All operators" },
    ...[...operatorNames].sort((a, b) => a.localeCompare(b)).map((name) => ({
      value: name,
      label: operatorCounts.has(name) ? `${name} (${operatorCounts.get(name)})` : name
    }))
  ], state.filters.operator);

  populateSelect(els.typeSelect, [
    { value: "all", label: state.metadata.ready ? "All plane types" : "Plane types loading" },
    ...(state.facets.types || []).map((item) => ({
      value: item.key,
      label: `${item.label} (${item.count})`
    }))
  ], state.filters.type);
  els.typeSelect.disabled = !state.metadata.ready && !(state.facets.types || []).length;

  const categoryCounts = new Map((state.facets.categories || []).map((item) => [item.name, item.count]));
  const categoryNames = new Set([...CATEGORY_ORDER, ...(state.facets.categories || []).map((item) => item.name)]);
  populateSelect(els.categorySelect, [
    { value: "all", label: "All categories" },
    ...[...categoryNames].map((name) => ({
      value: name,
      label: categoryCounts.has(name) ? `${name} (${categoryCounts.get(name)})` : name
    }))
  ], state.filters.category);

  populateSelect(els.countrySelect, [
    { value: "all", label: "All countries" },
    ...(state.facets.countries || []).map((item) => ({ value: item.name, label: `${item.name} (${item.count})` }))
  ], state.filters.country);

  const weirdCounts = countBy(state.aircraft, "weirdCategory");
  const weirdOptions = [...weirdCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ value: name, label: `${name} (${count})` }));

  populateSelect(els.weirdSelect, [
    { value: "all", label: "All odd buckets" },
    ...weirdOptions
  ], state.filters.weird);
}

function populateSelect(select, options, currentValue) {
  const value = currentValue || select.value || "all";
  select.innerHTML = "";
  const fragment = document.createDocumentFragment();
  let hasCurrent = false;

  for (const option of options) {
    const node = document.createElement("option");
    node.value = option.value;
    node.textContent = option.label;
    if (option.value === value) hasCurrent = true;
    fragment.appendChild(node);
  }

  if (!hasCurrent && value !== "all") {
    const node = document.createElement("option");
    node.value = value;
    node.textContent = value;
    fragment.appendChild(node);
  }

  select.appendChild(fragment);
  select.value = hasCurrent ? value : "all";
}

function applyFilters(options = {}) {
  const fit = Boolean(options.fit);
  const filters = state.filters;
  const search = filters.search;

  state.filtered = state.aircraft.filter((aircraft) => {
    if (!aircraft.hasPosition) return false;
    if (filters.operator !== "all" && aircraft.operator !== filters.operator) return false;
    if (filters.type !== "all" && aircraft.aircraftTypeKey !== filters.type) return false;
    if (filters.category !== "all" && aircraft.category !== filters.category) return false;
    if (filters.country !== "all" && aircraft.originCountry !== filters.country) return false;
    if (filters.weird !== "all" && aircraft.weirdCategory !== filters.weird) return false;
    if (filters.unknownOnly && aircraft.weirdCategory === "Matched operator") return false;
    if (!matchesAltitude(aircraft, filters.altitude)) return false;
    if (filters.status === "airborne" && aircraft.onGround) return false;
    if (filters.status === "ground" && !aircraft.onGround) return false;
    if (filters.minSpeedKt > 0 && (!Number.isFinite(aircraft.speedKt) || aircraft.speedKt < filters.minSpeedKt)) return false;
    if (state.selectedAirport) {
      const distance = distanceKm(aircraft.lat, aircraft.lon, state.selectedAirport.lat, state.selectedAirport.lon);
      aircraft.distanceToAirport = distance;
      if (distance > filters.radiusKm) return false;
    } else {
      delete aircraft.distanceToAirport;
    }
    if (search && !aircraftMatchesSearch(aircraft, search)) return false;
    return true;
  });

  updateMap();
  renderAircraftList();
  renderSelectedPanel();
  updateVisibleStats();

  if (fit) {
    fitToFiltered();
  }
}

function matchesAltitude(aircraft, altitudeFilter) {
  const altitude = aircraft.altitudeFt;
  if (altitudeFilter === "all") return true;
  if (altitudeFilter === "ground") return aircraft.onGround;
  if (altitudeFilter === "unknown") return !Number.isFinite(altitude);
  if (!Number.isFinite(altitude)) return false;
  if (altitudeFilter === "50000-plus") return altitude >= 50_000;
  if (/^\d+-\d+$/.test(altitudeFilter)) {
    const [min, max] = altitudeFilter.split("-").map(Number);
    return altitude >= min && altitude < max;
  }
  if (altitudeFilter === "low") return altitude < 10_000;
  if (altitudeFilter === "mid") return altitude >= 10_000 && altitude <= 30_000;
  if (altitudeFilter === "high") return altitude > 30_000;
  return true;
}

function aircraftMatchesSearch(aircraft, search) {
  const fields = [
    aircraft.callsign,
    aircraft.icao24,
    aircraft.operator,
    aircraft.operatorCode,
    aircraft.registration,
    aircraft.manufacturer,
    aircraft.model,
    aircraft.typecode,
    aircraft.aircraftType,
    aircraft.icaoAircraftType,
    aircraft.registryOperator,
    aircraft.registryOwner,
    aircraft.serialNumber,
    aircraft.engines,
    aircraft.category,
    aircraft.originCountry,
    aircraft.weirdCategory,
    aircraft.squawk
  ];
  return fields.some((field) => String(field || "").toLowerCase().includes(search));
}

function updateMap() {
  if (!state.mapLoaded) return;
  const features = state.filtered.map((aircraft) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [aircraft.lon, aircraft.lat] },
    properties: {
      id: aircraft.id,
      callsign: aircraft.callsign || aircraft.icao24,
      operator: aircraft.operator,
      category: aircraft.category,
      color: categoryColor(aircraft.category),
      track: Number.isFinite(aircraft.trueTrack) ? aircraft.trueTrack : 0,
      altitudeLabel: state.filters.altitudeLabels ? altitudeLabel(aircraft) : "",
      iconScale: iconScaleForAircraft(aircraft),
      onGround: Boolean(aircraft.onGround)
    }
  }));

  state.map.getSource("flights").setData({ type: "FeatureCollection", features });
  state.map.setFilter("selected-halo", ["==", ["get", "id"], state.selectedId || ""]);
  updateAirportCircle();
  updateTrails();
  fitSelectedTrackIfNeeded();

  if (!state.didInitialFit && state.filtered.length > 0) {
    fitToFiltered();
    state.didInitialFit = true;
  }
}

function updateAirportCircle() {
  if (!state.mapLoaded) return;
  const source = state.map.getSource("airportRadius");
  if (!state.selectedAirport) {
    source.setData(EMPTY_FEATURES);
    return;
  }
  source.setData({
    type: "FeatureCollection",
    features: [circleFeature(state.selectedAirport.lon, state.selectedAirport.lat, state.filters.radiusKm)]
  });
}

function updateTrails() {
  if (!state.mapLoaded) return;
  const mode = state.filters.trailMode;
  if (mode === "off") {
    state.map.getSource("trails").setData(EMPTY_FEATURES);
    state.map.getSource("breadcrumbs").setData(EMPTY_FEATURES);
    return;
  }

  const features = [];
  const breadcrumbFeatures = [];
  const pushTrail = (aircraft) => {
    const history = state.trackHistory.get(aircraft.id);
    if (!history || history.length < 2) return;
    features.push({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: history.map((point) => [point.lon, point.lat])
      },
      properties: {
        color: categoryColor(aircraft.category),
        id: aircraft.id
      }
    });
  };

  if (mode === "selected") {
    const selected = state.aircraft.find((aircraft) => aircraft.id === state.selectedId);
    const selectedPath = selected ? selectedTrackPath(selected) : [];
    if (selected && selectedPath.length >= 2) {
      const selectedTrailColor = "#f59e0b";
      features.push({
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: selectedPath.map((point) => [point.lon, point.lat])
        },
        properties: {
          color: selectedTrailColor,
          id: selected.id
        }
      });

      const lastIndex = Math.max(selectedPath.length - 1, 1);
      for (let index = 0; index < selectedPath.length; index += 1) {
        const point = selectedPath[index];
        breadcrumbFeatures.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [point.lon, point.lat] },
          properties: {
            color: selectedTrailColor,
            id: selected.id,
            age: 1 - index / lastIndex,
            time: point.time || null
          }
        });
      }
    } else if (selected) {
      pushTrail(selected);
    }
  } else {
    for (const aircraft of state.filtered.slice(0, TRAIL_LIMIT)) {
      pushTrail(aircraft);
    }
  }

  state.map.getSource("trails").setData({ type: "FeatureCollection", features });
  state.map.getSource("breadcrumbs").setData({ type: "FeatureCollection", features: breadcrumbFeatures });
}

function selectedTrackPath(aircraft) {
  if (state.selectedTrack && state.selectedTrack.icao24 === aircraft.icao24 && state.selectedTrack.path.length > 0) {
    return state.selectedTrack.path;
  }
  return sessionPathForAircraft(aircraft);
}

function sessionPathForAircraft(aircraft) {
  const history = state.trackHistory.get(aircraft.id) || [];
  return history.map((point) => ({
    lat: point.lat,
    lon: point.lon,
    time: Math.round(point.at / 1000)
  }));
}

function ingestTracks(aircraftList) {
  const now = Date.now();
  const keepAfter = now - 2 * 60 * 60 * 1000;

  for (const aircraft of aircraftList) {
    if (!aircraft.hasPosition) continue;
    const history = state.trackHistory.get(aircraft.id) || [];
    const last = history[history.length - 1];
    if (!last || Math.abs(last.lon - aircraft.lon) > 0.0001 || Math.abs(last.lat - aircraft.lat) > 0.0001) {
      history.push({ lon: aircraft.lon, lat: aircraft.lat, at: now });
    }
    while (history.length > 90) history.shift();
    state.trackHistory.set(aircraft.id, history.filter((point) => point.at >= keepAfter));
  }
}

function renderAircraftList() {
  els.aircraftList.innerHTML = "";
  const fragment = document.createDocumentFragment();
  const shown = state.filtered.slice(0, MAX_LIST_ITEMS);
  els.listCount.textContent = state.filtered.length > MAX_LIST_ITEMS
    ? `${MAX_LIST_ITEMS.toLocaleString()} of ${state.filtered.length.toLocaleString()} shown`
    : `${state.filtered.length.toLocaleString()} shown`;

  if (shown.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No aircraft match the current filters.";
    els.aircraftList.appendChild(empty);
    return;
  }

  for (const aircraft of shown) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `aircraft-row${aircraft.id === state.selectedId ? " active" : ""}`;
    row.addEventListener("click", () => selectAircraft(aircraft.id, true));

    const top = document.createElement("div");
    top.className = "row-top";
    const callsign = document.createElement("div");
    callsign.className = "callsign";
    callsign.textContent = aircraft.callsign || aircraft.icao24.toUpperCase();
    const chip = document.createElement("div");
    chip.className = "category-chip";
    chip.style.background = categoryColor(aircraft.category);
    chip.textContent = shortCategory(aircraft.category);
    top.append(callsign, chip);

    const sub = document.createElement("div");
    sub.className = "row-sub";
    const typePart = aircraft.aircraftType && aircraft.aircraftType !== "Unknown type" ? `${aircraft.aircraftType} - ` : "";
    const registrationPart = aircraft.registration ? `${aircraft.registration} - ` : "";
    sub.textContent = `${registrationPart}${typePart}${aircraft.operator} - ${aircraft.originCountry}`;

    const meta = document.createElement("div");
    meta.className = "row-meta";
    const distance = Number.isFinite(aircraft.distanceToAirport) ? ` - ${Math.round(aircraft.distanceToAirport)} km` : "";
    meta.append(
      textNode("span", "", formatAltitude(aircraft.altitudeFt, aircraft.onGround)),
      textNode("span", "", `${formatSpeed(aircraft.speedKt)}${distance}`)
    );

    row.append(top, sub, meta);
    fragment.appendChild(row);
  }

  els.aircraftList.appendChild(fragment);
}

function renderSelectedPanel() {
  if (!state.selectedId) {
    els.selectedPanel.hidden = true;
    els.selectedPanel.innerHTML = "";
    return;
  }

  const aircraft = state.aircraft.find((item) => item.id === state.selectedId);
  if (!aircraft) {
    els.selectedPanel.hidden = true;
    return;
  }

  const title = aircraft.callsign || aircraft.icao24.toUpperCase();
  const lastContact = aircraft.lastContact ? new Date(aircraft.lastContact * 1000).toLocaleTimeString() : "Unknown";
  const breadcrumbs = breadcrumbSummary(aircraft);
  const flightAware = flightAwareLink(aircraft);
  const titleHtml = flightAware
    ? `<a class="selected-title-link" href="${flightAware.url}" target="_blank" rel="noreferrer">${escapeHtml(title)}</a>`
    : escapeHtml(title);
  els.selectedPanel.hidden = false;
  els.selectedPanel.innerHTML = `
    <div class="selected-head">
      <div>
        <div class="selected-title">${titleHtml}</div>
        <div class="selected-subtitle">${escapeHtml(aircraft.operator)} - ${escapeHtml(aircraft.originCountry)}</div>
      </div>
      <button class="close-button" data-close type="button" aria-label="Close selected aircraft">X</button>
    </div>
    <div class="detail-grid">
      ${detail("Plane type", aircraft.aircraftType || "Unknown type")}
      ${detailHtml("Registration", flightAware ? flightAware.html : escapeHtml(aircraft.registration || "Unknown"))}
      ${detail("Breadcrumbs", breadcrumbs.label)}
      ${detail("Track span", breadcrumbs.span)}
      ${detail("Manufacturer", aircraft.manufacturer || "Unknown")}
      ${detail("Model", aircraft.model || aircraft.typecode || "Unknown")}
      ${detail("Length est.", Number.isFinite(aircraft.lengthM) ? `${aircraft.lengthM.toFixed(1)} m` : "Unknown")}
      ${detail("MTOW est.", Number.isFinite(aircraft.mtowKg) ? `${Math.round(aircraft.mtowKg).toLocaleString()} kg` : "Unknown")}
      ${detail("Category", aircraft.category)}
      ${detail("Odd bucket", aircraft.weirdCategory)}
      ${detail("Altitude", formatAltitude(aircraft.altitudeFt, aircraft.onGround))}
      ${detail("Speed", formatSpeed(aircraft.speedKt))}
      ${detail("Track", Number.isFinite(aircraft.trueTrack) ? `${Math.round(aircraft.trueTrack)} deg` : "Unknown")}
      ${detail("Vertical", Number.isFinite(aircraft.verticalRateFpm) ? `${aircraft.verticalRateFpm.toLocaleString()} fpm` : "Unknown")}
      ${detail("Squawk", aircraft.squawk || "None")}
      ${detail("Hex", aircraft.icao24.toUpperCase())}
      ${detail("Position", aircraft.positionSource)}
      ${detail("ADS-B class", aircraft.emitterCategoryLabel)}
      ${detail("Size source", aircraft.sizeSource || "Unknown")}
      ${detail("Registry operator", aircraft.registryOperator || "Unknown")}
      ${detail("Owner", aircraft.registryOwner || "Unknown")}
      ${detail("Last contact", lastContact)}
      ${detail("Coordinates", `${aircraft.lat.toFixed(3)}, ${aircraft.lon.toFixed(3)}`)}
    </div>
  `;
  els.selectedPanel.querySelector("[data-close]").addEventListener("click", () => {
    state.selectedId = "";
    state.selectedTrack = null;
    state.pendingRouteFit = false;
    updateMap();
    renderAircraftList();
    renderSelectedPanel();
  });
}

function detail(label, value) {
  return `<div class="detail"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function detailHtml(label, html) {
  return `<div class="detail"><span>${escapeHtml(label)}</span><strong>${html}</strong></div>`;
}

function flightAwareLink(aircraft) {
  const identifier = String(aircraft.registration || aircraft.callsign || "").trim().replace(/\s+/g, "");
  if (!identifier) return null;
  const encoded = encodeURIComponent(identifier.toUpperCase());
  const url = `https://www.flightaware.com/live/flight/${encoded}`;
  return {
    url,
    html: `<a class="detail-link" href="${url}" target="_blank" rel="noreferrer">${escapeHtml(identifier.toUpperCase())}</a>`
  };
}

function breadcrumbSummary(aircraft) {
  const track = state.selectedTrack && state.selectedTrack.icao24 === aircraft.icao24 ? state.selectedTrack : null;
  if (!track) {
    return { label: "Click loading...", span: "Waiting" };
  }

  if (track.loading) {
    const sessionPoints = sessionPathForAircraft(aircraft).length;
    return {
      label: sessionPoints > 1 ? `Loading full track, showing ${sessionPoints} session points` : "Loading full track",
      span: "Fetching"
    };
  }

  const points = track.path.length;
  const source = track.source === "Session trail" ? "session" : "OpenSky";
  const label = points > 1 ? `${points.toLocaleString()} points from ${source}` : `No full track yet`;
  const start = track.startTime || track.path[0]?.time || null;
  const end = track.endTime || track.path[track.path.length - 1]?.time || null;
  const span = start && end ? `${new Date(start * 1000).toLocaleTimeString()} to ${new Date(end * 1000).toLocaleTimeString()}` : (track.error ? `Fallback: ${track.error}` : "Collecting");
  return { label, span };
}

function selectAircraft(id, fly) {
  state.selectedId = id;
  state.pendingRouteFit = Boolean(fly);
  const aircraft = state.aircraft.find((item) => item.id === id);
  if (aircraft) {
    loadSelectedTrack(aircraft);
  }
  updateMap();
  renderAircraftList();
  renderSelectedPanel();

  if (fly && aircraft && state.mapLoaded) {
    state.map.flyTo({ center: [aircraft.lon, aircraft.lat], zoom: Math.max(state.map.getZoom(), 6), speed: 0.8 });
  }
}

function fitSelectedTrackIfNeeded() {
  if (!state.pendingRouteFit || !state.mapLoaded || !state.selectedId) return;
  const aircraft = state.aircraft.find((item) => item.id === state.selectedId);
  if (!aircraft) return;

  const path = selectedTrackPath(aircraft);
  if (path.length >= 2) {
    fitToCoordinates(path.map((point) => [point.lon, point.lat]));
    state.pendingRouteFit = false;
    return;
  }

  if (Number.isFinite(aircraft.lon) && Number.isFinite(aircraft.lat)) {
    state.map.flyTo({ center: [aircraft.lon, aircraft.lat], zoom: Math.max(state.map.getZoom(), 6), speed: 0.8 });
    state.pendingRouteFit = false;
  }
}

async function loadSelectedTrack(aircraft) {
  const icao24 = aircraft.icao24;
  const cached = state.trackApiCache.get(icao24);
  if (cached && Date.now() - cached.cachedAt < 20_000) {
    state.selectedTrack = cached.track;
    updateTrails();
    renderSelectedPanel();
    fitSelectedTrackIfNeeded();
    return;
  }

  state.selectedTrack = {
    icao24,
    loading: true,
    source: "OpenSky tracks",
    path: sessionPathForAircraft(aircraft),
    error: ""
  };
  updateTrails();
  renderSelectedPanel();

  try {
    const response = await fetch(`${API_ROOT}api/track?icao24=${encodeURIComponent(icao24)}&time=0`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    const path = Array.isArray(payload.path) ? payload.path : [];
    const track = {
      icao24,
      loading: false,
      source: payload.source || "OpenSky tracks",
      fetchedAt: payload.fetchedAt || "",
      startTime: payload.startTime || null,
      endTime: payload.endTime || null,
      callsign: payload.callsign || "",
      path: path.length > 0 ? path : sessionPathForAircraft(aircraft),
      points: path.length,
      stale: Boolean(payload.stale),
      error: payload.error || ""
    };
    state.trackApiCache.set(icao24, { cachedAt: Date.now(), track });
    if (state.selectedId === aircraft.id) {
      state.selectedTrack = track;
      updateTrails();
      renderSelectedPanel();
      fitSelectedTrackIfNeeded();
    }
  } catch (error) {
    if (state.selectedId === aircraft.id) {
      state.selectedTrack = {
        icao24,
        loading: false,
        source: "Session trail",
        path: sessionPathForAircraft(aircraft),
        points: sessionPathForAircraft(aircraft).length,
        error: error.message
      };
      updateTrails();
      renderSelectedPanel();
      fitSelectedTrackIfNeeded();
    }
  }
}

async function searchPlaneDatabase(query) {
  if (query.length < 2) {
    els.planeLookupResults.innerHTML = `<div class="empty">Type at least two characters to search aircraft metadata.</div>`;
    return;
  }

  els.planeLookupResults.innerHTML = `<div class="empty">Searching aircraft index...</div>`;

  try {
    const response = await fetch(`${API_ROOT}api/metadata/search?query=${encodeURIComponent(query)}&limit=70`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    state.metadata = payload.status || state.metadata;
    renderMetadataStatus();
    renderPlaneLookupResults(Array.isArray(payload.results) ? payload.results : []);
  } catch (error) {
    renderPlaneLookupResults(searchLoadedAircraft(query), true);
  }
}

function searchLoadedAircraft(query) {
  const tokens = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  return state.aircraft
    .filter((aircraft) => tokens.every((token) => [
      aircraft.icao24,
      aircraft.registration,
      aircraft.callsign,
      aircraft.manufacturer,
      aircraft.model,
      aircraft.typecode,
      aircraft.aircraftType,
      aircraft.registryOwner,
      aircraft.registryOperator,
      aircraft.operator
    ].join(" ").toLowerCase().includes(token)))
    .slice(0, 70)
    .map((aircraft) => ({
      icao24: aircraft.icao24,
      registration: aircraft.registration || aircraft.callsign || aircraft.icao24.toUpperCase(),
      typecode: aircraft.typecode,
      aircraftType: aircraft.aircraftType,
      manufacturerName: aircraft.manufacturer,
      model: aircraft.model,
      owner: aircraft.registryOwner || aircraft.operator,
      operator: aircraft.registryOperator || aircraft.operator
    }));
}

function renderPlaneLookupResults(results, liveOnly = false) {
  els.planeLookupResults.innerHTML = "";

  if (!state.metadata.ready && !liveOnly) {
    els.planeLookupResults.innerHTML = `<div class="empty">Aircraft metadata is still indexing. Live map filters keep working while it finishes.</div>`;
    return;
  }

  if (results.length === 0) {
    els.planeLookupResults.innerHTML = `<div class="empty">${liveOnly ? "No loaded snapshot aircraft matched that search." : "No aircraft matched that search."}</div>`;
    return;
  }

  const liveByIcao = new Map(state.aircraft.map((aircraft) => [aircraft.icao24.toLowerCase(), aircraft]));
  const fragment = document.createDocumentFragment();

  for (const item of results) {
    const live = liveByIcao.get(item.icao24.toLowerCase());
    const row = document.createElement(live ? "button" : "div");
    row.className = `lookup-row${live ? " live" : ""}`;
    if (live) {
      row.type = "button";
      row.addEventListener("click", () => selectAircraft(live.id, true));
    }

    const top = document.createElement("div");
    top.className = "lookup-top";
    const title = document.createElement("div");
    title.className = "lookup-title";
    title.textContent = item.registration || item.icao24.toUpperCase();
    const chip = document.createElement("div");
    chip.className = "category-chip";
    chip.style.background = live ? categoryColor(live.category) : "#6b7280";
    chip.textContent = live ? "Live" : item.typecode || "Indexed";
    top.append(title, chip);

    const sub = document.createElement("div");
    sub.className = "lookup-sub";
    sub.textContent = item.aircraftType || `${item.manufacturerName || ""} ${item.model || ""}`.trim() || "Unknown type";

    const meta = document.createElement("div");
    meta.className = "lookup-meta";
    const owner = item.operator || item.owner || "Unknown owner";
    meta.textContent = `${item.icao24.toUpperCase()} - ${owner}`;

    row.append(top, sub, meta);
    fragment.appendChild(row);
  }

  els.planeLookupResults.appendChild(fragment);
}

function updateStats(stats) {
  els.totalStat.textContent = formatCount(stats.total ?? state.aircraft.length);
  els.operatorStat.textContent = formatCount(stats.types ?? new Set(state.aircraft.map((item) => item.aircraftTypeKey).filter((key) => key && key !== "unknown")).size);
  els.unknownStat.textContent = formatCount(stats.unknown ?? state.aircraft.filter((item) => item.weirdCategory !== "Matched operator").length);
  updateVisibleStats();
}

function updateVisibleStats() {
  els.visibleStat.textContent = formatCount(state.filtered.length);
}

function fitToFiltered() {
  if (!state.mapLoaded || state.filtered.length === 0) return;

  if (state.selectedAirport) {
    const circle = circleFeature(state.selectedAirport.lon, state.selectedAirport.lat, state.filters.radiusKm);
    fitToCoordinates(circle.geometry.coordinates[0]);
    return;
  }

  const sample = state.filtered.slice(0, 1200).map((aircraft) => [aircraft.lon, aircraft.lat]);
  fitToCoordinates(sample);
}

function fitToCoordinates(coordinates) {
  if (!coordinates || coordinates.length === 0) return;
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  for (const coord of coordinates) {
    const lon = coord[0];
    const lat = coord[1];
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    minLon = Math.min(minLon, lon);
    minLat = Math.min(minLat, lat);
    maxLon = Math.max(maxLon, lon);
    maxLat = Math.max(maxLat, lat);
  }

  if (!Number.isFinite(minLon)) return;

  if (minLon === maxLon && minLat === maxLat) {
    state.map.flyTo({ center: [minLon, minLat], zoom: 6 });
    return;
  }

  state.map.fitBounds([[minLon, minLat], [maxLon, maxLat]], {
    padding: { top: 90, right: 90, bottom: 90, left: 90 },
    maxZoom: 8,
    duration: 800
  });
}

function categoryColor(category) {
  return CATEGORY_COLORS[category] || CATEGORY_COLORS["Unknown operator"];
}

function shortCategory(category) {
  return {
    "Commercial passenger": "Commercial",
    "Private / general aviation": "Private",
    "Military / government": "Gov/Mil",
    "Helicopter / rotorcraft": "Heli",
    "Airport ground vehicle": "Ground vehicle",
    "Ground / surface": "Ground"
  }[category] || category;
}

function formatAltitude(altitude, onGround) {
  if (onGround) return "On ground";
  return Number.isFinite(altitude) ? `${Math.round(altitude).toLocaleString()} ft` : "Alt unknown";
}

function altitudeLabel(aircraft) {
  if (aircraft.onGround || !Number.isFinite(aircraft.altitudeFt)) return "";
  const rounded = Math.round(aircraft.altitudeFt / 100) * 100;
  if (rounded >= 10_000) return `${Math.round(rounded / 1000)}k`;
  return `${rounded.toLocaleString()}`;
}

function iconScaleForAircraft(aircraft) {
  const mode = state.filters.iconScaleMode;
  if (mode === "length") {
    return scaleLinear(Number(aircraft.lengthM), 7, 77, 0.68, 1.5);
  }
  if (mode === "mtow") {
    const mtow = Number(aircraft.mtowKg);
    if (!Number.isFinite(mtow) || mtow <= 0) return 1;
    return scaleLinear(Math.log10(mtow), Math.log10(900), Math.log10(575000), 0.65, 1.58);
  }
  return 1;
}

function scaleLinear(value, inMin, inMax, outMin, outMax) {
  if (!Number.isFinite(value)) return 1;
  const t = Math.max(0, Math.min(1, (value - inMin) / (inMax - inMin)));
  return outMin + t * (outMax - outMin);
}

function formatSpeed(speed) {
  return Number.isFinite(speed) ? `${Math.round(speed).toLocaleString()} kt` : "Speed unknown";
}

function formatCount(value) {
  return numberFormatter.format(Number(value) || 0);
}

function setStatus(message) {
  els.statusText.textContent = message;
}

function textNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function countBy(items, key) {
  const counts = new Map();
  for (const item of items) {
    const value = item[key] || "Unknown";
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  return counts;
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const radius = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function circleFeature(lon, lat, radiusKm) {
  const points = 72;
  const coords = [];
  const earthRadius = 6371;
  const latRad = toRad(lat);
  const lonRad = toRad(lon);
  const angular = radiusKm / earthRadius;

  for (let i = 0; i <= points; i += 1) {
    const bearing = toRad((i / points) * 360);
    const pointLat = Math.asin(
      Math.sin(latRad) * Math.cos(angular) +
      Math.cos(latRad) * Math.sin(angular) * Math.cos(bearing)
    );
    const pointLon = lonRad + Math.atan2(
      Math.sin(bearing) * Math.sin(angular) * Math.cos(latRad),
      Math.cos(angular) - Math.sin(latRad) * Math.sin(pointLat)
    );
    coords.push([toDeg(pointLon), toDeg(pointLat)]);
  }

  return {
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [coords] },
    properties: {}
  };
}

function toRad(value) {
  return value * Math.PI / 180;
}

function toDeg(value) {
  return value * 180 / Math.PI;
}

function debounce(fn, wait) {
  let timeout = null;
  return (...args) => {
    window.clearTimeout(timeout);
    timeout = window.setTimeout(() => fn(...args), wait);
  };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  }[char]));
}
