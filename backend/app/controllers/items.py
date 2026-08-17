"""标注路由：CRUD + 分组树 + 图片上传。"""
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.controllers.auth import get_current_user_id
from app.core.db import get_db
from app.models.item import Item
from app.models.folder import Folder
from app.schemas.item import (
    BatchDelete,
    BatchDeleteOut,
    BatchMove,
    BatchMoveOut,
    FolderCreate,
    ItemCreate,
    ItemOut,
    ItemUpdate,
)
from app.services.item_service import (
    batch_delete,
    batch_move,
    build_folder_tree,
    create_folder,
    create_item,
    delete_folder,
    delete_item,
    list_items,
    update_item,
)
from app.services.storage_service import save_image

router = APIRouter(prefix="/api/items", tags=["items"])


@router.get("", response_model=list[ItemOut])
def get_items(user_id: int = Depends(get_current_user_id), db: Session = Depends(get_db)):
    return list_items(db, user_id)


@router.post("", response_model=ItemOut)
def post_item(
    payload: ItemCreate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    return create_item(db, user_id, payload)


@router.put("/{item_id}", response_model=ItemOut)
def put_item(
    item_id: int,
    payload: ItemUpdate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    item = db.get(Item, item_id)
    if not item or item.owner_id != user_id:
        raise HTTPException(status_code=404, detail="标注不存在")
    return update_item(db, item, payload)


@router.delete("/{item_id}")
def del_item(
    item_id: int,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    item = db.get(Item, item_id)
    if not item or item.owner_id != user_id:
        raise HTTPException(status_code=404, detail="标注不存在")
    delete_item(db, item)
    return {"ok": True}


@router.post("/batch/move", response_model=BatchMoveOut)
def batch_move_items(
    payload: BatchMove,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    if not payload.ids:
        raise HTTPException(status_code=400, detail="ids 不能为空")
    if payload.folder_id is None and payload.delta is None:
        raise HTTPException(status_code=400, detail="folder_id 与 delta 至少提供一个")
    updated, failed = batch_move(
        db, user_id, payload.ids, payload.folder_id, payload.delta
    )
    # 直接返回 ORM 对象，由 response_model (BatchMoveOut -> ItemOut) 完成序列化
    return {
        "ok": True,
        "updated": len(updated),
        "failed_ids": failed,
        "items": updated,
    }


@router.post("/batch/delete", response_model=BatchDeleteOut)
def batch_delete_items(
    payload: BatchDelete,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    if not payload.ids:
        raise HTTPException(status_code=400, detail="ids 不能为空")
    deleted, failed = batch_delete(db, user_id, payload.ids)
    return {"ok": True, "deleted": deleted, "failed_ids": failed}


@router.get("/folders/tree")
def folder_tree(user_id: int = Depends(get_current_user_id), db: Session = Depends(get_db)):
    return build_folder_tree(db, user_id)


@router.post("/folders", response_model=dict)
def post_folder(
    payload: FolderCreate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    if payload.parent_id:
        parent = db.get(Folder, payload.parent_id)
        if not parent or parent.owner_id != user_id:
            raise HTTPException(status_code=404, detail="父分组不存在")
    return create_folder(db, user_id, payload.name, payload.parent_id)


@router.delete("/folders/{folder_id}")
def del_folder(
    folder_id: int,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    delete_folder(db, user_id, folder_id)
    return {"ok": True}


_ALLOWED_EXT = {"jpg", "jpeg", "png", "gif", "webp"}


def _check_image_magic(data: bytes) -> bool:
    """通过 magic bytes 校验是否为有效图片。"""
    if len(data) < 12:
        return False
    if data[:3] == b"\xff\xd8\xff":
        return True
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return True
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return True
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return True
    return False


@router.post("/upload")
async def upload_image(
    file: UploadFile = File(...),
    user_id: int = Depends(get_current_user_id),
):
    """上传图片，返回可访问 URL（本地存文件系统 / 生产存天翼云 OSS）。"""
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="空文件")
    if len(data) > 20 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="图片过大，最大 20MB")
    if not _check_image_magic(data):
        raise HTTPException(status_code=400, detail="文件不是有效的图片")
    ext = (file.filename or "jpg").rsplit(".", 1)[-1].lower()
    if ext not in _ALLOWED_EXT:
        ext = "jpg"
    url = save_image(data, ext)
    return {"url": url}
