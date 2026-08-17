-- DB 变更管控（AGENTS.md 第 5 节）
-- 所有结构变更必须追加到此文件，禁止自动 drop_all / 生产环境随意 ALTER。
-- 风险分级：DROP/DELETE 硬拦截需确认；改类型需确认；加列可走。

-- v0.1.0 初始结构（由 backend/scripts/init_db.py 的 create_all 生成，以下为等效 DDL 留存备查）
-- users(id, openid UNIQUE, nickname, avatar, created_at, updated_at)
-- folders(id, owner_id FK, parent_id FK, name, expanded, hidden, created_at, updated_at)
-- items(id, owner_id FK, folder_id FK, type, name, note, geometry, images JSON, is_track, created_at, updated_at)
-- share_tokens(id, owner_id FK, token UNIQUE, title, item_ids, expire_at, view_count, revoked, created_at, updated_at)
