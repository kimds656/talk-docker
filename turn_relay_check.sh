#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════
#  coturn relay 포트(60000-61000) 사용/도달 진단
#  실행 위치: coturn 호스트(172.20.200.140, network_mode:host)
#  사용법:    sudo bash turn_relay_check.sh
# ════════════════════════════════════════════════════════════════
PUB_IP="183.96.184.1"
INT_IP="172.20.200.140"
MIN=60000; MAX=61000
TURN_PORT=3478; TLS_PORT=5349
USER="assetTalk"; CRED="assetTurn2026!"
REALM="talk.k-fs.co.kr"

line(){ echo "─────────────────────────────────────────────"; }

echo "###### coturn relay 진단 시작 ######"; date; line

# 1) coturn 프로세스/리슨 포트 확인
echo "[1] coturn 리슨 포트 (3478/5349)"
ss -lunp 2>/dev/null | grep -E ":$TURN_PORT\b" || echo "  ❌ UDP $TURN_PORT 리슨 없음"
ss -ltnp 2>/dev/null | grep -E ":$TLS_PORT\b"  || echo "  ❌ TCP $TLS_PORT 리슨 없음"
line

# 2) relay 범위에서 '현재 사용 중'인 UDP 포트 (통화 중이면 보임)
echo "[2] relay 범위($MIN-$MAX)에서 현재 열린 UDP 소켓 (통화 중일 때 확인)"
ss -lunp 2>/dev/null | awk -v a=$MIN -v b=$MAX -F'[: ]+' '
  /turnserver|UNCONN/ {
    for(i=1;i<=NF;i++){ p=$i+0; if(p>=a && p<=b){ print "  사용중 UDP 포트:", p; found=1 } }
  }
  END{ if(!found) print "  (현재 relay 범위에 열린 포트 없음 — 통화 중이 아니거나 relay 미사용)" }'
line

# 3) 방화벽(로컬 iptables/nftables)에서 relay 범위 차단 여부
echo "[3] 로컬 방화벽 relay 범위 룰 (있으면 표시)"
{ iptables -L -n 2>/dev/null; nft list ruleset 2>/dev/null; } | grep -E "$MIN|$MAX|60000|61000" || echo "  (로컬 방화벽에 relay 범위 명시 룰 없음 — 외부 경계 방화벽에서 처리될 가능성)"
line

# 4) coturn 로그에서 relay 할당/타임아웃 집계 (최근)
echo "[4] coturn 로그 relay 할당/타임아웃 통계 (docker logs 기준)"
if command -v docker >/dev/null; then
  CT=$(docker ps --format '{{.Names}}' | grep -i coturn | head -1)
  if [ -n "$CT" ]; then
    echo "  컨테이너: $CT"
    docker logs --since 30m "$CT" 2>&1 | grep -c "Local relay addr"   | xargs echo "  최근30분 relay 할당(Local relay addr) 건수:"
    docker logs --since 30m "$CT" 2>&1 | grep -c "allocation timeout"  | xargs echo "  최근30분 allocation timeout 건수:"
    echo "  최근 relay addr 샘플:"; docker logs --since 30m "$CT" 2>&1 | grep "Local relay addr" | tail -3 | sed 's/^/    /'
  else echo "  coturn 컨테이너 미발견"; fi
else echo "  docker 없음 — 로그 경로 직접 확인 필요"; fi
line
echo "###### 끝 ######"
