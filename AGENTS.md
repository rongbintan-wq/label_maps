# AGENTS.md — label_maps 生产项目开发规范

> 本文件是 AI 助手（WorkBuddy / CodeBuddy）**每次会话自动加载**的项目护栏手册。
> 目标：在「AI 原生研发」模式下守住质量下限、提高 token 效率、降低协作门槛。
> 核心理念（引自腾讯《从 Vibe Coding 到 AI 原生研发团队》）：先搭好底座，让 AI 在上面高效干活；Rules 保底线（不犯错），Skills 提效率（干活快）。
> 适用范围：label_maps 生产环境开发（FastAPI + Vue3 + 高德），demo/ 仅作功能验证，不纳入本规范约束。

---

## 0. 项目概况

| 项 | 内容 |
|----|------|
| 产品 | 分享式路线备注平台（个人骑行/路线标注 + 选择性分享给朋友） |
| 后端 | FastAPI + SQLAlchemy（SQLite → PostgreSQL 平滑迁移） |
| 前端 | Vue3 + Vite + TypeScript + 高德 JS API 2.0 |
| 存储 | 本地磁盘 → 阿里云/天翼云 OSS（Storage 抽象接口无感切换） |
| 部署 | 本机 Windows(WSL2) 测试 → 天翼云 ECS Ubuntu 24.04 + Docker Compose + Nginx + HTTPS |
| AI 原生定义 | 页面功能 / 定时任务 / Agent / 开放 API / 外部对接 均由 AI 统一维护；人只描述需求 |
| 核心能力 | 6 类标注（标记/路线/多边形/圆/矩形/线）、备注、多图画廊、分组目录、卫星图层、选择性分享、只读页、微信链接卡片预览 |

**功能映射基线**：以 `demo/` 已验证的全部交互为生产实现目标（详见 `features/` 下各方案文档）。

---

## 1. 仓库结构（monorepo，单仓全栈）

```
label_maps/
├── AGENTS.md                 # 本规范
├── backend/                  # FastAPI
│   ├── app/
│   │   ├── controllers/      # API 层：仅参数校验 + 路由，禁止写业务逻辑
│   │   ├── services/         # 业务层：核心逻辑
│   │   ├── models/           # 数据模型 / ORM
│   │   ├── source/           # 外部接口封装（高德、OSS、微信爬虫 UA 判断）
│   │   ├── agent/            # 智能体（提示词=文件，工具=函数，注册=装饰器）
│   │   ├── cron/             # 定时任务（@cron_job 装饰器）
│   │   ├── cli/              # CLI 工具（db-exec / config / run-cron）
│   │   └── _framework/       # 框架脚手架（生命周期/调度），业务代码不碰
│   ├── tests/
│   └── changelog.sql         # DB 变更唯一留痕入口
├── frontend/                 # Vue3
│   ├── src/
│   │   ├── components/       # 按业务域分目录，每个组件配 .story
│   │   ├── views/            # 只做协调，保持整洁
│   │   ├── composables/
│   │   └── utils/
│   └── tests/                # vitest（组件）+ playwright（E2E）
├── features/                 # 需求文档（SDD）：draft_ / ready_ / done/
├── ai_docs/                  # 方案讨论（SDD）：draft_ / ready_ / done/
└── deploy/                   # 天翼云 Nginx / Docker / SSL 配置
```

**依赖方向**：`controllers → services → models → source`，只能向下，禁止反向依赖或同层互调。
**`_framework/` 约定**：每个职能目录下的框架级"脚手架"单独存放；业务代码只写业务函数，框架负责调度与生命周期，让 AI 聚焦业务逻辑。

---

## 2. 分层与命名规范

**后端（FastAPI）**
- router/controller 必须薄：只做入参校验（Pydantic）、调用 service、包装响应。
- 业务逻辑一律放 `services/`，禁止在 controller 里拼 SQL 或写流程。
- 响应统一包装（code/message/data），错误用 HTTP 状态码 + 结构化错误体。
- **时间字段统一用 `DATETIME`，禁止 BIGINT 时间戳**（方便人理解）。
- 外部调用（高德、OSS、微信）全部收敛到 `source/`，业务层不直接 `requests`。

**前端（Vue3）**
- Composition API + `<script setup>` + TypeScript。
- Vue SFC **控制在 500 行内，超过即拆**；子组件 100~200 行，composable 30~70 行。
- 独立功能域抽子组件，可复用逻辑抽 composable，工具函数移 `utils/`。
- **每个组件配套 Storybook story**（组件说明书，AI 先读 story 避免重复造轮子，写完补 story 即自测）。
- View 层走"智能组件 + 展示组件"：View 只协调，数据卡片自 fetch 自渲染，主文件不膨胀。

---

## 3. 数据库变更管控（极简 / 透明 / 可验证）

**唯一入口**：`changelog.sql` + CLI 工具 `db-exec`，**禁止 AI 写临时脚本 `import db` 执行**。
**透明**：任何变更先追加到 `changelog.sql`（注明日期与目的），再按行号执行刚追加的片段，新环境可据此重建。
**可验证**：按风险分级处理。

| 操作 | 处理方式 |
|------|----------|
| 加字段、加索引、按主键单行 UPDATE | 直接执行后告知 |
| ALTER 改字段类型 / 改名 / 删字段 | 先讲方案，用户确认后再执行 |
| 不带主键的批量 UPDATE | 先 `SELECT COUNT(*)` 评估，确认后执行 |
| DROP / DELETE / TRUNCATE | **硬拦截**，改用软删除或人工执行 |

时间字段统一 `DATETIME`。

---

## 4. 测试与质量门禁（TDD 取舍）

- **后端**：`pytest` 覆盖核心业务逻辑（快速定位）；提交前过 `ruff`（代码风格）+ 类型检查。
- **前端**：`vitest` 做组件测试，`playwright` 做 E2E 关键用户流程。
- **二者互补**：后端单测查逻辑正确性，前端 E2E 验整条链路（前端→API→DB），不互相替代。
- **覆盖率目标 70%**（参考值，不阻断）；重点是**改动的文件必须有测试**。
- **重"验收"轻"测试"**：功能开发完用 Playwright headless 截图 + 验证 API 请求/交互，再交人确认，形成闭环。
- `demo/` 现有 22 单元 + 41 E2E 全绿，生产沿用 `node:test` + `playwright` 思路，适配 Python/Vue 测试栈。

---

## 5. 需求与文档驱动（轻量 SDD）

- `features/` 存放需求文档，状态用文件名前缀表达（**文件名即工作流**）：
  - `draft_` 前缀：方案未定，AI 与人一起讨论迭代。
  - `ready_` 前缀：方案对齐确认，可开始开发。
  - 开发完成后移到 `done/` 目录。
- 复杂需求先写成 Markdown，AI 读完文档讨论→开发→验收；简单需求直接对话。
- `ai_docs/` 同理存放方案讨论文档。
- 不引入额外项目管理工具，靠命名约定表达状态。

---

## 6. Git 与提交护栏（⚠ 用户硬约束）

> 以下为**不可绕过**的护栏，任何情况下优先于"快速推进"。

- ⚠ **所有写操作**（`commit` / `tag` / `push` / `merge` / `reset` / 分支删除）**必须先列出命令与影响范围，等用户明确确认后才执行**。
- 禁止破坏性命令；删除 / 覆盖文件前必须确认。
- 改动范围最小化；优先新建提交而非 `amend`；不跳过 hook（`--no-verify`）。
- 遵循 Conventional Commits；提交时同步更新 `CHANGELOG.md`。
- 分支策略对用户透明：AI 全程管理分支（`dev-$user`），用户无需关心。

---

## 7. AI 协作护栏（三层 Rules 之流程约束）

- **三阶段不可绕过**：任何需求（哪怕改一个文案）都必须走「需求讨论 → 开发实现 → 确认提交」，阶段间需用户明确确认，禁止 AI 自行判断"小改动可跳过讨论"。
- **出错即停**：遇到错误 / 异常 / 不确定，**必须停止并提示用户修正，禁止猜测式推进**。
- **用户视角优先**：技术名词先用白话解释，方案先讲再动手，不让用户做选择题，拿不准就停下来问。
- **破坏性操作先确认**：批量文件 / 文件夹操作，先列清单与影响，确认后再执行。
- **输出格式偏好**：
  - 变更 / 对比 / 方案用 **Markdown 表格** 呈现。
  - 图片链接统一用 **尖括号 `<>` 包裹**，路径中空格 **URL 编码为 `%20`**（兼容 Typora / Obsidian 跨编辑器）。

---

## 8. 让 AI 看见问题（四层反馈）

1. **静态检查即反馈**：ruff / 类型检查 / vitest / playwright 的输出 AI 直接读，写完自己跑、有错自己修。
2. **AGENTS.md 集中规则**：本文件即"项目规范手册"，规则集中、不重复，AI 遵守更好。
3. **开发服务 AI 自主管理**：`dev.sh` 统一启停前后端（start/stop/restart/status），日志位置、进程查询全交给 AI。
4. **Playwright 验证**：开发完用 headless 截图、查 API、验交互，相当于 AI 自己做 QA。

四层叠加，大部分问题在会话内发现修复，到人审查时已较成熟。

---

## 9. 微信链接卡片预览规范

- 分享用独立路径 `/s/{token}` + `share_tokens` 表（替代 demo 的 `#share=base64`）。
- **SSR 注入** `og:title` / `og:description` / `og:image`：按 UA 判断微信爬虫，返回带 meta 的静态 HTML；真人返回 SPA 壳。
- **预览图生成**：推荐 Puppeteer 对分享页截图 → 上传 OSS/CDN → 返回公网 HTTPS URL（og:image 必须真实公网 URL，base64 无效）。
- **硬前置（三者缺一微信直接拦截）**：ICP 备案 + HTTPS + 高德 key 绑域名（操作清单见 `features/deploy-prerequisites.md`）。
- 本机 Windows 阶段无法真机验卡片，改用 `curl -A "MicroMessenger" https://yourdomain.com/s/token` 抓 SSR HTML 验证 meta 注入。

---

## 10. 部署规范

- **本机测试**：WSL2 + FastAPI + Playwright；高德 key 白名单填 `localhost;127.0.0.1`（开发 key）。
- **天翼云生产**：Docker Compose + Nginx（443 ssl + HSTS，80→301）+ Let's Encrypt；ECS Ubuntu 24.04。
- **配置分离**：`.env` 区分环境；`Storage` 抽象接口（`STORAGE_BACKEND=local|oss`）实现本地→OSS 无感切换。
- **迁移方案**：代码 `git push/pull`；数据 SQLite 文件拷贝；镜像用 git tag 回滚；备案周期 1–3 周，建议最早启动（M0）。
- **安全组**：ECS 默认只开 22，需手动放 80/443。

---

## 11. Skills 规划（预装技能包，提效率）

| Skill | 作用 |
|-------|------|
| `vue-dev` | Vue3 + Composition API + TS 开发规范与最佳实践 |
| `frontend-design` | 有设计质量的前端界面，避免"AI 审美"通用感 |
| `changelog-release` | 生成 changelog 条目 + 创建 git tag，处理版本发布 |
| `agent-create` | 新增 ReAct Agent：探索代码→写提示词→封装工具→注册→验证 |
| `db-change` | DB 变更封装（changelog + 风险分级 + 高危拦截） |
| `code-decarbonize` | 定期小批量扫描代码问题、建 issue、认领修复（避免既当裁判又当运动员） |

Skills 在对应场景自动触发，不需人手动调用。

---

## 12. 通用底层能力（标准设施，新功能直接继承）

> 这些能力每写一个项目都从头搭成本太高，沉淀为标准设施，新功能直接继承，AI 不必在底层浪费 token。

- **日志**：统一调用签名，全项目复用，不自己造轮子。
- **鉴权**：JWT（用户态）+ 分享 token（只读页）；身份信息后端解码。
- **页面权限**：RBAC，按页面 + 操作两粒度；AI 写新页面只需声明是否受限资源。
- **访问审计**：请求经鉴权中间件，用户/路径/Token 使用落库留痕。
- **开放 API**：Bearer Token + 路径白名单 + 过期时间，Token 明文仅管理员可见。
- **定时任务**：`@cron_job` 装饰器注册，独立进程不阻塞 API，支持前端暂停/恢复/手动触发。
- **MCP 工具**（可选）：把核心能力封装成 MCP 工具供外部 AI 调用。

---

## 13. 省 token 约定

- 规则集中在 AGENTS.md，AI 读一次即可，不在各处重复。
- Agent 工具返回值尽量用 **markdown 字符串** 而非原始 JSON（好理解 + 省 token）。
- CLI 工具替代临时脚本（`db-exec` 一行搞定，不写 50 行 Python）。
- 大仓 + 语义搜索：单会话覆盖全栈，减少"到处找文件"开销。
- SDD 文档驱动：复杂需求写成文档，AI 读完即拥有完整上下文。
- 组件化 + Storybook：AI 先看 story 了解已有组件，避免重复实现，改动范围小。

---

## 附：与 demo/ 的关系

- `demo/` 是纯静态验证原型（Leaflet + OSM），用于快速迭代交互，不接入生产规范。
- 生产开发以本文件为唯一护栏，从 `backend/` + `frontend/` 起步，复用 demo 已验证的交互设计。
- demo 中沉淀的可复用逻辑（图片压缩、画廊、分享编码、分组树）在迁生产时重写为对应分层模块。
