import paramiko, time

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.WarningPolicy())
c.connect(hostname='14.116.152.222', port=22, username='root',
          key_filename='C:/Users/Administrator/.ssh/tianyi_cloud', timeout=15)

def run(cmd, timeout=400, retries=3):
    last = None
    for i in range(1, retries + 1):
        print(f">>> [{i}/{retries}] {cmd}")
        stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
        out = stdout.read().decode(errors='replace')
        err = stderr.read().decode(errors='replace')
        rc = stdout.channel.recv_exit_status()
        if out.strip():
            print(out)
        if err.strip():
            print("[ERR]", err)
        print(f"[rc={rc}]")
        last = (out, err, rc)
        if rc == 0:
            return out, err, rc
        print(f"    -> attempt {i} failed (rc={rc}), retrying in 5s...")
        time.sleep(5)
    return last

# 1) 重试刷新 apt 索引（docker 源可能瞬时 TLS 抖动，多试几次）
run("apt-get update -y")

# 2) 确认 docker-ce 候选是否出现
print(">>> check docker-ce candidate")
o, e, r = run("apt-cache policy docker-ce")
print(o)

# 3) 安装 Docker 全家桶
run("apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin", timeout=500)

# 4) 启用并启动 docker
run("systemctl enable --now docker")

# 5) 验证
print("=== VERIFY ===")
run("docker --version")
run("docker compose version")
run("systemctl is-active docker")

c.close()
print('DOCKER_DONE')
