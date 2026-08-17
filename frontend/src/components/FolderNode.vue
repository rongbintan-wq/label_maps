<script setup lang="ts">
import { ref } from "vue";
import { Item } from "@/api";
import { TYPE_NAMES, typeName, getItemImages } from "@/utils/items";
import FolderNode from "./FolderNode.vue";

const props = defineProps<{
  node: any;
  depth: number;
  items: Item[];
  selectedId: number | null;
  batchMode: boolean;
  selectedIds: number[];
  hiddenFolders: number[];
}>();
const emit = defineEmits<{
  (e: "select", id: number): void;
  (e: "folderClick", id: number): void;
  (e: "visibility", id: number, visible: boolean): void;
  (e: "newSub", id: number): void;
  (e: "delFolder", id: number): void;
}>();

const open = ref(props.node.expanded !== false);

// 图片预览 lightbox
const lightboxSrc = ref("");
const lightboxOpen = ref(false);
function openLightbox(src: string) {
  lightboxSrc.value = src;
  lightboxOpen.value = true;
}
function closeLightbox() {
  lightboxOpen.value = false;
}

function itemsHere(): Item[] {
  return props.items.filter((it) => it.folder_id === props.node.id);
}
function childNodes(): any[] {
  return props.node.children || [];
}
function hasChildren(): boolean {
  return childNodes().length > 0 || itemsHere().length > 0;
}
function pad(): number {
  return 8 + props.depth * 16;
}
function isHidden(): boolean {
  return props.hiddenFolders.includes(props.node.id);
}
function onFolderClick() {
  open.value = !open.value;
  emit("folderClick", props.node.id);
}
function onVisibilityToggle(e: Event) {
  const cb = e.target as HTMLInputElement;
  emit("visibility", props.node.id, cb.checked);
}
</script>

<template>
  <div>
    <div
      class="lm-tree-node folder"
      :style="{ paddingLeft: pad() + 'px' }"
      @click="onFolderClick"
    >
      <input
        type="checkbox"
        class="lm-folder-vis"
        :checked="!isHidden()"
        title="显示/隐藏此分组标注"
        @click.stop
        @change="onVisibilityToggle"
      />
      <span v-if="hasChildren()" class="lm-arrow" :class="{ open }">{{ open ? "▼" : "▶" }}</span>
      <span class="lm-folder-label">📁 {{ node.name }}</span>
      <span class="lm-group-count">{{ itemsHere().length }}</span>
      <span class="lm-folder-add" title="新建子分组" @click.stop="emit('newSub', node.id)">＋</span>
      <span class="lm-folder-del" title="删除分组" @click.stop="emit('delFolder', node.id)">🗑</span>
    </div>

    <div v-show="open && hasChildren()" class="lm-tree-children">
      <FolderNode
        v-for="c in childNodes()"
        :key="c.id"
        :node="c"
        :depth="depth + 1"
        :items="items"
        :selected-id="selectedId"
        :batch-mode="batchMode"
        :selected-ids="selectedIds"
        :hidden-folders="hiddenFolders"
        @select="(id) => emit('select', id)"
        @folder-click="(id) => emit('folderClick', id)"
        @visibility="(id, visible) => emit('visibility', id, visible)"
        @new-sub="(id) => emit('newSub', id)"
        @del-folder="(id) => emit('delFolder', id)"
      />

      <div
        v-for="it in itemsHere()"
        :key="it.id"
        class="lm-tree-node item"
        :class="{ selected: it.id === selectedId, 'batch-selected': batchMode && selectedIds.includes(it.id) }"
        :style="{ paddingLeft: pad() + 20 + 'px' }"
        @click="emit('select', it.id)"
      >
        <input
          v-if="batchMode"
          type="checkbox"
          class="lm-item-check"
          :checked="selectedIds.includes(it.id)"
          @click.stop
          @change="emit('select', it.id)"
        />
        <span class="type-tag" :class="'type-' + it.type">{{ typeName(it.type) }}</span>
        <strong>{{ it.name || "未命名" }}</strong>
        <div v-if="it.note" class="lm-tree-note">{{ it.note }}</div>
        <div v-if="getItemImages(it).length" class="lm-img-grid">
          <img v-for="(src, i) in getItemImages(it)" :key="i" class="lm-thumb" :src="src" alt="" @click.stop="openLightbox(src)" />
        </div>
      </div>
    </div>
  </div>

  <!-- 图片预览 lightbox -->
  <Teleport to="body">
    <div v-if="lightboxOpen" class="lm-lightbox" @click="closeLightbox">
      <img :src="lightboxSrc" class="lm-lightbox-img" />
    </div>
  </Teleport>
</template>

<style scoped>
.lm-lightbox {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.8);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 9999;
  cursor: pointer;
}
.lm-lightbox-img {
  max-width: 90vw;
  max-height: 90vh;
  border-radius: 8px;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.5);
  cursor: default;
}
</style>
