const { test, expect } = require("@playwright/test");
for (const width of [1440, 390]) {
  test("compare and scrub " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator(".card")).toHaveCount(3);
    await expect(page.locator(".card strong")).toHaveCount(1);
    if (process.env.PREVIEW) {
      await page.waitForTimeout(2500);
      await page.screenshot({ path: "../work/start" + width + ".png" });
    }
    await page.locator(".card").first().click();
    await expect(page.locator(".card").first()).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.locator("summary").last().click();
    await page.locator(".point").first().click();
    await expect(page.locator(".leaflet-popup")).toBeVisible();
    await page.getByLabel("Forecast hour").press("End");
    await expect(page.locator(".time")).toContainText("+48h");
    await page.getByText("Heatmap on").click();
    await expect(page.locator(".wash")).toBeHidden();
    await expect(
      page.evaluate(() => document.documentElement.scrollWidth),
    ).resolves.toBe(width);
    expect(errors).toEqual([]);
    if (process.env.PREVIEW)
      await page.screenshot({ path: "../work/" + width + ".png" });
  });
}
test("live trip", async ({ page }) => {
  test.skip(!process.env.LIVE, "Uses public providers");
  test.setTimeout(130000);
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (["/v1/forecast", "/api/score", "/api/plan"].includes(url.pathname))
      console.log(url.pathname, response.status());
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".card")).toHaveCount(3);
  await page.getByText("Compare live routes").click();
  await expect(page.getByText("Compare live routes")).toBeEnabled({
    timeout: 120000,
  });
  expect(
    await page.locator(".badge").innerText(),
    await page
      .getByRole("alert")
      .allInnerTexts()
      .then((messages) => messages.join(" ")),
  ).toContain("Live trip");
  await expect(page.locator(".card")).toHaveCount(3);
  await page.waitForTimeout(1500);
  if (process.env.PREVIEW) await page.screenshot({ path: "../work/live.png" });
});
test("review a recommendation and undo a draft on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".card").first()).toContainText("Recommended");
  await expect(page.locator(".why")).toContainText("Lower average");
  await page.getByRole("button", { name: "Swap cities" }).click();
  await expect(page.getByLabel("origin")).toHaveValue("Detroit, MI");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByLabel("origin")).toHaveValue("Chicago, IL");
  await page.getByLabel("destination").fill("Chicago, IL");
  await page.getByText("Compare live routes").click();
  await expect(page.getByRole("alert")).toContainText("different cities");
  await page.getByLabel("destination").fill("Detroit, MI");
  await page.getByText("+3h", { exact: true }).click();
  await expect(page.locator(".pending")).toBeVisible();
  await page.getByText("Undo", { exact: true }).click();
  await page.locator("nav").getByText("Routes").click();
  await expect(page.locator(".card").first()).toBeInViewport();
  await page.locator(".card").nth(1).click();
  await page.locator(".inspect").click();
  await expect(page.locator(".point").first()).toBeInViewport();
  await page.locator("nav").getByText("Map").click();
  await page.locator(".ticks").getByText("24h").click();
  await expect(page.getByLabel("Forecast hour")).toHaveValue("24");
  await page.locator("nav").getByText("Plan").click();
  await expect(page.getByLabel("origin")).toBeInViewport();
});
test("forecast failure preserves the labeled sample", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".card")).toHaveCount(3);
  await page.route("**/api/plan?*", (route) =>
    route.fulfill({ status: 422, json: { error: "Forecast unavailable." } }),
  );
  await page.getByText("Compare live routes").click();
  await expect(page.getByRole("alert")).toContainText(
    "Previous results remain visible",
  );
  await expect(page.locator(".badge")).toContainText("Simulated weather");
  await expect(page.locator(".card")).toHaveCount(3);
  await expect(page.getByText("Compare live routes")).toBeEnabled();
});
test("expand the map, recover missing tiles and switch layers", async ({
  page,
}) => {
  let offline = true;
  await page.route("https://basemap.nationalmap.gov/**", (route) =>
    offline
      ? route.abort()
      : route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"></svg>',
        }),
  );
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".tileWarning")).toBeVisible();
  offline = false;
  await page.getByText("Retry", { exact: true }).click();
  await expect(page.locator(".leaflet-tile-loaded").first()).toBeVisible();
  await expect(page.locator(".tileWarning")).toHaveCount(0);
  await page.getByLabel("Full map", { exact: true }).click();
  await expect(page.locator("main")).toHaveCSS("position", "fixed");
  await page.getByRole("button", { name: "Aerial" }).click();
  await expect(page.locator(".leaflet-tile-loaded").first()).toHaveAttribute(
    "src",
    /USGSImageryOnly/,
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("main")).toHaveCSS("position", "relative");
});
test("scrubbing all 49 hours reuses gradients and keeps ETA results stable", async ({
  page,
}) => {
  let plans = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/plan?")) plans++;
  });
  await page.addInitScript(() => {
    window.gradientCount = 0;
    const original = CanvasRenderingContext2D.prototype.createRadialGradient;
    CanvasRenderingContext2D.prototype.createRadialGradient = function (
      ...args
    ) {
      window.gradientCount++;
      return original.apply(this, args);
    };
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const cards = page.locator(".card");
  await expect(cards).toHaveCount(3);
  const before = await cards.allTextContents();
  const counts = await page.evaluate(async () => {
    const slider = document.querySelector("input[type=range]");
    const canvas = document.querySelector(".wash");
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set;
    const frame = () =>
      new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    await frame();
    const initial = canvas.toDataURL();
    const start = window.gradientCount;
    for (let h = 1; h <= 48; h++) {
      set.call(slider, String(h));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      await frame();
    }
    await frame();
    await frame();
    return {
      created: window.gradientCount - start,
      changed: initial !== canvas.toDataURL(),
    };
  });
  expect(counts.changed).toBe(true);
  expect(await cards.allTextContents()).toEqual(before);
  expect(plans).toBe(1);
  expect(counts.created).toBe(0);
});

test("short routes remain labeled, thresholds read correctly and blocked trips have no winner", async ({
  page,
}) => {
  await page.route("**/api/plan?*", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.ranking = [];
    data.best = null;
    for (const r of data.routes) {
      r.points = [r.points[0], r.points.at(-1)];
      r.points[0].weather = [54.997, 0, 0];
      r.points[0].risk = 3;
      r.points[1].risk = 4;
      r.peak = 4;
    }
    await route.fulfill({ response, json: data });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".routePin")).toHaveCount(3);
  await expect(page.getByRole("alert")).toContainText(
    "No Travel on every route",
  );
  await expect(page.locator(".card strong")).toHaveCount(0);
  await page.locator(".inspect").click();
  await expect(page.locator(".point").first()).toContainText("＜55 mph");
});

for (const width of [390, 1440]) {
  test("city search and state drilldown " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const origin = page.getByLabel("origin", { exact: true });
    await origin.fill("ne");
    await expect(
      page.getByRole("option", { name: "New York, New York" }),
    ).toBeVisible();
    await expect(
      page.getByRole("option", { name: /New Jersey See cities/ }),
    ).toBeVisible();
    await origin.press("ArrowDown");
    await origin.press("Enter");
    await expect(origin).toHaveValue("New York, New York");
    const dest = page.getByLabel("destination", { exact: true });
    await dest.fill("ne");
    await page.getByRole("option", { name: /New Jersey See cities/ }).click();
    await page.getByRole("option", { name: "Newark, New Jersey" }).click();
    await expect(dest).toHaveValue("Newark, New Jersey");
    await origin.fill("newyork");
    await expect(
      page.getByRole("option", { name: "New York, New York" }),
    ).toBeVisible();
    await origin.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
  });
}

test("dense corridor frame times and hazard overlap", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/plan?*", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    // Simulate many forecast locations without sending quota-consuming requests.
    data.heat = Array.from({ length: 600 }, (_, i) => ({
      coord: [-87.6 + (i % 100) * 0.045, 41.5 + Math.floor(i / 100) * 0.19],
      levels: Array.from({ length: 49 }, (_, h) => (i + h) % 5),
    }));
    await route.fulfill({ response, json: data });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".card")).toHaveCount(3);
  const times = await page.evaluate(async () => {
    const slider = document.querySelector("input[type=range]");
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set;
    const frame = () =>
      new Promise((resolve) => requestAnimationFrame(resolve));
    const deltas = [];
    let last = await frame();
    for (let i = 1; i <= 48; i++) {
      set.call(slider, String(i));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      const t = await frame();
      deltas.push(t - last);
      last = t;
    }
    return deltas.sort((a, b) => a - b);
  });
  console.log("600 locations / frame interval ms", {
    median: times[23],
    p95: times[45],
  });
  await expect(page.locator(".time")).toContainText("+48h");
});

test("live roads with controlled weather, cache reuse and quota refusal", async ({
  page,
}) => {
  test.skip(!process.env.ROADS, "Uses public routing");
  test.setTimeout(150000);
  let calls = 0,
    limited = false;
  await page.route("https://api.open-meteo.com/v1/forecast?*", (route) => {
    calls++;
    if (limited) return route.fulfill({ status: 429, json: { error: true } });
    const params = new URL(route.request().url()).searchParams;
    const n = Number(params.get("forecast_hours")) + 2;
    const start = Math.floor(Date.now() / 3600000) * 3600 - 7200;
    const rows = params
      .get("latitude")
      .split(",")
      .map((_, i) => ({
        location_id: i || undefined,
        hourly_units: {
          wind_speed_10m: "mp/h",
          rain: "inch",
          showers: "inch",
          snowfall: "inch",
        },
        hourly: {
          time: Array.from({ length: n }, (_, j) => start + 3600 * j),
          wind_speed_10m: Array(n).fill(12),
          rain: Array(n).fill(0),
          showers: Array(n).fill(0),
          snowfall: Array(n).fill(0),
        },
      }));
    return route.fulfill({
      json: rows.length === 1 ? rows[0] : rows.reverse(),
    });
  });
  const compare = page.getByText("Compare live routes");
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".card")).toHaveCount(3);
  await compare.click();
  await expect(page.locator(".badge")).toContainText("Live trip", {
    timeout: 90000,
  });
  const first = calls;
  expect(first).toBeGreaterThan(0);
  await compare.click();
  await expect(compare).toBeEnabled();
  expect(calls).toBe(first);
  limited = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".card")).toHaveCount(3);
  await compare.click();
  await expect(page.getByRole("alert")).toContainText("request limit reached");
  await expect(page.locator(".badge")).toContainText("Roads only");
  await expect(page.locator("input[type=range]")).toHaveCount(0);
  await expect(page.getByText("Recommended", { exact: true })).toHaveCount(0);
});

for (const failure of ["disconnect", "gateway", "limited", "retry-after"]) {
  test("plan recovery " + failure, async ({ page }) => {
    let calls = 0;
    await page.route("**/api/plan?*", (route) => {
      calls++;
      if (calls > 1) return route.continue();
      if (failure === "disconnect") return route.abort("connectionreset");
      if (failure === "limited")
        return route.fulfill({
          status: 429,
          json: { error: "Limit reached." },
        });
      return route.fulfill({
        status: 503,
        headers: failure === "retry-after" ? { "Retry-After": "60" } : {},
        contentType: "text/html",
        body: "Service unavailable",
      });
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator(".submit")).toBeEnabled();
    if (["limited", "retry-after"].includes(failure)) {
      await expect(page.getByRole("alert")).toContainText(
        failure === "limited" ? "Limit reached" : "try again later",
      );
      expect(calls).toBe(1);
    } else {
      await expect(page.locator(".card")).toHaveCount(3, { timeout: 3500 });
      expect(calls).toBe(2);
    }
  });
}
