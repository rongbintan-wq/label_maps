/* ============================================================
 * store.js — 标注数据状态管理（纯函数，不可变风格，可单测）
 * ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Store = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {

  function uid() {
    return "id_" + Date.now() + "_" + Math.floor(Math.random() * 1e6);
  }

  /** 创建 item（返回 {items, item}） */
  function createItem(items, props) {
    const item = Object.assign({ id: uid(), name: "", note: "", image: "" }, props);
    return { items: items.concat([item]), item };
  }

  /** 删除 item（返回新数组） */
  function deleteItem(items, id) {
    return items.filter(it => it.id !== id);
  }

  /** 更新 item 字段（返回新数组） */
  function updateItem(items, id, patch) {
    return items.map(it => (it.id === id ? Object.assign({}, it, patch) : it));
  }

  /** 查找 item */
  function findItem(items, id) {
    return items.find(it => it.id === id) || null;
  }

  // ============ 分组（上下级菜单）纯函数 ============
  /** 创建分组节点（返回 {folders, folder}） */
  function createFolder(folders, props) {
    const folder = Object.assign(
      { id: uid(), name: "新建分组", parentId: null, expanded: true },
      props
    );
    return { folders: folders.concat([folder]), folder };
  }

  /** 删除分组：移除该节点，子分组上移一级（parentId 设为被删节点的 parent），标注由调用方处理 */
  function deleteFolder(folders, id) {
    const target = folders.find(f => f.id === id);
    if (!target) return folders;
    const parentId = target.parentId || null;
    return folders
      .filter(f => f.id !== id)
      .map(f => (f.parentId === id ? Object.assign({}, f, { parentId }) : f));
  }

  /** 重命名分组 */
  function renameFolder(folders, id, name) {
    return folders.map(f => (f.id === id ? Object.assign({}, f, { name }) : f));
  }

  /** 查找分组 */
  function findFolder(folders, id) {
    return folders.find(f => f.id === id) || null;
  }

  return {
    uid, createItem, deleteItem, updateItem, findItem,
    createFolder, deleteFolder, renameFolder, findFolder,
  };
});
