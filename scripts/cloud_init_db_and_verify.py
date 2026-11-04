"""天翼云冒烟：建表 + 全链路验证。

复用 paramiko 直连（密钥 ~/.ssh/tianyi_cloud，绕开 MCP 超时）。
关键修复：docker compose exec 运行时 sys.path[0] 是脚本目录 /app/scripts，
导致 `from app.core.db import ...` 找不到 /app/app 包。用 PYTHONPATH=/app 修正。

验证点：
1) init_db.py 建表（仅创建缺失表，幂等）
2) psql \dt 确认表存在
3) 容器内 /health（slim 无 curl，用 python urllib）
4) 宿主机 SPA 根 200
5) 宿主机 /auth/dev/login 经 nginx 反代返回 JWT（proxy+DB+DEV_LOGIN 一并发证）
6) CORS 预检头回显（Origin: http://14.116.152.222）
"""
import paramiko

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.WarningPolicy())
c.connect(hostname="14.116.152.222", port=22, username="root",
          key_filename="C:/Users/Administrator/.ssh/tianyi_cloud", timeout=15)


def run(cmd, timeout=600):
    print(f">>> {cmd}")
    stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode(errors="replace")
    err = stderr.read().decode(errors="replace")
    rc = stdout.channel.recv_exit_status()
    if out.strip():
        print(out.rstrip())
    if err.strip():
        print("[ERR]", err.rstrip()[-2000:])
    print(f"[rc={rc}]")
    return rc, out, err


DEPLOY = "/opt/label_maps/deploy"

# 0) 确保栈在运行（docker 重启/漂移后兜底，幂等）
run(f"cd {DEPLOY} && docker compose up -d", timeout=600)
run(f"cd {DEPLOY} && for i in $(seq 1 30); do docker compose exec -T db pg_isready -U lm >/dev/null 2>&1 && {{ echo DB_READY; break; }}; sleep 2; done", timeout=120)

# 1) 建表（修复 sys.path）
print("\n===== [1] init_db 建表 =====")
rc, out, err = run(
    f"cd {DEPLOY} && docker compose exec -T backend sh -c "
    f"'cd /app && PYTHONPATH=/app python scripts/init_db.py'",
    timeout=120,
)

# 2) 确认表存在
print("\n===== [2] psql 列出表 =====")
run(f"cd {DEPLOY} && docker compose exec -T db psql -U lm -d lm -c '\\dt'", timeout=60)

# 3) 后端 /health（容器内 python urllib，无 curl）
print("\n===== [3] 容器内 /health =====")
run(
    f"cd {DEPLOY} && docker compose exec -T backend python -c "
    f"\"import urllib.request as u; print(u.urlopen('http://localhost:8000/health').read().decode())\"",
    timeout=60,
)

# 4) 宿主机 SPA 根
print("\n===== [4] 宿主机 SPA 根 HTTP 状态 =====")
run("curl -s -o /dev/null -w 'ROOT_HTTP_%{http_code}\\n' http://127.0.0.1/")

# 5) nginx -> backend 反代 + DB + DEV_LOGIN：/auth/dev/login 应返回 JWT
print("\n===== [5] /auth/dev/login 经 nginx 反代（proxy+DB+DEV_LOGIN）=====")
run("curl -s http://127.0.0.1/auth/dev/login")

# 6) CORS 预检头回显
print("\n===== [6] CORS 头（Origin=http://14.116.152.222）=====")
run("curl -s -D - -o /dev/null -H 'Origin: http://14.116.152.222' http://127.0.0.1/auth/dev/login "
    "| grep -i 'access-control'")

# 7) 最终容器状态
print("\n===== [7] docker compose ps =====")
run(f"cd {DEPLOY} && docker compose ps")

c.close()
print("\nINIT_DB_AND_VERIFY_DONE")
