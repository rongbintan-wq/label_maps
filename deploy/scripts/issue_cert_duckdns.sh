#!/usr/bin/env bash
# 用 acme.sh + DuckDNS 走 Let's Encrypt **DNS-01** 签发证书。
#
# 为什么用 DNS-01：大陆云主机 80/443 入站被平台边界管控，HTTP-01 无法完成校验；
# DNS-01 只需写 TXT 记录，与 80/443 无关，且支持自动续期。
#
# 用法：
#   export DuckDNS_Token="<your-duckdns-token>"
#   ./issue_cert_duckdns.sh labelmaps.duckdns.org
#
# 首次运行会安装 acme.sh 到 ~/.acme.sh 并注册 Let's Encrypt 账户。
# 续期由 acme.sh 自动写入 crontab（每天检查，到期前 30 天自动续）。
set -euo pipefail

DOMAIN="${1:?用法: $0 <sub>.duckdns.org}"
: "${DuckDNS_Token:?请先 export DuckDNS_Token=<你的 DuckDNS token>}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SSL_DIR="$(cd "$SCRIPT_DIR/.." && pwd)/nginx/ssl"
ACME="$HOME/.acme.sh/acme.sh"
NGINX_CONTAINER="${NGINX_CONTAINER:-label_maps_nginx}"

# 1) 安装 acme.sh（幂等）
if [ ! -x "$ACME" ]; then
  echo "==> 安装 acme.sh"
  curl -sS https://get.acme.sh | sh -s email="${ACME_EMAIL:-acme@duckdns.org}" >/dev/null
else
  echo "==> acme.sh 已存在：$("$ACME" --version | head -1)"
fi

# 2) 走 Let's Encrypt 正式环境签发（DNS-01）
echo "==> 申请证书：$DOMAIN（DNS-01 / DuckDNS）"
"$ACME" --issue --dns dns_duckdns -d "$DOMAIN" --server letsencrypt

# 3) 安装证书到 nginx 挂载目录，并配置续期后自动 reload
mkdir -p "$SSL_DIR"
echo "==> 安装证书到 $SSL_DIR"
"$ACME" --install-cert -d "$DOMAIN" \
  --key-file       "$SSL_DIR/key.pem" \
  --fullchain-file "$SSL_DIR/fullchain.pem" \
  --reloadcmd      "docker exec ${NGINX_CONTAINER} nginx -s reload || true"

# 4) 校验
echo "==> 证书信息"
openssl x509 -in "$SSL_DIR/fullchain.pem" -noout -subject -issuer -dates

echo
echo "完成。续期任务：crontab -l | grep acme"
