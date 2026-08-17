"""JWT 工具（微信 OAuth 登录后签发，用于 API 鉴权）。"""
from datetime import datetime, timedelta, timezone
from typing import Any

from jose import JWTError, jwt, ExpiredSignatureError

from app.core.config import get_settings

settings = get_settings()
ALGORITHM = "HS256"
AUDIENCE = "label_maps"
ISSUER = "label_maps-backend"


def create_access_token(subject: str, expires_minutes: int = 60 * 24 * 7) -> str:
    """签发访问令牌（默认 7 天）。"""
    expire = datetime.now(timezone.utc) + timedelta(minutes=expires_minutes)
    payload: dict[str, Any] = {"sub": subject, "exp": expire, "aud": AUDIENCE, "iss": ISSUER}
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=ALGORITHM)


def decode_access_token(token: str) -> tuple[int | None, str | None]:
    """返回 (user_id, error_kind) 元组。

    error_kind ∈ { None, "missing", "expired", "invalid" }
    """
    if not token:
        return None, "missing"
    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[ALGORITHM],
            audience=AUDIENCE,
            issuer=ISSUER,
        )
        sub = payload.get("sub")
        if sub is None:
            return None, "invalid"
        try:
            return int(sub), None
        except (ValueError, TypeError):
            return None, "invalid"
    except ExpiredSignatureError:
        return None, "expired"
    except JWTError:
        return None, "invalid"
