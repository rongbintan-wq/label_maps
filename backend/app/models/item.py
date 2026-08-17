"""标注模型。

确认结论：首发保留 5 类不增减（point/line/polygon/circle/rectangle）。
- geometry 以 GeoJSON 字符串存储（百级数据量，无需 PostGIS）
- images 为图片 URL 数组（向后兼容 demo 的 image 单图字段）
- folder_id 关联分组树（可无限嵌套，见 Folder 模型）
- 轨迹记录（P0）：本质是一条 type=line 的标注，由 APP 实时定位生成
"""
from sqlalchemy import JSON, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.base import TimestampMixin


class Item(TimestampMixin, Base):
    __tablename__ = "items"

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    folder_id: Mapped[int | None] = mapped_column(ForeignKey("folders.id"), nullable=True, index=True)

    type: Mapped[str] = mapped_column(String(16))  # marker|route|polygon|circle|measure|area
    name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    geometry: Mapped[str] = mapped_column(Text)  # GeoJSON 字符串
    images: Mapped[list] = mapped_column(JSON, default=list)  # 图片 URL 数组
    is_track: Mapped[bool] = mapped_column(default=False)  # 轨迹记录标记（P0）
