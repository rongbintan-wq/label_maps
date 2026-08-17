"""标注相关 Schema。

images 为数组（向后兼容 demo 的 image 单图）。
geometry 为 GeoJSON dict。
"""
from typing import Any

from pydantic import BaseModel


class ItemCreate(BaseModel):
    type: str  # marker|route|polygon|circle|measure|area
    name: str | None = None
    note: str | None = None
    geometry: Any  # GeoJSON
    images: list[str] = []
    folder_id: int | None = None
    is_track: bool = False


class ItemUpdate(BaseModel):
    name: str | None = None
    note: str | None = None
    geometry: Any | None = None
    images: list[str] | None = None
    folder_id: int | None = None


class ItemOut(BaseModel):
    id: int
    type: str
    name: str | None
    note: str | None
    geometry: Any
    images: list[str]
    folder_id: int | None
    is_track: bool


class FolderCreate(BaseModel):
    name: str
    parent_id: int | None = None


class BatchMove(BaseModel):
    """批量移动：ids 为必填；folder_id 与 delta 至少提供一个。
    - folder_id: 目标分组 id（None 表示移动到「未分组」），仅修改归属，保留其余属性
    - delta: 坐标平移向量 {"dlng": float, "dlat": float}，仅平移几何，保留其余属性
    """

    ids: list[int]
    folder_id: int | None = None
    delta: dict | None = None  # {"dlng": float, "dlat": float}


class BatchDelete(BaseModel):
    """批量删除：ids 为必填。"""

    ids: list[int]


class BatchMoveOut(BaseModel):
    ok: bool = True
    updated: int
    failed_ids: list[int]
    items: list[ItemOut] = []


class BatchDeleteOut(BaseModel):
    ok: bool = True
    deleted: int
    failed_ids: list[int]
