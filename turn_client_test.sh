#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════
#  외부망(핫스팟/셀룰러) PC에서 TURN relay end-to-end 검증
#  필요: coturn-utils 설치  (Ubuntu: sudo apt install coturn-utils
#                            / mac: brew install coturn)
#  ※ 반드시 '사내망이 아닌' 외부 인터넷(핫스팟 테더링 PC 등)에서 실행
# ════════════════════════════════════════════════════════════════
HOST="talk.k-fs.co.kr"     # 외부에서 공인 IP(183.96.184.1)로 풀려야 정상
PUB="183.96.184.1"
USER="assetTalk"; CRED="assetTurn2026!"

echo "### TURN relay 외부 검증 ###"; date
echo "[0] DNS 확인 — 외부에서 어떤 IP로 풀리나 (공인 183.96.184.1 이어야 정상)"
( nslookup $HOST 2>/dev/null || host $HOST ) | grep -iE "address|adresse" 
echo "----"

echo "[1] STUN 도달 확인 (UDP 3478) — 공인 IP 후보 응답 오면 성공"
# -y: 간단 STUN, 결과에 'mapped' 주소(공인IP)가 보이면 3478/UDP 도달 OK
turnutils_stunclient -p 3478 $PUB 2>&1 | sed 's/^/   /'
echo "----"

echo "[2] TURN relay (UDP) 할당+데이터 전송 시험 — 핵심"
echo "    성공 시: 'allocate succeeded', 'relay addr', tt(전송) 통계가 찍힘"
echo "    실패 시: timeout / cannot allocate → relay UDP(60000-61000) 또는 3478 미개방"
turnutils_uclient -v -s -y -u "$USER" -w "$CRED" -p 3478 -n 10 $PUB 2>&1 | \
  grep -iE "allocate|relay addr|relayed|success|timeout|error|cannot|tt|round" | sed 's/^/   /'
echo "----"

echo "[3] TURN over TLS (TCP 5349) relay 시험 — UDP 막힌 망 폴백 검증"
turnutils_uclient -v -S -t -u "$USER" -w "$CRED" -p 5349 -n 10 $PUB 2>&1 | \
  grep -iE "allocate|relay addr|success|timeout|error|cannot|tt" | sed 's/^/   /'
echo "### 끝 ###"
