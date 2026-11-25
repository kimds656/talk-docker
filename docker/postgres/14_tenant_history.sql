-- ================================================================
--  talk — 14_tenant_history.sql
--  업무: 고객사 관리자 — 퇴사자 업무 이력(대화·첨부) 열람 신청/승인 + 회사별 옵션
--  포함: tenant_history_requests, tenant_admin_settings, users.deactivated_at(+트리거)
--  의존: 13_tenant_admin.sql
--  실행: docker exec -i talk-db psql -U talkuser -d talk < 14_tenant_history.sql
--  ※ server/lib/tenant-history.js 가 기동 시 동일 DDL 을 IF NOT EXISTS 로 자동 적용한다.
--
--  [NEW 2026-11-24]
--   - 열람 범위: 퇴사자가 참여했던 모든 대화방. 조회조건으로 구분
--       범위: 사내(전원 우리 회사) / 외부(협력사·타사 참여) / 시스템(알림 계정)  ·  유형: 1:1 / 그룹
--   - 승인: 신청한 담당자가 아닌 '다른 담당자'가 승인. 승인 후 7일, 신청자만 열람.
--   - 옵션(회사별): 열람 시 함께 대화한 재직 동료에게 알림 / 퇴사 후 보존 기간(년) — 파기는 미구현(미리보기만).
-- ================================================================

CREATE TABLE IF NOT EXISTS tenant_history_requests (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  target_user_id UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  requester_id   UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  reason         TEXT        NOT NULL,
  status         TEXT        NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','approved','rejected','cancelled')),
  approver_id    UUID        REFERENCES users(id) ON DELETE SET NULL,
  decided_at     TIMESTAMPTZ,
  decision_note  TEXT,
  expires_at     TIMESTAMPTZ,                -- 승인 시 +7일
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE tenant_history_requests IS '퇴사자 업무 이력 열람 신청 — 다른 담당자 승인 후 7일간 신청자만 열람';
CREATE INDEX IF NOT EXISTS idx_thr_tenant ON tenant_history_requests(tenant_id, created_at DESC);
-- 같은 담당자가 같은 퇴사자에 대해 대기 중 신청은 1건
CREATE UNIQUE INDEX IF NOT EXISTS thr_pending_uk
  ON tenant_history_requests(tenant_id, target_user_id, requester_id) WHERE status = 'pending';

-- [2026-11-24] 4단계: 1 열람 요청 → 2 승인 처리 → 3 열람 → 4 열람 종료(수동 manual / 기간 만료 expired)
ALTER TABLE tenant_history_requests ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;   -- 최초 열람(방 열기) 시각
ALTER TABLE tenant_history_requests ADD COLUMN IF NOT EXISTS ended_at   TIMESTAMPTZ;
ALTER TABLE tenant_history_requests ADD COLUMN IF NOT EXISTS ended_by   UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE tenant_history_requests ADD COLUMN IF NOT EXISTS end_reason TEXT;           -- manual | expired
ALTER TABLE tenant_history_requests DROP CONSTRAINT IF EXISTS tenant_history_requests_status_check;
ALTER TABLE tenant_history_requests ADD CONSTRAINT tenant_history_requests_status_check
  CHECK (status IN ('pending','approved','rejected','cancelled','ended'));

-- 열람 이벤트 이력 — 요청·승인·반려·취소·열람 시작·방 열기·검색(키워드·결과 수)·다운로드·종료·만료
CREATE TABLE IF NOT EXISTS tenant_history_events (
  id          BIGSERIAL   PRIMARY KEY,
  request_id  UUID        NOT NULL REFERENCES tenant_history_requests(id) ON DELETE CASCADE,
  tenant_id   UUID        NOT NULL,
  actor_id    UUID,
  event       TEXT        NOT NULL,
  room_id     UUID,
  keyword     TEXT,
  detail      JSONB,
  ip          TEXT,
  at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_the_req ON tenant_history_events(request_id, at);

CREATE TABLE IF NOT EXISTS tenant_admin_settings (
  tenant_id                  UUID        PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  history_notify_participants BOOLEAN    NOT NULL DEFAULT FALSE,   -- 옵션: 열람 시 재직 동료 알림
  retention_years            SMALLINT    CHECK (retention_years IS NULL OR retention_years BETWEEN 1 AND 20),
  updated_by                 UUID        REFERENCES users(id) ON DELETE SET NULL,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON COLUMN tenant_admin_settings.retention_years IS '퇴사 후 보존 기간(년). NULL=미설정. 현재는 대상 미리보기만 제공(자동 파기 없음)';

-- 퇴사(비활성) 시각 — ERP 동기화 포함 모든 경로에서 is_active 변경 시 자동 기록
ALTER TABLE users ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ;
COMMENT ON COLUMN users.deactivated_at IS 'is_active TRUE→FALSE 전환 시각(트리거). 재활성 시 NULL. 2026-11-24 이전 퇴사자는 NULL(기록 없음)';

CREATE OR REPLACE FUNCTION trg_users_deactivated_at() RETURNS trigger AS $$
BEGIN
  IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    IF NEW.is_active = FALSE THEN NEW.deactivated_at := NOW();
    ELSE NEW.deactivated_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'users_deactivated_at_trg') THEN
    CREATE TRIGGER users_deactivated_at_trg
      BEFORE UPDATE OF is_active ON users
      FOR EACH ROW EXECUTE FUNCTION trg_users_deactivated_at();
  END IF;
END $$;

SELECT '14_tenant_history.sql 적용 완료' AS message;
