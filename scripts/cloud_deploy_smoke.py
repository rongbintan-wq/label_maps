import paramiko, secrets

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.WarningPolicy())
c.connect(hostname='14.116.152.222', port=22, username='root',
          key_filename='C:/Users/Administrator/.ssh/tianyi_cloud', timeout=15)
sftp = c.open_sftp()

def run(cmd, timeout=600):
    print(f">>> {cmd}")
    stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode(errors='replace')
    err = stderr.read().decode(errors='replace')
    rc = stdout.channel.recv_exit_status()
    if out.strip():
        print(out)
    if err.strip():
        print("[ERR]", err[-2000:])
    print(f"[rc={rc}]")
    return rc

# 0) 切换到 migrate 分支（含全部修复）
run("cd /opt/label_maps && git fetch origin")
run("cd /opt/label_maps && git checkout -f migrate-to-tianyi-cloud")
run("cd /opt/label_maps && git log --oneline -3")

secret_key = secrets.token_hex(32)

# 1) 生产 .env（HTTP/IP 冒烟：本地存储、DEV_LOGIN 便于绕过微信、CORS 指向公网 IP）
env_content = (
    "APP_ENV=prod\n"
    "DEV_LOGIN=True\n"
    "DATABASE_URL=postgresql+psycopg://lm:lm@db:5432/lm\n"
    f"SECRET_KEY={secret_key}\n"
    "CORS_ORIGINS=http://14.116.152.222\n"
    "WECHAT_APPID=\n"
    "WECHAT_SECRET=\n"
    "WECHAT_REDIRECT_URI=\n"
    "AMAP_KEY=8529f10dd5ca593d9ada041a96c463b0\n"
    "AMAP_SECURITY_CODE=3d75c1cfda7b6bac36c4e75b234c9753\n"
    "SHARE_EXPIRE_DAYS=30\n"
    "FRONTEND_URL=http://14.116.152.222\n"
    "STORAGE_BACKEND=local\n"
    "LOCAL_UPLOAD_DIR=/app/uploads\n"
    "OSS_ENDPOINT=\n"
    "OSS_BUCKET=\n"
    "OSS_ACCESS_KEY=\n"
    "OSS_SECRET_KEY=\n"
    "OSS_REGION=cn-south-1\n"
    "OSS_PUBLIC_BASE=\n"
)
with sftp.open('/opt/label_maps/.env', 'w') as f:
    f.write(env_content)
print(">>> wrote /opt/label_maps/.env (SECRET_KEY generated)")

# 2) HTTP-only nginx 冒烟配置（补 /uploads 反代；去掉 443/SSL 块）
nginx_conf = (
    "server {\n"
    "    listen 80;\n"
    "    server_name _;\n"
    "    root /usr/share/nginx/html;\n"
    "    index index.html;\n"
    "    location / { try_files $uri $uri/ /index.html; }\n"
    "    location /api/ {\n"
    "        proxy_pass http://backend:8000;\n"
    "        proxy_set_header Host $host;\n"
    "        proxy_set_header X-Real-IP $remote_addr;\n"
    "    }\n"
    "    location /auth/ {\n"
    "        proxy_pass http://backend:8000;\n"
    "        proxy_set_header Host $host;\n"
    "    }\n"
    "    location /uploads/ {\n"
    "        proxy_pass http://backend:8000;\n"
    "        proxy_set_header Host $host;\n"
    "    }\n"
    "    location /s/ {\n"
    "        proxy_pass http://backend:8000;\n"
    "        proxy_set_header Host $host;\n"
    "        proxy_set_header User-Agent $http_user_agent;\n"
    "    }\n"
    "}\n"
)
with sftp.open('/opt/label_maps/deploy/nginx/conf.d/app.conf', 'w') as f:
    f.write(nginx_conf)
print(">>> wrote HTTP-only nginx app.conf")

# 3) smoke docker-compose（仅 80 端口；backend 挂 uploads 卷；去掉 certbot/443）
compose = (
    "services:\n"
    "  backend:\n"
    "    build: ../backend\n"
    "    container_name: label_maps_backend\n"
    "    environment:\n"
    "      - APP_ENV=prod\n"
    "      - DATABASE_URL=postgresql+psycopg://lm:lm@db:5432/lm\n"
    "    env_file:\n"
    "      - ../.env\n"
    "    depends_on:\n"
    "      - db\n"
    "    expose:\n"
    "      - \"8000\"\n"
    "    volumes:\n"
    "      - uploads:/app/uploads\n"
    "  db:\n"
    "    image: postgres:16\n"
    "    container_name: label_maps_db\n"
    "    environment:\n"
    "      - POSTGRES_USER=lm\n"
    "      - POSTGRES_PASSWORD=lm\n"
    "      - POSTGRES_DB=lm\n"
    "    volumes:\n"
    "      - pgdata:/var/lib/postgresql/data\n"
    "  nginx:\n"
    "    image: nginx:1.27\n"
    "    container_name: label_maps_nginx\n"
    "    ports:\n"
    "      - \"80:80\"\n"
    "    volumes:\n"
    "      - ../frontend/dist:/usr/share/nginx/html:ro\n"
    "      - ./nginx/conf.d:/etc/nginx/conf.d:ro\n"
    "    depends_on:\n"
    "      - backend\n"
    "volumes:\n"
    "  pgdata:\n"
    "  uploads:\n"
)
with sftp.open('/opt/label_maps/deploy/docker-compose.yml', 'w') as f:
    f.write(compose)
print(">>> wrote smoke docker-compose.yml")
sftp.close()

# 4) 重新构建前端（确保 dist 来自 migrate 源 + 已有的 frontend/.env）
run("cd /opt/label_maps/frontend && npm run build", timeout=300)

# 5) 启动（构建 backend 镜像 + 启动 db/nginx）
run("cd /opt/label_maps/deploy && docker compose up -d", timeout=600)

# 6) 等 db 就绪
run("cd /opt/label_maps/deploy && for i in $(seq 1 30); do docker compose exec -T db pg_isready -U lm >/dev/null 2>&1 && { echo DB_READY; break; }; sleep 2; done", timeout=120)

# 7) 建表
run("cd /opt/label_maps/deploy && docker compose exec -T backend python scripts/init_db.py", timeout=120)

# 8) 验证
run("curl -s -o /dev/null -w 'ROOT_HTTP_%{http_code}\\n' http://127.0.0.1/")
run("cd /opt/label_maps/deploy && docker compose exec -T backend curl -s http://localhost:8000/health")
run("cd /opt/label_maps/deploy && docker compose ps")

c.close()
print('DEPLOY_SMOKE_DONE')
