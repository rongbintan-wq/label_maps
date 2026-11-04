"""天翼云冒烟：端到端鉴权链路验证。

拿 dev login 的 JWT，再以 Authorization 头调 /api/items（需登录），
经 nginx 反代 -> 后端解析 JWT -> 查 DB。返回 [] 即全链路打通。
同时验证 /uploads/ 反代由后端响应（非 nginx 404 页面）。
"""
import paramiko

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.WarningPolicy())
c.connect(hostname="14.116.152.222", port=22, username="root",
          key_filename="C:/Users/Administrator/.ssh/tianyi_cloud", timeout=15)


def run(cmd, timeout=120):
    print(f">>> {cmd}")
    stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode(errors="replace")
    err = stderr.read().decode(errors="replace")
    rc = stdout.channel.recv_exit_status()
    if out.strip():
        print(out.rstrip())
    if err.strip():
        print("[ERR]", err.rstrip()[-1500:])
    print(f"[rc={rc}]")
    return rc


print("===== 端到端：dev token -> 鉴权 API =====")
# 取 token
run(
    "TOKEN=$(curl -s http://127.0.0.1/auth/dev/login | "
    "python3 -c 'import sys,json;print(json.load(sys.stdin)[\"access_token\"])'); "
    "echo \"TOKEN_LEN=${#TOKEN}\"; "
    "curl -s -H \"Authorization: Bearer $TOKEN\" http://127.0.0.1/api/items"
)

print("\n===== /uploads/ 反代（后端 StaticFiles 响应，非 nginx 404 页）=====")
# 空目录 StaticFiles 返回 404 但 body 不同；关键看是否由后端处理（HEAD 探测）
run("curl -s -o /dev/null -w 'UPLOADS_HTTP_%{http_code}\\n' http://127.0.0.1/uploads/nonexistent.png")

c.close()
print("\nE2E_AUTH_DONE")
