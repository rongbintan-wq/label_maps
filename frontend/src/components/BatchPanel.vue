<script setup lang="ts">
import { ref, computed, onMounted, watch } from "vue";
import { storeToRefs } from "pinia";
import { useAppStore } from "@/store";
import { api } from "@/api";

const props = defineProps<{
  selectableIds: number[];
  pickedCoord: { lng: number; lat: number } | null;
}>();
const emit = defineEmits<{
  (e: "exit"): void;
  (e: "select-all"): void;
  (e: "clear"): void;
  (e: "delete"): void;
  (e: "move-group", folderId: number | null): void;
  (e: "move-coords", target: { lng: number; lat: number }): void;
  (e: "request-pick"): void;
}>();

const store = useAppStore();
const { selectedIds } = storeToRefs(store);
const count = computed(() => selectedIds.value.length);

// ===== 移动对话框 =====
const showMove = ref(false);
const moveTab = ref<"group" | "coords">("group");
const folders = ref<{ id: number; name: string; depth: number }[]>([]);
const targetFolder = ref<number | null>(null); // null = 未分组
const lngInput = ref("");
const latInput = ref("");
const moveError = ref("");

async function openMove() {
  moveError.value = "";
  showMove.value = true;
  if (!folders.value.length) {
    try {
      const { data } = await api.folderTree();
      folders.value = flatten(data);
    } catch (e) {
      console.error("加载分组树失败", e);
    }
  }
}
function flatten(nodes: any[], depth = 0, acc: { id: number; name: string; depth: number }[] = []) {
  for (const n of nodes || []) {
    acc.push({ id: n.id, name: "　".repeat(depth) + "📁 " + n.name, depth });
    if (n.children && n.children.length) flatten(n.children, depth + 1, acc);
  }
  return acc;
}
function confirmMove() {
  if (moveTab.value === "group") {
    emit("move-group", targetFolder.value);
    closeMove();
  } else {
    let target: { lng: number; lat: number } | null = null;
    if (props.pickedCoord) {
      target = { lng: props.pickedCoord.lng, lat: props.pickedCoord.lat };
    } else {
      const lng = parseFloat(lngInput.value);
      const lat = parseFloat(latInput.value);
      if (!isFinite(lng) || !isFinite(lat)) {
        moveError.value = "请输入有效的经度 / 纬度";
        return;
      }
      target = { lng, lat };
    }
    emit("move-coords", target);
    closeMove();
  }
}
function closeMove() {
  showMove.value = false;
  moveError.value = "";
}

// 地图点选坐标回填到输入框
watch(
  () => props.pickedCoord,
  (c) => {
    if (c) {
      lngInput.value = String(c.lng);
      latInput.value = String(c.lat);
    }
  }
);

// ===== 删除确认 =====
const showDelConfirm = ref(false);
function openDelConfirm() {
  showDelConfirm.value = true;
}
function confirmDelete() {
  emit("delete");
  showDelConfirm.value = false;
}
</script>

<template>
  <div class="lm-batch-bar">
    <span class="lm-batch-count">
      已选 <strong>{{ count }}</strong> 项
    </span>
    <span class="lm-batch-divider"></span>
    <button class="lm-batch-btn" :disabled="!selectableIds.length" @click="emit('select-all')">
      全选
    </button>
    <button class="lm-batch-btn" :disabled="!count" @click="emit('clear')">清空</button>
    <span class="lm-batch-divider"></span>
    <button class="lm-batch-btn primary" :disabled="!count" @click="openMove">移动到…</button>
    <button class="lm-batch-btn danger" :disabled="!count" @click="openDelConfirm">删除</button>
    <span class="lm-batch-divider"></span>
    <button class="lm-batch-btn ghost" @click="emit('exit')">退出批量</button>
  </div>

  <!-- 移动对话框 -->
  <div v-if="showMove" class="lm-modal-mask" @click.self="closeMove">
    <div class="lm-modal">
      <div class="lm-modal-head">
        <span>批量移动（{{ count }} 项）</span>
        <button class="lm-modal-x" @click="closeMove">✕</button>
      </div>

      <div class="lm-tabs">
        <button :class="{ active: moveTab === 'group' }" @click="moveTab = 'group'">移动到分组</button>
        <button :class="{ active: moveTab === 'coords' }" @click="moveTab = 'coords'">移动到坐标</button>
      </div>

      <div v-if="moveTab === 'group'" class="lm-modal-body">
        <label class="lm-field">
          <span>目标分组</span>
          <select v-model.number="targetFolder" class="lm-select">
            <option :value="null">未分组</option>
            <option v-for="f in folders" :key="f.id" :value="f.id">{{ f.name }}</option>
          </select>
        </label>
        <p class="lm-hint">仅修改归属分组，标注的名称、备注、图片与几何位置均保持不变。</p>
      </div>

      <div v-else class="lm-modal-body">
        <label class="lm-field">
          <span>经度 (lng)</span>
          <input v-model="lngInput" class="lm-input" type="text" placeholder="如 116.397" />
        </label>
        <label class="lm-field">
          <span>纬度 (lat)</span>
          <input v-model="latInput" class="lm-input" type="text" placeholder="如 39.908" />
        </label>
        <button class="lm-pick-btn" @click="emit('request-pick')">
          📍 在地图上点选目标位置{{ pickedCoord ? "（已选）" : "" }}
        </button>
        <p class="lm-hint">
          选中的标注将整体平移，使首个标注移动到目标坐标，其余保持相对位置不变。
        </p>
      </div>

      <p v-if="moveError" class="lm-modal-error">{{ moveError }}</p>

      <div class="lm-modal-foot">
        <button class="lm-batch-btn ghost" @click="closeMove">取消</button>
        <button class="lm-batch-btn primary" :disabled="!count" @click="confirmMove">确认移动</button>
      </div>
    </div>
  </div>

  <!-- 删除确认对话框 -->
  <div v-if="showDelConfirm" class="lm-modal-mask" @click.self="showDelConfirm = false">
    <div class="lm-modal">
      <div class="lm-modal-head">
        <span>确认删除</span>
        <button class="lm-modal-x" @click="showDelConfirm = false">✕</button>
      </div>
      <div class="lm-modal-body">
        <p class="lm-confirm-text">
          确定删除选中的 <strong>{{ count }}</strong> 个标注吗？<br />
          此操作不可恢复，请确认无误。
        </p>
      </div>
      <div class="lm-modal-foot">
        <button class="lm-batch-btn ghost" @click="showDelConfirm = false">取消</button>
        <button class="lm-batch-btn danger" @click="confirmDelete">确认删除</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lm-batch-bar {
  position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
  z-index: 1100;
  display: flex; align-items: center; gap: 8px;
  background: #1f2937; color: #fff;
  padding: 8px 14px; border-radius: 12px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35);
}
.lm-batch-count { font-size: 14px; }
.lm-batch-count strong { color: #fbbf24; font-size: 16px; margin: 0 2px; }
.lm-batch-divider { width: 1px; height: 20px; background: #4b5563; }
.lm-batch-btn {
  background: #374151; color: #fff; border: none;
  padding: 7px 14px; border-radius: 7px; cursor: pointer; font-size: 13px;
  transition: all .15s; white-space: nowrap;
}
.lm-batch-btn:hover:not(:disabled) { background: #4b5563; }
.lm-batch-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.lm-batch-btn.primary { background: #7c3aed; }
.lm-batch-btn.primary:hover:not(:disabled) { background: #6d28d9; }
.lm-batch-btn.danger { background: #dc2626; }
.lm-batch-btn.danger:hover:not(:disabled) { background: #b91c1c; }
.lm-batch-btn.ghost { background: transparent; border: 1px solid #4b5563; }
.lm-batch-btn.ghost:hover:not(:disabled) { background: #374151; }

/* ===== 对话框 ===== */
.lm-modal-mask {
  position: fixed; inset: 0; z-index: 1400;
  background: rgba(15, 23, 42, 0.5);
  display: flex; align-items: center; justify-content: center;
}
.lm-modal {
  background: #fff; color: #1f2937; border-radius: 12px;
  width: min(440px, 92vw); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
  overflow: hidden; animation: lm-modal-in .18s ease-out;
}
@keyframes lm-modal-in { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
.lm-modal-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 16px; border-bottom: 1px solid #e5e7eb; font-weight: 700; font-size: 15px;
}
.lm-modal-x { background: none; border: none; font-size: 16px; cursor: pointer; color: #6b7280; }
.lm-modal-x:hover { color: #1f2937; }
.lm-tabs { display: flex; gap: 6px; padding: 12px 16px 0; }
.lm-tabs button {
  flex: 1; padding: 8px; border: 1px solid #e5e7eb; background: #f8fafc;
  border-radius: 8px 8px 0 0; cursor: pointer; font-size: 13px; color: #475569;
}
.lm-tabs button.active { background: #7c3aed; color: #fff; border-color: #7c3aed; }
.lm-modal-body { padding: 16px; }
.lm-field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; font-size: 13px; font-weight: 600; }
.lm-select, .lm-input {
  padding: 9px 10px; border: 1px solid #d1d5db; border-radius: 7px; font-size: 14px;
  box-sizing: border-box; outline: none;
}
.lm-select:focus, .lm-input:focus { border-color: #2563eb; box-shadow: 0 0 0 2px rgba(37, 99, 235, .15); }
.lm-pick-btn {
  width: 100%; padding: 9px; border: 1px dashed #7c3aed; background: #f5f3ff; color: #6d28d9;
  border-radius: 8px; cursor: pointer; font-size: 13px; font-weight: 600; margin-bottom: 8px;
}
.lm-pick-btn:hover { background: #ede9fe; }
.lm-hint { font-size: 12px; color: #6b7280; line-height: 1.5; margin: 4px 0 0; }
.lm-modal-error { color: #dc2626; font-size: 13px; padding: 0 16px 8px; }
.lm-modal-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 16px; border-top: 1px solid #e5e7eb; }
.lm-confirm-text { font-size: 14px; line-height: 1.7; }
.lm-confirm-text strong { color: #dc2626; }
</style>
