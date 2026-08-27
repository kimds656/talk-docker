#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════
#  운영 중 coturn 로그 — relay 포트(60000-61000) 실사용 / 끊김 실시간 관찰
#  실행: coturn 호스트(172.20.200.140)에서
#        sudo bash turn_log_live.sh           → 30분 요약
#        sudo bash turn_log_live.sh follow     → 실시간 tail
# ════════════════════════════════════════════════════════════════
CT=$(docker ps --format '{{.Names}}' | grep -i coturn | head -1)
[ -z "$CT" ] && { echo "coturn 컨테이너 미발견"; exit 1; }
echo "coturn 컨테이너: $CT"

if [ "$1" = "follow" ]; then
  echo "### 실시간 — relay 할당 / 끊김 / 외부 단말만 필터 ###"
  # Local relay addr = relay 포트 할당 / allocation timeout = 끊김 / 5-tuple = 외부 remote
  docker logs -f --tail 0 "$CT" 2>&1 | grep --line-buffered -E \
    "Local relay addr|allocation timeout|stale session|new, realm|peer .* (deleted|updated)|usage:.*username=<assetTalk>"
  exit 0
fi

SINCE="${1:-30m}"
echo "### 최근 $SINCE 요약 ###"; echo
echo "[1] relay 할당 건수 (Local relay addr) — 통화 시도 횟수와 비례"
docker logs --since "$SINCE" "$CT" 2>&1 | grep -c "Local relay addr" | xargs echo "  할당:"
echo
echo "[2] 끊김 사유별 집계"
docker logs --since "$SINCE" "$CT" 2>&1 | grep -oE "reason: [a-zA-Z0-9 ()/_-]+" | sort | uniq -c | sort -rn | sed 's/^/  /'
echo
echo "[3] 실제 사용된 relay 포트 분포 (60000-61000 안에 드는지 확인)"
docker logs --since "$SINCE" "$CT" 2>&1 | grep -oE "Local relay addr: 172\.20\.200\.140:[0-9]+" \
  | grep -oE "[0-9]+$" | sort -n | awk '{
    if($1>=60000 && $1<=61000) inrange++; else outrange[$1]++
    if(!min||$1<min)min=$1; if($1>max)max=$1; c++
  } END{
    print "  사용 포트 수:", c, " 범위 내(60000-61000):", inrange+0
    print "  관측 최소/최대:", min"/"max
    for(p in outrange) print "  ⚠️ 범위 밖 포트:", p
  }'
echo
echo "[4] 외부 단말(공인망) 세션 — remote 가 172.20.x 가 아닌 것 = 외부/핫스팟"
docker logs --since "$SINCE" "$CT" 2>&1 | grep -E "5-tuple|remote " \
  | grep -oE "remote [0-9.]+:[0-9]+" | grep -vE "remote 172\.(20|17)\." | sort | uniq -c | sort -rn | head -10 | sed 's/^/  /'
echo
echo "[5] allocation timeout 을 겪은 세션의 username (assetTalk = 통화)"
docker logs --since "$SINCE" "$CT" 2>&1 | grep "allocation timeout" | grep -oE "username=<[^>]*>" | sort | uniq -c | sed 's/^/  /'
echo
echo "### 끝 — 끊김(allocation timeout)이 많고 relay 포트가 60000-61000 안이면, 외부 방화벽 미개방이 유력 ###"
