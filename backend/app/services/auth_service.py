"""微信 OAuth 登录服务。

流程：前端用 wx.login 拿 code → 后端 code2Session 换 openid → 签发 JWT。
个人项目不强制自建注册（确认结论）。
"""
import httpx

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import create_access_token
from app.models.user import User

settings = get_settings()


def wechat_code2session(code: str) -> dict:
    """调用微信 jscode2session 接口。"""
    url = "https://api.weixin.qq.com/sns/jscode2session"
    params = {
        "appid": settings.WECHAT_APPID,
        "secret": settings.WECHAT_SECRET,
        "js_code": code,
        "grant_type": "authorization_code",
    }
    resp = httpx.get(url, params=params, timeout=10)
    resp.raise_for_status()
    return resp.json()


def login_or_create(db: Session, code: str) -> tuple[User, str]:
    """微信登录：不存在则创建用户，返回 (user, jwt)。"""
    data = wechat_code2session(code)
    if "openid" not in data:
        raise ValueError(f"微信登录失败: {data}")
    openid = data["openid"]
    user = db.query(User).filter(User.openid == openid).first()
    if not user:
        user = User(openid=openid)
        db.add(user)
        db.commit()
        db.refresh(user)
    token = create_access_token(str(user.id))
    return user, token


def dev_login_or_create(db: Session) -> tuple[User, str]:
    """开发环境兜底登录：固定一个 dev 用户，跳过微信 OAuth。

    仅在 settings.DEV_LOGIN=True（或 APP_ENV=dev）时由路由放行，生产环境不暴露。
    """
    openid = "dev_local_user"
    user = db.query(User).filter(User.openid == openid).first()
    if not user:
        user = User(openid=openid, nickname="开发测试")
        db.add(user)
        db.commit()
        db.refresh(user)
    token = create_access_token(str(user.id))
    return user, token
