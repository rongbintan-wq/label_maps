#!/usr/bin/env bash
# 生成自签证书占位，让 nginx 能在正式证书签发前正常启动 18443。
# 用法：./gen_selfsigned.sh [CN域名]
#   不带参数时 CN=localhost（仅用于验证端口/链路，浏览器会告警）
# 正式证书由 issue_cert_duckdns.sh 签发后覆盖这两个文件。
set -euo pipefail

CN="${1:-localhost}"
SSL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/nginx/ssl"

mkdir -p "$SSL_DIR"

openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout "$SSL_DIR/key.pem" \
  -out    "$SSL_DIR/fullchain.pem" \
  -subj   "/CN=${CN}" \
  -addext "subjectAltName=DNS:${CN}" 2>/dev/null || \
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout "$SSL_DIR/key.pem" \
  -out    "$SSL_DIR/fullchain.pem" \
  -subj   "/CN=${CN}"

chmod 600 "$SSL_DIR/key.pem"
echo "self-signed cert written to $SSL_DIR (CN=$CN)"
