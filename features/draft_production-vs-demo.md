# 生产前端 vs demo 功能一致性测试报告

> 状态：`draft_`（测试结论，待确认是否据此启动迁移实现）
> 测试时间：2026-08-13 晚
> 测试环境：本机 Windows — 后端 `:8001`（FastAPI 已验证）、前端 `:5173`（Vite 已验证）、`frontend/.env` 的 `VITE_AMAP_KEY` 为空

## 一、测试结论（一句话）

**生产前端与 demo 不一致 —— 生产前端目前是「接口级骨架」，仅 4/14 项功能真正可用，其余为 `TODO` 占位；且因 `.env` 缺高德 key，地图整体无法渲染。**

demo 是经 63/63 自动化测试（22 单元 + 41 E2E）验证的**完整可用原型**；生产前端是把 demo 的交互「搬迁」为 Vue3 分层代码的**未实现壳**。

## 二、逐项功能对照表

| # | demo 已验证功能 | 生产前端现状 | 一致性 | 证据 |
|---|----------------|-------------|--------|------|
| 1 | 地图底图 + 5 类标注绘制（点/线/面/圆/矩形） | 仅 `new AMap.Map`，`renderItems()` 是空循环 | ❌ 缺失 | `MapView.vue:23-30` 空循环 + TODO |
| 2 | marker 卡片真实缩略图网格（多图自动增宽） | 无 | ❌ 缺失 | 同上 |
| 3 | hover 浮动预览（position:fixed） | 无 | ❌ 缺失 | 无对应代码 |
| 4 | 选择性分享弹窗（勾选非全量） | UI 有 checkbox + 生成链接调 API | ⚠️ 部分 | `ShareDialog.vue`（无搜索，符合「朋友不用搜」） |
| 5 | 卫星图层切换（右上角按钮） | 仅 `store.toggleSatellite()` 切状态 + 加载了 `AMap.Satellite` 插件，但从未 `addLayer` | ⚠️ 部分 | `useAmap.ts:12` 加载插件；`MapView.vue` 未监听 `satellite` 加图层 |
| 6 | 分组递归树 + 显隐 checkbox | 拉了 tree 但模板是**平面占位**（无递归、无 checkbox、无展开） | ❌ 缺失 | `FolderTree.vue:17-29` 占位 |
| 7 | 朋友只读页「不用搜索」 | 正确无搜索框 | ✅ 一致 | `ShareReadOnly.vue:21` |
| 8 | 创建后详情面板自动隐藏 | 仅 `store.select(null)` 收起动作，无创建流程 | ⚠️ 部分 | `AnnotationEditor.vue` 无回填/创建 |
| 9 | 缩放自动收起面板（zoomend） | 无 zoomend 监听 | ❌ 缺失 | 无对应代码 |
| 10 | 「标注编辑区」标题 | 有 | ✅ 一致 | `AnnotationEditor.vue:24` |
| 11 | 多图画廊 lightbox | 完整实现（缩略图网格 + 大图 + 左右 + 计数） | ✅ 一致 | `ImageGallery.vue` |
| 12 | 高德导航跳转（新增功能） | 完整实现（解析 geometry → 唤起 uri.amap.com） | ✅ 一致 | `AmapNavButton.vue` |
| 13 | 微信 OAuth 登录 | 有按钮 + code 换 token 流程 | ⚠️ 部分 | `Login.vue`（需后端 + 微信测试号联调） |
| 14 | 备注超长自动换行 | `textarea` 自然换行 | ⚠️ 部分 | 无显式 `word-break` CSS |

**地图引擎差异（预期内）**：demo 用 Leaflet + OSM；生产按产品说明书改用**高德 JS API 2.0**。这是确认的架构决策，不算不一致。

## 三、测试中发现的问题

| 严重度 | 问题 | 处理 |
|--------|------|------|
| 🔴 阻断 | `ShareDialog.vue` 第 30 行把 `/* TODO */` 内联注释写进 `@click` 属性 → Vue 编译 500、页面加载即崩 | **已修复**：改为 `@click="shareToWechat"` + 占位函数 |
| 🔴 阻断 | `frontend/.env` 的 `VITE_AMAP_KEY` 为空 → `AMapLoader.load` 无 key → 地图完全不渲染 | 待你填真实高德 key（`.env.example` 已留位） |
| 🟡 缺失 | 9 项功能为 `TODO` 占位（地图绘制/缩略图/分组树/卫星图层接线/缩放收起等） | 需按轮次迁移实现 |
| 🟡 缺失 | 后端图片上传接口、微信登录联调、SSR 预览图（Puppeteer）未实现 | 骨架已留路由/工具位 |

## 四、已验证「可用」的部分（值得肯定）

- ✅ 后端 API 全链路（标注 CRUD、分享创建/获取、SSR 卡片、30 天过期）上一轮已端到端验证通过
- ✅ 前端工程链路：Vite 编译、模块热更新、代理（`:5173 → :8001`）正常
- ✅ 纯组件层 `ImageGallery` / `AmapNavButton` / 「标注编辑区」标题 已完整实现
- ✅ 数据契约已对齐：5 类标注用 GeoJSON + `images` 数组 + `is_track`，与 demo 模型一致

## 五、建议的下一步（需你确认后启动）

按 `AGENTS.md` 分阶段推进，建议迁移顺序（每轮对齐 demo 的 11 轮验证）：

1. **填高德 key** → 地图先能显形（最优先，否则一切白搭）
2. **M1 地图核心**：`MapView.renderItems` 实现 5 类绘制 + marker 缩略图网格 + hover 预览（迁移 demo 逻辑）
3. **M2 交互**：绘制工具（点/线/面/圆/矩形）+ 创建后隐藏 + zoomend 收起
4. **M3 分组树**：`FolderTree` 递归渲染 + 显隐 checkbox + 搜索
5. **M4 分享闭环**：`ShareDialog` 搜索 + 微信卡片（SSR 预览图）
6. **M5 APP**：Capacitor 打包 + 相机 + 轨迹记录 + 微信分享

> 是否按此顺序开始实现？确认后我先用 Ask 模式给出每轮的具体修订文本，你过目再切 Craft 落盘（遵守你的分阶段硬约束）。
