#!/bin/sh
# 경로: docker/postgres/backup.sh
# 수정: 2026-03-16 01:13
# - postgres-backup 컨테이너에서 실행되는 pg_dump 스크립트
# - backup_log 테이블에 실행 결과 기록

DATE=$(date +%Y-%m-%d)
TS=$(date +%Y-%m-%dT%H:%M:%S)
FILE="$BACKUP_DIR/${DATE}_talk.sql.gz"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"

echo "[$TS] 백업 시작: $FILE"

# backup_log: running INSERT
LOG_ID=$(psql -t -A -c "
  INSERT INTO backup_log (status, file_name, message, created_at)
  VALUES ('running', '${DATE}_talk.sql.gz', '백업 진행 중', NOW())
  RETURNING id;
" 2>/dev/null | tr -d '[:space:]')

mkdir -p "$BACKUP_DIR"

if pg_dump --no-password -Fp "$PGDATABASE" 2>/tmp/pg_err | gzip > "$FILE"; then
  SIZE=$(stat -c%s "$FILE" 2>/dev/null || echo 0)
  KB=$(( SIZE / 1024 ))
  echo "[$TS] 백업 완료: ${SIZE} bytes (${KB}KB)"

  psql -c "
    UPDATE backup_log
    SET status='ok', file_size=$SIZE,
        message='완료 (${KB}KB)',
        created_at=NOW()
    WHERE id='$LOG_ID';
  " 2>/dev/null
else
  ERR=$(cat /tmp/pg_err | head -3 | tr '\n' ' ')
  echo "[$TS] 백업 실패: $ERR"
  rm -f "$FILE"

  psql -c "
    UPDATE backup_log
    SET status='error', message='$ERR', created_at=NOW()
    WHERE id='$LOG_ID';
  " 2>/dev/null
fi

# 보관 기간 초과 파일 삭제
find "$BACKUP_DIR" -name '*_talk.sql.gz' -mtime +"$KEEP_DAYS" -delete 2>/dev/null
echo "[$TS] 오래된 백업 정리 완료 (${KEEP_DAYS}일 초과 삭제)"