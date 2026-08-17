<script setup lang="ts">
import { ref, computed, watch, onMounted } from "vue";
import { storeToRefs } from "pinia";
import { useAppStore } from "@/store";
import { api } from "@/api";
import { fileToDataUrl, compressImage, TYPE_NAMES, asGeometry, calcLineDistance, calcPolygonArea, calcCircleArea, fmtDistance, fmtArea } from "@/utils/items";
import ImageGallery from "./ImageGallery.vue";
import AmapNavButton from "./AmapNavButton.vue";

const props = defineProps<{ embedded?: boolean }>();

const store = useAppStore();
const { selectedId, items } = storeToRefs(store);

const item = computed(() => items.value.find((i) => i.id === selectedId.value) || null);

// 测量信息（与 demo 一致：路线/测距显示距离，多边形/测面显示面积，圆形显示半径+面积）
const measurement = computed(() => {
  if (!item.value) return "";
  const g = asGeometry(item.value.geometry);
  if (!g) return "";
  switch (item.value.type) {
    case "route":
    case "measure":
      return g.type === "LineString" ? `距离：${fmtDistance(calcLineDistance(g.path))}` : "";
    case "polygon":
    case "area":
      return g.type === "Polygon" ? `面积：${fmtArea(calcPolygonArea(g.path))}` : "";
    case "circle":
      return g.type === "Circle"
        ? `半径：${fmtDistance(g.radius)}　面积：${fmtArea(calcCircleArea(g.radius))}`
        : "";
    default:
      return "";
  }
});
const name = ref("");
const note = ref("");
const images = ref<string[]>([]);
const saving = ref(false);
const uploading = ref(false);
const folderId = ref<number | null>(null); // 分组选择器
const folderTree = ref<any[]>([]); // 分组树（扁平化用于下拉）
const dirty = ref(false); // 用户是否已修改但未保存（防止 watch 覆盖用户输入）

// 加载分组树
onMounted(async () => {
  try { const { data } = await api.folderTree(); folderTree.value = data; } catch {}
});

// 扁平化分组树（递归提取所有节点，含缩进）
function flattenFolders(nodes: any[], depth = 0): any[] {
  const result: any[] = [];
  for (const n of nodes) {
    result.push({ id: n.id, name: n.name, depth });
    if (n.children?.length) result.push(...flattenFolders(n.children, depth + 1));
  }
  return result;
}
const flatFolders = computed(() => flattenFolders(folderTree.value));

watch(
  item,
  (it) => {
    // 仅在用户未修改（!dirty）时同步服务端数据到表单
    // 防止 save → upsertItem → watch 触发 → 覆盖用户刚保存的值
    if (!dirty.value) {
      name.value = it?.name || "";
      note.value = it?.note || "";
      images.value = it?.images ? [...it.images] : [];
      folderId.value = it?.folder_id ?? null;
    }
  },
  { immediate: true }
);

// 用户编辑时标记 dirty（防止 watch 覆盖）
function markDirty() { dirty.value = true; }

async function persist(patch: { name?: string; note?: string; images?: string[]; folder_id?: number | null }) {
  if (!item.value) return;
  saving.value = true;
  try {
    const { data } = await api.updateItem(item.value.id, patch);
    store.upsertItem(data);
    dirty.value = false; // 保存成功后重置 dirty，允许后续 watch 同步
  } finally {
    saving.value = false;
  }
}

function onSave() {
  persist({ name: name.value, note: note.value, images: images.value, folder_id: folderId.value });
}

function dataUrlToFile(dataUrl: string, filename: string): File {
  const [head, body] = dataUrl.split(",");
  const mime = (head.match(/:(.*?);/) || [, "image/jpeg"])[1];
  const bin = atob(body);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new File([arr], filename, { type: mime });
}

async function onFiles(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = input.files;
  if (!files || !files.length) return;
  uploading.value = true;
  try {
    for (const file of Array.from(files)) {
      const dataUrl = await fileToDataUrl(file);
      const compressed = await compressImage(dataUrl, 1000, 0.7);
      const fname = file.name.replace(/\.[^.]+$/, "") + ".jpg";
      const { data } = await api.uploadImage(dataUrlToFile(compressed, fname));
      images.value.push(data.url);
    }
    await persist({ images: images.value });
  } finally {
    uploading.value = false;
    input.value = "";
  }
}

async function onDelete() {
  if (!item.value) return;
  if (!confirm("确定删除该标注？此操作不可撤销。")) return;
  await api.deleteItem(item.value.id);
  store.removeItem(item.value.id);
}

function onClose() {
  store.select(null);
}
</script>

<template>
  <div class="editor" :class="{ embedded: props.embedded }">
    <div class="head">
      <span class="title">{{ item ? TYPE_NAMES[item.type] || "标注" : "标注" }}编辑</span>
      <button class="x" @click="onClose">✕</button>
    </div>

    <label>名称</label>
    <input v-model="name" placeholder="名称" @input="markDirty" />

    <label>备注</label>
    <textarea v-model="note" placeholder="备注" rows="2" @input="markDirty" />

    <label>所属分组</label>
    <select v-model="folderId" class="folder-select" @change="markDirty">
      <option :value="null">未分组</option>
      <option v-for="f in flatFolders" :key="f.id" :value="f.id" :style="{ paddingLeft: (f.depth * 16) + 'px' }">
        {{ "　".repeat(f.depth) }}📁 {{ f.name }}
      </option>
    </select>

    <div v-if="measurement" class="meta-info">{{ measurement }}</div>

    <div class="actions">
      <button class="save" @click="onSave" :disabled="saving">保存</button>
    </div>

    <!-- 仅标记类型显示图片功能（测距/路线/多边形/圆形/测面不需要图片） -->
    <div v-if="item?.type === 'marker'" class="images">
      <ImageGallery v-if="images.length" :images="images" />
      <label class="upload">
        ＋ 添加图片
        <input type="file" accept="image/*" multiple hidden @change="onFiles" :disabled="uploading" />
      </label>
      <span v-if="uploading" class="hint">上传中…</span>
    </div>

    <AmapNavButton v-if="item" :geometry="item.geometry" :name="item.name" />

    <div class="actions danger">
      <button class="del" @click="onDelete">删除标注</button>
    </div>
  </div>
</template>

<style scoped>
.editor {
  position: absolute; right: 12px; top: 60px; width: 280px; max-height: 80vh; overflow: auto;
  background: #fff; border-radius: 8px; padding: 12px; box-shadow: 0 2px 12px rgba(0,0,0,.15); z-index: 20;
}
.editor.embedded {
  position: static; width: 100%; max-height: none; box-shadow: none;
  box-sizing: border-box;
  border-top: 1px solid #e5e7eb; border-radius: 0; margin-top: 12px; padding: 12px;
}
.head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.title { font-weight: 600; }
.x { border: none; background: transparent; font-size: 16px; cursor: pointer; color: #666; }
label { display: block; font-size: 12px; color: #555; margin: 8px 0 4px; }
.meta-info { font-size: 12px; color: #6b7280; padding: 6px 8px; background: #f1f5f9; border-radius: 6px; margin-top: 6px; }
input, textarea { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 13px; outline: none; transition: border-color .15s; overflow-x: auto; word-break: break-all; }
input:focus, textarea:focus { border-color: #2563eb; box-shadow: 0 0 0 2px rgba(37,99,235,.15); }
.folder-select {
  width: 100%; box-sizing: border-box; padding: 8px 10px;
  border: 1px solid #d1d5db; border-radius: 6px; font-size: 13px;
  background: #fff; cursor: pointer; margin-bottom: 4px;
  outline: none; transition: border-color .15s;
}
.folder-select:focus { border-color: #2563eb; outline: none; box-shadow: 0 0 0 2px rgba(37,99,235,.15); }
.actions { display: flex; gap: 8px; margin-top: 8px; }
.save { flex: 1; padding: 8px; border: none; border-radius: 6px; background: #1e88e5; color: #fff; cursor: pointer; }
.save:disabled { opacity: .6; cursor: default; }
.images { margin-top: 10px; }
.upload {
  display: inline-block; margin-top: 8px; padding: 6px 12px; border: 1px dashed #bbb; border-radius: 6px;
  color: #1e88e5; cursor: pointer; font-size: 13px;
}
.hint { margin-left: 8px; font-size: 12px; color: #888; }
.actions.danger { margin-top: 12px; }
.del { padding: 8px 12px; border: none; border-radius: 6px; background: #ffebee; color: #c62828; cursor: pointer; }
</style>
