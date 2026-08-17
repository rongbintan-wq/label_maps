"""高德地图 URI 构造工具。

功能：朋友只读页 / 编辑视图点击标注 → 唤起高德 APP 或网页发起导航（确认新增功能）。
- 优先唤起高德 APP（Android schema / iOS 通用链接）
- 未安装则回落到高德网页 URI（uri.amap.com）
文档：https://lbs.amap.com/api/uri-api/guide
"""
from typing import Literal


def marker_url(lng: float, lat: float, name: str = "") -> str:
    """标注点详情页链接（高德网页版）。"""
    return f"https://uri.amap.com/marker?position={lng},{lat}&name={name}&src=label_maps&coordinate=gaode&callnative=1"


def navigation_url(
    lng: float,
    lat: float,
    name: str = "",
    mode: Literal["car", "bus", "walk", "ride"] = "car",
) -> str:
    """导航链接。callnative=1 优先唤起 APP。"""
    return (
        f"https://uri.amap.com/navigation?to={lng},{lat},{name}"
        f"&mode={mode}&src=label_maps&coordinate=gaode&callnative=1"
    )


def android_scheme_nav(lng: float, lat: float, name: str = "") -> str:
    """Android 端高德 APP 深链（Capacitor 可用此直接拉起）。"""
    return f"androidamap://navi?sourceApplication=label_maps&lat={lat}&lon={lng}&dev=0&style=2"
