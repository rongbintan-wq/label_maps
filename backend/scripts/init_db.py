"""初始化数据库表结构（开发/部署首跑）。

DB 变更管控（AGENTS.md 第 5 节）：生产环境变更走 changelog.sql + 本脚本，
DELETE/DROP/类型变更需显式确认，禁止自动 drop_all。
"""
from app.core.db import Base, engine
from app.models import folder, item, share_token, user  # noqa: F401 确保模型注册


def init() -> None:
    # 仅创建缺失表，不破坏已有数据
    Base.metadata.create_all(bind=engine)
    print("数据库表已就绪。")


if __name__ == "__main__":
    init()
