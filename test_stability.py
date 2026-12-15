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
    @patch("providers.requests.get")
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

    @patch("providers.road", side_effect=[[fixture()], [], [], [], []])
    def test_empty_detours_keep_primary(self, road):
        self.assertEqual(len(alternatives([0, 0], [10, 0])), 1)

    @patch("providers.requests.get")
    def test_recovery_after_truncated_forecast(self, get):
        row = {"hourly": dict(time=[0], wind_speed_10m=[10], rain=[0], snowfall=[0])}
        get.return_value.json.side_effect = [[row], [row, row]]
        points = [(1, 2), (3, 4)]
        with self.assertRaises(ValueError):
            forecasts(points, 48)
        self.assertEqual(len(forecasts(points, 48)), 2)

    @patch("providers.requests.get")
    def test_out_of_order_locations(self, fetch):
        def row(index):
            return dict(
                location_id=index,
                hourly=dict(
                    time=[0], wind_speed_10m=[10 + index], rain=[0], snowfall=[0]
                ),
            )

        first = row(0)
        del first["location_id"]
        fetch.return_value.json.return_value = [row(1), first]
        self.assertEqual(forecasts([(1, 2), (3, 4)], 48)[(1, 2)][0][0], 10)
