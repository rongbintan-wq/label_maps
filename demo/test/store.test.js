const test = require("node:test");
const assert = require("node:assert/strict");
const Store = require("../lib/store.js");

test("createItem: 生成 id 与默认字段", () => {
  const r = Store.createItem([], { type: "marker", coords: [{ lat: 1, lng: 2 }] });
  assert.equal(r.items.length, 1);
  assert.ok(r.item.id.startsWith("id_"));
  assert.equal(r.item.name, "");
  assert.equal(r.item.note, "");
  assert.equal(r.item.image, "");
  assert.equal(r.item.type, "marker");
  assert.deepEqual(r.item.coords, [{ lat: 1, lng: 2 }]);
});

test("createItem: 不改动原数组（不可变）", () => {
  const before = [];
  Store.createItem(before, { type: "marker" });
  assert.equal(before.length, 0);
});

test("deleteItem: 删除指定项", () => {
  const r1 = Store.createItem([], { type: "marker" });
  const r2 = Store.createItem(r1.items, { type: "route" });
  const after = Store.deleteItem(r2.items, r1.item.id);
  assert.equal(after.length, 1);
  assert.equal(after[0].id, r2.item.id);
});

test("updateItem: 更新字段且不改动其他项", () => {
  const r1 = Store.createItem([], { type: "marker" });
  const r2 = Store.createItem(r1.items, { type: "route" });
  const after = Store.updateItem(r2.items, r1.item.id, { note: "我的备注", name: "家" });
  assert.equal(Store.findItem(after, r1.item.id).note, "我的备注");
  assert.equal(Store.findItem(after, r1.item.id).name, "家");
  assert.equal(Store.findItem(after, r2.item.id).note, "");
});

test("updateItem: 更新不改动原数组", () => {
  const r1 = Store.createItem([], { type: "marker" });
  Store.updateItem(r1.items, r1.item.id, { note: "x" });
  assert.equal(r1.items[0].note, "");
});

test("findItem: 命中与未命中", () => {
  const r1 = Store.createItem([], { type: "marker" });
  assert.equal(Store.findItem(r1.items, r1.item.id).id, r1.item.id);
  assert.equal(Store.findItem(r1.items, "不存在"), null);
});
