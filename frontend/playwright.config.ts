import { defineConfig, devices } from "@playwright/test";

// Playwright E2E 配置（label_maps 完整链路回归）
// 使用方式：npx playwright test e2e/share-flow.spec.ts --reporter=list
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "../playwright-report" }],
    ["json", { outputFile: "../playwright-report/results.json" }],
  ],
  outputDir: "../test-results",

  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "on",
    video: "retain-on-failure",
    headless: true,
    // 高德地图域名必须允许
    permissions: ["geolocation"],
    locale: "zh-CN",
    launchOptions: {
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-sandbox",
        "--disable-web-security",
      ],
    },
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],

  // 前端 dev server 已在本机 5173 启动；后端 8005 也已启动，无需再起
});
