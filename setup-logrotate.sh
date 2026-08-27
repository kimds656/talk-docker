#!/bin/bash
# ═══════════════════════════════════════════════
#  talk 로그 설정 스크립트
#  sudo ./setup-logrotate.sh
# ═══════════════════════════════════════════════

LOG_DIR="/opt/talk/logs"
mkdir -p "$LOG_DIR"
chmod 755 "$LOG_DIR"

# ── 1. logrotate 설정 파일 생성 ──────────────────
cat > /etc/logrotate.d/talk << 'CONF'
/opt/talk/logs/server.log
/opt/talk/logs/client.log
/opt/talk/logs/erp-sync.log
/opt/talk/logs/postgres.log {
    daily
    rotate 90
    dateext
    dateformat .%Y%m%d
    extension .log
    compress
    delaycompress
    missingok
    notifempty
    create 0644 root root
    sharedscripts
    postrotate
        echo "[$(date '+%Y-%m-%d %H:%M:%S')] logrotate 완료" >> /opt/talk/logs/rotate.log
    endscript
}
CONF

echo "✓ logrotate 설정 완료: /etc/logrotate.d/talk"

# ── 2. 로그 수집 스크립트 생성 ───────────────────
cat > /opt/talk/collect-logs.sh << 'SCRIPT'
#!/bin/bash
# docker logs → 파일로 수집 (매분 또는 cron 실행)
LOG_DIR="/opt/talk/logs"
DATE=$(date +%Y%m%d)

declare -A CONTAINERS=(
  ["server"]="talk-server"
  ["client"]="talk-client"
  ["erp-sync"]="talk-erp-sync"
  ["postgres"]="talk-postgres"
)

for KEY in "${!CONTAINERS[@]}"; do
  CONTAINER="${CONTAINERS[$KEY]}"
  LOG_FILE="${LOG_DIR}/${KEY}.log"

  if docker ps --format '{{.Names}}' 2>/dev/null | grep -q "^${CONTAINER}$"; then
    # 마지막 수집 시점 이후 로그만 추가
    SINCE_FILE="${LOG_DIR}/.since_${KEY}"
    SINCE=$(cat "$SINCE_FILE" 2>/dev/null || echo "1970-01-01T00:00:00")
    NOW=$(date -u +%Y-%m-%dT%H:%M:%S)

    docker logs \
      --since="$SINCE" \
      --until="$NOW" \
      --timestamps \
      "$CONTAINER" >> "$LOG_FILE" 2>&1

    echo "$NOW" > "$SINCE_FILE"
  fi
done
SCRIPT

chmod +x /opt/talk/collect-logs.sh

# ── 3. cron 등록 ─────────────────────────────────
# 5분마다 로그 수집
(crontab -l 2>/dev/null | grep -v "collect-logs\|logrotate.*talk"; \
 echo "*/5 * * * * /opt/talk/collect-logs.sh >> /opt/talk/logs/collect.log 2>&1"; \
 echo "0 0 * * * /usr/sbin/logrotate /etc/logrotate.d/talk") | crontab -

echo "✓ cron 등록 완료 (5분마다 수집, 자정 로테이션)"
echo ""
echo "결과 예시:"
echo "  /opt/talk/logs/server.log          ← 오늘 로그"
echo "  /opt/talk/logs/server.20260315.log  ← 어제 로그"
echo "  /opt/talk/logs/client.log"
echo "  /opt/talk/logs/client.20260315.log"
echo ""
echo "즉시 테스트:"
echo "  sudo /opt/talk/collect-logs.sh"
echo "  sudo logrotate -f /etc/logrotate.d/talk"
