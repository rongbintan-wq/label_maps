# label_maps 批量操作功能 — 验证报告

> 日期：2026-08-14 ｜ 环境：本机 dev（后端 `127.0.0.1:8005` + 前端 `localhost:5173`，`DEV_LOGIN=true`）

## 一、功能范围

为标注管理系统新增两类批量操作，均已实现并通过全链路验证：

| 功能 | 说明 | 选择态视觉 | 结果反馈 |
|------|------|-----------|---------|
| 批量移动 | 多选后统一移动到「目标分组 / 未分组 / 指定坐标」，保留其余属性 | 地图 overlay 橙黄描边 + ✓ 徽标；侧栏黄底高亮 + checkbox | 底部 toast（如「已移动 2 个标注到目标分组」） |
| 批量删除 | 多选后一次性删除，删除前弹出确认对话框 | 同上 | 确认弹窗 + 结果 toast（如「已删除 2 个标注」） |

三种移动语义：①移动到分组（改 `folder_id`，其余不变）②移动到未分组（`folder_id=null`）③移动到坐标（按首个标注对齐目标、其余相对平移的 `delta` 位移）。

## 二、后端验证（`backend/scripts/batch_e2e_test.py`，全过）

- 批量移动到分组：4 类几何（marker/route/polygon/circle）移动后 `name/note/images/type/geometry` 全部保留，`folder_id` 已落库。
- 批量坐标平移：Point/LineString/Polygon/Circle 四类坐标整体位移 `round(7)` 校验正确。
- 批量删除：计数正确、级联、非归属 id 进 `failed_ids`。
- 边界：空 `ids`→400、无 `folder_id` 也无 `delta`→400、无效 `folder_id`(999999)→404、不存在 id→`deleted:0` + `failed_ids`。

## 三、前端验证（`frontend/scripts/batch_frontend_e2e.cjs`，Playwright，15/15 通过）

侧边栏交互不依赖高德地图加载，覆盖真实 UI 接线：

1. 批量按钮切换 → 底部操作条出现
2. 勾选 2 项 → 计数「已选 2 项」+ 行带 `batch-selected` 视觉类
3. 删除 → 先弹「确认删除」对话框 → 确认后 toast「已删除 2 个标注」→ 列表移除 + API 确认
4. 移动到分组 → 选择目标分组 → toast「已移动 2 个标注到目标分组」→ API 确认 `folder_id` 更新
5. 移动到坐标 → 切「移动到坐标」tab、填经纬度 → toast「已移动 2 个标注到目标坐标」→ API 确认几何平移到目标点

## 四、关键修复与注意事项

- **修复运行时 bug**：`FolderTree.vue` 未分组 `v-show="!hideUngrouped.value"`（模板中 ref 自动解包，`.value` 为 `undefined`，导致「隐藏未分组」永远失效）→ 改为 `!hideUngrouped`。
- **类型清理**：`MapView.vue` 补 `LngLat` 导入、`testDraw` 的 `catch(e:any)`、批量按钮 `:disabled="!!(mode && mode !== 'select')"`。
- **Pydantic 序列化**：批量接口直接返回 ORM 对象、由 `response_model=BatchMoveOut/BatchDeleteOut` 完成序列化（v2.9 下 `model_validate(..., from_attributes=True)` 对 SQLAlchemy 实例不生效）。
- **既有类型告警**：项目 `vue-tsc --noEmit` 存在 `ImportMeta.env`/`Window.__showImgPreview`/`$event.target` 等**既有的**全局声明缺失，本批量改动**未引入任何新类型错误**；Vite/esbuild 运行时忽略，dev/build 正常。
- **后端重启**：后端 uvicorn 无 `--reload`，改正代码后必须 `taskkill` 占用 8005 的旧进程再重启（本报告已确认以新代码 PID 重启并运行）。

## 五、遗留 / 后续

- 本机 dev 库仍有历史残留标注（约 52 条，45 条未分组）待确认清理。
- `ShareReadOnly.vue` 死代码待确认保留与否。
- 手绘创建（MouseTool canvas）尚未做 headless 自动化，建议人工走查。
