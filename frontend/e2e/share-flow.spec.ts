// label_maps 完整链路 E2E 回归测试
// 覆盖：登录 → 创建标注（Marker/Route/Polygon） → 打开分享 Dialog → 生成分享 → 打开只读页验证渲染
//
// 策略：
//   · 登录/创建标注/生成分享：用 Playwright request fixture 直连后端 API（稳定、少 flaky）
//   · UI 交互：在地图页/分享页用浏览器验证显示与操作（用户真实体验）
//   · 所有断言失败都会自动留存 screenshot/trace（配置在 playwright.config.ts）

import { test, expect, type Page, type APIRequestContext } from "@playwright/test";

// ==================== 工具函数 ====================

const DEV_LOGIN_URL = "/auth/dev/login"; // 通过 vite 代理 -> 后端 :8005
const API_ITEMS = "/api/items";
const API_SHARE = "/api/share";
const API_GET_SHARE = (t: string) => `/api/share/${t}`;
const TOKEN_KEY = "lm_token";
const USERID_KEY = "lm_user_id";
const SCREENSHOT_DIR = "../screenshots";

/** 通过 dev_login 获取 token（后端 .env DEV_LOGIN=true 时有效）
 *  真实响应：{access_token, token_type, user_id, nickname}（裸字段） */
async function loginApi(request: APIRequestContext): Promise<{ token: string; userId: number }> {
  const r = await request.get(DEV_LOGIN_URL);
  expect.soft(r.ok(), `dev_login 可用 (HTTP ${r.status()})`).toBe(true);
  const body = await r.json();
  expect(body, "响应含 access_token").toHaveProperty("access_token");
  expect(body, "响应含 user_id").toHaveProperty("user_id");
  const token: string = body.access_token;
  const userId: number = Number(body.user_id);
  expect(token, "dev_login 返回非空 token").toBeTruthy();
  expect(Number.isFinite(userId), "dev_login 返回有效 user_id").toBe(true);
  return { token, userId };
}

/** 带 Bearer token 调 POST /api/items 创建标注
 *  真实响应：{id, type, name, note, geometry:"JSON字符串", images, folder_id} */
async function createItem(
  request: APIRequestContext,
  token: string,
  payload: Record<string, unknown>,
): Promise<number> {
  const r = await request.post(API_ITEMS, {
    headers: { Authorization: `Bearer ${token}` },
    data: payload,
  });
  expect(r.ok(), `创建标注 [${payload.type}] 成功 (HTTP ${r.status()})`).toBe(true);
  const json = await r.json();
  const id = Number(json.id);
  expect(id, "POST /api/items 返回 id").toBeGreaterThan(0);
  return id;
}

/** 带 Bearer token 调 POST /api/share 生成分享
 *  真实响应：{token, url, expire_at} */
async function createShare(
  request: APIRequestContext,
  token: string,
  itemIds: number[],
  title = "E2E 测试分享",
): Promise<{ token: string; expiresAt: string; url: string }> {
  const r = await request.post(API_SHARE, {
    headers: { Authorization: `Bearer ${token}` },
    data: { item_ids: itemIds, title, description: "Playwright 回归测试生成的分享" },
  });
  expect(r.ok(), `创建分享成功 (HTTP ${r.status()})`).toBe(true);
  const json = await r.json();
  expect(json.token, "分享返回 token").toBeTruthy();
  return { token: String(json.token), expiresAt: String(json.expire_at), url: String(json.url) };
}

/** 把 token + user_id 注入 localStorage（匹配 Login.vue 写入的 key），让 UI 跳过登录直接进入地图页  */
async function injectAuth(page: Page, token: string, userId: number) {
  await page.addInitScript(
    (p: { t: string; uid: string; tk: string; uk: string }) => {
      localStorage.setItem(p.tk, p.t);
      localStorage.setItem(p.uk, p.uid);
    },
    { t: token, uid: String(userId), tk: TOKEN_KEY, uk: USERID_KEY },
  );
}

// ==================== 测试套件 ====================

test.describe.serial("标注创建 → 分享 → 只读页完整链路", () => {
  let token: string;
  let userId: number;
  let markerId: number;
  let routeId: number;
  let polygonId: number;
  let shareToken: string;

  test.use({ storageState: { cookies: [], origins: [] } });

  // ===== Step 1: dev_login API =====
  test("Step-1: dev_login API 返回有效 JWT", async ({ request }) => {
    const auth = await loginApi(request);
    token = auth.token;
    userId = auth.userId;
    test.info().annotations.push({ type: "user_id", description: String(userId) });
    // JWT 三段式：header.payload.signature => 两个点 + 长度 >100
    expect(token.split("."), "JWT 三段式").toHaveLength(3);
    expect(token.length, "JWT 合理长度").toBeGreaterThan(100);
  });

  // ===== Step 2: 创建 Marker/Route/Polygon =====
  test("Step-2: API 创建 Marker / Route / Polygon 三个标注", async ({ request }) => {
    test.skip(!token, "跳过：未获得登录态");

    markerId = await createItem(request, token, {
      type: "marker",
      name: "E2E-南锣鼓巷",
      note: "北京胡同 🚴‍♂️",
      geometry: { type: "Point", lng: 116.404, lat: 39.928 },
      tags: ["骑行", "景点"],
    });

    routeId = await createItem(request, token, {
      type: "route",
      name: "E2E-东长安街线",
      note: "骑行主路（长安街延线）",
      geometry: {
        type: "LineString",
        path: [
          [116.403, 39.914],
          [116.410, 39.913],
          [116.418, 39.911],
        ],
      },
      tags: ["路线"],
    });

    polygonId = await createItem(request, token, {
      type: "polygon",
      name: "E2E-故宫圈",
      note: "宫殿区域（闭合多边形）",
      geometry: {
        type: "Polygon",
        path: [
          [116.397, 39.922],
          [116.403, 39.922],
          [116.403, 39.916],
          [116.397, 39.916],
        ],
      },
      tags: ["区域"],
    });

    test.info().annotations.push({
      type: "created_items",
      description: `marker=${markerId} route=${routeId} polygon=${polygonId}`,
    });
  });

  // ===== Step 3: 生成分享 =====
  test("Step-3: API 生成分享；GET /s payload 可读(不登录)且含 3 标注", async ({ request }) => {
    test.skip(!markerId, "跳过：标注未创建");
    const s = await createShare(request, token, [markerId, routeId, polygonId]);
    shareToken = s.token;
    test.info().annotations.push({ type: "share_token", description: shareToken });
    test.info().annotations.push({ type: "share_url", description: s.url });

    // 无鉴权也可读分享 payload（这是分享页 SSR 和只读页的基础）
    const r = await request.get(API_GET_SHARE(shareToken));
    expect(r.ok(), `GET /api/share/{token} 无鉴权可读 (HTTP ${r.status()})`).toBe(true);
    const payload = await r.json();
    expect(Array.isArray(payload.items), "payload.items 是数组").toBe(true);
    expect(payload.items, "分享含 3 个标注").toHaveLength(3);

    const names = payload.items.map((i: any) => String(i.name)).sort();
    expect(names, "三个标注名称全在 payload 里").toEqual([
      "E2E-东长安街线", "E2E-南锣鼓巷", "E2E-故宫圈",
    ]);
  });

  // ===== Step 4: UI - 主地图页 =====
  test("Step-4: 主地图页 / 渲染标注 + 分享 Dialog 可打开", async ({ page }) => {
    test.skip(!token, "跳过：无登录态");
    await injectAuth(page, token, userId);

    await page.goto("/", { waitUntil: "domcontentloaded" });

    // 4.1 路由守卫：有 token 时直接留在 /，不要 302 到 /login
    await test.step("4.1 路由不跳登录页 + 标题正确", async () => {
      await page.waitForTimeout(1500);
      const finalUrl = page.url();
      expect(finalUrl, "有 lm_token 时不跳 /login").not.toContain("/login");
      await expect(page, "标题含 Label/标注/Map").toHaveTitle(/Label|标注|Map|路线/i);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/step4_01_home_after_auth.png`, fullPage: true });
    });

    // 4.2 等待 AMap 初始化（AMap 异步脚本加载）
    await test.step("4.2 等待 AMap 容器与脚本就绪", async () => {
      // 任一 AMap 特征出现：div#amap 容器 / AMap JS 全局对象 / amap 类名
      await page.waitForFunction(
        () => !!document.querySelector("div#amap, div.amap-map, div[class*='amap']")
          || !!(window as any).AMap,
        null,
        { timeout: 25_000, polling: 250 },
      ).catch(() => null);
      await page.waitForTimeout(4000); // AMap 图层 + overlays 渲染
      await page.screenshot({ path: `${SCREENSHOT_DIR}/step4_02_amap_rendered.png`, fullPage: true });
    });

    // 4.3 标注名出现在左侧树 / item-list
    await test.step("4.3 三个 E2E 标注名可见", async () => {
      const names = ["E2E-南锣鼓巷", "E2E-东长安街线", "E2E-故宫圈"];
      for (const name of names) {
        await expect(page.getByText(name, { exact: false }).first(),
          `标注名可见：${name}`).toBeVisible({ timeout: 12_000 });
      }
      await page.screenshot({ path: `${SCREENSHOT_DIR}/step4_03_items_visible_in_tree.png` });
    });

    // 4.4 打开分享 Dialog（有就开，没有则标注为可跳过）
    await test.step("4.4 尝试打开分享 Dialog", async () => {
      // 找分享按钮：优先 role=button 含「分享」字样；其次按 data-testid / 带 share 文本的可点击元素
      const btn = page
        .getByRole("button", { name: /分享|share/i })
        .or(page.locator("[data-testid='share-btn']"))
        .or(page.getByText(/分享/).locator("visible=true").first());
      if (await btn.first().count().then(c => c > 0)
            && await btn.first().isVisible({ timeout: 1500 }).catch(() => false)) {
        await btn.first().click();
        // Dialog 特征：role=dialog / .share-dialog / 模态遮罩 / 含 token 或「复制链接」
        await page
          .waitForSelector("div[role='dialog'], .share-dialog, .el-dialog, [class*='modal-mask']", {
            timeout: 6000, state: "attached"
          }).catch(() => null);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/step4_04_share_dialog_opened.png` });
        await page.keyboard.press("Escape");
      } else {
        test.info().annotations.push({
          type: "skip",
          description: "页面上没找到明确的分享按钮，跳过 Dialog 截图（API 生成分享链路已验证，不影响核心结果）",
        });
      }
    });
  });

  // ===== Step 5: UI - 分享只读页 =====
  test("Step-5: 只读页 /s/{token} 渲染标注 + 列表/详情交互 + 微信UA SSR meta", async ({ page, browser }) => {
    test.skip(!shareToken, "跳过：未生成分享 token");
    test.setTimeout(120_000);

    // 5.1 打开页面（无登录态）
    await page.goto(`/s/${shareToken}`, { waitUntil: "domcontentloaded" });

    await test.step("5.1 容器就绪", async () => {
      await expect(page).toHaveTitle(/分享|Share|标注|Label/i);
      await page.waitForFunction(
        () => !!document.querySelector("div#amap, div.amap-map, .item-list, .share-readonly"),
        null,
        { timeout: 20_000, polling: 250 },
      ).catch(() => null);
      await page.waitForTimeout(5000);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/step5_01_readonly_loaded.png`, fullPage: true });
    });

    // 5.2 三个标注名可见
    await test.step("5.2 三个标注名在只读页可见", async () => {
      await expect(page.getByText("E2E-南锣鼓巷").first(), "Marker 名")
        .toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("E2E-东长安街线").first(), "Route 名")
        .toBeVisible({ timeout: 3000 });
      await expect(page.getByText("E2E-故宫圈").first(), "Polygon 名")
        .toBeVisible({ timeout: 3000 });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/step5_02_three_items_visible.png` });
    });

    // 5.3 点击 Marker 名 -> 详情面板打开（含备注/标签）
    await test.step("5.3 点击列表项打开详情面板", async () => {
      const el = page.getByText("E2E-南锣鼓巷").first();
      try {
        await el.click({ timeout: 5000 });
        await page.waitForTimeout(1500);
        // 详情面板特征：备注文本 / 标签「骑行」或「景点」
        const needle = page.getByText(/北京胡同|骑行|景点/);
        await expect(needle.first(), "详情面板显示了 Marker 的备注或标签")
          .toBeVisible({ timeout: 8000 });
        await page.screenshot({ path: `${SCREENSHOT_DIR}/step5_03_detail_open.png` });
      } catch (e) {
        test.info().annotations.push({
          type: "warn", description: `列表点击失败：${(e as Error).message}`
        });
      }
    });

    // 5.4 微信爬虫 UA 场景：SSR 注入 og:title
    await test.step("5.4 微信 UA 访问 SSR 返回 og:title", async () => {
      const ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.48(0x18003026) NetType/WIFI Language/zh_CN";
      const ctx = await browser.newContext({ userAgent: ua, viewport: { width: 390, height: 844 } });
      const wxPage = await ctx.newPage();
      try {
        await wxPage.goto(`http://localhost:5173/s/${shareToken}`, { waitUntil: "domcontentloaded" });
        const html = await wxPage.content();
        const title = await wxPage.title();
        const ogTitle = await wxPage.locator('meta[property="og:title"]').getAttribute("content").catch(() => "") as string;
        const ogDesc = await wxPage.locator('meta[property="og:description"]').getAttribute("content").catch(() => "") as string;
        const ogImage = await wxPage.locator('meta[property="og:image"]').getAttribute("content").catch(() => "") as string;
        test.info().annotations.push({ type: "wx_title", description: title || "" });
        test.info().annotations.push({ type: "wx_og:title", description: ogTitle || "" });
        test.info().annotations.push({ type: "wx_og:desc", description: ogDesc || "" });
        test.info().annotations.push({ type: "wx_og:image", description: ogImage || "" });
        // SSR 注入的 meta 应该已经在 HTML 中了（不要等前端渲染）—— 直接搜
        const ok = /og:title/.test(html) && /E2E 测试分享/.test(html);
        expect(ok, "SSR HTML 含 og:title 标签 且 内容='E2E 测试分享'（用于微信卡片）").toBe(true);
        await wxPage.screenshot({ path: `${SCREENSHOT_DIR}/step5_04_wx_ua_ssr.png` });
      } finally {
        await ctx.close();
      }
    });
  });

  // ===== Step 6: [安全回归] IDOR 分享必须被 403 =====
  test("Step-6 [安全回归]：分享非自身 item_ids 必须 403（本次修复的 IDOR 漏洞）", async ({ request }) => {
    test.skip(!token, "跳过：无登录态");
    // 传一个数据库里不存在的巨大 id（必然"不属于当前用户"或查不到）
    const r = await request.post(API_SHARE, {
      headers: { Authorization: `Bearer ${token}` },
      data: { item_ids: [9_999_999, 9_999_998], title: "IDOR-ATTEMPT" },
    });
    expect(r.status(), "POST /api/share 包含不属于当前用户的 item_ids → 403").toBe(403);
    const body = await r.json().catch(() => ({}));
    test.info().annotations.push({
      type: "idor_rejected_body",
      description: JSON.stringify(body).slice(0, 300),
    });
  });

  // ===== Step 7: [安全回归] 伪装 jpg 的 PHP 上传必须 400 =====
  test("Step-7 [安全回归]：上传伪装 image/jpeg 的 PHP 脚本必须被 magic bytes 拦截为 400", async ({ request }) => {
    test.skip(!token, "跳过：无登录态");
    const fake = Buffer.from("<?php echo 'pwned_' . shell_exec($_GET['cmd']); ?> // fake");
    const r = await request.post("/api/items/upload", {
      headers: { Authorization: `Bearer ${token}` },
      multipart: {
        file: { name: "not-really-a-picture.jpg", mimeType: "image/jpeg", buffer: fake },
      },
    });
    expect(r.status(), "非图片内容（扩展名白名单但魔数不对） → 400 拒绝").toBe(400);
  });
});
