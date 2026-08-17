# 微信链接卡片预览（Link Card Preview）— 详细实施方案

> 目标：朋友在微信里收到分享链接时，显示一张带**标题 + 描述 + 缩略图**的卡片，而非裸链接。
> 实现基准：以当前 `demo/` 的全部功能为生产环境要实现的目标（不做 demo 改造，仅据此规划）。
> 适用版本：v1（Web 创建页 + 只读分享页），App 端为后续阶段。
> 部署拓扑：**测试环境 = 本机 Windows**（开发/自测）｜**生产环境 = 天翼云 ECS（Ubuntu 24.04）**。

---

## 1. 功能映射（demo → 生产）

| demo 现有功能 | 生产环境对应实现 | 卡片预览是否涉及 |
|---------------|------------------|------------------|
| 标记 / 路线 / 多边形 / 圆形 / 测距 / 测面 | 同类型标注（FastAPI 存储，高德 JS API 渲染） | 是 — 缩略图需展示这些图形 |
| 名称 + 备注 | item.name / item.note 字段 | 是 — 进 og:title / og:description |
| 图片（image→images 数组，多图画廊） | 同数据模型 | 是 — 卡片缩略图优先取第一张 |
| 分组（上下级菜单 folders 树） | 同数据模型 | 部分 — 描述里可带分组数统计 |
| 卫星图层（Esri World Imagery） | 高德卫星/路况图层替代 | 否 — 仅内部渲染 |
| 选择性分享（勾选部分标注） | `/s/{token}` 绑定选中子集 | 是 — 卡片描述反映选中的项数 |
| 只读分享视图 | 独立只读页 `/s/{token}` | 是 — 即卡片指向的落地页 |
| 分享链接压缩图片 | 服务端压缩，存入对象存储 | 是 — 缩略图来源 |

**结论**：卡片预览需要的核心信息 = 标题（含标注主题）+ 描述（标注数量/类型统计）+ 缩略图（地图截图或首图）。

---

## 2. 架构选型（多维度对比 + 推荐）

> 以下每个维度列出候选方案并给出 v1 推荐，理由基于「小团队、单项目、低成本、易迁移」。

### 2.1 分享页渲染架构

| 方案 | 描述 | 优劣 | 推荐 |
|------|------|------|------|
| **A. 单体 SSR** | FastAPI 同时提供 API + SSR 分享页（UA 判断返回带 meta 的 HTML）+ 只读 SPA 入口 | 单仓库单进程，meta 注入与数据同源，部署简单 | ✅ **推荐** |
| B. 前后端分离 | 前端 Vue 独立部署（静态托管），后端仅 API，SSR 用独立轻服务 | 前后端独立伸缩，但分享页 meta 需跨服务取数，链路长 | ❌ v1 过度 |
| C. 全静态预渲染 | 构建时为每个 token 预生成 .html | 微信抓取极快，但 token 动态、量级不可控，不适用 | ❌ 不适用 |

**选 A**：微信抓取必须 SSR，且分享页数据就是 API 数据，单体最省事。

### 2.2 预览图生成架构

| 方案 | 描述 | 优劣 | 推荐 |
|------|------|------|------|
| **A. 进程内后台任务 + 队列** | FastAPI 内用线程池/async 任务，串行生成截图，失败重试 | 零额外组件，SQLite 项目够用 | ✅ **推荐（v1）** |
| B. 独立截图微服务 | Playwright Service 独立部署，消息队列解耦 | 伸缩性好，但引入 MQ + 服务治理，v1 重 | ❌ v2 再上 |
| C. Serverless 函数 | 天翼云函数计算按需截图 | 免运维，但冷启动慢、浏览器依赖打包麻烦 | ⚠️ 备选 |

**选 A**：v1 流量小，进程内队列足够；封装 `Storage`/`Renderer` 接口，后续可无痛切 B/C。

### 2.3 部署形态

| 方案 | 描述 | 优劣 | 推荐 |
|------|------|------|------|
| **A. 单 ECS + Docker Compose** | 天翼云一台 ECS，Compose 编排 FastAPI + Nginx + 可选 Redis | 成本低、可控、迁移靠 `docker compose up` | ✅ **推荐** |
| B. Kubernetes | 多节点编排 | 弹性强但运维重，v1 杀鸡用牛刀 | ❌ |
| C. 裸机 systemd | 直接 pip/uvicorn + Nginx | 简单，但缺隔离、回滚难 | ⚠️ 仅本机测试 |

**选 A（生产）/ C（本机测试）**。

### 2.4 存储选型

| 组件 | v1（测试/起步） | v2（规模化） | 说明 |
|------|----------------|--------------|------|
| 数据库 | **SQLite**（单文件） | PostgreSQL | SQLite 易备份/迁移，单用户项目足够 |
| 图片存储 | 本地磁盘目录 | **天翼云 OSS / 对象存储** + CDN | og:image 必须公网 URL，OSS 必备 |
| 配置 | `.env` 环境变量 | 同左 + Secret 管理 | 抽象 `Storage` 接口，本地↔OSS 切换无感 |

### 2.5 地图 SDK

| 方案 | 说明 | 推荐 |
|------|------|------|
| **高德 JS API 2.0** | 生产必备（国内 POI/卫星/路况，需 key + 域名白名单） | ✅ 生产 |
| OSM + Leaflet（demo 现用） | 国内访问慢、无中文 POI，仅适合 demo | ❌ 生产不采用 |

**关键**：高德 key 需绑定**已备案域名**，与微信卡片的备案要求同源，提前申请。

### 2.6 选型总览（v1 推荐栈）

```
前端：Vue3 + Vite + 高德 JS API 2.0（创建页 + 只读分享页）
后端：FastAPI + SQLAlchemy + SQLite（v1）→ PostgreSQL（v2）
截图：进程内 Playwright/Puppeteer + 本地磁盘（测试）/ 天翼云 OSS（生产）
部署：本机 Windows（开发自测） → 天翼云 ECS Ubuntu 24.04 + Docker Compose + Nginx + HTTPS
```

---

## 3. 整体架构与微信抓取流程

```
┌─────────────┐   ① 生成分享    ┌──────────────┐   ② 存 DB    ┌──────────────┐
│  创建端 Web  │ ──────────────▶ │  FastAPI     │ ───────────▶ │  SQLite      │
│  (Vue3)     │   POST /api/... │  (后端)      │   token+items │  share_tokens│
└─────────────┘                 └──────┬───────┘               └──────────────┘
                                        │ ③ 异步生成预览图
                                        ▼
                                 ┌──────────────┐  上传   ┌────────────────┐
                                 │ Playwright   │ ──────▶ │ OSS / CDN      │
                                 │ 截图合成     │         │ preview.jpg    │
                                 └──────────────┘         └────────────────┘
                                                           │
┌─────────────┐   ④ 微信爬取     ┌──────────────┐          │
│  微信客户端  │ ◀── URL ────── │  GET /s/{token}             │
│  (朋友)     │   meta 标签     │  SSR 注入 og:*             │
└─────────────┘                 └──────────────┘             │
                                        │ ⑤ 渲染卡片          │
                                        ▼                    │
                              微信聊天卡片(标题/描述/图) ◀─────┘ og:image 指向 CDN
```

**关键约束**：微信爬虫是「服务端 HTTP GET」，**不执行 JS**。因此 `/s/{token}` 必须是**服务端渲染（SSR）** 的静态 HTML，meta 标签直接写在 `<head>` 里。

---

## 4. 分享流程改造

### 4.1 demo 现状（仅参考，不改动）
- URL 形如 `https://host/#share=<base64>`，数据全在 hash 片段，前端解析
- 问题：微信爬虫看不到 hash；无法 SSR；base64 不能当 og:image

### 4.2 生产目标
1. 用户勾选要分享的标注 → 点「生成分享链接」
2. 前端 `POST /api/share` 携带 `{ items, folders, title?, desc? }`
3. 后端：
   - 生成 `token`（nanoid 12 位）
   - 写入 `share_tokens` 表
   - 入队异步生成预览图（不影响接口返回）
   - 返回 `https://domain/s/{token}`
4. 朋友打开 `/s/{token}`：微信爬虫 → SSR 版（带 meta）；真人 → 只读 SPA

### 4.3 数据表（SQLite / v2 换 PG）
```sql
CREATE TABLE share_tokens (
  token        TEXT PRIMARY KEY,
  payload      TEXT NOT NULL,        -- JSON: {items, folders}
  title        TEXT,
  description  TEXT,
  preview_url  TEXT,                 -- og:image 指向的 OSS/CDN 地址
  created_at   INTEGER NOT NULL,
  expire_at    INTEGER,
  views        INTEGER DEFAULT 0
);
```

---

## 5. 服务端渲染 Meta 注入

### 5.1 路由（UA 判断）
```python
@app.get("/s/{token}")
async def share_page(token: str, request: Request):
    rec = db.get_share(token)
    if not rec:
        return RedirectResponse("/404")
    ua = request.headers.get("User-Agent", "").lower()
    is_bot = any(k in ua for k in ["micromessenger","wechat","facebookexternalhit","twitterbot","baiduspider"])
    if is_bot:
        return HTMLResponse(render_share_ssr(rec))   # 带 og:* meta 的静态 HTML
    return FileResponse("dist/index.html")           # 真人 → SPA 入口
```

### 5.2 SSR 模板
```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8"/>
  <title>{{ title }}</title>
  <meta property="og:type" content="website"/>
  <meta property="og:title" content="{{ title }}"/>
  <meta property="og:description" content="{{ desc }}"/>
  <meta property="og:image" content="{{ preview_url }}"/>
  <meta property="og:url" content="{{ share_url }}"/>
  <meta name="twitter:card" content="summary_large_image"/>
  <meta name="twitter:image" content="{{ preview_url }}"/>
  <meta itemprop="name" content="{{ title }}"/>
  <meta itemprop="image" content="{{ preview_url }}"/>
</head>
<body><div id="app"></div><script src="/assets/share-readonly.js"></script></body>
</html>
```

### 5.3 标题/描述自动生成（后端）
```python
def build_meta(rec):
    items = json.loads(rec.payload)["items"]
    n = len(items)
    types = Counter(it["type"] for it in items)
    type_cn = {"marker":"标记","route":"路线","polygon":"多边形",
               "circle":"圆形","measure":"测距","area":"测面"}
    parts = [f"{type_cn.get(t,t)}{c}个" for t,c in types.items()]
    title = rec.title or f"我的地图标注分享（{n}项）"
    desc  = rec.description or f"分享 {n} 个标注：" + "、".join(parts)
    return title, desc
```

---

## 6. 预览图生成（核心）

微信卡片的「图」必须是**公网可访问的 URL 图片**，不能用 base64、不能用 localhost。

### 方案 A：Playwright 截图（推荐，所见即所得）
与 demo 已用的 Playwright 同宗（本机 Windows 已具备运行环境）。

```
1. 后端拿到 token + items
2. 启动 headless 浏览器，打开内部渲染页：
   https://internal/s/render/{token}（专给截图用的全屏只读页）
3. 等地图瓦片 + 标注渲染完成（waitForSelector / 固定 delay）
4. page.screenshot({ clip: {x:0,y:0,width:600,height:400} })
5. 用 sharp / PIL 压缩到 < 200KB、600×400
6. 上传 OSS → https://cdn.example.com/previews/{token}.jpg
7. 回写 share_tokens.preview_url
```
- 渲染页：全屏地图居中显示所有标注 bounding box，标注用 demo 同款颜色/样式；顶部半透明标题条、底部「共 N 项 · label_maps」水印；含图标注在角落贴 1 张缩略图增强辨识。
- 优点：和用户看到的分享页一致，最直观。
- 缺点：headless 浏览器吃内存，建议 `--single-process --no-sandbox`，队列串行 + 限流。

### 方案 B：高德静态图 + Canvas 合成（轻量降级）
- 用高德静态图 API（`/v3/staticmap`）拼底图，Pillow/Sharp 画标注点位 + 文字摘要。
- 适合标注少、要求低延迟；静态图 API 有配额，需缓存。

**推荐**：v1 用方案 A；高峰期/截图服务故障时降级方案 B 或默认图。

---

## 7. 微信 Meta 标签规范与限流

| 标签 | 值 | 说明 |
|------|----|------|
| `og:title` | ≤ 30 字 | 过长微信截断 |
| `og:description` | ≤ 60 字 | 同上 |
| `og:image` | https URL，建议 **600×400**（至少 300×200） | JPG/PNG，**< 1MB** |
| `og:image:width/height` | 显式声明加速抓取 | 可选但推荐 |
| 域名 | 需 **ICP 备案** + **HTTPS** | 否则微信提示「已停止访问该网页」 |

**微信缓存坑**：按 URL 缓存卡片内容（数小时~1天）。调试用**不同 token / 加 `?v=时间戳`** 绕过；或用微信公众平台「链接校验」工具刷新。

---

## 8. 测试环境（本机 Windows）

> 定位：开发自测 + 功能验证 + 截图服务验证。**微信真机卡片预览无法在本机验证**（爬虫从腾讯服务器发起，需公网 HTTPS 域名）。

### 8.1 环境组成
| 组件 | Windows 本机方案 |
|------|------------------|
| 运行时不冲突 | 用 WSL2（Ubuntu 22.04）跑 FastAPI + 截图服务，与 Windows 文件系统互通；或纯 Windows Python venv |
| 数据库 | 本地 `app.db`（SQLite） |
| 图片存储 | 本地目录 `./previews/`（Storage 接口实现 `LocalStorage`） |
| 前端 | Vite dev server（`npm run dev`）或构建后 `dist/` |
| 地图 SDK | 高德 key 绑 `localhost` / `127.0.0.1`（高德允许本地调试域名） |

### 8.2 启动方式（推荐 WSL2 + PowerShell 并行）
```powershell
# 终端1（WSL2）：后端
wsl -e bash -c "cd /mnt/c/.../label_maps/backend && uvicorn main:app --reload --port 8000"

# 终端2（Windows）：前端
cd label_maps/frontend && npm run dev

# 终端3：截图服务（同后端进程，或独立）
# 已随 FastAPI 启动
```

### 8.3 本机如何验证「微信卡片逻辑」（无公网时）
微信真机预览需公网 HTTPS，本机只能验证**逻辑正确性**：
1. **SSR meta 正确性**：用 curl 模拟微信 UA 抓取本地 SSR 页，断言 og:* 标签存在且值正确
   ```powershell
   curl -A "Mozilla/5.0 MicroMessenger/8.0" http://localhost:8000/s/testtoken
   # 检查输出 HTML 里 <meta property="og:image"> 等
   ```
2. **截图服务**：直接调截图接口，肉眼看生成的 `./previews/testtoken.jpg` 是否含地图标注
3. **内网穿透临时验证（可选）**：用 ngrok / 花生壳 把本机 8000 暴露为公网 URL，**临时**在微信里发链接验证卡片（注意：未备案域名微信可能拦截，仅作临时联调；ngrok 免费域名常被微信风控）
4. **微信开发者工具**：可模拟部分分享卡片渲染（非 100% 等效，仅供参考）

### 8.4 本机验证清单
- [ ] `curl` 微信 UA 抓取 `/s/{token}` 返回含 og:title/description/image 的 HTML
- [ ] 截图接口生成本地 jpg，含地图 + 标注概览
- [ ] 预览图尺寸 600×400、< 1MB
- [ ] 只读 SPA 正常渲染（浏览器开 `/s/{token}`）

---

## 9. 生产环境（天翼云 ECS）

> 定位：真实对外服务，微信真机卡片预览的唯一验收场。

### 9.1 主机与系统
- 天翼云 ECS：**Ubuntu 24.04 LTS**
- 规格：2 vCPU / 4 GB 起（截图服务吃内存，后续可升配或独立截图节点）
- 带宽：按量或固定带宽（图片走 OSS/CDN，ECS 出流量小）

### 9.2 必做前置（硬约束）
| 项 | 说明 | 阻塞级别 |
|----|------|----------|
| **ICP 备案** | 域名备案（天翼云可代提交），未备案例微信直接拦截 | 🔴 硬阻塞 |
| **HTTPS 证书** | Let's Encrypt 免费或云厂商证书，Nginx 终止 SSL | 🔴 硬阻塞 |
| **高德 key 域名白名单** | 高德 JS API key 绑定已备案域名 | 🔴 硬阻塞 |
| OSS + CDN | 预览图公网访问 + 加速 | 🟠 强烈建议 |

### 9.3 部署形态（Docker Compose）
```yaml
# docker-compose.yml（天翼云 ECS）
services:
  backend:
    build: ./backend
    environment:
      - DATABASE_URL=sqlite:////data/app.db
      - STORAGE_BACKEND=oss
      - OSS_ENDPOINT=...
      - BASE_URL=https://your-domain.com
      - AMAP_KEY=...
    volumes: ["share_data:/data"]
  nginx:
    image: nginx:alpine
    ports: ["80:80","443:443"]
    volumes: ["./nginx/conf:/etc/nginx/conf.d","./certs:/certs"]
    depends_on: [backend]
volumes: { share_data: }
```
- Nginx 反代 `/api` → backend:8000；`/` → 前端静态 `dist/`；`/s/*` → backend SSR
- SSL 证书自动续期（certbot）

### 9.4 生产验证清单（真机）
- [ ] 真机微信发 `/s/{token}` 链接 → 出现标题+描述+缩略图卡片
- [ ] 缩略图清晰展示地图标注概览
- [ ] 点击卡片打开只读页，标注/图片/分组与发送端一致
- [ ] 不同 token 卡片内容不串
- [ ] HTTPS 证书有效，无浏览器/微信安全警示

---

## 10. 迁移方案（本机 Windows → 天翼云）

> 核心原则：**配置与代码分离（环境变量），存储抽象接口，数据库单文件可拷贝**。

### 10.1 配置分离（关键）
所有环境差异走 `.env`，不写死在代码：
```ini
# .env.test（本机）
DATABASE_URL=sqlite:///./app.db
STORAGE_BACKEND=local
LOCAL_PREVIEW_DIR=./previews
BASE_URL=http://localhost:8000
AMAP_KEY=本地调试key

# .env.prod（天翼云）
DATABASE_URL=sqlite:////data/app.db
STORAGE_BACKEND=oss
OSS_ENDPOINT=https://oss-cn-xxx.aliyuncs.com
OSS_BUCKET=label-maps-previews
OSS_CDN=https://cdn.your-domain.com
BASE_URL=https://your-domain.com
AMAP_KEY=生产key（绑备案域名）
```
- 代码里 `get_settings()` 读环境变量；`Storage` 工厂按 `STORAGE_BACKEND` 返回 `LocalStorage` / `OssStorage` 实例
- 迁移 = 改 `.env` + 改 `STORAGE_BACKEND`，业务代码零改动

### 10.2 代码迁移
```
本机（Git 私有仓库）
   git push origin main
        ↓
天翼云 ECS
   git clone / git pull
   docker compose build && docker compose up -d
```
- 镜像版本化：`backend:DATE` 或 git commit sha，便于回滚
- 每次发布打 git tag（如 `v1.0.0`）

### 10.3 数据迁移
| 数据 | 测试 → 生产 | 说明 |
|------|-------------|------|
| `share_tokens` 表 | SQLite 文件 `scp` 拷贝 或 `sqlite3 .dump` 导入 | v1 数据量小，直接搬 |
| 预览图 | 本地 `./previews/*.jpg` → 批量上传 OSS | 或用脚本重跑截图服务重新生成 |
| 用户数据 | v1 无多用户，暂无 | v2 引入 PG 后走 pg_dump |

### 10.4 存储后端切换（本地 → OSS）
- `Storage` 抽象：
  ```python
  class Storage(ABC):
      @abstractmethod
      def save(self, key: str, data: bytes) -> str: ...  # 返回公网 URL
      @abstractmethod
      def delete(self, key: str): ...
  ```
- `LocalStorage.save` 存本地目录，返回 `http://localhost:8000/previews/key`（测试）
- `OssStorage.save` 传 OSS，返回 `https://cdn.domain/previews/key`（生产）
- 迁移时只需切 `.env` 的 `STORAGE_BACKEND`，无需改调用方

### 10.5 域名与备案迁移路径
```
测试期：localhost / ngrok 临时公网（仅联调，不稳）
   ↓ 购买域名 + 天翼云提交 ICP 备案（约 1-2 周）
生产期：已备案域名 + HTTPS + 高德 key 绑该域名
   ↓ 微信真机验收
正式上线
```
- 备案期间可并行开发/本机测试，不阻塞代码进度

### 10.6 回滚方案
- 代码：`git checkout <last-tag>` + `docker compose up -d`
- 数据：迁移前备份 `app.db` + `previews/`，异常时恢复
- 配置：`.env.prod` 版本管理（随仓库或 Secret 管理）

### 10.7 迁移检查清单
- [ ] `.env.prod` 配齐（DB/STORAGE/OSS/BASE_URL/AMAP_KEY）
- [ ] `Storage` 后端切 `oss`，本地 `local` 路径不进生产镜像
- [ ] ECS 上 `docker compose up -d` 成功，健康检查通过
- [ ] Nginx HTTPS + 域名解析生效
- [ ] 高德 key 域名白名单含生产域名
- [ ] 数据库 + 预览图迁移完成（或截图服务重跑）
- [ ] 真机微信卡片验收通过

---

## 11. 微信 JS-SDK 自定义分享（可选增强，v1.5+）

若希望**朋友打开分享页后，再转发**时也能带卡片（而非默认抓取），需：
1. 公众号 `appId` + 后端 `jsapi_ticket` 签名
2. 分享页引入 `jweixin-1.6.0.js`
3. `wx.config` + `wx.updateAppMessageShareData({ title, desc, link, imgUrl })`
4. `imgUrl` 同样需公网 HTTPS 地址

> v1 仅做「首次发送卡片」（服务端 meta 即可），转发增强放 v1.5。

---

## 12. 任务拆分（里程碑）

| 阶段 | 任务 | 环境 | 产出 |
|------|------|------|------|
| M0 准备 | 域名购买 + 天翼云 ICP 备案提交 + 高德 key 申请 | 跨环境 | 备案号 / key |
| M1 后端基础 | ShareToken 表 + `/api/share` + `/s/{token}` 路由 + `.env` 配置分离 | 本机 Windows | 可生成 token 链接 |
| M2 SSR | UA 判断 + SSR 模板 + 自动标题/描述 + curl 验证 | 本机 Windows | 爬虫可见 meta |
| M3 预览图 | Playwright 截图服务 + Storage 抽象（Local 先实现）+ OSS 后实现 | 本机→天翼云 | og:image 可用 |
| M4 部署 | Docker Compose + Nginx + HTTPS + OSS/CDN | 天翼云 | 真实微信可抓取 |
| M5 验收 | 真机发链接给微信好友，确认卡片渲染 | 天翼云 | 验收通过 |
| M6（可选） | 微信 JS-SDK 转发增强 | 天翼云 | 二次转发也带卡片 |

---

## 13. 风险与注意事项

1. **备案是硬前置**：未备案域名微信直接拦截，M0 必须最早启动（周期 1-2 周）。
2. **爬虫不执行 JS**：任何前端注入 meta 的做法全部无效，必须 SSR。
3. **og:image 必须真实 URL**：本机 base64/localhost 思路生产要转 OSS 地址。
4. **微信缓存**：调试换 token，勿用同一 URL 反复测。
5. **headless 浏览器资源**：截图服务独立部署/限流，失败时降级为方案 B 或默认图。
6. **本机无法真机验卡片**：本机只验逻辑（curl UA + 截图文件），真机卡片只在天翼云验证。
7. **图片合规**：用户上传图可能含敏感内容，预览图公开可见，需内容安全审核（v2）。
8. **过期清理**：`expire_at` + 定时任务清理 DB + OSS 孤儿文件。
9. **配置泄露**：`.env.prod` 含 OSS key / AMAP_KEY，勿提交公开仓库，用 Secret 管理。

---

## 14. 验收标准

- [ ] 在微信聊天中粘贴 `/s/{token}` 链接，出现标题+描述+缩略图卡片
- [ ] 缩略图清晰展示地图标注概览（或首图）
- [ ] 点击卡片正确打开只读分享页，标注/图片/分组与发送端一致
- [ ] 不同 token 卡片内容相互独立（不串）
- [ ] 未备案/异常时优雅降级（默认图 + 通用标题）
- [ ] 本机测试环境可通过 curl UA 验证 SSR meta 正确性
- [ ] 迁移到天翼云后配置/存储零代码改动切换成功
