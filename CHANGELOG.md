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
