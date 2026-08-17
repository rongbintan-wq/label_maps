<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { storeToRefs } from "pinia";
import { useAppStore } from "@/store";
import { api, Item } from "@/api";
import { TYPE_NAMES, typeName, getItemImages } from "@/utils/items";
import FolderNode from "./FolderNode.vue";
import AnnotationEditor from "./AnnotationEditor.vue";

const props = defineProps<{ items: Item[] }>();
const emit = defineEmits<{ (e: "select", id: number): void; (e: "share"): void }>();

const store = useAppStore();
const { selectedId, selectedIds, batchMode, hiddenFolders, hideUngrouped } = storeToRefs(store);

const tree = ref<any[]>([]);
const loaded = ref(false);
const search = ref("");
const activeFolderId = ref<number | null>(null);

async function loadTree() {
  const { data } = await api.folderTree();
  tree.value = data;
  loaded.value = true;
}
onMounted(loadTree);

function findFolder(id: number, nodes = tree.value): any {
  for (const n of nodes) {
    if (n.id === id) return n;
    const r = findFolder(id, n.children || []);
    if (r) return r;
  }
  return null;
}

const ungroupedItems = computed(() =>
  props.items.filter((it) => !it.folder_id || !findFolder(it.folder_id))
);

const filteredItems = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return props.items;
  return props.items.filter(
    (it) =>
      (it.name && it.name.toLowerCase().includes(q)) ||
      (it.note && it.note.toLowerCase().includes(q))
  );
});

const selectedItem = computed(() =>
  props.items.find((i) => i.id === selectedId.value) || null
);

// 未分组项的批量选中态（用于标题行 checkbox 的 checked / indeterminate）
const ungroupedIds = computed(() => ungroupedItems.value.map((it) => it.id));
const ungroupedAllSelected = computed(
  () => batchMode.value && ungroupedIds.value.length > 0 &&
    ungroupedIds.value.every((id) => selectedIds.value.includes(id))
);
const ungroupedSomeSelected = computed(
  () => batchMode.value && ungroupedIds.value.some((id) => selectedIds.value.includes(id))
);

function toggleUngroupedSelectAll() {
  if (ungroupedAllSelected.value) {
    // 取消全选：从 selectedIds 中移除所有未分组 id
    for (const id of ungroupedIds.value) store.removeSelected(id);
  } else {
    // 全选：将所有未分组 id 加入 selectedIds
    for (const id of ungroupedIds.value) store.addSelected(id);
  }
}

// 未分组显隐切换：模板内 $event.target 被推为 EventTarget，需断言为 HTMLInputElement
function onToggleUngroupedVisibility(e: Event) {
  const target = e.target as HTMLInputElement;
  store.setUngroupedVisibility(!target.checked);
}

function onSelect(id: number) {
  // 批量模式下点击列表项切换选中态，否则走原有单选逻辑
  if (batchMode.value) store.toggleSelected(id);
  else emit("select", id);
}
function onVisibility(id: number, visible: boolean) {
  store.setFolderVisibility(id, visible);
}
function onFolderClick(id: number) {
  activeFolderId.value = id;
}

async function newRootFolder() {
  const name = (typeof prompt === "function" ? prompt("分组名称：", "新建分组") : null)?.trim();
  if (!name) return;
  await api.createFolder(name, null);
  await loadTree();
}
async function newSubFolder(parentId: number) {
  const name = (typeof prompt === "function" ? prompt("子分组名称：", "新建子分组") : null)?.trim();
  if (!name) return;
  await api.createFolder(name, parentId);
  await loadTree();
}
async function delFolder(id: number) {
  const f = findFolder(id);
  if (!f) return;
  if (typeof confirm === "function" && !confirm(`确定删除分组「${f.name}」？该分组及其所有子分组、组内全部标注将被永久删除，且不可恢复。`)) return;
  await api.deleteFolder(id);
  if (activeFolderId.value === id) activeFolderId.value = null;
  await loadTree();
}
</script>

<template>
  <aside class="lm-sidebar">
    <!-- 头部：标题 + 搜索 + 分享 + 新建分组（复刻 demo 侧边栏头部） -->
    <div class="lm-sidebar-header">
      <h3>我的标注 <span class="lm-count">({{ items.length }})</span></h3>
      <input
        v-if="items.length"
        v-model="search"
        class="lm-search"
        type="text"
        placeholder="🔍 搜索名称 / 备注"
      />
      <button v-if="items.length" class="share-btn" @click="emit('share')">🔗 生成分享链接</button>
      <button class="folder-btn" @click="newRootFolder">📁 新建分组</button>
    </div>

    <!-- 列表：搜索态扁平过滤 / 普通态递归树 -->
    <div class="lm-sidebar-list">
      <p v-if="loaded && !items.length && !tree.length" class="empty-hint">
        🗺️ 选择上方工具，在地图上绘制。
      </p>

      <!-- 搜索态：按类型分组扁平展示 -->
      <template v-if="search.trim()">
        <p v-if="!filteredItems.length" class="empty-hint">🔍 未找到匹配的标注</p>
        <details v-for="t in ['marker','route','polygon','circle','measure','area']" :key="t" class="lm-group" open>
          <summary>
            <span class="type-tag" :class="'type-' + t">{{ typeName(t) }}</span>
            <span class="lm-group-count">{{ filteredItems.filter((i) => i.type === t).length }}</span>
          </summary>
          <div
            v-for="it in filteredItems.filter((i) => i.type === t)"
            :key="it.id"
            class="lm-tree-node item"
            :class="{ selected: it.id === selectedId, 'batch-selected': batchMode && selectedIds.includes(it.id) }"
            @click="onSelect(it.id)"
          >
            <input
              v-if="batchMode"
              type="checkbox"
              class="lm-item-check"
              :checked="selectedIds.includes(it.id)"
              @click.stop
              @change="store.toggleSelected(it.id)"
            />
            <span class="type-tag" :class="'type-' + it.type">{{ typeName(it.type) }}</span>
            <strong>{{ it.name || "未命名" }}</strong>
            <div v-if="it.note" class="lm-tree-note">{{ it.note }}</div>
          </div>
        </details>
      </template>

      <!-- 普通态：递归树 + 未分组 -->
      <template v-else>
        <FolderNode
          v-for="n in tree"
          :key="n.id"
          :node="n"
          :depth="0"
          :items="items"
          :selected-id="selectedId"
          :batch-mode="batchMode"
          :selected-ids="selectedIds"
          :hidden-folders="hiddenFolders"
          @select="onSelect"
          @folder-click="onFolderClick"
          @visibility="onVisibility"
          @new-sub="newSubFolder"
          @del-folder="delFolder"
        />
        <div v-if="ungroupedItems.length" class="lm-tree-node group-title">
          <!-- 批量模式：全选/取消全选未分组项；普通模式：显隐切换 -->
          <input
            v-if="batchMode"
            type="checkbox"
            class="lm-item-check lm-ungrouped-select-all"
            :checked="ungroupedAllSelected"
            :indeterminate.prop="ungroupedSomeSelected && !ungroupedAllSelected"
            @click.stop
            @change="toggleUngroupedSelectAll"
            :title="ungroupedAllSelected ? '取消全选未分组' : '全选未分组'"
          />
          <input
            v-else
            type="checkbox"
            class="lm-ungrouped-vis"
            :checked="!hideUngrouped"
            @change="onToggleUngroupedVisibility"
            title="显示/隐藏未分组标注"
          />
          未分组 <span class="lm-group-count">{{ ungroupedItems.length }}</span>
        </div>
        <div
          v-for="it in ungroupedItems"
          v-show="!hideUngrouped"
          :key="it.id"
          class="lm-tree-node item"
          :class="{ selected: it.id === selectedId, 'batch-selected': batchMode && selectedIds.includes(it.id) }"
          @click="onSelect(it.id)"
        >
          <input
            v-if="batchMode"
            type="checkbox"
            class="lm-item-check"
            :checked="selectedIds.includes(it.id)"
            @click.stop
            @change="store.toggleSelected(it.id)"
          />
          <span class="type-tag" :class="'type-' + it.type">{{ typeName(it.type) }}</span>
          <strong>{{ it.name || "未命名" }}</strong>
          <div v-if="it.note" class="lm-tree-note">{{ it.note }}</div>
        </div>
      </template>
    </div>

    <!-- 内联编辑详情面板（复刻 demo sidebar-detail） -->
    <div v-if="selectedItem" class="lm-sidebar-detail">
      <AnnotationEditor embedded />
    </div>
  </aside>
</template>

<!-- 非 scoped：侧边栏样式需作用于递归子组件 FolderNode 的 .lm-* 类 -->
<style>
.lm-sidebar {
  width: 300px; min-width: 300px; flex: none;
  background: #f8fafc; border-right: 1px solid #e5e7eb;
  display: flex; flex-direction: column; overflow: hidden; z-index: 900;
}
.lm-sidebar-header { padding: 12px 12px 8px; border-bottom: 1px solid #e5e7eb; }
.lm-sidebar-header h3 { margin: 0 0 10px; font-size: 15px; color: #1f2937; }
.lm-count { font-weight: 400; color: #9ca3af; }

.lm-search {
  width: 100%; padding: 8px 10px; border: 1px solid #d1d5db;
  border-radius: 6px; font-size: 13px; margin-bottom: 10px; box-sizing: border-box;
  outline: none; transition: border-color .15s;
}
.lm-search:focus { border-color: #2563eb; box-shadow: 0 0 0 2px rgba(37,99,235,.15); }

.share-btn {
  width: 100%; background: #16a34a; color: #fff; border: none;
  padding: 10px; border-radius: 8px; cursor: pointer; font-size: 14px;
  font-weight: 600; margin-bottom: 12px;
}
.share-btn:hover { background: #15803d; }

.folder-btn {
  width: 100%; background: #fff; color: #374151; border: 1px solid #d1d5db;
  padding: 9px; border-radius: 8px; cursor: pointer; font-size: 13px;
  font-weight: 600; margin-bottom: 4px; transition: all .15s;
}
.folder-btn:hover { background: #f1f5f9; border-color: #93c5fd; }

.lm-sidebar-list { flex: 1; overflow-y: auto; padding: 8px 12px; }
.empty-hint { color: #9ca3af; font-size: 13px; line-height: 1.6; padding: 8px 0; }

/* ===== 分组树（复刻 demo .lm-tree-node 系列） ===== */
.lm-tree-node {
  position: relative; display: flex; align-items: center; gap: 6px;
  padding: 7px 8px; cursor: pointer; border-radius: 6px; user-select: none;
  font-size: 13px; color: #1f2937;
}
.lm-tree-node.item { margin-bottom: 2px; }
.lm-tree-node.item:hover { background: #eef2ff; }
.lm-tree-node.item.selected { background: #dbeafe; box-shadow: 0 0 0 2px rgba(37,99,235,.25) inset; }
.lm-tree-node.item.batch-selected { background: #fef3c7; box-shadow: 0 0 0 2px rgba(245,158,11,.4) inset; }
.lm-item-check { flex: none; width: 16px; height: 16px; margin-right: 2px; cursor: pointer; accent-color: #f59e0b; }
.lm-tree-node.folder { font-weight: 600; }
.lm-tree-node.folder:hover { background: #eef2ff; }
.lm-tree-node.folder.active { background: #dbeafe; }
.lm-tree-node.group-title { font-weight: 600; color: #6b7280; cursor: default; background: #f1f5f9; margin-top: 6px; }
.lm-tree-node.group-title:hover { background: #f1f5f9; }
.lm-arrow { display: inline-block; width: 14px; text-align: center; color: #6b7280; font-size: 10px; transition: transform .15s; flex: none; }
.lm-tree-node.folder:hover .lm-arrow { transform: none; }
.lm-folder-label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lm-folder-vis { flex-shrink: 0; margin-right: 4px; cursor: pointer; accent-color: #2563eb; }
.lm-ungrouped-vis { flex-shrink: 0; margin-right: 4px; cursor: pointer; accent-color: #2563eb; }
.lm-tree-note { flex-basis: 100%; font-size: 12px; color: #6b7280; margin-top: 2px; word-break: break-all; overflow-wrap: break-word; }
.lm-folder-add, .lm-folder-del {
  flex: none; width: 18px; height: 18px; line-height: 16px; text-align: center;
  border-radius: 4px; font-size: 12px; color: #6b7280; opacity: 0; transition: opacity .15s;
}
.lm-tree-node.folder:hover .lm-folder-add,
.lm-tree-node.folder:hover .lm-folder-del { opacity: 1; }
.lm-folder-add:hover { background: #16a34a; color: #fff; }
.lm-folder-del:hover { background: #dc2626; color: #fff; }
.lm-tree-children { /* 嵌套层容器 */ }

/* ===== 类型标签（复刻 demo .type-*） ===== */
.type-tag {
  display: inline-block; padding: 2px 8px; border-radius: 4px;
  font-size: 11px; font-weight: 600; margin-right: 6px; flex: none;
}
.type-marker { background: #dbeafe; color: #1d4ed8; }
.type-route { background: #fef3c7; color: #b45309; }
.type-polygon { background: #dcfce7; color: #16a34a; }
.type-circle { background: #ede9fe; color: #6d28d9; }
.type-measure { background: #ffedd5; color: #c2410c; }
.type-area { background: #fce7f3; color: #be185d; }

.lm-group-count {
  margin-left: auto; background: #e2e8f0; color: #475569;
  border-radius: 10px; padding: 1px 8px; font-size: 11px; font-weight: 600; flex: none;
}

/* ===== 搜索态分组折叠（复刻 demo .lm-group） ===== */
.lm-group {
  margin-bottom: 10px; border: 1px solid #e5e7eb;
  border-radius: 8px; overflow: hidden; background: #fff;
}
.lm-group > summary {
  list-style: none; cursor: pointer; padding: 8px 10px;
  display: flex; align-items: center; gap: 8px;
  background: #f1f5f9; font-size: 13px; font-weight: 600;
  color: #1f2937; user-select: none;
}
.lm-group > summary::-webkit-details-marker { display: none; }
.lm-group .item { border: none; border-top: 1px solid #f1f5f9; border-radius: 0; margin-bottom: 0; }
.lm-group .item:first-of-type { border-top: none; }

/* ===== 侧边栏缩略图（复刻 demo .lm-img-grid / .lm-thumb） ===== */
.lm-img-grid { display: flex; flex-wrap: wrap; gap: 4px; }
.lm-thumb {
  width: 100px; height: 100px; object-fit: contain;
  border-radius: 4px; border: 2px solid white;
  box-shadow: 0 2px 8px rgba(0,0,0,.3); background: white;
  margin-top: 6px; display: block;
}

.lm-sidebar-detail { border-top: 1px solid #e5e7eb; background: #fff; }
</style>
