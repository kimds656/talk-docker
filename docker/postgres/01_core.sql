-- ================================================================
--  talk — 01_core.sql
--  업무: 핵심 도메인 (테넌트 · 사용자 · 인증)
--  포함: tenants, users, push_subscriptions, user_favorites, v_users VIEW
--  실행: 최초 설치 시 가장 먼저 실행 (다른 SQL의 FK 기준)
--  수정: 2026-05-06 (v26)
--        - users.email UNIQUE 인덱스를 case-sensitive 일반 UNIQUE 로 변경
--          기존: LOWER(email) expression index → ERP 동기화의 ON CONFLICT (email) 매칭 실패
--          변경: 컬럼 그대로 UNIQUE → ERP/SSO/회원가입 코드와 호환
--          영향: 'Foo@x.com' 과 'foo@x.com' 이 별개 사용자로 처리됨 (ERP 케이스 보존)
--        - users.erp_emp_id UNIQUE 인덱스를 partial → 일반 UNIQUE 로 변경
--          기존: WHERE erp_emp_id IS NOT NULL → ON CONFLICT (erp_emp_id) 매칭 실패
--          변경: 일반 UNIQUE (NULL은 PG 표준상 unique 위반 대상 아님)
--        - 시스템 시드 INSERT 의 ON CONFLICT 키를 (email) / (erp_emp_id) 로 정정
--  수정: 2026-04-28 (v3)
--        - tenant_type/member_type 체계 단순화: 1=ERP / 2=파트너 / 9=1회성
--        - 일반회원(member_type=2 의 기존 의미) 제거
--        - tenant_type=2 → 파트너 회원사 / tenant_type=3 제거
--  수정: 2026-04-27 (v2)
--        - users.status_message / status_emoji / status_until 추가 (상태 메시지)
--        - user_favorites 테이블 추가 (주소록 즐겨찾기)
--        - v_users VIEW 갱신 (상태 메시지 컬럼 포함)
--  수정: 2026-03-19
--        - tenants.tenant_type 추가 (0~3, 9)
--        - tenant_type → member_type 자동 동기화 트리거
--        - users.member_type / is_erp_member 제거 → v_users VIEW로 대체
-- ================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ──────────────────────────────────────────────────────────────
--  1. 테넌트
--     [v3 2026-04-28] 체계 단순화 — 일반회원 제거, 파트너 분리
--     tenant_type:
--       0 = 시스템         (관리자 계정 전용)
--       1 = ERP회원사      (사내 직원, K-FS 등)
--       2 = 파트너 회원사  (외부 ERP사 멤버 — 초대 등록)
--       9 = 1회성 게스트   (이메일 초대로 일시 가입)
--     member_type: tenant_type에서 자동 파생 (트리거)
--       0→0  1→1  2→2  9→9
--     [제거] tenant_type=3 (구 일반회원 개인 테넌트)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tenants (
  id                  UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           TEXT NOT NULL UNIQUE,
  tenant_name         TEXT NOT NULL UNIQUE,
  is_active           BOOLEAN      NOT NULL DEFAULT TRUE,
  is_external_visible BOOLEAN      NOT NULL DEFAULT TRUE,
  tenant_type         INTEGER     NOT NULL DEFAULT 1
                      CHECK (tenant_type IN (0, 1, 2, 9)),
  member_type         INTEGER     NOT NULL DEFAULT 1,  -- tenant_type 트리거로 자동 갱신
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  tenants             IS '회원사 / 조직 테넌트';
COMMENT ON COLUMN tenants.tenant_type IS '0=시스템  1=ERP회원사  2=파트너회원사  9=1회성게스트';
COMMENT ON COLUMN tenants.member_type IS 'tenant_type 파생: 0=시스템 1=ERP 2=파트너 9=1회성';
COMMENT ON COLUMN tenants.is_external_visible IS '협업 조회 시 테넌트 노출 여부';

CREATE INDEX IF NOT EXISTS idx_tenants_active      ON tenants(is_active);
CREATE INDEX IF NOT EXISTS idx_tenants_external    ON tenants(is_external_visible);
CREATE INDEX IF NOT EXISTS idx_tenants_tenant_type ON tenants(tenant_type);

-- ──────────────────────────────────────────────────────────────
--  tenant_type → member_type 자동 동기화 트리거
--  [v3 2026-04-28] 체계 단순화 — 0/1/2/9 만 처리
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION sync_tenant_member_type()
RETURNS TRIGGER AS $$
BEGIN
  NEW.member_type := CASE NEW.tenant_type
    WHEN 0 THEN 0   -- 시스템
    WHEN 1 THEN 1   -- ERP
    WHEN 2 THEN 2   -- 파트너
    WHEN 9 THEN 9   -- 1회성 게스트
    ELSE 2          -- 미정 → 파트너 fallback
  END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_tenant_member_type ON tenants;
CREATE TRIGGER trg_sync_tenant_member_type
  BEFORE INSERT OR UPDATE OF tenant_type ON tenants
  FOR EACH ROW EXECUTE FUNCTION sync_tenant_member_type();

-- ──────────────────────────────────────────────────────────────
--  2. 사용자
--     member_type / is_erp_member 제거 → tenants JOIN (v_users VIEW)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id                  UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  username            TEXT  NOT NULL,
  email               TEXT NOT NULL,
  password            TEXT NOT NULL,
  -- 계정 상태
  is_active           BOOLEAN      NOT NULL DEFAULT TRUE,
  is_locked           BOOLEAN      NOT NULL DEFAULT FALSE,
  login_fail_count    INT          NOT NULL DEFAULT 0,
  last_login_at       TIMESTAMPTZ,
  -- 권한 / 승인
  is_admin            BOOLEAN      NOT NULL DEFAULT FALSE,
  is_approved         BOOLEAN      NOT NULL DEFAULT TRUE,
  approved_at         TIMESTAMPTZ,
  approved_by         UUID         REFERENCES users(id) ON DELETE SET NULL,
  -- 협업 노출
  is_external_visible BOOLEAN      NOT NULL DEFAULT TRUE,
  -- 동명이인 구분 순번 (0=고유, 1+)
  alias_seq           INTEGER     NOT NULL DEFAULT 0,
  -- 연락처
  phone               TEXT,
  -- 조직 관리자 여부 (신청자=TRUE, 추가사용자=FALSE)
  is_primary          BOOLEAN      NOT NULL DEFAULT FALSE,
  -- 프로필
  avatar_base64       TEXT,
  -- 탈퇴
  withdrawal_requested_at TIMESTAMPTZ,
  withdrawal_reason       TEXT,
  -- 배지 / 알림 정확도
  prev_login_at       TIMESTAMPTZ,                     -- 이전 로그인 시각 (미수신 메시지 기준)
  invited_by          UUID         REFERENCES users(id) ON DELETE SET NULL,  -- 외부 파트너 초대자
  -- 상태 메시지 (v2) — Slack 스타일 짧은 상태 표시
  status_message      VARCHAR(80),                     -- 한 줄 상태 텍스트 (예: "외근 중")
  status_emoji        VARCHAR(8),                      -- 이모지 (예: "🚗")
  status_until        TIMESTAMPTZ,                     -- 자동 만료 시각 (NULL=만료 없음)
  -- [v25 2026-04-30] ERP 직원 매칭 — erp_users.emp_id 직접 참조
  --   목적: ERP 측 이메일 변경/대소문자 변경/도메인 변경에 무관하게 안정적 추적
  --   범위: ERP 회원만 NOT NULL. 파트너(member_type=2)/1회성(=9)/시스템(=0) 은 NULL.
  --   인덱스: [v26 2026-05-06] 일반 UNIQUE (PG 표준상 NULL 다수는 unique 위반 아님)
  --           기존 partial UNIQUE → ON CONFLICT (erp_emp_id) 매칭 실패하여 ERP 동기화 깨짐
  erp_emp_id          VARCHAR(50),
  -- 타임스탬프
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ──────────────────────────────────────────────────────────────
--  [v25 2026-04-30] 기존 환경 호환 — 운영 중인 DB 업그레이드용 ALTER
--    신규 설치 시: 위 CREATE 문에서 이미 컬럼 정의됨 → ADD COLUMN IF NOT EXISTS 가 no-op
--    기존 DB: 이전 버전에 erp_emp_id 컬럼이 없으므로 여기서 추가
-- ──────────────────────────────────────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS erp_emp_id VARCHAR(50);

-- ──────────────────────────────────────────────────────────────
--  [v26 2026-05-06] users.email UNIQUE 정책 변경 — case-sensitive 로 환원
--    이전 (v24): LOWER(email) expression UNIQUE 인덱스
--    변경 (v26): email 컬럼 그대로 UNIQUE 제약
--
--    이유:
--      - ERP 동기화 sync.js 의 ON CONFLICT (email) 이 expression index 매칭 못함
--        → INSERT 오류 1444건, ERP 사용자 동기화 전면 실패
--      - 운영 정책상 'Foo@x.com' 과 'foo@x.com' 의 케이스 보존 요구
--    영향:
--      - 동일 이메일 다른 케이스가 별개 행으로 저장됨
--      - ERP 원본 케이스 그대로 보존
--    기존 환경 호환: v24 인덱스/제약을 발견하면 자동 제거 후 신규 적용
-- ──────────────────────────────────────────────────────────────
DO $$
DECLARE
  has_v24_index   BOOLEAN;
  has_v26_constr  BOOLEAN;
  duplicate_count INT;
BEGIN
  -- v24 인덱스 존재 여부
  SELECT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname  = 'users_email_lower_uk'
  ) INTO has_v24_index;

  -- v26 제약 존재 여부
  SELECT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'users'::regclass
       AND conname  = 'users_email_uk'
  ) INTO has_v26_constr;

  -- 이미 v26 적용된 환경 → 아무것도 안 함
  IF has_v26_constr THEN
    RAISE NOTICE '[01_core v26] users_email_uk 제약 존재 — 이미 v26 적용됨';
  ELSE
    -- email 컬럼 자체 중복 검사 (v26 적용 가능 여부)
    SELECT COUNT(*) INTO duplicate_count FROM (
      SELECT email FROM users GROUP BY email HAVING COUNT(*) > 1
    ) sub;

    IF duplicate_count > 0 THEN
      RAISE NOTICE '[01_core v26] email 중복 % 건 — UNIQUE 제약 보류', duplicate_count;
      RAISE NOTICE '  → 중복 정리 후 수동 적용:';
      RAISE NOTICE '     ALTER TABLE users ADD CONSTRAINT users_email_uk UNIQUE (email);';
    ELSE
      -- 기존 자동 생성 제약 (있다면) 제거
      EXECUTE 'ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_key';
      EXECUTE 'ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_unique';

      -- v24 expression index 제거
      IF has_v24_index THEN
        EXECUTE 'DROP INDEX IF EXISTS users_email_lower_uk';
        RAISE NOTICE '[01_core v26] v24 LOWER(email) 인덱스 제거됨';
      END IF;

      -- v26 일반 UNIQUE 제약 추가
      EXECUTE 'ALTER TABLE users ADD CONSTRAINT users_email_uk UNIQUE (email)';
      RAISE NOTICE '[01_core v26] users_email_uk UNIQUE 제약 추가됨 (case-sensitive)';
    END IF;
  END IF;

  -- idx_users_email 잔존 인덱스 제거 (구버전 잔재)
  DROP INDEX IF EXISTS idx_users_email;
END $$;

COMMENT ON COLUMN users.is_active           IS 'FALSE=퇴사/비활성(로그인+협업 차단)';
COMMENT ON COLUMN users.is_locked           IS 'TRUE=비밀번호 5회 실패 잠금(로그인만 차단)';
COMMENT ON COLUMN users.is_external_visible IS '협업 조회 시 개인 노출 여부';
COMMENT ON COLUMN users.alias_seq           IS '동명이인 구분 순번 (0=고유, 1+)';
COMMENT ON COLUMN users.phone               IS '전화번호 — 일반회원 가입 신청 시 필수';
COMMENT ON COLUMN users.is_primary          IS 'TRUE=신청자(조직관리자)  FALSE=추가사용자';
COMMENT ON COLUMN users.prev_login_at       IS '이전 로그인 시각 — 재로그인 시 미수신 알림 배지 정확도에 사용';
COMMENT ON COLUMN users.invited_by          IS '외부 파트너 초대자 user_id — 방식B 파트너 주소록 공개 범위 기준';
COMMENT ON COLUMN users.status_message      IS '상태 메시지 — 한 줄 텍스트 (예: "외근 중", 80자 이하)';
COMMENT ON COLUMN users.status_emoji        IS '상태 이모지 — 1-2 글자 (예: "🚗", "☕")';
COMMENT ON COLUMN users.status_until        IS '상태 자동 만료 시각 — NULL이면 만료 없음 (~5/15 등 임시 상태용)';
COMMENT ON COLUMN users.erp_emp_id          IS '[v25] ERP 전역 사원 ID (erp_users.emp_id 매칭). ERP 회원만 NOT NULL. 이메일 변경에 무관한 안정적 매칭 키.';

CREATE INDEX IF NOT EXISTS idx_users_tenant     ON users(tenant_id);
-- [v26 2026-05-06] email UNIQUE — 위 DO 블록에서 'users_email_uk' 제약으로 추가됨
--   case-sensitive (ERP 동기화 ON CONFLICT (email) 호환)
-- [v26 2026-05-06] erp_emp_id 일반 UNIQUE — 부분 인덱스 → 일반 UNIQUE 로 변경
--   기존 partial UNIQUE 가 있으면 제거 후 신규 생성
DO $$
BEGIN
  -- v25 partial unique 인덱스 제거 (있다면)
  IF EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname='public' AND indexname='users_erp_emp_id_uk'
       AND indexdef LIKE '%WHERE%'
  ) THEN
    DROP INDEX users_erp_emp_id_uk;
    RAISE NOTICE '[01_core v26] v25 partial UNIQUE 인덱스 제거됨';
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS users_erp_emp_id_uk ON users (erp_emp_id);
CREATE INDEX IF NOT EXISTS idx_users_active     ON users(is_active);
CREATE INDEX IF NOT EXISTS idx_users_external   ON users(is_external_visible);
CREATE INDEX IF NOT EXISTS idx_users_status_until
  ON users(status_until)
  WHERE status_until IS NOT NULL;

-- ──────────────────────────────────────────────────────────────
--  3. v_users VIEW — 하위 호환 (member_type·is_erp_member 가상 제공)
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW v_users AS
SELECT
  u.id,
  u.tenant_id,
  u.username,
  u.email,
  u.password,
  u.is_active,
  u.is_locked,
  u.login_fail_count,
  u.last_login_at,
  u.is_admin,
  u.is_approved,
  u.approved_at,
  u.approved_by,
  u.is_external_visible,
  u.alias_seq,
  u.phone,
  u.is_primary,
  u.avatar_base64,
  u.withdrawal_requested_at,
  u.withdrawal_reason,
  u.invited_by,
  u.prev_login_at,
  -- 상태 메시지 (v2)
  u.status_message,
  u.status_emoji,
  u.status_until,
  u.created_at,
  u.updated_at,
  -- tenant 기반 파생 컬럼
  t.member_type                        AS member_type,
  (t.tenant_type = 1)                  AS is_erp_member,
  t.tenant_type,
  t.tenant_name,
  t.tenant_id                          AS tenant_code,
  t.is_active                          AS tenant_active,
  t.is_external_visible                AS tenant_external_visible
FROM users u
JOIN tenants t ON t.id = u.tenant_id;

COMMENT ON VIEW v_users IS
  'users + tenants JOIN 뷰 — member_type·is_erp_member을 tenant 기준으로 제공 (하위 호환)';

-- ──────────────────────────────────────────────────────────────
--  4. Web Push 구독 (멀티 디바이스)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           SERIAL      PRIMARY KEY,
  user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint     TEXT        NOT NULL UNIQUE,
  subscription JSONB       NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE push_subscriptions IS 'Web Push 알림 구독 정보 (기기별)';

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

-- ──────────────────────────────────────────────────────────────
--  5. 주소록 즐겨찾기 (v2)
--     사용자가 자주 연락하는 동료를 즐겨찾기로 등록
--     주소록 화면 상단에 별도 섹션으로 노출됨
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_favorites (
  user_id        UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, target_user_id),
  -- 자기 자신 즐겨찾기 방지
  CHECK (user_id <> target_user_id)
);

COMMENT ON TABLE  user_favorites              IS '주소록 즐겨찾기 — 사용자가 자주 연락하는 동료';
COMMENT ON COLUMN user_favorites.user_id        IS '즐겨찾기 등록한 사용자';
COMMENT ON COLUMN user_favorites.target_user_id IS '즐겨찾기 대상 사용자';

CREATE INDEX IF NOT EXISTS idx_favorites_user
  ON user_favorites(user_id, created_at DESC);

-- ──────────────────────────────────────────────────────────────
--  6. updated_at 자동 갱신 공통 함수
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER trg_tenants_updated_at
  BEFORE UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE OR REPLACE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_push_subscriptions_updated_at ON push_subscriptions;
CREATE TRIGGER trg_push_subscriptions_updated_at
  BEFORE UPDATE ON push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────
--  7. 초기 데이터
-- ──────────────────────────────────────────────────────────────


-- 시스템 테넌트 (tenant_type=0)
INSERT INTO tenants (tenant_id, tenant_name, is_active, is_external_visible, tenant_type)
VALUES ('SYSTEM', '시스템', TRUE, FALSE, 0)
ON CONFLICT (tenant_id) DO NOTHING;

-- [v3 2026-04-28] 일반회원 / 비회원 시드 테넌트 모두 제거
--   - 파트너 가입 시: 개인별 P-NNN 테넌트(tenant_type=2) 자동 생성
--   - 1회성 게스트 가입 시: 개인별 P-NNN 테넌트(tenant_type=9) 자동 생성

-- 시스템 관리자 계정 (admin@k-fs.co.kr / Admin123!)
-- [v26] ON CONFLICT 키를 일반 UNIQUE 제약(users_email_uk)에 맞춤
INSERT INTO users (
  tenant_id, username, email, password,
  is_active, is_locked, is_admin, is_approved, approved_at,
  is_external_visible
)
SELECT
  t.id,
  '관리자', 'admin@k-fs.co.kr',
  '$2b$10$nffvdViO2LDye2em2Wgt1e5TLi06t7plaEArv2yRN/1Ak9Wt4Q.q6',
  TRUE, FALSE, TRUE, TRUE, NOW(),
  FALSE
FROM tenants t
WHERE t.tenant_id = 'SYSTEM'
ON CONFLICT (email) DO NOTHING;
-- 에셋톡 알림봇 계정 (assettalk@k-fs.co.kr)
-- 역할: 가입승인·반려·시스템공지 알림을 채팅 메시지로 발송하는 봇 계정
-- 특징: is_external_visible=FALSE (주소록 미노출), is_primary=FALSE
-- [v26] ON CONFLICT 키를 일반 UNIQUE 제약(users_email_uk)에 맞춤
INSERT INTO users (
  tenant_id, username, email, password,
  is_active, is_locked, is_admin, is_approved, approved_at,
  is_external_visible, is_primary
)
SELECT
  t.id,
  '에셋톡',
  'assettalk@k-fs.co.kr',
  '$2b$10$nffvdViO2LDye2em2Wgt1e5TLi06t7plaEArv2yRN/1Ak9Wt4Q.q6',
  TRUE, FALSE, FALSE, TRUE, NOW(),
  FALSE, FALSE
FROM tenants t
WHERE t.tenant_id = 'SYSTEM'
ON CONFLICT (email) DO UPDATE
  SET username = EXCLUDED.username;
-- 참고: 서버 시작 시 getAlimtalkBotId()가 avatar_base64(벨 아이콘)를 자동 업데이트함

-- ERP 전용 알림 계정 (erp@k-fs.co.kr)
-- 역할: ERP 시스템 발 알림을 채팅 메시지로 발송하는 '관리자 권한' 전용 계정
-- 특징: is_admin=TRUE(관리자), is_external_visible=FALSE(주소록 미노출), is_primary=FALSE
--       avatar_base64 = ERP 아바타(네이비 원형 + 흰 'ERP' + 알림점) 포함
-- 초기 비밀번호: Erp@kfs2026!   ※ 운영 전 반드시 변경
-- [v26] ON CONFLICT 키를 일반 UNIQUE 제약(users_email_uk)에 맞춤
INSERT INTO users (
  tenant_id, username, email, password,
  is_active, is_locked, is_admin, is_approved, approved_at,
  is_external_visible, is_primary, avatar_base64
)
SELECT
  t.id,
  'ERP',
  'erp@k-fs.co.kr',
  '$2b$10$nffvdViO2LDye2em2Wgt1e5TLi06t7plaEArv2yRN/1Ak9Wt4Q.q6',
  TRUE, FALSE, TRUE, TRUE, NOW(),
  FALSE, FALSE,
  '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'
FROM tenants t
WHERE t.tenant_id = 'SYSTEM'
ON CONFLICT (email) DO UPDATE
  SET username      = EXCLUDED.username,
      is_admin      = EXCLUDED.is_admin,
      avatar_base64 = EXCLUDED.avatar_base64;

-- ================================================================
--  07_access_policy.sql (01_core.sql 에 통합)
--  업무: 회원그룹 간 접근 정책
--  포함: group_access_policies
--  의존: 01_core.sql (users)
--  [v3 2026-04-28] 체계 단순화 — 1=ERP / 2=파트너 / 9=1회성
--    E(ERP,1)     자기끼리 → O
--    P(파트너,2)  자기끼리 → X (다른 ERP사 파트너끼리 차단)
--    G(1회성,9)   자기끼리 → X
--    E ↔ P → O   (파트너는 초청 ERP사와 대화)
--    E ↔ G → O   (1회성도 ERP와 대화 가능)
--    P ↔ G → X
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  그룹 접근 정책
--  from_type / to_type : member_type 값 기준
--    1 = ERP회원       tenant_type=1
--    2 = 파트너        tenant_type=2
--    9 = 1회성 게스트   tenant_type=9
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS group_access_policies (
  id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  from_type     INTEGER     NOT NULL,
  to_type       INTEGER     NOT NULL,
  allow_direct  BOOLEAN      NOT NULL DEFAULT TRUE,   -- 1:1 채팅
  allow_group   BOOLEAN      NOT NULL DEFAULT TRUE,   -- 그룹 초대
  allow_note    BOOLEAN      NOT NULL DEFAULT TRUE,   -- 쪽지 발송
  allow_record  BOOLEAN      NOT NULL DEFAULT FALSE,  -- 영상통화 녹취 (1:1·그룹 공통)
  updated_by    UUID         REFERENCES users(id) ON DELETE SET NULL,
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE (from_type, to_type)
);

COMMENT ON TABLE  group_access_policies              IS '회원그룹 간 채팅·초대·쪽지·녹취 접근 정책';
COMMENT ON COLUMN group_access_policies.from_type    IS '발신 그룹 member_type (1=ERP, 2=파트너, 9=1회성)';
COMMENT ON COLUMN group_access_policies.to_type      IS '수신 그룹 member_type (1=ERP, 2=파트너, 9=1회성)';
COMMENT ON COLUMN group_access_policies.allow_direct IS '1:1 채팅방 개설 허용';
COMMENT ON COLUMN group_access_policies.allow_group  IS '그룹 채팅방 초대 허용';
COMMENT ON COLUMN group_access_policies.allow_note   IS '쪽지 발송 허용';
COMMENT ON COLUMN group_access_policies.allow_record IS '영상통화 녹취 허용 — 발신자(녹취하는 사람) 그룹 기준, 1:1·그룹방 공통 적용';

CREATE INDEX IF NOT EXISTS idx_group_access_from_to ON group_access_policies(from_type, to_type);

-- ──────────────────────────────────────────────────────────────
--  초기 정책 데이터 [v3 2026-04-28]
--  [채팅/초대/쪽지]
--    E↔E:O / P↔P:X / G↔G:X / E↔P:O / E↔G:O / P↔G:X
--  [녹취]
--    ERP(1) 발신만 TRUE, 파트너(2)/1회성(9) 발신은 FALSE
-- ──────────────────────────────────────────────────────────────
INSERT INTO group_access_policies (from_type, to_type, allow_direct, allow_group, allow_note, allow_record)
VALUES
  -- ERP(1) → ERP(1) : 전체 허용 + 녹취 허용
  (1, 1, TRUE,  TRUE,  TRUE,  TRUE ),
  -- ERP(1) ↔ 파트너(2) : 전체 허용, 발신ERP=녹취O / 발신파트너=녹취X
  (1, 2, TRUE,  TRUE,  TRUE,  TRUE ),
  (2, 1, TRUE,  TRUE,  TRUE,  FALSE),
  -- ERP(1) ↔ 1회성(9) : 허용, 발신ERP=녹취O / 발신1회성=녹취X
  (1, 9, TRUE,  TRUE,  TRUE,  TRUE ),
  (9, 1, TRUE,  TRUE,  TRUE,  FALSE),
  -- 파트너(2) → 파트너(2) : 전체 차단 (다른 ERP사 파트너끼리 격리)
  (2, 2, FALSE, FALSE, FALSE, FALSE),
  -- 파트너(2) ↔ 1회성(9) : 전체 차단
  (2, 9, FALSE, FALSE, FALSE, FALSE),
  (9, 2, FALSE, FALSE, FALSE, FALSE),
  -- 1회성(9) → 1회성(9) : 전체 차단
  (9, 9, FALSE, FALSE, FALSE, FALSE)
ON CONFLICT (from_type, to_type) DO UPDATE
  SET allow_direct = EXCLUDED.allow_direct,
      allow_group  = EXCLUDED.allow_group,
      allow_note   = EXCLUDED.allow_note,
      allow_record = EXCLUDED.allow_record,
      updated_at   = NOW();

DO $$
BEGIN
  RAISE NOTICE '[access_policy] 초기 정책 9건 적용 완료 (v3: 1=ERP / 2=파트너 / 9=1회성)';
END $$;