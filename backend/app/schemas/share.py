"""分享相关 Schema。

选择性分享：传入 item_ids 列表（仅分享选中项）。
确认结论：30 天有效期、无密码、次数不限。
"""
from pydantic import BaseModel


class ShareCreate(BaseModel):
    title: str | None = None
    item_ids: list[int]


class ShareOut(BaseModel):
    token: str
    url: str  # /s/{token} 完整链接
    expire_at: str


class SharePayload(BaseModel):
    """只读页 SSR / API 返回的分享内容。"""
    title: str | None
    expire_at: str
    items: list  # ItemOut 列表
    folders: list  # 分组树快照
