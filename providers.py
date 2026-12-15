"""Public demo providers. Keep provider units and response formats at this boundary."""

import hashlib
import math
import os
import time
from decimal import Decimal
from threading import Lock
import requests
from django.core.cache import cache

OSRM = os.getenv("OSRM_URL", "https://router.project-osrm.org").rstrip("/")
lock = Lock()
last_request = 0


def fetch(url, params, service, ttl):
    global last_request

    key = hashlib.sha256(str((url, params)).encode()).hexdigest()
    result = cache.get(key) if ttl else None
    if result is not None:
        return result
    try:
        if service == "Routing":
            with lock:
                time.sleep(max(0, last_request + 1.1 - time.monotonic()))
                last_request = time.monotonic()
        response = requests.get(
            url,
            params=params,
            timeout=(4, 15),
            headers={
                "User-Agent": "HaulCast/1.0 (github.com/MidunP/Spotter-Assessment)"
            },
        )
        if response.status_code == 429 and service == "Forecast":
            if "hourly api request limit" in response.text.lower():
                raise ValueError(
                    "Hourly forecast limit reached. Try again next hour or use Sample trip."
                )
            raise ValueError(
                "Forecast request limit reached. Try later or use Sample trip."
            )
        response.raise_for_status()
        result = response.json()
    except requests.RequestException as e:
        raise ValueError(
            f"{service} unavailable. Retry shortly or open the sample trip."
        ) from e
    if ttl:
        cache.set(key, result, ttl)
    return result


STATES = dict(
    zip(
        "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(),
        "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|District of Columbia".split(
            "|"
        ),
        strict=True,
    )
)


def locate(query):
    city, _, region = query.partition(",")
    region = region.strip()
    state = STATES.get(region.upper(), region)
    result = fetch(
        "https://geocoding-api.open-meteo.com/v1/search",
        dict(name=city.strip(), count=50, countryCode="US"),
        "City search",
        86400,
    )
    for item in result.get("results", []):
        if item.get("country_code") == "US" and (
            not state or item.get("admin1", "").lower() == state.lower()
        ):
            return [item["longitude"], item["latitude"]], item[
                "name"
            ] + ", " + item.get("admin1", "US")
    raise ValueError("City not found. Try a US city and state, e.g. Chicago, IL.")


def road(points):
    coords = ";".join(f"{x:.5f},{y:.5f}" for x, y in points)
    params = dict(
        overview="full", geometries="geojson", annotations="distance,duration"
    )
    if len(points) == 2:
        params["alternatives"] = 3
    return fetch(f"{OSRM}/route/v1/driving/{coords}", params, "Routing", 3600)["routes"]


def alternatives(a, b):
    routes = []

    def add(route):
        if route["distance"] < 1000:
            raise ValueError("Choose cities at least a mile apart.")
        if routes and route["distance"] > routes[0]["distance"] * 1.6:
            return
        cells = {
            (round(x, 2), round(y, 2)) for x, y in route["geometry"]["coordinates"]
        }
        if any(len(cells & other) / len(cells | other) > 0.92 for other in seen):
            return
        seen.append(cells)
        routes.append(route)

    seen = []
    for route in road([a, b]):
        add(route)
        if len(routes) == 3:
            return routes
    # Request real road paths through offsets perpendicular to the trip.
    x, y = a
    dx, dy = b[0] - x, b[1] - y
    for k in (0.16, -0.16, 0.28, -0.28):
        via = [x + dx / 2 - dy * k, y + dy / 2 + dx * k]
        try:
            detour = road([a, via, b])
            if detour:
                add(detour[0])
        except ValueError:
            continue
        if len(routes) == 3:
            break
    return routes


def parse_forecasts(rows, batch):
    """Match each location explicitly. Open-Meteo can omit ID zero."""
    if isinstance(rows, dict):
        rows = [rows]
    parsed = {}
    try:
        indexed = any("location_id" in row for row in rows)
        seen = set()
        for position, row in enumerate(rows):
            index = row.get("location_id", 0) if indexed else position
            if index in seen or not 0 <= index < len(batch):
                raise ValueError
            seen.add(index)
            h = row["hourly"]
            values = zip(h["wind_speed_10m"], h["rain"], h["snowfall"], strict=True)
            series = dict(zip(h["time"], values, strict=True))
            if not series or len(series) != len(h["time"]):
                raise ValueError
            parsed[tuple(batch[index])] = series
        if len(seen) != len(batch):
            raise ValueError
    except (AttributeError, KeyError, TypeError, ValueError) as exc:
        raise ValueError("Incomplete forecast response. Please retry.") from exc
    return parsed


FORECAST_BATCH_SIZE = 40
FORECAST_TTL = 600


def covers(series, first_hour, hours):
    """Only reuse complete, nonnegative observations covering the requested window."""
    for offset in range(hours + 1):
        values = series.get(first_hour + offset * 3600)
        if not values or any(
            type(v) not in (int, float) or not math.isfinite(v) or v < 0 for v in values
        ):
            return False
    return True


def forecasts(points, hours):
    """Cache raw observations per location. Risk depends on load and is never cached."""
    result = {}
    missing = []
    first_hour = int(time.time() // 3600) * 3600
    keys = {tuple(p): f"hourly:v1:{p[0]}:{p[1]}" for p in points}
    cached = cache.get_many(keys.values())
    for point, key in keys.items():
        series = cached.get(key)
        if series and covers(series, first_hour, hours + 1):
            result[point] = series
        else:
            missing.append(point)

    for i in range(0, len(missing), FORECAST_BATCH_SIZE):
        batch = missing[i : i + FORECAST_BATCH_SIZE]
        params = dict(
            latitude=",".join(str(p[1]) for p in batch),
            longitude=",".join(str(p[0]) for p in batch),
            hourly="wind_speed_10m,rain,snowfall",
            timeformat="unixtime",
            forecast_hours=hours + 3,
            past_hours=2,
            wind_speed_unit="mph",
            precipitation_unit="inch",
        )
        rows = fetch("https://api.open-meteo.com/v1/forecast", params, "Forecast", 0)
        parsed = parse_forecasts(rows, batch)
        cache.set_many(
            {
                keys[p]: series
                for p, series in parsed.items()
                if covers(series, first_hour, hours + 1)
            },
            FORECAST_TTL,
        )
        result.update(parsed)
    return result


def at(series, stamp):
    """Wind is instantaneous. Accumulations belong to the hour ending at t."""
    lower = int(stamp // 3600) * 3600
    upper = math.ceil(stamp / 3600) * 3600
    try:
        wind, rain, snow = series[upper]
        start = series[lower][0]
        if not all(math.isfinite(v) and v >= 0 for v in (wind, start, rain, snow)):
            raise TypeError
        # Preserve decimal provider values at exact risk boundaries.
        elapsed = stamp - lower
        weighted = Decimal(str(start)) * (3600 - elapsed) + Decimal(str(wind)) * elapsed
        return (float(weighted / 3600), rain, snow)
    except (KeyError, TypeError):
        raise ValueError(
            "Incomplete hourly coverage. Choose an earlier departure or retry."
        ) from None
