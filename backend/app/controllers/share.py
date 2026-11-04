"""分享路由。

- POST /api/share        创建分享（选择性分享，30 天有效期）
- GET  /api/share/{token} 获取分享 payload（只读页 API）
- GET  /s/{token}        服务端渲染（SSR）只读页 + 微信卡片 og:* meta
"""
import json
import logging
import re

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)


def _escape_html(s: str) -> str:
    """转义用户输入，防止注入到 HTML / <script> 时造成 XSS。"""
    return (
        str(s)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&#39;")
    )


def render(template: str, vars: dict[str, str]) -> str:
    """单次正则替换，避免链式 str.replace 占位符污染。"""
    def _m(match):
        key = match.group(1)
        return vars.get(key, "")
    return re.sub(r"\{([A-Z_]+)\}", _m, template)

from app.controllers.auth import get_current_user_id
from app.core.config import get_settings
from app.core.db import get_db
from app.schemas.share import ShareCreate, ShareOut, SharePayload
from app.services.share_service import build_payload, create_share, get_valid_share

settings = get_settings()
router = APIRouter(prefix="/api/share", tags=["share"])
ssr_router = APIRouter()


@router.post("", response_model=ShareOut)
def create_share_route(
    payload: ShareCreate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    share = create_share(db, user_id, payload)
    return ShareOut(
        token=share.token,
        url=f"{settings.FRONTEND_URL.rstrip('/')}/s/{share.token}",
        expire_at=share.expire_at.isoformat(),
    )


@router.get("/{token}", response_model=SharePayload)
def get_share(token: str, db: Session = Depends(get_db)):
    share = get_valid_share(db, token)
    if not share:
        raise HTTPException(status_code=404, detail="分享不存在或已失效")
    return SharePayload(**build_payload(db, share))


# ---- SSR 只读页 ----
WECHAT_CRAWLER_UA = "MicroMessenger"

# 分享页 HTML 模板（使用 {PLACEHOLDER} 占位符，由 .replace() 替换）
# 注意：JS/CSS 中的 {} 无需转义（不用 .format()，不存在冲突问题）
_SHARE_PAGE_TEMPLATE = r"""<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>{TITLE} - label_maps 分享</title>
<style>
* { margin:0; padding:0; box-sizing:border-box; }
body { font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
#toolbar { height:44px;background:#1f2937;color:#fff;display:flex;align-items:center;padding:0 14px;font-weight:700;font-size:15px;flex-shrink:0; }
#toolbar span { margin-right:8px; }
.body { display:flex;height:calc(100vh - 44px); }
.sidebar { width:280px;min-width:280px;background:#f8fafc;border-right:1px solid #e5e7eb;overflow-y:auto;padding:10px;flex-shrink:0; }
.sidebar h3 { font-size:14px;color:#374151;margin-bottom:8px; }
.item { padding:8px 10px;border-radius:6px;margin-bottom:4px;cursor:pointer;font-size:13px;color:#1f2937;background:#fff;border:1px solid #e5e7eb;transition:background .15s,border-color .15s; }
.item:hover { background:#eef2ff;border-color:#c7d2fe; }
.item.selected { background:#dbeafe;border-color:#2563eb;box-shadow:0 0 0 2px rgba(37,99,235,.25) inset; }
.item .type-tag { display:inline-block;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;margin-right:6px; }
.type-marker { background:#dbeafe;color:#1d4ed8; } .type-route { background:#fef3c7;color:#b45309; }
.type-polygon { background:#dcfce7;color:#16a34a; } .type-circle { background:#ede9fe;color:#6d28d9; }
.type-measure { background:#ffedd5;color:#c2410c; } .type-area { background:#fce7f3;color:#be185d; }
.map-wrap { flex:1;position:relative;min-width:0; }
#map { width:100%;height:100%; }
.empty { color:#9ca3af;padding:20px;text-align:center;font-size:13px; }
.meta { font-size:11px;color:#6b7280;margin-top:4px; }
.img-thumb { width:96px;height:96px;object-fit:cover;border-radius:6px;border:1px solid #e5e7eb;margin-top:4px;cursor:zoom-in;vertical-align:middle;transition:transform .15s,box-shadow .15s; }
.img-thumb:hover { transform:scale(1.05);box-shadow:0 4px 12px rgba(0,0,0,.2); }
.img-grid { display:flex;gap:6px;flex-wrap:wrap;margin-top:4px; }
.img-grid img { width:96px;height:96px;object-fit:cover;border-radius:6px;border:1px solid #e5e7eb;cursor:zoom-in;transition:transform .15s,box-shadow .15s; }
.img-grid img:hover { transform:scale(1.05);box-shadow:0 4px 12px rgba(0,0,0,.2); }
.item-row { display:flex;align-items:flex-start;gap:8px; }
.item-info { flex:1;min-width:0; }
.infowin-img { max-width:400px;max-height:300px;border-radius:6px;margin-top:4px;cursor:zoom-in;display:block; }
.sidebar-header { display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px; }
.sidebar-header h3 { margin:0; }
#collapse-btn { width:26px;height:26px;flex:none;background:#e5e7eb;color:#374151;border:none;border-radius:6px;cursor:pointer;font-size:16px;line-height:1;display:flex;align-items:center;justify-content:center;transition:background .15s; }
#collapse-btn:hover { background:#d1d5db; }
/* 收起态：隐藏侧栏，靠左只保留「恢复菜单」条，地图占满全宽 */
.body.collapsed .sidebar { display:none; }
#restore-bar { display:none;position:fixed;left:0;top:50%;transform:translateY(-50%);width:40px;min-height:104px;padding:10px 0;background:#fff;border:1px solid #e5e7eb;border-left:none;border-radius:0 10px 10px 0;box-shadow:0 4px 16px rgba(0,0,0,.18);cursor:pointer;z-index:1000;user-select:none;flex-direction:column;align-items:center;justify-content:center;gap:10px; }
.body.collapsed #restore-bar { display:flex; }
#restore-bar:hover { background:#f1f5f9; }
.restore-arrow { font-size:18px;font-weight:700;line-height:1;color:#1f2937; }
.restore-text { writing-mode:vertical-rl;letter-spacing:3px;font-size:13px;font-weight:600;color:#374151; }
</style>
</head>
<body>
<div id="toolbar"><span>label_maps</span>{TITLE}</div>
<div class="body" id="body">
<div class="sidebar">
<div class="sidebar-header">
<h3>共享标注 ({COUNT})</h3>
<button id="collapse-btn" type="button" onclick="toggleSidebar()" title="收起菜单" aria-label="收起菜单">‹</button>
</div>
<div id="list"></div>
</div>
<div id="restore-bar" onclick="toggleSidebar()" title="恢复菜单" aria-label="恢复菜单"><span class="restore-arrow">»</span><span class="restore-text">菜单</span></div>
<div class="map-wrap"><div id="map"></div></div>
</div>
<script src="https://webapi.amap.com/maps?v=2.0&key={AMAP_KEY}"></script>
<script>
window._AMAPSecurityConfig = { securityJsCode: "{AMAP_SEC}" };

// 左侧「共享标注」菜单收起/展开（收起后靠左仅保留「恢复菜单」，避免遮挡地图）
// 定义在最前：即使地图 SDK 加载失败，菜单收起/恢复仍可用
function toggleSidebar() {
  var body = document.getElementById("body");
  body.classList.toggle("collapsed");
  // 侧栏显隐后地图容器尺寸变化，等布局稳定后重新计算画布
  setTimeout(function() { try { map && map.resize && map.resize(); } catch(e) {} }, 260);
}

var items = {ITEMS_JSON};
var map = new AMap.Map("map", { zoom:12, center:{CENTER} });
AMap.plugin(["AMap.ToolBar"], function() {
  map.addControl(new AMap.ToolBar());
});

var TYPE_NAMES = { marker:"标记", route:"路线", polygon:"多边形", circle:"圆形", measure:"测距", area:"测面" };
var listEl = document.getElementById("list");

if (!items.length) {
  listEl.innerHTML = '<div class="empty">暂无共享标注</div>';
} else {
  var idx = 0; // 用数组下标作为 item 的运行时 id（避免跨页面状态）
  var overlaysByIdx = {};
  var divsByIdx = {};
  var bounceTimers = {};

  function selectItem(i, ov, geo, type) {
    // 1) 清除上一个高亮（列表项 + marker 动画）
    if (selectItem.cur !== undefined && selectItem.cur !== i) {
      var prevDiv = divsByIdx[selectItem.cur];
      if (prevDiv) prevDiv.classList.remove("selected");
      var prevOv = overlaysByIdx[selectItem.cur];
      if (prevOv && prevOv.setAnimation) {
        prevOv.setAnimation("AMAP_ANIMATION_NONE");
      }
      if (bounceTimers[selectItem.cur]) {
        clearTimeout(bounceTimers[selectItem.cur]);
        delete bounceTimers[selectItem.cur];
      }
    }
    selectItem.cur = i;

    // 2) 高亮列表项（蓝色背景 + 滚动到可见）
    var div = divsByIdx[i];
    if (div) {
      div.classList.add("selected");
      try { div.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch(e) {}
    }

    // 3) 高亮 marker（弹跳 + 置顶 + 3 秒后自动停止）
    if (ov && ov.setAnimation) {
      try { ov.setAnimation("AMAP_ANIMATION_BOUNCE"); } catch(e) {}
    }
    if (ov && ov.setTop) { try { ov.setTop(true); } catch(e) {} }
    if (ov) {
      bounceTimers[i] = setTimeout(function() {
        try { ov.setAnimation("AMAP_ANIMATION_NONE"); } catch(e) {}
      }, 3000);
    }

    // 4) 自动定位+缩放（v2.0 API；用 setZoomAndCenter 合并调用避免动画冲突）
    if (type === "marker" && geo) {
      // 单点：合并 zoom+center，时长 200ms（比之前的 300ms 更灵敏）
      map.setZoomAndCenter(16, [geo.lng, geo.lat], false, 200);
    } else if (ov) {
      // 形状类：自适应视野
      map.setFitView(ov, false, [80, 80, 80, 80], 200);
    }
  }

  items.forEach(function(it) {
    try {
      var geo = typeof it.geometry === "string" ? JSON.parse(it.geometry) : it.geometry;
      if (!geo) { idx++; return; }

      var ov;
      // 构建图片 HTML（缩略图 + 点击放大；stopPropagation 避免冒泡触发列表项缩放）
      var imgs = (it.images && it.images.length) ? it.images : [];
      function imgHtml(arr, cls) {
        if (!arr || !arr.length) return '';
        return arr.map(function(u) {
          var safe = escapeHtml(u);
          return '<img class="' + (cls||'') + '" src="' + safe + '" data-src="' + safe + '" onclick="showImg(event,this)">';
        }).join('');
      }

      if (it.type === "marker") {
        var markerOpts = { position:[geo.lng, geo.lat], anchor:"bottom-center" };
        if (imgs.length > 0) {
          // marker icon 尺寸放大一倍（36→72），提升地图上可见性与可点击性
          markerOpts.icon = new AMap.Icon({
            size: new AMap.Size(72, 72),
            image: imgs[0],
            imageSize: new AMap.Size(72, 72)
          });
        }
        ov = new AMap.Marker(markerOpts);
        ov.on("click", (function(myOv, myGeo, myType, myI, myImgs, myIt) {
          return function(e) {
            selectItem(myI, myOv, myGeo, myType);
            // 同时打开 InfoWindow 显示名称/备注/图片（图片可点击放大）
            var iwContent = '';
            if (myIt.name) iwContent += '<b style="font-size:14px">' + escapeHtml(myIt.name) + '</b>';
            if (myIt.note) iwContent += '<br><small style="color:#6b7280">' + escapeHtml(myIt.note) + '</small>';
            if (myImgs.length) iwContent += '<div style="margin-top:6px">' + imgHtml(myImgs, 'infowin-img') + '</div>';
            if (!iwContent) iwContent = '<i>无信息</i>';
            // 复用或新建 InfoWindow（避免重复创建）；closeWhenClickMap=false 防止 marker click 冒泡触发关闭
            if (!myOv._iw) {
              myOv._iw = new AMap.InfoWindow({
                content: iwContent,
                offset: new AMap.Pixel(0, -36),
                isCustom: false,
                closeWhenClickMap: false
              });
            } else {
              myOv._iw.setContent(iwContent);
            }
            myOv._iw.open(map, myOv.getPosition());
          };
        })(ov, geo, it.type, idx, imgs, it));
      } else if (it.type === "route" || it.type === "measure") {
        ov = new AMap.Polyline({ path:geo.path, strokeColor:"#e53e3e", strokeWeight:3, lineJoin:"round" });
      } else if (it.type === "polygon" || it.type === "area") {
        ov = new AMap.Polygon({ path:geo.path, strokeColor:"#e53e3e", strokeWeight:3, fillColor:"#e53e3e", fillOpacity:0.15 });
      } else if (it.type === "circle") {
        ov = new AMap.Circle({ center:geo.center, radius:geo.radius, strokeColor:"#e53e3e", strokeWeight:3, fillColor:"#e53e3e", fillOpacity:0.15 });
      }
      if (ov) { ov.setMap(map); overlaysByIdx[idx] = ov; }

      // 列表项：点击 → 选中+缩放
      var div = document.createElement("div");
      div.className = "item";
      div.dataset.idx = String(idx);
      var tagCls = "type-" + (it.type || "marker");
      var thumbHtml = '';
      if (imgs.length > 0) {
        thumbHtml = '<div class="img-grid">' + imgHtml(imgs, 'img-thumb') + '</div>';
      }
      div.innerHTML = '<div class="item-row">'
        + (imgs.length > 0 ? '<div>' + thumbHtml + '</div>' : '')
        + '<div class="item-info">'
        + '<span class="type-tag ' + tagCls + '">' + (TYPE_NAMES[it.type]||it.type) + '</span>'
        + '<strong>' + escapeHtml(it.name || "未命名") + '</strong>'
        + (it.note ? '<div class="meta">' + escapeHtml(it.note) + '</div>' : '')
        + '</div></div>';
      div.onclick = (function(myOv, myGeo, myType, myI) {
        return function() { selectItem(myI, myOv, myGeo, myType); };
      })(ov, geo, it.type, idx);
      listEl.appendChild(div);
      divsByIdx[idx] = div;

      idx++;
    } catch(e) { console.error("Render item error:", it.name, e); idx++; }
  });
  if (items.length > 0) map.setFitView();
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, function(c) {
  return { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c];
}); }

// 点击图片放大查看（居中显示 + 边界约束 + 关闭按钮）
function showImg(e, imgEl) {
  if (e && e.stopPropagation) { e.stopPropagation(); e.preventDefault && e.preventDefault(); }
  var src = imgEl.getAttribute('data-src') || imgEl.src;
  var overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;';
  // 关闭按钮
  var closeBtn = document.createElement('div');
  closeBtn.innerHTML = '&#10005;';
  closeBtn.style.cssText = 'position:absolute;top:16px;right:18px;width:36px;height:36px;background:rgba(255,255,255,0.15);border-radius:50%;color:#fff;font-size:20px;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:background .2s;z-index:10;user-select:none;line-height:1;';
  closeBtn.onmouseenter = function() { this.style.background = 'rgba(255,255,255,0.3)'; };
  closeBtn.onmouseleave = function() { this.style.background = 'rgba(255,255,255,0.15)'; };
  // 图片容器（约束尺寸，使图片自适应居中）
  var imgWrap = document.createElement('div');
  imgWrap.style.cssText = 'display:flex;align-items:center;justify-content:center;max-width:calc(100vw - 40px);max-height:calc(100vh - 40px);';
  var bigImg = document.createElement('img');
  bigImg.src = src;
  bigImg.style.cssText = 'max-width:100%;max-height:100%;border-radius:8px;box-shadow:0 8px 32px rgba(0,0,0,0.5);object-fit:contain;display:block;';
  imgWrap.appendChild(bigImg);
  overlay.appendChild(imgWrap);
  overlay.appendChild(closeBtn);
  // 点击背景或关闭按钮关闭；阻止图片冒泡
  var closeFn = function(ev) {
    ev && ev.stopPropagation && ev.stopPropagation();
    if (overlay.parentNode) document.body.removeChild(overlay);
  };
  overlay.onclick = closeFn;
  closeBtn.onclick = closeFn;
  imgWrap.onclick = function(ev) { ev.stopPropagation(); };
  bigImg.onclick = function(ev) { ev.stopPropagation(); };
  document.body.appendChild(overlay);
}
</script>
</body></html>"""


@ssr_router.get("/s/{token}", include_in_schema=False)
def share_page(token: str, request: Request, db: Session = Depends(get_db)):
    share = get_valid_share(db, token)
    if not share:
        return HTMLResponse("<h1>分享不存在或已失效</h1>", status_code=404)

    ua = request.headers.get("user-agent", "")
    payload = build_payload(db, share)
    title = share.title or "路线备注分享"
    desc = f"共 {len(payload['items'])} 个标注"

    # 微信爬虫：返回带 og:* meta 的轻量页面
    if WECHAT_CRAWLER_UA in ua:
        og_image = f"{settings.OSS_PUBLIC_BASE}/previews/{token}.jpg"
        tpl = (
            '<!doctype html><html lang="zh"><head>'
            '<meta charset="utf-8"><meta property="og:type" content="website">'
            '<meta property="og:title" content="{TITLE}">'
            '<meta property="og:description" content="{DESC}">'
            '<meta property="og:image" content="{OG}">'
            "<title>{TITLE}</title></head><body></body></html>"
        )
        html = render(tpl, {
            "TITLE": _escape_html(title),
            "DESC": _escape_html(desc),
            "OG": _escape_html(og_image),
        })
        return HTMLResponse(html)

    # 真人：渲染完整的只读分享页（含高德地图 + 标注列表）
    items_json = json.dumps(payload["items"], ensure_ascii=False, default=str)
    # 防止 JSON 中的 </script> 逃逸出 <script> 块（HTML 解析器不识别 \u003c）
    items_json = items_json.replace("<", "\\u003c")

    try:
        center = _guess_center(payload["items"])
        html = render(_SHARE_PAGE_TEMPLATE, {
            "TITLE": _escape_html(title),
            "COUNT": str(len(payload["items"])),
            "AMAP_KEY": settings.AMAP_KEY,
            "AMAP_SEC": settings.AMAP_SECURITY_CODE,
            "ITEMS_JSON": items_json,
            "CENTER": center,
        })
        return HTMLResponse(html)
    except Exception:
        logger.exception("SSR 分享页渲染失败: token=%s", token)
        return HTMLResponse(
            "<h1>页面暂时无法显示</h1><p>分享页渲染出错，请稍后重试或联系分享者。</p>",
            status_code=500,
        )


def _guess_center(items: list) -> str:
    """从标注列表猜测地图中心点（兼容 center 为 [lng,lat] 数组或 {lng,lat} 对象）。"""
    for it in items:
        geo = it.get("geometry")
        if isinstance(geo, str):
            try:
                geo = json.loads(geo)
            except Exception:
                continue
        if not isinstance(geo, dict):
            continue
        # Point：{type:Point, lng, lat} 或 {type:Point, coordinates:[lng,lat]}
        if geo.get("type") == "Point":
            if "lng" in geo and "lat" in geo:
                try:
                    return json.dumps([float(geo["lng"]), float(geo["lat"])])
                except (ValueError, TypeError):
                    continue
            coords = geo.get("coordinates")
            if isinstance(coords, (list, tuple)) and len(coords) >= 2:
                try:
                    return json.dumps([float(coords[0]), float(coords[1])])
                except (ValueError, TypeError):
                    continue
        # Circle 等含 center 的几何：兼容数组与对象两种写法
        center = geo.get("center")
        if isinstance(center, (list, tuple)) and len(center) >= 2:
            try:
                return json.dumps([float(center[0]), float(center[1])])
            except (ValueError, TypeError):
                continue
        if isinstance(center, dict) and "lng" in center and "lat" in center:
            try:
                return json.dumps([float(center["lng"]), float(center["lat"])])
            except (ValueError, TypeError):
                continue
        # 路线/多边形/测面：取首点（兼容 path 与 coordinates）
        path = geo.get("path") or geo.get("coordinates")
        if isinstance(path, (list, tuple)) and len(path) > 0:
            p = path[0]
            if isinstance(p, (list, tuple)) and len(p) >= 2:
                try:
                    return json.dumps([float(p[0]), float(p[1])])
                except (ValueError, TypeError):
                    continue
            if isinstance(p, dict) and "lng" in p and "lat" in p:
                try:
                    return json.dumps([float(p["lng"]), float(p["lat"])])
                except (ValueError, TypeError):
                    continue
    return json.dumps([116.397, 39.908])
