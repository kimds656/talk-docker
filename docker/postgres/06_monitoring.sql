-- ================================================================
--  talk — 06_monitoring.sql
--  업무: 모니터링 / 운영 도구
--  포함: get_table_disk_stats(), get_total_db_size(), get_db_disk_stats()
--  의존: 없음 (독립 실행 가능)
--  서버: GET /api/admin/disk-stats 에서 호출
--  적용: psql 직접 실행 (서버 재시작 불필요)
--        docker exec -i talk-db psql -U postgres -d talk < 06_monitoring.sql
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  1. 테이블별 디스크 사용량
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION get_table_disk_stats(p_limit INT DEFAULT 20)
RETURNS TABLE (
  schema_name  TEXT,
  table_name   TEXT,
  total_bytes  BIGINT,
  table_bytes  BIGINT,
  index_bytes  BIGINT,
  toast_bytes  BIGINT,
  total_pretty TEXT,
  row_estimate BIGINT
) LANGUAGE sql STABLE AS $$
  SELECT
    n.nspname::TEXT,                                             -- schemaname 대신 n.nspname
    c.relname::TEXT,
    pg_total_relation_size(c.oid)                        AS total_bytes,
    pg_relation_size(c.oid)                              AS table_bytes,
    pg_indexes_size(c.oid)                               AS index_bytes,
    COALESCE(pg_total_relation_size(c.reltoastrelid), 0) AS toast_bytes,
    pg_size_pretty(pg_total_relation_size(c.oid))        AS total_pretty,
    c.reltuples::BIGINT                                  AS row_estimate
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r'
    AND n.nspname NOT IN ('pg_catalog','information_schema')
  ORDER BY pg_total_relation_size(c.oid) DESC
  LIMIT p_limit;
$$;

COMMENT ON FUNCTION get_table_disk_stats IS '테이블별 디스크 사용량 조회 (관리자 모니터링)';

-- ──────────────────────────────────────────────────────────────
--  2. DB 전체 크기
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION get_total_db_size()
RETURNS TABLE (
  total_bytes  BIGINT,
  total_pretty TEXT
) LANGUAGE sql STABLE AS $$
  SELECT
    pg_database_size(current_database())::BIGINT        AS total_bytes,
    pg_size_pretty(pg_database_size(current_database())) AS total_pretty;
$$;

COMMENT ON FUNCTION get_total_db_size IS 'DB 전체 크기 조회';

-- ──────────────────────────────────────────────────────────────
--  3. DB별 크기 목록
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION get_db_disk_stats()
RETURNS TABLE (
  db_name     TEXT,
  size_bytes  BIGINT,
  size_pretty TEXT
) LANGUAGE sql STABLE AS $$
  SELECT
    datname::TEXT                             AS db_name,
    pg_database_size(datname)::BIGINT         AS size_bytes,
    pg_size_pretty(pg_database_size(datname)) AS size_pretty
  FROM pg_database
  WHERE datistemplate = FALSE
  ORDER BY pg_database_size(datname) DESC;
$$;

COMMENT ON FUNCTION get_db_disk_stats IS 'DB 목록별 크기 조회';

-- 적용 확인
DO $$
BEGIN
  RAISE NOTICE '[monitoring] 함수 3개 준비 완료: get_table_disk_stats / get_total_db_size / get_db_disk_stats';
END $$;