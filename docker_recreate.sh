#!/bin/bash
# =============================================================
#  docker_recreate.sh — talk-docker 전체 재빌드 + 재시작
#  (client/server 코드 반영 + 전 서비스 재기동)
# =============================================================
set -e

PROJECT_DIR="/data1/talk-docker"
DOCKER_DIR="$PROJECT_DIR/docker"
COMPOSE="docker compose"
COMPOSE_FILE="$DOCKER_DIR/docker-compose.yml"

echo "======================================================"
echo "  talk-docker 전체 재시작 $(date '+%Y-%m-%d %H:%M:%S')"
echo "======================================================"

# ── [1/5] 전체 컨테이너 중지 ─────────────────────────────
echo "[1/5] 전체 컨테이너 중지..."
cd "$DOCKER_DIR"
$COMPOSE -f "$COMPOSE_FILE" down

# ── [2/5] 디스크 정리 (이미지/빌드캐시만 — DB·pgAdmin 볼륨 보존) ──
#   주의: --volumes 는 talk_pgadmin 등 named volume 을 삭제하므로 사용하지 않음.
#         (DB 데이터 pgdata 는 /data1/.../data 바인드마운트라 어차피 안전)
echo "[2/5] 미사용 이미지/빌드캐시 정리 (볼륨 보존)..."
docker image prune -af 2>/dev/null || true
docker builder prune -af 2>/dev/null || true

# ── [3/5] React 클라이언트 빌드 (호스트 Vite) ────────────
echo "[3/5] React 클라이언트 빌드..."
cd "$PROJECT_DIR/client"
rm -rf dist node_modules/.vite
npm run build

JS_FILE=$(ls dist/assets/index-*.js 2>/dev/null | head -1)
echo "  → 빌드 완료: $JS_FILE"

# ── [4/5] client + server 이미지 재빌드 ──────────────────
#   server.js(NEWSERVER.js) 변경분이 반영되려면 talk-server 빌드 컨텍스트(..=$PROJECT_DIR)의
#   서버 소스 위치에 먼저 복사돼 있어야 합니다.
echo "[4/5] talk-client / talk-server 이미지 재빌드..."
cd "$DOCKER_DIR"
$COMPOSE -f "$COMPOSE_FILE" build --no-cache talk-client talk-server

# ── [5/5] 전체 서비스 강제 재기동 (--force-recreate) ─────
#   db / pgadmin / livekit / redis / egress / erp-sync / backup / log-collector 포함
#   전 서비스를 강제 재생성 → livekit.yaml(redis) 등 설정 변경분까지 확실히 반영.
echo "[5/5] 전체 서비스 강제 재기동(--force-recreate)..."
$COMPOSE -f "$COMPOSE_FILE" up -d --force-recreate

# ── 검증 ─────────────────────────────────────────────────
echo ""
echo "클라이언트 내부 JS 파일:"
docker exec talk-client ls /usr/share/nginx/html/assets/ 2>/dev/null | grep "index-" || true

echo ""
echo "talk-server 기동 로그(최근 5줄):"
docker logs --tail 5 talk-server 2>/dev/null || true

echo ""
echo "======================================================"
echo "  완료 $(date '+%Y-%m-%d %H:%M:%S')"
echo "======================================================"

$COMPOSE -f "$COMPOSE_FILE" ps
