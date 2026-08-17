// 标注相关工具：图片压缩 / 标注卡片 HTML / 高德几何双向转换 / 距离面积计算
// 类型词汇对齐 demo：marker/route/polygon/circle/measure/area（含 测距/测面）
// 几何统一存储格式（与后端 Item.geometry 对齐，兼容 AmapNavButton 取首点）：
//   Point     { type:'Point', lng, lat }
//   LineString{ type:'LineString', path:[[lng,lat],...] }   // route / measure 共用
//   Polygon   { type:'Polygon', path:[[lng,lat],...] }      // polygon / area 共用
//   Circle    { type:'Circle', center:[lng,lat], radius }

export type LngLat = [number, number];

export type Geometry =
  | { type: "Point"; lng: number; lat: number }
  | { type: "LineString"; path: LngLat[] }
  | { type: "Polygon"; path: LngLat[] }
  | { type: "Circle"; center: LngLat; radius: number };

// 工具栏按钮文案（与 demo 一致）；同时兼容旧类型键（point→marker, line→route）
export const TYPE_NAMES: Record<string, string> = {
  marker: "标记",
  route: "路线",
  polygon: "多边形",
  circle: "圆形",
  measure: "测距",
  area: "测面",
  // 旧键兼容（数据库可能残留迁移前的类型值）
  point: "标记",
  line: "路线",
  rectangle: "矩形",
};

/** 安全获取类型显示名（未知类型原样返回） */
export function typeName(type: string): string {
  return TYPE_NAMES[type] || type;
}

export function escapeHtml(s: unknown): string {
  return (s == null ? "" : String(s)).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string)
  );
}

export function escapeJsStr(s: string): string {
  return JSON.stringify(s).slice(1, -1);
}

/** 获取标注图片列表（兼容 images 数组） */
export function getItemImages(it: { images?: string[]; image?: string } | null): string[] {
  if (!it) return [];
  if (Array.isArray(it.images) && it.images.length) return it.images;
  if (it.image) return [it.image];
  return [];
}

/** 将图片压缩为较小 JPEG（上传前压缩，减小存储与 URL 长度） */
export function compressImage(dataUrl: string, maxWidth = 800, quality = 0.6): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const ratio = Math.min(4096 / img.width, 4096 / img.height, maxWidth / img.width, 1);
        const w = Math.round(img.width * ratio);
        const h = Math.round(img.height * ratio);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 20 * 1024 * 1024) {
      reject(new Error("图片过大，最大 20MB"));
      return;
    }
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

/** 构建 AMap.Marker 的自定义卡片 HTML（名称 + 备注 + 缩略图网格，复用 demo 结构）
 *  始终返回卡片（即使无 name/note/images 也展示未命名占位 + 醒目 badge），
 *  保证新建标注有清晰的视觉锚点。highlight=true 时附加 lm-card-new 类触发脉冲高亮。 */
export function buildMarkerContent(
  it: { name?: string | null; note?: string | null; images?: string[] },
  opts?: { highlight?: boolean; selected?: boolean }
): string {
  const imgs = getItemImages(it as any);
  const cls =
    "lm-card" +
    (opts?.highlight ? " lm-card-new" : "") +
    (opts?.selected ? " lm-card-selected" : "");
  let html = `<div class="${cls}">`;
  html += '<div class="lm-card-badge">📍</div>';
  // 批量选中标记（右上角 ✓ 徽标）
  if (opts?.selected) html += '<div class="lm-card-check" title="已选中">✓</div>';
  if (it.name) {
    html += `<div class="lm-name">${escapeHtml(it.name)}</div>`;
  } else {
    html += '<div class="lm-name lm-name-empty">未命名标注</div>';
  }
  if (it.note) html += `<div class="lm-note">${escapeHtml(it.note)}</div>`;
  if (imgs.length) {
    html += '<div class="lm-card-photos">';
    imgs.forEach(
      (src) =>
        (html += `<img class="lm-card-thumb" src="${escapeHtml(src)}" alt="" title="点击查看大图" onclick="window.__showImgPreview&&window.__showImgPreview('${escapeJsStr(src)}')"/>`)
    );
    html += "</div>";
  }
  html += "</div>";
  return html;
}

/** 从 MouseTool draw 事件的 overlay 提取几何存储对象（tool 为 demo 词汇） */
export function geometryFromOverlay(tool: string, obj: any): Geometry {
  if (tool === "marker") {
    const p = obj.getPosition();
    return { type: "Point", lng: p.lng, lat: p.lat };
  }
  if (tool === "circle") {
    const c = obj.getCenter();
    return { type: "Circle", center: [c.lng, c.lat], radius: obj.getRadius() };
  }
  // route / measure → LineString；polygon / area → Polygon
  const path = (obj.getPath() || []).map((p: any) => [p.lng, p.lat] as LngLat);
  const isPoly = tool === "polygon" || tool === "area";
  return (isPoly ? { type: "Polygon", path } : { type: "LineString", path }) as Geometry;
}

/** 将几何归一化为对象（接口返回可能是 JSON 字符串） */
export function asGeometry(g: any): Geometry | null {
  if (!g) return null;
  if (typeof g === "string") {
    try {
      return JSON.parse(g) as Geometry;
    } catch {
      return null;
    }
  }
  return g as Geometry;
}

/** 取几何首点（用于高德导航），兼容 4 类（自动处理字符串几何） */
export function firstLngLat(g: any): LngLat | null {
  const geo = asGeometry(g);
  if (!geo) return null;
  switch (geo.type) {
    case "Point":
      return [geo.lng, geo.lat];
    case "Circle":
      return geo.center;
    case "LineString":
    case "Polygon":
      return geo.path?.[0] ?? null;
    default:
      return null;
  }
}

/** 由存储几何生成 AMap 各类型 overlay 的构造参数（不含 map 实例） */
export function overlayOptions(g: Geometry): any {
  const common = { strokeColor: "#1e88e5", strokeWeight: 3 };
  switch (g.type) {
    case "Point":
      return { position: [g.lng, g.lat] };
    case "LineString":
      return { ...common, path: g.path, lineJoin: "round" };
    case "Polygon":
      return { ...common, path: g.path, fillColor: "#1e88e5", fillOpacity: 0.15 };
    case "Circle":
      return { ...common, center: g.center, radius: g.radius, fillColor: "#1e88e5", fillOpacity: 0.15 };
    default:
      return {};
  }
}

// ===== 距离 / 面积计算（移植自 demo geometry.js，等距圆柱投影近似，与 demo 一致）=====
const EARTH_RADIUS = 6371000; // 地球半径(米)
const M_PER_DEG_LAT = 111320; // 纬度每度约米数

function haversineDistance(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 折线总长度（米）：route / measure 共用 */
export function calcLineDistance(path: LngLat[]): number {
  if (!Array.isArray(path) || path.length < 2) return 0;
  let d = 0;
  for (let i = 1; i < path.length; i++) d += haversineDistance(path[i - 1], path[i]);
  return d;
}

/** 多边形面积（平方米）：polygon / area 共用（Shoelace 等距圆柱投影） */
export function calcPolygonArea(path: LngLat[]): number {
  if (!Array.isArray(path) || path.length < 3) return 0;
  const n = path.length;
  const latAvg = path.reduce((s, p) => s + p[1], 0) / n;
  const rad = Math.PI / 180;
  const mPerDegLng = M_PER_DEG_LAT * Math.cos(latAvg * rad);
  let area = 0;
  for (let i = 0; i < n; i++) {
    const p1 = path[i];
    const p2 = path[(i + 1) % n];
    const x1 = p1[0] * mPerDegLng;
    const y1 = p1[1] * M_PER_DEG_LAT;
    const x2 = p2[0] * mPerDegLng;
    const y2 = p2[1] * M_PER_DEG_LAT;
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

/** 圆面积（平方米） */
export function calcCircleArea(radius: number): number {
  return Math.PI * radius * radius;
}

export function fmtDistance(meters: number): string {
  if (typeof meters !== "number" || !isFinite(meters)) return "—";
  if (meters >= 1000) return (meters / 1000).toFixed(2) + " km";
  return Math.round(meters) + " m";
}

export function fmtArea(sqMeters: number): string {
  if (typeof sqMeters !== "number" || !isFinite(sqMeters)) return "—";
  if (sqMeters >= 10000) return (sqMeters / 10000).toFixed(3) + " 公顷";
  return Math.round(sqMeters) + " m²";
}
