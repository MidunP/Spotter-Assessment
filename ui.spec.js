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
