const { test, expect } = require("@playwright/test");
test.skip(!process.env.CHECK_URL, "Set CHECK_URL to run live provider checks");
// Independent reading of the rubric for the 40,001 lb test load.
function heavyLoadRisk([wind, rain, snow]) {
  expect([wind, rain, snow].every((v) => Number.isFinite(v) && v >= 0)).toBe(
    true,
  );
  if (wind >= 45 || rain > 1 || snow > 3) return 4;
  if (wind >= 35 || rain >= 0.5 || snow >= 2) return 3;
  if (rain >= 0.25 || snow >= 1) return 2;
  if (wind >= 25 || rain >= 0.1 || snow >= 0.5) return 1;
  return 0;
}

for (const [from, to, spacing, width] of [
  ["New York, NY", "Newark, NJ", 10, 390],
  ["Dallas, TX", "Houston, TX", 25, 1440],
  ["Chicago, IL", "Detroit, MI", 50, 1440],
]) {
  test("evaluator " + from + " to " + to, async ({ page }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width, height: 900 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let score;
    page.on("response", (response) => {
      const path = new URL(response.url()).pathname;
      if (["/api/plan", "/api/score", "/v1/forecast"].includes(path))
        console.log(path, response.status());
      if (path === "/api/score" && response.ok()) score = response.json();
    });
    await page.goto(process.env.CHECK_URL, {
      waitUntil: "domcontentloaded",
      timeout: 90000,
    });
    await expect(page.locator(".card")).toHaveCount(3, { timeout: 30000 });
    await page.getByLabel("origin", { exact: true }).fill(from);
    await page.getByLabel("destination", { exact: true }).fill(to);
    await page.getByLabel("destination", { exact: true }).press("Escape");
    await page
      .getByRole("button", { name: spacing + " mi", exact: true })
      .click();
    await page.getByLabel(/Load \(lb\)/).fill("40001");
    await page.getByRole("button", { name: "+3h", exact: true }).click();
    const start = Date.now();
    await page.locator(".submit").click();
    await expect(page.locator(".submit")).toBeEnabled({ timeout: 120000 });
    console.log(
      "elapsed ms",
      Date.now() - start,
      await page.getByRole("alert").allInnerTexts(),
    );
    await expect(page.locator(".badge")).toContainText("Live trip");
    const trip = await score;
    expect(trip.load).toBe(40001);
    expect(trip.spacing).toBe(spacing);
    expect(trip.demo).toBe(false);
    expect(trip.routes.length).toBe(3);
    for (const route of trip.routes) {
      expect(route.points[0].eta).toBe(trip.departure);
      expect(route.points.at(-1).mile).toBe(route.miles);
      const mileage = [0, 0, 0, 0, 0];
      route.points.forEach((point, i) => {
        expect(point.risk).toBe(heavyLoadRisk(point.weather));
        const left = route.points[i - 1] ?? point;
        const right = route.points[i + 1] ?? point;
        expect(point.eta).toBeGreaterThanOrEqual(left.eta);
        mileage[point.risk] += (right.mile - left.mile) / 2;
      });
      mileage.forEach((m, i) => expect(route.exposure[i]).toBeCloseTo(m, 5));
      expect(route.peak).toBe(Math.max(...route.points.map((p) => p.risk)));
      expect(route.average).toBeCloseTo(
        mileage.reduce((sum, m, i) => sum + m * i, 0) / route.miles,
        6,
      );
      expect(route.points.at(-1).eta).toBe(
        trip.departure + Math.round(route.seconds),
      );
      expect(route.exposure.reduce((a, b) => a + b, 0)).toBeCloseTo(
        route.miles,
        5,
      );
      route.points
        .slice(0, -1)
        .forEach((p, i) => expect(p.mile).toBe(i * spacing));
    }
    const eligible = trip.routes
      .filter((r) => r.peak < 4)
      .sort(
        (a, b) =>
          a.exposure[3] - b.exposure[3] ||
          a.exposure[2] - b.exposure[2] ||
          a.average - b.average ||
          a.seconds - b.seconds,
      );
    expect(trip.best).toBe(eligible[0]?.id ?? null);
    expect(trip.heat.length).toBeGreaterThan(0);
    expect(trip.heat.every((p) => p.levels.length === 49)).toBe(true);
    await page.getByLabel("Forecast hour").press("End");
    await expect(page.locator(".time")).toContainText("+48h");
    await expect(page.locator(".leaflet-tile-loaded").first()).toBeVisible();
    expect(errors).toEqual([]);
  });
}
