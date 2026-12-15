"""Build one comparison. The slider and the ETA assessment have separate clocks."""

import json
from upstream import ProviderError
import math
from pathlib import Path
from time import time
from providers import locate, alternatives, forecasts, at
from risk import sample, classify, summarize, ranked_ids


def synthetic(point, hour):
    x, y = point
    storm = math.exp(-((x + 85.5 - hour * 0.052) ** 2 + ((y - 42.18) * 2) ** 2))
    return round(14 + 35 * storm, 1), round(0.34 * storm, 3), 0


def plan(
    origin, destination, departure, load, spacing, demo=False, *, roads_only=False
):
    now = int(time())
    if spacing not in (10, 25, 50) or not 0 <= load <= 200000:
        raise ValueError("Choose a valid interval and load (0–200,000 lb).")
    if not now - 300 <= departure <= now + 48 * 3600:
        raise ValueError("Choose a departure within the next 48 hours.")
    if demo:
        raw = json.loads(Path(__file__).with_name("example.json").read_text())
        names = ["Chicago, IL", "Detroit, MI"]
    else:
        if not all(2 <= len(c) <= 90 for c in (origin, destination)):
            raise ValueError("Enter two US cities.")
        a, start = locate(origin)
        b, end = locate(destination)
        if a == b:
            raise ValueError("Choose different cities.")
        names = [start, end]
        raw = alternatives(a, b)
    if not raw:
        raise ValueError("No road routes available.")
    hours = max(
        48, math.ceil((departure - now + max(r["duration"] for r in raw)) / 3600)
    )
    if hours > 156:
        raise ValueError("Trip exceeds the available forecast window.")
    routes = []
    locations = {}
    for i, route in enumerate(raw):
        points = []
        for mile, seconds, coord in sample(route, spacing):
            key = tuple(round(v, 4) for v in coord)
            locations[key] = None
            points.append(dict(mile=mile, eta=departure + round(seconds), coord=key))
        routes.append(
            dict(
                id=i,
                points=points,
                geometry=route["geometry"]["coordinates"],
                seconds=route["duration"],
                miles=points[-1]["mile"],
            )
        )
    trip = dict(
        routes=routes,
        now=now,
        names=names,
        demo=demo,
        load=load,
        spacing=spacing,
        departure=departure,
        locations=list(locations),
        hours=hours,
    )
    if roads_only and not demo:
        return trip
    try:
        data = {} if demo else forecasts(list(locations), hours)
        return score_trip(trip, data)
    except ProviderError as exc:
        return dict(**trip, ranking=[], best=None, heat=[], weatherError=str(exc))


def score_trip(trip, data):
    """Score a complete weather snapshot without mutating the unscored itinerary."""
    load = trip["load"]
    now = trip["now"]

    def weather(point, stamp):
        if trip["demo"]:
            return synthetic(point, (stamp - now) / 3600)
        return at(data[point], stamp)

    routes = []
    for route in trip["routes"]:
        points = []
        for p in route["points"]:
            values = weather(p["coord"], p["eta"])
            points.append(dict(**p, weather=values, risk=classify(*values, load)))
        routes.append({**route, "points": points, **summarize(points)})
    heat = [
        dict(
            coord=p,
            levels=[classify(*weather(p, now + h * 3600), load) for h in range(49)],
        )
        for p in trip["locations"]
    ]
    ranking = ranked_ids(routes)
    return {
        **trip,
        "routes": routes,
        "heat": heat,
        "ranking": ranking,
        "best": ranking[0] if ranking else None,
    }
