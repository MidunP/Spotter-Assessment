"""Pure scoring and sampling functions. Coordinates follow GeoJSON (lon, lat)."""

from math import ceil, isfinite

MILE = 1609.344


def classify(wind, rain, snow, load):
    wind_level = sum(wind >= limit for limit in (25, 35, 45, 55))
    if wind >= 45 and load > 30000:
        wind_level = 4
    elif wind >= 35 and load > 40000:
        wind_level = max(3, wind_level)

    def precipitation(value, moderate, high, severe, stop):
        if value > stop:
            return 4
        return sum(value >= limit for limit in (moderate, high, severe))

    return max(
        wind_level,
        precipitation(rain, 0.10, 0.25, 0.50, 1),
        precipitation(snow, 0.5, 1, 2, 3),
    )


def sample(route, spacing):
    """Walk annotated edges once. Normalize small OSRM rounding differences per trip."""
    coords = route["geometry"]["coordinates"]
    edges = [
        pair
        for leg in route["legs"]
        for pair in zip(
            leg["annotation"]["distance"], leg["annotation"]["duration"], strict=True
        )
    ]
    if len(edges) + 1 != len(coords) or not edges:
        raise ValueError("Incomplete route geometry.")
    totals = (route["distance"], route["duration"])
    distance_total = sum(d for d, _ in edges)
    duration_total = sum(t for _, t in edges)
    if any(
        not isfinite(v) or v <= 0 for v in (*totals, distance_total, duration_total)
    ) or any(d < 0 or t < 0 for d, t in edges):
        raise ValueError("Invalid route distance or duration.")
    # Normalize sub-millimeter conversion noise before counting intervals.
    miles = round(route["distance"] / MILE, 9)
    scale = distance_total / miles
    time_scale = route["duration"] / duration_total
    j = 0
    distance = seconds = 0
    for i in range(ceil(miles / spacing)):
        target = i * spacing * scale
        while j < len(edges) - 1 and distance + edges[j][0] <= target:
            d, t = edges[j]
            distance += d
            seconds += t
            j += 1
        d, t = edges[j]
        fraction = (target - distance) / d if d else 0
        point = [a + (b - a) * fraction for a, b in zip(coords[j], coords[j + 1])]
        yield i * spacing, (seconds + t * fraction) * time_scale, point
    yield miles, route["duration"], coords[-1]


def summarize(points):
    """Nearest checkpoint owns half of each neighboring interval."""
    exposure = [0.0] * 5
    for a, b in zip(points, points[1:]):
        half = (b["mile"] - a["mile"]) / 2
        for p in (a, b):
            exposure[p["risk"]] += half
    return dict(
        exposure=exposure,
        average=sum(i * d for i, d in enumerate(exposure)) / sum(exposure),
        peak=max(p["risk"] for p in points),
    )


def ranked_ids(routes):
    """Eligible routes in assessment order. Preserve source order on exact ties."""
    eligible = [r for r in routes if r["peak"] < 4]

    def priority(r):
        return (r["exposure"][3], r["exposure"][2], r["average"], r["seconds"])

    return [r["id"] for r in sorted(eligible, key=priority)]


def recommend(routes):
    return next(iter(ranked_ids(routes)), None)
