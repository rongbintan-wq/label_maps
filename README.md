# label_maps · 路线备注

分享式路线备注平台：在地图上标注骑行 / 徒步路线与地点，选择性分享给微信好友，朋友免登录在只读页查看并可一键跳高德导航。

## 形态

- **Web(H5)**：电脑 / 手机浏览器编辑与查看
- **APP（Capacitor 打包）**：首发 **Android 单端**（iOS 后续），支持相机直传、轨迹记录、一键微信分享
- **朋友只读页**：`/s/{token}`，免登录、无搜索，支持高德导航跳转与微信卡片预览

## 技术栈（确认结论）

| 层 | 选型 |
|----|------|
| 前端 | Vue3 + Vite + 高德 JS API 2.0（Web/H5 与 APP WebView 共用） |
| 后端 | FastAPI + SQLAlchemy + SQLite(本机) / PostgreSQL(生产) |
| 登录 | 微信 OAuth 一键登录（不强制自建注册） |
| 存储 | 本机 local / 天翼云 OSS（Storage 抽象切换） |
| 部署 | 本机 Windows 测试 → 天翼云 ECS + Docker Compose + Nginx + HTTPS |
| APP | Capacitor 打包 Android（首发）；轨迹记录纳入首发(P0)；推送预留接口 |

## 目录

```
backend/      FastAPI 后端（controllers→services→models→source 分层）
frontend/     Vue3 + Vite 前端
deploy/       docker-compose / nginx / .env 示例 / changelog.sql
features/     产品规格与方案（ready_ 已确认 / draft_ 草稿）
demo/         纯静态验证原型（已验证交互，生产时重写为分层模块）
```

## 快速开始（本机 Windows）

```bash
# 后端
cd backend && python -m venv .venv && .venv\Scripts\activate
pip install -r requirements.txt
python scripts/init_db.py
uvicorn app.main:app --reload --port 8000

# 前端
cd frontend && npm install && npm run dev   # http://localhost:5173
```

## 关键文档

- `features/ready_product-spec.md`：已确认的产品说明书（功能清单 + 模块详述）
- `features/wechat-link-preview-plan.md`：微信卡片预览实施方案
- `features/deploy-prerequisites.md`：ICP 备案 / HTTPS / 高德 key 绑域名 操作清单
- `AGENTS.md`：开发护栏手册（分层 / TDD / Git 护栏 / AI 协作规则）

> 遵循 AGENTS.md：git 写操作前需列命令与影响范围并确认；出错即停；分阶段推进。
