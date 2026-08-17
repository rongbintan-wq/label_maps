"""用户相关 Schema。"""
from pydantic import BaseModel


class WechatLoginIn(BaseModel):
    code: str  # 微信 OAuth 前端拿到的临时 code


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user_id: int
    nickname: str | None = None
