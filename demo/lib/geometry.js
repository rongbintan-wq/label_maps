/* ============================================================
 * geometry.js — 几何计算纯函数（无 DOM 依赖，浏览器 + Node 共用）
 * ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Geometry = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {

  const EARTH_RADIUS = 6371000;      // 地球半径（米）
  const M_PER_DEG_LAT = 111320;      // 纬度每度约米数（用于面积近似）

  /**
   * Haversine 球面距离（米）
   * @param {{lat:number,lng:number}} a
   * @param {{lat:number,lng:number}} b
   * @returns {number}
   */
  function haversineDistance(a, b) {
    if (!a || !b) return 0;
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const sinLat = Math.sin(dLat / 2);
    const sinLng = Math.sin(dLng / 2);
    const h = sinLat * sinLat +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * sinLng * sinLng;
    return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  /**
   * 折线总距离（米）
   * @param {Array<{lat:number,lng:number}>} coords
   * @returns {number}
   */
  function calcLineDistance(coords) {
    if (!Array.isArray(coords) || coords.length < 2) return 0;
    let d = 0;
    for (let i = 1; i < coords.length; i++) {
      d += haversineDistance(coords[i - 1], coords[i]);
    }
    return d;
  }

  /**
   * 多边形面积（平方米），Shoelace 公式（等距圆柱投影近似）
   * @param {Array<{lat:number,lng:number}>} coords
   * @returns {number}
   */
  function calcPolygonArea(coords) {
    if (!Array.isArray(coords) || coords.length < 3) return 0;
    const n = coords.length;
    const latAvg = coords.reduce((s, p) => s + p.lat, 0) / n;
    const rad = Math.PI / 180;
    const mPerDegLng = M_PER_DEG_LAT * Math.cos(latAvg * rad);
    let area = 0;
    for (let i = 0; i < n; i++) {
      const p1 = coords[i];
      const p2 = coords[(i + 1) % n];
      const x1 = p1.lng * mPerDegLng;
      const y1 = p1.lat * M_PER_DEG_LAT;
      const x2 = p2.lng * mPerDegLng;
      const y2 = p2.lat * M_PER_DEG_LAT;
      area += x1 * y2 - x2 * y1;
    }
    return Math.abs(area) / 2;
  }

  /** 圆面积（平方米） */
  function calcCircleArea(radius) {
    return Math.PI * radius * radius;
  }

  /** 距离格式化 */
  function fmtDistance(meters) {
    if (typeof meters !== "number" || !isFinite(meters)) return "—";
    if (meters >= 1000) return (meters / 1000).toFixed(2) + " km";
    return Math.round(meters) + " m";
  }

  /** 面积格式化 */
  function fmtArea(sqMeters) {
    if (typeof sqMeters !== "number" || !isFinite(sqMeters)) return "—";
    if (sqMeters >= 10000) return (sqMeters / 10000).toFixed(3) + " 公顷";
    return Math.round(sqMeters) + " m²";
  }

  return {
    EARTH_RADIUS,
    M_PER_DEG_LAT,
    haversineDistance,
    calcLineDistance,
    calcPolygonArea,
    calcCircleArea,
    fmtDistance,
    fmtArea,
  };
});
