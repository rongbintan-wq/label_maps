import paramiko, time

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.WarningPolicy())
c.connect(hostname='14.116.152.222', port=22, username='root',
          key_filename='C:/Users/Administrator/.ssh/tianyi_cloud', timeout=15)

def run(cmd, timeout=300):
    print(f">>> {cmd}")
    stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode(errors='replace')
    err = stderr.read().decode(errors='replace')
    rc = stdout.channel.recv_exit_status()
    if out.strip():
        print(out)
    if err.strip():
        print("[ERR]", err)
    print(f"[rc={rc}]")
    return rc

# 克隆公开仓库到 /opt/label_maps
run("ls -d /opt/label_maps 2>/dev/null || (cd /opt && git clone https://github.com/rongbintan-wq/label_maps.git)", timeout=300)
run("cd /opt/label_maps && git log --oneline -3")
run("cd /opt/label_maps && git branch -a")
run("cd /opt/label_maps && ls -la")
run("cd /opt/label_maps && ls -la deploy deploy/nginx/conf.d 2>/dev/null")

# 探查前端构建相关（是否需要 VITE_ 注入）
run("cd /opt/label_maps && ls frontend 2>/dev/null && (test -f frontend/.env.example && echo 'HAS frontend/.env.example' || echo 'NO frontend/.env.example')")
run("cd /opt/label_maps && grep -RIn 'VITE_' frontend/.env* frontend/vite.config.* 2>/dev/null | head -20")

c.close()
print('CLONE_DONE')
