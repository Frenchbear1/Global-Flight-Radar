const { spawn } = require("child_process");
const { mkdir, writeFile } = require("fs/promises");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.PAGES_BUILD_PORT || 4189);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT_DIR = path.join(ROOT, "public", "static-data");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, timeoutMs = 120_000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function waitForServer() {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    try {
      await fetchJson(`${BASE}/api/health`, 2_000);
      return;
    } catch {
      await sleep(1_000);
    }
  }
  throw new Error("Local data server did not start");
}

async function waitForMetadata() {
  for (let attempt = 0; attempt < 180; attempt += 1) {
    const status = await fetchJson(`${BASE}/api/metadata/status`, 10_000);
    if (status.ready) return status;
    if (status.state === "error") throw new Error(status.message || "Metadata indexing failed");
    await sleep(2_000);
  }
  throw new Error("Metadata indexing timed out");
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1" },
    stdio: ["ignore", "inherit", "inherit"]
  });

  try {
    await waitForServer();
    await waitForMetadata();

    const aircraft = await fetchJson(`${BASE}/api/aircraft`, 180_000);
    aircraft.staticSnapshot = true;
    aircraft.generatedAt = new Date().toISOString();

    const airports = await fetchJson(`${BASE}/api/airports?limit=500`, 60_000);
    airports.staticSnapshot = true;
    airports.generatedAt = new Date().toISOString();

    await writeFile(path.join(OUT_DIR, "aircraft.json"), `${JSON.stringify(aircraft)}\n`);
    await writeFile(path.join(OUT_DIR, "airports.json"), `${JSON.stringify(airports)}\n`);
    console.log(`Wrote Pages static data: ${aircraft.aircraft?.length || 0} aircraft, ${airports.airports?.length || 0} airports`);
  } finally {
    child.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
