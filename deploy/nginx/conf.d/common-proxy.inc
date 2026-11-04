# 公共反向代理规则：被 app.conf 的 HTTP / HTTPS 两个 server 块 include 复用。
# 扩展名非 .conf，避免被 nginx 主配置的 conf.d/*.conf 自动加载。

# 前端 H5 静态产物根目录（server 级指令，两个 server 共用）
root  /usr/share/nginx/html;
index index.html;

# SPA 路由回退
location / { try_files $uri $uri/ /index.html; }

# 静态资源长缓存（文件名带 hash）
location /assets/ {
    expires 30d;
    add_header Cache-Control "public, immutable";
}

# 后端 API
location /api/ {
    proxy_pass http://backend:8000;
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 20m;
}

# 鉴权（微信 OAuth 回调 / 开发登录）
location /auth/ {
    proxy_pass http://backend:8000;
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}

# 本地存储后端的上传文件回显（STORAGE_BACKEND=local 时由后端直接服务）
location /uploads/ {
    proxy_pass http://backend:8000;
    proxy_set_header Host              $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    expires 7d;
}

# 微信卡片 SSR 分享页（服务端渲染 meta，爬虫不执行 JS）
location /s/ {
    proxy_pass http://backend:8000;
    proxy_set_header Host              $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    # 透传 UA，供后端按 MicroMessenger 区分爬虫/真人
    proxy_set_header User-Agent        $http_user_agent;
}
