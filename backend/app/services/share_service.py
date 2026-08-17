"""分享服务：创建令牌、校验有效性、组装只读 payload。

确认结论：30 天有效期、无密码、次数不限。
"""
from datetime import datetime, timedelta, timezone
import json

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.folder import Folder
from app.models.item import Item
from app.models.share_token import ShareToken
from app.schemas.share import ShareCreate

settings = get_settings()


def create_share(db: Session, owner_id: int, payload: ShareCreate) -> ShareToken:
    items = db.query(Item).filter(
        Item.id.in_(payload.item_ids),
        Item.owner_id == owner_id,
    ).all()
    if len(items) != len(payload.item_ids):
        raise HTTPException(status_code=403, detail="包含无权限的标注")
    expire_at = datetime.now(timezone.utc) + timedelta(days=settings.SHARE_EXPIRE_DAYS)
    token = ShareToken(
        owner_id=owner_id,
        title=payload.title,
        item_ids=",".join(str(i.id) for i in items),
        expire_at=expire_at,
    )
    db.add(token)
    db.commit()
    db.refresh(token)
    return token


def get_valid_share(db: Session, token: str) -> ShareToken | None:
    s = db.query(ShareToken).filter(ShareToken.token == token).first()
    if not s or s.revoked:
        return None
    # 兼容 SQLite（读回为 naive）与 PostgreSQL（aware）：统一归一化为 UTC aware 再比较
    now = datetime.now(timezone.utc)
    exp = s.expire_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < now:
        return None
    return s


def _serialize(obj) -> dict:
    """ORM 对象转可序列化 dict（剔除 SQLAlchemy 内部状态，geometry 解析为 JSON）。"""
    d = {k: v for k, v in obj.__dict__.items() if k != "_sa_instance_state"}
    if isinstance(d.get("geometry"), str):
        try:
            d["geometry"] = json.loads(d["geometry"])
        except (json.JSONDecodeError, TypeError):
            pass
    return d


def build_payload(db: Session, share: ShareToken) -> dict:
    ids = [int(i) for i in share.item_ids.split(",") if i.strip()] if share.item_ids else []
    items = db.query(Item).filter(
        Item.id.in_(ids),
        Item.owner_id == share.owner_id,
    ).all()
    folder_ids: set[int] = set()
    for it in items:
        if it.folder_id is not None:
            folder_ids.add(it.folder_id)
    if folder_ids:
        folders = db.query(Folder).filter(
            Folder.id.in_(folder_ids),
            Folder.owner_id == share.owner_id,
        ).all()
    else:
        folders = []
    return {
        "title": share.title,
        "expire_at": share.expire_at.isoformat(),
        "items": [_serialize(i) for i in items],
        "folders": [_serialize(f) for f in folders],
    }
