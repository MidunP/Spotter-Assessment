"""Stateless Django JSON service with same-origin compiled React assets."""

import logging
import os
import secrets
from pathlib import Path
from django.conf import settings
from django.core.wsgi import get_wsgi_application
from django.http import JsonResponse, FileResponse
from django.urls import path
from django.views.decorators.http import require_GET
from whitenoise import WhiteNoise
from planner import plan
from providers import cities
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
        return JsonResponse(
            plan(
                q.get("origin", "").strip(),
                q.get("destination", "").strip(),
                departure,
                load,
                spacing,
                q.get("demo") == "1",
            )
        )
    except ProviderError as e:
        return JsonResponse({"error": str(e)}, status=e.status)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=422)
    except Exception:
        logging.exception("Planning failed")
        return JsonResponse(
            {"error": "Unable to read provider data. Please retry."}, status=502
        )


urlpatterns = [
    path("api/plan", compare),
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
