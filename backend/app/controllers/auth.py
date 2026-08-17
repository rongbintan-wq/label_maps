"""鉴权路由：微信 OAuth 一键登录。"""
from fastapi import APIRouter, Depends, HTTPException, Header, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy.orm import Session
from urllib.parse import quote as url_quote

from app.core.config import get_settings
from app.core.db import get_db
from app.core.security import decode_access_token
from app.schemas.user import TokenOut, WechatLoginIn
from app.services.auth_service import dev_login_or_create, login_or_create

router = APIRouter(prefix="/auth", tags=["auth"])

settings = get_settings()


@router.post("/wechat/login", response_model=TokenOut)
def wechat_login(payload: WechatLoginIn, db: Session = Depends(get_db)):
    try:
        user, token = login_or_create(db, payload.code)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return TokenOut(access_token=token, user_id=user.id, nickname=user.nickname)


@router.get("/wechat/authorize")
def wechat_authorize(redirect_path: str = "/"):
    """拼微信网页授权 URL 后 302 跳转。"""
    appid = settings.WECHAT_APPID
    if not appid:
        return HTMLResponse("<h1>微信 OAuth 未配置</h1>")
    redirect_uri = settings.WECHAT_REDIRECT_URI
    if not redirect_uri:
        raise HTTPException(status_code=500, detail="微信回调地址未配置")
    target = (
        f"https://open.weixin.qq.com/connect/oauth2/authorize"
        f"?appid={appid}"
        f"&redirect_uri={url_quote(redirect_uri)}"
        f"&response_type=code"
        f"&scope=snsapi_userinfo"
        f"&state={url_quote(redirect_path)}"
        f"#wechat_redirect"
    )
    return RedirectResponse(url=target, status_code=302)


@router.get("/dev/login", response_model=TokenOut)
def dev_login(db: Session = Depends(get_db)):
    """开发环境登录兜底：绕过微信 OAuth，直接拿一个测试用户 JWT。

    仅在 DEV_LOGIN=true 时显式放行。
    """
    if settings.DEV_LOGIN is not True:
        raise HTTPException(status_code=403, detail="开发登录需显式设置 DEV_LOGIN=true")
    user, token = dev_login_or_create(db)
    return TokenOut(access_token=token, user_id=user.id, nickname=user.nickname)


def get_current_user_id(authorization: str | None = Header(default=None, alias="Authorization")) -> int:
    """从 Authorization 请求头解析当前用户 id（依赖注入用）。"""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="未登录")
    token = authorization.split(" ", 1)[1]
    user_id, error_kind = decode_access_token(token)
    if error_kind == "expired":
        raise HTTPException(status_code=401, detail="登录已过期")
    if error_kind == "invalid":
        raise HTTPException(status_code=401, detail="凭证无效")
    if error_kind == "missing" or user_id is None:
        raise HTTPException(status_code=401, detail="未登录")
    return user_id
