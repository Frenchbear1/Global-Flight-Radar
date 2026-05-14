const http = require("http");
const path = require("path");
const { createReadStream, createWriteStream } = require("fs");
const readline = require("readline");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { mkdir, readFile, rename, stat, unlink } = require("fs/promises");

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const OPEN_SKY_URL = "https://opensky-network.org/api/states/all";
const OPEN_SKY_TRACK_URL = "https://opensky-network.org/api/tracks/all";
const AIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv";
const AIRCRAFT_DATABASE_URL = "https://opensky-network.org/datasets/metadata/aircraftDatabase.csv";
const AIRCRAFT_DATABASE_PATH = path.join(DATA_DIR, "aircraftDatabase.csv");

const AIRCRAFT_CACHE_MS = 15_000;
const TRACK_CACHE_MS = 20_000;
const AIRPORT_CACHE_MS = 24 * 60 * 60 * 1000;
const AIRCRAFT_DATABASE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

let aircraftCache = null;
let aircraftCacheAt = 0;
let aircraftFetchPromise = null;
let trackCache = new Map();

let airportsCache = null;
let airportsCacheAt = 0;
let airportsFetchPromise = null;

let metadataIndex = null;
let metadataTypes = [];
let metadataLoadPromise = null;
let metadataStatus = {
  state: "idle",
  indexed: 0,
  types: 0,
  updatedAt: null,
  source: "OpenSky Aircraft Database"
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon"
};

const POSITION_SOURCE = {
  0: "ADS-B",
  1: "ASTERIX",
  2: "MLAT",
  3: "FLARM"
};

const EMITTER_CATEGORY = {
  0: "No ADS-B category",
  1: "No category info",
  2: "Light aircraft",
  3: "Small aircraft",
  4: "Large aircraft",
  5: "High-vortex large aircraft",
  6: "Heavy aircraft",
  7: "High-performance aircraft",
  8: "Helicopter / rotorcraft",
  9: "Glider",
  10: "Lighter-than-air",
  11: "Parachutist",
  12: "Ultralight",
  13: "Reserved",
  14: "Drone / UAV",
  15: "Space vehicle",
  16: "Emergency surface vehicle",
  17: "Service surface vehicle",
  18: "Point obstacle",
  19: "Cluster obstacle",
  20: "Line obstacle"
};

const OPERATOR_CODES = {
  AAL: ["American Airlines", "Commercial passenger"],
  DAL: ["Delta Air Lines", "Commercial passenger"],
  UAL: ["United Airlines", "Commercial passenger"],
  SWA: ["Southwest Airlines", "Commercial passenger"],
  ASA: ["Alaska Airlines", "Commercial passenger"],
  JBU: ["JetBlue", "Commercial passenger"],
  NKS: ["Spirit Airlines", "Commercial passenger"],
  FFT: ["Frontier Airlines", "Commercial passenger"],
  MXY: ["Breeze Airways", "Commercial passenger"],
  VRD: ["Virgin Atlantic", "Commercial passenger"],
  AAY: ["Allegiant Air", "Commercial passenger"],
  HAL: ["Hawaiian Airlines", "Commercial passenger"],
  SKW: ["SkyWest Airlines", "Commercial passenger"],
  RPA: ["Republic Airways", "Commercial passenger"],
  ENY: ["Envoy Air", "Commercial passenger"],
  JIA: ["PSA Airlines", "Commercial passenger"],
  PDT: ["Piedmont Airlines", "Commercial passenger"],
  AWI: ["Air Wisconsin", "Commercial passenger"],
  ACA: ["Air Canada", "Commercial passenger"],
  WJA: ["WestJet", "Commercial passenger"],
  TSC: ["Air Transat", "Commercial passenger"],
  AMX: ["Aeromexico", "Commercial passenger"],
  VOI: ["Volaris", "Commercial passenger"],
  AIJ: ["Interjet", "Commercial passenger"],
  CMP: ["Copa Airlines", "Commercial passenger"],
  AVA: ["Avianca", "Commercial passenger"],
  LAN: ["LATAM Airlines", "Commercial passenger"],
  LPE: ["LATAM Peru", "Commercial passenger"],
  TAM: ["LATAM Brasil", "Commercial passenger"],
  GLO: ["GOL Linhas Aereas", "Commercial passenger"],
  AZU: ["Azul Brazilian Airlines", "Commercial passenger"],
  ARG: ["Aerolineas Argentinas", "Commercial passenger"],
  BAW: ["British Airways", "Commercial passenger"],
  EZY: ["easyJet", "Commercial passenger"],
  RYR: ["Ryanair", "Commercial passenger"],
  VIR: ["Virgin Atlantic", "Commercial passenger"],
  AFR: ["Air France", "Commercial passenger"],
  KLM: ["KLM", "Commercial passenger"],
  DLH: ["Lufthansa", "Commercial passenger"],
  EWG: ["Eurowings", "Commercial passenger"],
  BER: ["Eurowings Discover", "Commercial passenger"],
  SWR: ["Swiss International Air Lines", "Commercial passenger"],
  AUA: ["Austrian Airlines", "Commercial passenger"],
  BEL: ["Brussels Airlines", "Commercial passenger"],
  EIN: ["Aer Lingus", "Commercial passenger"],
  IBE: ["Iberia", "Commercial passenger"],
  TAP: ["TAP Air Portugal", "Commercial passenger"],
  ITY: ["ITA Airways", "Commercial passenger"],
  THY: ["Turkish Airlines", "Commercial passenger"],
  SAS: ["Scandinavian Airlines", "Commercial passenger"],
  FIN: ["Finnair", "Commercial passenger"],
  WZZ: ["Wizz Air", "Commercial passenger"],
  UAE: ["Emirates", "Commercial passenger"],
  QTR: ["Qatar Airways", "Commercial passenger"],
  ETD: ["Etihad Airways", "Commercial passenger"],
  SVA: ["Saudia", "Commercial passenger"],
  MSR: ["Egyptair", "Commercial passenger"],
  ETH: ["Ethiopian Airlines", "Commercial passenger"],
  SAA: ["South African Airways", "Commercial passenger"],
  KQA: ["Kenya Airways", "Commercial passenger"],
  RJA: ["Royal Jordanian", "Commercial passenger"],
  SIA: ["Singapore Airlines", "Commercial passenger"],
  CPA: ["Cathay Pacific", "Commercial passenger"],
  CES: ["China Eastern Airlines", "Commercial passenger"],
  CCA: ["Air China", "Commercial passenger"],
  CSN: ["China Southern Airlines", "Commercial passenger"],
  EVA: ["EVA Air", "Commercial passenger"],
  CAL: ["China Airlines", "Commercial passenger"],
  ANA: ["All Nippon Airways", "Commercial passenger"],
  JAL: ["Japan Airlines", "Commercial passenger"],
  KAL: ["Korean Air", "Commercial passenger"],
  AAR: ["Asiana Airlines", "Commercial passenger"],
  AIC: ["Air India", "Commercial passenger"],
  IGO: ["IndiGo", "Commercial passenger"],
  AXB: ["Air India Express", "Commercial passenger"],
  QFA: ["Qantas", "Commercial passenger"],
  VOZ: ["Virgin Australia", "Commercial passenger"],
  ANZ: ["Air New Zealand", "Commercial passenger"],
  FJI: ["Fiji Airways", "Commercial passenger"],

  FDX: ["FedEx", "Cargo"],
  UPS: ["UPS Airlines", "Cargo"],
  GTI: ["Atlas Air", "Cargo"],
  ABX: ["ABX Air", "Cargo"],
  CKS: ["Kalitta Air", "Cargo"],
  SOO: ["Southern Air", "Cargo"],
  WGN: ["Western Global Airlines", "Cargo"],
  BOX: ["AeroLogic", "Cargo"],
  CLX: ["Cargolux", "Cargo"],
  CWC: ["Centurion Air Cargo", "Cargo"],
  PAC: ["Polar Air Cargo", "Cargo"],
  TAY: ["ASL Airlines Belgium", "Cargo"],

  EJA: ["NetJets", "Business aviation"],
  LXJ: ["Flexjet", "Business aviation"],
  JTL: ["Jet Linx", "Business aviation"],
  XOJ: ["XOJET", "Business aviation"],
  OPT: ["Flight Options", "Business aviation"],
  GAJ: ["Wheels Up", "Business aviation"],
  CNS: ["PlaneSense", "Business aviation"],

  RCH: ["US Air Mobility Command", "Military / government"],
  CNV: ["US Navy", "Military / government"],
  PAT: ["US Army Priority Air Transport", "Military / government"],
  SAM: ["US Special Air Mission", "Military / government"],
  NASA: ["NASA", "Military / government"],
  NOAA: ["NOAA", "Military / government"],
  GAF: ["German Air Force", "Military / government"],
  CFC: ["Canadian Armed Forces", "Military / government"],
  FAF: ["French Air Force", "Military / government"],
  IAM: ["Italian Air Force", "Military / government"],
  RFR: ["Royal Air Force", "Military / government"],
  ASF: ["Australian Air Force", "Military / government"]
};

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

const AIRCRAFT_SIZE_ESTIMATES = {
  A318: [31.4, 68000],
  A319: [33.8, 75500],
  A19N: [33.8, 75500],
  A320: [37.6, 78000],
  A20N: [37.6, 79000],
  A321: [44.5, 93500],
  A21N: [44.5, 97000],
  A332: [58.8, 233000],
  A333: [63.7, 242000],
  A339: [63.7, 251000],
  A343: [63.7, 275000],
  A345: [67.9, 380000],
  A346: [75.4, 380000],
  A359: [66.8, 280000],
  A35K: [73.8, 319000],
  A388: [72.7, 575000],
  BCS1: [35.0, 63500],
  BCS3: [38.7, 70900],
  B712: [37.8, 54880],
  B733: [33.4, 62820],
  B734: [36.4, 68040],
  B735: [31.0, 60550],
  B736: [31.2, 65090],
  B737: [33.4, 62820],
  B738: [39.5, 79010],
  B739: [42.1, 85130],
  B37M: [35.6, 82190],
  B38M: [39.5, 82190],
  B39M: [42.2, 88300],
  B3XM: [43.8, 89760],
  B744: [70.7, 396890],
  B748: [76.3, 447700],
  B752: [47.3, 115660],
  B753: [54.5, 123830],
  B762: [48.5, 159210],
  B763: [54.9, 186880],
  B764: [61.4, 204120],
  B772: [63.7, 297550],
  B77L: [63.7, 347450],
  B77W: [73.9, 351530],
  B788: [56.7, 227930],
  B789: [63.0, 254010],
  B78X: [68.3, 254010],
  C25A: [14.9, 5670],
  C25B: [15.5, 6290],
  C25C: [15.9, 7735],
  C172: [8.3, 1110],
  C182: [8.8, 1406],
  C208: [12.7, 3995],
  C510: [12.4, 3930],
  C525: [13.3, 4800],
  C560: [14.9, 7300],
  C56X: [15.6, 9160],
  C680: [16.0, 13744],
  C68A: [16.3, 14060],
  C700: [22.3, 17700],
  CL30: [20.9, 17500],
  CL35: [20.9, 17500],
  CRJ2: [26.8, 24040],
  CRJ7: [32.5, 34020],
  CRJ9: [36.2, 38330],
  CRJX: [39.1, 41640],
  DH8A: [22.3, 15650],
  DH8B: [22.3, 15650],
  DH8C: [25.7, 19500],
  DH8D: [32.8, 29260],
  E135: [26.3, 20000],
  E145: [29.9, 22000],
  E170: [29.9, 37200],
  E75L: [31.7, 38790],
  E75S: [31.7, 38790],
  E190: [36.2, 51800],
  E195: [38.7, 52290],
  E290: [36.2, 56400],
  E295: [41.5, 61500],
  E50P: [15.9, 8150],
  E55P: [18.4, 8620],
  F2TH: [20.2, 17917],
  FA7X: [23.4, 31750],
  FA8X: [24.5, 33113],
  G150: [17.3, 11839],
  G280: [20.4, 17962],
  GLF4: [26.9, 33385],
  GLF5: [29.4, 41050],
  GLF6: [30.4, 45180],
  GLEX: [30.3, 45360],
  H25B: [15.6, 12700],
  LJ35: [14.8, 8300],
  LJ45: [17.7, 9750],
  LJ60: [17.9, 10660],
  PC12: [14.4, 4740],
  PA28: [7.3, 1157],
  PA31: [10.6, 2948],
  BE20: [13.3, 5670],
  BE36: [8.4, 1656],
  BE40: [14.8, 7394],
  BE58: [9.1, 2495],
  AT43: [22.7, 18600],
  AT45: [22.7, 18600],
  AT72: [27.2, 23000],
  AT76: [27.2, 23000],
  SF34: [19.7, 13155]
};

function json(res, status, body, cacheSeconds = 0) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : "no-store",
    "access-control-allow-origin": "*"
  });
  res.end(payload);
}

function number(value) {
  return Number.isFinite(value) ? value : null;
}

function feet(meters) {
  return Number.isFinite(meters) ? Math.round(meters * 3.28084) : null;
}

function knots(metersPerSecond) {
  return Number.isFinite(metersPerSecond) ? Math.round(metersPerSecond * 1.94384) : null;
}

function fpm(metersPerSecond) {
  return Number.isFinite(metersPerSecond) ? Math.round(metersPerSecond * 196.8504) : null;
}

function cleanCallsign(callsign) {
  return String(callsign || "").trim().replace(/\s+/g, "");
}

function operatorPrefix(callsign) {
  const match = callsign.match(/^[A-Z]{3,4}/);
  if (!match) return "";
  const raw = match[0];
  if (OPERATOR_CODES[raw.slice(0, 4)]) return raw.slice(0, 4);
  if (OPERATOR_CODES[raw.slice(0, 3)]) return raw.slice(0, 3);
  return raw.slice(0, 3);
}

function looksLikeRegistration(callsign) {
  if (!callsign) return false;
  return [
    /^N[0-9][A-Z0-9]{1,5}$/,
    /^C[FGI][A-Z]{3}$/,
    /^G[A-Z]{4}$/,
    /^D[A-Z]{4}$/,
    /^F[A-Z]{4}$/,
    /^I[A-Z]{4}$/,
    /^VH[A-Z]{3}$/,
    /^ZK[A-Z]{3}$/,
    /^JA[0-9A-Z]{4}$/
  ].some((pattern) => pattern.test(callsign));
}

function detectAircraftCategory({ callsign, operator, onGround, emitterCategory }) {
  if (emitterCategory === 16 || emitterCategory === 17) return "Airport ground vehicle";
  if (onGround) return "Ground / surface";
  if (emitterCategory === 8) return "Helicopter / rotorcraft";
  if ([9, 10, 11, 12].includes(emitterCategory)) return "Light / sport";
  if (emitterCategory === 14) return "Drone / UAV";
  if (operator) return operator.kind;
  if (!callsign) return "No callsign";
  if (looksLikeRegistration(callsign)) return "Private / general aviation";
  return "Unknown operator";
}

function weirdBucket({ callsign, category, operator }) {
  if (!callsign) return "No callsign";
  if (category === "Airport ground vehicle") return "Surface vehicle";
  if (category === "Ground / surface") return "On ground";
  if (category === "Military / government") return "Government / military";
  if (looksLikeRegistration(callsign)) return "Tail-number-only";
  if (!operator) return "Unmatched operator";
  return "Matched operator";
}

function aircraftTypeLabel(meta) {
  const typecode = String(meta.typecode || "").trim().toUpperCase();
  const manufacturer = String(meta.manufacturerName || meta.manufacturerIcao || "").trim();
  const model = String(meta.model || "").trim();
  const aircraftType = String(meta.icaoAircraftType || "").trim();

  if (typecode && manufacturer && model) return `${typecode} - ${manufacturer} ${model}`;
  if (typecode && model) return `${typecode} - ${model}`;
  if (typecode) return typecode;
  if (manufacturer && model) return `${manufacturer} ${model}`;
  if (model) return model;
  if (aircraftType) return aircraftType;
  return "Unknown type";
}

function aircraftTypeKey(meta) {
  return String(meta.typecode || meta.model || meta.icaoAircraftType || "").trim().toUpperCase() || "unknown";
}

function fallbackAircraftSize(aircraft) {
  if (aircraft.emitterCategory === 8) return { lengthM: 13, mtowKg: 4500, sizeSource: "ADS-B helicopter fallback" };
  if ([9, 10, 11, 12].includes(aircraft.emitterCategory)) return { lengthM: 8, mtowKg: 900, sizeSource: "ADS-B light/sport fallback" };
  if (aircraft.category === "Business aviation") return { lengthM: 20, mtowKg: 16000, sizeSource: "category fallback" };
  if (aircraft.category === "Cargo") return { lengthM: 55, mtowKg: 190000, sizeSource: "category fallback" };
  if (aircraft.category === "Commercial passenger") return { lengthM: 39, mtowKg: 79000, sizeSource: "category fallback" };
  if (aircraft.category === "Private / general aviation") return { lengthM: 10, mtowKg: 2500, sizeSource: "category fallback" };
  if (aircraft.category === "Military / government") return { lengthM: 35, mtowKg: 70000, sizeSource: "category fallback" };
  if (aircraft.category === "Airport ground vehicle" || aircraft.category === "Ground / surface") return { lengthM: 7, mtowKg: 4000, sizeSource: "surface fallback" };
  return { lengthM: 18, mtowKg: 12000, sizeSource: "unknown fallback" };
}

function sizeEstimateForType(typecode) {
  const key = String(typecode || "").trim().toUpperCase();
  const estimate = AIRCRAFT_SIZE_ESTIMATES[key];
  if (!estimate) return null;
  return { lengthM: estimate[0], mtowKg: estimate[1], sizeSource: "bundled type estimate" };
}

function applyAircraftSize(aircraft) {
  const estimated = sizeEstimateForType(aircraft.typecode) || fallbackAircraftSize(aircraft);
  aircraft.lengthM = estimated.lengthM;
  aircraft.mtowKg = estimated.mtowKg;
  aircraft.sizeSource = estimated.sizeSource;
  return aircraft;
}

function applyAircraftMetadata(aircraft, meta) {
  if (!meta) return aircraft;

  const label = aircraftTypeLabel(meta);
  aircraft.metadataMatch = true;
  aircraft.registration = meta.registration || "";
  aircraft.manufacturer = meta.manufacturerName || meta.manufacturerIcao || "";
  aircraft.model = meta.model || "";
  aircraft.typecode = meta.typecode || "";
  aircraft.aircraftType = label;
  aircraft.aircraftTypeKey = aircraftTypeKey(meta);
  aircraft.icaoAircraftType = meta.icaoAircraftType || "";
  aircraft.registryOperator = meta.operator || "";
  aircraft.registryOwner = meta.owner || "";
  aircraft.serialNumber = meta.serialNumber || "";
  aircraft.engines = meta.engines || "";
  aircraft.built = meta.built || "";
  aircraft.categoryDescription = meta.categoryDescription || "";
  applyAircraftSize(aircraft);
  return aircraft;
}

function enrichState(state) {
  const callsign = cleanCallsign(state[1]);
  const prefix = operatorPrefix(callsign);
  const operatorTuple = OPERATOR_CODES[prefix];
  const operator = operatorTuple ? { code: prefix, name: operatorTuple[0], kind: operatorTuple[1] } : null;
  const emitterCategory = Number.isFinite(state[17]) ? state[17] : null;
  const category = detectAircraftCategory({
    callsign,
    operator,
    onGround: Boolean(state[8]),
    emitterCategory
  });

  const aircraft = {
    id: String(state[0] || ""),
    icao24: String(state[0] || ""),
    callsign,
    operatorCode: operator ? operator.code : "",
    operator: operator ? operator.name : looksLikeRegistration(callsign) ? "Private / general aviation" : "Unknown operator",
    operatorKind: operator ? operator.kind : "",
    category,
    weirdCategory: weirdBucket({ callsign, category, operator }),
    originCountry: state[2] || "Unknown",
    timePosition: state[3] || null,
    lastContact: state[4] || null,
    lon: number(state[5]),
    lat: number(state[6]),
    baroAltitudeM: number(state[7]),
    altitudeFt: feet(state[7]),
    onGround: Boolean(state[8]),
    velocityMs: number(state[9]),
    speedKt: knots(state[9]),
    trueTrack: number(state[10]),
    verticalRateMs: number(state[11]),
    verticalRateFpm: fpm(state[11]),
    geoAltitudeM: number(state[13]),
    geoAltitudeFt: feet(state[13]),
    squawk: state[14] || "",
    spi: Boolean(state[15]),
    positionSource: POSITION_SOURCE[state[16]] || "Unknown",
    emitterCategory,
    emitterCategoryLabel: EMITTER_CATEGORY[emitterCategory] || "Unknown",
    hasPosition: Number.isFinite(state[5]) && Number.isFinite(state[6]),
    metadataMatch: false,
    registration: "",
    manufacturer: "",
    model: "",
    typecode: "",
    aircraftType: "Unknown type",
    aircraftTypeKey: "unknown",
    icaoAircraftType: "",
    registryOperator: "",
    registryOwner: "",
    serialNumber: "",
    engines: "",
    built: "",
    categoryDescription: "",
    lengthM: 18,
    mtowKg: 12000,
    sizeSource: "unknown fallback"
  };

  return applyAircraftSize(aircraft);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20_000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function openSkyHeaders() {
  const headers = { "user-agent": "global-flight-radar-local/1.0" };
  if (process.env.OPENSKY_USERNAME && process.env.OPENSKY_PASSWORD) {
    const token = Buffer.from(`${process.env.OPENSKY_USERNAME}:${process.env.OPENSKY_PASSWORD}`).toString("base64");
    headers.authorization = `Basic ${token}`;
  }
  return headers;
}

async function fetchAircraft() {
  const now = Date.now();
  if (aircraftCache && now - aircraftCacheAt < AIRCRAFT_CACHE_MS) return aircraftCache;
  if (aircraftFetchPromise) return aircraftFetchPromise;

  aircraftFetchPromise = (async () => {
    const response = await fetchWithTimeout(OPEN_SKY_URL, { headers: openSkyHeaders() }, 25_000);
    if (!response.ok) {
      throw new Error(`OpenSky returned HTTP ${response.status}`);
    }
    if (!metadataIndex && !metadataLoadPromise) {
      void ensureAircraftMetadata().catch((error) => console.error(`Aircraft metadata failed: ${error.message}`));
    }

    const raw = await response.json();
    const aircraft = Array.isArray(raw.states) ? raw.states.map(enrichState).filter((item) => item.icao24) : [];
    if (metadataIndex) {
      for (const item of aircraft) {
        applyAircraftMetadata(item, metadataIndex.get(item.icao24.toLowerCase()));
      }
    }
    aircraft.sort((a, b) => (b.lastContact || 0) - (a.lastContact || 0));

    const operators = new Map();
    const countries = new Map();
    const categories = new Map();
    const types = new Map();
    let positioned = 0;
    let unknown = 0;
    let metadataMatched = 0;

    for (const item of aircraft) {
      if (item.hasPosition) positioned += 1;
      if (item.weirdCategory !== "Matched operator") unknown += 1;
      if (item.metadataMatch) metadataMatched += 1;
      operators.set(item.operator, (operators.get(item.operator) || 0) + 1);
      countries.set(item.originCountry, (countries.get(item.originCountry) || 0) + 1);
      categories.set(item.category, (categories.get(item.category) || 0) + 1);
      if (item.aircraftTypeKey !== "unknown") {
        const existing = types.get(item.aircraftTypeKey) || { key: item.aircraftTypeKey, label: item.aircraftType, count: 0 };
        existing.count += 1;
        types.set(item.aircraftTypeKey, existing);
      }
    }

    const knownOperators = Object.entries(OPERATOR_CODES)
      .map(([code, [name, kind]]) => ({ code, name, kind }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const payload = {
      source: "OpenSky Network",
      fetchedAt: new Date().toISOString(),
      sourceTime: raw.time || null,
      aircraft,
      stats: {
        total: aircraft.length,
        positioned,
        unknown,
        metadataMatched,
        operators: operators.size,
        countries: countries.size,
        types: types.size
      },
      facets: {
        operators: [...operators.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
        countries: [...countries.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
        categories: CATEGORY_ORDER.map((name) => ({ name, count: categories.get(name) || 0 })).filter((item) => item.count > 0),
        types: [...types.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      },
      knownOperators,
      metadata: metadataStatusPayload(),
      stale: false
    };

    aircraftCache = payload;
    aircraftCacheAt = Date.now();
    return payload;
  })();

  try {
    return await aircraftFetchPromise;
  } catch (error) {
    if (aircraftCache) {
      return { ...aircraftCache, stale: true, error: error.message };
    }
    throw error;
  } finally {
    aircraftFetchPromise = null;
  }
}

function normalizeTrackPath(pathRows) {
  return (Array.isArray(pathRows) ? pathRows : [])
    .map((row) => ({
      time: row[0] || null,
      lat: number(row[1]),
      lon: number(row[2]),
      altitudeFt: feet(row[3]),
      trueTrack: number(row[4]),
      onGround: Boolean(row[5])
    }))
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon));
}

async function fetchTrack(icao24, time = "0") {
  const normalizedIcao = String(icao24 || "").trim().toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(normalizedIcao)) {
    const error = new Error("icao24 must be a six-character hexadecimal aircraft address");
    error.status = 400;
    throw error;
  }

  const normalizedTime = String(time || "0").trim();
  const trackTime = /^\d+$/.test(normalizedTime) ? normalizedTime : "0";
  const cacheKey = `${normalizedIcao}:${trackTime}`;
  const cached = trackCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < TRACK_CACHE_MS) {
    return cached.payload;
  }

  const url = new URL(OPEN_SKY_TRACK_URL);
  url.searchParams.set("icao24", normalizedIcao);
  url.searchParams.set("time", trackTime);

  const response = await fetchWithTimeout(url, { headers: openSkyHeaders() }, 30_000);
  if (!response.ok) {
    if (cached) return { ...cached.payload, stale: true, error: `OpenSky track returned HTTP ${response.status}` };
    const error = new Error(`OpenSky track returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }

  const raw = await response.json();
  const path = normalizeTrackPath(raw.path);
  const payload = {
    source: "OpenSky Network tracks",
    fetchedAt: new Date().toISOString(),
    icao24: String(raw.icao24 || normalizedIcao).toLowerCase(),
    callsign: cleanCallsign(raw.callsign),
    startTime: raw.startTime || null,
    endTime: raw.endTime || null,
    path,
    points: path.length,
    stale: false
  };

  trackCache.set(cacheKey, { cachedAt: Date.now(), payload });
  if (trackCache.size > 500) {
    trackCache = new Map([...trackCache.entries()].slice(-400));
  }

  return payload;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        field += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      row.push(field);
      field = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function parseCsvLine(line) {
  const rows = parseCsv(`${line}\n`);
  return rows[0] || [];
}

function metadataPublic(meta) {
  return {
    icao24: meta.icao24,
    registration: meta.registration,
    manufacturerIcao: meta.manufacturerIcao,
    manufacturerName: meta.manufacturerName,
    model: meta.model,
    typecode: meta.typecode,
    aircraftType: meta.aircraftType,
    aircraftTypeKey: meta.aircraftTypeKey,
    serialNumber: meta.serialNumber,
    icaoAircraftType: meta.icaoAircraftType,
    operator: meta.operator,
    operatorCallsign: meta.operatorCallsign,
    operatorIcao: meta.operatorIcao,
    operatorIata: meta.operatorIata,
    owner: meta.owner,
    built: meta.built,
    engines: meta.engines,
    categoryDescription: meta.categoryDescription,
    lengthM: sizeEstimateForType(meta.typecode)?.lengthM || null,
    mtowKg: sizeEstimateForType(meta.typecode)?.mtowKg || null
  };
}

function metadataSearchBlob(meta) {
  return [
    meta.icao24,
    meta.registration,
    meta.manufacturerIcao,
    meta.manufacturerName,
    meta.model,
    meta.typecode,
    meta.aircraftType,
    meta.serialNumber,
    meta.icaoAircraftType,
    meta.operator,
    meta.operatorCallsign,
    meta.operatorIcao,
    meta.operatorIata,
    meta.owner,
    meta.built,
    meta.engines,
    meta.categoryDescription
  ].join(" ").toLowerCase();
}

function compactAircraftMetadata(row, index) {
  const icao24 = String(row[index.icao24] || "").trim().toLowerCase();
  if (!icao24) return null;

  const meta = {
    icao24,
    registration: String(row[index.registration] || "").trim(),
    manufacturerIcao: String(row[index.manufacturericao] || "").trim(),
    manufacturerName: String(row[index.manufacturername] || "").trim(),
    model: String(row[index.model] || "").trim(),
    typecode: String(row[index.typecode] || "").trim().toUpperCase(),
    serialNumber: String(row[index.serialnumber] || "").trim(),
    icaoAircraftType: String(row[index.icaoaircrafttype] || "").trim(),
    operator: String(row[index.operator] || "").trim(),
    operatorCallsign: String(row[index.operatorcallsign] || "").trim(),
    operatorIcao: String(row[index.operatoricao] || "").trim(),
    operatorIata: String(row[index.operatoriata] || "").trim(),
    owner: String(row[index.owner] || "").trim(),
    built: String(row[index.built] || "").trim(),
    engines: String(row[index.engines] || "").trim(),
    categoryDescription: String(row[index.categoryDescription] || "").trim()
  };

  meta.aircraftType = aircraftTypeLabel(meta);
  meta.aircraftTypeKey = aircraftTypeKey(meta);
  meta.search = metadataSearchBlob(meta);
  return meta;
}

async function fileIsFresh(filePath, maxAgeMs) {
  try {
    const info = await stat(filePath);
    return info.isFile() && Date.now() - info.mtimeMs < maxAgeMs && info.size > 1000;
  } catch {
    return false;
  }
}

async function downloadAircraftDatabaseIfNeeded() {
  if (await fileIsFresh(AIRCRAFT_DATABASE_PATH, AIRCRAFT_DATABASE_MAX_AGE_MS)) {
    return;
  }

  metadataStatus = {
    ...metadataStatus,
    state: "downloading",
    message: "Downloading OpenSky aircraft metadata CSV",
    updatedAt: new Date().toISOString()
  };

  await mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${AIRCRAFT_DATABASE_PATH}.download`;
  await unlink(tempPath).catch(() => {});

  const response = await fetchWithTimeout(AIRCRAFT_DATABASE_URL, {
    headers: { "user-agent": "global-flight-radar-local/1.0" }
  }, 120_000);
  if (!response.ok || !response.body) {
    throw new Error(`OpenSky metadata returned HTTP ${response.status}`);
  }

  await pipeline(Readable.fromWeb(response.body), createWriteStream(tempPath));
  await rename(tempPath, AIRCRAFT_DATABASE_PATH);
}

async function buildAircraftMetadataIndex() {
  metadataStatus = {
    ...metadataStatus,
    state: "indexing",
    message: "Indexing aircraft models, registrations, owners, and type codes",
    updatedAt: new Date().toISOString()
  };

  const index = new Map();
  const typeCounts = new Map();
  const input = createReadStream(AIRCRAFT_DATABASE_PATH, { encoding: "utf8", highWaterMark: 1024 * 1024 });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  let headers = null;
  let headerIndex = null;

  for await (const line of lines) {
    if (!line.trim()) continue;
    const row = parseCsvLine(line);
    if (!headers) {
      headers = row;
      headerIndex = Object.fromEntries(headers.map((header, idx) => [header, idx]));
      continue;
    }

    const meta = compactAircraftMetadata(row, headerIndex);
    if (!meta) continue;
    index.set(meta.icao24, meta);

    if (meta.aircraftTypeKey !== "unknown") {
      const existing = typeCounts.get(meta.aircraftTypeKey) || { key: meta.aircraftTypeKey, label: meta.aircraftType, count: 0 };
      existing.count += 1;
      if (existing.label === meta.aircraftTypeKey && meta.aircraftType !== meta.aircraftTypeKey) {
        existing.label = meta.aircraftType;
      }
      typeCounts.set(meta.aircraftTypeKey, existing);
    }
  }

  metadataIndex = index;
  metadataTypes = [...typeCounts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  metadataStatus = {
    ...metadataStatus,
    state: "ready",
    indexed: metadataIndex.size,
    types: metadataTypes.length,
    message: "Aircraft metadata ready",
    updatedAt: new Date().toISOString()
  };
}

async function ensureAircraftMetadata() {
  if (metadataIndex) return metadataStatus;
  if (metadataLoadPromise) return metadataLoadPromise;

  metadataLoadPromise = (async () => {
    await downloadAircraftDatabaseIfNeeded();
    await buildAircraftMetadataIndex();
    return metadataStatus;
  })()
    .catch((error) => {
      metadataStatus = {
        ...metadataStatus,
        state: "error",
        message: error.message,
        updatedAt: new Date().toISOString()
      };
      throw error;
    })
    .finally(() => {
      metadataLoadPromise = null;
    });

  return metadataLoadPromise;
}

function metadataStatusPayload() {
  if (!metadataIndex && metadataStatus.state === "idle") {
    void ensureAircraftMetadata().catch((error) => console.error(`Aircraft metadata failed: ${error.message}`));
  }

  return {
    ...metadataStatus,
    indexed: metadataIndex ? metadataIndex.size : metadataStatus.indexed,
    types: metadataTypes.length || metadataStatus.types,
    ready: Boolean(metadataIndex)
  };
}

function searchAircraftMetadata(query, limit) {
  if (!metadataIndex) return { results: [], status: metadataStatusPayload() };

  const tokens = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const cappedLimit = Math.min(Math.max(Number(limit) || 60, 1), 150);
  if (tokens.length === 0) {
    return { results: [], status: metadataStatusPayload() };
  }

  const matches = [];
  for (const meta of metadataIndex.values()) {
    if (tokens.every((token) => meta.search.includes(token))) {
      let score = 0;
      const first = tokens[0];
      if (meta.registration.toLowerCase().startsWith(first)) score += 4;
      if (meta.typecode.toLowerCase().startsWith(first)) score += 3;
      if (meta.model.toLowerCase().includes(first)) score += 2;
      if (meta.icao24.startsWith(first)) score += 2;
      matches.push({ score, meta });
      if (matches.length > cappedLimit * 12) break;
    }
  }

  matches.sort((a, b) => b.score - a.score || a.meta.aircraftType.localeCompare(b.meta.aircraftType) || a.meta.registration.localeCompare(b.meta.registration));
  return {
    results: matches.slice(0, cappedLimit).map((item) => metadataPublic(item.meta)),
    status: metadataStatusPayload()
  };
}

function airportRank(type, scheduled, iata) {
  const typeRank = {
    large_airport: 0,
    medium_airport: 1,
    small_airport: 2,
    heliport: 3,
    seaplane_base: 4,
    balloonport: 5,
    closed: 9
  }[type] ?? 6;
  return typeRank * 100 + (scheduled === "yes" ? 0 : 30) + (iata ? 0 : 10);
}

async function loadAirports() {
  const now = Date.now();
  if (airportsCache && now - airportsCacheAt < AIRPORT_CACHE_MS) return airportsCache;
  if (airportsFetchPromise) return airportsFetchPromise;

  airportsFetchPromise = (async () => {
    const response = await fetchWithTimeout(AIRPORTS_URL, {
      headers: { "user-agent": "global-flight-radar-local/1.0" }
    }, 25_000);
    if (!response.ok) {
      throw new Error(`OurAirports returned HTTP ${response.status}`);
    }

    const rows = parseCsv(await response.text());
    const headers = rows.shift() || [];
    const index = Object.fromEntries(headers.map((header, idx) => [header, idx]));

    const airports = rows
      .map((row) => {
        const lat = Number(row[index.latitude_deg]);
        const lon = Number(row[index.longitude_deg]);
        const type = row[index.type] || "";
        const iata = row[index.iata_code] || "";
        const icao = row[index.icao_code] || "";
        const ident = row[index.ident] || "";
        const scheduled = row[index.scheduled_service] || "no";
        const name = row[index.name] || "";
        const municipality = row[index.municipality] || "";
        const country = row[index.iso_country] || "";

        if (!Number.isFinite(lat) || !Number.isFinite(lon) || type === "closed") return null;

        return {
          id: row[index.id] || ident || icao || iata,
          ident,
          iata,
          icao,
          type,
          name,
          municipality,
          country,
          scheduled,
          lat,
          lon,
          label: `${iata || icao || ident} - ${name}${municipality ? `, ${municipality}` : ""}`,
          rank: airportRank(type, scheduled, iata)
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.rank - b.rank || a.country.localeCompare(b.country) || a.name.localeCompare(b.name));

    airportsCache = airports;
    airportsCacheAt = Date.now();
    return airports;
  })();

  try {
    return await airportsFetchPromise;
  } finally {
    airportsFetchPromise = null;
  }
}

function searchAirports(airports, query, limit) {
  const normalized = String(query || "").trim().toLowerCase();
  const cappedLimit = Math.min(Math.max(Number(limit) || 120, 1), 500);
  const candidates = normalized
    ? airports.filter((airport) => {
      const haystack = `${airport.iata} ${airport.icao} ${airport.ident} ${airport.name} ${airport.municipality} ${airport.country}`.toLowerCase();
      return haystack.includes(normalized);
    })
    : airports.filter((airport) => airport.scheduled === "yes" && (airport.type === "large_airport" || airport.type === "medium_airport"));

  return candidates.slice(0, cappedLimit);
}

async function serveStatic(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);
  const safePath = decodeURIComponent(requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname);
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));

  if (!(filePath === PUBLIC_DIR || filePath.startsWith(PUBLIC_DIR + path.sep))) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("Not a file");
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "content-type": MIME_TYPES[ext] || "application/octet-stream",
      "cache-control": ext === ".html" ? "no-store" : "public, max-age=300"
    });
    res.end(await readFile(filePath));
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (requestUrl.pathname === "/api/health") {
      json(res, 200, { ok: true, now: new Date().toISOString() });
      return;
    }

    if (requestUrl.pathname === "/api/aircraft") {
      json(res, 200, await fetchAircraft(), 5);
      return;
    }

    if (requestUrl.pathname === "/api/track") {
      const icao24 = requestUrl.searchParams.get("icao24") || "";
      const time = requestUrl.searchParams.get("time") || "0";
      json(res, 200, await fetchTrack(icao24, time), 5);
      return;
    }

    if (requestUrl.pathname === "/api/metadata/status") {
      json(res, 200, metadataStatusPayload(), 2);
      return;
    }

    if (requestUrl.pathname === "/api/metadata/search") {
      const query = requestUrl.searchParams.get("query") || "";
      const limit = requestUrl.searchParams.get("limit") || "60";
      json(res, 200, searchAircraftMetadata(query, limit), 5);
      return;
    }

    if (requestUrl.pathname === "/api/metadata/types") {
      const query = String(requestUrl.searchParams.get("query") || "").trim().toLowerCase();
      const limit = Math.min(Math.max(Number(requestUrl.searchParams.get("limit")) || 300, 1), 1000);
      const types = query ? metadataTypes.filter((type) => `${type.key} ${type.label}`.toLowerCase().includes(query)) : metadataTypes;
      json(res, 200, {
        status: metadataStatusPayload(),
        types: types.slice(0, limit)
      }, 30);
      return;
    }

    if (requestUrl.pathname === "/api/airports") {
      const airports = await loadAirports();
      const query = requestUrl.searchParams.get("query") || "";
      const limit = requestUrl.searchParams.get("limit") || "120";
      json(res, 200, {
        source: "OurAirports",
        fetchedAt: new Date(airportsCacheAt).toISOString(),
        totalIndexed: airports.length,
        airports: searchAirports(airports, query, limit)
      }, 3600);
      return;
    }

    await serveStatic(req, res);
  } catch (error) {
    json(res, error.status || 500, { error: error.message || "Unexpected server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Global Flight Radar running at http://${HOST}:${PORT}`);
  void ensureAircraftMetadata().catch((error) => console.error(`Aircraft metadata failed: ${error.message}`));
});
