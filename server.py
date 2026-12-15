"""Stateless Django JSON service with same-origin compiled React assets."""

import logging
import json
import os
import secrets
from pathlib import Path
from django.conf import settings
from django.core.wsgi import get_wsgi_application
from django.http import JsonResponse, FileResponse
from django.urls import path
from django.views.decorators.http import require_GET, require_POST
from whitenoise import WhiteNoise
from planner import plan, score_trip
from providers import cities, parse_forecasts, covers
from upstream import ProviderError
from django.core.cache import cache
import time

DIST = Path(__file__).parent / "dist"
settings.configure(
    SECRET_KEY=secrets.token_hex(48),
    ROOT_URLCONF=__name__,
    ALLOWED_HOSTS=os.getenv("ALLOWED_HOSTS", "localhost,127.0.0.1,.onrender.com").split(
        ","
    ),
    MIDDLEWARE=[
        "django.middleware.security.SecurityMiddleware",
        "django.middleware.common.CommonMiddleware",
        "django.middleware.clickjacking.XFrameOptionsMiddleware",
    ],
)


def limited(request, category, maximum):
    """Process-local fixed minute budget. Never trust arbitrary forwarded IP headers."""
    key = f"limit:{category}:{request.META.get('REMOTE_ADDR')}:{int(time.time()//60)}"
    cache.add(key, 0, timeout=65)
    return cache.incr(key) > maximum


@require_GET
def search(request):
    if limited(request, "city", 60):
        return JsonResponse(
            {"error": "City search limit reached. Retry in a minute."}, status=429
        )
    try:
        return JsonResponse(
            {"choices": list(cities(request.GET.get("q", "")[:90]))[:10]}
        )
    except ProviderError as exc:
        return JsonResponse({"error": str(exc)}, status=exc.status)


@require_GET
def compare(request):
    q = request.GET
    if q.get("demo") != "1" and limited(request, "plan", 12):
        return JsonResponse(
            {"error": "Trip request limit reached. Retry in a minute."}, status=429
        )
    try:
        departure, load, spacing = [int(q[k]) for k in ("departure", "load", "spacing")]
    except (ValueError, KeyError):
        return JsonResponse({"error": "Invalid trip parameters."}, status=400)
    try:
        staged = q.get("mode") == "roads" and q.get("demo") != "1"
        trip = plan(
            q.get("origin", "").strip(),
            q.get("destination", "").strip(),
            departure,
            load,
            spacing,
            q.get("demo") == "1",
            roads_only=staged,
        )
        if staged:
            token = secrets.token_urlsafe(24)
            cache.set("itinerary:" + token, trip, 300)
            return JsonResponse(
                dict(**trip, token=token, heat=[], ranking=[], best=None)
            )
        return JsonResponse(trip)
    except ProviderError as e:
        return JsonResponse({"error": str(e)}, status=e.status)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=422)
    except Exception:
        logging.exception("Planning failed")
        return JsonResponse(
            {"error": "Unable to read provider data. Please retry."}, status=502
        )


@require_POST
def score(request):
    """Accept observations for an existing itinerary only. Never cache client weather."""
    if request.content_type != "application/json":
        return JsonResponse({"error": "Expected JSON."}, status=415)
    if limited(request, "score", 24):
        return JsonResponse({"error": "Please retry in a minute."}, status=429)
    try:
        body = json.loads(request.body)
        token = body["token"]
        if not isinstance(token, str) or len(token) != 32:
            raise ValueError
        trip = cache.get("itinerary:" + token)
        if trip is None:
            return JsonResponse({"error": "Trip expired. Compare again."}, status=410)
        rows = body["rows"]
        if not isinstance(rows, list) or len(rows) != len(trip["locations"]):
            raise ValueError
        for point, row in zip(trip["locations"], rows, strict=True):
            if row["point"] != list(point):
                raise ValueError
            if len(row["hourly"]["time"]) > 170:
                raise ValueError
            units = row["hourly_units"]
            if units["wind_speed_10m"] != "mp/h" or any(
                units[k] != "inch" for k in ("rain", "showers", "snowfall")
            ):
                raise ValueError
        data = parse_forecasts(
            [{"hourly": r["hourly"]} for r in rows], trip["locations"]
        )
        first = trip["now"] // 3600 * 3600
        if not all(
            covers(series, first, trip["hours"] + 1) for series in data.values()
        ):
            raise ValueError
        result = score_trip(trip, data)
        return JsonResponse(result)
    except (
        ProviderError,
        ValueError,
        KeyError,
        TypeError,
        OverflowError,
        AttributeError,
        RecursionError,
    ):
        return JsonResponse(
            {"error": "Incomplete or invalid hourly weather. Please retry."}, status=422
        )


urlpatterns = [
    path("api/plan", compare),
    path("api/score", score),
    path("api/cities", search),
    path("health", lambda r: JsonResponse({"ok": True})),
    path("", lambda r: FileResponse((DIST / "index.html").open("rb"))),
]
application = WhiteNoise(get_wsgi_application(), root=DIST)

if __name__ == "__main__":
    from waitress import serve

    serve(
        application,
        host=os.getenv("HOST", "127.0.0.1"),
        port=int(os.getenv("PORT", "8123")),
    )
