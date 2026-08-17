"""分享令牌模型。

确认结论：有效期 30 天，无密码，访问次数不限。
- token 不可猜解（uuid4 + hash）
- payload 携带被分享的 item_ids 与 folders 快照（选择性分享）
"""
import uuid

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.base import TimestampMixin


def _new_token() -> str:
    return uuid.uuid4().hex + uuid.uuid4().hex


class ShareToken(TimestampMixin, Base):
    __tablename__ = "share_tokens"

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    token: Mapped[str] = mapped_column(String(64), unique=True, default=_new_token, index=True)
    title: Mapped[str | None] = mapped_column(String(128), nullable=True)
    item_ids: Mapped[str] = mapped_column(Text, default="")  # 逗号分隔的 item id
    expire_at: Mapped[DateTime] = mapped_column(DateTime(timezone=True))
    # 访问次数无限制（确认结论），仅记录用于统计
    view_count: Mapped[int] = mapped_column(default=0)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
