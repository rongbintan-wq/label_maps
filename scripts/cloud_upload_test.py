"""天翼云冒烟：本地存储图片上传+回显链路。

上传 1x1 PNG（需登录）-> 后端存 /app/uploads -> 返回 /uploads/xxx.png
-> 经 nginx /uploads/ 反代 GET 回显。验证 local 存储 + 反代完整闭环。
"""
import paramiko, base64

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


# 1x1 透明 PNG
png_b64 = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
png_bin = base64.b64decode(png_b64)

# 写临时文件到云主机 /tmp
sftp = c.open_sftp()
with sftp.open("/tmp/smoke_1x1.png", "wb") as f:
    f.write(png_bin)
sftp.close()

print("===== 上传图片（鉴权）=====")
# 取 token -> 上传 -> 取返回 url
run(
    "TOKEN=$(curl -s http://127.0.0.1/auth/dev/login | "
    "python3 -c 'import sys,json;print(json.load(sys.stdin)[\"access_token\"])'); "
    "URL=$(curl -s -H \"Authorization: Bearer $TOKEN\" -F 'file=@/tmp/smoke_1x1.png;type=image/png' "
    "http://127.0.0.1/api/items/upload | python3 -c 'import sys,json;print(json.load(sys.stdin)[\"url\"])'); "
    "echo \"RETURNED_URL=$URL\"; "
    "echo \"-- 经 nginx /uploads/ 回显 --\"; "
    "curl -s -o /dev/null -w 'ECHO_HTTP_%{http_code} SIZE_%{size_download}\\n' \"http://127.0.0.1$URL\""
)

c.close()
print("\nUPLOAD_TEST_DONE")
