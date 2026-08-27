-- ================================================================
--  talk — 05_erp.sql
--  업무: ERP 연동 도메인
--  포함: erp_users, erp_sync_log, erp_sync_error_log, to_decrypts()
--  의존: 01_core.sql (tenants, users)
--  실행: 01_core.sql 이후 실행 (ERP 연동 사용 시에만 필요)
--
--  ──────────────────────────────────────────────────────────────
--  [v25 2026-04-30] ERP→users 매칭 정책
--  ──────────────────────────────────────────────────────────────
--  매칭 우선순위 (sync.js / server.js SSO 로그인 공통):
--    STEP 0  users.erp_emp_id  = $emp_id          ← 1순위 (가장 안정적)
--    STEP 1  users.id          = erp_users.user_id (보조 매핑)
--    STEP 2  LOWER(users.email)= LOWER($email)     (이메일 폴백)
--    STEP 3  LOWER(users.email)= LOWER($prevEmail) (이전 이메일 폴백)
--
--  STEP 0 가 1순위인 이유:
--    - 이메일이 변경(대소문자/도메인/완전 변경)되어도 emp_id 가 같으면 동일인
--    - erp_users.user_id 매핑이 끊어져도 users.erp_emp_id 가 살아있으면 매칭 성공
--
--  본 파일의 erp_users 테이블은 ERP 원본 데이터 보관 + 보조 매핑 역할:
--    - emp_id: ERP 전역 고유 키 (PK)
--    - user_id: talk users.id 매핑 (STEP 1 폴백 + 동기화 통계)
--    - email_addr: 이전 동기화 시점의 이메일 (STEP 3 prevEmail 추적용)
--  ================================================================

-- ──────────────────────────────────────────────────────────────
--  1. erp_users — ERP 원본 데이터 + talk users 보조 매핑
--     emp_id   : PK, ERP 전역 고유 직원 ID (불변)
--     emp_no   : 회사 내 사번 (중복 가능, 인덱스로 조회)
--     user_id  : talk users.id 논리 연결 (보조 매핑)
--
--  ⚠️ emp_no를 PK로 쓰면 안 됨 — 회사 간 중복 발생 가능
--     ERP 전체 1273건 중 DISTINCT emp_no=728 (545건 충돌)
--
--  ⚠️ [v25] 매칭 키 우선순위 변경
--     v24까지: erp_users.user_id 가 1순위 매칭 키 (간접 매핑)
--     v25부터: users.erp_emp_id 가 1순위 (직접 컬럼) — 본 테이블의 user_id 는 STEP 1 보조 매핑
--     자세한 정책은 본 파일 상단 헤더 주석 참조
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS erp_users (
  emp_id         VARCHAR(50) PRIMARY KEY,        -- ERP 전역 고유 PK
  emp_no         VARCHAR(50),                    -- 회사 내 사번 (중복 가능)
  company_id     VARCHAR(50),
  company_domain VARCHAR(255),
  email_addr     VARCHAR(255),
  pwd            VARCHAR(255),                   -- ERP 암호문(hex) raw 보관
  emp_nm         VARCHAR(100),
  company_nm     VARCHAR(100),
  retire_yn      CHAR(1),                        -- Y=퇴사 → users.is_active=FALSE
  user_id        UUID,                           -- talk users.id (FK 없음, 논리 연결)
  synced_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  erp_users            IS 'ERP 원본 데이터 + talk users 매핑 테이블';
COMMENT ON COLUMN erp_users.emp_id     IS 'ERP 전역 고유 직원 ID (PK, 불변)';
COMMENT ON COLUMN erp_users.emp_no     IS '회사 내 사번 (회사 간 중복 가능)';
COMMENT ON COLUMN erp_users.retire_yn  IS 'Y=퇴사 → users.is_active=FALSE 처리';
COMMENT ON COLUMN erp_users.user_id    IS 'talk users.id 논리 연결 (FK 제약 없음)';

CREATE INDEX IF NOT EXISTS idx_erp_users_emp_no          ON erp_users(emp_no);
CREATE INDEX IF NOT EXISTS idx_erp_users_company_emp_no  ON erp_users(company_id, emp_no);
CREATE INDEX IF NOT EXISTS idx_erp_users_email           ON erp_users(email_addr);
CREATE INDEX IF NOT EXISTS idx_erp_users_user_id         ON erp_users(user_id);
CREATE INDEX IF NOT EXISTS idx_erp_users_retire          ON erp_users(retire_yn);

-- ──────────────────────────────────────────────────────────────
--  2. erp_sync_log — 동기화 배치 실행 이력
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS erp_sync_log (
  id               SERIAL      PRIMARY KEY,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at      TIMESTAMPTZ,
  erp_rows         INT         DEFAULT 0,
  tenant_new       INT         DEFAULT 0,
  tenant_updated   INT         DEFAULT 0,
  user_new         INT         DEFAULT 0,
  user_updated     INT         DEFAULT 0,
  chg_email        INT         DEFAULT 0,
  chg_username     INT         DEFAULT 0,
  chg_tenant       INT         DEFAULT 0,
  chg_password     INT         DEFAULT 0,
  chg_lock         INT         DEFAULT 0,
  user_locked      INT         DEFAULT 0,
  user_unlocked    INT         DEFAULT 0,
  email_skipped    INT         DEFAULT 0,
  errors           INT         DEFAULT 0,
  error_user_count INT         DEFAULT 0,
  status           TEXT        DEFAULT 'running',
  message          TEXT
);

COMMENT ON TABLE  erp_sync_log              IS 'ERP 동기화 배치 실행 이력';
COMMENT ON COLUMN erp_sync_log.chg_lock     IS 'is_active 변동 건수 (퇴사/복직)';
COMMENT ON COLUMN erp_sync_log.user_locked  IS 'is_active=FALSE 처리 건수 (퇴사)';

CREATE INDEX IF NOT EXISTS idx_erp_sync_log_date   ON erp_sync_log(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_sync_log_status ON erp_sync_log(status);

-- ──────────────────────────────────────────────────────────────
--  3. erp_sync_error_log — 개별 사용자 동기화 오류
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS erp_sync_error_log (
  id         SERIAL      PRIMARY KEY,
  sync_id    INT         REFERENCES erp_sync_log(id) ON DELETE CASCADE,
  emp_no     VARCHAR(50),
  email      VARCHAR(255),
  company_id VARCHAR(50),
  company_nm VARCHAR(100),
  error_type VARCHAR(50) NOT NULL,
  error_msg  TEXT,
  raw_data   JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE erp_sync_error_log IS 'ERP 동기화 개별 사용자 오류 로그';

CREATE INDEX IF NOT EXISTS idx_erp_sync_err_sync  ON erp_sync_error_log(sync_id);
CREATE INDEX IF NOT EXISTS idx_erp_sync_err_email ON erp_sync_error_log(email);
CREATE INDEX IF NOT EXISTS idx_erp_sync_err_type  ON erp_sync_error_log(error_type);
CREATE INDEX IF NOT EXISTS idx_erp_sync_err_date  ON erp_sync_error_log(created_at DESC);

-- ──────────────────────────────────────────────────────────────
--  4. to_decrypts() — ERP 비밀번호 복호화 함수
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.to_decrypts(data character varying)
RETURNS character varying
LANGUAGE plpgsql
COST 100 VOLATILE PARALLEL UNSAFE
AS $$
DECLARE
  v_key_b64  bytea;
  v_plain    bytea;
BEGIN
  -- ① base64 decode 키 (32byte AES-256 표준) 시도
  v_key_b64 := decode('hpQCmjsbv7wBAL+nrD6Usuxy1ZPgWFTWU6t32ZCNLZY=', 'base64');
  BEGIN
    v_plain := decrypt(decode(data, 'hex'), v_key_b64, 'aes');
    RETURN convert_from(v_plain, 'utf8');
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  -- ② 원본 방식: varchar 문자열 그대로 키 사용 (기존 동작 유지)
  RETURN convert_from(
    decrypt(
      decode(data, 'hex'),
      'hpQCmjsbv7wBAL+nrD6Usuxy1ZPgWFTWU6t32ZCNLZY=',
      'aes'
    ),
    'utf8'
  );
END;
$$;

COMMENT ON FUNCTION public.to_decrypts IS 'ERP AES 암호화 비밀번호 복호화';

-- ── 확인 ──────────────────────────────────────────────────────
DO $$
DECLARE
  pk_col TEXT;
BEGIN
  SELECT column_name INTO pk_col
  FROM information_schema.key_column_usage
  WHERE constraint_name='erp_users_pkey' AND table_name='erp_users';
  RAISE NOTICE '[05_erp] 완료 — erp_users PK: %', COALESCE(pk_col, '(없음)');
END $$;
