"""存储抽象层：本地 / 天翼云 OSS 无缝切换。

迁移方案核心（见 features/wechat-link-preview-plan.md 第 10 节）：
- 本机 Windows 测试：STORAGE_BACKEND=local，写文件系统
- 天翼云生产：STORAGE_BACKEND=oss，写天翼云对象存储（兼容 S3）
- 业务代码只调用 save/get_url，不感知后端
"""
import os
import uuid

from app.core.config import get_settings

settings = get_settings()


def _check_image_magic(data: bytes) -> bool:
    """通过 magic bytes 校验是否为有效图片（兜底防线）。"""
    head = data[:16]
    if len(head) < 12:
        return False
    if head[:3] == b"\xff\xd8\xff":
        return True
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return True
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return True
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return True
    return False


def _content_type_for_ext(ext: str) -> str:
    ext_lower = ext.lower()
    if ext_lower in ("jpg", "jpeg"):
        return "image/jpeg"
    if ext_lower == "png":
        return "image/png"
    if ext_lower == "gif":
        return "image/gif"
    if ext_lower == "webp":
        return "image/webp"
    return "application/octet-stream"


def save_image(data: bytes, ext: str = "jpg") -> str:
    """保存图片，返回可公开访问的 URL。"""
    if not _check_image_magic(data):
        raise ValueError("Invalid image content")
    key = f"{uuid.uuid4().hex}.{ext}"
    if settings.STORAGE_BACKEND == "oss":
        import boto3

        s3 = boto3.client(
            "s3",
            endpoint_url=settings.OSS_ENDPOINT,
            aws_access_key_id=settings.OSS_ACCESS_KEY,
            aws_secret_access_key=settings.OSS_SECRET_KEY,
            region_name=settings.OSS_REGION,
        )
        s3.put_object(
            Bucket=settings.OSS_BUCKET,
            Key=key,
            Body=data,
            ContentType=_content_type_for_ext(ext),
        )
        return f"{settings.OSS_PUBLIC_BASE.rstrip('/')}/{key}"
    else:
        os.makedirs(settings.LOCAL_UPLOAD_DIR, exist_ok=True)
        path = os.path.join(settings.LOCAL_UPLOAD_DIR, key)
        with open(path, "wb") as f:
            f.write(data)
        return f"/uploads/{key}"
