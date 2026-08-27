#!/bin/bash
# =================================================================
# gen-cert.sh — 자체서명 SSL 인증서 생성 스크립트
# 실행: bash gen-cert.sh
# 생성 위치: ~/asset-talk/docker/ssl/
# =================================================================

SERVER_IP="172.20.200.140"
SERVER_DOMAIN="talk.k-fs.co.kr" 
SSL_DIR="$HOME/asset-talk/docker/ssl"

echo "▶ SSL 인증서 생성 시작..."
mkdir -p "$SSL_DIR"

openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
  -keyout "$SSL_DIR/server.key" \
  -out    "$SSL_DIR/server.crt" \
  -subj "/C=KR/ST=Seoul/O=talk/CN=$SERVER_IP" \
  -addext "subjectAltName=IP:$SERVER_IP"

echo ""
echo "✅ 인증서 생성 완료"
echo "   위치: $SSL_DIR/"
ls -la "$SSL_DIR/"
echo ""
echo "▶ 다음 단계:"
echo "   1. docker compose 파일 교체"
echo "   2. livekit 폴더 생성: mkdir -p ~/asset-talk/docker/livekit"
echo "   3. docker compose build --no-cache talk-client"
echo "   4. docker compose up -d"
echo "   5. 브라우저에서 https://172.20.200.231 접속"
echo "      → '고급' → '계속 진행' 클릭 (자체서명 경고 무시)"