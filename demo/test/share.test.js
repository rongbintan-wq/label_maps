const test = require("node:test");
const assert = require("node:assert/strict");
const Share = require("../lib/share.js");

test("encode/decode: 含中文+emoji 往返一致", () => {
  const items = [
    { id: "1", type: "marker", name: "测试点🚌", note: "备注：坐 M240 下车", coords: [{ lat: 22.55, lng: 114.1 }] },
  ];
  const decoded = Share.decode(Share.encode(items));
  assert.deepEqual(decoded, items);
});

test("encode/decode: 空数组往返", () => {
  assert.deepEqual(Share.decode(Share.encode([])), []);
});

test("decode: 空字符串抛错", () => {
  assert.throws(() => Share.decode(""));
  assert.throws(() => Share.decode(null));
});

test("decode: 非法 base64 抛错", () => {
  assert.throws(() => Share.decode("!!!not-base64!!!"));
});
