"""把本地 deploy 配置推到天翼云并部署非标端口 HTTPS（自签占位阶段）。

做了什么：
1. 上传 docker-compose.yml / nginx conf / 证书脚本
2. 生成自签证书占位（让 nginx 能在正式证书签发前先起 18443）
3. docker compose up -d 重建
4. nginx -t 校验 + 主机内验证 18080(HTTP) 与 18443(HTTPS)

注意：18080 在过渡期仍提供完整服务，不会因 18443 未放行而断服。
"""
import os
import sys
import time

import paramiko

HOST = "14.116.152.222"
KEY = "C:/Users/Administrator/.ssh/tianyi_cloud"
LOCAL = "C:/Users/Administrator/label_maps"
REMOTE = "/opt/label_maps"

UPLOADS = [
    ("deploy/docker-compose.yml", "deploy/docker-compose.yml"),
    ("deploy/nginx/conf.d/app.conf", "deploy/nginx/conf.d/app.conf"),
    ("deploy/nginx/conf.d/common-proxy.inc", "deploy/nginx/conf.d/common-proxy.inc"),
    ("deploy/scripts/gen_selfsigned.sh", "deploy/scripts/gen_selfsigned.sh"),
    ("deploy/scripts/issue_cert_duckdns.sh", "deploy/scripts/issue_cert_duckdns.sh"),
]


def connect(retries=5):
    last = None
    for i in range(retries):
        try:
            c = paramiko.SSHClient()
            c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
            c.connect(
                hostname=HOST, port=22, username="root", key_filename=KEY,
                timeout=15, auth_timeout=15, banner_timeout=20,
            )
            print(f"[SSH] connected (try {i + 1})")
            return c
        except Exception as ex:  # noqa: BLE001
            last = ex
            print(f"[SSH] retry {i + 1}: {type(ex).__name__}")
            time.sleep(3)
    raise SystemExit(f"SSH 连接失败，未做任何修改: {last}")


def main():
    c = connect()

    def run(cmd, t=300, quiet=False):
        _, o, e = c.exec_command(cmd, timeout=t)
        try:
            out = o.read().decode(errors="replace").strip()
        except Exception:  # noqa: BLE001
            out = "(read-timeout)"
        try:
            err = e.read().decode(errors="replace").strip()
        except Exception:  # noqa: BLE001
            err = ""
        rc = o.channel.recv_exit_status()
        if not quiet:
            print(f">>> {cmd}")
            if out:
                print(out)
            if err:
                print("[ERR]", err[:600])
            print(f"[rc={rc}]")
        return rc, out, err

    # 1) 上传
    sftp = c.open_sftp()
    run(f"mkdir -p {REMOTE}/deploy/nginx/ssl {REMOTE}/deploy/scripts", quiet=True)
    for src, dst in UPLOADS:
        local_path = os.path.join(LOCAL, src)
        remote_path = f"{REMOTE}/{dst}"
        if not os.path.exists(local_path):
            raise SystemExit(f"本地文件缺失: {local_path}")
        sftp.put(local_path, remote_path)
        print(f"[UPLOAD] {src} -> {remote_path}")
    sftp.close()

    # 2) 自签证书占位
    run(f"chmod +x {REMOTE}/deploy/scripts/*.sh")
    run(f"cd {REMOTE}/deploy && ./scripts/gen_selfsigned.sh localhost")
    run(f"ls -l {REMOTE}/deploy/nginx/ssl")

    # 3) 重建
    run(f"cd {REMOTE}/deploy && docker compose up -d --remove-orphans", t=420)
    time.sleep(5)

    # 4) 校验
    run("docker ps --filter name=label_maps_nginx --format '{{.Names}} {{.Status}} {{.Ports}}'")
    run("docker exec label_maps_nginx nginx -t")
    run("ss -tlnp | grep -E ':(80|18080|18443) ' || echo none")

    print("\n=== 主机内验证 ===")
    run("curl -s -o /dev/null -m 8 -w 'HTTP_18080=%{http_code}\\n' http://127.0.0.1:18080/")
    run("curl -s -k -o /dev/null -m 8 -w 'HTTPS_18443=%{http_code}\\n' https://127.0.0.1:18443/")
    run("curl -s -m 8 http://127.0.0.1:18080/auth/dev/login | head -c 80")
    run("curl -s -k -m 8 https://127.0.0.1:18443/auth/dev/login | head -c 80")

    c.close()
    print("\n[DONE]")


if __name__ == "__main__":
    sys.exit(main())
