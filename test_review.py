"""Assessment regression cases for provider contracts and decision boundaries."""

import unittest
from unittest.mock import patch
from datetime import datetime
from zoneinfo import ZoneInfo
import server
from django.core.cache import cache
from django.test import Client
from providers import parse_forecasts, at, locate
from risk import classify, ranked_ids


class ReviewTests(unittest.TestCase):
    def setUp(self):
        cache.clear()

    def test_liquid_rain(self):
        for rain, showers, expected in [
            (0.01, 0.55, 3),
            (0.07, 0.03, 1),
            (0.2, 0.05, 2),
            (0.6, 0.4, 3),
            (0.8, 0.21, 4),
        ]:
            row = dict(
                hourly=dict(
                    time=[0],
                    wind_speed_10m=[0],
                    rain=[rain],
                    showers=[showers],
                    snowfall=[0],
                )
            )
            values = at(parse_forecasts(row, [(1, 1)])[(1, 1)], 0)
            self.assertEqual(classify(*values, 0), expected)

    @patch("providers.fetch")
    def test_city_ambiguity(self, fetch):
        fetch.return_value = {
            "results": [
                dict(
                    name="Springfield",
                    admin1=region,
                    latitude=i,
                    longitude=1,
                    country_code="US",
                )
                for i, region in enumerate(["Missouri", "Illinois"])
            ]
        }
        with self.assertRaisesRegex(ValueError, "state"):
            locate("Springfield")
        self.assertEqual(locate("Springfield, IL")[1], "Springfield, Illinois")

    def test_elapsed_time_over_dst_and_midnight(self):
        zone = ZoneInfo("America/Chicago")
        for start, end in [
            ("2026-03-08T01:30", "2026-03-08T03:30"),
            ("2026-11-01T01:30", "2026-11-01T01:30"),
            ("2026-12-31T23:30", "2027-01-01T00:30"),
        ]:
            ts = int(datetime.fromisoformat(start).replace(tzinfo=zone).timestamp())
            with patch("planner.time", return_value=ts):
                from planner import plan

                data = plan("", "", ts, 0, 25, True)
            stamp = data["routes"][0]["points"][0]["eta"] + 3600
            self.assertEqual(datetime.fromtimestamp(stamp, zone).isoformat()[:16], end)

    def test_exact_tie_keeps_provider_order(self):
        route = dict(peak=0, exposure=[1, 0, 0, 0, 0], average=0, seconds=42)
        self.assertEqual(ranked_ids([dict(route, id=2), dict(route, id=1)]), [2, 1])

    @patch("upstream.requests.get")
    def test_quota_is_not_retried_or_reported_as_invalid_input(self, get):
        get.return_value.status_code = 429
        get.return_value.text = "Request limit"
        response = Client(HTTP_HOST="localhost").get("/api/cities", {"q": "Seattle"})
        self.assertEqual(response.status_code, 429)
        self.assertEqual(get.call_count, 1)

    @patch("upstream.requests.get")
    def test_transient_failure_recovers_once(self, get):
        from unittest.mock import Mock
        from upstream import fetch

        good = Mock(status_code=200)
        good.json.return_value = {"results": []}
        get.side_effect = [Mock(status_code=503, headers={}), good]
        self.assertEqual(fetch("example", {}, "City search", 0), {"results": []})
        self.assertEqual(get.call_count, 2)

    @patch("upstream.requests.get")
    def test_concurrent_requests_share_one_call(self, get):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        import time
        from upstream import fetch

        barrier = Barrier(6)

        def read(_):
            barrier.wait(timeout=5)
            return fetch("example", {}, "Forecast", 0)

        def delayed(*args, **kwargs):
            from unittest.mock import Mock

            time.sleep(0.2)
            response = Mock(status_code=200)
            response.json.return_value = {"ok": True}
            return response

        get.side_effect = delayed
        with ThreadPoolExecutor(6) as pool:
            self.assertEqual(list(pool.map(read, range(6))), [{"ok": True}] * 6)
        self.assertEqual(get.call_count, 1)

    @patch("providers.road")
    def test_out_and_back_and_duplicate_filtered(self, road):
        from providers import alternatives

        def path(seq):
            return dict(
                distance=(len(seq) - 1) * 2000,
                legs=[dict(annotation=dict(distance=[2000] * (len(seq) - 1)))],
                geometry=dict(coordinates=[[v, 0] for v in seq]),
            )

        main = path([1, 2, 3, 4, 5])
        loop = path([1, 2, 7, 2, 3, 4, 5])
        other = path([1, 6, 3, 4, 5])
        road.side_effect = [[main, main, loop, other], [], [], [], [], []]
        self.assertEqual(alternatives([1, 0], [5, 0]), [main, other])

    def test_missing_showers_fail_closed(self):
        row = dict(hourly=dict(time=[0], wind_speed_10m=[10], rain=[0], snowfall=[0]))
        with self.assertRaises(ValueError):
            parse_forecasts(row, [(1, 2)])

    @patch("planner.forecasts")
    @patch("planner.alternatives")
    def test_new_trip_survives_forecast_quota(self, roads, forecast):
        from upstream import ProviderError
        from planner import plan
        from time import time
        from pathlib import Path
        import json

        roads.return_value = json.loads(Path("example.json").read_text())
        forecast.side_effect = ProviderError("Forecast limit reached.", 429)
        trip = plan("New York, NY", "Newark, NJ", int(time()) + 60, 32000, 25)
        self.assertEqual(trip["names"], ["New York, New York", "Newark, New Jersey"])
        self.assertIsNone(trip["best"])
        self.assertFalse(trip["heat"])
        self.assertTrue(trip["weatherError"])
        for route in trip["routes"]:
            self.assertNotIn("peak", route)
            self.assertTrue(
                all("risk" not in p and "eta" in p for p in route["points"])
            )
