<script setup lang="ts">
import { ref, onMounted, watch } from "vue";

const props = defineProps<{ map: any | null }>();
const keyword = ref("");
const results = ref<any[]>([]);
const showResults = ref(false);
const searching = ref(false);
let placeSearch: any = null;
let searchMarker: any = null;
let infoWindow: any = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

// 初始化 PlaceSearch（map 可用时立即执行）
function tryInit() {
  if (props.map && window.AMap && !placeSearch) {
    initPlaceSearch();
  }
}

onMounted(tryInit);

// 关键修复：watch map prop，解决异步初始化时序问题
watch(() => props.map, tryInit);

function initPlaceSearch() {
  if (!window.AMap || !props.map) return;
  placeSearch = new window.AMap.PlaceSearch({
    city: "全国",
    pageSize: 8,
    pageIndex: 1,
    // 用 base 而非 all：all 会拉取图片/评论/电话等全量扩展数据，响应慢 3-5 倍
    extensions: "base",
  });
}

async function onSearch() {
  const q = keyword.value.trim();
  if (!q || !placeSearch || searching.value) return;
  searching.value = true;
  try {
    const data = await new Promise<any[]>((resolve, reject) => {
      // 设置超时防止卡死（base 模式通常 500ms 内返回）
      const timer = setTimeout(() => resolve([]), 3000);
      placeSearch.search(q, (status: string, result: any) => {
        clearTimeout(timer);
        if (status === "complete" && result.poiList) {
          resolve(result.poiList.pois || []);
        } else if (status === "no_data") {
          resolve([]);
        } else {
          resolve([]);
        }
      });
    });
    results.value = data;
    showResults.value = results.value.length > 0;
  } catch (e) {
    results.value = [];
    showResults.value = false;
  } finally {
    searching.value = false;
  }
}

// 防抖搜索（200ms，比之前 300ms 更快响应）
function debouncedSearch() {
  const q = keyword.value.trim();
  // 少于 2 个字符不发请求，避免单字触发无效搜索
  if (q.length < 2) {
    results.value = [];
    showResults.value = false;
    return;
  }
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(onSearch, 200);
}

function selectPoi(poi: any) {
  if (!props.map || !poi.location) return;
  const lngLat = [poi.location.lng, poi.location.lat];

  // 立即清除旧标记（防止累积导致卡顿）
  clearSearchOverlay();

  // 先定位再缩放，避免动画冲突
  props.map.setCenter(lngLat);
  props.map.setZoom(16, false);  // false = 无动画，立即生效

  showResults.value = false;
  keyword.value = poi.name;

  // 添加红色定位标记
  if (!window.AMap) return;
  searchMarker = new window.AMap.Marker({
    position: lngLat,
    content: '<div style="width:16px;height:22px;background:#e53e3e;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.3);"></div>',
    anchor: "bottom-center",
    zIndex: 920,
  });
  searchMarker.setMap(props.map);

  // 信息窗（显示 POI 名称 + 地址）
  infoWindow = new window.AMap.InfoWindow({
    content: `<div style="padding:8px 12px;min-width:140px;font-size:13px;line-height:1.6">
      <div style="font-weight:600;color:#1f2937;margin-bottom:4px">${poi.name || ""}</div>
      <div style="color:#6b7280;font-size:12px">${poi.address || poi.cityname || ""}</div>
    </div>`,
    offset: new window.AMap.Pixel(0, -35),
    closeWhenClickMap: true,
  });
  infoWindow.open(props.map, lngLat);
}

function clearSearchOverlay() {
  if (searchMarker) { searchMarker.setMap(null); searchMarker = null; }
  if (infoWindow) { try { infoWindow.close(); } catch(e) {} infoWindow = null; }
}

function onInputKeydown(e: KeyboardEvent) {
  if (e.key === "Enter") { e.preventDefault(); onSearch(); }
}

function onBlur() {
  setTimeout(() => { showResults.value = false; }, 200);
}
</script>

<template>
  <div class="map-search">
    <div class="map-search-input-wrap">
      <span class="search-icon">🔍</span>
      <input
        v-model="keyword"
        class="map-search-input"
        type="text"
        placeholder="搜索地址 / 地点 / POI"
        @keydown="onInputKeydown"
        @input="debouncedSearch"
        @focus="showResults = results.length > 0"
        @blur="onBlur"
      />
      <button v-if="keyword" class="search-clear" @click="keyword = ''; results = []; showResults = false">✕</button>
      <button class="search-go" @click="onSearch" :disabled="searching">搜索</button>
    </div>
    <!-- 搜索结果下拉 -->
    <div v-if="showResults && results.length" class="search-results">
      <div
        v-for="(poi, i) in results"
        :key="i"
        class="search-result-item"
        @mousedown.prevent="selectPoi(poi)"
      >
        <div class="poi-name">{{ poi.name }}</div>
        <div class="poi-address">{{ poi.address || poi.cityname || "" }}</div>
      </div>
      <div v-if="!results.length" class="search-empty">无匹配结果</div>
    </div>
  </div>
</template>

<style scoped>
.map-search {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 910;
  width: 280px;
}
.map-search-input-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  background: #fff;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  padding: 7px 10px;
  box-shadow: 0 2px 8px rgba(0,0,0,.12);
  transition: border-color .15s, box-shadow .15s;
}
.map-search-input-wrap:focus-within {
  border-color: #2563eb;
  box-shadow: 0 0 0 2px rgba(37,99,235,.15);
}
.search-icon { font-size: 14px; flex-shrink: 0; opacity: 0.6; }
.map-search-input {
  flex: 1;
  border: none;
  outline: none;
  font-size: 13px;
  background: transparent;
  min-width: 0;
}
.search-clear {
  flex-shrink: 0;
  background: none;
  border: none;
  font-size: 14px;
  cursor: pointer;
  color: #9ca3af;
  padding: 0 2px;
}
.search-clear:hover { color: #374151; }
.search-go {
  flex-shrink: 0;
  background: #2563eb; color: #fff; border: none;
  padding: 5px 10px; border-radius: 6px; cursor: pointer;
  font-size: 12px; font-weight: 600;
}
.search-go:hover { background: #1d4ed8; }

.search-results {
  margin-top: 4px;
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  box-shadow: 0 4px 12px rgba(0,0,0,.12);
  max-height: 260px;
  overflow-y: auto;
}
.search-result-item {
  padding: 10px 12px;
  cursor: pointer;
  border-bottom: 1px solid #f1f5f9;
  transition: background .1s;
}
.search-result-item:last-child { border-bottom: none; }
.search-result-item:hover { background: #eff6ff; }
.poi-name { font-size: 13px; font-weight: 600; color: #1f2937; }
.poi-address { font-size: 11px; color: #6b7280; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.search-empty { padding: 12px; text-align: center; color: #9ca3af; font-size: 13px; }
</style>
