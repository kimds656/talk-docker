-- ================================================================
--  talk — 13_tenant_admin.sql
--  업무: 고객사(ERP 회원사) 톡 담당자 + 관리 작업 감사 로그
--  포함: tenant_admins, tenant_admin_audit_logs
--  의존: 01_core.sql (tenants, users)
--  실행: docker exec -i talk-db psql -U talkuser -d talk < 13_tenant_admin.sql
--  ※ server/lib/tenant-admin.js 가 기동 시 동일 DDL 을 IF NOT EXISTS 로 자동 적용한다.
--
--  [NEW 2026-11-24]
--   - 대상: tenants.tenant_type = 1 (ERP 회원사) 만. 인사정보(입사/퇴사/이름/비밀번호)는 ERP 기준.
--   - 지정: 최초 담당자는 시스템 관리자가 지정, 이후 담당자가 '담당자 관리' 스위치로 추가/해제.
--   - 해제는 행 삭제가 아니라 revoked_at 기록 (이력 보존).
-- ================================================================

CREATE TABLE IF NOT EXISTS tenant_admins (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  granted_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  granted_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at  TIMESTAMPTZ,
  revoked_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  revoke_note TEXT
);

COMMENT ON TABLE  tenant_admins            IS '고객사(ERP 회원사) 톡 담당자 — 해제 시 revoked_at 기록(이력 보존)';
COMMENT ON COLUMN tenant_admins.granted_by IS '지정한 사용자 (시스템 관리자 또는 기존 담당자)';
COMMENT ON COLUMN tenant_admins.revoke_note IS '해제 사유 (예: 퇴사 자동해제, 소속 변경)';

-- 한 회사에서 한 사람의 유효 지정은 1건
CREATE UNIQUE INDEX IF NOT EXISTS tenant_admins_active_uk
  ON tenant_admins(tenant_id, user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tenant_admins_user ON tenant_admins(user_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS tenant_admin_audit_logs (
  id          BIGSERIAL   PRIMARY KEY,
  tenant_id   UUID        NOT NULL,
  actor_id    UUID,                    -- 작업자 (NULL = 시스템 자동)
  actor_kind  TEXT        NOT NULL DEFAULT 'tenant_admin'
              CHECK (actor_kind IN ('tenant_admin','system_admin','system')),
  action      TEXT        NOT NULL,    -- user.unlock / user.revoke_tokens / user.external_visible /
                                       -- tenant.external_visible / partner.unlink /
                                       -- admin.grant / admin.revoke / admin.auto_revoke / session.open
  target_id   UUID,
  detail      JSONB,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE tenant_admin_audit_logs IS '고객사 관리자 작업 이력 — 수정/삭제 API 없음(감사 보존)';

CREATE INDEX IF NOT EXISTS idx_ta_audit_tenant_date ON tenant_admin_audit_logs(tenant_id, created_at DESC);

SELECT '13_tenant_admin.sql 적용 완료' AS message,
       (SELECT COUNT(*) FROM tenant_admins WHERE revoked_at IS NULL) AS active_admins;
