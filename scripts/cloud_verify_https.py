"""天翼云 label_maps 域名 + 非标端口 HTTPS 只读体检（不做任何修改）。

用途：
1. 云主机侧：DNS / 证书 / acme.sh / systemd 续期定时器 / 容器 / 端口 / 本机反代
2. 本地外网侧：走公网 18443，SNI + 严格证书校验，验证 SPA / 登录 / API / HSTS
3. 附带检查 18080 HTTP 过渡入口是否仍可用

只读保证：全部命令为 cat/grep/stat/systemctl show/curl -o /dev/null 等查询，
不上传文件、不重启服务、不调用 DuckDNS 更新 API、不打印任何 token。
"""
from __future__ import annotations

import http.client
import json
import socket
import ssl
import sys

import paramiko

HOST = "14.116.152.222"
KEY = "C:/Users/Administrator/.ssh/tianyi_cloud"
DOMAIN = "wenterer.duckdns.org"
HTTPS_PORT = 18443
HTTP_PORT = 18080

REMOTE_CHECKS = r"""
echo "=== [1] TIME/HOST ==="
date '+%F %T %Z'; hostname
echo "=== [2] DNS via 8.8.8.8 ==="
command -v dig >/dev/null && dig +short wenterer.duckdns.org @8.8.8.8 || echo "(dig unavailable)"
echo "--- DNS via local resolver ---"
getent ahostsv4 wenterer.duckdns.org | head -3 || true
echo "=== [3] CERT ==="
openssl x509 -in /opt/label_maps/deploy/nginx/ssl/fullchain.pem -noout -subject -issuer -dates 2>&1
openssl x509 -in /opt/label_maps/deploy/nginx/ssl/fullchain.pem -noout -ext subjectAltName 2>&1 | tail -2
echo "=== [4] ACME CERT LIST ==="
/root/.acme.sh/acme.sh --list 2>&1 | head -12
echo "=== [5] RENEW TIMER ==="
systemctl is-enabled acme-renew.timer 2>&1; systemctl is-active acme-renew.timer 2>&1
systemctl list-timers acme-renew.timer --no-pager 2>&1 | head -4
echo "=== [6] RENEW SERVICE LAST RESULT ==="
systemctl show acme-renew.service -p Result -p ExecMainStatus -p ExecMainStartTimestamp --no-pager 2>&1
echo "=== [7] RENEW UNIT (safe fields) ==="
grep -E '^(Description|ExecStart|EnvironmentFile|WorkingDirectory)=' /etc/systemd/system/acme-renew.service 2>&1
echo "=== [8] OTHER DUCKDNS SCHEDULES (file names only) ==="
grep -rl -i duckdns /etc/cron.d /etc/cron.daily /etc/systemd/system /var/spool/cron 2>/dev/null | head -20 || true
echo "=== [9] SECRET FILE PERMS ==="
stat -c '%a %U %n' /root/.duckdns_env /opt/label_maps/.env 2>&1
echo "=== [10] COMPOSE PS ==="
docker compose -f /opt/label_maps/deploy/docker-compose.yml ps --format '{{.Name}} | {{.Status}} | {{.Ports}}' 2>&1
echo "=== [11] LISTEN PORTS ==="
ss -lntp 2>/dev/null | grep -E ':(18080|18443|5432|8000)\b' || true
echo "=== [12] LOCAL PROXY (host loopback) ==="
curl -sS -o /dev/null -w 'HTTPS_18443 code=%{http_code} verify=%{ssl_verify_result}\n' \
  --resolve wenterer.duckdns.org:18443:127.0.0.1 https://wenterer.duckdns.org:18443/ 2>&1
curl -sS -o /dev/null -w 'HTTP_18080  code=%{http_code} (期望 301)\n' http://127.0.0.1:18080/ 2>&1
echo "=== REMOTE_CHECKS_DONE ==="
"""


def remote_checks() -> int:
    print("=" * 72)
    print("A. 云主机侧只读体检  14.116.152.222")
    print("=" * 72)
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(hostname=HOST, port=22, username="root",
              key_filename=KEY, timeout=20, auth_timeout=20, banner_timeout=25)
    try:
        _, out, err = c.exec_command("bash -s", timeout=180)
        out.channel.sendall(REMOTE_CHECKS.encode())
        out.channel.shutdown_write()
        text = out.read().decode(errors="replace")
        rc = out.channel.recv_exit_status()
        errtext = err.read().decode(errors="replace")
        print(text.rstrip())
        if errtext.strip():
            print("[stderr]", errtext.rstrip()[-600:])
        print(f"[remote rc={rc}]")
        return rc
    finally:
        c.close()


def req(host: str, port: int, method: str, path: str,
        headers: dict | None = None, body: bytes | None = None,
        use_tls: bool = False, timeout: int = 15) -> tuple[int, dict, bytes]:
    """走公网 IP 建连，TLS 时强制 SNI + 严格证书校验。"""
    if use_tls:
        ctx = ssl.create_default_context()
        ctx.check_hostname = True
        ctx.verify_mode = ssl.CERT_REQUIRED
        raw = socket.create_connection((host, port), timeout=timeout)
        sock = ctx.wrap_socket(raw, server_hostname=DOMAIN)
    else:
        sock = socket.create_connection((host, port), timeout=timeout)
    with sock:
        conn = http.client.HTTPConnection(host, port, timeout=timeout)
        conn.sock = sock
        conn.request(method, path, body=body, headers=headers or {})
        r = conn.getresponse()
        data = r.read()
        # 统一小写：uvicorn / nginx 返回的头名常为全小写，
        # 直接 dict(getheaders()) 后用驼峰 key 查询会误判为「头缺失」。
        hdrs = {k.lower(): v for k, v in r.getheaders()}
        code = r.status
        conn.close()
    return code, hdrs, data


def external_checks() -> list[tuple[str, bool, str]]:
    print()
    print("=" * 72)
    print(f"B. 本地公网严格校验  https://{DOMAIN}:{HTTPS_PORT}")
    print("=" * 72)
    results: list[tuple[str, bool, str]] = []

    # DNS 观察（本机 resolver 可能有旧缓存，仅记录不作为失败条件）
    try:
        ips = sorted({i[4][0] for i in socket.getaddrinfo(DOMAIN, HTTPS_PORT,
                                                          proto=socket.IPPROTO_TCP)})
        print(f"[DNS ] 本机解析 {DOMAIN} -> {', '.join(ips)}")
        results.append(("DNS 指向公网 IP", HOST in ips,
                        f"{', '.join(ips)}（缓存旧记录不影响按 IP 直连校验）"))
    except Exception as ex:  # noqa: BLE001
        results.append(("DNS 解析", False, str(ex)))

    # TLS 证书
    try:
        ctx = ssl.create_default_context()
        with socket.create_connection((HOST, HTTPS_PORT), timeout=15) as raw:
            with ctx.wrap_socket(raw, server_hostname=DOMAIN) as s:
                cert = s.getpeercert()
                subject = dict(x[0] for x in cert["subject"])
                issuer = dict(x[0] for x in cert["issuer"])
                san = [v for k, v in cert.get("subjectAltName", ()) if k == "DNS"]
                ver = s.version()
        cn = subject.get("commonName", "")
        detail = f"CN={cn} issuer={issuer.get('organizationName')} 到期={cert['notAfter']} {ver} SAN={san}"
        results.append(("TLS 严格校验 + 域名匹配", cn == DOMAIN, detail))
    except Exception as ex:  # noqa: BLE001
        results.append(("TLS 严格校验", False, f"{type(ex).__name__}: {ex}"))

    # SPA
    try:
        code, hdrs, data = req(HOST, HTTPS_PORT, "GET", "/", use_tls=True)
        title = "路线备注" in data.decode(errors="replace")
        results.append(("SPA 首页 200 + 标题", code == 200 and title,
                        f"code={code} bytes={len(data)}"))
        results.append(("HSTS 响应头", "max-age" in hdrs.get("strict-transport-security", ""),
                        hdrs.get("strict-transport-security", "(missing)")))
    except Exception as ex:  # noqa: BLE001
        results.append(("SPA 首页", False, str(ex)))

    # dev login + API
    token = ""
    try:
        code, _, data = req(HOST, HTTPS_PORT, "GET", "/auth/dev/login", use_tls=True)
        payload = json.loads(data)
        token = payload.get("access_token", "")
        results.append(("开发登录 JWT", code == 200 and len(token) > 50,
                        f"code={code} token_len={len(token)}"))
    except Exception as ex:  # noqa: BLE001
        results.append(("开发登录 JWT", False, str(ex)))
    try:
        code, _, data = req(HOST, HTTPS_PORT, "GET", "/api/items", use_tls=True,
                            headers={"Authorization": f"Bearer {token}"})
        results.append(("鉴权 API /api/items", code == 200,
                        f"code={code} body={data[:80]!r}"))
    except Exception as ex:  # noqa: BLE001
        results.append(("鉴权 API", False, str(ex)))

    # CORS
    try:
        code, hdrs, _ = req(HOST, HTTPS_PORT, "OPTIONS", "/api/items", use_tls=True,
                            headers={"Origin": f"https://{DOMAIN}:{HTTPS_PORT}",
                                     "Access-Control-Request-Method": "GET"})
        acao = hdrs.get("access-control-allow-origin", "")
        expected = f"https://{DOMAIN}:{HTTPS_PORT}"
        results.append(("CORS 白名单", code == 200 and acao == expected,
                        f"code={code} ACAO={acao or '(missing)'} 期望={expected}"))
    except Exception as ex:  # noqa: BLE001
        results.append(("CORS", False, str(ex)))

    # HTTP 18080 已切换为强制 301 跳转（不再提供明文服务）
    try:
        code, hdrs, _ = req(HOST, HTTP_PORT, "GET", "/", timeout=10)
        loc = hdrs.get("location", "")
        expected = f"https://{DOMAIN}:{HTTPS_PORT}/"
        results.append(("HTTP→HTTPS 301 强制跳转", code == 301 and loc == expected,
                        f"code={code} Location={loc or '(missing)'} 期望={expected}"))
    except Exception as ex:  # noqa: BLE001
        results.append(("HTTP→HTTPS 301", False, str(ex)))

    return results


def main() -> int:
    remote_checks()
    results = external_checks()
    print()
    print("-" * 72)
    print(f"{'检查项':<28} {'结果':<6} 说明")
    print("-" * 72)
    for name, ok, detail in results:
        print(f"{name:<28} {'PASS' if ok else 'FAIL':<6} {detail}")
    passed = sum(1 for _, ok, _ in results if ok)
    print("-" * 72)
    print(f"公网校验：{passed}/{len(results)} PASS")
    # DNS 缓存项允许为 FAIL（仅观察），其余必须全绿
    hard = [r for r in results if not r[0].startswith("DNS")]
    return 0 if all(ok for _, ok, _ in hard) else 1


if __name__ == "__main__":
    sys.exit(main())
