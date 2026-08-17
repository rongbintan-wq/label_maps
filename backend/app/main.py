"""FastAPI 应用入口。

依赖顺序（AGENTS.md 第 1 节：只能向下依赖）：
controllers → services → models/schemas → core/source
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import os

from app.controllers import auth, items, share
from app.core.config import get_settings

settings = get_settings()

app = FastAPI(title="label_maps", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=settings.cors_allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(items.router)
app.include_router(share.router)
app.include_router(share.ssr_router)  # 根路径 /s/{token} SSR 只读页

# 本地上传图片静态回显（生产走 OSS public URL，无需挂载）
os.makedirs(settings.LOCAL_UPLOAD_DIR, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=settings.LOCAL_UPLOAD_DIR), name="uploads")


@app.get("/health")
def health():
    return {"status": "ok"}
