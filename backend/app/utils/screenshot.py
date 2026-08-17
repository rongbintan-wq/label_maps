"""微信卡片预览图生成（SSR og:image）。

方案 A（推荐，所见即所得）：Puppeteer/Playwright 打开分享页截图 → 裁剪 → 上传 OSS。
方案 B（降级，轻量）：高德静态图 API 取底图 + PIL 合成摘要文字。

本骨架先留接口与方案 A 调用骨架，生产阶段填充 chromium 环境。
详见 features/wechat-link-preview-plan.md 第 5 节。
"""
from typing import Protocol


class PreviewGenerator(Protocol):
    def generate(self, share_token: str) -> str:
        """返回 og:image 公开 URL。"""
        ...


def generate_preview(share_token: str) -> str:
    """占位实现：生产环境替换为 Puppeteer 截图上传 OSS 的真实逻辑。"""
    # TODO(prod): Playwright headless 截图分享页 -> storage_service.save_image -> 返回 URL
    raise NotImplementedError("微信卡片预览图生成需在部署 chromium 后实现（方案 A）")
