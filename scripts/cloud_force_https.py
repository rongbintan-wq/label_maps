"""把天翼云 18080(HTTP) 从「完整服务」切换为「301 强制跳 HTTPS」。

改动范围（保持现场）：
  - 只覆盖 /opt/label_maps/deploy/nginx/conf.d/app.conf
  - 不改 .env / 证书 / docker-compose.yml / 续期定时器 / 业务代码
  - 不做 git add/commit/push

安全措施：
  - 覆盖前 cp -p 备份为 app.conf.bak-<时间戳>（非 .conf 后缀，不会被 nginx include）
  - 上传后先 `nginx -t`，失败自动回滚备份并 reload，绝不留下半坏配置
  - 只 reload nginx，不重建/重启任何容器

用法：
  python scripts/cloud_force_https.py            # dry-run，只打印将做的事
  python scripts/cloud_force_https.py --apply    # 实际执行
"""
from __future__ import annotations

import sys
import time
from datetime import datetime

import paramiko

HOST = "14.116.152.222"
KEY = "C:/Users/Administrator/.ssh/tianyi_cloud"
LOCAL_CONF = "C:/Users/Administrator/label_maps/deploy/nginx/conf.d/app.conf"
REMOTE_DIR = "/opt/label_maps/deploy/nginx/conf.d"
REMOTE_CONF = f"{REMOTE_DIR}/app.conf"
COMPOSE = "docker compose -f /opt/label_maps/deploy/docker-compose.yml"


def run(c, cmd: str, timeout: int = 120, quiet: bool = False):
    _, o, e = c.exec_command(cmd, timeout=timeout)
    out = o.read().decode(errors="replace").strip()
    err = e.read().decode(errors="replace").strip()
    rc = o.channel.recv_exit_status()
    if not quiet:
        print(f">>> {cmd}")
        if out:
            print(out)
        if err:
            print("[stderr]", err[-800:])
        print(f"[rc={rc}]")
    return rc, out, err


def main(apply: bool) -> int:
    print(f"模式: {'APPLY（实际执行）' if apply else 'DRY-RUN（不改动）'}")
    with open(LOCAL_CONF, "rb") as f:
        new_bytes = f.read()
    print(f"本地配置: {LOCAL_CONF} ({len(new_bytes)} bytes)")
    if b"return 301 https://wenterer.duckdns.org:18443$request_uri;" not in new_bytes:
        print("[ABORT] 本地配置缺少预期的 301 指令，拒绝上传")
        return 2

    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(hostname=HOST, port=22, username="root", key_filename=KEY,
              timeout=20, auth_timeout=20, banner_timeout=25)
    try:
        # 0) 幂等检查 + 现状记录
        rc, cur, _ = run(c, f"cat {REMOTE_CONF}", quiet=True)
        if rc != 0:
            print("[ABORT] 无法读取云上 app.conf")
            return 2
        if "return 301 https://wenterer.duckdns.org:18443" in cur:
            print("[SKIP] 云上已是强制 HTTPS 配置，无需重复执行")
            return 0
        if "include /etc/nginx/conf.d/common-proxy.inc;" not in cur:
            print("[ABORT] 云上配置结构与预期不符（未见过渡期 include），拒绝覆盖")
            return 2
        print("云上现状: 过渡期双入口（HTTP 提供完整服务），符合切换前提")

        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        backup = f"{REMOTE_DIR}/app.conf.bak-{stamp}"
        plan = [
            f"1. 备份   cp -p {REMOTE_CONF} {backup}",
            f"2. 上传   {LOCAL_CONF} -> {REMOTE_CONF}",
            f"3. 校验   {COMPOSE} exec -T nginx nginx -t",
            f"4. 生效   {COMPOSE} exec -T nginx nginx -s reload",
            "5. 验证   18080 返回 301 + Location；18443 仍 200",
            f"（失败自动回滚：cp -p {backup} {REMOTE_CONF} && reload）",
        ]
        print("\n将要执行：")
        for line in plan:
            print("  " + line)
        if not apply:
            print("\nDRY-RUN 结束，云上未做任何改动。加 --apply 执行。")
            return 0
        print()

        # 1) 备份
        rc, _, _ = run(c, f"cp -p {REMOTE_CONF} {backup} && ls -l {backup}")
        if rc != 0:
            print("[ABORT] 备份失败，未继续")
            return 2

        # 2) 上传
        sftp = c.open_sftp()
        with sftp.open(REMOTE_CONF, "wb") as f:
            f.write(new_bytes)
        sftp.close()
        print(f">>> 已上传 app.conf ({len(new_bytes)} bytes)")

        # 3) nginx -t（失败自动回滚）
        rc, out, err = run(c, f"{COMPOSE} exec -T nginx nginx -t")
        if rc != 0:
            print("[ROLLBACK] nginx -t 失败，恢复备份")
            run(c, f"cp -p {backup} {REMOTE_CONF}")
            run(c, f"{COMPOSE} exec -T nginx nginx -s reload")
            return 2

        # 4) reload
        rc, _, _ = run(c, f"{COMPOSE} exec -T nginx nginx -s reload")
        if rc != 0:
            print("[ROLLBACK] reload 失败，恢复备份")
            run(c, f"cp -p {backup} {REMOTE_CONF}")
            run(c, f"{COMPOSE} exec -T nginx nginx -s reload")
            return 2
        time.sleep(1)

        # 5) 验证
        print("\n===== 切换后验证 =====")
        checks = [
            ("HTTP / 期望 301",
             "curl -sS -o /dev/null -D - http://127.0.0.1:18080/ | head -6"),
            ("HTTP 深链+查询串 / 期望 Location 保留",
             "curl -sS -o /dev/null -D - 'http://127.0.0.1:18080/map/demo?a=1&b=2' | grep -iE '^(HTTP|location)'"),
            ("HTTP API / 期望 301（不再明文提供数据）",
             "curl -sS -o /dev/null -w 'code=%{http_code}\\n' http://127.0.0.1:18080/api/items"),
            ("HTTPS / 期望 200",
             "curl -sS -o /dev/null -w 'code=%{http_code}\\n' --resolve "
             "wenterer.duckdns.org:18443:127.0.0.1 https://wenterer.duckdns.org:18443/"),
            ("HTTPS API / 期望 200",
             "curl -sS -o /dev/null -w 'code=%{http_code}\\n' --resolve "
             "wenterer.duckdns.org:18443:127.0.0.1 https://wenterer.duckdns.org:18443/api/items"),
        ]
        for label, cmd in checks:
            print(f"\n--- {label} ---")
            rc, out, err = run(c, cmd, quiet=True)
            print(out or err or "(empty)")

        print(f"\n备份位置: {backup}")
        print("回滚命令: cp -p {bak} {conf} && {comp} exec -T nginx nginx -s reload".format(
            bak=backup, conf=REMOTE_CONF, comp=COMPOSE))
        print("FORCE_HTTPS_DONE")
        return 0
    finally:
        c.close()


if __name__ == "__main__":
    sys.exit(main(apply="--apply" in sys.argv))
