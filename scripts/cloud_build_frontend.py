import paramiko, time

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.WarningPolicy())
c.connect(hostname='14.116.152.222', port=22, username='root',
          key_filename='C:/Users/Administrator/.ssh/tianyi_cloud', timeout=15)

# 1) 写入 frontend/.env（gitignored，含构建期注入的高德 key；属公开信息）
env_content = (
    "VITE_AMAP_KEY=8529f10dd5ca593d9ada041a96c463b0\n"
    "VITE_AMAP_SECURITY_CODE=3d75c1cfda7b6bac36c4e75b234c9753\n"
)
sftp = c.open_sftp()
with sftp.open('/opt/label_maps/frontend/.env', 'w') as f:
    f.write(env_content)
sftp.close()
print(">>> wrote /opt/label_maps/frontend/.env")
# 校验写入
stdin, stdout, stderr = c.exec_command("cat /opt/label_maps/frontend/.env")
print(stdout.read().decode(errors='replace'))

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

# 2) 安装依赖
run("cd /opt/label_maps/frontend && npm install", timeout=600)
# 3) 生产构建
run("cd /opt/label_maps/frontend && npm run build", timeout=600)
# 4) 校验产物
run("ls -la /opt/label_maps/frontend/dist && test -f /opt/label_maps/frontend/dist/index.html && echo BUILD_OK || echo BUILD_MISSING")

c.close()
print('FRONTEND_BUILD_DONE')
