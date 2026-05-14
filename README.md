# Global Flight Radar

A local live flight radar web app with:

- Live aircraft positions from OpenSky Network.
- Airport search/proximity filtering from OurAirports.
- Operator filtering, including American Airlines and other known ICAO callsign prefixes.
- Aircraft type filtering from the OpenSky Aircraft Database, including model/type code enrichment for live aircraft when a metadata match exists.
- Plane lookup across the aircraft metadata index by tail number, ICAO24 hex, type code, model, manufacturer, owner, and operator.
- Collision-aware altitude labels around aircraft icons.
- Aircraft icon sizing by uniform size, estimated aircraft length, or estimated max takeoff weight.
- Category filters for commercial, cargo, business aviation, private/general aviation, government/military, helicopters, ground vehicles, no-callsign aircraft, and unknown operators.
- Selected-aircraft breadcrumbs from OpenSky's track endpoint when available, with session flight trails as a fallback.
- Visible-aircraft session trails that build while the app is open.
- A Node proxy so the browser does not need API keys.

## Run

```powershell
npm start
```

Then open:

```text
http://127.0.0.1:4173
```

## Optional OpenSky Login

Anonymous OpenSky access is rate-limited. If you have an OpenSky account, you can run with credentials:

```powershell
$env:OPENSKY_USERNAME="your_username"
$env:OPENSKY_PASSWORD="your_password"
npm start
```

## Current Data Limits

This version uses no-key open data. It shows live aircraft states and enriches them by callsign/operator prefix plus OpenSky's public aircraft metadata where available. The first launch downloads and indexes `data/aircraftDatabase.csv`, which can take a short moment. Aircraft length and max takeoff weight are bundled estimates for common type codes with category fallbacks; a fuller future version could ingest an authoritative aircraft characteristics database such as the FAA ACDB. Route origin/destination, airline schedule truth, gates, and historical tracks still need a commercial aviation feed such as FlightAware, Flightradar24, Cirium, OAG, or ADS-B Exchange commercial access. Aircraft hidden by privacy programs or missing from receiver coverage may not appear.
