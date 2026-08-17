<script setup lang="ts">
import { onMounted, ref, computed, onBeforeUnmount, nextTick } from "vue";
import { useRoute } from "vue-router";
import { useAmap, resetAmapLoader } from "@/composables/useAmap";
import { api } from "@/api";
import {
  asGeometry,
  overlayOptions,
  firstLngLat,
  TYPE_NAMES,
  escapeHtml,
  typeName,
  getItemImages,
} from "@/utils/items";
import ImageGallery from "@/components/ImageGallery.vue";
import AmapNavButton from "@/components/AmapNavButton.vue";

const route = useRoute();
const mapEl = ref<HTMLElement>();
const payload = ref<any>(null);
const selected = ref<any>(null);
const selectedIdx = ref<number | null>(null);
let AMap: any = null;
let map: any = null;
const overlays = new Map<number, any>();
const divsByIdx = new Map();

// 状态与UI
type MapLoadStage = "idle" | "sdk" | "init" | "ready" | "error";
const loadStage = ref<MapLoadStage>("idle");
const loadError = ref<string>("");
const showDiagnostics = ref(false);
let _ro: ResizeObserver | null = null;

function waitForContainerSize(el: HTMLElement | undefined, minW = 100, minH = 100): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!el) return reject(new Error("地图容器不存在"));
    const deadline = Date.now() + 8000;
    let observer: ResizeObserver | null = null;
    let timer: any = null;
    const check = () => {
      const r = el.getBoundingClientRect();
      if (r.width >= minW && r.height >= minH) return true;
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
        reject(new Error(`地图容器尺寸过小（${r.width | 0}x${r.height | 0}）`));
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

async function initMap(reason: "mount" | "retry" = "mount") {
  if (!mapEl.value) return;
  if (reason === "retry") {
    try { if (map) map.destroy(); } catch {}
    map = null; overlays.clear();
    resetAmapLoader();
  }
  loadError.value = "";
  loadStage.value = "sdk";
  try {
    AMap = await useAmap();
    if (!AMap || typeof AMap !== "object") throw new Error("SDK 返回值异常（AMap 缺失）");
  } catch (e: any) {
    loadStage.value = "error";
    loadError.value = e?.message || String(e || "加载高德 SDK 失败");
    return;
  }
  loadStage.value = "init";
  try {
    await waitForContainerSize(mapEl.value);
    map = new AMap.Map(mapEl.value, {
      zoom: 12,
      viewMode: "2D",
      center: [116.397, 39.908],
      mapStyle: "amap://styles/normal",
      showLabel: true,
    });
    map.on("complete", () => { loadStage.value = "ready"; });
    setTimeout(() => { if (loadStage.value === "init") loadStage.value = "ready"; }, 8000);
    // 弹性布局 canvas 尺寸兜底（兼容 Firefox/Safari/Edge 最新稳定版）
    try {
      const resizeTwice = () => { try { map.resize && map.resize(); } catch {} };
      resizeTwice();
      setTimeout(resizeTwice, 50);
      setTimeout(resizeTwice, 300);
      setTimeout(resizeTwice, 1200);
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => resizeTwice());
        ro.observe(mapEl.value);
        onBeforeUnmount(() => ro.disconnect());
      }
      setTimeout(() => {
        try {
          const cvs = (mapEl.value as any)?.querySelector?.("canvas");
          if (cvs && ((cvs.width|0) < 100 || (cvs.height|0) < 100)) resizeTwice();
        } catch {}
      }, 1500);
    } catch {}
    const handleResize = () => { try { map && map.resize && map.resize(); } catch {} };
    window.addEventListener("resize", handleResize);
    onBeforeUnmount(() => window.removeEventListener("resize", handleResize));
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => handleResize());
      ro.observe(mapEl.value);
      onBeforeUnmount(() => ro.disconnect());
    }
    if (payload.value?.items?.length) {
      const overlayArr: any[] = [];
      for (const it of payload.value.items) {
        const created = makeOverlay(it);
        if (created) {
          overlays.set(it.id, created);
          overlayArr.push(created);
        }
      }
      if (overlayArr.length) {
        map.setFitView(overlayArr, false, [80, 80, 80, 80]);
      }
    }
  } catch (e: any) {
    loadStage.value = "error";
    loadError.value = e?.message || String(e || "地图初始化失败");
  }
}

function retryMapInit() { initMap("retry"); }

const mapDiagnostics = computed(() => {
  const el = mapEl.value;
  const rect = el ? el.getBoundingClientRect() : { width: 0, height: 0 };
  let glOk = "n/a", glRenderer = "";
  try {
    const c = document.createElement("canvas") as any;
    const gl = c.getContext("webgl2") || c.getContext("webgl") || c.getContext("experimental-webgl");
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
    AMap_defined: typeof (window as any).AMap !== "undefined",
    AMap_version: (typeof (window as any).AMap !== "undefined" && (window as any).AMap.version) || "",
    WebGL: glOk + (glRenderer ? ` (${glRenderer})` : ""),
  };
});

function makeOverlay(it: any): any {
  const g = asGeometry(it.geometry);
  if (!g) return null;
  let ov: any;
  if (it.type === "marker") {
    const opts = overlayOptions(g);
    const imgs = getItemImages(it);
    if (imgs.length) {
      const icon = new AMap.Icon({
        image: imgs[0],
        size: new AMap.Size(72, 72),
        imageSize: new AMap.Size(72, 72),
      });
      ov = new AMap.Marker({
        ...opts,
        icon,
        anchor: "bottom-center",
        offset: new AMap.Pixel(0, -6),
      });
    } else {
      ov = new AMap.Marker({
        ...opts,
      });
    }
  } else if (it.type === "route" || it.type === "measure") {
    ov = new AMap.Polyline(overlayOptions(g));
  } else if (it.type === "polygon" || it.type === "area") {
    ov = new AMap.Polygon(overlayOptions(g));
  } else if (it.type === "circle") {
    ov = new AMap.Circle(overlayOptions(g));
  }
  if (ov) {
    ov.setMap(map);
    ov.setExtData({ id: it.id });
    ov.on("click", () => {
      selectedIdx.value = it.id;
      openItem(it);
      if (it.type === "marker") {
        showInfoWindow(it, ov);
      }
    });
  }
  return ov;
}

let infoWindow: any = null;
function showInfoWindow(it: any, marker: any) {
  if (!AMap || !map) return;
  if (infoWindow) infoWindow.close();
  const imgs = getItemImages(it);
  let content = `<div style="padding:8px;min-width:180px;max-width:260px;">`;
  content += `<div style="font-weight:600;margin-bottom:4px;">${escapeHtml(it.name || "未命名标注")}</div>`;
  if (it.note) content += `<div style="font-size:12px;color:#6b7280;margin-bottom:6px;">${escapeHtml(it.note)}</div>`;
  if (imgs.length) {
    content += `<img src="${escapeHtml(imgs[0])}" style="width:100%;max-height:160px;object-fit:cover;border-radius:4px;" />`;
  }
  content += `</div>`;
  infoWindow = new AMap.InfoWindow({
    content,
    offset: new AMap.Pixel(0, -30),
  });
  infoWindow.open(map, marker.getPosition());
}

function openItem(it: any) {
  selected.value = it;
}

function onListItemClick(it: any) {
  selectedIdx.value = it.id;
  openItem(it);
  const ov = overlays.get(it.id);
  if (!ov || !map) return;
  const ll = firstLngLat(it.geometry);
  if (it.type === "marker" && ll) {
    map.setCenter(ll, false, 200);
    map.setZoom(16, false, 200);
    if (it.type === "marker") showInfoWindow(it, ov);
  } else {
    map.setFitView(ov, false, [80, 80, 80, 80]);
  }
}

onMounted(async () => {
  try {
    const { data } = await api.getShare(route.params.token as string);
    payload.value = data;
  } catch (e) {
    loadStage.value = "error";
    loadError.value = "获取分享内容失败：" + (e as any)?.message;
    return;
  }
  await nextTick();
  initMap("mount");
});

onBeforeUnmount(() => {
  if (_ro) try { _ro.disconnect(); } catch {}
  if (map) try { map.destroy(); } catch {}
});
</script>

<template>
  <div class="readonly-page">
    <div ref="mapEl" class="map"></div>

    <div v-if="loadStage !== 'ready'" class="lm-map-overlay">
      <div v-if="loadStage === 'sdk'" class="lm-map-banner">
        <div class="spinner"></div><span>正在加载高德 SDK…</span>
      </div>
      <div v-else-if="loadStage === 'init'" class="lm-map-banner">
        <div class="spinner"></div><span>正在初始化地图…</span>
      </div>
      <div v-else-if="loadStage === 'error'" class="lm-map-banner err">
        <strong>地图加载失败</strong>
        <code>{{ loadError || "未知错误" }}</code>
        <div class="row">
          <button class="btn primary" @click="retryMapInit">🔁 重新加载</button>
          <button class="btn ghost" @click="showDiagnostics = !showDiagnostics">
            {{ showDiagnostics ? "隐藏诊断信息" : "诊断信息" }}
          </button>
        </div>
        <pre v-if="showDiagnostics">{{ JSON.stringify(mapDiagnostics, null, 2) }}</pre>
      </div>
    </div>

    <div v-if="payload" class="item-list">
      <div class="list-header">
        <h3 v-if="payload.title">{{ payload.title }}</h3>
        <h3 v-else>分享的标注</h3>
        <span class="count">{{ payload.items?.length || 0 }} 项</span>
      </div>
      <div class="list-body">
        <div
          v-for="it in payload.items"
          :key="it.id"
          class="list-item"
          :class="{ selected: it.id === selectedIdx }"
          @click="onListItemClick(it)"
        >
          <span class="type-tag" :class="'type-' + it.type">{{ typeName(it.type) }}</span>
          <strong>{{ it.name || "未命名" }}</strong>
          <div v-if="it.note" class="list-note">{{ it.note }}</div>
        </div>
      </div>
    </div>

    <div v-if="selected" class="detail">
      <h3>{{ selected.name || "未命名标注" }}</h3>
      <p v-if="selected.note">{{ selected.note }}</p>
      <ImageGallery :images="selected.images" />
      <AmapNavButton :geometry="selected.geometry" :name="selected.name" />
    </div>
  </div>
</template>

<style scoped>
.readonly-page { position: relative; height: 100%; }
.map { position: absolute; inset: 0; }

.item-list {
  position: absolute;
  top: 12px;
  left: 12px;
  width: 260px;
  max-height: calc(100% - 24px);
  background: #fff;
  border-radius: 8px;
  box-shadow: 0 2px 12px rgba(0,0,0,.15);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  z-index: 100;
}
.list-header {
  padding: 12px;
  border-bottom: 1px solid #e5e7eb;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.list-header h3 {
  margin: 0;
  font-size: 15px;
  color: #1f2937;
}
.list-header .count {
  font-size: 12px;
  color: #9ca3af;
  background: #f3f4f6;
  padding: 2px 8px;
  border-radius: 10px;
}
.list-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
}
.list-item {
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
  margin-bottom: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 13px;
  color: #1f2937;
}
.list-item:hover { background: #eef2ff; }
.list-item.selected { background: #dbeafe; box-shadow: 0 0 0 2px rgba(37,99,235,.25) inset; }
.list-note {
  flex-basis: 100%;
  font-size: 12px;
  color: #6b7280;
  margin-top: 2px;
  word-break: break-all;
  overflow-wrap: break-word;
}

.type-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  margin-right: 6px;
  flex: none;
}
.type-marker { background: #dbeafe; color: #1d4ed8; }
.type-route { background: #fef3c7; color: #b45309; }
.type-polygon { background: #dcfce7; color: #16a34a; }
.type-circle { background: #ede9fe; color: #6d28d9; }
.type-measure { background: #ffedd5; color: #c2410c; }
.type-area { background: #fce7f3; color: #be185d; }

.detail {
  position: absolute;
  left: 12px;
  bottom: 12px;
  right: 12px;
  background: #fff;
  border-radius: 8px;
  padding: 12px;
  box-shadow: 0 2px 12px rgba(0,0,0,.15);
  z-index: 100;
  max-height: 40vh;
  overflow-y: auto;
}
.detail h3 { margin: 0 0 8px; font-size: 16px; color: #1f2937; }
.detail p { margin: 0 0 8px; color: #4b5563; white-space: pre-wrap; font-size: 13px; }

/* 加载 / 错误覆盖层 */
.lm-map-overlay {
  position: absolute; inset: 0; z-index: 200;
  background: rgba(249, 250, 251, 0.55);
  display: flex; align-items: center; justify-content: center;
}
.lm-map-banner {
  background: #fff;
  padding: 14px 18px;
  border-radius: 10px;
  box-shadow: 0 12px 40px rgba(15, 23, 42, 0.18);
  min-width: 260px; max-width: min(520px, 80vw);
  display: flex; flex-direction: column; gap: 8px; align-items: center;
  color: #1f2937; font-size: 14px;
}
.lm-map-banner.err { border: 1px solid #fee2e2; }
.lm-map-banner code {
  background: #f3f4f6; padding: 6px 10px; border-radius: 6px;
  color: #b91c1c; word-break: break-all; font-size: 12.5px;
  align-self: stretch;
}
.lm-map-banner .row { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.lm-map-banner pre {
  margin: 0; align-self: stretch;
  background: #0f172a; color: #e2e8f0; padding: 10px 12px;
  border-radius: 6px; font-size: 12px; max-height: 260px; overflow: auto;
}
.lm-map-banner .btn { padding: 6px 14px; border-radius: 6px; cursor: pointer; font-size: 13px; border: none; }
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
  display: inline-block; margin-right: 8px; vertical-align: middle;
}
@keyframes lm-spin { to { transform: rotate(360deg); } }
.lm-map-banner > *:first-child { display: inline-flex; align-items: center; }
</style>
