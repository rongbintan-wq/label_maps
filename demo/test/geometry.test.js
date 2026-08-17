const test = require("node:test");
const assert = require("node:assert/strict");
const Geometry = require("../lib/geometry.js");

test("haversineDistance: 赤道 1° 经度 ≈ 111.2km", () => {
  const d = Geometry.haversineDistance({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
  assert.ok(Math.abs(d - 111195) < 100, `期望约111195m，实际${d}`);
});

test("haversineDistance: 赤道 1° 纬度 ≈ 111.2km", () => {
  const d = Geometry.haversineDistance({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
  assert.ok(Math.abs(d - 111195) < 100, `期望约111195m，实际${d}`);
});

test("haversineDistance: 对称性", () => {
  const a = { lat: 22.5, lng: 114.1 };
  const b = { lat: 31.2, lng: 121.5 };
  assert.equal(Geometry.haversineDistance(a, b), Geometry.haversineDistance(b, a));
});

test("haversineDistance: 同点距离为 0", () => {
  assert.equal(Geometry.haversineDistance({ lat: 22.5, lng: 114.1 }, { lat: 22.5, lng: 114.1 }), 0);
});

test("haversineDistance: 空参数返回 0", () => {
  assert.equal(Geometry.haversineDistance(null, { lat: 1, lng: 1 }), 0);
});

test("calcLineDistance: 三段折线距离之和", () => {
  const p = [
    { lat: 0, lng: 0 },
    { lat: 0, lng: 1 },
    { lat: 1, lng: 1 },
  ];
  const expected = Geometry.haversineDistance(p[0], p[1]) + Geometry.haversineDistance(p[1], p[2]);
  assert.equal(Geometry.calcLineDistance(p), expected);
});

test("calcLineDistance: 少于2点返回 0", () => {
  assert.equal(Geometry.calcLineDistance([{ lat: 0, lng: 0 }]), 0);
  assert.equal(Geometry.calcLineDistance([]), 0);
  assert.equal(Geometry.calcLineDistance(null), 0);
});

test("calcPolygonArea: 1°×1° 正方形 ≈ 1.24e10 m²", () => {
  const sq = [
    { lat: 0, lng: 0 },
    { lat: 0, lng: 1 },
    { lat: 1, lng: 1 },
    { lat: 1, lng: 0 },
  ];
  const area = Geometry.calcPolygonArea(sq);
  assert.ok(Math.abs(area - 1.239e10) < 1e7, `期望约1.239e10 m²，实际${area}`);
});

test("calcPolygonArea: 少于3点返回 0", () => {
  assert.equal(Geometry.calcPolygonArea([{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }]), 0);
  assert.equal(Geometry.calcPolygonArea([]), 0);
});

test("calcCircleArea: 半径 1000m ≈ π·10⁶", () => {
  assert.ok(Math.abs(Geometry.calcCircleArea(1000) - Math.PI * 1e6) < 1);
});

test("fmtDistance: 米与公里", () => {
  assert.equal(Geometry.fmtDistance(500), "500 m");
  assert.equal(Geometry.fmtDistance(1500), "1.50 km");
  assert.equal(Geometry.fmtDistance(null), "—");
});

test("fmtArea: 平方米与公顷", () => {
  assert.equal(Geometry.fmtArea(5000), "5000 m²");
  assert.equal(Geometry.fmtArea(15000), "1.500 公顷");
  assert.equal(Geometry.fmtArea(undefined), "—");
});
