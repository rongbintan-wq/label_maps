// 批量操作 前端 E2E（侧边栏交互，不依赖高德地图加载）
// 验证：批量开关 / 勾选视觉 / 删除确认弹窗 + toast / 移动到分组 / 移动到坐标
// 后端已在 8005 就绪，前端 dev server 在 5173。
const { chromium } = require("playwright");

const BASE = "http://localhost:5173";
const API = "http://127.0.0.1:8005";

let pass = 0,
  fail = 0;
function check(name, cond, extra = "") {
  if (cond) {
    pass++;
    console.log(`  [PASS] ${name} ${extra}`);
  } else {
    fail++;
    console.log(`  [FAIL] ${name} ${extra}`);
  }
}

async function api(path, method, token, body) {
  const r = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  return { status: r.status, data: t ? JSON.parse(t) : {} };
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("  [pageerror]", e.message));
  const createdIds = [];
  let folderId = null;
  let token = "";

  try {
    // ---- 登录（开发登录绕过微信）----
    await page.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /开发登录/ }).click();
    await page.waitForURL((u) => new URL(u).pathname === "/");
    await page.waitForSelector(".lm-tree-node.item", { timeout: 15000 });
    token = await page.evaluate(() => localStorage.getItem("lm_token"));

    // ---- 准备测试数据 ----
    async function makeItem(suffix, geom) {
      const { data } = await api(
        "/api/items",
        "POST",
        token,
        { type: "marker", name: `__e2e_${suffix}`, note: "e2e", geometry: geom, images: [] }
      );
      createdIds.push(data.id);
      return data.id;
    }
    const a = await makeItem("A", { type: "Point", lng: 116.0, lat: 39.0 });
    const b = await makeItem("B", { type: "Point", lng: 116.1, lat: 39.1 });
    const c = await makeItem("C", { type: "Point", lng: 117.0, lat: 40.0 });
    const d = await makeItem("D", { type: "Point", lng: 117.1, lat: 40.1 });
    const f = await api("/api/items/folders", "POST", token, { name: "__e2e_folder__" });
    folderId = f.data.id;

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".lm-tree-node.item", { timeout: 15000 });

    // ============ 1. 批量开关 + 勾选视觉 ============
    await page.getByRole("button", { name: "批量" }).click();
    const bar = await page.waitForSelector(".lm-batch-bar", { timeout: 5000 });
    check("批量模式开关显示操作条", !!bar);

    // 勾选 A、B
    async function selectByName(suffix) {
      const row = page.locator(".lm-tree-node.item", { hasText: `__e2e_${suffix}` }).first();
      const cb = row.locator("input.lm-item-check");
      await cb.click();
      return row;
    }
    const rowA = await selectByName("A");
    const rowB = await selectByName("B");
    const countText = await page.locator(".lm-batch-count").innerText();
    check("已选计数 = 2", /已选\s*2/.test(countText), `got="${countText.trim()}"`);
    const aHasSel = await rowA.evaluate((el) => el.classList.contains("batch-selected"));
    const bHasSel = await rowB.evaluate((el) => el.classList.contains("batch-selected"));
    check("选中项带 batch-selected 视觉类(A)", aHasSel);
    check("选中项带 batch-selected 视觉类(B)", bHasSel);

    // ============ 2. 删除确认弹窗 + toast ============
    await page.getByRole("button", { name: "删除" }).click();
    const confirmDlg = await page.waitForSelector(".lm-modal-mask >> text=确认删除", { timeout: 5000 });
    check("删除前弹出确认对话框", !!confirmDlg);
    await page.getByRole("button", { name: "确认删除" }).click();
    const toast1 = await page.waitForSelector(".lm-toast", { timeout: 5000 });
    const toast1Text = await toast1.innerText();
    check("删除后弹出结果 toast", /已删除\s*2/.test(toast1Text), `got="${toast1Text}"`);
    // 验证已从侧边栏移除
    const aGone = (await page.locator(".lm-tree-node.item", { hasText: "__e2e_A" }).count()) === 0;
    const bGone = (await page.locator(".lm-tree-node.item", { hasText: "__e2e_B" }).count()) === 0;
    check("A 已从列表移除", aGone);
    check("B 已从列表移除", bGone);
    // API 校验
    const afterDel = await api("/api/items", "GET", token);
    const stillThere = afterDel.data.filter((x) => [a, b].includes(x.id)).length;
    check("API 确认 A/B 已删除", stillThere === 0, `remaining=${stillThere}`);

    // 重新载入（清掉 toast 态），准备移动测试
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".lm-tree-node.item", { timeout: 15000 });
    await page.getByRole("button", { name: "批量" }).click();
    await page.waitForSelector(".lm-batch-bar", { timeout: 5000 });

    // ============ 3. 移动到分组 ============
    await selectByName("C");
    await selectByName("D");
    await page.getByRole("button", { name: "移动到…" }).click();
    await page.waitForSelector(".lm-modal >> text=批量移动", { timeout: 5000 });
    // 默认 tab 为「移动到分组」，选择目标分组
    await page.locator(".lm-select").selectOption({ value: String(folderId) });
    await page.getByRole("button", { name: "确认移动" }).click();
    const toast2 = await page.waitForSelector(".lm-toast", { timeout: 5000 });
    const toast2Text = await toast2.innerText();
    check("移动到分组 toast 正确", /已移动\s*2\s*个标注.*目标分组/.test(toast2Text), `got="${toast2Text}"`);
    const afterMove = await api("/api/items", "GET", token);
    const cItem = afterMove.data.find((x) => x.id === c);
    const dItem = afterMove.data.find((x) => x.id === d);
    check("C 的 folder_id 已更新", cItem && cItem.folder_id === folderId, `got=${cItem && cItem.folder_id}`);
    check("D 的 folder_id 已更新", dItem && dItem.folder_id === folderId, `got=${dItem && dItem.folder_id}`);

    // ============ 4. 移动到坐标（输入经纬度，不依赖地图点选）============
    // 新建 2 个用于坐标测试
    const e = await makeItem("E", { type: "Point", lng: 118.0, lat: 41.0 });
    const f2 = await makeItem("F", { type: "Point", lng: 118.1, lat: 41.1 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".lm-tree-node.item", { timeout: 15000 });
    await page.getByRole("button", { name: "批量" }).click();
    await page.waitForSelector(".lm-batch-bar", { timeout: 5000 });
    await selectByName("E");
    await selectByName("F");
    await page.getByRole("button", { name: "移动到…" }).click();
    await page.waitForSelector(".lm-modal >> text=批量移动", { timeout: 5000 });
    // 切到「移动到坐标」tab
    await page.getByRole("button", { name: "移动到坐标" }).click();
    await page.locator(".lm-input").nth(0).fill("120.5");
    await page.locator(".lm-input").nth(1).fill("43.5");
    await page.getByRole("button", { name: "确认移动" }).click();
    const toast3 = await page.waitForSelector(".lm-toast", { timeout: 5000 });
    const toast3Text = await toast3.innerText();
    check("移动到坐标 toast 正确", /已移动\s*2\s*个标注到目标坐标/.test(toast3Text), `got="${toast3Text}"`);
    const afterCoord = await api("/api/items", "GET", token);
    const eItem = afterCoord.data.find((x) => x.id === e);
    // E 是首个选中 → 应平移到目标 (120.5, 43.5)
    const eGeom = typeof eItem.geometry === "string" ? JSON.parse(eItem.geometry) : eItem.geometry;
    check("E 平移到目标经度", Math.abs(eGeom.lng - 120.5) < 1e-6, `got=${eGeom.lng}`);
    check("E 平移到目标纬度", Math.abs(eGeom.lat - 43.5) < 1e-6, `got=${eGeom.lat}`);
  } catch (err) {
    fail++;
    console.log("  [EXCEPTION]", err.message);
  } finally {
    // ---- 清理 ----
    if (token) {
      for (const id of createdIds) await api("/api/items/" + id, "DELETE", token).catch(() => {});
      if (folderId) await api("/api/items/folders/" + folderId, "DELETE", token).catch(() => {});
    }
    await browser.close();
  }

  console.log(`\n========== FRONTEND E2E: ${pass} passed, ${fail} failed ==========`);
  process.exit(fail ? 1 : 0);
})();
