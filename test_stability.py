"""Provider contracts and regression cases. No network required."""

import unittest
from unittest.mock import patch

import server  # Configure Django before using its cache.
from django.core.cache import cache
from providers import at, forecasts, alternatives
from risk import MILE, classify, sample


def fixture():
    return dict(
        distance=850 * MILE,
        duration=50000,
        geometry=dict(coordinates=[[0, 0], [10, 0]]),
        legs=[dict(annotation=dict(distance=[850 * MILE], duration=[50000]))],
    )


class StabilityTests(unittest.TestCase):
    @patch("upstream.requests.get")
    def test_hourly_limit_message(self, get):
        get.return_value.status_code = 429
        get.return_value.text = "Hourly API request limit exceeded."
        with self.assertRaisesRegex(ValueError, "next hour"):
            forecasts([(1, 2)], 48)

    def setUp(self):
        cache.clear()

    def test_interpolated_thresholds(self):
        for lo, hi, t, level in [
            (0.1, 33.3, 2700, 1),
            (0.4, 69.6, 1800, 2),
            (0.4, 89.6, 1800, 3),
            (0.4, 82.3, 2400, 4),
        ]:
            with self.subTest(level=level):
                values = at({0: (lo, 0, 0), 3600: (hi, 0, 0)}, t)
                self.assertEqual(classify(*values, 0), level)

    def test_just_below(self):
        self.assertEqual(classify(*at({0: (54.9, 0, 0), 3600: (55, 0, 0)}, 3599), 0), 3)

    def test_exact_multiple(self):
        self.assertEqual(len(list(sample(fixture(), 50))), 18)

    def test_zero_edge_duration(self):
        r = fixture()
        r["legs"][0]["annotation"]["duration"] = [0]
        with self.assertRaisesRegex(ValueError, "route"):
            list(sample(r, 50))

    @patch("providers.road", side_effect=[[fixture()], [], [], [], [], []])
    def test_empty_detours_keep_primary(self, road):
        self.assertEqual(len(alternatives([0, 0], [10, 0])), 1)

    @patch("upstream.requests.get")
    def test_recovery_after_truncated_forecast(self, get):
        row = {
            "hourly": dict(
                time=[0], wind_speed_10m=[10], rain=[0], showers=[0], snowfall=[0]
            )
        }
        get.return_value.json.side_effect = [[row], [row, row]]
        points = [(1, 2), (3, 4)]
        with self.assertRaises(ValueError):
            forecasts(points, 48)
        self.assertEqual(len(forecasts(points, 48)), 2)

    @patch("upstream.requests.get")
    def test_out_of_order_locations(self, fetch):
        def row(index):
            return dict(
                location_id=index,
                hourly=dict(
                    time=[0],
                    wind_speed_10m=[10 + index],
                    rain=[0],
                    showers=[0],
                    snowfall=[0],
                ),
            )

        first = row(0)
        del first["location_id"]
        fetch.return_value.json.return_value = [row(1), first]
        self.assertEqual(forecasts([(1, 2), (3, 4)], 48)[(1, 2)][0][0], 10)


class ForecastReuseTests(unittest.TestCase):
    def setUp(self):
        cache.clear()
        self.now = 1800000000
        self.clock = patch("providers.time.time", return_value=self.now)
        self.clock.start()
        self.addCleanup(self.clock.stop)
        self.addCleanup(cache.clear)
        self.counts = []
        self.missing = False

    def response(self, url, params, **kwargs):
        from unittest.mock import Mock

        n = len(params["latitude"].split(","))
        self.counts.append(n)
        hours = params["forecast_hours"]
        hourly = dict(
            time=[self.now + i * 3600 for i in range(hours)],
            wind_speed_10m=[None if self.missing else 45] * hours,
            rain=[0] * hours,
            showers=[0] * hours,
            snowfall=[0] * hours,
        )
        response = Mock(status_code=200)
        response.json.return_value = [
            dict(hourly=hourly, location_id=i) for i in range(n)
        ]
        return response

    @patch("upstream.requests.get")
    def test_overlapping_batches_and_longer_horizon(self, get):
        get.side_effect = self.response
        points = [(x, 40) for x in range(41)]
        forecasts(points[:40], 48)
        forecasts(points[::2], 48)
        forecasts(points[:1], 72)
        forecasts(points[:1], 48)
        self.assertEqual(self.counts, [40, 1, 1])

    @patch("upstream.requests.get")
    def test_missing_hour_is_not_cached(self, get):
        get.side_effect = self.response
        self.missing = True
        with self.assertRaises(ValueError):
            at(forecasts([(0, 0)], 48)[(0, 0)], self.now)
        self.missing = False
        self.assertEqual(at(forecasts([(0, 0)], 48)[(0, 0)], self.now)[0], 45)

    @patch("upstream.requests.get")
    def test_rescore_same_roads_without_refetching(self, get):
        import json
        from pathlib import Path
        from planner import plan

        get.side_effect = self.response
        roads = json.loads(Path(__file__).with_name("example.json").read_text())

        def locate(city):
            return ([0, 0] if city == "Start" else [1, 1], city)

        with patch("planner.time", return_value=self.now), patch(
            "planner.locate", side_effect=locate
        ), patch("planner.alternatives", return_value=roads):
            before = plan("Start", "End", self.now, 30000, 25)
            after = plan("Start", "End", self.now, 30001, 50)
        self.assertIsNotNone(before["best"])
        self.assertIsNone(after["best"])
        self.assertTrue(all(x["levels"] == [4] * 49 for x in after["heat"]))
        self.assertEqual(self.counts, [34])

    @patch("upstream.requests.get")
    def test_cache_expires_and_rechecks_wind(self, get):
        get.side_effect = self.response
        point = (1, 2)
        forecasts([point], 48)
        with patch("providers.time.time", return_value=self.now + 601):
            forecasts([point], 48)
        self.assertEqual(self.counts, [1, 1])
