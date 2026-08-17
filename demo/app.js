/* ============================================================
 * app.js — DOM + Leaflet 交互层
 * 依赖全局：Geometry / Store / Share（由 lib/*.js 提供）
 * 设计要点：
 *   1. 事件委托（sidebar/toolbar 只绑定一次，innerHTML 重建不失效）
 *   2. 禁用双击缩放；折线类工具单击有 250ms 延迟，避免与双击冲突
 *   3. 状态栏 + 十字光标 + Toast 全程反馈
 * ============================================================ */
(function () {
  "use strict";

  const TOOL_CONFIG = {
    select:  { name: "选择", hint: "点击标注查看详情；拖拽平移；滚轮缩放" },
    marker:  { name: "标记", hint: "点击地图任意位置放置标记点", tag: "marker", color: "#1d4ed8" },
    route:   { name: "路线", hint: "连续点击添加路径点，双击结束绘制", tag: "route", color: "#b45309" },
    polygon: { name: "多边形", hint: "点击添加顶点（至少3个），双击结束绘制", tag: "polygon", color: "#16a34a" },
    circle:  { name: "圆形", hint: "点击设定圆心，再点击确定半径", tag: "circle", color: "#6d28d9" },
    measure: { name: "测距", hint: "点击测量起点，继续点击添加折点，双击结束", tag: "measure", color: "#c2410c" },
    area:    { name: "测面", hint: "点击添加多边形顶点（至少3个），双击结束", tag: "area", color: "#be185d" },
  };

  const POLYLINE_TOOLS = ["route", "measure", "polygon", "area"];

  const state = {
    items: [],
    readOnly: false,
    currentTool: "select",
    selectedId: null,
    draft: null,
    drawing: false,   // 绘制模式下旧图层 non-interactive，避免拦截新绘制的鼠标事件
    satellite: false, // 卫星影像是否开启
    search: "",       // 侧边栏搜索关键词（仅编辑视图）
    hiddenFolders: new Set(),  // 隐藏的分组 ID 集合（地图不显示这些分组的标注）
    hideUngrouped: false,      // 是否隐藏「未分组」标注
    folders: [],       // 分组树（上下级菜单）：{id,name,parentId,expanded}
    activeFolderId: null, // 当前激活分组（新标注归入此处）
  };

  let map = null;
  let itemLayerGroup = null;
  let tempLayerGroup = null;
  let tempCircleLayer = null;
  let osmLayer = null;   // 标准地图底图（常驻底层）
  let satLayer = null;   // 卫星影像图层（默认不加载，切换时叠加）
  let shareSelected = new Set(); // 分享弹窗中已勾选的标注 id（默认全选）

  // ============ 工具函数 ============
  function escapeHtml(s) {
    return (s == null ? "" : String(s)).replace(/[&<>"']/g, c =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /**
   * 构建 marker 备注卡片 divIcon。
   * 注意：图片不嵌入卡片（参考 RoadbookMaker）。
   * 图片改为「详情面板缩略图 + 地图悬停浮动预览 + 弹窗」三处展示，
   * 避免 base64 大图塞进固定尺寸 divIcon 导致的裁切/布局冲突。
   * 仅含 name/note 的卡片返回；若三者皆无则返回 null 沿用默认 marker。
   */
  function buildMarkerIcon(it) {
    if (!it.name && !it.note && !it.image && (!Array.isArray(it.images) || !it.images.length)) return null;
    let html = '<div class="lm-card">';
    if (it.name) html += `<div class="lm-name">${escapeHtml(it.name)}</div>`;
    if (it.note) html += `<div class="lm-note">${escapeHtml(it.note)}</div>`;
    const imgs = getItemImages(it);
    if (imgs.length) {
      html += `<div class="lm-card-photos">`;
      imgs.forEach((src, i) => {
        html += `<img class="lm-card-thumb" src="${src}" data-name="${escapeHtml(it.name || '')}" onclick="event.stopPropagation();window.LM.openLightbox(this.src,this.dataset.name)" title="点击查看第${i+1}张图片"/>`;
      });
      html += `</div>`;
    }
    html += '</div>';
    // 动态计算卡片尺寸：基础 110×80，每张缩略图增加宽度
    const thumbW = 50, thumbH = 40; // 单张缩略图尺寸
    const cols = Math.min(imgs.length, 3); // 最多3列
    const rows = Math.ceil(imgs.length / cols);
    const extraW = cols * (thumbW + 4);   // 缩略图区宽度（含 gap）
    const extraH = rows * (thumbH + 4);    // 缩略图区高度
    const w = Math.max(110, extraW + 20);  // +20 padding
    const h = 80 + (imgs.length ? extraH + 8 : 0);
    return L.divIcon({
      className: 'lm-marker-wrap',
      html,
      iconSize: [w, h],
      iconAnchor: [10, h - 10],
    });
  }

  /** 将图片压缩为较小 JPEG（用于分享链接缩短，避免 URL 截断） */
  function compressImage(dataUrl, maxWidth, quality) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const ratio = Math.min((maxWidth || 800) / img.width, 1);
          const w = Math.round(img.width * ratio);
          const h = Math.round(img.height * ratio);
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', quality || 0.6));
        } catch (e) { resolve(dataUrl); }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  // ============ 多图画廊 Lightbox ============
  /** 获取标注的图片列表（向后兼容：image 字符串自动包装为数组） */
  function getItemImages(it) {
    if (!it) return [];
    if (Array.isArray(it.images) && it.images.length) return it.images;
    if (it.image) return [it.image];
    return [];
  }

  let _gallery = { items: [], index: 0 };

  function openLightbox(src, name) {
    const allImages = [];
    state.items.forEach(it => {
      if (!isItemVisible(it)) return;
      getItemImages(it).forEach(s => allImages.push({ src: s, name: it.name || "未命名", itemId: it.id }));
    });
    if (!allImages.length) return;
    let idx = allImages.findIndex(i => i.src === src);
    if (idx < 0) idx = 0;
    _gallery = { items: allImages, index: idx };
    renderGallery();
    const lb = document.getElementById("lightbox");
    if (lb) lb.style.display = "flex";
  }

  function renderGallery() {
    const img = document.getElementById("lightbox-img");
    const cap = document.getElementById("lightbox-caption");
    const thumbs = document.getElementById("lightbox-thumbs");
    const counter = document.getElementById("lightbox-counter");
    if (!_gallery.items.length || !img) return;
    const cur = _gallery.items[_gallery.index];
    img.src = cur.src;
    if (cap) cap.textContent = cur.name ? "原图：" + cur.name : "原图";
    if (counter) counter.textContent = (_gallery.index + 1) + " / " + _gallery.items.length;
    if (thumbs) {
      thumbs.innerHTML = _gallery.items.map((item, i) =>
        `<img class="lb-thumb${i === _gallery.index ? " active" : ""}" src="${item.src}" data-idx="${i}" title="${escapeHtml(item.name)}"/>`
      ).join("");
      const activeThumb = thumbs.querySelector(".lb-thumb.active");
      if (activeThumb) activeThumb.scrollIntoView({ block: "nearest", inline: "center" });
    }
    const prevBtn = document.getElementById("lb-prev");
    const nextBtn = document.getElementById("lb-next");
    if (prevBtn) prevBtn.style.display = _gallery.items.length > 1 ? "" : "none";
    if (nextBtn) nextBtn.style.display = _gallery.items.length > 1 ? "" : "none";
  }

  function galleryPrev() {
    if (_gallery.items.length <= 1) return;
    _gallery.index = (_gallery.index - 1 + _gallery.items.length) % _gallery.items.length;
    renderGallery();
  }

  function galleryNext() {
    if (_gallery.items.length <= 1) return;
    _gallery.index = (_gallery.index + 1) % _gallery.items.length;
    renderGallery();
  }

  function goToSlide(idx) {
    if (idx >= 0 && idx < _gallery.items.length) { _gallery.index = idx; renderGallery(); }
  }

  function closeLightbox() {
    const lb = document.getElementById("lightbox");
    if (lb) lb.style.display = "none";
    _gallery = { items: [], index: 0 };
  }

  /**
   * 地图悬停浮动预览（参考 RoadbookMaker 的 logo-preview）。
   * 图片不进 marker 卡片，而是在鼠标悬停 marker 时，以浮动层跟随光标显示，
   * pointer-events:none 保证永不拦截地图交互。
   */
  function showLogoPreview(evt, it) {
    const imgs = getItemImages(it);
    if (!imgs || !imgs.length) return;
    const el = document.getElementById("lm-logo-preview");
    const img = document.getElementById("lm-logo-preview-img");
    if (!el || !img) return;
    const oe = evt && evt.originalEvent;
    const x = (oe && typeof oe.clientX === "number") ? oe.clientX : 0;
    const y = (oe && typeof oe.clientY === "number") ? oe.clientY : 0;
    img.onload = () => {
      el.style.position = "fixed";
      el.style.left = x + "px";
      el.style.top = (y + 15) + "px";
      el.style.display = "block";
      el.style.opacity = "0";
      setTimeout(() => { el.style.opacity = "1"; }, 10);
    };
    img.onerror = () => { el.style.display = "none"; };
    img.src = imgs[0];
  }

  function hideLogoPreview() {
    const el = document.getElementById("lm-logo-preview");
    if (el) el.style.display = "none";
  }

  function showToast(msg, duration) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.style.display = "block";
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { el.style.display = "none"; }, duration || 3000);
  }

  function updateStatusBar(text) {
    document.getElementById("status-bar").innerHTML = text || "";
  }

  function updateCursor() {
    document.body.classList.toggle(
      "cursor-crosshair",
      ["marker", "route", "polygon", "circle", "measure", "area"].includes(state.currentTool)
    );
  }

  // ============ 地图初始化 ============
  function initMap() {
    map = L.map("map", { center: [22.555, 114.10], zoom: 14 });

    // 标准底图（OSM，常驻底层）
    osmLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>',
    }).addTo(map);

    // 卫星影像底图（Esri World Imagery，免 key；默认不加载，切换时叠加在 OSM 之上）
    satLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 19,
        attribution: 'Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics',
      }
    );

    itemLayerGroup = L.layerGroup().addTo(map);
    tempLayerGroup = L.layerGroup().addTo(map);

    // 右上角「标准 / 卫星」切换按钮（在编辑与只读分享视图均可用）
    const layerCtrl = L.control({ position: "topright" });
    layerCtrl.onAdd = function () {
      const btn = L.DomUtil.create("button", "lm-layer-toggle");
      btn.id = "lmLayerToggle";
      btn.type = "button";
      btn.textContent = "🛰️ 卫星";
      // 阻止点击穿透到地图（避免激活绘制工具时误放标注）
      L.DomEvent.disableClickPropagation(btn);
      L.DomEvent.on(btn, "click", toggleSatellite);
      return btn;
    };
    layerCtrl.addTo(map);

    map.doubleClickZoom.disable(); // 关键：禁用双击缩放，否则与双击结束绘制冲突

    map.on("click", onMapClick);
    map.on("dblclick", onMapDblClick);
    // 缩放时自动收起详情面板（避免缩小后面板仍显示，用户分不清选中的是哪个标注）
    map.on("zoomend", () => {
      if (state.selectedId != null) {
        state.selectedId = null;
        renderSidebar();
      }
    });
  }

  /** 切换卫星影像图层（叠加/移除在 OSM 之上，避免底图闪烁） */
  function toggleSatellite() {
    const btn = document.getElementById("lmLayerToggle");
    if (state.satellite) {
      if (map.hasLayer(satLayer)) map.removeLayer(satLayer);
      state.satellite = false;
      if (btn) { btn.textContent = "🛰️ 卫星"; btn.classList.remove("active"); }
      showToast("🗺️ 已切换至标准地图");
    } else {
      if (!map.hasLayer(satLayer)) map.addLayer(satLayer);
      state.satellite = true;
      if (btn) { btn.textContent = "🗺️ 标准"; btn.classList.add("active"); }
      showToast("🛰️ 已切换至卫星影像");
    }
  }

  // ============ 地图事件 ============
  function onMapClick(e) {
    if (state.readOnly) return;
    const tool = state.currentTool;
    if (tool === "select") return;

    const ll = { lat: e.latlng.lat, lng: e.latlng.lng };

    if (tool === "marker") { handleMarkerClick(ll); return; }
    if (tool === "circle") { handleCircleClick(ll); return; }
    // 折线类工具：直接添加点（无延迟）
    handlePolylineClick(ll);
  }

  function onMapDblClick(e) {
    if (state.readOnly) return;
    if (!state.draft || !state.draft.latlngs) return;
    // 双击先触发 2 次 click（各加了 1 个重复点），移除这 2 个点后再结束
    state.draft.latlngs.pop();
    state.draft.latlngs.pop();
    finishPolyline();
  }

  // ============ 各工具点击逻辑 ============
  function handleMarkerClick(ll) {
    const r = Store.createItem(state.items, { type: "marker", coords: [ll], folderId: state.activeFolderId || null });
    state.items = r.items;
    // 创建后不选中（不展开详情面板），仅定位到新标注
    state.selectedId = null;
    renderAll();
    focusItem(r.item.id);
    showToast("✅ 标记已创建");
  }

  function handleCircleClick(ll) {
    if (!state.draft) {
      // 第一步：设圆心
      state.draft = { type: "circle", center: ll, radius: 0 };
      tempCircleLayer = L.circle(ll, {
        radius: 1, color: TOOL_CONFIG.circle.color, weight: 2,
        dashArray: "8,6", fillOpacity: 0.15, interactive: false,
      }).addTo(tempLayerGroup);
      updateStatusBar("⭕ 圆心已设定，点击地图确定半径");
      return;
    }
    // 第二步：定半径
    state.draft.radius = Geometry.haversineDistance(state.draft.center, ll);
    const r = Store.createItem(state.items, {
      type: "circle", center: state.draft.center, radius: state.draft.radius,
      folderId: state.activeFolderId || null,
    });
    state.items = r.items;
    // 创建后不选中（不展开详情面板），仅定位到新标注
    state.selectedId = null;
    state.draft = null;
    clearTempLayer();
    setTool("select");
    renderAll();
    focusItem(r.item.id);
    showToast("✅ 圆形已创建");
  }

  function handlePolylineClick(ll) {
    if (!state.draft) state.draft = { type: state.currentTool, latlngs: [] };
    state.draft.latlngs.push(ll);
    redrawTempLayer();

    const n = state.draft.latlngs.length;
    const minPts = (state.currentTool === "polygon" || state.currentTool === "area") ? 3 : 2;
    updateStatusBar(
      n < minPts
        ? `已添加 ${n} 个点，还需 ${minPts - n} 个（双击结束）`
        : `已添加 ${n} 个点，双击结束绘制`
    );
  }

  function finishPolyline() {
    if (!state.draft || !state.draft.latlngs) return;
    const minPts = (state.draft.type === "polygon" || state.draft.type === "area") ? 3 : 2;
    if (state.draft.latlngs.length < minPts) {
      showToast(`⚠️ 至少需要 ${minPts} 个点才能完成${TOOL_CONFIG[state.draft.type].name}`, 2500);
      return;
    }
    const r = Store.createItem(state.items, {
      type: state.draft.type, coords: state.draft.latlngs.slice(),
      folderId: state.activeFolderId || null,
    });
    state.items = r.items;
    // 创建后不选中（不展开详情面板），仅定位到新标注
    state.selectedId = null;
    state.draft = null;
    clearTempLayer();
    setTool("select");
    renderAll();
    focusItem(r.item.id);
    showToast(`✅ ${TOOL_CONFIG[r.item.type].name}已创建`);
  }

  function cancelDraft() {
    if (!state.draft) return;
    state.draft = null;
    clearTempLayer();
    setTool("select");
    showToast("已取消绘制");
  }

  // ============ 临时图层 ============
  function redrawTempLayer() {
    tempLayerGroup.clearLayers();
    tempCircleLayer = null;
    if (!state.draft || !state.draft.latlngs || state.draft.latlngs.length === 0) return;
    const cfg = TOOL_CONFIG[state.draft.type];
    // interactive: false 关键：临时图层不拦截鼠标事件，让 click/dblclick 穿透到 map
    const opts = { color: cfg.color, weight: 3, dashArray: "8,6", fillOpacity: 0.08, interactive: false };
    if (state.draft.type === "polygon" || state.draft.type === "area") {
      L.polygon(state.draft.latlngs, opts).addTo(tempLayerGroup);
    } else {
      L.polyline(state.draft.latlngs, opts).addTo(tempLayerGroup);
    }
  }

  function clearTempLayer() {
    tempLayerGroup.clearLayers();
    tempCircleLayer = null;
  }

  // ============ 渲染：地图 ============
  function renderMapItems() {
    itemLayerGroup.clearLayers();
    // 绘制模式下旧图层 non-interactive，避免拦截新绘制的 click/dblclick
    const interactive = !state.drawing;
    state.items.forEach(it => {
      // 跳过隐藏分组（或未分组）的标注
      if (!isItemVisible(it)) return;
      let layer = null;
      const color = (TOOL_CONFIG[it.type] || {}).color || "#2563eb";
      try {
        if (it.type === "marker") {
          const icon = buildMarkerIcon(it);
          layer = icon ? L.marker(it.coords[0], { icon, interactive }) : L.marker(it.coords[0], { interactive });
          // 参考 RoadbookMaker：有图片的 marker 悬停时显示浮动预览（兼容 image 字符串与 images 数组）
          if (getItemImages(it).length) {
            layer.on("mouseover", (e) => showLogoPreview(e, it));
            layer.on("mouseout", hideLogoPreview);
          }
        }
        else if (it.type === "circle") layer = L.circle(it.center, { radius: it.radius, color, weight: 2, fillOpacity: 0.12, interactive });
        else if (it.type === "route" || it.type === "measure") layer = L.polyline(it.coords, { color, weight: 3, interactive });
        else if (it.type === "polygon" || it.type === "area") layer = L.polygon(it.coords, { color, weight: 2, fillOpacity: 0.1, interactive });
      } catch (err) { console.error("渲染失败", it, err); return; }
      if (!layer) return;
      layer.bindPopup(buildPopupHtml(it), { maxWidth: 320, maxHeight: 380, autoPan: true });
      // 非 marker 永久 tooltip 显示名称（marker 已在 divIcon 卡片中显示）
      if (it.name && it.type !== "marker") {
        layer.bindTooltip(escapeHtml(it.name), { permanent: true, direction: "center", className: "lm-tooltip", interactive: false });
      }
      layer.on("click", () => { if (!state.readOnly) { state.selectedId = it.id; renderSidebar(); } });
      layer.addTo(itemLayerGroup);
    });
  }

  function buildPopupHtml(it) {
    const typeName = (TOOL_CONFIG[it.type] || {}).name || it.type;
    let h = `<div style="min-width:160px;max-width:280px;"><strong>${escapeHtml(typeName)}${it.name ? "：" + escapeHtml(it.name) : ""}</strong>`;
    if (it.note) h += `<div style="margin-top:4px;font-size:12px;color:#4b5563;line-height:1.5;">${escapeHtml(it.note)}</div>`;
    const imgs = getItemImages(it);
    if (imgs.length) {
      h += `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;">`;
      imgs.forEach(src => {
        h += `<img class="lm-popup-img" src="${src}" data-name="${escapeHtml(it.name || it.type)}" onclick="window.LM.openLightbox(this.src, this.dataset.name);event.stopPropagation();"/>`;
      });
      h += `</div>`;
    }
    if (it.type === "route" || it.type === "measure") h += `<div style="margin-top:6px;padding:4px 8px;background:#fef3c7;border-radius:4px;font-size:12px;color:#92400e;"><strong>距离：</strong>${Geometry.fmtDistance(Geometry.calcLineDistance(it.coords))}</div>`;
    if (it.type === "polygon" || it.type === "area") h += `<div style="margin-top:6px;padding:4px 8px;background:#dcfce7;border-radius:4px;font-size:12px;color:#166534;"><strong>面积：</strong>${Geometry.fmtArea(Geometry.calcPolygonArea(it.coords))}</div>`;
    if (it.type === "circle") h += `<div style="margin-top:6px;padding:4px 8px;background:#ede9fe;border-radius:4px;font-size:12px;color:#5b21b6;"><strong>半径：</strong>${Geometry.fmtDistance(it.radius)}<br/><strong>面积：</strong>${Geometry.fmtArea(Geometry.calcCircleArea(it.radius))}</div>`;
    return h + "</div>";
  }

  // ============ 渲染：侧边栏（按类型分组 + 搜索） ============
  /** 按关键词过滤（名称 / 备注，忽略大小写） */
  function filterItems(items) {
    const q = (state.search || "").trim().toLowerCase();
    if (!q) return items;
    return items.filter(it =>
      (it.name && it.name.toLowerCase().includes(q)) ||
      (it.note && it.note.toLowerCase().includes(q))
    );
  }

  function renderSidebar() {
    const sb = document.getElementById("sidebar");
    sb.innerHTML =
      `<div id="sidebar-header"></div>` +
      `<div id="sidebar-list"></div>` +
      `<div id="sidebar-detail"></div>`;
    renderSidebarHeader();
    renderSidebarList();
    renderSidebarDetail();
  }

  function renderSidebarHeader() {
    const header = document.getElementById("sidebar-header");
    if (!header) return;
    let h = `<h3>${state.readOnly ? "分享的标注" : "我的标注"} <span style="font-weight:400;color:#9ca3af;">(${state.items.length})</span></h3>`;
    // 搜索框仅编辑视图提供（只读分享视图无需搜索，朋友只看少量备注）
    if (!state.readOnly) {
      h += `<input id="lmSearch" class="lm-search" type="text" placeholder="🔍 搜索名称 / 备注" value="${escapeHtml(state.search || "")}"/>`;
    }
    if (!state.readOnly && state.items.length > 0) {
      h += `<button class="share-btn" id="shareBtn">🔗 生成分享链接</button>`;
    }
    if (!state.readOnly) {
      h += `<button class="folder-btn" id="newFolderBtn">📁 新建分组</button>`;
    }
    header.innerHTML = h;
  }

  function renderSidebarList() {
    const listEl = document.getElementById("sidebar-list");
    if (!listEl) return;
    const q = (state.search || "").trim();
    // 搜索态：保留旧的扁平过滤视图（按类型分组），不参与树
    if (q) { renderFlatSearch(listEl, q); return; }
    if (state.items.length === 0 && state.folders.length === 0) {
      listEl.innerHTML = `<p class="empty-hint">🗺️ 选择上方工具，在地图上绘制。</p>`;
      return;
    }
    // 树形视图（参照 github file-explorer 的递归 <ul>/<li> + 箭头 toggle）
    let html = "";
    const rootFolders = state.folders.filter(f => !f.parentId || !Store.findFolder(state.folders, f.parentId));
    const ungrouped = state.items.filter(it => !it.folderId || !Store.findFolder(state.folders, it.folderId));
    rootFolders.forEach(f => { html += renderFolderNode(f, 0); });
    if (ungrouped.length) html += renderItemList(ungrouped, 0, "未分组");
    listEl.innerHTML = html;
  }

  /** 递归渲染一个分组节点（含其子分组与标注） */
  function renderFolderNode(folder, depth) {
    const children = state.folders.filter(f => f.parentId === folder.id);
    const items = state.items.filter(it => it.folderId === folder.id);
    const hasChildren = children.length > 0 || items.length > 0;
    const expanded = folder.expanded !== false;
    const pad = 8 + depth * 16;
    let h = `<div class="lm-tree-node folder${state.activeFolderId === folder.id ? " active" : ""}" data-folder-id="${folder.id}" style="padding-left:${pad}px;">`;
    h += `<input type="checkbox" class="lm-folder-vis" data-folder-id="${folder.id}" ${state.hiddenFolders.has(folder.id) ? "" : "checked"} title="显示/隐藏此分组标注"/>`;
    h += `<span class="lm-arrow ${expanded ? "open" : ""}">${hasChildren ? (expanded ? "▼" : "▶") : ""}</span>`;
    h += `<span class="lm-folder-label">📁 ${escapeHtml(folder.name)}</span>`;
    h += `<span class="lm-group-count">${items.length}</span>`;
    if (!state.readOnly) {
      h += `<span class="lm-folder-add" data-action="add-sub" data-folder-id="${folder.id}" title="新建子分组">＋</span>`;
      h += `<span class="lm-folder-del" data-action="del-folder" data-folder-id="${folder.id}" title="删除分组">🗑</span>`;
    }
    h += `</div>`;
    if (hasChildren) {
      h += `<div class="lm-tree-children" ${expanded ? "" : 'style="display:none;"'}>`;
      children.forEach(c => { h += renderFolderNode(c, depth + 1); });
      if (items.length) h += renderItemList(items, depth + 1, null);
      h += `</div>`;
    }
    return h;
  }

  /** 渲染一组标注叶子节点 */
  function renderItemList(items, depth, groupTitle) {
    let h = "";
    const pad = 8 + depth * 16;
    if (groupTitle) {
      const isUngrouped = groupTitle === "未分组";
      h += `<div class="lm-tree-node group-title" style="padding-left:${pad}px;">`;
      if (isUngrouped) h += `<input type="checkbox" class="lm-ungrouped-vis" ${state.hideUngrouped ? "" : "checked"} title="显示/隐藏未分组标注"/>`;
      h += `${escapeHtml(groupTitle)} <span class="lm-group-count">${items.length}</span></div>`;
    }
    items.forEach(it => {
      const cfg = TOOL_CONFIG[it.type] || {};
      const sel = state.selectedId === it.id ? " selected" : "";
      h += `<div class="lm-tree-node item${sel}" data-id="${it.id}" style="padding-left:${pad + 20}px;">`;
      h += `<span class="type-tag type-${cfg.tag || it.type}">${cfg.name || it.type}</span>`;
      h += `<strong>${escapeHtml(it.name || "未命名")}</strong>`;
      if (it.note) h += `<div class="lm-tree-note">${escapeHtml(it.note)}</div>`;
      if (it.image || (Array.isArray(it.images) && it.images.length)) {
        const imgs = getItemImages(it);
        h += `<div class="lm-img-grid" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">`;
        imgs.forEach(src => {
          h += `<img class="lm-thumb" src="${src}" alt="" data-name="${escapeHtml(it.name || '')}" onclick="event.stopPropagation();window.LM.openLightbox(this.src, this.dataset.name)"/>`;
        });
        h += `</div>`;
      }
      h += `</div>`;
    });
    return h;
  }

  /** 搜索态：扁平过滤视图（按类型分组），不参与树 */
  function renderFlatSearch(listEl, q) {
    const filtered = filterItems(state.items);
    if (filtered.length === 0) {
      listEl.innerHTML = `<p class="empty-hint">🔍 未找到与“${escapeHtml(q)}”匹配的标注</p>`;
      return;
    }
    let html = "";
    Object.keys(TOOL_CONFIG).forEach(t => {
      const gi = filtered.filter(it => it.type === t);
      if (gi.length === 0) return;
      const cfg = TOOL_CONFIG[t];
      html += `<details class="lm-group" open><summary><span class="type-tag type-${cfg.tag || t}">${cfg.name || t}</span><span class="lm-group-count">${gi.length}</span></summary>`;
      gi.forEach(it => {
        const sel = state.selectedId === it.id ? " selected" : "";
        html += `<div class="lm-tree-node item${sel}" data-id="${it.id}">`;
        html += `<span class="type-tag type-${cfg.tag || t}">${cfg.name || t}</span>`;
        html += `<strong>${escapeHtml(it.name || "未命名")}</strong>`;
        if (it.note) html += `<div class="lm-tree-note">${escapeHtml(it.note)}</div>`;
        if (it.image || (Array.isArray(it.images) && it.images.length)) {
          const fImgs = getItemImages(it);
          fImgs.forEach(src => { html += `<img class="lm-thumb" src="${src}" alt="" data-name="${escapeHtml(it.name || '')}" onclick="event.stopPropagation();window.LM.openLightbox(this.src, this.dataset.name)"/>`; });
        }
        html += `</div>`;
      });
      html += `</details>`;
    });
    listEl.innerHTML = html;
  }

  function renderSidebarDetail() {
    const el = document.getElementById("sidebar-detail");
    if (!el) return;
    const sel = state.items.find(x => x.id === state.selectedId);
    el.innerHTML = sel ? buildDetailPanel(sel) : "";
  }

  function buildDetailPanel(it) {
    let h = `<div class="detail-panel">`;
    h += `<div class="detail-panel-title">✏️ 标注编辑区</div>`;
    h += `<label>名称</label><input id="edName" placeholder="输入名称..." value="${escapeHtml(it.name)}"/>`;
    h += `<label>备注</label><textarea id="edNote" placeholder="添加备注信息..." rows="3">${escapeHtml(it.note)}</textarea>`;
      if (it.type === "marker") {
        h += `<label>图片</label><div class="file-input-wrap"><input type="file" id="edImg" accept="image/*" multiple/><div class="file-input-btn">📷 点击上传图片（可多选）</div></div>`;
        const imgs = getItemImages(it);
        if (imgs.length) {
          h += `<div class="lm-img-grid">`;
          imgs.forEach((src, i) => {
            h += `<img class="lm-thumb" src="${src}" style="max-width:100%;border-radius:6px;margin-top:6px;cursor:zoom-in;" data-name="${escapeHtml(it.name || '')}" onclick="event.stopPropagation();window.LM.openLightbox(this.src, this.dataset.name)"/>`;
          });
          h += `</div>`;
        }
      }
    if (it.type === "route" || it.type === "measure") h += `<div class="meta-info">📏 距离：<strong>${Geometry.fmtDistance(Geometry.calcLineDistance(it.coords))}</strong></div>`;
    if (it.type === "polygon" || it.type === "area") h += `<div class="meta-info">📐 面积：<strong>${Geometry.fmtArea(Geometry.calcPolygonArea(it.coords))}</strong></div>`;
    if (it.type === "circle") h += `<div class="meta-info">⭕ 半径：<strong>${Geometry.fmtDistance(it.radius)}</strong> | 面积：<strong>${Geometry.fmtArea(Geometry.calcCircleArea(it.radius))}</strong></div>`;
    h += `<div style="display:flex;gap:8px;"><button class="btn-save" id="btnSave">💾 保存</button><button class="btn-del" id="btnDel">🗑️ 删除</button></div></div>`;
    return h;
  }

  // ============ 工具栏 ============
  function buildToolbar() {
    const tb = document.getElementById("toolbar");
    if (state.readOnly) {
      tb.innerHTML = `<span class="logo">label_maps</span><span class="readonly-badge">只读分享视图</span>`;
      updateStatusBar("👀 此为分享链接，仅可查看不可编辑");
      return;
    }
    let h = `<span class="logo">label_maps</span>`;
    Object.keys(TOOL_CONFIG).forEach(t => { h += `<button data-tool="${t}">${TOOL_CONFIG[t].name}</button>`; });
    h += `<button class="finish-btn" id="finishBtn" style="display:none;">✅ 结束绘制</button>`;
    tb.innerHTML = h;
  }

  function setTool(tool) {
    state.currentTool = tool;
    // 切换工具即取消当前草稿，避免残留污染下一个工具
    if (state.draft) { state.draft = null; clearTempLayer(); }
    // 更新旧图层的交互性：绘制模式下 non-interactive，select 下恢复可点击
    state.drawing = POLYLINE_TOOLS.includes(tool) || tool === "marker" || tool === "circle";
    renderMapItems();
    document.querySelectorAll("#toolbar button[data-tool]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.tool === tool);
    });
    const finishBtn = document.getElementById("finishBtn");
    if (finishBtn) finishBtn.style.display = POLYLINE_TOOLS.includes(tool) ? "inline-block" : "none";
    updateStatusBar((TOOL_CONFIG[tool] || {}).hint || "");
    updateCursor();
  }

  // ============ 定位 ============
  function focusItem(id) {
    const it = Store.findItem(state.items, id);
    if (!it) return;
    try {
      if (it.type === "marker") map.setView(it.coords[0], Math.max(map.getZoom(), 16));
      else if (it.type === "circle") map.setView(it.center, Math.max(map.getZoom(), 14));
      else if (it.coords && it.coords.length) map.fitBounds(L.latLngBounds(it.coords), { maxZoom: 17, padding: [30, 30] });
    } catch (e) { console.warn("定位失败", e); }
  }

  // ============ 分组（上下级菜单）操作 ============
  /** 切换分组展开/折叠，并设为激活分组（新标注归入此处） */
  function toggleFolder(id) {
    const f = Store.findFolder(state.folders, id);
    if (!f) return;
    const expanded = f.expanded === false; // 当前折叠则展开，否则折叠
    state.folders = state.folders.map(x => x.id === id ? Object.assign({}, x, { expanded }) : x);
    state.activeFolderId = id;
    renderSidebar();
  }

  /** 新建根分组（弹窗输入名称） */
  function createRootFolder() {
    const name = (typeof prompt === "function") ? prompt("分组名称：", "新建分组") : null;
    if (name == null) return;
    const r = Store.createFolder(state.folders, { name: name.trim() || "新建分组", parentId: null, expanded: true });
    state.folders = r.folders;
    state.activeFolderId = r.folder.id;
    renderSidebar();
    showToast("📁 已新建分组");
  }

  /** 在指定分组下新建子分组 */
  function createSubFolder(parentId) {
    const name = (typeof prompt === "function") ? prompt("子分组名称：", "新建子分组") : null;
    if (name == null) return;
    const r = Store.createFolder(state.folders, { name: name.trim() || "新建子分组", parentId, expanded: true });
    state.folders = r.folders;
    state.activeFolderId = r.folder.id;
    // 确保父分组展开
    state.folders = state.folders.map(f => f.id === parentId ? Object.assign({}, f, { expanded: true }) : f);
    renderSidebar();
    showToast("📁 已新建子分组");
  }

  /** 删除分组：子分组上移一级，组内标注移到未分组 */
  function deleteFolderConfirm(id) {
    const f = Store.findFolder(state.folders, id);
    if (!f) return;
    if (typeof confirm === "function" && !confirm(`确定删除分组「${f.name}」？其下标注将移到未分组，子分组上移一级。`)) return;
    state.folders = Store.deleteFolder(state.folders, id);
    state.items = state.items.map(it => it.folderId === id ? Object.assign({}, it, { folderId: null }) : it);
    if (state.activeFolderId === id) state.activeFolderId = null;
    renderAll();
    showToast("🗑️ 已删除分组");
  }

  /** 收集标注所在分组及其所有祖先的 id */
  function collectAncestors(folderId, set) {
    let cur = Store.findFolder(state.folders, folderId);
    while (cur) {
      set.add(cur.id);
      cur = cur.parentId ? Store.findFolder(state.folders, cur.parentId) : null;
    }
  }

  /** 切换分组的地图显隐 */
  function toggleFolderVisibility(folderId, visible) {
    if (visible) state.hiddenFolders.delete(folderId);
    else state.hiddenFolders.add(folderId);
    renderMapItems();
  }

  /** 切换「未分组」的地图显隐 */
  function toggleUngroupedVisibility(visible) {
    state.hideUngrouped = !visible;
    renderMapItems();
  }

  /** 判断标注是否应显示（其所在分组及祖先均未被隐藏，且未分组标记未隐藏） */
  function isItemVisible(it) {
    if (it.folderId) {
      const ancestors = new Set();
      collectAncestors(it.folderId, ancestors);
      for (const fid of ancestors) {
        if (state.hiddenFolders.has(fid)) return false;
      }
    } else {
      if (state.hideUngrouped) return false;
    }
    return true;
  }

  // ============ 分享选择弹窗（支持搜索） ============
  function openShareModal() {
    if (!state.items.length) { showToast("⚠️ 没有可分享的内容"); return; }
    shareSelected = new Set(state.items.map(it => it.id)); // 默认全选
    const searchEl = document.getElementById("shareSearch");
    if (searchEl) searchEl.value = "";
    renderShareList("");
    document.getElementById("shareModal").style.display = "flex";
  }

  /** 按关键词过滤分享列表；保留各项目勾选状态（存于 shareSelected） */
  function renderShareList(q) {
    const listEl = document.getElementById("shareModalList");
    if (!listEl) return;
    const kw = (q || "").trim().toLowerCase();
    const items = state.items.filter(it =>
      !kw ||
      (it.name && it.name.toLowerCase().includes(kw)) ||
      (it.note && it.note.toLowerCase().includes(kw))
    );
    if (items.length === 0) {
      listEl.innerHTML = `<p class="empty-hint" style="padding:10px;">🔍 未找到匹配项</p>`;
      return;
    }
    listEl.innerHTML = items.map(it => {
      const cfg = TOOL_CONFIG[it.type] || {};
      const checked = shareSelected.has(it.id) ? "checked" : "";
      return `<label class="share-item"><input type="checkbox" value="${it.id}" ${checked}/><span class="type-tag type-${cfg.tag || it.type}">${cfg.name || it.type}</span><strong>${escapeHtml(it.name || "未命名")}</strong></label>`;
    }).join("");
  }

  function closeShareModal() {
    document.getElementById("shareModal").style.display = "none";
  }

  async function confirmShare() {
    if (shareSelected.size === 0) { showToast("⚠️ 请至少选择一项"); return; }
    closeShareModal();
    const selected = state.items.filter(it => shareSelected.has(it.id));
    // 收集选中标注所在分组及其祖先，分享时一并携带分组树
    const folderIds = new Set();
    selected.forEach(it => { if (it.folderId) collectAncestors(it.folderId, folderIds); });
    const folders = state.folders.filter(f => folderIds.has(f.id));
    showToast("⏳ 正在压缩图片…");
    const compressed = await Promise.all(selected.map(async it => {
      const copy = Object.assign({}, it);
      // 兼容 image 字符串与 images 数组
      if (copy.image && copy.image.startsWith("data:image")) {
        copy.image = await compressImage(copy.image, 800, 0.6);
      }
      if (Array.isArray(copy.images) && copy.images.length) {
        copy.images = await Promise.all(
          copy.images.map(s => (s.startsWith("data:image") ? compressImage(s, 800, 0.6) : s))
        );
      }
      return copy;
    }));
    const b64 = Share.encodePayload({ items: compressed, folders });
    location.hash = "share=" + b64;
    const url = location.href;
    if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
    if (b64.length > 8192) showToast("⚠️ 内容较多，分享链接可能受限");
    else showToast("🔗 分享链接已复制到剪贴板！");
    updateStatusBar(`🔗 已分享 ${selected.length} 项标注，朋友打开即可查看。`);
  }

  function loadShareData() {
    const hash = location.hash;
    if (!hash.startsWith("#share=")) return false;
    try {
      const data = Share.decodePayload(hash.slice(7));
      state.items = data.items || [];
      state.folders = data.folders || [];
      state.readOnly = true;
      return true;
    } catch (e) {
      console.error("加载分享数据失败", e);
      state.items = [];
      state.folders = [];
      state.readOnly = true;
      return true;
    }
  }

  // ============ 事件委托（绑定一次，永久有效） ============
  function bindDelegatedEvents() {
    const sidebar = document.getElementById("sidebar");
    const toolbar = document.getElementById("toolbar");

    // 侧边栏点击
    sidebar.addEventListener("click", e => {
      // 分组显隐 checkbox
      const visCb = e.target.closest(".lm-folder-vis");
      if (visCb) { toggleFolderVisibility(visCb.dataset.folderId, visCb.checked); return; }
      const ungroupedVisCb = e.target.closest(".lm-ungrouped-vis");
      if (ungroupedVisCb) { toggleUngroupedVisibility(ungroupedVisCb.checked); return; }
      // 新建子分组（文件夹节点上的 ＋）
      const addBtn = e.target.closest(".lm-folder-add");
      if (addBtn) { createSubFolder(addBtn.dataset.folderId); return; }
      // 删除分组（文件夹节点上的 🗑）
      const delBtn = e.target.closest(".lm-folder-del");
      if (delBtn) { deleteFolderConfirm(delBtn.dataset.folderId); return; }
      // 标注叶子节点
      const itemEl = e.target.closest(".lm-tree-node.item");
      if (itemEl && itemEl.dataset.id) {
        state.selectedId = itemEl.dataset.id;
        renderSidebar();
        focusItem(itemEl.dataset.id);
        return;
      }
      // 分组节点（切换展开 + 激活）
      const folderEl = e.target.closest(".lm-tree-node.folder");
      if (folderEl && folderEl.dataset.folderId) {
        toggleFolder(folderEl.dataset.folderId);
        return;
      }
      if (e.target.id === "newFolderBtn") { createRootFolder(); return; }
      if (e.target.id === "shareBtn") { openShareModal(); return; }
      if (e.target.id === "btnSave") {
        renderMapItems();
        showToast("✅ 已保存");
        return;
      }
      if (e.target.id === "btnDel") {
        if (state.selectedId && confirm("确定删除此项？")) {
          state.items = Store.deleteItem(state.items, state.selectedId);
          state.selectedId = null;
          state.draft = null;
          clearTempLayer();
          setTool("select");
          renderAll();
          showToast("🗑️ 已删除");
        }
        return;
      }
    });

    // 侧边栏输入（搜索 / 名称 / 备注）
    sidebar.addEventListener("input", e => {
      if (e.target.id === "lmSearch") {
        state.search = e.target.value;
        renderSidebarList(); // 只重渲染列表，保持搜索框焦点
        return;
      }
      if (e.target.id === "edName") {
        state.items = Store.updateItem(state.items, state.selectedId, { name: e.target.value });
        renderMapItems();
        if ((state.search || "").trim()) renderSidebarList(); // 搜索态下同步列表
      } else if (e.target.id === "edNote") {
        state.items = Store.updateItem(state.items, state.selectedId, { note: e.target.value });
        if ((state.search || "").trim()) renderSidebarList();
      }
    });

    // 侧边栏 change（图片）
    sidebar.addEventListener("change", e => {
      if (e.target.id !== "edImg") return;
      const files = Array.from(e.target.files);
      if (!files.length) return;
      const oversized = files.find(f => f.size > 5 * 1024 * 1024);
      if (oversized) { showToast("⚠️ 图片不能超过 5MB"); return; }
      const current = getItemImages(state.items.find(x => x.id === state.selectedId));
      let loaded = 0;
      const newImages = [...current];
      files.forEach(file => {
        const reader = new FileReader();
        reader.onload = () => { newImages.push(reader.result); loaded++; if (loaded === files.length) { state.items = Store.updateItem(state.items, state.selectedId, { images: newImages }); renderAll(); } };
        reader.readAsDataURL(file);
      });
      // 清空 input 以便重复选择同一文件
      e.target.value = "";
    });

    // 工具栏点击
    toolbar.addEventListener("click", e => {
      const btn = e.target.closest("button[data-tool]");
      if (btn) { setTool(btn.dataset.tool); return; }
      if (e.target.id === "finishBtn") { finishPolyline(); return; }
    });

    // 分享弹窗：搜索过滤 + 勾选状态维护
    const shareModal = document.getElementById("shareModal");
    if (shareModal) {
      shareModal.addEventListener("input", e => {
        if (e.target.id === "shareSearch") renderShareList(e.target.value);
      });
      shareModal.addEventListener("change", e => {
        if (e.target && e.target.matches && e.target.matches("#shareModalList input[type=checkbox]")) {
          if (e.target.checked) shareSelected.add(e.target.value);
          else shareSelected.delete(e.target.value);
        }
      });
    }

    // 键盘：Enter 结束 / Esc 取消
    document.addEventListener("keydown", e => {
      if (state.readOnly) return;
      if (e.key === "Enter" && state.draft && state.draft.latlngs) finishPolyline();
      else if (e.key === "Escape") cancelDraft();
    });
  }

  // ============ 全局渲染 ============
  function renderAll() {
    renderMapItems();
    renderSidebar();
  }

  // ============ 启动 ============
  window.addEventListener("DOMContentLoaded", () => {
    const isShare = loadShareData();
    bindDelegatedEvents();
    initMap();
    buildToolbar();
    setTool("select");
    renderAll();
    if (isShare && state.items.length > 0) {
      setTimeout(() => focusItem(state.items[0].id), 500);
    }
  });

  // 暴露给 E2E 测试
  window.__label_maps__ = {
    getState: () => state,
    getMap: () => map,
    setTool,
    finishPolyline,
    cancelDraft,
    toggleSatellite,
    isSatellite: () => state.satellite,
    renderSidebar,
    // 分组（上下级菜单）测试辅助（无需 prompt）
    addFolder: (name, parentId) => {
      const r = Store.createFolder(state.folders, { name: name || "分组", parentId: parentId || null, expanded: true });
      state.folders = r.folders;
      state.activeFolderId = r.folder.id;
      renderSidebar();
      return r.folder.id;
    },
    moveItemToFolder: (itemId, folderId) => {
      state.items = Store.updateItem(state.items, itemId, { folderId: folderId || null });
      renderAll();
    },
    toggleFolder,
    getFolders: () => state.folders,
    toggleFolderVisibility,
    toggleUngroupedVisibility,
    isItemVisible,
  };

  // 图片放大查看 + 分享弹窗（供内联 onclick 调用）
  window.LM = { openLightbox, closeLightbox, closeShareModal, confirmShare, galleryPrev, galleryNext, goToSlide };

  // 键盘导航（画廊模式）
  document.addEventListener("keydown", e => {
    const lb = document.getElementById("lightbox");
    if (!lb || lb.style.display !== "flex") return;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); galleryPrev(); }
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); galleryNext(); }
    if (e.key === "Escape") { e.preventDefault(); closeLightbox(); }
  });

  // 缩略图点击跳转
  document.addEventListener("click", e => {
    const thumb = e.target.closest(".lb-thumb");
    if (thumb && thumb.dataset.idx != null) { goToSlide(parseInt(thumb.dataset.idx, 10)); }
    const prev = e.target.closest("#lb-prev");
    if (prev) { galleryPrev(); return; }
    const next = e.target.closest("#lb-next");
    if (next) { galleryNext(); return; }
  });
})();
