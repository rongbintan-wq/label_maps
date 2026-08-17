// 未分组标注批量删除 E2E（侧边栏交互，不依赖高德地图）
// 覆盖：批量模式 → 未分组标题行全选 checkbox → 删除确认 → toast → API 验证
const { chromium } = require("playwright");

const BASE = "http://localhost:5173";
const API = "http://127.0.0.1:8005";

let pass = 0, fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log(`  [PASS] ${name} ${extra}`); }
  else { fail++; console.log(`  [FAIL] ${name} ${extra}`); }
}

async function apiReq(path, method, token, body) {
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
  let token = "";

  try {
    // ---- 登录 ----
    await page.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /开发登录/ }).click();
    await page.waitForURL("**/");
    await page.waitForSelector(".lm-tree-node.item", { timeout: 15000 });
    token = await page.evaluate(() => localStorage.getItem("lm_token"));

    // ---- 创建 5 条未分组测试标注 ----
    for (let i = 1; i <= 5; i++) {
      const { data } = await apiReq("/api/items", "POST", token, {
        type: "marker", name: `__ugdel_${i}`, note: "ungrouped batch del test",
        geometry: { type: "Point", lng: 116 + i * 0.1, lat: 39 + i * 0.1 }, images: [],
      });
      createdIds.push(data.id);
    }
    console.log(`  created ${createdIds.length} ungrouped test items: [${createdIds.join(",")}]`);

    // ---- 重载页面，确保列表刷新 ----
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".lm-tree-node.item", { timeout: 15000 });

    // ============ 1. 进入批量模式 ============
    await page.getByRole("button", { name: "批量" }).click();
    const bar = await page.waitForSelector(".lm-batch-bar", { timeout: 5000 });
    ok("批量模式开启 → 操作条显示", !!bar);

    // ============ 2. 定位「未分组」标题行及其全选 checkbox ============
    const ungroupedHeader = page.locator(".lm-tree-node.group-title", { hasText: "未分组" });
    const headerVisible = await ungroupedHeader.isVisible();
    ok("「未分组」标题行可见", headerVisible);

    // 批量模式下标题行应为 select-all checkbox（class 含 lm-ungrouped-select-all）
    const selectAllCb = ungroupedHeader.locator("input.lm-ungrouped-select-all");
    const selectAllExists = await selectAllCb.count() > 0;
    ok("批量模式下「未分组」标题行是全选 checkbox (lm-ungrouped-select-all)", selectAllExists);

    // 普通模式的显隐 checkbox 应不可见
    const visCb = ungroupedHeader.locator("input.lm-ungrouped-vis");
    const visCbHidden = await visCb.count() === 0;
    ok("普通模式显隐 checkbox 在批量模式下隐藏", visCbHidden);

    // ============ 3. 点击全选 → 所有未分组测试项被选中 ============
    await selectAllCb.click();
    await page.waitForTimeout(300); // 等 Vue 响应式更新

    // 检查每个测试项都被勾选
    for (const id of createdIds) {
      const row = page.locator(".lm-tree-node.item", { hasText: `__ugdel_${id - createdIds[0] + 1}` }).first();
      const hasSelectedClass = await row.evaluate((el) => el.classList.contains("batch-selected"));
      ok(`__ugdel_${id - createdIds[0] + 1} 带 batch-selected`, hasSelectedClass);
    }

    // 标题行 checkbox 应变为 checked
    const isChecked = await selectAllCb.isChecked();
    ok("全选后标题行 checkbox 为 checked", isChecked);

    // 已选计数应包含我们创建的 5 条（可能还有其他已有的未分组项）
    const countText = await page.locator(".lm-batch-count").innerText();
    const countMatch = countText.match(/已选\s*(\d+)/);
    const selectedCount = countMatch ? parseInt(countMatch[1]) : 0;
    ok(`已选计数 >= 5（实际 ${selectedCount}）`, selectedCount >= 5, `count=${selectedCount}`);

    // ============ 4. 点击删除 → 确认弹窗 → 确认删除 ============
    await page.getByRole("button", { name: "删除" }).click();
    const confirmDlg = await page.waitForSelector(".lm-modal-mask >> text=确认删除", { timeout: 5000 });
    ok("弹出删除确认对话框", !!confirmDlg);

    // 确认对话框中应显示正确的数量
    const dlgText = await page.locator(".lm-confirm-text").innerText();
    ok("确认弹窗包含数量提示", /确定删除选中的\s*\d+\s*个标注/.test(dlgText), `text="${dlgText}"`);

    await page.getByRole("button", { name: "确认删除" }).click();

    // ============ 5. 结果 toast ============
    const toast = await page.waitForSelector(".lm-toast", { timeout: 5000 });
    const toastText = await toast.innerText();
    ok("删除结果 toast 显示", /已删除/.test(toastText), `toast="${toastText}"`);

    // ============ 6. API 验证：5 条测试数据确实被删 ============
    const afterDel = await apiReq("/api/items", "GET", token);
    const remaining = afterDel.data.filter((x) => createdIds.includes(x.id));
    ok("API 确认 5 条测试数据全部删除", remaining.length === 0, `remaining=${remaining.length}`);

    // ============ 7. 侧边栏验证：测试项从列表消失 ============
    for (let i = 1; i <= 5; i++) {
      const gone = (await page.locator(".lm-tree-node.item", { hasText: `__ugdel_${i}` }).count()) === 0;
      ok(`__ugdel_${i} 从侧边栏消失`, gone);
    }

    // ============ 8. 取消全选（反向测试）============
    // 先创建 2 条新数据用于取消全选测试
    const extraIds = [];
    for (let i = 1; i <= 2; i++) {
      const { data } = await apiReq("/api/items", "POST", token, {
        type: "marker", name: `__ugtoggle_${i}`, note: "",
        geometry: { type: "Point", lng: 120 + i, lat: 40 + i }, images: [],
      });
      extraIds.push(data.id);
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".lm-tree-node.item", { timeout: 15000 });
    await page.getByRole("button", { name: "批量" }).click();
    await page.waitForSelector(".lm-batch-bar", { timeout: 5000 });

    // 全选
    const selAllCb2 = page.locator("input.lm-ungrouped-select-all");
    await selAllCb2.click();
    await page.waitForTimeout(200);
    let allChecked = await selAllCb2.isChecked();
    ok("全选后 checkbox checked", allChecked);

    // 再点击取消全选
    await selAllCb2.click();
    await page.waitForTimeout(200);
    let noneChecked = !(await selAllCb2.isChecked());
    ok("取消全选后 checkbox unchecked", noneChecked);

    // 已选计数应为 0
    const countAfterToggle = await page.locator(".lm-batch-count").innerText();
    ok("取消全选后计数归零", /已选\s*0/.test(countAfterToggle), `got="${countAfterToggle.trim()}"`);

    // 清理额外创建的数据
    for (const id of extraIds) await apiReq("/api/items/" + id, "DELETE", token).catch(() => {});

  } catch (err) {
    fail++;
    console.log("  [EXCEPTION]", err.message);
  } finally {
    // 清理所有测试数据
    if (token) {
      for (const id of createdIds) await apiReq("/api/items/" + id, "DELETE", token).catch(() => {});
    }
    await browser.close();
  }

  console.log(`\n========== UNGROUPED BATCH DELETE E2E: ${pass} passed, ${fail} failed ==========`);
  process.exit(fail ? 1 : 0);
})();
