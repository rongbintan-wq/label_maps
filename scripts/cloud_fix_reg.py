import paramiko, json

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

# 1) 配置 Docker 镜像加速器（DaoCloud + 1Panel）
daemon = {
    "registry-mirrors": [
        "https://docker.m.daocloud.io",
        "https://docker.1panel.live",
    ]
}
with sftp.open('/etc/docker/daemon.json', 'w') as f:
    f.write(json.dumps(daemon, indent=2) + "\n")
sftp.close()
print(">>> wrote /etc/docker/daemon.json")

# 2) 重启 docker 使配置生效
run("systemctl restart docker", timeout=60)
run("sleep 5")
run("docker info --format '{{json .RegistryConfig.Mirrors}}'")

# 3) 重新拉取并启动（backend 本地构建，仅需拉 postgres/nginx）
run("cd /opt/label_maps/deploy && docker compose up -d", timeout=600)

# 4) 等 db 就绪
run("cd /opt/label_maps/deploy && for i in $(seq 1 30); do docker compose exec -T db pg_isready -U lm >/dev/null 2>&1 && { echo DB_READY; break; }; sleep 2; done", timeout=120)

# 5) 建表
run("cd /opt/label_maps/deploy && docker compose exec -T backend python scripts/init_db.py", timeout=120)

# 6) 验证
run("curl -s -o /dev/null -w 'ROOT_HTTP_%{http_code}\\n' http://127.0.0.1/")
run("cd /opt/label_maps/deploy && docker compose exec -T backend curl -s http://localhost:8000/health")
run("cd /opt/label_maps/deploy && docker compose ps")

c.close()
print('FIX_REGISTRY_DONE')
