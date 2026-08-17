/* ============================================================
 * e2e.js — 真实浏览器端到端测试（Playwright + Chromium）
 * 运行前提：本地 HTTP 服务已在 8000 端口运行 demo 目录
 * ============================================================ */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

const BASE = process.env.DEMO_URL || "http://localhost:8000/";
const results = [];

function check(name, fn) {
  try { fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, error: e.message }); }
}

async function waitReady(page) {
  await page.goto(BASE, { waitUntil: "load" });
  await page.waitForFunction(() => window.__label_maps__ && window.__label_maps__.getMap(), null, { timeout: 15000 });
  await page.waitForTimeout(1500); // 等瓦片渲染
}

async function getState(page) {
  return page.evaluate(() => window.__label_maps__.getState());
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  try {
    await waitReady(page);
    const box = await page.locator("#map").boundingBox();
    const pts = {
      c:  { x: box.x + box.width * 0.50, y: box.y + box.height * 0.50 },
      nw: { x: box.x + box.width * 0.30, y: box.y + box.height * 0.30 },
      ne: { x: box.x + box.width * 0.70, y: box.y + box.height * 0.30 },
      sw: { x: box.x + box.width * 0.30, y: box.y + box.height * 0.70 },
    };

    // ---- 1. 标记 ----
    {
      const before = (await getState(page)).items.length;
      await page.click('button[data-tool="marker"]');
      await page.mouse.click(pts.c.x, pts.c.y);
      await page.waitForTimeout(400);
      const st = await getState(page);
      check("标记：点击地图生成1个marker", () => {
        assert.equal(st.items.length, before + 1);
        assert.equal(st.items[st.items.length - 1].type, "marker");
      });
    }

    // ---- 2. 路线（3点 + 双击结束） ----
    {
      const before = (await getState(page)).items.length;
      await page.click('button[data-tool="route"]');
      for (const p of [pts.nw, pts.ne, pts.c]) {
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(350);
      }
      await page.mouse.dblclick(pts.sw.x, pts.sw.y);
      await page.waitForTimeout(400);
      const st = await getState(page);
      const it = st.items[st.items.length - 1];
      check("路线：3点+双击生成route，坐标数=3", () => {
        assert.equal(st.items.length, before + 1);
        assert.equal(it.type, "route");
        assert.equal(it.coords.length, 3);
      });
    }

    // ---- 3. 多边形（3点 + 双击结束） ----
    {
      const before = (await getState(page)).items.length;
      await page.click('button[data-tool="polygon"]');
      for (const p of [pts.nw, pts.ne, pts.sw]) {
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(350);
      }
      await page.mouse.dblclick(pts.c.x, pts.c.y);
      await page.waitForTimeout(400);
      const st = await getState(page);
      const it = st.items[st.items.length - 1];
      check("多边形：3点+双击生成polygon", () => {
        assert.equal(st.items.length, before + 1);
        assert.equal(it.type, "polygon");
        assert.ok(it.coords.length >= 3);
      });
    }

    // ---- 4. 圆形（两次点击） ----
    {
      const before = (await getState(page)).items.length;
      await page.click('button[data-tool="circle"]');
      await page.mouse.click(pts.c.x, pts.c.y);
      await page.waitForTimeout(300);
      await page.mouse.click(pts.ne.x, pts.ne.y);
      await page.waitForTimeout(400);
      const st = await getState(page);
      const it = st.items[st.items.length - 1];
      check("圆形：两次点击生成circle，radius>0", () => {
        assert.equal(st.items.length, before + 1);
        assert.equal(it.type, "circle");
        assert.ok(it.radius > 0);
      });
    }

    // ---- 5. 测距（2点 + 双击） ----
    {
      const before = (await getState(page)).items.length;
      await page.click('button[data-tool="measure"]');
      for (const p of [pts.nw, pts.ne]) {
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(350);
      }
      await page.mouse.dblclick(pts.sw.x, pts.sw.y);
      await page.waitForTimeout(400);
      const st = await getState(page);
      const it = st.items[st.items.length - 1];
      check("测距：2点+双击生成measure", () => {
        assert.equal(st.items.length, before + 1);
        assert.equal(it.type, "measure");
        assert.ok(it.coords.length >= 2);
      });
    }

    // ---- 6. 测面（3点 + 双击） ----
    {
      const before = (await getState(page)).items.length;
      await page.click('button[data-tool="area"]');
      for (const p of [pts.nw, pts.ne, pts.sw]) {
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(350);
      }
      await page.mouse.dblclick(pts.c.x, pts.c.y);
      await page.waitForTimeout(400);
      const st = await getState(page);
      const it = st.items[st.items.length - 1];
      check("测面：3点+双击生成area", () => {
        assert.equal(st.items.length, before + 1);
        assert.equal(it.type, "area");
        assert.ok(it.coords.length >= 3);
      });
    }

    // ---- 7. 备注保存 ----
    {
      const st = await getState(page);
      const marker = st.items.find(i => i.type === "marker");
      assert.ok(marker, "存在 marker");
      await page.click(`.item[data-id="${marker.id}"]`);
      await page.waitForTimeout(200);
      await page.fill("#edName", "我的家");
      await page.fill("#edNote", "坐M240到救助站下车");
      await page.waitForTimeout(200);
      const st2 = await getState(page);
      const updated = st2.items.find(i => i.id === marker.id);
      check("备注保存：名称与备注写入state", () => {
        assert.equal(updated.name, "我的家");
        assert.equal(updated.note, "坐M240到救助站下车");
      });
    }

    // ---- 7.1 marker 旁显示备注卡片（divIcon） ----
    {
      const cardCount = await page.locator(".lm-card").count();
      check("地图图标旁显示备注卡片（含名称+备注）", () => {
        assert.ok(cardCount >= 1, `.lm-card 数量=${cardCount}`);
      });
    }

    // ---- 7.2 保存按钮触发成功反馈 ----
    {
      await page.click("#btnSave");
      await page.waitForTimeout(300);
      const toastText = await page.locator("#toast").textContent();
      check("保存按钮：点击后显示已保存 Toast", () => {
        assert.ok(toastText.includes("已保存"), `toast=${toastText}`);
      });
    }

    // ---- 7.3 详情面板缩略图点击放大（lightbox） ----
    {
      await page.evaluate(() => {
        const st = window.__label_maps__.getState();
        const m = st.items.find(i => i.type === "marker");
        if (m) m.image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
        window.__label_maps__.setTool("select");
      });
      await page.waitForTimeout(300);
      const st = await getState(page);
      const marker = st.items.find(i => i.type === "marker");
      await page.click(`.item[data-id="${marker.id}"]`);
      await page.waitForTimeout(300);
      const thumb = page.locator(".detail-panel .lm-thumb").first();
      const thumbCount = await thumb.count();
      if (thumbCount > 0) {
        await thumb.click();
        await page.waitForTimeout(300);
        const lbDisplay = await page.evaluate(() => document.getElementById("lightbox").style.display);
        check("详情面板缩略图点击后灯箱放大显示", () => {
          assert.equal(lbDisplay, "flex");
        });
        await page.evaluate(() => window.LM.closeLightbox());
      } else {
        check("详情面板缩略图点击后灯箱放大显示", () => { assert.fail("无 .lm-thumb 可点击"); });
      }
    }

    // ---- 7.4 popup 内的图片为缩略图（contain, 不撑大） ----
    {
      // 点击 marker 卡片触发 popup
      await page.locator(".lm-card").first().click();
      await page.waitForTimeout(400);
      const popupImg = page.locator(".leaflet-popup .lm-popup-img").first();
      const popupImgCount = await popupImg.count();
      if (popupImgCount > 0) {
        const maxH = await popupImg.evaluate(el => getComputedStyle(el).maxHeight);
        check("popup 内图片为缩略图（max-height 限制生效）", () => {
          assert.ok(maxH && maxH !== "none" && parseFloat(maxH) <= 200, `maxHeight=${maxH}`);
        });
      } else {
        check("popup 内图片为缩略图（max-height 限制生效）", () => { assert.fail("popup 内无 .lm-popup-img"); });
      }
      // 关闭 popup
      await page.evaluate(() => { try { window.__label_maps__.getMap().closePopup(); } catch(e){} });
    }

    // ---- 7.5 lightbox 显示被点击图片的 src（多 marker 隔离） ----
    {
      // 先创建第二个 marker
      await page.click('button[data-tool="marker"]');
      await page.mouse.click(pts.ne.x, pts.ne.y);
      await page.waitForTimeout(400);
      // 给两个 marker 设置明显不同的图片
      await page.evaluate(() => {
        const A = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
        const B = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAGCAYAAADzOEbDAAAAGElEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
        const st = window.__label_maps__.getState();
        const markers = st.items.filter(i => i.type === "marker");
        if (markers.length >= 2) {
          markers[0].image = A;
          markers[1].image = B;
        }
        window.__label_maps__.setTool("select");
      });
      await page.waitForTimeout(300);
      const st = await getState(page);
      const m0 = st.items.filter(i => i.type === "marker")[0];
      await page.click(`.item[data-id="${m0.id}"]`);
      await page.waitForTimeout(300);
      const thumb = page.locator(".detail-panel .lm-thumb").first();
      const thumbCount = await thumb.count();
      if (thumbCount > 0) {
        const firstSrc = await thumb.getAttribute("src");
        await thumb.click();
        await page.waitForTimeout(300);
        const lbSrc = await page.evaluate(() => document.getElementById("lightbox-img").src);
        check("lightbox 显示被点击 marker 的图片（不串图）", () => {
          assert.equal(lbSrc, firstSrc);
        });
        await page.evaluate(() => window.LM.closeLightbox());
      } else {
        check("lightbox 显示被点击 marker 的图片（不串图）", () => { assert.fail("详情面板无 .lm-thumb"); });
      }
    }

    // ---- 7.6 地图悬停浮动预览（RoadbookMaker 风格） ----
    {
      // 确保首个 marker 有图片
      await page.evaluate(() => {
        const st = window.__label_maps__.getState();
        const m = st.items.find(i => i.type === "marker");
        if (m && !m.image) m.image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
        window.__label_maps__.setTool("select");
      });
      await page.waitForTimeout(300);
      // 计算首个 marker 在屏幕上的坐标
      const pos = await page.evaluate(() => {
        const st = window.__label_maps__.getState();
        const m = st.items.find(i => i.type === "marker");
        if (!m) return null;
        const map = window.__label_maps__.getMap();
        const c = map.getContainer().getBoundingClientRect();
        const p = map.latLngToContainerPoint([m.coords[0].lat, m.coords[0].lng]);
        return { x: c.left + p.x, y: c.top + p.y };
      });
      if (pos) {
        await page.mouse.move(pos.x, pos.y);
        await page.waitForTimeout(400);
        const disp = await page.evaluate(() => {
          const el = document.getElementById("lm-logo-preview");
          return el ? getComputedStyle(el).display : "none";
        });
        check("地图悬停 marker：浮动预览显示", () => {
          assert.equal(disp, "block");
        });
        // 移开 → 隐藏
        await page.mouse.move(5, 5);
        await page.waitForTimeout(300);
        const disp2 = await page.evaluate(() => {
          const el = document.getElementById("lm-logo-preview");
          return el ? getComputedStyle(el).display : "none";
        });
        check("鼠标移开：浮动预览隐藏", () => {
          assert.equal(disp2, "none");
        });
      } else {
        check("地图悬停 marker：浮动预览显示", () => { assert.fail("无 marker 可悬停"); });
      }
    }

    // ---- 8. 分享选择弹窗 + 选择性分享 ----
    {
      const st = await getState(page);
      await page.click("#shareBtn");
      await page.waitForTimeout(300);
      // 弹窗出现
      const modalDisp = await page.evaluate(() => document.getElementById("shareModal").style.display);
      check("分享：点击按钮弹出选择弹窗", () => {
        assert.equal(modalDisp, "flex");
      });
      // 列表项数 = items 数量
      const checkCount = await page.locator("#shareModalList input[type=checkbox]").count();
      check("分享：弹窗列出所有标注（checkbox）", () => {
        assert.equal(checkCount, st.items.length, `期望 ${st.items.length}，实际 ${checkCount}`);
      });

      // 取消勾选第一项 → 只分享剩余项
      const firstCheck = page.locator("#shareModalList input[type=checkbox]").first();
      await firstCheck.uncheck();
      await page.waitForTimeout(200);

      // 确认分享
      await page.click(".btn-confirm");
      await page.waitForTimeout(500);
      const hash = await page.evaluate(() => location.hash);
      check("分享：确认后生成 hash", () => {
        assert.ok(hash.startsWith("#share="));
        assert.ok(hash.length > 20);
      });

      // 新页面打开分享链接验证只读，且只含选中项
      const shareUrl = BASE + hash;
      const page2 = await browser.newPage();
      await page2.goto(shareUrl, { waitUntil: "load" });
      await page2.waitForFunction(() => window.__label_maps__ && window.__label_maps__.getMap(), null, { timeout: 15000 });
      await page2.waitForTimeout(1200);
      const ro = await page2.evaluate(() => window.__label_maps__.getState().readOnly);
      const hasBadge = await page2.locator(".readonly-badge").count();
      const st2 = await page2.evaluate(() => window.__label_maps__.getState());
      check("分享：新页面只读视图", () => {
        assert.equal(ro, true);
        assert.ok(hasBadge >= 1);
      });
      // 只分享了 n-1 项（取消了一项）
      check("分享：只包含选中的标注（非全部）", () => {
        assert.ok(st2.items.length === st.items.length - 1,
          `原始${st.items.length}项，分享后${st2.items.length}项`);
      });

      // 只读视图 sidebar 显示列表
      const sbItemCount = await page2.locator("#sidebar .item").count();
      check("分享：只读视图 sidebar 显示列表", () => {
        assert.ok(sbItemCount >= 1, `sidebar .item=${sbItemCount}`);
      });

      // 只读视图 marker 备注卡片显示（仅当选中的项含 marker 时）
      const readOnlyCardCount = await page2.locator(".lm-card").count();
      const markerCountInShared = await page2.evaluate(() =>
        window.__label_maps__.getState().items.filter(i => i.type === "marker").length
      );
      check("分享：只读视图 marker 卡片数与选中 marker 数一致", () => {
        assert.equal(readOnlyCardCount, markerCountInShared,
          `.lm-card=${readOnlyCardCount}, 期望marker数=${markerCountInShared}`);
      });

      await page2.close();
    }

    // ---- 9. 卫星图层切换 ----
    {
      const btnCount = await page.locator("#lmLayerToggle").count();
      check("卫星：切换按钮存在", () => {
        assert.ok(btnCount >= 1, `#lmLayerToggle count=${btnCount}`);
      });

      const beforeSat = await page.evaluate(() => window.__label_maps__.isSatellite());
      await page.click("#lmLayerToggle");
      await page.waitForTimeout(600);
      const afterOn = await page.evaluate(() => ({
        sat: window.__label_maps__.isSatellite(),
        hasSatLayer: Object.values(window.__label_maps__.getMap()._layers)
          .some(l => l._url && l._url.includes("arcgisonline")),
        btnText: document.getElementById("lmLayerToggle").textContent,
        btnActive: document.getElementById("lmLayerToggle").classList.contains("active"),
      }));
      check("卫星：初始为关闭、点击后开启且叠加卫星瓦片", () => {
        assert.equal(beforeSat, false);
        assert.equal(afterOn.sat, true);
        assert.equal(afterOn.hasSatLayer, true, "地图上未找到 arcgisonline 卫星瓦片图层");
      });
      check("卫星：按钮变为「标准」并高亮", () => {
        assert.ok(afterOn.btnText.includes("标准"), `btnText=${afterOn.btnText}`);
        assert.equal(afterOn.btnActive, true);
      });

      // 再次点击关闭
      await page.click("#lmLayerToggle");
      await page.waitForTimeout(600);
      const afterOff = await page.evaluate(() => ({
        sat: window.__label_maps__.isSatellite(),
        hasSatLayer: Object.values(window.__label_maps__.getMap()._layers)
          .some(l => l._url && l._url.includes("arcgisonline")),
      }));
      check("卫星：再次点击关闭，卫星瓦片移除", () => {
        assert.equal(afterOff.sat, false);
        assert.equal(afterOff.hasSatLayer, false, "关闭后仍残留 arcgisonline 卫星瓦片图层");
      });
    }

    // ---- 10. 侧边栏树形菜单（上下级分组）+ 搜索 ----
    {
      const beforeCount = await page.locator("#sidebar .lm-tree-node.item").count();
      check("树形：侧边栏渲染标注叶子节点", () => {
        assert.ok(beforeCount >= 1, `item=${beforeCount}`);
      });

      // 新建分组并将一个标注移入，验证层级树
      const folderId = await page.evaluate(() => window.__label_maps__.addFolder("我的路线"));
      await page.evaluate((fid) => {
        const st = window.__label_maps__.getState();
        const first = st.items.find(i => i.type === "route") || st.items[0];
        if (first) window.__label_maps__.moveItemToFolder(first.id, fid);
      }, folderId);
      await page.waitForTimeout(300);
      const afterFolder = await page.evaluate(() => ({
        folders: document.querySelectorAll("#sidebar .lm-tree-node.folder").length,
        folderLabel: (() => { const el = document.querySelector(".lm-tree-node.folder .lm-folder-label"); return el ? el.textContent : ""; })(),
        totalItems: document.querySelectorAll("#sidebar .lm-tree-node.item").length,
      }));
      check("树形：新建分组后出现文件夹节点且标注总数不变", () => {
        assert.ok(afterFolder.folders >= 1, `folders=${afterFolder.folders}`);
        assert.ok(afterFolder.folderLabel.includes("我的路线"), `label=${afterFolder.folderLabel}`);
        assert.equal(afterFolder.totalItems, beforeCount, `total=${afterFolder.totalItems}, before=${beforeCount}`);
      });

      // 点击文件夹切换展开/折叠
      const folderEl = page.locator("#sidebar .lm-tree-node.folder").first();
      const visBefore = await page.evaluate(() => {
        const ch = document.querySelector("#sidebar .lm-tree-children");
        return ch ? ch.style.display !== "none" : false;
      });
      await folderEl.click();
      await page.waitForTimeout(200);
      const visAfter = await page.evaluate(() => {
        const ch = document.querySelector("#sidebar .lm-tree-children");
        return ch ? ch.style.display !== "none" : false;
      });
      check("树形：点击文件夹切换子节点展开/折叠", () => {
        assert.notEqual(visAfter, visBefore);
      });
      await folderEl.click(); // 重新展开
      await page.waitForTimeout(200);

      const searchBox = page.locator("#lmSearch");
      const searchBoxCount = await searchBox.count();
      check("搜索：编辑视图存在搜索框", () => { assert.ok(searchBoxCount >= 1); });

      // 给搜索目标命名
      await page.evaluate(() => {
        const st = window.__label_maps__.getState();
        if (st.items[0]) { st.items[0].name = "测试锚点咖啡店"; }
        window.__label_maps__.renderSidebar();
      });
      await page.waitForTimeout(200);

      await searchBox.fill("咖啡店");
      await page.waitForTimeout(300);
      const afterSearch = await page.evaluate(() => ({
        items: document.querySelectorAll("#sidebar .lm-tree-node.item").length,
        groups: document.querySelectorAll("#sidebar .lm-group").length,
      }));
      check("搜索：关键词过滤后仅显示匹配项", () => {
        assert.equal(afterSearch.items, 1, `期望1项，实际${afterSearch.items}`);
        assert.equal(afterSearch.groups, 1, `期望1个分组，实际${afterSearch.groups}`);
      });

      // 清空搜索恢复全部（回到树形）
      await searchBox.fill("");
      await page.waitForTimeout(300);
      const restored = await page.evaluate(() => ({
        items: document.querySelectorAll("#sidebar .lm-tree-node.item").length,
        folders: document.querySelectorAll("#sidebar .lm-tree-node.folder").length,
      }));
      check("搜索：清空后恢复全部标注与分组树", () => {
        assert.equal(restored.items, beforeCount, `期望${beforeCount}，实际${restored.items}`);
        assert.ok(restored.folders >= 1, `folders=${restored.folders}`);
      });
    }

    // ---- 12. 分享保留分组（上下级）结构 ----
    {
      // 确保有一个分组且含一个标注
      const folderId = await page.evaluate(() => {
        const st = window.__label_maps__.getState();
        if (st.folders.length === 0) {
          const fid = window.__label_maps__.addFolder("分享分组");
          const it = st.items[0];
          if (it) window.__label_maps__.moveItemToFolder(it.id, fid);
          return fid;
        }
        return st.folders[0].id;
      });
      await page.waitForTimeout(200);
      const folderItems = await page.evaluate((fid) => {
        const st = window.__label_maps__.getState();
        return st.items.filter(i => i.folderId === fid).length;
      }, folderId);

      await page.click("#shareBtn");
      await page.waitForTimeout(300);
      await page.click(".btn-confirm");
      await page.waitForTimeout(500);
      const hash = await page.evaluate(() => location.hash);

      const shareUrl = BASE + hash;
      const page2 = await browser.newPage();
      await page2.goto(shareUrl, { waitUntil: "load" });
      await page2.waitForFunction(() => window.__label_maps__ && window.__label_maps__.getMap(), null, { timeout: 15000 });
      await page2.waitForTimeout(1200);
      const ro2 = await page2.evaluate(() => window.__label_maps__.getState().readOnly);
      const folders2 = await page2.evaluate(() => window.__label_maps__.getState().folders.length);
      const folderNodes2 = await page2.locator("#sidebar .lm-tree-node.folder").count();
      const itemsInFolder2 = await page2.evaluate((fid) => {
        const st = window.__label_maps__.getState();
        return st.items.filter(i => i.folderId === fid).length;
      }, folderId);
      check("分享分组：只读视图恢复分组树结构", () => {
        assert.equal(ro2, true);
        assert.ok(folders2 >= 1, `folders=${folders2}`);
        assert.ok(folderNodes2 >= 1, `folderNodes=${folderNodes2}`);
        assert.equal(itemsInFolder2, folderItems, `分享分组内标注数=${itemsInFolder2}, 期望=${folderItems}`);
      });
      await page2.close();
    }

    // ---- 11. 分享弹窗搜索 ----
    {
      await page.click("#shareBtn");
      await page.waitForTimeout(300);
      const searchBox = page.locator("#shareSearch");
      const shareSearchCount = await searchBox.count();
      check("分享搜索：弹窗内存在搜索框", () => { assert.ok(shareSearchCount >= 1); });

      const totalChecks = await page.locator("#shareModalList input[type=checkbox]").count();
      await searchBox.fill("咖啡店");
      await page.waitForTimeout(300);
      const filtered = await page.evaluate(() => ({
        checks: document.querySelectorAll("#shareModalList input[type=checkbox]").length,
        firstChecked: (() => { const c = document.querySelector("#shareModalList input[type=checkbox]"); return c ? c.checked : false; })(),
      }));
      check("分享搜索：按关键词过滤列表且保留勾选", () => {
        assert.ok(filtered.checks >= 1 && filtered.checks < totalChecks,
          `过滤后${filtered.checks}项，原始${totalChecks}项`);
        assert.equal(filtered.firstChecked, true);
      });

      // 清空并确认分享（恢复全选）
      await searchBox.fill("");
      await page.waitForTimeout(200);
      await page.click(".btn-confirm");
      await page.waitForTimeout(400);
      const modalHidden = await page.evaluate(() => document.getElementById("shareModal").style.display);
      check("分享搜索：清空后确认分享，弹窗关闭", () => {
        assert.equal(modalHidden, "none");
      });
    }

    // ---- 13. 多图画廊 Lightbox ----
    {
      // 给两个 marker 设置不同图片
      await page.evaluate(() => {
        const A = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
        const B = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAGCAYAAADzOEbDAAAAGElEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
        const C = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAABHNCSVQICAgIfAhkiAAAACBJREFUOI1jZGBg+M+AASDBQw2cTFIMAFB+ZB0xBqm0AAAAAElFTkSuQmCC";
        const st = window.__label_maps__.getState();
        const markers = st.items.filter(i => i.type === "marker");
        if (markers.length >= 2) {
          // 第一个 marker 2 张图，第二个 1 张图
          markers[0].images = [A, B];
          markers[1].images = [C];
          window.__label_maps__.setTool("select");
        }
      });
      await page.waitForTimeout(300);

      // 点击第一个缩略图打开画廊
      const thumbs = await page.locator(".lm-thumb").all();
      if (thumbs.length >= 1) {
        await thumbs[0].click();
        await page.waitForTimeout(400);
        const lbDisplay = await page.evaluate(() => document.getElementById("lightbox").style.display);
        check("画廊：点击缩略图打开 lightbox", () => { assert.equal(lbDisplay, "flex"); });

        // 检查计数器显示总数（3张）
        const counter = await page.evaluate(() => document.getElementById("lightbox-counter").textContent);
        check("画廊：计数器显示总图片数", () => { assert.ok(counter.includes("3"), `counter=${counter}`); });

        // 检查缩略图条存在
        const thumbCount = await page.locator("#lightbox-thumbs .lb-thumb").count();
        check("画廊：底部缩略图条显示所有图片", () => { assert.equal(thumbCount, 3, `thumbs=${thumbCount}`); });

        // 点下一张
        await page.click("#lb-next");
        await page.waitForTimeout(200);
        const counterAfterNext = await page.evaluate(() => document.getElementById("lightbox-counter").textContent);
        check("画廊：下一张按钮切换图片", () => { assert.equal(counterAfterNext, "2 / 3"); });

        // 键盘右箭头
        await page.keyboard.press("ArrowRight");
        await page.waitForTimeout(200);
        const counterAfterKey = await page.evaluate(() => document.getElementById("lightbox-counter").textContent);
        check("画廊：键盘右箭头切换到第3张", () => { assert.equal(counterAfterKey, "3 / 3"); });

        // ESC 关闭
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
        const afterEsc = await page.evaluate(() => document.getElementById("lightbox").style.display);
        check("画廊：ESC 关闭", () => { assert.equal(afterEsc, "none"); });
      } else {
        check("画廊：有缩略图可点击", () => { assert.fail(`需>=1 缩略图，实际=${thumbs.length}`); });
      }
    }

  } catch (e) {
    results.push({ name: "整体执行", ok: false, error: e.stack || e.message });
  }

  await browser.close();

  // 输出结果
  let fail = 0;
  console.log("\n========== E2E 测试结果 ==========");
  results.forEach(r => {
    console.log((r.ok ? "✅ PASS" : "❌ FAIL") + "  " + r.name + (r.error ? "  → " + r.error : ""));
    if (!r.ok) fail++;
  });
  console.log(`========== ${results.length - fail}/${results.length} 通过 ==========\n`);
  process.exit(fail ? 1 : 0);
})();
