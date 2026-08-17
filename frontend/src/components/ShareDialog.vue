<script setup lang="ts">
import { ref } from "vue";
import { api, Item } from "@/api";

// 选择性分享：勾选要分享的标注（非全量，确认结论）
const props = defineProps<{ items: Item[] }>();
const emit = defineEmits<{ (e: "close"): void }>();
const checked = ref<Record<number, boolean>>({});
const shareUrl = ref("");

async function confirm() {
  const ids = props.items.filter((i) => checked.value[i.id]).map((i) => i.id);
  if (!ids.length) return;
  const { data } = await api.createShare(ids);
  shareUrl.value = data.url; // /s/{token}，30 天有效期
}

// TODO: APP 内调微信 SDK 分享卡片（分享到会话/朋友圈）
function shareToWechat() {
  // 占位：Capacitor 桥接原生分享，或 H5 调微信 JS-SDK
}
</script>

<template>
  <div class="share-mask" @click.self="emit('close')">
    <div class="share-dialog">
      <div class="title">选择性分享</div>
      <div class="list">
        <label v-for="i in items" :key="i.id">
          <input type="checkbox" v-model="checked[i.id]" /> {{ i.name || i.type }}
        </label>
      </div>
      <div v-if="shareUrl" class="result">
        分享链接（30 天有效）：<br /><a :href="shareUrl">{{ shareUrl }}</a>
        <button @click="shareToWechat">微信分享</button>
      </div>
      <div class="actions">
        <button @click="confirm">生成链接</button>
        <button @click="emit('close')">关闭</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.share-mask { position: fixed; inset: 0; background: rgba(0,0,0,.4); display: flex; align-items: center; justify-content: center; z-index: 100; }
.share-dialog { background: #fff; border-radius: 10px; padding: 16px; width: 320px; max-height: 70%; overflow: auto; }
.title { font-weight: 600; margin-bottom: 12px; }
.list { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
.actions { display: flex; gap: 8px; justify-content: flex-end; }
</style>
