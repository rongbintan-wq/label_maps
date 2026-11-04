// label_maps 分享页左侧菜单「收起/展开」回归测试
// 目标页面：/s/{token} 由后端 SSR 渲染（backend/app/controllers/share.py 的 _SHARE_PAGE_TEMPLATE），
//           左侧 280px 固定侧栏（.sidebar）在手机视口会挡住地图。
// 场景：点击「收起」→ 侧栏隐藏、靠左仅留「恢复菜单」条 → 点击恢复 → 侧栏回到原样。
// 策略：复用 dev_login → 创建标注 → 生成分享 的 API 直连链路，再用手机视口做 UI 断言。

import { test, expect, type APIRequestContext } from "@playwright/test";

const DEV_LOGIN_URL = "/auth/dev/login";
const API_ITEMS = "/api/items";
const API_SHARE = "/api/share";
const SCREENSHOT_DIR = "../screenshots";

async function login(request: APIRequestContext): Promise<{ token: string }> {
  const r = await request.get(DEV_LOGIN_URL);
  expect.soft(r.ok(), `dev_login 可用 (HTTP ${r.status()})`).toBe(true);
  const body = await r.json();
  expect(body.access_token, "返回 access_token").toBeTruthy();
  return { token: String(body.access_token) };
}

async function createItem(request: APIRequestContext, token: string, payload: Record<string, unknown>): Promise<number> {
  const r = await request.post(API_ITEMS, {
    headers: { Authorization: `Bearer ${token}` },
    data: payload,
  });
  expect(r.ok(), `创建标注 [${payload.type}] 成功 (HTTP ${r.status()})`).toBe(true);
  const json = await r.json();
  return Number(json.id);
}

async function createShare(request: APIRequestContext, token: string, itemIds: number[]): Promise<string> {
  const r = await request.post(API_SHARE, {
    headers: { Authorization: `Bearer ${token}` },
    data: { item_ids: itemIds, title: "收起菜单回归测试", description: "collapse menu e2e" },
  });
  expect(r.ok(), `生成分享成功 (HTTP ${r.status()})`).toBe(true);
  const json = await r.json();
  expect(json.token, "返回 token").toBeTruthy();
  return String(json.token);
}

// 本机已装系统 Chrome，直接用 channel 免下载 Playwright 内置浏览器
test.use({ channel: "chrome" });

test.describe("分享页左侧菜单收起/展开（SSR）", () => {
  test("手机视口：收起 → 靠左恢复按钮 → 恢复原样", async ({ request, page }) => {
    test.setTimeout(90_000);

    // 手机视口（iPhone 13 尺寸），复现用户「手机 Chrome」场景
    await page.setViewportSize({ width: 390, height: 844 });

    // 1. 准备数据：登录 + 两个标注 + 分享
    const { token } = await login(request);
    const markerId = await createItem(request, token, {
      type: "marker",
      name: "收起测试-标记",
      note: "手机视口回归",
      geometry: { type: "Point", lng: 116.404, lat: 39.928 },
    });
    const routeId = await createItem(request, token, {
      type: "route",
      name: "收起测试-路线",
      geometry: {
        type: "LineString",
        path: [
          [116.403, 39.914],
          [116.418, 39.911],
        ],
      },
    });
    const shareToken = await createShare(request, token, [markerId, routeId]);

    // 2. 打开分享 SSR 页（无登录态）
    await page.goto(`/s/${shareToken}`, { waitUntil: "domcontentloaded" });

    // 3. 展开态：侧栏 + 收起按钮 + 标注项可见，无恢复条
    await expect(page.locator(".sidebar"), "侧栏可见").toBeVisible({ timeout: 25_000 });
    await expect(page.locator("#collapse-btn"), "收起按钮可见").toBeVisible();
    await expect(page.getByText("收起测试-标记").first(), "标注项可见").toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#restore-bar"), "展开态恢复条隐藏").toBeHidden();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/collapse_01_expanded.png` });

    // 4. 点击收起：body 进入 collapsed，侧栏隐藏，靠左恢复条出现
    await page.locator("#collapse-btn").click();
    await expect(page.locator("#body.collapsed"), "body 进入收起态").toBeAttached();
    await expect(page.locator(".sidebar"), "收起后侧栏隐藏").toBeHidden();
    await expect(page.locator("#restore-bar"), "收起后恢复条可见").toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/collapse_02_collapsed.png` });

    // 5. 点击恢复菜单：侧栏回到原样
    await page.locator("#restore-bar").click();
    await expect(page.locator(".sidebar"), "恢复后侧栏可见").toBeVisible();
    await expect(page.locator("#collapse-btn"), "恢复后收起按钮可见").toBeVisible();
    await expect(page.locator("#restore-bar"), "恢复后恢复条隐藏").toBeHidden();
    await expect(page.getByText("收起测试-路线").first(), "恢复后标注项可见").toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/collapse_03_restored.png` });
  });
});
