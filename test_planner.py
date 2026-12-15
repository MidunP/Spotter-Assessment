import unittest
import time
from unittest.mock import patch
from django.test import Client
import server
from providers import at
from risk import MILE, classify, sample, summarize, recommend


class RiskTests(unittest.TestCase):
    def test_thresholds(self):
        for index, values in enumerate(
            [
                [24.99, 25, 34.99, 35, 44.99, 45, 54.99, 55],
                [0.099, 0.1, 0.249, 0.25, 0.499, 0.50, 1, 1.001],
                [0.499, 0.5, 0.999, 1, 1.999, 2, 3, 3.001],
            ]
        ):
            for value, level in zip(values, [0, 1, 1, 2, 2, 3, 3, 4]):
                with self.subTest(index=index, value=value):
                    weather = [0, 0, 0]
                    weather[index] = value
                    self.assertEqual(classify(*weather, 0), level)

    def test_load(self):
        for wind, load, want in [
            (35, 40000, 2),
            (35, 40001, 3),
            (45, 30000, 3),
            (45, 30001, 4),
            (55, 0, 4),
            (55, 50000, 4),
        ]:
            self.assertEqual(classify(wind, 0, 0, load), want)
        self.assertEqual(classify(40, 1.1, 1, 45000), 4)

    def test_sampling_uses_edge_times_and_partial_tail(self):
        raw = dict(
            distance=25 * MILE,
            duration=500,
            geometry=dict(coordinates=[[0, 0], [1, 0], [4, 0]]),
            legs=[
                dict(
                    annotation=dict(
                        distance=[10 * MILE, 15 * MILE], duration=[200, 300]
                    )
                )
            ],
        )
        samples = list(sample(raw, 10))
        self.assertEqual([round(s[1]) for s in samples], [0, 200, 400, 500])
        self.assertAlmostEqual(samples[2][2][0], 3)
        raw["legs"][0]["annotation"]["duration"] = [350, 150]
        self.assertAlmostEqual(list(sample(raw, 10))[1][1], 350)

    def test_exposure(self):
        summary = summarize(
            [dict(mile=m, risk=r) for m, r in [(0, 0), (25, 2), (30, 3)]]
        )
        self.assertEqual(summary["exposure"], [12.5, 0, 15, 2.5, 0])
        self.assertAlmostEqual(summary["average"], 1.25)

    def test_priority_and_veto(self):
        routes = [
            dict(id=i, peak=peak, exposure=[0, 0, h, s, 0], average=avg, seconds=t)
            for i, (peak, s, h, avg, t) in enumerate(
                [
                    (4, 0, 0, 0, 1),
                    (3, 1, 0, 0.1, 1),
                    (2, 0, 2, 0.1, 1),
                    (2, 0, 1, 1, 1),
                    (2, 0, 1, 0.5, 5),
                    (2, 0, 1, 0.5, 4),
                ]
            )
        ]
        self.assertIsNone(recommend(routes[:1]))
        for i in range(1, len(routes)):
            self.assertEqual(recommend(routes[: i + 1]), i)

    def test_forecast_semantics(self):
        series = {0: (10, 0, 0), 3600: (30, 0.3, 0.4)}
        self.assertEqual(at(series, 900), (15, 0.3, 0.4))
        self.assertEqual(at(series, 3600), (30, 0.3, 0.4))
        with self.assertRaises(ValueError):
            at(series, 3700)


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.params = dict(
            departure=int(time.time()) + 3600, load=32000, spacing=25, demo=1
        )

    def test_demo(self):
        for spacing in [10, 25, 50]:
            data = self.client.get(
                "/api/plan", {**self.params, "spacing": spacing}
            ).json()
            self.assertEqual(len(data["routes"]), 3)
            self.assertTrue(all(len(p["levels"]) == 49 for p in data["heat"]))
            for r in data["routes"]:
                self.assertAlmostEqual(sum(r["exposure"]), r["miles"])
                self.assertEqual(r["points"][1]["mile"], spacing)
                self.assertEqual(
                    r["points"][-1]["eta"], data["departure"] + round(r["seconds"])
                )
            self.assertLess(data["routes"][data["best"]]["peak"], 4)

    def test_invalid(self):
        for key, value in [
            ("load", -1),
            ("departure", 1),
            ("spacing", 20),
            ("load", "NaN"),
        ]:
            self.assertIn(
                self.client.get("/api/plan", {**self.params, key: value}).status_code,
                [400, 422],
            )

    @patch("planner.locate", side_effect=ValueError("Forecast unavailable"))
    def test_no_silent_demo(self, locate):
        response = self.client.get(
            "/api/plan",
            {**self.params, "demo": 0, "origin": "Austin", "destination": "Dallas"},
        )
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("routes", response.json())

    @patch("planner.alternatives")
    @patch("planner.locate", side_effect=[((1, 2), "Start"), ((3, 4), "End")])
    def test_staged_forecast(self, locate, roads):
        import json
        from pathlib import Path

        roads.return_value = json.loads(Path("example.json").read_text())
        trip = self.client.get(
            "/api/plan",
            {
                **self.params,
                "demo": 0,
                "mode": "roads",
                "origin": "Start",
                "destination": "End",
            },
        ).json()
        self.assertIsNone(trip["best"])
        start = trip["now"] // 3600 * 3600
        n = trip["hours"] + 2
        hourly = dict(
            time=[start + i * 3600 for i in range(n)],
            wind_speed_10m=[45] * n,
            rain=[0] * n,
            showers=[0] * n,
            snowfall=[0] * n,
        )
        units = dict(
            wind_speed_10m="mp/h", rain="inch", showers="inch", snowfall="inch"
        )
        rows = [
            dict(point=p, hourly=hourly, hourly_units=units) for p in trip["locations"]
        ]

        def submit(token=trip["token"]):
            return self.client.post(
                "/api/score",
                dict(token=token, rows=rows),
                content_type="application/json",
            )

        result = submit().json()
        self.assertIsNone(result["best"])
        self.assertEqual(result["heat"][0]["levels"], [4] * 49)
        hourly["wind_speed_10m"] = [10] * n
        self.assertIsNotNone(submit().json()["best"])
        self.assertEqual(submit("x" * 32).status_code, 410)
        rows.reverse()
        self.assertEqual(submit().status_code, 422)
        rows.reverse()
        units["rain"] = "mm"
        self.assertEqual(submit().status_code, 422)
        units["rain"] = "inch"
        hourly["rain"][-1] = None
        self.assertEqual(submit().status_code, 422)
        hourly["rain"].pop()
        self.assertEqual(submit().status_code, 422)
