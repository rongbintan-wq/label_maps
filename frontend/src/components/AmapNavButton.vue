<script setup lang="ts">
import { computed } from "vue";
import { firstLngLat } from "@/utils/items";

// 新增功能：点击标注 → 跳高德地图导航（编辑视图 + 朋友只读页复用）
const props = defineProps<{ geometry: any; name?: string | null }>();

// 从几何取首点（兼容 point/line/polygon/circle/rectangle 统一格式）
const lngLat = computed<[number, number] | null>(() => firstLngLat(props.geometry));

function openNav() {
  if (!lngLat.value) return;
  const [lng, lat] = lngLat.value;
  // 优先唤起高德 APP，未装回落网页版（见 backend/app/utils/amap.py）
  const url = `https://uri.amap.com/navigation?to=${lng},${lat},${encodeURIComponent(
    props.name || ""
  )}&mode=car&src=label_maps&coordinate=gaode&callnative=1`;
  window.open(url, "_blank");
}
</script>

<template>
  <button class="nav-btn" @click="openNav">在高德地图打开</button>
</template>

<style scoped>
.nav-btn { margin-top: 8px; padding: 8px 12px; border: none; border-radius: 6px; background: #07c160; color: #fff; cursor: pointer; }
</style>
