"""Public demo providers. Keep provider units and response formats at this boundary."""

import json
from pathlib import Path
import math
import os
import time
from decimal import Decimal
from upstream import fetch, ProviderError
from django.core.cache import cache

OSRM = os.getenv("OSRM_URL", "https://router.project-osrm.org").rstrip("/")
# Population-ordered US subset of GeoNames cities15000, shared with the picker.
directory = json.loads(
    (Path(__file__).parent / "src" / "cities.json").read_text(encoding="utf8")
)
STATES = directory["states"]
LOCAL = {}
for city, code, x, y in directory["cities"]:
    label = f"{city}, {STATES[code]}"
    LOCAL.setdefault(label.casefold(), ([x, y], label))


def cities(query):
    """Offer populated places only. Prefer exact city matches over fuzzy matches."""
    city, _, region = query.partition(",")
    city = city.strip()
    if not 2 <= len(city) <= 90:
        return {}
    state = STATES.get(region.strip().upper(), region.strip())
    data = fetch(
        "https://geocoding-api.open-meteo.com/v1/search",
        dict(name=city, count=50, countryCode="US"),
        "City search",
        86400,
    )
    exact = {}
    choices = {}
    for item in data.get("results", []):
        region = item.get("admin1", "")
        if item.get("country_code") != "US" or not item.get(
            "feature_code", "PPL"
        ).startswith("PPL"):
            continue
        if state and region.casefold() != state.casefold():
            continue
        label = item["name"] + ", " + region
        choices.setdefault(label, [item["longitude"], item["latitude"]])
        if item["name"].casefold() == city.casefold():
            exact[label] = choices[label]
    return exact or choices


def locate(query):
    name, _, state = query.partition(",")
    state = STATES.get(state.strip().upper(), state.strip())
    label = f"{name.strip()}, {state}".casefold()
    if label in LOCAL:
        return LOCAL[label]
    choices = cities(query)
    if not choices:
        raise ValueError("City not found. Try a US city and state, e.g. Chicago, IL.")
    if len(choices) > 1:
        raise ValueError(
            "Choose a city and state for "
            + query
            + ". Examples: "
            + " or ".join(list(choices)[:2])
        )
    name, point = next(iter(choices.items()))
    return point, name


def road(points):
    coords = ";".join(f"{x:.5f},{y:.5f}" for x, y in points)
    params = dict(
        overview="full", geometries="geojson", annotations="distance,duration"
    )
    if len(points) == 2:
        params["alternatives"] = 3
    return fetch(f"{OSRM}/route/v1/driving/{coords}", params, "Routing", 3600)["routes"]


def road_lengths(route):
    """Accumulate meters by undirected polyline edge, counting reversed edges as shared."""
    coords = [tuple(p) for p in route["geometry"]["coordinates"]]
    distances = [d for leg in route["legs"] for d in leg["annotation"]["distance"]]
    edges = {}
    repeated = 0
    for a, b, d in zip(coords[:-1], coords[1:], distances, strict=True):
        key = (min(a, b), max(a, b))
        if key in edges:
            repeated += d
        edges[key] = edges.get(key, 0) + d
    return edges, repeated


def alternatives(a, b):
    routes = []
    seen = []

    def add(route):
        if route["distance"] < 1609.344:
            raise ValueError("Choose cities at least a mile apart.")
        if routes and route["distance"] > routes[0]["distance"] * 1.6:
            return
        edges, repeated = road_lengths(route)
        if routes and repeated > route["distance"] * 0.05:
            return
        for other in seen:
            shared = sum(min(d, other.get(key, 0)) for key, d in edges.items())
            if shared > 0.92 * min(sum(edges.values()), sum(other.values())):
                return
        seen.append(edges)
        routes.append(route)

    for route in road([a, b]):
        add(route)
        if len(routes) == 3:
            return routes
    if not routes:
        return []
    x, y = a
    dx, dy = b[0] - x, b[1] - y
    # Try an earlier crossing before widening the corridor around the midpoint.
    for fraction, k in (
        (0.5, 0.16),
        (0.5, -0.16),
        (0.3, 0.16),
        (0.5, 0.28),
        (0.5, -0.28),
    ):
        via = [x + dx * fraction - dy * k, y + dy * fraction + dx * k]
        if not (-180 <= via[0] <= 180 and -90 <= via[1] <= 90):
            continue
        try:
            detour = road([a, via, b])
        except ProviderError:
            break
        if detour:
            add(detour[0])
        if len(routes) == 3:
            break
    return routes


def liquid_rain(rain, showers):
    if not all(
        type(v) in (int, float) and math.isfinite(v) and v >= 0 for v in (rain, showers)
    ):
        return None
    return float(Decimal(str(rain)) + Decimal(str(showers)))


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
            liquid = (
                liquid_rain(r, s) for r, s in zip(h["rain"], h["showers"], strict=True)
            )
            values = zip(h["wind_speed_10m"], liquid, h["snowfall"], strict=True)
            series = dict(zip(h["time"], values, strict=True))
            if not series or len(series) != len(h["time"]):
                raise ValueError
            parsed[tuple(batch[index])] = series
        if len(seen) != len(batch):
            raise ValueError
    except (AttributeError, KeyError, TypeError, ValueError) as exc:
        raise ProviderError("Incomplete forecast response. Please retry.") from exc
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
    keys = {tuple(p): f"hourly:v2:{p[0]}:{p[1]}" for p in points}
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
            hourly="wind_speed_10m,rain,showers,snowfall",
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
        raise ProviderError(
            "Incomplete hourly coverage. Choose an earlier departure or retry."
        ) from None
