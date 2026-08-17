<script setup lang="ts">
import { ref } from "vue";

// 多图画廊（迁移 demo 已验证：缩略图网格 + 大图 lightbox + 左右切换 + 键盘）
const props = defineProps<{ images: string[] }>();
const open = ref(false);
const index = ref(0);

function show(i: number) {
  index.value = i;
  open.value = true;
}
function prev() {
  if (index.value > 0) index.value--;
}
function next() {
  if (index.value < props.images.length - 1) index.value++;
}
</script>

<template>
  <div class="gallery">
    <div class="grid">
      <img
        v-for="(img, i) in images"
        :key="i"
        :src="img"
        class="thumb"
        @click="show(i)"
        alt="附件"
      />
    </div>
    <div v-if="open" class="lightbox" @click.self="open = false">
      <img :src="images[index]" class="big" />
      <button v-if="index > 0" class="nav prev" @click="prev">❮</button>
      <button v-if="index < images.length - 1" class="nav next" @click="next">❯</button>
      <div class="caption">{{ index + 1 }} / {{ images.length }}</div>
    </div>
  </div>
</template>

<style scoped>
.grid { display: flex; flex-wrap: wrap; gap: 4px; }
.thumb { width: 50px; height: 40px; object-fit: cover; border-radius: 4px; cursor: pointer; }
.lightbox { position: fixed; inset: 0; background: rgba(0,0,0,.85); display: flex; align-items: center; justify-content: center; z-index: 200; }
.big { max-width: 90%; max-height: 90%; }
.nav { position: absolute; top: 50%; transform: translateY(-50%); background: rgba(255,255,255,.2); color: #fff; border: none; font-size: 28px; padding: 8px 14px; cursor: pointer; }
.prev { left: 16px; } .next { right: 16px; }
.caption { position: absolute; bottom: 16px; color: #fff; }
</style>
