"""标注服务（CRUD + 分组树 + 批量操作）。"""
import copy
import json

from sqlalchemy.orm import Session

from app.models.folder import Folder
from app.models.item import Item
from app.schemas.item import ItemCreate, ItemUpdate


def _encode_geometry(geometry):
    """geometry 以 GeoJSON 字符串入库（Text 列），dict/list 转 JSON。"""
    if isinstance(geometry, (dict, list)):
        return json.dumps(geometry, ensure_ascii=False)
    return geometry


def list_items(db: Session, owner_id: int) -> list[Item]:
    return db.query(Item).filter(Item.owner_id == owner_id).all()


def create_item(db: Session, owner_id: int, payload: ItemCreate) -> Item:
    data = payload.model_dump()
    data["geometry"] = _encode_geometry(data.get("geometry"))
    item = Item(owner_id=owner_id, **data)
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


def update_item(db: Session, item: Item, payload: ItemUpdate) -> Item:
    for k, v in payload.model_dump(exclude_unset=True).items():
        if k == "geometry":
            v = _encode_geometry(v)
        setattr(item, k, v)
    db.commit()
    db.refresh(item)
    return item


def delete_item(db: Session, item: Item) -> None:
    db.delete(item)
    db.commit()


def translate_geometry(geometry, dlng: float, dlat: float) -> any:
    """平移几何（保留形状，仅整体位移）。接受 dict 或 JSON 字符串，返回 dict。"""
    if isinstance(geometry, str):
        try:
            geometry = json.loads(geometry)
        except (ValueError, TypeError):
            return geometry
    if not isinstance(geometry, dict):
        return geometry
    g = copy.deepcopy(geometry)
    t = g.get("type")
    if t == "Point":
        g["lng"] = round((g.get("lng") or 0) + dlng, 7)
        g["lat"] = round((g.get("lat") or 0) + dlat, 7)
    elif t in ("LineString", "Polygon"):
        path = g.get("path") or []
        g["path"] = [[round(c[0] + dlng, 7), round(c[1] + dlat, 7)] for c in path]
    elif t == "Circle":
        center = g.get("center") or [0, 0]
        g["center"] = [round(center[0] + dlng, 7), round(center[1] + dlat, 7)]
    return g


def batch_move(
    db: Session,
    owner_id: int,
    ids: list[int],
    folder_id: int | None = None,
    delta: dict | None = None,
):
    """批量移动标注。
    - folder_id 非 None 时校验归属后统一修改（None 表示移动到未分组）
    - delta 非 None 时对每个标注几何整体平移
    仅修改指定字段，其余属性（name/note/images/type/is_track）保持不变。
    返回 (updated_items, failed_ids)。
    """
    if folder_id is not None:
        f = db.get(Folder, folder_id)
        if not f or f.owner_id != owner_id:
            from fastapi import HTTPException

            raise HTTPException(status_code=404, detail="目标分组不存在")

    owned = {
        it.id: it
        for it in db.query(Item).filter(Item.owner_id == owner_id, Item.id.in_(ids)).all()
    }
    updated: list[Item] = []
    failed: list[int] = []
    dlng = float((delta or {}).get("dlng", 0) or 0)
    dlat = float((delta or {}).get("dlat", 0) or 0)
    has_delta = abs(dlng) > 1e-12 or abs(dlat) > 1e-12

    for iid in ids:
        it = owned.get(iid)
        if not it:
            failed.append(iid)
            continue
        if folder_id is not None:
            it.folder_id = folder_id
        if has_delta:
            try:
                parsed = json.loads(it.geometry) if isinstance(it.geometry, str) else it.geometry
            except (ValueError, TypeError):
                parsed = None
            if parsed and isinstance(parsed, dict):
                it.geometry = _encode_geometry(translate_geometry(parsed, dlng, dlat))
        updated.append(it)

    db.commit()
    for it in updated:
        db.refresh(it)
    return updated, failed


def batch_delete(db: Session, owner_id: int, ids: list[int]):
    """批量删除标注（仅删除归属当前用户的项）。返回 (deleted_count, failed_ids)。"""
    owned = db.query(Item).filter(Item.owner_id == owner_id, Item.id.in_(ids)).all()
    owned_ids = {it.id for it in owned}
    failed = [iid for iid in ids if iid not in owned_ids]
    for it in owned:
        db.delete(it)
    db.commit()
    return len(owned), failed


def build_folder_tree(db: Session, owner_id: int) -> list[dict]:
    """返回嵌套分组树（含标注计数）。"""
    folders = db.query(Folder).filter(Folder.owner_id == owner_id).all()
    nodes = {f.id: {"id": f.id, "name": f.name, "expanded": f.expanded,
                    "hidden": f.hidden, "children": [], "count": 0} for f in folders}
    roots = []
    for f in folders:
        node = nodes[f.id]
        if f.parent_id and f.parent_id in nodes:
            nodes[f.parent_id]["children"].append(node)
        else:
            roots.append(node)
    return roots


def create_folder(db: Session, owner_id: int, name: str, parent_id: int | None = None) -> dict:
    """新建分组（可指定父分组，形成嵌套树）。"""
    f = Folder(owner_id=owner_id, name=name, parent_id=parent_id, expanded=True, hidden=False)
    db.add(f)
    db.commit()
    db.refresh(f)
    return {"id": f.id, "name": f.name, "expanded": f.expanded,
            "hidden": f.hidden, "children": [], "count": 0}


def delete_folder(db: Session, owner_id: int, folder_id: int) -> dict:
    """级联删除分组：删除该分组及其所有子分组，同时删除这些分组下的全部标注。"""
    f = db.get(Folder, folder_id)
    if not f or f.owner_id != owner_id:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="分组不存在")

    rows = db.query(Folder).filter(Folder.owner_id == owner_id).with_entities(Folder.id, Folder.parent_id).all()
    parent_map: dict[int, int | None] = {r.id: r.parent_id for r in rows}
    children_map: dict[int | None, list[int]] = {}
    for fid, pid in parent_map.items():
        children_map.setdefault(pid, []).append(fid)

    all_ids: list[int] = []
    stack = [folder_id]
    while stack:
        cur = stack.pop()
        all_ids.append(cur)
        for child in children_map.get(cur, []):
            stack.append(child)

    # 删除这些分组下的全部标注
    deleted_items = db.query(Item).filter(Item.folder_id.in_(all_ids)).delete(synchronize_session=False)

    # 删除所有子分组 + 自身
    db.query(Folder).filter(Folder.id.in_(all_ids)).delete(synchronize_session=False)
    db.commit()

    return {"deleted_folders": len(all_ids), "deleted_items": deleted_items}
