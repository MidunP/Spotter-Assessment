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
  test.setTimeout(110000);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".card")).toHaveCount(3);
  await page.getByText("Compare live routes").click();
  await expect(page.locator(".badge")).toContainText("Live trip", {
    timeout: 96000,
  });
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
