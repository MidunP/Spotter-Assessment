# HaulCast

A React and Django trip planner that compares road routes using weather at the time a driver is expected to reach each checkpoint.

![Chicago to Detroit with simulated weather and three road alternatives](docs/preview.png)

**Try it** • Open the app and select Route A. Its purple checkpoint shows why the fastest route is excluded. Change the load from 32,000 to 30,000 lb and press **Sample trip** again. The same wind now produces Severe instead of No Travel. Press **Compare live routes** for current forecasts.

The sample uses stored OSRM paths through the Great Lakes region and a moving, simulated storm. It resets departure to about one hour from now and preserves load and spacing. The map still needs an internet connection for street tiles. Live failures never substitute sample data.

## Run locally

Use Python 3.14 and Node 24. No database, API keys or separate frontend server are required. From the repository root in PowerShell, run

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
npm ci
npm run build
.venv\Scripts\python server.py
```

Open [localhost on port 8123](http://127.0.0.1:8123). On macOS or Linux use `.venv/bin/python` for the virtual environment. Rebuild and restart after editing the frontend. WhiteNoise indexes the compiled assets at startup.

For Docker, run `docker build -t haulcast .` then `docker run --rm -p 8123:8000 haulcast`.

## Plan a trip

1. Enter US cities, preferably with a state, such as Chicago, IL and Detroit, MI. Check the resolved names above the route cards. Type two letters in either field to search the bundled US city index. For example, type **ne**, choose **New Jersey**, then **Newark**. Up and down arrows navigate the list. Enter selects and Escape closes. With three or more characters, sparse results are supplemented by online search. State abbreviations and full state names work. Ambiguous results require a state. Same-name entries within one state use the first match.
2. Enter departure in the browser's local time within the next 48 hours. Load is whole pounds from 0 to 200,000. This input bound is a validation choice, not a legal weight limit.
3. Choose 10, 25 or 50 miles. Select **Compare live routes**. Select a card or route line to highlight it. Expand its checkpoint list or select a dot to inspect ETA, wind, rain and snow.
4. Move the slider. The colored wash shows load-adjusted forecast risk at one common instant, from now through +48 hours. Dots and ranking remain tied to arrival times. Colored bars show the mileage share in each risk category.

## How a comparison works

`GET /api/plan` takes `origin`, `destination`, `departure` (Unix seconds), `load`, `spacing` and optional `demo=1`. The JSON contains resolved names, a time anchor, route geometry, checkpoint observations, mileage by risk, 49 heat frames per location and the recommended route ID. The backend returns eligible IDs in priority order in `ranking`. The UI uses the second entry to explain the deciding comparison. A null ID means every option is blocked. Invalid input or upstream failures return a JSON error. `GET /health` checks the web process without consuming provider quota.

| Stage | Implementation |
| --- | --- |
| Resolve and route | [providers.py](providers.py) uses Open-Meteo geocoding and OSRM driving routes. If alternatives are scarce, it requests up to four paths via offset midpoints. Alternatives are filtered when over 92% of the shorter path's distance uses identical road edges, over 5% of candidate distance repeats an edge, or total length exceeds 1.6 times the first route. These are heuristics. Divided roads can have distinct geometry. If fewer than three distinct paths remain, the UI reports the shortfall. |
| Sample | [risk.py](risk.py) walks annotated road edges once. It interpolates position and elapsed time within the edge containing each mile target. It includes both endpoints and the final partial interval. Route totals normalize rounding in edge annotations. |
| Forecast | [planner.py](planner.py) deduplicates positions at four decimal places and [forecast.js](src/forecast.js) batches up to 40 coordinates per request. Wind at 10 m is interpolated between hours. Liquid rain combines the provider’s separate rain and shower fields using decimal addition. Snowfall stays separate. Both use the accumulation for the hour containing the ETA, labeled by its ending time. Missing values fail the comparison. Trips ending beyond 156 hours are rejected. |
| Compare | Each checkpoint owns half of each adjacent interval. Miles sum to route distance. Average risk is the sum of miles times severity divided by total miles. |
| Render | [Map.jsx](src/Map.jsx) uses Leaflet and a canvas overlay. Slider updates schedule one repaint per animation frame without refetching weather or rebuilding paths. The wash blends nearby checkpoint colors. Higher risk colors draw last. The wash does not measure conditions away from the road. |

### Live data flow

1. Django resolves the cities and samples the roads via `GET /api/plan?mode=roads`. It keeps the itinerary under a random token for five minutes in the single server process.
2. The browser sends coordinates directly to Open-Meteo. The provider sees the browser IP. The load and trip token stay with Django. Validated hourly series can be reused in the same tab for ten minutes when coverage permits.
3. `POST /api/score` accepts the token and ordered forecast rows. Django checks coordinates, units and hourly coverage, then scores the stored roads and load. Browser observations are untrusted and never shared across users. This validates structure, not provider authenticity.
4. A quota refusal stops the comparison at roads and ETAs. Both the browser and the standalone GET API depend on Open-Meteo. Neither invents a recommendation during an outage.

## Risk decisions

| Level | Wind (mph) | Rain (in/hr) | Snow (in/hr) |
| --- | --- | --- | --- |
| Low · 0 | <25 | <0.10 | <0.5 |
| Moderate · 1 | 25–<35 | 0.10–<0.25 | 0.5–<1 |
| High · 2 | 35–<45 | 0.25–<0.50 | 1–<2 |
| Severe · 3 | 45–<55 | 0.50–1 inclusive | 2–3 inclusive |
| No Travel · 4 | ≥55 | >1 | >3 |

Shared precipitation boundaries go to the higher category except where the specification explicitly uses a strict greater-than sign. Wind from 35 to under 45 mph becomes Severe above 40,000 lb. From 45 to under 55 mph it becomes No Travel above 30,000 lb. The worst of all three hazards wins.

A single No Travel observation excludes a route. Among eligible routes, minimize the tuple **(Severe miles, High miles, average risk, seconds)** in that order. Equal tuples preserve provider order. For example, a 30-mile route with levels 0, 2 and 3 at miles 0, 25 and 30 has 12.5 Low miles, 15 High miles and 2.5 Severe miles. Its score is (30 + 7.5) / 30 = 1.25.

## Reliability and code map

- [upstream.py](upstream.py) shares identical in-flight requests within one process. It retries a connection failure, timeout or HTTP 502/503/504 once, unless the provider asks for a later retry. It never automatically retries a 429. When roads are available but the forecast fails, the response includes weatherError, the selected roads and ETAs, and no scores, recommendation or heatmap. There is no silent substitution of sample weather.
- [server.py](server.py) serves the React build, city suggestions at `GET /api/cities?q=Springfield`, and comparisons. Per process and direct peer address, each minute allows 60 city lookups and 12 live comparisons. A reverse proxy can share a budget across clients. These are prototype safeguards. HTTP 400/422 indicate input problems, 429 signals limits, and 502/504 signal upstream failures. The health endpoint checks only the running service.
- [useTripPlanner.js](src/useTripPlanner.js) keeps draft edits separate from displayed results. [TripForm](src/TripForm.jsx), [Routes](src/Routes.jsx) and [ForecastPanel](src/ForecastPanel.jsx) separate user input, ETA decisions and the forecast clock. [format.js](src/format.js) avoids rounding values across category boundaries. Route labels follow path distance even if only the endpoints are sampled.
- The backend uses Unix timestamps with elapsed durations. The browser displays times in its own timezone. During a daylight-saving transition, local clock labels can skip or repeat.

## Verify

Activate the virtual environment so Playwright can launch Python. Run the following after building the app.

```powershell
.venv\Scripts\Activate.ps1
python -m unittest -v
npx playwright install chromium
npm test
```

Browser tests start a separate server on port 18927. To use installed Chrome set `$env:BROWSER_CHANNEL='chrome'`. Set `$env:LIVE='1'` to include the network-dependent Chicago–Detroit smoke test. CI runs deterministic checks on pushes and pull requests. The live check depends on provider availability and the number of alternatives returned.

### Hosted acceptance checks

Run these only when live provider calls are appropriate. The checks use three trips and real forecast quotas.

```powershell
$env:CHECK_URL = "https://haulcast-spotter-midunp.onrender.com/"
npm test -- evaluator.spec.js
Remove-Item Env:CHECK_URL
```

New York to Newark uses a mobile viewport and 10-mile spacing. Dallas to Houston and Chicago to Detroit use 25 and 50 miles respectively. Each check requires three live alternatives, verifies checkpoint spacing, arrival and exposure totals, recomputes the ranking from the summaries and checks map tiles and the +48h control. A provider refusal or fewer than three routes fails this acceptance check even when the UI handles it correctly.

The browser retries a dropped plan connection or an unstructured 502, 503 or 504 once after 600 ms within the original 95-second deadline. A structured Django error, a quota refusal or a Retry-After response stops that retry. The browser never automatically resubmits a forecast batch or score.

### What the regression tests protect

| Check | Expected behavior |
| --- | --- |
| Change spacing and load on the same roads | Reuse complete hourly observations at shared coordinates for up to ten minutes. Recompute ETAs, exposure, load rules and all 49 heat frames. A 45 mph wind at 30,000 lb is Severe and at 30,001 lb it blocks travel. |
| Missing wind, rain or snow | Fail a comparison that needs the missing value. Do not cache the incomplete series. A subsequent valid response can recover immediately. |
| Change departure beyond cached coverage | Fetch the locations that need additional hours. The ten-minute TTL alone is insufficient to establish coverage. |
| Sweep from hour 0 to hour 48 | A browser test verifies that the canvas changes, card text remains fixed, no second plan is requested and no new gradients are created during the sweep. The map reuses five brushes and projects points after viewport changes. |

Run `python -m unittest test_stability.ForecastReuseTests -v` for the provider tests. Run `npm test -- --grep "scrubbing all"` for the canvas check. Gradient creation is an allocation metric, not a frame-rate measurement. The public forecast provider can still reject cold requests when its quota is exhausted.

## Deploy

Use [Render Blueprints](https://dashboard.render.com/blueprints) with this repository and [render.yaml](render.yaml), or deploy the Dockerfile as a web service. The container listens on `HOST=0.0.0.0` and honors `PORT`. Set `ALLOWED_HOSTS` to a comma-separated host list for another domain. Verify the deployed health endpoint and a live trip in a private window before sharing.

## Data and limits

- Roads and sample geometry © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), routed with [OSRM](https://project-osrm.org/docs/v5.24.0/api/). Map and aerial tiles from [USGS The National Map](https://www.usgs.gov/programs/national-geospatial-program/national-map). Switch layers with Map or Aerial. Use Full map to expand and Escape to return. This is an assessment prototype. The driving profile does not enforce truck dimensions, bridge limits, traffic, rest periods or road closures.
- Weather and geocoding by [Open-Meteo](https://open-meteo.com/en/docs), locations from [GeoNames](https://www.geonames.org/). The [bundled index](src/cities.json) is adapted from [GeoNames cities15000](https://download.geonames.org/export/dump/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), filtered to US populated places and sorted by population. New York City is labeled New York. Forecast risk follows the supplied rubric. It is not a clearance to travel.
- Cities go to the geocoder, coordinates to routing and weather services, and viewport tile requests to USGS. Load is scored on the Django server. GET parameters may appear in access logs.
- Single-process memory caching lasts 24 hours for city lookups, one hour for roads and ten minutes for weather. Routing requests start at least 1.1 seconds apart per process. Public demo services can throttle or fail. For sustained use, configure a dedicated router via `OSRM_URL`, provision weather and tile capacity, and add shared rate limiting.
