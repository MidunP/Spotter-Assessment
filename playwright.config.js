const { defineConfig } = require("@playwright/test");
module.exports = defineConfig({
  use: {
    baseURL: "http://127.0.0.1:18927",
    channel: process.env.BROWSER_CHANNEL || "chromium",
  },
  webServer: {
    env: { PORT: "18927" },
    command: "python server.py",
    url: "http://127.0.0.1:18927/health",
    reuseExistingServer: true,
  },
});
