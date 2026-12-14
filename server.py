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


@require_GET
def compare(request):
    q = request.GET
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
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=422)
    except Exception:
        logging.exception("Planning failed")
        return JsonResponse(
            {"error": "Unable to read provider data. Please retry."}, status=502
        )


urlpatterns = [
    path("api/plan", compare),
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
