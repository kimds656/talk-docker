#!/bin/bash
# ==============================================================================
#  Docker 디렉터리 일괄 압축 백업
#    사용법 : ./backup_docker.sh [출력디렉터리]
#    예     : ./backup_docker.sh /data2/backup
#
#  결과물 : <출력디렉터리>/<폴더명>_YYYYMMDDHHMM.tar.gz
#            예) portal-docker_202607211530.tar.gz
#
#  [주의] 컨테이너 실행 중에도 동작하지만, DB 데이터 디렉터리는 압축 중
#         파일이 바뀌어 '복원 시 손상' 위험이 있다. 정합성이 중요하면
#         해당 스택을 내리거나 DB 덤프를 따로 받는 편이 안전하다.
# ==============================================================================
set -uo pipefail

# ── 대상 ──────────────────────────────────────────────────────
TARGETS=(
  /data1/portal-docker
  /data1/talk-docker
  /data1/proxy-docker
  /data2/record-docker
  /data2/rms-docker
)

# ── 설정 ──────────────────────────────────────────────────────
DEST="${1:-/data2/backup}"
STAMP="$(date +%Y%m%d%H%M)"          # 년월일시분
LOG="${DEST}/backup_${STAMP}.log"

# 압축에서 제외할 패턴 (용량만 차지하고 복원에 불필요)
EXCLUDES=(
  --exclude='*/logs/*'
  --exclude='*/log/*'
  --exclude='*.log'
  --exclude='*/node_modules'
  --exclude='*/.git'
  --exclude='*/tmp/*'
)

# ── 준비 ──────────────────────────────────────────────────────
mkdir -p "$DEST" || { echo "출력 디렉터리 생성 실패: $DEST"; exit 1; }

# 화면과 로그에 동시 기록
exec > >(tee -a "$LOG") 2>&1

echo "=============================================================="
echo " Docker 디렉터리 백업"
echo " 시작   : $(date '+%Y-%m-%d %H:%M:%S')"
echo " 출력   : $DEST"
echo " 로그   : $LOG"
echo "=============================================================="
echo

# 여유 공간 경고 (대상 총량의 절반을 최소 기준으로 본다)
NEED_KB=0
for d in "${TARGETS[@]}"; do
  [ -d "$d" ] && NEED_KB=$(( NEED_KB + $(du -sk "$d" 2>/dev/null | awk '{print $1}') ))
done
FREE_KB=$(df -Pk "$DEST" | awk 'NR==2{print $4}')
printf " 대상 총량 : %s / 여유 공간 : %s\n\n" \
       "$(numfmt --to=iec --from-unit=1024 $NEED_KB)" \
       "$(numfmt --to=iec --from-unit=1024 $FREE_KB)"
if [ "$FREE_KB" -lt $(( NEED_KB / 2 )) ]; then
  echo " [경고] 여유 공간이 부족할 수 있습니다. 계속하려면 Enter, 중단은 Ctrl+C"
  read -r _
fi

OK=0; FAIL=0
START_ALL=$(date +%s)

# ── 압축 ──────────────────────────────────────────────────────
for SRC in "${TARGETS[@]}"; do
  NAME="$(basename "$SRC")"
  OUT="${DEST}/${NAME}_${STAMP}.tar.gz"

  if [ ! -d "$SRC" ]; then
    printf " [건너뜀] %-16s 디렉터리 없음\n" "$NAME"
    FAIL=$((FAIL+1)); continue
  fi

  printf " [진행]   %-16s → %s\n" "$NAME" "$(basename "$OUT")"
  T0=$(date +%s)

  # -C 로 상위에서 묶어 절대경로를 넣지 않는다(복원 위치 자유).
  # 실행 중 변경되는 파일은 경고만 내고 계속(exit 1 은 정상 취급).
  tar --warning=no-file-changed --warning=no-file-removed \
      "${EXCLUDES[@]}" \
      -czf "$OUT" -C "$(dirname "$SRC")" "$NAME"
  RC=$?
  T1=$(date +%s)

  if [ $RC -eq 0 ] || [ $RC -eq 1 ]; then
    SZ=$(du -h "$OUT" | awk '{print $1}')
    printf "          완료 · 크기 %-8s 소요 %ds%s\n" \
           "$SZ" "$((T1-T0))" "$([ $RC -eq 1 ] && echo '  (일부 파일 변경됨 — 정상)')"
    OK=$((OK+1))
  else
    printf "          실패 (tar 종료코드 %d)\n" "$RC"
    rm -f "$OUT"
    FAIL=$((FAIL+1))
  fi
done

END_ALL=$(date +%s)

# ── 결과 ──────────────────────────────────────────────────────
echo
echo "--------------------------------------------------------------"
printf " 성공 %d건 / 실패 %d건 · 총 소요 %d초\n" "$OK" "$FAIL" "$((END_ALL-START_ALL))"
echo "--------------------------------------------------------------"
ls -lh "$DEST"/*_"${STAMP}".tar.gz 2>/dev/null | awk '{printf "  %-10s %s\n", $5, $9}'
echo
echo " 종료 : $(date '+%Y-%m-%d %H:%M:%S')"

[ "$FAIL" -eq 0 ] || exit 1
