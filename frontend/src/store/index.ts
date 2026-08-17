import { defineStore } from "pinia";
import type { Item } from "@/api";

// 全局 UI 状态：当前选中标注、卫星图层、分组显隐、好友只读模式、标注列表
export const useAppStore = defineStore("app", {
  state: () => ({
    selectedId: null as number | null,
    selectedIds: [] as number[], // 批量多选集合
    batchMode: false, // 批量选择模式开关
    satellite: false,
    hiddenFolders: [] as number[],
    readonly: false, // 朋友只读页为 true
    items: [] as Item[],
    hideUngrouped: false,
  }),
  actions: {
    select(id: number | null) {
      this.selectedId = id;
    },
    // ===== 批量选择 =====
    toggleBatchMode() {
      this.batchMode = !this.batchMode;
      if (!this.batchMode) this.selectedIds = [];
    },
    setBatchMode(v: boolean) {
      this.batchMode = v;
      if (!v) this.selectedIds = [];
    },
    toggleSelected(id: number) {
      const i = this.selectedIds.indexOf(id);
      if (i >= 0) this.selectedIds.splice(i, 1);
      else this.selectedIds.push(id);
    },
    addSelected(id: number) {
      if (!this.selectedIds.includes(id)) this.selectedIds.push(id);
    },
    removeSelected(id: number) {
      const i = this.selectedIds.indexOf(id);
      if (i >= 0) this.selectedIds.splice(i, 1);
    },
    clearSelected() {
      this.selectedIds = [];
    },
    setSelectedIds(ids: number[]) {
      this.selectedIds = ids.slice();
    },
    toggleSatellite() {
      this.satellite = !this.satellite;
    },
    toggleFolder(id: number) {
      const i = this.hiddenFolders.indexOf(id);
      if (i >= 0) this.hiddenFolders.splice(i, 1);
      else this.hiddenFolders.push(id);
    },
    setFolderVisibility(id: number, visible: boolean) {
      const i = this.hiddenFolders.indexOf(id);
      if (visible && i >= 0) this.hiddenFolders.splice(i, 1);
      else if (!visible && i < 0) this.hiddenFolders.push(id);
    },
    toggleUngroupedVisibility() {
      this.hideUngrouped = !this.hideUngrouped;
    },
    setUngroupedVisibility(v: boolean) {
      this.hideUngrouped = v;
    },
    setItems(list: Item[]) {
      this.items = list;
    },
    upsertItem(item: Item) {
      const i = this.items.findIndex((x) => x.id === item.id);
      if (i >= 0) this.items[i] = item;
      else this.items.push(item);
    },
    removeItem(id: number) {
      this.items = this.items.filter((x) => x.id !== id);
      if (this.selectedId === id) this.selectedId = null;
    },
  },
});
