"""Bounded provider retries, caching and process-local request coalescing."""

import hashlib
import time
from concurrent.futures import Future
from threading import Lock
import requests
from django.core.cache import cache


class ProviderError(ValueError):
    """An upstream failure with a user-safe explanation."""

    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


_inflight = {}
_guard = Lock()
_route_lock = Lock()
_last_route = 0


def _pace():
    global _last_route
    with _route_lock:
        time.sleep(max(0, _last_route + 1.1 - time.monotonic()))
        _last_route = time.monotonic()


def _request(url, params, service):
    for attempt in range(2):
        if service == "Routing":
            _pace()
        try:
            response = requests.get(
                url,
                params=params,
                timeout=(3, 9),
                headers={
                    "User-Agent": "HaulCast/1.0 (github.com/MidunP/Spotter-Assessment)"
                },
            )
            if response.status_code == 429:
                message = f"{service} limit reached. Please try later."
                if "hourly api request limit" in response.text.lower():
                    message = f"Hourly {service.lower()} limit reached. Try again next hour or use Sample trip."
                raise ProviderError(message, 429)
            if (
                service == "Routing"
                and response.status_code == 400
                and response.json().get("code") in ("NoRoute", "NoSegment")
            ):
                return {"routes": []}
            if (
                response.status_code in (502, 503, 504)
                and not attempt
                and not response.headers.get("Retry-After")
            ):
                time.sleep(0.35)
                continue
            response.raise_for_status()
            return response.json()
        except requests.RequestException as exc:
            if not attempt and isinstance(
                exc, (requests.ConnectionError, requests.Timeout)
            ):
                time.sleep(0.35)
                continue
            raise ProviderError(
                f"{service} unavailable. Retry shortly or open the sample trip.",
                504 if isinstance(exc, requests.Timeout) else 502,
            ) from exc


def fetch(url, params, service, ttl):
    """Only the leader performs IO. Other clients wait on the same result."""
    key = hashlib.sha256(str((url, params)).encode()).hexdigest()
    with _guard:
        cached = cache.get(key) if ttl else None
        if cached is not None:
            return cached
        leader = key not in _inflight
        future = _inflight.setdefault(key, Future())
    if not leader:
        return future.result()
    try:
        result = _request(url, params, service)
        if ttl:
            cache.set(key, result, ttl)
        future.set_result(result)
        return result
    except Exception as exc:
        future.set_exception(exc)
        raise
    finally:
        with _guard:
            _inflight.pop(key, None)
