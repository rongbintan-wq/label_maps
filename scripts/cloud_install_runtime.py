import paramiko, time

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.WarningPolicy())
c.connect(hostname='14.116.152.222', port=22, username='root',
          key_filename='C:/Users/Administrator/.ssh/tianyi_cloud', timeout=15)

def run(cmd, timeout=300):
    print('>>>', cmd[:80])
    stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode(errors='replace')
    err = stderr.read().decode(errors='replace')
    rc = stdout.channel.recv_exit_status()
    if out.strip():
        print(out.strip()[-1500:])
    if err.strip():
        print('[ERR]', err.strip()[-800:])
    print('[rc=%s]' % rc)
    return rc

# 1) 基础工具 + Docker 源
run("apt-get update -y")
run("apt-get install -y ca-certificates curl gnupg lsb-release")
run("install -m 0755 -d /etc/apt/keyrings")
run("curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg")
run("chmod a+r /etc/apt/keyrings/docker.gpg")
run("echo \"deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] "
    "https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable\" "
    "> /etc/apt/sources.list.d/docker.list")

# 2) 安装 Docker 全家桶
run("apt-get update -y")
run("apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin", timeout=400)

# 3) 启动并开机自启
run("systemctl enable --now docker")

# 4) Node.js 22 + Git
run("curl -fsSL https://deb.nodesource.com/setup_22.x | bash -", timeout=200)
run("apt-get install -y nodejs git", timeout=300)

# 5) 验证
print('=== VERIFY ===')
for cmd in ['docker --version', 'docker compose version', 'node --version',
            'npm --version', 'git --version', 'systemctl is-active docker']:
    run(cmd, timeout=30)

c.close()
print('ALL_DONE')
