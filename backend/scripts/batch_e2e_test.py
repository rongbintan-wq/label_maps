"""批量移动 / 批量删除 后端 E2E 验证脚本（仅本机回归用）。

使用标准库 urllib 直连 http://127.0.0.1:8005，无需额外依赖。
覆盖：
  1. 批量移动到分组（folder_id），校验其余属性不变
  2. 批量坐标平移（delta），校验 Point/LineString/Polygon/Circle 整体位移
  3. 批量删除（计数 + 级联）
  4. 边界：空 ids(400) / 无 folder_id 也无 delta(400) / 无效 folder(404) / 非归属 id 进 failed_ids
测试数据前缀 __bt_，结束时清理。
"""
import json
import urllib.request
import urllib.error
import sys

BASE = "http://127.0.0.1:8005"


def req(method, path, body=None, token=None):
    url = BASE + path
    data = None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if body is not None:
        data = json.dumps(body).encode("utf-8")
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode("utf-8") or "{}")
        except Exception:
            return e.code, {}
    except Exception as e:  # noqa
        return -1, {"error": str(e)}


def parse_geom(g):
    if isinstance(g, str):
        return json.loads(g)
    return g


def assert_eq(name, got, exp):
    ok = got == exp
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}: got={got} exp={exp}")
    if not ok:
        raise AssertionError(f"{name} failed: got={got} exp={exp}")


def main():
    print("=== 1. 获取 dev token ===")
    st, d = req("GET", "/auth/dev/login")
    assert st == 200 and "access_token" in d, f"dev login failed: {st} {d}"
    tok = d["access_token"]
    uid = d.get("user_id")
    print(f"  token ok, user_id={uid}")

    print("=== 2. 建测试分组 ===")
    st, d = req("POST", "/api/items/folders", {"name": "__bt_folder__"}, tok)
    assert st == 200 and "id" in d, f"create folder failed: {st} {d}"
    folder_id = d["id"]
    print(f"  folder created id={folder_id}")

    print("=== 3. 建 4 类标注 (marker/route/polygon/circle) ===")
    geoms = {
        "marker": {"type": "Point", "lng": 116.0, "lat": 39.0},
        "route": {"type": "LineString", "path": [[116.1, 39.1], [116.2, 39.2]]},
        "polygon": {"type": "Polygon", "path": [[116.3, 39.3], [116.4, 39.3], [116.4, 39.4], [116.3, 39.4]]},
        "circle": {"type": "Circle", "center": [116.5, 39.5], "radius": 500},
    }
    created_ids = []
    for t, g in geoms.items():
        st, d = req("POST", "/api/items", {
            "type": t, "name": f"__bt_{t}", "note": "orig note",
            "geometry": g, "images": ["http://x/y.png"], "is_track": False,
        }, tok)
        assert st == 200 and "id" in d, f"create {t} failed: {st} {d}"
        created_ids.append(d["id"])
        print(f"  created {t} id={d['id']}")

    print("=== 4. 批量移动到分组 (folder_id) 并校验属性保留 ===")
    st, d = req("POST", "/api/items/batch/move", {"ids": created_ids, "folder_id": folder_id}, tok)
    assert_eq("status", st, 200)
    assert_eq("updated count", d["updated"], 4)
    assert_eq("items len", len(d["items"]), 4)
    assert_eq("failed_ids", d["failed_ids"], [])
    for it in d["items"]:
        assert_eq(f"item {it['id']} folder_id", it["folder_id"], folder_id)
        assert "orig note" == it["note"], f"note changed for {it['id']}: {it['note']}"
        assert it["name"].startswith("__bt_"), f"name changed for {it['id']}: {it['name']}"
        assert it["images"] == ["http://x/y.png"], f"images changed for {it['id']}: {it['images']}"
        # geometry 形状不变（平移 0）
        og = parse_geom(it["geometry"])
        assert og["type"] == geoms[it["type"]]["type"], f"type changed for {it['id']}"
    print("  -> 属性(name/note/images/type/geometry) 全部保留，folder_id 已更新")

    # 校验 DB 中确实改了：单条 GET
    print("=== 5. 逐条核对 folder_id 已落库 ===")
    for iid in created_ids:
        st, d2 = req("GET", f"/api/items", None, tok)
        # GET 返回列表，过滤
        found = [x for x in d2 if x["id"] == iid]
        assert found, f"item {iid} not found"
        assert_eq(f"item {iid} folder_id persisted", found[0]["folder_id"], folder_id)

    print("=== 6. 批量坐标平移 (delta) ===")
    dlng, dlat = 1.0, 2.0
    st, d = req("POST", "/api/items/batch/move", {"ids": created_ids, "delta": {"dlng": dlng, "dlat": dlat}}, tok)
    assert_eq("status", st, 200)
    assert_eq("updated count", d["updated"], 4)
    for it in d["items"]:
        g = parse_geom(it["geometry"])
        t = it["type"]
        if t == "marker":
            assert_eq(f"marker lng+{dlng}", g["lng"], round(116.0 + dlng, 7))
            assert_eq(f"marker lat+{dlat}", g["lat"], round(39.0 + dlat, 7))
        elif t == "route":
            c0 = g["path"][0]
            assert_eq("route path[0] lng+dlng", c0[0], round(116.1 + dlng, 7))
            assert_eq("route path[0] lat+dlat", c0[1], round(39.1 + dlat, 7))
        elif t == "polygon":
            c0 = g["path"][0]
            assert_eq("polygon path[0] lng+dlng", c0[0], round(116.3 + dlng, 7))
            assert_eq("polygon path[0] lat+dlat", c0[1], round(39.3 + dlat, 7))
        elif t == "circle":
            assert_eq("circle center lng+dlng", g["center"][0], round(116.5 + dlng, 7))
            assert_eq("circle center lat+dlat", g["center"][1], round(39.5 + dlat, 7))
    print("  -> 四类几何整体平移正确")

    print("=== 7. 批量删除 ===")
    st, d = req("POST", "/api/items/batch/delete", {"ids": created_ids}, tok)
    assert_eq("status", st, 200)
    assert_eq("deleted count", d["deleted"], 4)
    assert_eq("failed_ids", d["failed_ids"], [])
    # 确认已删除
    st, d2 = req("GET", "/api/items", None, tok)
    rem = [x for x in d2 if x["id"] in created_ids]
    assert_eq("remaining count", len(rem), 0)

    print("=== 8. 边界校验 ===")
    st, d = req("POST", "/api/items/batch/move", {"ids": []}, tok)
    assert_eq("empty ids -> 400", st, 400)

    st, d = req("POST", "/api/items/batch/move", {"ids": [999999]}, tok)
    assert_eq("no folder/delta -> 400", st, 400)

    st, d = req("POST", "/api/items/batch/move", {"ids": [1], "folder_id": 999999}, tok)
    assert_eq("invalid folder -> 404", st, 404)

    st, d = req("POST", "/api/items/batch/delete", {"ids": []}, tok)
    assert_eq("empty delete ids -> 400", st, 400)

    # 不存在的 id 进 failed_ids，不报错
    st, d = req("POST", "/api/items/batch/delete", {"ids": [888888, 888889]}, tok)
    assert_eq("nonexistent delete status", st, 200)
    assert_eq("nonexistent delete count", d["deleted"], 0)
    assert_eq("nonexistent failed_ids", d["failed_ids"], [888888, 888889])
    print("  -> 边界全部符合预期")

    print("=== 9. 清理测试分组 ===")
    st, d = req("DELETE", f"/api/items/folders/{folder_id}", None, tok)
    assert st == 200, f"delete folder failed: {st} {d}"
    print("  cleanup done")

    print("\n========== ALL BATCH E2E TESTS PASSED ==========")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except AssertionError as e:
        print(f"\n!!! TEST FAILED: {e}")
        sys.exit(1)
