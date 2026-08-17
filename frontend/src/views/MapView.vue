<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch, nextTick, computed } from "vue";
import { storeToRefs } from "pinia";
import { useAmap, resetAmapLoader } from "@/composables/useAmap";
import { useAppStore } from "@/store";
import { api, Item } from "@/api";
import {
  geometryFromOverlay,
  overlayOptions,
  buildMarkerContent,
  asGeometry,
  firstLngLat,
  type LngLat,
  TYPE_NAMES,
} from "@/utils/items";
import FolderTree from "@/components/FolderTree.vue";
import ShareDialog from "@/components/ShareDialog.vue";
import MapSearch from "@/components/MapSearch.vue";
import BatchPanel from "@/components/BatchPanel.vue";

const store = useAppStore();
const { selectedId, selectedIds, batchMode, satellite, hiddenFolders, items, hideUngrouped } =
  storeToRefs(store);
const mapEl = ref<HTMLElement>();
const showShare = ref(false);
const mode = ref<string>("select"); // 默认「选择」
// 地图加载/渲染状态（UI 提示用）
type MapLoadStage = "idle" | "sdk" | "init" | "ready" | "error";
const loadStage = ref<MapLoadStage>("idle");
const loadError = ref<string>("");
const showDiagnostics = ref(false);
let _ro: ResizeObserver | null = null;
let _sdkRetryTimer: any = null;
const _cleanupFns: (() => void)[] = [];

let AMap: any = null;
let map: any = null;
let mouseTool: any = null;
let satLayer: any = null;
const overlays = new Map<number, any>();
const renderSignatures = new Map<number, string>(); // 渲染签名：增量更新用
let drawType = "";
const mapInstance = ref<any>(null); // 暴露给子组件（MapSearch 等）
const recentlyCreatedId = ref<number | null>(null); // 新建标注的临时高亮标记（持续 3s）
let renderQueued = false; // rAF 防抖标记

// 工具栏顺序与文案完全对齐 demo（含「选择」）
const TOOLS = ["select", "marker", "route", "polygon", "circle", "measure", "area"];

// demo 词汇 → AMap.MouseTool 画法（route/measure 走折线，polygon/area 走多边形）
const TOOL_METHOD: Record<string, string> = {
  marker: "marker",
  route: "polyline",
  polygon: "polygon",
  circle: "circle",
  measure: "polyline",
  area: "polygon",
};

function startDraw(type: string) {
  if (!mouseTool) return;
  mode.value = type;
  drawType = type;
  mouseTool.close(true);
  const method = TOOL_METHOD[type];
  if (!method) return; // select：仅浏览
  (mouseTool as any)[method]({ strokeColor: "#1e88e5", fillColor: "#1e88e5" });
}

function cancelDraw() {
  if (!mouseTool) return;
  mouseTool.close(true);
  mode.value = "select";
  drawType = "";
}

// ===== 撤销 / 重做历史栈 =====
interface HistoryEntry {
  id: number;
  type: "create" | "delete";
  item: Item;
}
const undoStack = ref<HistoryEntry[]>([]);
const redoStack = ref<HistoryEntry[]>([]);

function pushHistory(entry: HistoryEntry) {
  undoStack.value.push(entry);
  redoStack.value = []; // 新操作后清空 redo
  if (undoStack.value.length > 50) undoStack.value.shift();
}

async function undo() {
  if (!undoStack.value.length) return;
  const entry = undoStack.value.pop()!;
  redoStack.value.push(entry);
  if (entry.type === "create") {
    // 撤销创建 → 删除该标注
    await doDeleteItem(entry.item.id);
  } else {
    // 撤销删除 → 重新创建
    await doRecreateItem(entry.item);
  }
}

async function redo() {
  if (!redoStack.value.length) return;
  const entry = redoStack.value.pop()!;
  undoStack.value.push(entry);
  if (entry.type === "create") {
    // 重做创建 → 重新创建
    await doRecreateItem(entry.item);
  } else {
    // 重做删除 → 删除
    await doDeleteItem(entry.item.id);
  }
}

async function doDeleteItem(id: number) {
  try {
    await api.deleteItem(id);
    store.removeItem(id);
    const ov = overlays.get(id);
    if (ov) { ov.setMap(null); overlays.delete(id); renderSignatures.delete(id); }
  } catch (e) { console.error("删除标注失败", e); }
}

async function doRecreateItem(item: Item) {
  try {
    const { data } = await api.createItem({
      type: item.type,
      name: item.name,
      note: item.note,
      geometry: item.geometry,
      images: item.images,
      folder_id: item.folder_id,
    });
    store.upsertItem(data);
    recentlyCreatedId.value = data.id;
    setTimeout(() => { if (recentlyCreatedId.value === data.id) recentlyCreatedId.value = null; }, 3000);
    store.select(data.id);
    renderItems();
  } catch (e) { console.error("重新创建标注失败", e); }
}

// ===== 批量操作 =====
const toast = ref<{ msg: string; type: "info" | "success" | "warn" | "error" } | null>(null);
let _toastTimer: any = null;
function showToast(msg: string, type: "info" | "success" | "warn" | "error" = "info") {
  toast.value = { msg, type };
  if (_toastTimer) clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => (toast.value = null), 3200);
}

// 当前可被选中的标注（未隐藏分组 / 未隐藏的未分组项）
const selectableIds = computed<number[]>(() =>
  items.value
    .filter((it) => (it.folder_id ? !hiddenFolders.value.includes(it.folder_id) : !hideUngrouped.value))
    .map((it) => it.id)
);

// 地图点选目标坐标（批量移动到坐标时使用）
const pickMode = ref(false);
const pickedCoord = ref<{ lng: number; lat: number } | null>(null);
function onMapPick(e: any) {
  const ll = e.lnglat;
  pickedCoord.value = { lng: ll.getLng(), lat: ll.getLat() };
  pickMode.value = false;
  try { map && map.off("click", onMapPick); } catch {}
  showToast("已选择目标坐标", "success");
}
function startPick() {
  if (!map) return;
  pickMode.value = true;
  pickedCoord.value = null;
  showToast("请在地图上点击选择目标位置", "info");
  try { map.on("click", onMapPick); } catch {}
}

function firstSelectedReference(ids: number[]): LngLat | null {
  for (const id of ids) {
    const it = items.value.find((x) => x.id === id);
    if (it) {
      const ll = firstLngLat(it.geometry);
      if (ll) return ll;
    }
  }
  return null;
}

async function onBatchDelete() {
  const ids = selectedIds.value.slice();
  if (!ids.length) return;
  try {
    const { data } = await api.batchDelete(ids);
    for (const id of ids) {
      store.removeItem(id);
      const ov = overlays.get(id);
      if (ov) { ov.setMap(null); overlays.delete(id); renderSignatures.delete(id); }
    }
    store.clearSelected();
    const failed = (data.failed_ids || []).length;
    showToast(
      `已删除 ${data.deleted} 个标注${failed ? `，${failed} 个失败` : ""}`,
      failed ? "warn" : "success"
    );
  } catch (e) {
    console.error("批量删除失败", e);
    showToast("批量删除失败，请重试", "error");
  }
}

async function onMoveGroup(folderId: number | null) {
  const ids = selectedIds.value.slice();
  if (!ids.length) return;
  try {
    const { data } = await api.batchMove({ ids, folder_id: folderId });
    for (const it of data.items) store.upsertItem(it);
    scheduleRender();
    showToast(`已移动 ${data.updated} 个标注${folderId ? "到目标分组" : "到未分组"}`, "success");
  } catch (e) {
    console.error("批量移动失败", e);
    showToast("批量移动失败，请重试", "error");
  }
}

async function onMoveCoords(target: { lng: number; lat: number }) {
  const ids = selectedIds.value.slice();
  if (!ids.length) return;
  const ref = firstSelectedReference(ids);
  if (!ref) {
    showToast("无法计算位移：选中的标注缺少有效坐标", "error");
    return;
  }
  const delta = { dlng: target.lng - ref[0], dlat: target.lat - ref[1] };
  try {
    const { data } = await api.batchMove({ ids, delta });
    for (const it of data.items) store.upsertItem(it);
    scheduleRender();
    showToast(`已移动 ${data.updated} 个标注到目标坐标`, "success");
  } catch (e) {
    console.error("批量移动失败", e);
    showToast("批量移动失败，请重试", "error");
  }
}

function onBatchSelectAll() {
  store.setSelectedIds(selectableIds.value);
}
function onBatchClear() {
  store.clearSelected();
}
function onBatchExit() {
  if (pickMode.value) {
    pickMode.value = false;
    try { map && map.off("click", onMapPick); } catch {}
  }
  store.setBatchMode(false);
}
// 进入批量模式时退出绘制，避免工具态冲突
watch(batchMode, (v) => { if (v) cancelDraw(); });

// 容器尺寸就绪检查：Firefox/Safari 在 flex 嵌套下首次 render 尺寸可能为 0，需等待 ResizeObserver/轮询
function waitForContainerSize(el: HTMLElement | undefined, minW = 100, minH = 100): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!el) return reject(new Error("地图容器 DOM 不存在"));
    const deadline = Date.now() + 8000;
    let observer: ResizeObserver | null = null;
    let timer: any = null;
    const check = () => {
      const r = el.getBoundingClientRect();
      if (r.width >= minW && r.height >= minH) return true;
      // CSS position:absolute 时 offsetWidth/Height 可能为 0，兜底用 clientWidth
      if (el.clientWidth >= minW && el.clientHeight >= minH) return true;
      return false;
    };
    const done = () => {
      if (check()) {
        if (observer) observer.disconnect();
        if (timer) clearInterval(timer);
        resolve();
        return true;
      }
      if (Date.now() > deadline) {
        if (observer) observer.disconnect();
        if (timer) clearInterval(timer);
        const r = el.getBoundingClientRect();
        reject(new Error(`地图容器尺寸过小（${r.width | 0}x${r.height | 0}），请检查布局样式`));
        return true;
      }
      return false;
    };
    if (done()) return;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => done());
      observer.observe(el);
      _ro = observer;
    }
    timer = setInterval(() => done(), 80);
  });
}

// 单独拆出初始化流程，失败后可被按钮手动重试
async function initMap(reason: "mount" | "retry" = "mount") {
  if (!mapEl.value) return;
  // 始终清理旧实例（HMR 重载 / 重复调用时避免多实例冲突）
  try { if (map) { map.destroy(); } } catch {}
  map = null; mouseTool = null; satLayer = null;
  overlays.clear(); renderSignatures.clear();
  _cleanupFns.forEach(fn => { try { fn(); } catch {} });
  _cleanupFns.length = 0;
  if (_ro) { try { _ro.disconnect(); } catch {} _ro = null; }
  if (reason === "retry") {
    resetAmapLoader();
  }
  loadError.value = "";
  loadStage.value = "sdk";
  try {
    AMap = await useAmap();
    if (!AMap || typeof AMap !== "object") {
      throw new Error("高德 SDK 返回值异常（AMap 对象缺失）");
    }
  } catch (e: any) {
    loadStage.value = "error";
    loadError.value = e?.message || String(e || "加载高德 SDK 失败");
    console.error("[MapView] SDK 加载失败", e);
    return;
  }
  loadStage.value = "init";
  try {
    await waitForContainerSize(mapEl.value);
    map = new AMap.Map(mapEl.value, {
      zoom: 12,
      viewMode: "2D",
      center: [116.397, 39.908],
      // 明确 mapStyle 避免部分浏览器默认样式不生效（兼容 FF/Safari/Edge 最新稳定版）
      mapStyle: "amap://styles/normal",
      showLabel: true,
      animateEnable: true,
    });
    mapInstance.value = map;
    // ===== 容器尺寸与瓦片兜底 =====
    try {
      const resizeTwice = () => {
        try { map.resize && map.resize(); } catch {}
      };
      resizeTwice();
      setTimeout(resizeTwice, 50);
      setTimeout(resizeTwice, 300);
      setTimeout(resizeTwice, 1200);
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => resizeTwice());
        ro.observe(mapEl.value);
        _ro = ro;
        _cleanupFns.push(() => ro.disconnect());
      }
      setTimeout(() => {
        try {
          const cvs = (mapEl.value as any)?.querySelector?.("canvas");
          if (cvs && ((cvs.width|0) < 100 || (cvs.height|0) < 100)) {
            resizeTwice();
          }
        } catch {}
      }, 1500);
    } catch {}
    // complete 事件：瓦片全部就绪 → ready
    map.on("complete", () => { loadStage.value = "ready"; });
    // 首次初始化如果 8s 瓦片已经有任意一块显示，提前切 ready（避免 complete 偶发不触发）
    setTimeout(() => {
      if (loadStage.value === "init") loadStage.value = "ready";
    }, 8000);
    // resize 监听：窗口/布局变化时让 AMap 重新计算容器
    const handleResize = () => { try { map && map.resize && map.resize(); } catch {} };
    window.addEventListener("resize", handleResize);
    _cleanupFns.push(() => window.removeEventListener("resize", handleResize));
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => handleResize());
      ro.observe(mapEl.value);
      _cleanupFns.push(() => ro.disconnect());
    }
    mouseTool = new AMap.MouseTool(map);
    mouseTool.on("draw", (e: any) => onCreate(e.obj));
    map.addControl(new AMap.ToolBar());
    renderItems();
    updateSatellite();
  } catch (e: any) {
    loadStage.value = "error";
    loadError.value = e?.message || String(e || "地图初始化失败");
    console.error("[MapView] 地图渲染失败", e);
  }
}

function retryMapInit() { initMap("retry"); }

const mapDiagnostics = computed(() => {
  const el = mapEl.value;
  const rect = el ? el.getBoundingClientRect() : { width: 0, height: 0, top: 0, left: 0 };
  let glOk = "n/a"; let glRenderer = "";
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") as any) || (c.getContext("webgl") as any) || (c.getContext("experimental-webgl") as any);
    if (gl) {
      glOk = "OK";
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      glRenderer = dbg ? (gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || gl.getParameter(gl.RENDERER)) : "";
    } else glOk = "NO-WEBGL";
  } catch {}
  return {
    stage: loadStage.value,
    error: loadError.value,
    container: `${rect.width | 0}x${rect.height | 0}`,
    amapKey: (import.meta.env.VITE_AMAP_KEY as string)?.slice(0, 8) + "…",
    securitySet: !!(window as any)._AMAPSecurityConfig?.securityJsCode,
    AMap_defined: typeof (window as any).AMap !== "undefined",
    AMap_version: (typeof (window as any).AMap !== "undefined" && (window as any).AMap.version) || "",
    WebGL: glOk + (glRenderer ? ` (${glRenderer})` : ""),
  };
});

async function onCreate(overlay: any) {
  const type = (drawType || "marker") as "marker" | "route" | "polygon" | "circle" | "measure" | "area";
  const geom = geometryFromOverlay(type, overlay);
  // 关键修复：先调用 API 成功，再 close overlay（避免失败时标注丢失）
  try {
    const { data } = await api.createItem({
      type,
      name: "",
      note: "",
      geometry: geom,
      images: [],
    });
    // API 成功后关闭鼠标绘制工具
    mouseTool.close(true);
    mode.value = "select";
    drawType = "";

    store.upsertItem(data);
    // 入撤销历史栈
    pushHistory({ id: data.id, type: "create", item: data });
    // 先标记高亮，再渲染
    recentlyCreatedId.value = data.id;
    setTimeout(() => {
      if (recentlyCreatedId.value === data.id) recentlyCreatedId.value = null;
    }, 3000);
    store.select(data.id);
    renderItems();

    // 新建标注后的地图反馈
    const ov = overlays.get(data.id);
    if (ov) {
      const ll = firstLngLat(data.geometry);
      if (type === "marker" && ll) {
        map.setZoom(16, false, 300);
        map.setCenter(ll, false, 300);
      } else {
        map.setFitView(ov, false, [80, 80, 80, 80]);
      }
      if (ov.openInfoWindow) ov.emit("click");
    }
  } catch (e) {
    // API 失败：保留 overlay，提示用户重试
    console.error("创建标注失败", e);
    // 重新开启绘制模式让用户可以重试
    mode.value = type;
    const method = TOOL_METHOD[type];
    if (method) (mouseTool as any)[method]({ strokeColor: "#e53e3e", fillColor: "#e53e3e" });
  }
}

function makeOverlay(it: Item): any {
  const g = asGeometry(it.geometry);
  if (!g) return null;
  // 批量模式下才渲染「选中」选中态（避免常态下干扰）
  const isSel = batchMode.value && selectedIds.value.includes(it.id);
  let ov: any;
  if (it.type === "marker") {
    const opts = overlayOptions(g);
    const html = buildMarkerContent(it, {
      highlight: it.id === recentlyCreatedId.value,
      selected: isSel,
    });
    // marker 始终展示自定义卡片（提升视觉辨识度），无需 fallback 到默认图标
    ov = new AMap.Marker({
      ...opts,
      content: html,
      anchor: "bottom-center",
      offset: new AMap.Pixel(0, -12), // 让 badge 落在点位处，整体略上移
    });
  } else if (it.type === "route" || it.type === "measure") {
    const opts = overlayOptions(g);
    if (isSel) { opts.strokeColor = "#f59e0b"; opts.strokeWeight = 5; }
    ov = new AMap.Polyline(opts);
  } else if (it.type === "polygon" || it.type === "area") {
    const opts = overlayOptions(g);
    if (isSel) { opts.strokeColor = "#f59e0b"; opts.strokeWeight = 5; opts.fillColor = "#f59e0b"; opts.fillOpacity = 0.2; }
    ov = new AMap.Polygon(opts);
  } else if (it.type === "circle") {
    const opts = overlayOptions(g);
    if (isSel) { opts.strokeColor = "#f59e0b"; opts.strokeWeight = 5; opts.fillColor = "#f59e0b"; opts.fillOpacity = 0.2; }
    ov = new AMap.Circle(opts);
  }
  if (ov) {
    ov.setMap(map);
    ov.setExtData({ id: it.id });
    // 批量模式：点击 overlay 切换选中；普通模式：点击选中并打开 InfoWindow
    ov.on("click", () => {
      if (batchMode.value) store.toggleSelected(it.id);
      else store.select(it.id);
    });
  }
  return ov;
}

// 计算单个标注的渲染签名：内容未变则跳过重建（含高亮 / 批量选中态）
function itemSignature(it: Item): string {
  const imgs = (it.images || []).join(",");
  const hl = it.id === recentlyCreatedId.value ? "1" : "0";
  const sel = batchMode.value && selectedIds.value.includes(it.id) ? "1" : "0";
  const bm = batchMode.value ? "1" : "0";
  return [it.type, it.name ?? "", it.note ?? "", imgs, it.geometry, it.folder_id ?? "", hl, sel, bm].join("\u0001");
}

// 增量渲染：只新建/重建发生变化的 overlay，避免全量销毁重建（性能关键）
function renderItems() {
  if (!map) return;
  const visible = new Set<number>();

  for (const it of items.value) {
    let hidden = false;
    if (it.folder_id) hidden = hiddenFolders.value.includes(it.folder_id);
    else hidden = hideUngrouped.value;
    if (hidden) continue;
    visible.add(it.id);
    const sig = itemSignature(it);
    const ov = overlays.get(it.id);
    if (!ov) {
      const created = makeOverlay(it);
      if (created) {
        overlays.set(it.id, created);
        renderSignatures.set(it.id, sig);
      }
    } else if (renderSignatures.get(it.id) !== sig) {
      // 内容变化 → 移除旧 overlay 后重建
      ov.setMap(null);
      const created = makeOverlay(it);
      if (created) {
        overlays.set(it.id, created);
        renderSignatures.set(it.id, sig);
      } else {
        overlays.delete(it.id);
        renderSignatures.delete(it.id);
      }
    }
  }

  // 移除不再可见的 overlay
  for (const [id, ov] of overlays) {
    if (!visible.has(id)) {
      ov.setMap(null);
      overlays.delete(id);
      renderSignatures.delete(id);
    }
  }
}

// rAF 防抖：同一 tick 内多次变更合并为一次渲染
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderItems();
  });
}

function updateSatellite() {
  if (!map) return;
  if (satellite.value) {
    if (!satLayer) satLayer = new AMap.TileLayer.Satellite();
    satLayer.setMap(map);
  } else if (satLayer) {
    satLayer.setMap(null);
  }
}

onMounted(async () => {
  // 注册全局图片预览函数（供 buildMarkerContent 中的 onclick 调用）
  window.__showImgPreview = (src: string) => {
    const overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;background:rgba(0,0,0,.8);display:flex;align-items:center;justify-content:center;z-index:9999;cursor:pointer";
    const img = document.createElement("img");
    img.src = src;
    img.style.cssText =
      "max-width:90vw;max-height:90vh;border-radius:8px;box-shadow:0 4px 24px rgba(0,0,0,.5);cursor:default";
    overlay.appendChild(img);
    overlay.onclick = () => document.body.removeChild(overlay);
    document.body.appendChild(overlay);
  };

  // 先加载标注数据，确保侧边栏/列表不受地图初始化成败影响
  try {
    const { data } = await api.listItems();
    store.setItems(data);
  } catch (e) {
    console.error("拉取标注列表失败", e);
  }
  await nextTick();
  initMap("mount");

  // ---- 回归测试专用 DEV 钩子（DEV 构建注入；生产构建因 import.meta.env.DEV=false 被摇树移除，零运行时影响） ----
  if (import.meta.env.DEV) {
    (window as any).__lmDebug = {
      mapReady: () => !!map,
      overlayCount: () => overlays.size,
      renderSignatureCount: () => renderSignatures.size,
      itemCount: () => items.value.length,
      selectedId: () => selectedId.value,
      getItem: (id: number) => items.value.find((x: Item) => x.id === id) || null,
      select: (id: number | null) => store.select(id),
      upsert: (it: any) => { store.upsertItem(it); scheduleRender(); },
      remove: (id: number) => { store.removeItem(id); scheduleRender(); },
      setFolderHidden: (id: number, hidden: boolean) => store.setFolderVisibility(id, !hidden),
      setUngroupedHidden: (hidden: boolean) => store.setUngroupedVisibility(hidden),
      validItemCount: () => items.value.filter((it) => {
        try { const g = typeof it.geometry === "string" ? JSON.parse(it.geometry) : it.geometry; return !!g && typeof g === "object"; }
        catch { return false; }
      }).length,
      ungroupedCount: () => items.value.filter((it) => !it.folder_id).length,
      folderItemCount: (id: number) => items.value.filter((it) => it.folder_id === id).length,
      recentlyCreatedId: () => recentlyCreatedId.value,
      markNew: (id: number) => {
        recentlyCreatedId.value = id;
        setTimeout(() => { if (recentlyCreatedId.value === id) recentlyCreatedId.value = null; }, 3000);
        scheduleRender();
      },
      // mouseTool 诊断
      mouseToolState: () => ({
        exists: !!mouseTool,
        mode: mode.value,
        drawType: drawType,
        mapExists: !!map,
      }),
      testDraw: (type: string) => {
        try {
          startDraw(type);
          return { ok: true, mode: mode.value, drawType: drawType, hasMouseTool: !!mouseTool };
        } catch (e: any) {
          return { ok: false, error: e?.message };
        }
      },
    };
  }
});

// deep:true 确保 upsertItem（push/索引赋值）能触发重渲染；用 rAF 防抖合并同一 tick 的多次变更
watch(items, scheduleRender, { deep: true });
watch(satellite, updateSatellite);
watch(hiddenFolders, scheduleRender, { deep: true });
watch(hideUngrouped, scheduleRender);
// 高亮状态变化（新建/3秒后清除）时重新渲染，使卡片应用 lm-card-new 动画类
watch(recentlyCreatedId, scheduleRender);
// 批量选中集合 / 批量模式切换 → 重新渲染以更新选中态视觉（增量渲染只重建变化的 overlay）
watch(selectedIds, scheduleRender, { deep: true });
watch(batchMode, scheduleRender);

// 点击左侧标注列表时，地图自动平移到该标注位置
watch(selectedId, (id) => {
  if (!id || !map) return;
  const it = items.value.find((x: Item) => x.id === id);
  if (!it) return;
  const ll = firstLngLat(it.geometry);
  // 平滑移动到标注位置：单点 zoom 16，形状类 fitView
  const ov = overlays.get(id);
  if (it.type === "marker" && ll) {
    map.setCenter(ll, false, 200);
    map.setZoom(16, false, 200);
  } else if (ov) {
    map.setFitView(ov, false, [80, 80, 80, 80]);
  }
  // 同时打开对应 marker 的 InfoWindow
  if (ov && ov.emit) {
    ov.emit("click");
  }
});

onBeforeUnmount(() => {
  for (const fn of _cleanupFns) { try { fn(); } catch {} }
  _cleanupFns.length = 0;
  if (map) map.destroy();
  if (_ro) try { _ro.disconnect(); } catch {}
  if (_sdkRetryTimer) clearTimeout(_sdkRetryTimer);
  delete window.__showImgPreview;
});
</script>

<template>
  <div class="map-page">
    <!-- 顶部深色工具栏（与 demo 完全一致） -->
    <div id="toolbar">
      <span class="logo">label_maps</span>
      <button
        v-for="t in TOOLS"
        :key="t"
        :data-tool="t"
        :class="{ active: mode === t }"
        @click="startDraw(t)"
      >{{ t === "select" ? "选择" : TYPE_NAMES[t] }}</button>
      <button v-if="mode && mode !== 'select'" class="finish-btn" @click="cancelDraw">取消绘制</button>
      <span class="toolbar-divider"></span>
      <button :disabled="!undoStack.length" @click="undo" title="撤销 (Ctrl+Z)">撤销</button>
      <button :disabled="!redoStack.length" @click="redo" title="重做 (Ctrl+Y)">重做</button>
      <span class="toolbar-divider"></span>
      <button
        class="batch-btn"
        :class="{ active: batchMode }"
        :disabled="!!(mode && mode !== 'select')"
        @click="store.toggleBatchMode()"
        title="批量选择 / 取消"
      >批量</button>
    </div>

    <div class="body">
      <FolderTree :items="items" @select="store.select" @share="showShare = true" />

      <div class="map-wrap">
        <div ref="mapEl" class="map"></div>

        <!-- 地图加载中 / 错误 覆盖层（显示于瓦片层之上） -->
        <div v-if="loadStage !== 'ready'" class="lm-map-overlay">
          <div v-if="loadStage === 'sdk'" class="lm-map-banner">
            <div class="spinner"></div>
            <span>正在加载高德地图 SDK…</span>
          </div>
          <div v-else-if="loadStage === 'init'" class="lm-map-banner">
            <div class="spinner"></div>
            <span>正在初始化地图（请求瓦片）…</span>
          </div>
          <div v-else-if="loadStage === 'error'" class="lm-map-banner err">
            <strong>地图加载失败</strong>
            <code>{{ loadError || "未知错误" }}</code>
            <div class="row">
              <button class="btn primary" @click="retryMapInit">🔁 重新加载地图</button>
              <button class="btn ghost" @click="showDiagnostics = !showDiagnostics">
                {{ showDiagnostics ? "隐藏诊断信息" : "显示诊断信息" }}
              </button>
            </div>
            <pre v-if="showDiagnostics">{{ JSON.stringify(mapDiagnostics, null, 2) }}</pre>
          </div>
          <div v-else class="lm-map-banner warn">
            <span>地图尚未就绪（{{ loadStage }}）</span>
            <button class="btn primary" @click="retryMapInit">重新加载</button>
          </div>
        </div>

        <MapSearch :map="mapInstance" />

        <!-- 右上角地图控件：卫星图层（复刻 demo 右上角风格；分享已归入左侧栏） -->
        <div class="map-controls">
          <button class="lm-layer-toggle" :class="{ active: satellite }" @click="store.toggleSatellite()">
            {{ satellite ? "标准" : "卫星" }}
          </button>
        </div>
      </div>
    </div>

    <ShareDialog v-if="showShare" :items="items" @close="showShare = false" />

    <!-- 批量选择模式：底部操作条 -->
    <BatchPanel
      v-if="batchMode"
      :selectable-ids="selectableIds"
      :picked-coord="pickedCoord"
      @exit="onBatchExit"
      @select-all="onBatchSelectAll"
      @clear="onBatchClear"
      @delete="onBatchDelete"
      @move-group="onMoveGroup"
      @move-coords="onMoveCoords"
      @request-pick="startPick"
    />

    <!-- 地图点选坐标提示（批量移动到坐标时） -->
    <div v-if="pickMode" class="lm-pick-hint">
      📍 请在地图上点击选择目标位置
    </div>

    <!-- 操作结果提示 -->
    <div v-if="toast" class="lm-toast" :class="'lm-toast-' + toast.type">{{ toast.msg }}</div>
  </div>
</template>

<style scoped>
.map-page { display: flex; flex-direction: column; height: 100%; }

/* ===== 顶部工具栏：复刻 demo #toolbar ===== */
#toolbar {
  flex: none;
  height: 48px; background: #1f2937; color: #fff;
  display: flex; align-items: center; gap: 6px; padding: 0 12px;
  position: relative; z-index: 1000;
}
#toolbar .logo { font-weight: 700; font-size: 15px; margin-right: 8px; }
#toolbar button {
  background: #374151; color: #fff; border: none;
  padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 13px; transition: all .15s;
}
#toolbar button:hover { background: #4b5563; }
#toolbar button.active { background: #2563eb; box-shadow: 0 0 0 2px rgba(37,99,235,.4); }
#toolbar button.finish-btn { background: #16a34a; }
#toolbar button.finish-btn:hover { background: #15803d; }
#toolbar button.batch-btn { background: #7c3aed; }
#toolbar button.batch-btn:hover { background: #6d28d9; }
#toolbar button.batch-btn.active { background: #f59e0b; color: #1f2937; box-shadow: 0 0 0 2px rgba(245,158,11,.45); }
#toolbar .toolbar-divider {
  width: 1px; height: 20px; background: #4b5563; margin: 0 6px; display: inline-block;
}
#toolbar button:disabled { opacity: 0.4; cursor: not-allowed; }
#toolbar button:disabled:hover { background: #374151; }

/* ===== 主体：左侧栏(300px 固定) + 地图(弹性) ===== */
.body { flex: 1; display: flex; min-height: 0; }
.map-wrap { position: relative; flex: 1; min-width: 0; }
.map { position: absolute; inset: 0; }

/* ===== 右上角地图控件（复刻 demo .lm-layer-toggle） ===== */
.map-controls {
  position: absolute; top: 12px; right: 12px; z-index: 900;
  display: flex; gap: 6px;
}
.lm-layer-toggle {
  background: #1f2937; color: #fff; border: none;
  padding: 7px 13px; border-radius: 6px; cursor: pointer;
  font-size: 13px; font-weight: 500;
  box-shadow: 0 2px 6px rgba(0,0,0,.35); transition: all .15s;
}
.lm-layer-toggle:hover { background: #374151; }
.lm-layer-toggle.active { background: #2563eb; box-shadow: 0 0 0 2px rgba(37,99,235,.4); }

/* ===== 地图加载 / 错误 覆盖层 ===== */
.lm-map-overlay {
  position: absolute; inset: 0; z-index: 950;
  background: rgba(249, 250, 251, 0.55);
  display: flex; align-items: center; justify-content: center;
  pointer-events: auto;
}
.lm-map-banner {
  background: #fff;
  padding: 16px 20px;
  border-radius: 10px;
  box-shadow: 0 12px 40px rgba(15, 23, 42, 0.18);
  min-width: 280px; max-width: min(540px, 80vw);
  display: flex; flex-direction: column; gap: 10px; align-items: center;
  color: #1f2937; font-size: 14px;
}
.lm-map-banner.err { border: 1px solid #fee2e2; }
.lm-map-banner.warn { border: 1px solid #fde68a; }
.lm-map-banner code {
  background: #f3f4f6; padding: 6px 10px; border-radius: 6px;
  color: #b91c1c; word-break: break-all; font-size: 12.5px;
  align-self: stretch;
}
.lm-map-banner .row { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.lm-map-banner pre {
  margin: 0; align-self: stretch;
  background: #0f172a; color: #e2e8f0; padding: 10px 12px;
  border-radius: 6px; font-size: 12px; max-height: 300px; overflow: auto;
}
.lm-map-banner .btn {
  padding: 6px 14px; border-radius: 6px; cursor: pointer;
  font-size: 13px; border: none; transition: all .15s;
}
.lm-map-banner .btn.primary { background: #2563eb; color: #fff; }
.lm-map-banner .btn.primary:hover { background: #1d4ed8; }
.lm-map-banner .btn.ghost { background: #e5e7eb; color: #1f2937; }
.lm-map-banner .btn.ghost:hover { background: #d1d5db; }
.spinner {
  width: 18px; height: 18px;
  border: 3px solid #c7d2fe;
  border-top-color: #4f46e5;
  border-radius: 50%;
  animation: lm-spin 0.7s linear infinite;
  display: inline-block;
  margin-right: 8px; vertical-align: middle;
}
@keyframes lm-spin { to { transform: rotate(360deg); } }
.lm-map-banner > *:first-child { display: inline-flex; align-items: center; }

/* ===== 地图点选坐标提示 ===== */
.lm-pick-hint {
  position: fixed; top: 60px; left: 50%; transform: translateX(-50%);
  z-index: 1200; background: #f59e0b; color: #1f2937;
  padding: 8px 16px; border-radius: 20px; font-size: 13px; font-weight: 600;
  box-shadow: 0 4px 14px rgba(0,0,0,.25); pointer-events: none;
}

/* ===== 操作结果提示（toast） ===== */
.lm-toast {
  position: fixed; bottom: 28px; left: 50%; transform: translateX(-50%);
  z-index: 1300; padding: 10px 18px; border-radius: 8px;
  font-size: 14px; font-weight: 600; color: #fff;
  box-shadow: 0 6px 20px rgba(0,0,0,.28);
  animation: lm-toast-in .2s ease-out;
  max-width: 90vw;
}
.lm-toast-info { background: #334155; }
.lm-toast-success { background: #16a34a; }
.lm-toast-warn { background: #d97706; }
.lm-toast-error { background: #dc2626; }
@keyframes lm-toast-in { from { opacity: 0; transform: translate(-50%, 10px); } to { opacity: 1; transform: translate(-50%, 0); } }
</style>
