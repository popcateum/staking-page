import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  fullyParallel: true,
  use: {
    baseURL: "http://127.0.0.1:4179",
    locale: "ko-KR",
    viewport: { width: 1440, height: 1150 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev -- --port 4179",
    url: "http://127.0.0.1:4179",
    reuseExistingServer: !process.env.CI,
  },
});
