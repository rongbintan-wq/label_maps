# Changelog

本文件记录 label_maps 的版本变更，格式参考 [Keep a Changelog](https://keepachangelog.com/)。
提交遵循 Conventional Commits；发版由 `changelog-release` 流程统一打 tag。

## [Unreleased]

### Added
- **标注批量操作**
  - 批量移动：多选标注可统一移动到目标分组（保留 name/note/images/type/geometry 等原有属性），或通过坐标整体平移（支持 Point / LineString / Polygon / Circle 四类几何）。
  - 批量删除：多选后一次性删除，操作前弹出确认提示防止误删；删除结果以 toast 反馈。
  - 选择态视觉反馈：地图 overlay 橙黄描边 + ✓ 徽标；侧边栏黄底高亮 + checkbox。
- **未分组标注批量删除**：未分组标题行在批量模式下切换为「全选 / 取消全选」语义，支持 indeterminate 部分选中态，可一键全选未分组项后批量删除。
- **自动化测试**：后端 `backend/scripts/batch_e2e_test.py`（批量移动 / 删除 / 边界校验）；前端 Playwright E2E（批量开关、勾选视觉、移动到分组 / 坐标、删除确认、未分组批量删除），全量通过。

### Changed
- `.gitignore` 补充忽略：`.cache/`、`.workbuddy/`、测试产物（`playwright-report/`、`test-results/`、`screenshots/`）、`.vscode/`、`demo/node_modules/`、临时截图（`*.png`），避免大体积依赖与调试产物入库。

### 部署（天翼云非标端口 + HTTPS）
- **对外端口改为非标**：大陆云主机 80/443 入站受平台边界管控（未备案静默丢包，实测外部请求到达主机的计数为 0），改用 `18080`(HTTP) / `18443`(HTTPS)；容器内仍为标准 80/443。
- **HTTPS 走 Let's Encrypt DNS-01**：因 80 不可用，HTTP-01 无法校验，改用 `acme.sh` + `dns_duckdns` 插件（`deploy/scripts/issue_cert_duckdns.sh`），与 80/443 无关且自动续期；`deploy/scripts/gen_selfsigned.sh` 提供自签占位以便证书签发前先起服务。
- **修复 `uploads` 卷缺失**：`local` 存储后端的上传目录未持久化，重建容器会丢图，补 `uploads:/app/uploads` 卷。
- **修复 `STORAGE_BACKEND` 被硬编码覆盖**：原 compose 在 `environment` 中写死 `STORAGE_BACKEND=oss`，会覆盖 `.env`（违背配置分离原则），已移除并交由 `.env` 决定。
- **容器自启**：三个服务补 `restart: always`，避免主机重启后服务不拉起。
- **nginx 加固**：TLS1.2/1.3、HSTS、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、静态资源 `immutable` 长缓存、`client_max_body_size 20m`、补齐 `X-Forwarded-*` 头。
- **`.env.example`** 补充生产段示例：非标端口须同步写进 `CORS_ORIGINS` / `FRONTEND_URL`，否则跨域与分享链接会错。
- **运维脚本入库**：`scripts/cloud_*.py`（安装运行时、克隆仓库、建表验证、端到端鉴权、上传回显、镜像源探测等）。
