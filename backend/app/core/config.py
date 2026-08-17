"""应用配置（从环境变量 / .env 加载）。

关键设计（见 features/ready_product-spec.md + AGENTS.md）：
- 本机 Windows 测试：STORAGE_BACKEND=local，DATABASE_URL 指向本地 sqlite
- 天翼云生产：STORAGE_BACKEND=oss，DB 用 PostgreSQL，OSS 走天翼云对象存储
- 配置分离使本机→天翼云迁移零代码改动（仅改 .env）
"""
from functools import lru_cache
import logging
import secrets

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger("label_maps.config")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # 基础
    APP_ENV: str = "dev"  # dev | prod
    DEV_LOGIN: bool = False  # 仅开发环境：开启后可用 /auth/dev/login 绕过微信 OAuth
    DATABASE_URL: str = "sqlite:///./label_maps.db"
    SECRET_KEY: str = ""  # 生产环境必须在 .env 中设置固定值；留空则每次启动生成临时密钥
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"  # 逗号分隔；生产需显式设置域名白名单；为 "*" 时自动关闭凭证

    # 微信 OAuth 一键登录（个人项目不强制自建注册）
    WECHAT_APPID: str = ""
    WECHAT_SECRET: str = ""
    WECHAT_REDIRECT_URI: str = ""  # 如 https://yourdomain.com/auth/wechat/callback

    # 高德 JS API 2.0（Web/H5 + APP 内 WebView 共用）
    AMAP_KEY: str = ""
    AMAP_SECURITY_CODE: str = ""

    # 分享链接（朋友只读页）
    SHARE_EXPIRE_DAYS: int = 30  # 确认结论：30 天有效期，无密码，次数不限
    FRONTEND_URL: str = "http://localhost:5173"

    # 存储后端（local | oss）
    STORAGE_BACKEND: str = "local"
    LOCAL_UPLOAD_DIR: str = "./uploads"
    # 天翼云 OSS（兼容 S3 协议）
    OSS_ENDPOINT: str = ""
    OSS_BUCKET: str = ""
    OSS_ACCESS_KEY: str = ""
    OSS_SECRET_KEY: str = ""
    OSS_REGION: str = "cn-south-1"
    OSS_PUBLIC_BASE: str = ""  # 公开访问基址，用于 og:image

    @field_validator("SECRET_KEY")
    @classmethod
    def _ensure_secret_key(cls, v: str) -> str:
        if not v:
            key = secrets.token_hex(32)
            logger.warning(
                "SECRET_KEY 未配置，已生成临时随机密钥（进程重启后失效，已签发的 JWT 将作废）。"
                "生产环境务必在 .env 中设置固定 SECRET_KEY。"
            )
            return key
        return v

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def cors_allow_credentials(self) -> bool:
        # 通配源不能与凭证同时开启（浏览器会拒绝），此处强制收敛
        return self.CORS_ORIGINS.strip() != "*"


@lru_cache
def get_settings() -> Settings:
    return Settings()
